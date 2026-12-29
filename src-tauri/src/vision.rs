//! 本地战斗视觉特征提取与模型生命周期管理模块。
//!
//! - 默认内置 `resources/vision/mnv3s_feat_fp16.onnx`（MobileNetV3-Small 1024 维特征）；
//! - 支持按需加载高阶 ONNX 特征模型与 DirectML GPU 加速；
//! - 支持停止共享/监听时立即释放推理会话内存与显存（不再使用常驻 OnceLock）。

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VisionEngineStatus {
    pub loaded: bool,
    pub model_id: Option<String>,
    pub backend: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeModelsStatus {
    pub ocr: crate::ocr::OcrEngineStatus,
    pub vision: VisionEngineStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VisionBenchmarkResult {
    pub ocr_model_id: String,
    pub ocr_backend: String,
    pub ocr_avg_ms: f64,
    pub vision_model_id: String,
    pub vision_backend: String,
    pub vision_avg_ms: f64,
}

#[cfg(windows)]
mod mobilenet {
    use super::VisionEngineStatus;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use image::imageops::FilterType;
    use ort::{
        ep::{self, directml::PerformancePreference},
        session::{builder::GraphOptimizationLevel, Session},
        value::Tensor,
    };
    use std::{
        path::{Path, PathBuf},
        sync::{Arc, Mutex, OnceLock, RwLock},
    };

    const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
    const STD: [f32; 3] = [0.229, 0.224, 0.225];
    const SIZE: u32 = 224;

    #[derive(Clone, PartialEq, Eq)]
    struct VisionKey {
        model_id: String,
        use_gpu: bool,
        gpu_adapter_index: Option<u32>,
    }

    struct LoadedVisionSession {
        key: VisionKey,
        backend: String,
        session: Mutex<Session>,
    }

    fn session_slot() -> &'static RwLock<Option<Arc<LoadedVisionSession>>> {
        static SLOT: OnceLock<RwLock<Option<Arc<LoadedVisionSession>>>> = OnceLock::new();
        SLOT.get_or_init(|| RwLock::new(None))
    }

    fn resolve_vision_model_path(
        vision_dir: &Path,
        models_root: Option<&Path>,
        model_id: &str,
    ) -> Result<PathBuf, String> {
        match model_id {
            "embed-mnv3s" => Ok(vision_dir.join("mnv3s_feat_fp16.onnx")),
            other => {
                if !crate::model_manager::valid_model_id(other) {
                    return Err(format!("未知的视觉特征模型：{other}"));
                }
                let dir = models_root.ok_or("未找到模型根目录")?.join(other);
                let onnx = dir.join("model.onnx");
                if onnx.is_file() {
                    return Ok(onnx);
                }
                Err(format!("视觉特征模型 {other} 尚未下载或缺少 model.onnx"))
            }
        }
    }

    #[allow(clippy::result_large_err)]
    fn try_build_dml_session(
        env: &ort::environment::Environment,
        model_path: &Path,
        ep_builder: ep::DirectML,
    ) -> ort::Result<Session> {
        let mut builder = Session::builder(env)?
            .with_execution_providers([ep_builder.build()])?
            .with_optimization_level(GraphOptimizationLevel::Level3)?
            .with_parallel_execution(false)?
            .with_memory_pattern(false)?;
        builder.commit_from_file(model_path)
    }

    fn build_cpu_session(
        env: &ort::environment::Environment,
        model_path: &Path,
    ) -> Result<Session, String> {
        Session::builder(env)
            .map_err(|e| format!("创建视觉特征会话失败：{e}"))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("设置视觉特征优化级别失败：{e}"))?
            .with_intra_threads(2)
            .map_err(|e| format!("设置视觉特征线程失败：{e}"))?
            .with_inter_threads(1)
            .map_err(|e| format!("设置视觉特征并行度失败：{e}"))?
            .commit_from_file(model_path)
            .map_err(|e| format!("加载主怪特征模型失败：{e}"))
    }

    fn load_session(
        ocr_dir: &Path,
        vision_dir: &Path,
        models_root: Option<&Path>,
        key: &VisionKey,
    ) -> Result<Arc<LoadedVisionSession>, String> {
        let runtime_dir = models_root.map(|r| r.join("_runtime"));
        let env_state = crate::ocr::ensure_ort_initialized(ocr_dir, runtime_dir.as_deref())?;
        let model_path = resolve_vision_model_path(vision_dir, models_root, &key.model_id)?;

        if key.use_gpu && env_state.has_directml_api {
            let mut ep_builder = ep::DirectML::default()
                .with_performance_preference(PerformancePreference::HighPerformance);
            if let Some(idx) = key.gpu_adapter_index {
                ep_builder = ep_builder.with_device_id(idx as i32);
            }
            if let Ok(session) = try_build_dml_session(&env_state.env, &model_path, ep_builder) {
                let backend = match key.gpu_adapter_index {
                    Some(idx) => format!("DirectML (GPU #{idx})"),
                    None => "DirectML (自动显卡)".to_string(),
                };
                return Ok(Arc::new(LoadedVisionSession {
                    key: key.clone(),
                    backend,
                    session: Mutex::new(session),
                }));
            }
        }

        let session = build_cpu_session(&env_state.env, &model_path)?;
        let backend = if key.use_gpu && !env_state.has_directml_api {
            "CPU（当前运行库未启用 DirectML）".to_string()
        } else {
            "CPU".to_string()
        };
        Ok(Arc::new(LoadedVisionSession {
            key: key.clone(),
            backend,
            session: Mutex::new(session),
        }))
    }

    fn get_or_load_session(
        ocr_dir: &Path,
        vision_dir: &Path,
        models_root: Option<&Path>,
        key: VisionKey,
    ) -> Result<Arc<LoadedVisionSession>, String> {
        {
            let guard = session_slot()
                .read()
                .map_err(|_| "读取视觉特征引擎状态失败".to_string())?;
            if let Some(cur) = guard.as_ref() {
                if cur.key == key {
                    return Ok(Arc::clone(cur));
                }
            }
        }
        let next = load_session(ocr_dir, vision_dir, models_root, &key)?;
        let mut guard = session_slot()
            .write()
            .map_err(|_| "更新视觉特征引擎状态失败".to_string())?;
        if let Some(cur) = guard.as_ref() {
            if cur.key == key {
                return Ok(Arc::clone(cur));
            }
        }
        *guard = Some(Arc::clone(&next));
        Ok(next)
    }

    pub(crate) fn unload() {
        if let Ok(mut guard) = session_slot().write() {
            *guard = None;
        }
    }

    pub(crate) fn status() -> VisionEngineStatus {
        match session_slot().read() {
            Ok(guard) => match guard.as_ref() {
                Some(cur) => VisionEngineStatus {
                    loaded: true,
                    model_id: Some(cur.key.model_id.clone()),
                    backend: cur.backend.clone(),
                },
                None => VisionEngineStatus {
                    loaded: false,
                    model_id: None,
                    backend: "未加载".to_string(),
                },
            },
            Err(_) => VisionEngineStatus {
                loaded: false,
                model_id: None,
                backend: "未知".to_string(),
            },
        }
    }

    pub(super) fn embed_with_options(
        ocr_dir: &Path,
        vision_dir: &Path,
        models_root: Option<&Path>,
        encoded: &str,
        model_id: &str,
        use_gpu: bool,
        gpu_adapter_index: Option<u32>,
    ) -> Result<(Vec<f32>, String), String> {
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
        let loaded = get_or_load_session(
            ocr_dir,
            vision_dir,
            models_root,
            VisionKey {
                model_id: model_id.to_string(),
                use_gpu,
                gpu_adapter_index,
            },
        )?;
        let tensor = Tensor::from_array(([1usize, 3, SIZE as usize, SIZE as usize], input))
            .map_err(|e| format!("构造视觉输入张量失败：{e}"))?;

        let mut session = loaded
            .session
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
        Ok((vec, loaded.backend.clone()))
    }

    pub(super) fn benchmark(
        ocr_dir: &Path,
        vision_dir: &Path,
        models_root: Option<&Path>,
        encoded: &str,
        model_id: &str,
        use_gpu: bool,
        gpu_adapter_index: Option<u32>,
    ) -> Result<(f64, String), String> {
        let mut total_ms = 0.0f64;
        let mut backend = String::new();
        for round in 0..3 {
            let start = std::time::Instant::now();
            let (_, used_backend) = embed_with_options(
                ocr_dir,
                vision_dir,
                models_root,
                encoded,
                model_id,
                use_gpu,
                gpu_adapter_index,
            )?;
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            backend = used_backend;
            if round >= 1 {
                total_ms += ms;
            }
        }
        Ok((total_ms / 2.0, backend))
    }

    #[test]
    fn bundled_vision_model_embeds_image() {
        let res = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let (vec, _) = embed_with_options(
            &res.join("ocr"),
            &res.join("vision"),
            None,
            &STANDARD.encode(include_bytes!("../../tests/fixtures/zhuagui.png")),
            "embed-mnv3s",
            false,
            None,
        )
        .unwrap();
        assert_eq!(vec.len(), 1024);
        let norm: f32 = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-3, "norm={norm}");
        unload();
        assert!(!status().loaded);
    }
}

