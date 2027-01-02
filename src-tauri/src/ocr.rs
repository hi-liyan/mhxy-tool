use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct Region {
    text: String,
    confidence: f32,
    row: usize,
    bbox: [f32; 4],
}

#[derive(Clone)]
pub(crate) struct OrtEnvState {
    pub env: ort::environment::Environment,
    pub has_cuda_api: bool,
    pub has_directml_api: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrEngineStatus {
    pub loaded: bool,
    pub model_id: Option<String>,
    pub backend: String,
}

#[cfg(windows)]
pub(crate) fn ensure_ort_initialized(
    ocr_dir: &Path,
    runtime_dir: Option<&Path>,
) -> Result<OrtEnvState, String> {
    static ORT_ENV: std::sync::OnceLock<Result<OrtEnvState, String>> = std::sync::OnceLock::new();
    ORT_ENV
        .get_or_init(|| {
            let dll_path = match runtime_dir {
                Some(rt)
                    if rt.join("onnxruntime.dll").is_file()
                        && (rt.join("onnxruntime_providers_cuda.dll").is_file()
                            || rt.join("DirectML.dll").is_file()) =>
                {
                    // 将外置运行库目录前置到进程 PATH，确保 onnxruntime_providers_cuda.dll 可加载同目录 CUDA/cuDNN DLL
                    if let Ok(cur_path) = std::env::var("PATH") {
                        let rt_str = rt.to_string_lossy();
                        if !cur_path.contains(rt_str.as_ref()) {
                            std::env::set_var("PATH", format!("{rt_str};{cur_path}"));
                        }
                    }
                    rt.join("onnxruntime.dll")
                }
                _ => ocr_dir.join("onnxruntime.dll"),
            };
            let environment = ort::init_from(&dll_path)
                .map_err(|e| format!("加载本地识别运行库失败：{e}"))?
                .with_telemetry(false)
                .build()
                .map_err(|e| format!("初始化本地识别环境失败：{e}"))?;
            oar_ocr::core::inference::set_ort_environment(environment.clone())
                .map_err(|e| format!("共享本地识别环境失败：{e}"))?;
            let has_cuda_api = dll_path
                .parent()
                .is_some_and(|dir| dir.join("onnxruntime_providers_cuda.dll").is_file());
            let dml_dll_present = dll_path
                .parent()
                .is_some_and(|dir| dir.join("DirectML.dll").is_file());
            let has_directml_api = dml_dll_present && ort::ep::directml::api().is_some();
            Ok(OrtEnvState {
                env: environment,
                has_cuda_api,
                has_directml_api,
            })
        })
        .clone()
}

#[cfg(windows)]
mod paddle {
    use super::{OcrEngineStatus, OrtEnvState, Region};
    use base64::{engine::general_purpose::STANDARD, Engine};
    use oar_ocr::{
        core::config::{OrtExecutionProvider, OrtSessionConfig},
        oarocr::{OAROCRBuilder, OAROCR},
        predictors::TextDetectionConfig,
        processors::LimitType,
    };
    use std::{
        path::{Path, PathBuf},
        sync::{Arc, OnceLock, RwLock},
    };

    #[derive(Clone, PartialEq, Eq)]
    struct EngineKey {
        model_id: String,
        use_gpu: bool,
        gpu_adapter_index: Option<u32>,
    }

    struct LoadedOcrEngine {
        key: EngineKey,
        backend: String,
        engine: OAROCR,
    }

    fn engine_slot() -> &'static RwLock<Option<Arc<LoadedOcrEngine>>> {
        static SLOT: OnceLock<RwLock<Option<Arc<LoadedOcrEngine>>>> = OnceLock::new();
        SLOT.get_or_init(|| RwLock::new(None))
    }

