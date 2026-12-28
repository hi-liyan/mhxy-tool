//! 只读、非递归的截图目录监听模块。
//!
//! 严格限制：
//! - 绝不接触任何游戏进程、内存或窗口句柄；
//! - 拒绝直接监听包含游戏主程序/资源包（my.exe / mhxy.exe / *.wdf）的根目录；
//! - 仅对通过魔数头尾校验的 .png/.jpg/.jpeg/.bmp 新增图片执行只读打开。

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;

const EV_WATCHER_IMAGE: &str = "cixin-watcher-image";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Default)]
pub struct WatcherState {
    inner: Mutex<Option<ActiveWatcher>>,
}

struct ActiveWatcher {
    dirs: Vec<String>,
    handle: JoinHandle<()>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WatcherImagePayload {
    pub path: String,
    pub mime: String,
    pub data_base64: String,
}

#[derive(Serialize)]
pub struct WatchStatus {
    pub running: bool,
    pub dirs: Vec<String>,
}

fn is_game_root_dir(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name == "my.exe" || name == "mhxy.exe" || name.ends_with(".wdf") {
            return true;
        }
    }
    false
}

/// 解析并校验截图目录：若用户误选游戏根目录或 screen 父目录，自动定位至 screen\jd / screen\wm。
pub(crate) fn resolve_screenshot_dirs(input: &str) -> Result<Vec<String>, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("目录路径不能为空".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_dir() {
        return Err(format!("目录不存在或无法访问: {trimmed}"));
    }

    if is_game_root_dir(&path) {
        let candidates = [
            path.join("screen").join("jd"),
            path.join("screen").join("wm"),
        ];
        let found: Vec<String> = candidates
            .into_iter()
            .filter(|p| p.is_dir())
            .map(|p| p.display().to_string())
            .collect();
        if !found.is_empty() {
            return Ok(found);
        }
        return Err("检测到游戏根目录，请选择截图子目录（如 screen\\jd 或 screen\\wm）".into());
    }

    let jd = path.join("jd");
    let wm = path.join("wm");
    if jd.is_dir() || wm.is_dir() {
        let mut found = Vec::new();
        if jd.is_dir() {
            found.push(jd.display().to_string());
        }
        if wm.is_dir() {
            found.push(wm.display().to_string());
        }
        return Ok(found);
    }

    Ok(vec![path.display().to_string()])
}

fn has_image_ext(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "bmp"
    )
}

/// 校验图片魔数头与文件尾完整性，防止读到游戏尚未写完的半张图。
pub(crate) fn detect_valid_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 16 {
        return None;
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        // PNG 末尾必须包含 IEND 块
        if bytes.windows(4).rev().take(16).any(|w| w == b"IEND") {
            return Some("image/png");
        }
        return None;
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        // JPEG 末尾必须为 EOI 标记 FF D9
        let tail = &bytes[bytes.len().saturating_sub(8)..];
        if tail.windows(2).any(|w| w == [0xFF, 0xD9]) {
            return Some("image/jpeg");
        }
        return None;
    }
    if bytes.starts_with(b"BM") && bytes.len() >= 54 {
        let declared_size = u32::from_le_bytes([bytes[2], bytes[3], bytes[4], bytes[5]]) as usize;
        if declared_size >= 54 && bytes.len() >= declared_size {
            return Some("image/bmp");
        }
    }
    None
}

fn snapshot_dir_files(dirs: &[PathBuf]) -> HashMap<PathBuf, SystemTime> {
    let mut map = HashMap::new();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() && has_image_ext(&p) {
                if let Ok(meta) = entry.metadata() {
                    if let Ok(mtime) = meta.modified() {
                        map.insert(p, mtime);
                    }
                }
            }
        }
    }
    map
}