#[tauri::command]
pub async fn zhuagui_embed(
    app: tauri::AppHandle,
    image_base64: String,
    model_id: Option<String>,
    use_gpu: Option<bool>,
    gpu_adapter_index: Option<u32>,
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
        let models_root = crate::model_manager::models_root(&app).ok();
        let chosen_model = model_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "embed-mnv3s".to_string());
        let want_gpu = use_gpu.unwrap_or(false);
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            mobilenet::embed_with_options(
                &ocr_dir,
                &vision_dir,
                models_root.as_deref(),
                &image_base64,
                &chosen_model,
                want_gpu,
                gpu_adapter_index,
            )
            .map(|(vec, _)| vec)
        })
        .await
        .map_err(|e| format!("视觉特征线程异常：{e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, image_base64, model_id, use_gpu, gpu_adapter_index);
        Err("战斗主怪视觉特征提取仅支持 Windows 桌面端".into())
    }
}

/// 停止实时共享或目录监听时立即卸载所有已加载的本地推理模型，释放 RAM 与显存。
#[tauri::command]
pub async fn zhuagui_unload_models() -> Result<(), String> {
    crate::ocr::unload_ocr();
    #[cfg(windows)]
    mobilenet::unload();
    Ok(())
}

/// 查询当前 OCR 与视觉模型在内存中的加载状态与实际加速后端。
#[tauri::command]
pub fn zhuagui_runtime_status() -> RuntimeModelsStatus {
    RuntimeModelsStatus {
        ocr: crate::ocr::ocr_status(),
        #[cfg(windows)]
        vision: mobilenet::status(),
        #[cfg(not(windows))]
        vision: VisionEngineStatus {
            loaded: false,
            model_id: None,
            backend: "仅支持 Windows".to_string(),
        },
    }
}

