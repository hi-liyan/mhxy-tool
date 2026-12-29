use serde::Serialize;

#[derive(Serialize)]
pub struct Region {
    text: String,
    confidence: f32,
    row: usize,
    bbox: [f32; 4],
}

#[cfg(windows)]
pub(crate) fn ensure_ort_initialized(
    ocr_dir: &std::path::Path,
) -> Result<ort::environment::Environment, String> {
    static ORT_ENV: std::sync::OnceLock<Result<ort::environment::Environment, String>> =
        std::sync::OnceLock::new();
    ORT_ENV
        .get_or_init(|| {
            let environment = ort::init_from(ocr_dir.join("onnxruntime.dll"))
                .map_err(|e| format!("加载本地识别运行库失败：{e}"))?
                .with_telemetry(false)
                .build()
                .map_err(|e| format!("初始化本地识别环境失败：{e}"))?;
            oar_ocr::core::inference::set_ort_environment(environment.clone())
                .map_err(|e| format!("共享本地识别环境失败：{e}"))?;
            Ok(environment)
        })
        .clone()
}

#[cfg(windows)]
mod paddle {
    use super::Region;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use oar_ocr::{
        core::config::OrtSessionConfig,
        oarocr::{OAROCRBuilder, OAROCR},
        predictors::TextDetectionConfig,
        processors::LimitType,
    };
    use std::{path::Path, sync::OnceLock};

    fn load(dir: &Path) -> Result<OAROCR, String> {
        super::ensure_ort_initialized(dir)?;
        OAROCRBuilder::new(
            dir.join("pp-ocrv6_small_det.onnx"),
            dir.join("pp-ocrv6_small_rec.onnx"),
            dir.join("ppocrv6_dict.txt"),
        )
        // 使用本地绝对路径时显式沿用 PP-OCRv6 的检测参数。
        .text_detection_config(TextDetectionConfig {
            score_threshold: 0.3,
            box_threshold: 0.6,
            unclip_ratio: 1.5,
            max_candidates: 3000,
            limit_side_len: Some(64),
            limit_type: Some(LimitType::Min),
            max_side_len: Some(4000),
        })
        .ort_session(
            OrtSessionConfig::default()
                .with_intra_threads(2)
                .with_inter_threads(1),
        )
        .build()
        .map_err(|e| format!("加载抓鬼识别模型失败：{e}"))
    }

    pub(super) fn recognize(dir: &Path, encoded: &str) -> Result<Vec<Region>, String> {
        static MODEL: OnceLock<Result<OAROCR, String>> = OnceLock::new();
        if encoded.len() > 16 * 1024 * 1024 {
            return Err("任务栏截图过大".into());
        }
        let bytes = STANDARD.decode(encoded).map_err(|_| "任务栏截图编码无效")?;
        let mut reader =
            image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png);
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(1800);
        limits.max_image_height = Some(1400);
        reader.limits(limits);
        let image = reader
            .decode()
            .map_err(|e| format!("任务栏截图解码失败：{e}"))?
            .into_rgb8();
        let engine = MODEL
            .get_or_init(|| load(dir))
            .as_ref()
            .map_err(Clone::clone)?;
        let pages = engine
            .predict_with_rows(&[image])
            .map_err(|e| format!("任务栏识别失败：{e}"))?;
        let page = pages.first().ok_or("识别引擎没有返回页面")?;
        Ok(page
            .page
            .text_regions
            .iter()
            .zip(&page.row_ids)
            .filter_map(|(item, &row)| {
                let text = item.text.as_deref()?.trim();
                let b = &item.bounding_box;
                (!text.is_empty()).then(|| Region {
                    text: text.to_owned(),
                    row,
                    confidence: item.confidence.unwrap_or_default(),
                    bbox: [b.x_min(), b.y_min(), b.x_max(), b.y_max()],
                })
            })
            .collect())
    }

    #[test]
    fn bundled_model_reads_chinese_and_numbers() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/ocr");
        let result = recognize(
            &dir,
            &STANDARD.encode(include_bytes!("../../tests/fixtures/zhuagui.png")),
        )
        .unwrap();
        let text: String = result.iter().map(|r| r.text.as_str()).collect();
        assert!(
            text.contains("傲来国") && text.contains("123") && text.contains("45"),
            "{text}"
        );
        assert!(result
            .iter()
            .all(|r| r.bbox[2] > r.bbox[0] && r.confidence > 0.0));
    }
}

#[tauri::command]
pub async fn zhuagui_ocr(
    app: tauri::AppHandle,
    image_base64: String,
) -> Result<Vec<Region>, String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        static BUSY: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
        let permit = BUSY.try_acquire().map_err(|_| "识别引擎忙，请稍后重试")?;
        let dir = app
            .path()
            .resource_dir()
            .map_err(|e| format!("查找识别模型失败：{e}"))?
            .join("resources/ocr");
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            paddle::recognize(&dir, &image_base64)
        })
        .await
        .map_err(|e| format!("识别线程异常：{e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, image_base64);
        Err("抓鬼识别仅支持 Windows 桌面端".into())
    }
}
