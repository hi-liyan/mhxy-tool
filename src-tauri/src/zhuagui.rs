//! 抓鬼助手独立数据存储模块。
//!
//! - 日志文件：`zhuagui_log.json`（与记账 `data.json` 隔离）
//! - 本地离线 OCR 自学习经验：`zhuagui_ocr_profile.json`
//! - 写盘严格保持「临时文件 + rename」原子写入，读取失败直接报错，绝不静默覆盖。

use std::fs;
use std::path::Path;
use tauri::AppHandle;

const LOG_FILE: &str = "zhuagui_log.json";
const OCR_PROFILE_FILE: &str = "zhuagui_ocr_profile.json";

fn read_json_optional(path: &Path, label: &str) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|e| format!("读取{label}失败: {e}"))
}

fn write_json_atomic(path: &Path, json: &str, label: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建数据目录失败: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入{label}临时文件失败: {e}"))?;
    // Windows 下 rename 到已存在文件可能失败，先尝试直接 rename，失败时先删旧文件再 rename
    if fs::rename(&tmp, path).is_err() {
        if path.exists() {
            fs::remove_file(path).map_err(|e| format!("替换{label}失败: {e}"))?;
        }
        fs::rename(&tmp, path).map_err(|e| format!("保存{label}失败: {e}"))?;
    }
    Ok(())
}

/// 读取抓鬼日志文件（不存在返回 None；读取失败返回错误以免覆盖）。
#[tauri::command]
pub fn zhuagui_load_log(app: AppHandle) -> Result<Option<String>, String> {
    let path = crate::data_dir(&app)?.join(LOG_FILE);
    read_json_optional(&path, "抓鬼日志")
}

/// 原子写入抓鬼日志。
#[tauri::command]
pub fn zhuagui_save_log(app: AppHandle, json: String) -> Result<(), String> {
    let path = crate::data_dir(&app)?.join(LOG_FILE);
    write_json_atomic(&path, &json, "抓鬼日志")
}

/// 读取本地离线 OCR 经验沉淀文件（不存在返回 None）。
#[tauri::command]
pub fn zhuagui_load_ocr_profile(app: AppHandle) -> Result<Option<String>, String> {
    let path = crate::data_dir(&app)?.join(OCR_PROFILE_FILE);
    read_json_optional(&path, "抓鬼 OCR 经验文件")
}

/// 原子写入本地离线 OCR 经验沉淀文件。
#[tauri::command]
pub fn zhuagui_save_ocr_profile(app: AppHandle, json: String) -> Result<(), String> {
    let path = crate::data_dir(&app)?.join(OCR_PROFILE_FILE);
    write_json_atomic(&path, &json, "抓鬼 OCR 经验文件")
}

/// 复用现有 AI 助手供应商，对低置信度的「任务栏裁剪小图 + OCR 原文」做单次多模态校准。
/// 仅返回模型输出的 JSON 文本，不保存任何截图，不接触游戏进程。
#[tauri::command]
pub async fn zhuagui_ai_calibrate(
    app: AppHandle,
    image_data_url: String,
    ocr_text: String,
) -> Result<String, String> {
    let dir = crate::data_dir(&app)?;
    let cfg = crate::ai::config::load_config(&dir)?;
    let system_prompt = concat!(
        "你是梦幻西游抓鬼任务栏 OCR 校准器。",
        "请对比用户提供的任务栏裁剪图片与本地 OCR 原文，只输出一个合法 JSON 对象，不要 markdown 代码块或多余解释。",
        "字段如下：",
        "{\"tasks\":[{\"kind\":\"small|big\",\"mapName\":\"标准中文地图名\",\"x\":数字,\"y\":数字,",
        "\"archetype\":\"mamian|niutou|jiangshi|yegui|kulou|variant|unknown\",",
        "\"usedEye\":true|false,\"round\":1到10的整数或null,\"rawMapToken\":\"OCR认错的原地名片段或空字符串\"}],",
        "\"suggestedMode\":\"raw|contrast|yellow_text\"}"
    );
    let user_text = format!(
        "本地 Windows OCR 原文：\n{}\n\n请以图片为准校准并输出 JSON。",
        ocr_text.trim()
    );
    let images = if image_data_url.trim().starts_with("data:image/") {
        vec![crate::ai::sessions::AiImage {
            id: "zg-crop".to_string(),
            name: "task-crop.png".to_string(),
            data_url: image_data_url.trim().to_string(),
        }]
    } else {
        Vec::new()
    };
    let messages = vec![crate::ai::provider::ProviderMessage::User {
        text: user_text,
        images,
    }];
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("创建网络客户端失败: {e}"))?;
    let (_tx, mut rx) = tokio::sync::watch::channel(false);
    let resp =
        crate::ai::provider::stream_chat(&client, &cfg, system_prompt, &messages, &[], &mut rx, |_| {})
            .await?;
    Ok(resp.text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_and_read_roundtrip() {
        let dir = std::env::temp_dir().join(format!("mhxy-zhuagui-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join(LOG_FILE);

        assert_eq!(read_json_optional(&path, "抓鬼日志").unwrap(), None);
        write_json_atomic(&path, r#"{"entries":[1]}"#, "抓鬼日志").unwrap();
        assert_eq!(
            read_json_optional(&path, "抓鬼日志").unwrap().as_deref(),
            Some(r#"{"entries":[1]}"#)
        );
        // 覆盖写入仍保持原子与无残留 tmp 文件
        write_json_atomic(&path, r#"{"entries":[1,2]}"#, "抓鬼日志").unwrap();
        assert_eq!(
            read_json_optional(&path, "抓鬼日志").unwrap().as_deref(),
            Some(r#"{"entries":[1,2]}"#)
        );
        assert!(!path.with_extension("json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