    fn resolve_model_files(
        ocr_dir: &Path,
        models_root: Option<&Path>,
        model_id: &str,
    ) -> Result<(PathBuf, PathBuf, PathBuf), String> {
        match model_id {
            "ocr-small" => Ok((
                ocr_dir.join("pp-ocrv6_small_det.onnx"),
                ocr_dir.join("pp-ocrv6_small_rec.onnx"),
                ocr_dir.join("ppocrv6_dict.txt"),
            )),
            "ocr-tiny" => {
                let dir = models_root.ok_or("未找到模型根目录")?.join("ocr-tiny");
                Ok((
                    dir.join("pp-ocrv6_tiny_det.onnx"),
                    dir.join("pp-ocrv6_tiny_rec.onnx"),
                    dir.join("ppocrv6_tiny_dict.txt"),
                ))
            }
            "ocr-medium" => {
                let dir = models_root.ok_or("未找到模型根目录")?.join("ocr-medium");
                let dict = if dir.join("ppocrv6_dict.txt").is_file() {
                    dir.join("ppocrv6_dict.txt")
                } else {
                    ocr_dir.join("ppocrv6_dict.txt")
                };
                Ok((
                    dir.join("pp-ocrv6_medium_det.onnx"),
                    dir.join("pp-ocrv6_medium_rec.onnx"),
                    dict,
                ))
            }
            "ocr-server" => {
                let dir = models_root.ok_or("未找到模型根目录")?.join("ocr-server");
                Ok((
                    dir.join("pp-ocrv5_server_det.onnx"),
                    dir.join("pp-ocrv5_server_rec.onnx"),
                    dir.join("ppocrv5_dict.txt"),
                ))
            }
            _ => Err(format!("未知的 OCR 模型档位：{model_id}")),
        }
    }

