//! 视觉与 OCR 高阶模型按需下载、SHA-256 校验与独立目录管理。
//!
//! 所有按需下载的模型均存放在 `data_dir/models/<model_id>/`，与 `data.json` 记账数据及备份隔离。

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{watch, Mutex};

const MODELS_DIR: &str = "models";
const RUNTIME_DIR: &str = "_runtime";
const RUNTIME_TMP_DIR: &str = "_runtime_tmp";
pub const GPU_CUDA13_RUNTIME_ID: &str = "gpu-cuda13-runtime";
pub const MODEL_DOWNLOAD_PROGRESS_EV: &str = "model-download-progress";

#[derive(Clone, Copy)]
struct RuntimeArchiveSpec {
    file_name: &'static str,
    url: &'static str,
    approx_size: u64,
}

/// 官方 CUDA 13 + cuDNN 9 + ONNX Runtime 1.31.0 Windows x64 运行库归档（均为官方直链，无需登录）。
static GPU_CUDA13_ARCHIVES: &[RuntimeArchiveSpec] = &[
    RuntimeArchiveSpec {
        file_name: "onnxruntime-win-x64-gpu_cuda13-1.31.0.zip",
        url: "https://github.com/microsoft/onnxruntime/releases/download/v1.31.0/onnxruntime-win-x64-gpu_cuda13-1.31.0.zip",
        approx_size: 309_434_777,
    },
    RuntimeArchiveSpec {
        file_name: "nvidia_cuda_runtime-13.5.76-py3-none-win_amd64.whl",
        url: "https://files.pythonhosted.org/packages/37/8c/a1a67a5279c74ee8c81645b7525f20fe9a7470015d5af6c6a0146a9b6977/nvidia_cuda_runtime-13.5.76-py3-none-win_amd64.whl",
        approx_size: 2_831_155,
    },
    RuntimeArchiveSpec {
        file_name: "nvidia_cublas-13.11.0.59-py3-none-win_amd64.whl",
        url: "https://files.pythonhosted.org/packages/a9/c8/1cffcc871945b15f841dc38b0667cc9c47581e355765f6a334e5718bdf5f/nvidia_cublas-13.11.0.59-py3-none-win_amd64.whl",
        approx_size: 382_730_240,
    },
    RuntimeArchiveSpec {
        file_name: "nvidia_cudnn_cu13-9.29.0.40-py3-none-win_amd64.whl",
        url: "https://files.pythonhosted.org/packages/72/1f/be49a32a69014d8fb1d11542928deb9bb23c187c8164a3b4d091d33986a4/nvidia_cudnn_cu13-9.29.0.40-py3-none-win_amd64.whl",
        approx_size: 408_420_352,
    },
];

#[derive(Clone, Copy)]
pub(crate) struct RemoteModelFile {
    pub file_name: &'static str,
    pub sha256: &'static str,
    pub size: u64,
}

#[derive(Clone, Copy)]
pub(crate) struct RemoteModelSpec {
    pub id: &'static str,
    pub files: &'static [RemoteModelFile],
}

const OCR_TINY_FILES: &[RemoteModelFile] = &[
    RemoteModelFile {
        file_name: "pp-ocrv6_tiny_det.onnx",
        sha256: "193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8",
        size: 1_780_590,
    },
    RemoteModelFile {
        file_name: "pp-ocrv6_tiny_rec.onnx",
        sha256: "9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6",
        size: 4_462_639,
    },
    RemoteModelFile {
        file_name: "ppocrv6_tiny_dict.txt",
        sha256: "c5cbe34ef40c29c4df07ed012bf96569cb69a2d2a01a07027e9f13cb832bd9cd",
        size: 27_156,
    },
];

const OCR_MEDIUM_FILES: &[RemoteModelFile] = &[
    RemoteModelFile {
        file_name: "pp-ocrv6_medium_det.onnx",
        sha256: "eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1",
        size: 62_032_837,
    },
    RemoteModelFile {
        file_name: "pp-ocrv6_medium_rec.onnx",
        sha256: "9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba",
        size: 76_554_979,
    },
    RemoteModelFile {
        file_name: "ppocrv6_dict.txt",
        sha256: "b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d",
        size: 74_947,
    },
];

