//! 本地战斗主怪视觉特征提取模块（方案 B：MobileNetV3-Small ONNX Embedding）。
//!
//! 复用随包分发的 `onnxruntime.dll` 与 `resources/vision/mnv3s_feat_fp16.onnx`，
//! 将主怪裁剪小图转为 L2 归一化的 1024 维 `f32` 特征向量，供前端模板库做余弦相似度检索。

#[cfg(windows)]
mod mobilenet {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use image::imageops::FilterType;
    use ort::{
        session::{builder::GraphOptimizationLevel, Session},
        value::Tensor,
    };
    use std::{
        path::Path,
        sync::{Mutex, OnceLock},
    };

    const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
    const STD: [f32; 3] = [0.229, 0.224, 0.225];
    const SIZE: u32 = 224;

    fn load(ocr_dir: &Path, vision_dir: &Path) -> Result<Mutex<Session>, String> {
        let env = crate::ocr::ensure_ort_initialized(ocr_dir)?;
        let model_path = vision_dir.join("mnv3s_feat_fp16.onnx");
        let session = Session::builder(&env)
            .map_err(|e| format!("创建视觉特征会话失败：{e}"))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("设置视觉特征优化级别失败：{e}"))?
            .with_intra_threads(2)
            .map_err(|e| format!("设置视觉特征线程失败：{e}"))?
            .with_inter_threads(1)
            .map_err(|e| format!("设置视觉特征并行度失败：{e}"))?
            .commit_from_file(&model_path)
            .map_err(|e| format!("加载主怪特征模型失败：{e}"))?;
        Ok(Mutex::new(session))
    }

    pub(super) fn embed(
        ocr_dir: &Path,
        vision_dir: &Path,
        encoded: &str,
    ) -> Result<Vec<f32>, String> {
        static SESSION: OnceLock<Result<Mutex<Session>, String>> = OnceLock::new();
        if encoded.len() > 8 * 1024 * 1024 {
            return Err("主怪截图过大".into());
        }
        let b64 = encoded
            .split_once(',')
            .map(|(_, rest)| rest)
            .unwrap_or(encoded)
            .trim();
        let bytes = STANDARD.decode(b64).map_err(|_| "主怪截图编码无效")?;
        let mut reader =
            image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png);
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(1280);
        limits.max_image_height = Some(1280);
        reader.limits(limits);
        let img = reader
            .decode()
            .map_err(|e| format!("主怪截图解码失败：{e}"))?
            .resize_exact(SIZE, SIZE, FilterType::Triangle)
            .into_rgb8();

        let plane = (SIZE * SIZE) as usize;
        let mut input = vec![0.0f32; 3 * plane];
        for (idx, px) in img.pixels().enumerate() {
            let [r, g, b] = px.0;
            input[idx] = ((r as f32 / 255.0) - MEAN[0]) / STD[0];
            input[plane + idx] = ((g as f32 / 255.0) - MEAN[1]) / STD[1];
            input[2 * plane + idx] = ((b as f32 / 255.0) - MEAN[2]) / STD[2];
        }

        // 必须先初始化 ORT 会话与 onnxruntime.dll，再构造 Tensor，避免 ort 回退加载 System32 旧版 DLL
        let cell = SESSION
            .get_or_init(|| load(ocr_dir, vision_dir))
            .as_ref()
            .map_err(Clone::clone)?;
        let tensor = Tensor::from_array(([1usize, 3, SIZE as usize, SIZE as usize], input))
            .map_err(|e| format!("构造视觉输入张量失败：{e}"))?;

        let mut session = cell
            .lock()
            .map_err(|_| "视觉特征模型锁定失败".to_string())?;
        let outputs = session
            .run(ort::inputs![tensor])
            .map_err(|e| format!("提取主怪视觉特征失败：{e}"))?;
        let (_, slice) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("解析主怪视觉特征失败：{e}"))?;

        let mut vec: Vec<f32> = slice.to_vec();
        let norm: f32 = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
        if norm > 1e-6 {
            for v in &mut vec {
                *v /= norm;
            }
        }
        Ok(vec)
    }

    #[test]
    fn bundled_vision_model_embeds_image() {
        let res = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let vec = embed(
            &res.join("ocr"),
            &res.join("vision"),
            &STANDARD.encode(include_bytes!("../../tests/fixtures/zhuagui.png")),
        )
        .unwrap();
        assert_eq!(vec.len(), 1024);
        let norm: f32 = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-3, "norm={norm}");
    }
}

#[tauri::command]
pub async fn zhuagui_embed(
    app: tauri::AppHandle,
    image_base64: String,
) -> Result<Vec<f32>, String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        static BUSY: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
        let permit = BUSY
            .try_acquire()
            .map_err(|_| "视觉特征模型忙，请稍后重试")?;
        let res_dir = app
            .path()
            .resource_dir()
            .map_err(|e| format!("查找模型资源目录失败：{e}"))?;
        let ocr_dir = res_dir.join("resources/ocr");
        let vision_dir = res_dir.join("resources/vision");
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            mobilenet::embed(&ocr_dir, &vision_dir, &image_base64)
        })
        .await
        .map_err(|e| format!("视觉特征线程异常：{e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, image_base64);
        Err("战斗主怪视觉特征提取仅支持 Windows 桌面端".into())
    }
}
