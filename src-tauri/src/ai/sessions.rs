use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const SESSIONS_FILE: &str = "ai_sessions.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiImage {
    pub id: String,
    pub name: String,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiToolCallLog {
    pub id: String,
    pub name: String,
    pub args_preview: String,
    pub result_preview: String,
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiMessage {
    pub id: String,
    /// "user" | "assistant"
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub images: Vec<AiImage>,
    #[serde(default)]
    pub tool_calls: Vec<AiToolCallLog>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiSession {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub compacted_count: usize,
    #[serde(default)]
    pub messages: Vec<AiMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiSessionSummary {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub message_count: usize,
    pub has_summary: bool,
    pub context_chars: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct SessionsStore {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    sessions: Vec<AiSession>,
}

fn default_version() -> u32 {
    1
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn gen_id(prefix: &str) -> String {
    let ns = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{prefix}_{ns:x}")
}

/// 估算当前尚未压缩的上下文字符数（不含图片 base64 正文，图片按固定配额估算）
pub fn estimate_context_chars(session: &AiSession) -> usize {
    let mut total = session.summary.chars().count();
    for msg in session.messages.iter().skip(session.compacted_count) {
        total += msg.content.chars().count();
        for tc in &msg.tool_calls {
            total += tc.args_preview.chars().count() + tc.result_preview.chars().count();
        }
        total += msg.images.len() * 1_200;
    }
    total
}

impl From<&AiSession> for AiSessionSummary {
    fn from(s: &AiSession) -> Self {
        Self {
            id: s.id.clone(),
            title: s.title.clone(),
            created_at: s.created_at,
            updated_at: s.updated_at,
            message_count: s.messages.len(),
            has_summary: !s.summary.trim().is_empty(),
            context_chars: estimate_context_chars(s),
        }
    }
}

fn load_store(data_dir: &Path) -> Result<SessionsStore, String> {
    let path = data_dir.join(SESSIONS_FILE);
    if !path.exists() {
        return Ok(SessionsStore {
            version: 1,
            sessions: Vec::new(),
        });
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取 AI 会话失败: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("解析 AI 会话失败: {e}"))
}

fn save_store(data_dir: &Path, store: &SessionsStore) -> Result<(), String> {
    let path = data_dir.join(SESSIONS_FILE);
    let tmp = data_dir.join(format!("{SESSIONS_FILE}.tmp"));
    let json = serde_json::to_string(store).map_err(|e| format!("序列化 AI 会话失败: {e}"))?;
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入 AI 会话失败: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("保存 AI 会话失败: {e}"))?;
    Ok(())
}

pub fn list_sessions(data_dir: &Path) -> Result<Vec<AiSessionSummary>, String> {
    let mut store = load_store(data_dir)?;
    store
        .sessions
        .sort_by_key(|a| std::cmp::Reverse(a.updated_at));
    Ok(store.sessions.iter().map(AiSessionSummary::from).collect())
}

pub fn get_session(data_dir: &Path, id: &str) -> Result<AiSession, String> {
    let store = load_store(data_dir)?;
    store
        .sessions
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| "找不到该对话会话".into())
}

pub fn create_session(data_dir: &Path, title: Option<String>) -> Result<AiSession, String> {
    let mut store = load_store(data_dir)?;
    let now = now_ms();
    let title = title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "新会话".into());
    let session = AiSession {
        id: gen_id("sess"),
        title,
        created_at: now,
        updated_at: now,
        summary: String::new(),
        compacted_count: 0,
        messages: Vec::new(),
    };
    store.sessions.insert(0, session.clone());
    save_store(data_dir, &store)?;
    Ok(session)
}

pub fn upsert_session(data_dir: &Path, session: AiSession) -> Result<(), String> {
    let mut store = load_store(data_dir)?;
    if let Some(pos) = store.sessions.iter().position(|s| s.id == session.id) {
        store.sessions[pos] = session;
    } else {
        store.sessions.insert(0, session);
    }
    save_store(data_dir, &store)
}

pub fn rename_session(
    data_dir: &Path,
    id: &str,
    title: String,
) -> Result<AiSessionSummary, String> {
    let title = title.trim().to_string();
    if title.is_empty() {
        return Err("会话标题不能为空".into());
    }
    let mut store = load_store(data_dir)?;
    let sess = store
        .sessions
        .iter_mut()
        .find(|s| s.id == id)
        .ok_or_else(|| "找不到该对话会话".to_string())?;
    sess.title = title;
    sess.updated_at = now_ms();
    let summary = AiSessionSummary::from(&*sess);
    save_store(data_dir, &store)?;
    Ok(summary)
}

pub fn delete_session(data_dir: &Path, id: &str) -> Result<(), String> {
    let mut store = load_store(data_dir)?;
    let before = store.sessions.len();
    store.sessions.retain(|s| s.id != id);
    if store.sessions.len() == before {
        return Err("找不到该对话会话".into());
    }
    save_store(data_dir, &store)
}

pub fn derive_title(text: &str, image_count: usize) -> String {
    let line = text.lines().next().unwrap_or("").trim();
    if line.is_empty() {
        return if image_count > 0 {
            format!("图片提问（{image_count}张）")
        } else {
            "新会话".into()
        };
    }
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= 18 {
        line.to_string()
    } else {
        let prefix: String = chars.into_iter().take(18).collect();
        format!("{prefix}…")
    }
}