const OCR_SERVER_FILES: &[RemoteModelFile] = &[
    RemoteModelFile {
        file_name: "pp-ocrv5_server_det.onnx",
        sha256: "9a910baffbefb807ff2f7bfaa72910e3e470bd17014d798386d87bb46f442839",
        size: 88_116_836,
    },
    RemoteModelFile {
        file_name: "pp-ocrv5_server_rec.onnx",
        sha256: "4bfffad2c62eb1340250455856978fb9fb19cb4776b264ae3c2f91c35fbb40b4",
        size: 84_502_992,
    },
    RemoteModelFile {
        file_name: "ppocrv5_dict.txt",
        sha256: "d1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b",
        size: 74_012,
    },
];

static REMOTE_SPECS: &[RemoteModelSpec] = &[
    RemoteModelSpec {
        id: "ocr-tiny",
        files: OCR_TINY_FILES,
    },
    RemoteModelSpec {
        id: "ocr-medium",
        files: OCR_MEDIUM_FILES,
    },
    RemoteModelSpec {
        id: "ocr-server",
        files: OCR_SERVER_FILES,
    },
];

pub(crate) fn find_remote_spec(model_id: &str) -> Option<&'static RemoteModelSpec> {
    REMOTE_SPECS.iter().find(|s| s.id == model_id)
}

pub(crate) fn models_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::data_dir(app)?.join(MODELS_DIR))
}

pub(crate) fn model_dir(app: &AppHandle, model_id: &str) -> Result<PathBuf, String> {
    if !valid_model_id(model_id) {
        return Err("非法的模型 ID".into());
    }
    Ok(models_root(app)?.join(model_id))
}

pub(crate) fn valid_model_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        && !id.starts_with('.')
        && !id.contains("..")
}

#[derive(Default)]
pub struct ModelManagerState {
    active_cancels: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModelStatus {
    pub model_id: String,
    pub installed: bool,
    pub valid: bool,
    pub total_bytes: u64,
    pub dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub model_id: String,
    pub file_name: String,
    pub file_index: usize,
    pub file_count: usize,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub stage: String,
}

fn dir_total_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|e| e.metadata().ok())
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .sum()
}

fn check_spec_installed(dir: &Path, spec: &RemoteModelSpec) -> (bool, bool, u64) {
    if !dir.is_dir() {
        return (false, false, 0);
    }
    let mut all_present = true;
    let mut all_size_match = true;
    for f in spec.files {
        let p = dir.join(f.file_name);
        match fs::metadata(&p) {
            Ok(meta) if meta.is_file() => {
                if meta.len() != f.size {
                    all_size_match = false;
                }
            }
            _ => {
                all_present = false;
                all_size_match = false;
            }
        }
    }
    (
        all_present,
        all_present && all_size_match,
        dir_total_bytes(dir),
    )
}

fn modelscope_file_url(file_name: &str) -> String {
    format!(
        "https://www.modelscope.cn/api/v1/models/greatv/oar-ocr/repo?Revision=master&FilePath={file_name}"
    )
}

fn check_runtime_installed(runtime_dir: &Path) -> (bool, bool, u64) {
    let has_ort = runtime_dir.join("onnxruntime.dll").is_file();
    let has_cuda = runtime_dir.join("onnxruntime_providers_cuda.dll").is_file();
    let ok = has_ort && has_cuda;
    (ok, ok, dir_total_bytes(runtime_dir))
}

#[tauri::command]
pub fn model_list_installed(app: AppHandle) -> Result<Vec<InstalledModelStatus>, String> {
    let root = models_root(&app)?;
    let mut out = Vec::with_capacity(REMOTE_SPECS.len() + 1);
    for spec in REMOTE_SPECS {
        let dir = root.join(spec.id);
        let (installed, valid, total_bytes) = check_spec_installed(&dir, spec);
        out.push(InstalledModelStatus {
            model_id: spec.id.to_string(),
            installed,
            valid,
            total_bytes,
            dir: dir.display().to_string(),
        });
    }
    let runtime_dir = root.join(RUNTIME_DIR);
    let (rt_installed, rt_valid, rt_bytes) = check_runtime_installed(&runtime_dir);
    out.push(InstalledModelStatus {
        model_id: GPU_CUDA13_RUNTIME_ID.to_string(),
        installed: rt_installed,
        valid: rt_valid,
        total_bytes: rt_bytes,
        dir: runtime_dir.display().to_string(),
    });
    Ok(out)
}