    fn default_intra_threads() -> usize {
        std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(2, 6))
            .unwrap_or(2)
    }

    fn build_ocr(
        det_path: &Path,
        rec_path: &Path,
        dict_path: &Path,
        session_cfg: OrtSessionConfig,
    ) -> Result<OAROCR, String> {
        OAROCRBuilder::new(det_path, rec_path, dict_path)
            // 使用本地绝对路径时显式沿用 PP-OCRv6 的检测参数，并将长边限制在 1280 以兼顾速度与小字清晰度。
            .text_detection_config(TextDetectionConfig {
                score_threshold: 0.3,
                box_threshold: 0.6,
                unclip_ratio: 1.5,
                max_candidates: 3000,
                limit_side_len: Some(64),
                limit_type: Some(LimitType::Min),
                max_side_len: Some(1280),
            })
            .ort_session(session_cfg)
            .build()
            .map_err(|e| format!("加载抓鬼识别模型失败：{e}"))
    }

    fn load_engine(
        ocr_dir: &Path,
        models_root: Option<&Path>,
        key: &EngineKey,
    ) -> Result<Arc<LoadedOcrEngine>, String> {
        let runtime_dir = models_root.map(|r| r.join("_runtime"));
        let env_state: OrtEnvState =
            super::ensure_ort_initialized(ocr_dir, runtime_dir.as_deref())?;
        let (det_path, rec_path, dict_path) =
            resolve_model_files(ocr_dir, models_root, &key.model_id)?;
        if !det_path.is_file() || !rec_path.is_file() || !dict_path.is_file() {
            return Err(format!(
                "模型 {} 尚未下载或不完整，请先在识别诊断中完成下载校验",
                key.model_id
            ));
        }

        let threads = default_intra_threads();
        let mut gpu_failed_reason: Option<&'static str> = None;
        if key.use_gpu && env_state.has_cuda_api {
            let cuda_cfg = OrtSessionConfig::default()
                .with_execution_providers(vec![
                    OrtExecutionProvider::CUDA {
                        device_id: key.gpu_adapter_index.map(|i| i as i32),
                        gpu_mem_limit: None,
                        arena_extend_strategy: None,
                        cudnn_conv_algo_search: None,
                        cudnn_conv_use_max_workspace: None,
                    },
                    OrtExecutionProvider::CPU,
                ])
                .with_parallel_execution(false)
                .with_memory_pattern(false)
                .with_intra_threads(threads)
                .with_inter_threads(1);
            if let Ok(engine) = build_ocr(&det_path, &rec_path, &dict_path, cuda_cfg) {
                let backend = match key.gpu_adapter_index {
                    Some(idx) => format!("CUDA (GPU #{idx})"),
                    None => "CUDA (自动显卡)".to_string(),
                };
                return Ok(Arc::new(LoadedOcrEngine {
                    key: key.clone(),
                    backend,
                    engine,
                }));
            }
            gpu_failed_reason = Some("CUDA 初始化失败已回退");
        }
        if key.use_gpu && env_state.has_directml_api {
            let dml_cfg = OrtSessionConfig::default()
                .with_execution_providers(vec![
                    OrtExecutionProvider::DirectML {
                        device_id: key.gpu_adapter_index.map(|i| i as i32),
                    },
                    OrtExecutionProvider::CPU,
                ])
                .with_parallel_execution(false)
                .with_memory_pattern(false)
                .with_intra_threads(threads)
                .with_inter_threads(1);
            if let Ok(engine) = build_ocr(&det_path, &rec_path, &dict_path, dml_cfg) {
                let backend = match key.gpu_adapter_index {
                    Some(idx) => format!("DirectML (GPU #{idx})"),
                    None => "DirectML (自动显卡)".to_string(),
                };
                return Ok(Arc::new(LoadedOcrEngine {
                    key: key.clone(),
                    backend,
                    engine,
                }));
            }
            gpu_failed_reason = Some("DirectML 初始化失败已回退");
        }

        let cpu_cfg = OrtSessionConfig::default()
            .with_memory_pattern(true)
            .with_intra_threads(threads)
            .with_inter_threads(1);
        let engine = build_ocr(&det_path, &rec_path, &dict_path, cpu_cfg)?;
        let backend = if let Some(reason) = gpu_failed_reason {
            format!("CPU（{reason}）")
        } else if key.use_gpu && !env_state.has_cuda_api && !env_state.has_directml_api {
            "CPU（当前运行库未启用 CUDA/DirectML）".to_string()
        } else {
            "CPU".to_string()
        };
        Ok(Arc::new(LoadedOcrEngine {
            key: key.clone(),
            backend,
            engine,
        }))
    }

    fn get_or_load_engine(
        ocr_dir: &Path,
        models_root: Option<&Path>,
        key: EngineKey,
    ) -> Result<Arc<LoadedOcrEngine>, String> {
        {
            let guard = engine_slot()
                .read()
                .map_err(|_| "读取识别引擎状态失败".to_string())?;
            if let Some(cur) = guard.as_ref() {
                if cur.key == key {
                    return Ok(Arc::clone(cur));
                }
            }
        }

        let next = load_engine(ocr_dir, models_root, &key)?;
        let mut guard = engine_slot()
            .write()
            .map_err(|_| "更新识别引擎状态失败".to_string())?;
        if let Some(cur) = guard.as_ref() {
            if cur.key == key {
                return Ok(Arc::clone(cur));
            }
        }
        *guard = Some(Arc::clone(&next));
        Ok(next)
    }

    pub(crate) fn unload() {
        if let Ok(mut guard) = engine_slot().write() {
            *guard = None;
        }
    }

    pub(crate) fn status() -> OcrEngineStatus {
        match engine_slot().read() {
            Ok(guard) => match guard.as_ref() {
                Some(cur) => OcrEngineStatus {
                    loaded: true,
                    model_id: Some(cur.key.model_id.clone()),
                    backend: cur.backend.clone(),
                },
                None => OcrEngineStatus {
                    loaded: false,
                    model_id: None,
                    backend: "未加载".to_string(),
                },
            },
            Err(_) => OcrEngineStatus {
                loaded: false,
                model_id: None,
                backend: "未知".to_string(),
            },
        }
    }

    pub(super) fn recognize_with_options(
        ocr_dir: &Path,
        models_root: Option<&Path>,
        encoded: &str,
        model_id: &str,
        use_gpu: bool,
        gpu_adapter_index: Option<u32>,
    ) -> Result<(Vec<Region>, String), String> {
        if encoded.len() > 16 * 1024 * 1024 {
            return Err("任务栏截图过大".into());
        }
        let bytes = STANDARD.decode(encoded).map_err(|_| "任务栏截图编码无效")?;
        let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|e| format!("识别任务栏截图格式失败：{e}"))?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(1800);
        limits.max_image_height = Some(1400);
        reader.limits(limits);
        let image = reader
            .decode()
            .map_err(|e| format!("任务栏截图解码失败：{e}"))?
            .into_rgb8();

        let loaded = get_or_load_engine(
            ocr_dir,
            models_root,
            EngineKey {
                model_id: model_id.to_string(),
                use_gpu,
                gpu_adapter_index,
            },
        )?;
        let pages = loaded
            .engine
            .predict_with_rows(&[image])
            .map_err(|e| format!("任务栏识别失败：{e}"))?;
        let page = pages.first().ok_or("识别引擎没有返回页面")?;
        let regions = page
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
            .collect();
        Ok((regions, loaded.backend.clone()))
    }

    pub(crate) fn benchmark(
        ocr_dir: &Path,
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
            let (_, used_backend) = recognize_with_options(
                ocr_dir,
                models_root,
                encoded,
                model_id,
                use_gpu,
                gpu_adapter_index,
            )?;
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            backend = used_backend;
            // 跳过首帧冷加载/图编译耗时，取第 2~3 帧真实运行均值
            if round >= 1 {
                total_ms += ms;
            }
        }
        Ok((total_ms / 2.0, backend))
    }

    #[test]
    fn bundled_model_reads_chinese_and_numbers() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/ocr");
        let (result, _) = recognize_with_options(
            &dir,
            None,
            &STANDARD.encode(include_bytes!("../../tests/fixtures/zhuagui.png")),
            "ocr-small",
            false,
            None,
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
        unload();
        assert!(!status().loaded);
    }
}