/// 使用内置测试图执行 3 轮预热测速（跳过第 1 帧冷启动），评估当前硬件与模型组合的真实延迟。
#[tauri::command]
pub async fn zhuagui_benchmark_vision(
    app: tauri::AppHandle,
    ocr_model_id: Option<String>,
    vision_model_id: Option<String>,
    use_gpu: Option<bool>,
    gpu_adapter_index: Option<u32>,
) -> Result<VisionBenchmarkResult, String> {
    #[cfg(windows)]
    {
        use base64::{engine::general_purpose::STANDARD, Engine};
        use tauri::Manager;
        let res_dir = app
            .path()
            .resource_dir()
            .map_err(|e| format!("查找模型资源目录失败：{e}"))?;
        let ocr_dir = res_dir.join("resources/ocr");
        let vision_dir = res_dir.join("resources/vision");
        let models_root = crate::model_manager::models_root(&app).ok();
        let ocr_id = ocr_model_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "ocr-small".to_string());
        let vision_id = vision_model_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "embed-mnv3s".to_string());
        let want_gpu = use_gpu.unwrap_or(false);
        let sample_b64 = STANDARD.encode(include_bytes!("../../tests/fixtures/zhuagui.png"));

        tokio::task::spawn_blocking(move || {
            let (ocr_avg_ms, ocr_backend) = crate::ocr::run_ocr_benchmark(
                &ocr_dir,
                models_root.as_deref(),
                &sample_b64,
                &ocr_id,
                want_gpu,
                gpu_adapter_index,
            )?;
            let (vision_avg_ms, vision_backend) = mobilenet::benchmark(
                &ocr_dir,
                &vision_dir,
                models_root.as_deref(),
                &sample_b64,
                &vision_id,
                want_gpu,
                gpu_adapter_index,
            )?;
            Ok(VisionBenchmarkResult {
                ocr_model_id: ocr_id,
                ocr_backend,
                ocr_avg_ms: (ocr_avg_ms * 10.0).round() / 10.0,
                vision_model_id: vision_id,
                vision_backend,
                vision_avg_ms: (vision_avg_ms * 10.0).round() / 10.0,
            })
        })
        .await
        .map_err(|e| format!("测速线程异常：{e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (
            app,
            ocr_model_id,
            vision_model_id,
            use_gpu,
            gpu_adapter_index,
        );
        Err("视觉模型测速仅支持 Windows 桌面端".into())
    }
}