#[tauri::command]
pub async fn model_download(
    app: AppHandle,
    state: State<'_, ModelManagerState>,
    model_id: String,
) -> Result<InstalledModelStatus, String> {
    if model_id == GPU_CUDA13_RUNTIME_ID {
        let root = models_root(&app)?;
        let runtime_dir = root.join(RUNTIME_DIR);
        let tmp_dir = root.join(RUNTIME_TMP_DIR);
        fs::create_dir_all(&runtime_dir).map_err(|e| format!("创建运行库目录失败：{e}"))?;
        fs::create_dir_all(&tmp_dir).map_err(|e| format!("创建临时下载目录失败：{e}"))?;

        let (cancel_tx, mut cancel_rx) = watch::channel(false);
        {
            let mut guard = state.active_cancels.lock().await;
            if guard.contains_key(&model_id) {
                return Err("GPU 加速包正在下载中".into());
            }
            guard.insert(model_id.clone(), cancel_tx);
        }

        let result = download_cuda_runtime(&app, &tmp_dir, &runtime_dir, &mut cancel_rx).await;
        let _ = fs::remove_dir_all(&tmp_dir);
        state.active_cancels.lock().await.remove(&model_id);
        result?;

        let (installed, valid, total_bytes) = check_runtime_installed(&runtime_dir);
        return Ok(InstalledModelStatus {
            model_id,
            installed,
            valid,
            total_bytes,
            dir: runtime_dir.display().to_string(),
        });
    }

    let Some(spec) = find_remote_spec(&model_id) else {
        return Err(format!("暂不支持自动下载模型：{model_id}"));
    };
    let target_dir = model_dir(&app, &model_id)?;
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建模型目录失败：{e}"))?;

    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    {
        let mut guard = state.active_cancels.lock().await;
        if guard.contains_key(&model_id) {
            return Err("该模型正在下载中".into());
        }
        guard.insert(model_id.clone(), cancel_tx);
    }

    let result = download_spec_files(&app, &target_dir, spec, &mut cancel_rx).await;
    state.active_cancels.lock().await.remove(&model_id);
    result?;

    let (installed, valid, total_bytes) = check_spec_installed(&target_dir, spec);
    Ok(InstalledModelStatus {
        model_id,
        installed,
        valid,
        total_bytes,
        dir: target_dir.display().to_string(),
    })
}

async fn download_spec_files(
    app: &AppHandle,
    target_dir: &Path,
    spec: &RemoteModelSpec,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("mhxy-tools/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("创建下载客户端失败：{e}"))?;

    let total_all: u64 = spec.files.iter().map(|f| f.size).sum();
    let mut completed_before: u64 = 0;

    for (idx, file) in spec.files.iter().enumerate() {
        let dest = target_dir.join(file.file_name);
        if let Ok(meta) = fs::metadata(&dest) {
            if meta.is_file() && meta.len() == file.size && verify_sha256(&dest, file.sha256)? {
                completed_before += file.size;
                continue;
            }
        }

        let part = target_dir.join(format!("{}.part", file.file_name));
        let _ = fs::remove_file(&part);

        let url = modelscope_file_url(file.file_name);
        let mut resp = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("请求模型文件 {} 失败：{e}", file.file_name))?;
        if !resp.status().is_success() {
            return Err(format!(
                "下载模型文件 {} 返回状态码 {}",
                file.file_name,
                resp.status()
            ));
        }

        let mut fp = fs::File::create(&part).map_err(|e| format!("创建临时模型文件失败：{e}"))?;
        let mut hasher = Sha256::new();
        let mut file_bytes: u64 = 0;
        let mut last_emit = std::time::Instant::now();

        loop {
            if *cancel_rx.borrow() {
                drop(fp);
                let _ = fs::remove_file(&part);
                return Err("已取消模型下载".into());
            }
            let chunk = tokio::select! {
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        drop(fp);
                        let _ = fs::remove_file(&part);
                        return Err("已取消模型下载".into());
                    }
                    continue;
                }
                res = resp.chunk() => {
                    res.map_err(|e| format!("读取模型数据流失败：{e}"))?
                }
            };
            let Some(bytes) = chunk else {
                break;
            };
            fp.write_all(&bytes)
                .map_err(|e| format!("写入模型文件失败：{e}"))?;
            hasher.update(&bytes);
            file_bytes += bytes.len() as u64;

            if last_emit.elapsed().as_millis() >= 150 {
                last_emit = std::time::Instant::now();
                let _ = app.emit(
                    MODEL_DOWNLOAD_PROGRESS_EV,
                    ModelDownloadProgress {
                        model_id: spec.id.to_string(),
                        file_name: file.file_name.to_string(),
                        file_index: idx + 1,
                        file_count: spec.files.len(),
                        downloaded_bytes: completed_before + file_bytes,
                        total_bytes: total_all,
                        stage: "downloading".to_string(),
                    },
                );
            }
        }
        fp.flush().map_err(|e| format!("刷新模型文件失败：{e}"))?;
        drop(fp);

        if file_bytes != file.size {
            let _ = fs::remove_file(&part);
            return Err(format!(
                "模型文件 {} 大小不匹配（期望 {} 字节，实际 {} 字节）",
                file.file_name, file.size, file_bytes
            ));
        }

        let digest_hex = format!("{:x}", hasher.finalize());
        if digest_hex != file.sha256 {
            let _ = fs::remove_file(&part);
            return Err(format!("模型文件 {} SHA-256 校验失败", file.file_name));
        }

        if dest.exists() {
            fs::remove_file(&dest).map_err(|e| format!("替换旧模型文件失败：{e}"))?;
        }
        fs::rename(&part, &dest).map_err(|e| format!("保存模型文件失败：{e}"))?;
        completed_before += file.size;

        let _ = app.emit(
            MODEL_DOWNLOAD_PROGRESS_EV,
            ModelDownloadProgress {
                model_id: spec.id.to_string(),
                file_name: file.file_name.to_string(),
                file_index: idx + 1,
                file_count: spec.files.len(),
                downloaded_bytes: completed_before,
                total_bytes: total_all,
                stage: "verified".to_string(),
            },
        );
    }

    Ok(())
}

