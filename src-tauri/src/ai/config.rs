use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

const CONFIG_FILE: &str = "ai_config.json";
pub const DEFAULT_CONTEXT_WINDOW_TOKENS: usize = 128_000;
pub const MIN_CONTEXT_WINDOW_TOKENS: usize = 4_000;
pub const MAX_CONTEXT_WINDOW_TOKENS: usize = 2_000_000;
/// 估算中英文混排：约 1.2 字符 ≈ 1 token，在达到模型上下文窗口的 70% 时触发自动摘要压缩
const COMPACT_TRIGGER_RATIO: f64 = 0.70;
const EST_CHARS_PER_TOKEN: f64 = 1.2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderKind {
    #[default]
    Openai,
    Anthropic,
    Ollama,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ThinkingEffort {
    #[default]
    Default,
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AiConfig {
    pub provider: AiProviderKind,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    /// 模型上下文窗口大小（Tokens）
    pub context_window_tokens: usize,
    /// 推理思考强度（Default 表示不向接口传参数，兼容非推理模型）
    pub thinking_effort: ThinkingEffort,
    /// 旧字段保留兼容（新配置以 context_window_tokens 自动计算压缩阈值）
    pub compact_threshold_chars: usize,
}

impl Default for AiConfig {
    fn default() -> Self {
        let context_window_tokens = DEFAULT_CONTEXT_WINDOW_TOKENS;
        Self {
            provider: AiProviderKind::Openai,
            base_url: "https://api.openai.com/v1".into(),
            api_key: String::new(),
            model: "gpt-4o-mini".into(),
            context_window_tokens,
            thinking_effort: ThinkingEffort::Default,
            compact_threshold_chars: derive_compact_threshold_chars(context_window_tokens),
        }
    }
}

pub fn derive_compact_threshold_chars(context_window_tokens: usize) -> usize {
    let clamped = context_window_tokens.clamp(MIN_CONTEXT_WINDOW_TOKENS, MAX_CONTEXT_WINDOW_TOKENS);
    ((clamped as f64) * COMPACT_TRIGGER_RATIO * EST_CHARS_PER_TOKEN).round() as usize
}

/// 返回给前端的脱敏配置：永远不向前端回传完整 API Key
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConfigView {
    pub provider: AiProviderKind,
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub api_key_masked: String,
    pub context_window_tokens: usize,
    pub thinking_effort: ThinkingEffort,
    pub compact_threshold_chars: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiConfigInput {
    pub provider: AiProviderKind,
    pub base_url: String,
    /// None 表示保留现有 Key；Some("") 表示清空；Some(non_empty) 表示更新
    pub api_key: Option<String>,
    pub model: String,
    pub context_window_tokens: Option<usize>,
    pub thinking_effort: Option<ThinkingEffort>,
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
            context_window_tokens: cfg.context_window_tokens,
            thinking_effort: cfg.thinking_effort,
            compact_threshold_chars: derive_compact_threshold_chars(cfg.context_window_tokens),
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
    if cfg.context_window_tokens < MIN_CONTEXT_WINDOW_TOKENS {
        cfg.context_window_tokens = DEFAULT_CONTEXT_WINDOW_TOKENS;
    }
    cfg.context_window_tokens = cfg
        .context_window_tokens
        .clamp(MIN_CONTEXT_WINDOW_TOKENS, MAX_CONTEXT_WINDOW_TOKENS);
    cfg.compact_threshold_chars = derive_compact_threshold_chars(cfg.context_window_tokens);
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
    if let Some(tokens) = input.context_window_tokens {
        current.context_window_tokens =
            tokens.clamp(MIN_CONTEXT_WINDOW_TOKENS, MAX_CONTEXT_WINDOW_TOKENS);
    }
    if let Some(effort) = input.thinking_effort {
        current.thinking_effort = effort;
    }
    current.compact_threshold_chars = derive_compact_threshold_chars(current.context_window_tokens);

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