async fn read_image_with_retry(path: &Path) -> Option<WatcherImagePayload> {
    // 80ms 防抖等待写盘完成
    tokio::time::sleep(Duration::from_millis(80)).await;
    for attempt in 0..2 {
        if let Ok(bytes) = fs::read(path) {
            if let Some(mime) = detect_valid_image_mime(&bytes) {
                return Some(WatcherImagePayload {
                    path: path.display().to_string(),
                    mime: mime.to_string(),
                    data_base64: STANDARD.encode(&bytes),
                });
            }
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    None
}

#[tauri::command]
pub async fn cixin_pick_dir() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let output = tokio::task::spawn_blocking(|| {
            use std::os::windows::process::CommandExt;
            let script = concat!(
                "Add-Type -AssemblyName System.Windows.Forms;",
                "$d = New-Object System.Windows.Forms.FolderBrowserDialog;",
                "$d.Description = '选择梦幻西游截图目录（如 screen\\jd 或 screen\\wm）';",
                "$d.ShowNewFolderButton = $false;",
                "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }"
            );
            std::process::Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
        })
        .await
        .map_err(|e| format!("打开目录选择器失败: {e}"))?
        .map_err(|e| format!("调用目录选择器失败: {e}"))?;

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            Ok(None)
        } else {
            Ok(Some(selected))
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("当前系统请直接在输入框填写截图目录路径".into())
    }
}

#[tauri::command]
pub fn cixin_resolve_dirs(input_path: String) -> Result<Vec<String>, String> {
    resolve_screenshot_dirs(&input_path)
}

#[tauri::command]
pub async fn cixin_watch_start(
    app: AppHandle,
    state: State<'_, WatcherState>,
    dirs: Vec<String>,
) -> Result<Vec<String>, String> {
    let mut resolved_strs = Vec::new();
    for raw in dirs {
        for item in resolve_screenshot_dirs(&raw)? {
            if !resolved_strs.contains(&item) {
                resolved_strs.push(item);
            }
        }
    }
    if resolved_strs.is_empty() {
        return Err("请先指定至少一个有效的截图目录".into());
    }

    let watch_paths: Vec<PathBuf> = resolved_strs.iter().map(PathBuf::from).collect();
    let mut known = snapshot_dir_files(&watch_paths);
    let dirs_clone = resolved_strs.clone();

    let handle = tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(250));
        loop {
            ticker.tick().await;
            for dir in &watch_paths {
                let Ok(entries) = fs::read_dir(dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_file() || !has_image_ext(&path) {
                        continue;
                    }
                    let Ok(meta) = entry.metadata() else {
                        continue;
                    };
                    let Ok(mtime) = meta.modified() else {
                        continue;
                    };
                    let is_new = match known.get(&path) {
                        Some(prev) => mtime > *prev,
                        None => true,
                    };
                    if !is_new {
                        continue;
                    }
                    known.insert(path.clone(), mtime);
                    if let Some(payload) = read_image_with_retry(&path).await {
                        let _ = app.emit_to("main", EV_WATCHER_IMAGE, payload);
                    }
                }
            }
        }
    });

    let mut guard = state.inner.lock().await;
    if let Some(old) = guard.take() {
        old.handle.abort();
    }
    *guard = Some(ActiveWatcher {
        dirs: dirs_clone,
        handle,
    });

    Ok(resolved_strs)
}

#[tauri::command]
pub async fn cixin_watch_stop(state: State<'_, WatcherState>) -> Result<(), String> {
    let mut guard = state.inner.lock().await;
    if let Some(old) = guard.take() {
        old.handle.abort();
    }
    Ok(())
}

#[tauri::command]
pub async fn cixin_watch_status(state: State<'_, WatcherState>) -> Result<WatchStatus, String> {
    let guard = state.inner.lock().await;
    match guard.as_ref() {
        Some(active) => Ok(WatchStatus {
            running: !active.handle.is_finished(),
            dirs: active.dirs.clone(),
        }),
        None => Ok(WatchStatus {
            running: false,
            dirs: Vec::new(),
        }),
    }
}

