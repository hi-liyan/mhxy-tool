//! 降妖伏魔助手独立数据存储模块。
//!
//! - 日志文件：`xiangyao_log.json`（与记账 `data.json`、抓鬼 `zhuagui_log.json` 严格隔离）
//! - 本地离线 OCR 自学习档案：`xiangyao_ocr_profile.json`
//! - 写盘严格保持「临时文件 + rename」原子写入，读取失败直接报错，绝不静默覆盖。

use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

static XIANGYAO_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn io_guard() -> std::sync::MutexGuard<'static, ()> {
    XIANGYAO_IO_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

const LOG_FILE: &str = "xiangyao_log.json";
const OCR_PROFILE_FILE: &str = "xiangyao_ocr_profile.json";

fn atomic_write(path: &Path, content: &str, label: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut f = fs::File::create(&tmp).map_err(|e| format!("写入{label}临时文件失败: {e}"))?;
        f.write_all(content.as_bytes())
            .map_err(|e| format!("写入{label}临时文件失败: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("刷盘{label}临时文件失败: {e}"))?;
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("替换{label}失败: {e}"));
    }
    Ok(())
}

fn load_json_file(app: &AppHandle, file_name: &str, label: &str) -> Result<Option<String>, String> {
    let _guard = io_guard();
    let path = crate::data_dir(app)?.join(file_name);
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取{label}失败: {e}"))?;
    serde_json::from_str::<serde_json::Value>(&text)
        .map_err(|e| format!("{label}格式已损坏，已停止加载以避免覆盖: {e}"))?;
    Ok(Some(text))
}

fn save_json_file(
    app: &AppHandle,
    file_name: &str,
    content: &str,
    label: &str,
) -> Result<(), String> {
    let _guard = io_guard();
    serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("{label}不是合法 JSON: {e}"))?;
    let path = crate::data_dir(app)?.join(file_name);
    atomic_write(&path, content, label)
}

#[tauri::command]
pub fn xiangyao_load_log(app: AppHandle) -> Result<Option<String>, String> {
    load_json_file(&app, LOG_FILE, "降妖伏魔日志")
}

#[tauri::command]
pub fn xiangyao_save_log(app: AppHandle, content: String) -> Result<(), String> {
    save_json_file(&app, LOG_FILE, &content, "降妖伏魔日志")
}

#[tauri::command]
pub fn xiangyao_load_ocr_profile(app: AppHandle) -> Result<Option<String>, String> {
    load_json_file(&app, OCR_PROFILE_FILE, "降妖伏魔识别档案")
}

#[tauri::command]
pub fn xiangyao_save_ocr_profile(app: AppHandle, content: String) -> Result<(), String> {
    save_json_file(&app, OCR_PROFILE_FILE, &content, "降妖伏魔识别档案")
}