#[cfg(windows)]
pub(crate) fn unload_ocr() {
    paddle::unload();
}

#[cfg(not(windows))]
pub(crate) fn unload_ocr() {}

#[cfg(windows)]
pub(crate) fn ocr_status() -> OcrEngineStatus {
    paddle::status()
}

#[cfg(not(windows))]
pub(crate) fn ocr_status() -> OcrEngineStatus {
    OcrEngineStatus {
        loaded: false,
        model_id: None,
        backend: "仅支持 Windows".to_string(),
    }
}

#[cfg(windows)]
pub(crate) fn run_ocr_benchmark(
    ocr_dir: &Path,
    models_root: Option<&Path>,
    encoded: &str,
    model_id: &str,
    use_gpu: bool,
    gpu_adapter_index: Option<u32>,
) -> Result<(f64, String), String> {
    paddle::benchmark(
        ocr_dir,
        models_root,
        encoded,
        model_id,
        use_gpu,
        gpu_adapter_index,
    )
}

#[tauri::command]
pub async fn zhuagui_ocr(
    app: tauri::AppHandle,
    image_base64: String,
    model_id: Option<String>,
    use_gpu: Option<bool>,
    gpu_adapter_index: Option<u32>,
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
        let models_root: Option<PathBuf> = crate::model_manager::models_root(&app).ok();
        let chosen_model = model_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "ocr-small".to_string());
        let want_gpu = use_gpu.unwrap_or(false);
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            paddle::recognize_with_options(
                &dir,
                models_root.as_deref(),
                &image_base64,
                &chosen_model,
                want_gpu,
                gpu_adapter_index,
            )
            .map(|(regions, _)| regions)
        })
        .await
        .map_err(|e| format!("识别线程异常：{e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, image_base64, model_id, use_gpu, gpu_adapter_index);
        Err("抓鬼识别仅支持 Windows 桌面端".into())
    }
}