/// 读取指定截图目录中最新修改的一张有效图片（非递归、只读）
#[tauri::command]
pub async fn cixin_read_latest(dirs: Vec<String>) -> Result<WatcherImagePayload, String> {
    let mut resolved_strs = Vec::new();
    for raw in dirs {
        for item in resolve_screenshot_dirs(&raw)? {
            if !resolved_strs.contains(&item) {
                resolved_strs.push(item);
            }
        }
    }
    if resolved_strs.is_empty() {
        return Err("请先指定至少一个有效的截图目录".into());
    }

    let mut newest: Option<(SystemTime, PathBuf)> = None;
    for dir_str in &resolved_strs {
        let Ok(entries) = fs::read_dir(dir_str) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() || !has_image_ext(&path) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let Ok(mtime) = meta.modified() else {
                continue;
            };
            if newest.as_ref().is_none_or(|(t, _)| mtime > *t) {
                newest = Some((mtime, path));
            }
        }
    }

    let (_, latest_path) = newest.ok_or_else(|| "目标目录中暂无截图文件".to_string())?;
    let bytes = fs::read(&latest_path).map_err(|e| format!("读取截图失败: {e}"))?;
    let mime = detect_valid_image_mime(&bytes)
        .ok_or_else(|| "最新截图文件格式无效或尚未写入完成".to_string())?;
    Ok(WatcherImagePayload {
        path: latest_path.display().to_string(),
        mime: mime.to_string(),
        data_base64: STANDARD.encode(&bytes),
    })
}

/// 调用 Windows 10/11 原生 Windows.Media.Ocr 识别截图左上角「地图名[X,Y]」裁剪图。
#[tauri::command]
pub async fn cixin_ocr_hud(image_base64: String) -> Result<String, String> {
    if image_base64.trim().is_empty() {
        return Ok(String::new());
    }
    #[cfg(target_os = "windows")]
    {
        let b64 = image_base64.trim().to_string();
        let output = tokio::task::spawn_blocking(move || {
            use std::io::Write;
            use std::os::windows::process::CommandExt;
            use std::process::Stdio;
            let script = concat!(
                "Add-Type -AssemblyName System.Runtime.WindowsRuntime;",
                "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0];",
                "function Await($t, $rt) { $m = $asTaskGeneric.MakeGenericMethod($rt); $nt = $m.Invoke($null, @($t)); $nt.Wait(-1) | Out-Null; $nt.Result };",
                "[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime];",
                "[void][Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime];",
                "$b64 = [Console]::In.ReadToEnd().Trim();",
                "if (-not $b64) { exit 0 };",
                "$lang = [Windows.Globalization.Language]::new('zh-Hans-CN');",
                "$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang);",
                "if (-not $ocr) { $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() };",
                "if (-not $ocr) { exit 0 };",
                "$bytes = [Convert]::FromBase64String($b64);",
                "$ras = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new();",
                "$w = [Windows.Storage.Streams.DataWriter]::new($ras);",
                "$w.WriteBytes($bytes);",
                "[void](Await ($w.StoreAsync()) ([uint32]));",
                "$ras.Seek(0);",
                "$dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder]);",
                "$sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]);",
                "$res = Await ($ocr.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult]);",
                "$sb.Dispose(); $ras.Dispose();",
                "[Console]::Out.Write($res.Text)"
            );
            let mut child = std::process::Command::new("powershell")
                .args(["-NoProfile", "-Command", script])
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()?;
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(b64.as_bytes());
            }
            child.wait_with_output()
        })
        .await
        .map_err(|e| format!("OCR 线程执行失败: {e}"))?
        .map_err(|e| format!("调用 Windows OCR 失败: {e}"))?;

        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = image_base64;
        Ok(String::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_png_and_jpeg_completeness() {
        let incomplete_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRabcd";
        assert_eq!(detect_valid_image_mime(incomplete_png), None);

        let mut complete_png = incomplete_png.to_vec();
        complete_png.extend_from_slice(b"IEND\xaeB`\x82");
        assert_eq!(detect_valid_image_mime(&complete_png), Some("image/png"));

        let incomplete_jpg = vec![
            0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0, 0, 0, 0, 0, 0, 0, 0,
        ];
        assert_eq!(detect_valid_image_mime(&incomplete_jpg), None);

        let mut complete_jpg = incomplete_jpg;
        complete_jpg.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(detect_valid_image_mime(&complete_jpg), Some("image/jpeg"));
    }

    #[test]
    fn rejects_game_root_without_screen_subdirs() {
        let dir = std::env::temp_dir().join(format!("xuanzhi-root-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("my.exe"), b"stub").unwrap();
        assert!(resolve_screenshot_dirs(&dir.display().to_string()).is_err());

        let jd = dir.join("screen").join("jd");
        fs::create_dir_all(&jd).unwrap();
        let resolved = resolve_screenshot_dirs(&dir.display().to_string()).unwrap();
        assert_eq!(resolved, vec![jd.display().to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }
}