fn verify_sha256(path: &Path, expected_hex: &str) -> Result<bool, String> {
    let mut fp = fs::File::open(path).map_err(|e| format!("读取模型校验文件失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n =
            std::io::Read::read(&mut fp, &mut buf).map_err(|e| format!("校验模型文件失败：{e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()) == expected_hex)
}

#[tauri::command]
pub async fn model_cancel_download(
    state: State<'_, ModelManagerState>,
    model_id: String,
) -> Result<(), String> {
    if let Some(tx) = state.active_cancels.lock().await.get(&model_id) {
        let _ = tx.send(true);
    }
    Ok(())
}

#[cfg(target_os = "windows")]
async fn extract_dlls_from_zip(zip_path: PathBuf, dest_dir: PathBuf) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let zip_str = zip_path.to_string_lossy().replace('\'', "''");
        let dest_str = dest_dir.to_string_lossy().replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
             $z = [System.IO.Compression.ZipFile]::OpenRead('{zip_str}'); \
             try {{ \
               foreach ($e in $z.Entries) {{ \
                 if ($e.Name -and $e.Name.ToLowerInvariant().EndsWith('.dll')) {{ \
                   $out = Join-Path '{dest_str}' $e.Name; \
                   [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $out, $true); \
                 }} \
               }} \
             }} finally {{ $z.Dispose() }}"
        );
        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("启动解压进程失败：{e}"))?;
        if !status.success() {
            return Err("解压 GPU 加速包失败（请确认压缩包完整且磁盘空间充足）".to_string());
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("解压线程异常：{e}"))?
}

#[cfg(not(target_os = "windows"))]
async fn extract_dlls_from_zip(_zip_path: PathBuf, _dest_dir: PathBuf) -> Result<(), String> {
    Err("CUDA GPU 加速包仅支持 Windows 平台".to_string())
}

async fn download_cuda_runtime(
    app: &AppHandle,
    tmp_dir: &Path,
    runtime_dir: &Path,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("mhxy-tools/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("创建下载客户端失败：{e}"))?;

    let total_all: u64 = GPU_CUDA13_ARCHIVES.iter().map(|a| a.approx_size).sum();
    let mut completed_before: u64 = 0;

    for (idx, archive) in GPU_CUDA13_ARCHIVES.iter().enumerate() {
        let zip_path = tmp_dir.join(archive.file_name);
        let part_path = tmp_dir.join(format!("{}.part", archive.file_name));
        let _ = fs::remove_file(&part_path);
        let _ = fs::remove_file(&zip_path);

        let mut resp = client
            .get(archive.url)
            .send()
            .await
            .map_err(|e| format!("请求 {} 失败：{e}", archive.file_name))?;
        if !resp.status().is_success() {
            return Err(format!(
                "下载 {} 返回状态码 {}",
                archive.file_name,
                resp.status()
            ));
        }

        let mut fp = fs::File::create(&part_path).map_err(|e| format!("创建临时文件失败：{e}"))?;
        let mut file_bytes: u64 = 0;
        let mut last_emit = std::time::Instant::now();

        loop {
            if *cancel_rx.borrow() {
                drop(fp);
                let _ = fs::remove_file(&part_path);
                return Err("已取消 GPU 加速包下载".into());
            }
            let chunk = tokio::select! {
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        drop(fp);
                        let _ = fs::remove_file(&part_path);
                        return Err("已取消 GPU 加速包下载".into());
                    }
                    continue;
                }
                res = resp.chunk() => {
                    res.map_err(|e| format!("读取 {} 数据流失败：{e}", archive.file_name))?
                }
            };
            let Some(bytes) = chunk else {
                break;
            };
            fp.write_all(&bytes)
                .map_err(|e| format!("写入 {} 失败：{e}", archive.file_name))?;
            file_bytes += bytes.len() as u64;

            if last_emit.elapsed().as_millis() >= 200 {
                last_emit = std::time::Instant::now();
                let _ = app.emit(
                    MODEL_DOWNLOAD_PROGRESS_EV,
                    ModelDownloadProgress {
                        model_id: GPU_CUDA13_RUNTIME_ID.to_string(),
                        file_name: archive.file_name.to_string(),
                        file_index: idx + 1,
                        file_count: GPU_CUDA13_ARCHIVES.len(),
                        downloaded_bytes: (completed_before + file_bytes).min(total_all),
                        total_bytes: total_all,
                        stage: "downloading".to_string(),
                    },
                );
            }
        }
        fp.flush().map_err(|e| format!("刷新临时文件失败：{e}"))?;
        drop(fp);
        fs::rename(&part_path, &zip_path).map_err(|e| format!("保存临时压缩包失败：{e}"))?;

        let _ = app.emit(
            MODEL_DOWNLOAD_PROGRESS_EV,
            ModelDownloadProgress {
                model_id: GPU_CUDA13_RUNTIME_ID.to_string(),
                file_name: archive.file_name.to_string(),
                file_index: idx + 1,
                file_count: GPU_CUDA13_ARCHIVES.len(),
                downloaded_bytes: (completed_before + file_bytes).min(total_all),
                total_bytes: total_all,
                stage: "extracting".to_string(),
            },
        );
        extract_dlls_from_zip(zip_path.clone(), runtime_dir.to_path_buf()).await?;
        let _ = fs::remove_file(&zip_path);
        completed_before += file_bytes.max(archive.approx_size);
    }

    if !runtime_dir.join("onnxruntime.dll").is_file()
        || !runtime_dir.join("onnxruntime_providers_cuda.dll").is_file()
    {
        return Err("解压完成但缺少 onnxruntime.dll 或 onnxruntime_providers_cuda.dll".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn model_remove(app: AppHandle, model_id: String) -> Result<(), String> {
    if model_id == GPU_CUDA13_RUNTIME_ID {
        let root = models_root(&app)?;
        let runtime_dir = root.join(RUNTIME_DIR);
        let tmp_dir = root.join(RUNTIME_TMP_DIR);
        if tmp_dir.exists() {
            let _ = fs::remove_dir_all(&tmp_dir);
        }
        if runtime_dir.exists() {
            fs::remove_dir_all(&runtime_dir).map_err(|e| format!("删除 GPU 运行库失败：{e}"))?;
        }
        return Ok(());
    }
    if !valid_model_id(&model_id) || model_id == "_runtime" {
        return Err("不支持移除该模型目录".into());
    }
    let dir = model_dir(&app, &model_id)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除模型目录失败：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn model_open_dir(app: AppHandle) -> Result<(), String> {
    let root = models_root(&app)?;
    fs::create_dir_all(&root).map_err(|e| format!("创建模型目录失败：{e}"))?;
    crate::open_with_system(root.as_os_str()).map_err(|e| format!("打开模型目录失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_id_validation_blocks_traversal() {
        assert!(valid_model_id("ocr-medium"));
        assert!(valid_model_id("ocr_server_1"));
        assert!(!valid_model_id(""));
        assert!(!valid_model_id("../etc"));
        assert!(!valid_model_id("a/b"));
        assert!(!valid_model_id("OCR-BIG"));
    }

    #[test]
    fn remote_specs_have_valid_sha256() {
        for spec in REMOTE_SPECS {
            for f in spec.files {
                assert_eq!(f.sha256.len(), 64);
                assert!(f.sha256.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')));
                assert!(f.size > 0);
            }
        }
    }
}
