use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

const CONFIG_FILE: &str = "ai_config.json";
pub const DEFAULT_COMPACT_THRESHOLD_CHARS: usize = 24_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderKind {
    #[default]
    Openai,
    Anthropic,
    Ollama,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AiConfig {
    pub provider: AiProviderKind,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub compact_threshold_chars: usize,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: AiProviderKind::Openai,
            base_url: "https://api.openai.com/v1".into(),
            api_key: String::new(),
            model: "gpt-4o-mini".into(),
            compact_threshold_chars: DEFAULT_COMPACT_THRESHOLD_CHARS,
        }
    }
}

/// 返回给前端的脱敏配置：永远不向前端回传完整 API Key
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConfigView {
    pub provider: AiProviderKind,
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub api_key_masked: String,
    pub compact_threshold_chars: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiConfigInput {
    pub provider: AiProviderKind,
    pub base_url: String,
    /// None 表示保留现有 Key；Some("") 表示清空；Some(non_empty) 表示更新
    pub api_key: Option<String>,
    pub model: String,
    pub compact_threshold_chars: Option<usize>,
}

pub fn mask_key(key: &str) -> String {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "****".into();
    }
    let prefix: String = chars.iter().take(4).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{prefix}****{suffix}")
}

impl From<&AiConfig> for AiConfigView {
    fn from(cfg: &AiConfig) -> Self {
        Self {
            provider: cfg.provider,
            base_url: cfg.base_url.clone(),
            model: cfg.model.clone(),
            has_api_key: !cfg.api_key.trim().is_empty(),
            api_key_masked: mask_key(&cfg.api_key),
            compact_threshold_chars: cfg.compact_threshold_chars,
        }
    }
}

pub fn load_config(data_dir: &Path) -> Result<AiConfig, String> {
    let path = data_dir.join(CONFIG_FILE);
    if !path.exists() {
        return Ok(AiConfig::default());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取 AI 配置失败: {e}"))?;
    let mut cfg: AiConfig =
        serde_json::from_str(&text).map_err(|e| format!("解析 AI 配置失败: {e}"))?;
    if cfg.compact_threshold_chars < 4_000 {
        cfg.compact_threshold_chars = DEFAULT_COMPACT_THRESHOLD_CHARS;
    }
    Ok(cfg)
}

pub fn save_config(data_dir: &Path, input: AiConfigInput) -> Result<AiConfigView, String> {
    let mut current = load_config(data_dir).unwrap_or_default();
    current.provider = input.provider;
    current.base_url = input.base_url.trim().trim_end_matches('/').to_string();
    current.model = input.model.trim().to_string();
    if let Some(key) = input.api_key {
        current.api_key = key.trim().to_string();
    }
    if let Some(threshold) = input.compact_threshold_chars {
        current.compact_threshold_chars = threshold.clamp(4_000, 200_000);
    }

    let path = data_dir.join(CONFIG_FILE);
    let tmp = data_dir.join(format!("{CONFIG_FILE}.tmp"));
    let json =
        serde_json::to_string_pretty(&current).map_err(|e| format!("序列化 AI 配置失败: {e}"))?;
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入 AI 配置失败: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("保存 AI 配置失败: {e}"))?;
    Ok(AiConfigView::from(&current))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_key_handles_short_and_long_keys() {
        assert_eq!(mask_key(""), "");
        assert_eq!(mask_key("123456"), "****");
        assert_eq!(mask_key("sk-1234567890abcd"), "sk-1****abcd");
    }
}
