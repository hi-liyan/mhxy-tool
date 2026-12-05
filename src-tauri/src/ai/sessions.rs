use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const LEGACY_SESSIONS_FILE: &str = "ai_sessions.json";
const INDEX_FILE: &str = "ai_sessions_index.json";
const SESSIONS_DIR: &str = "ai_sessions";
const IMAGES_DIR: &str = "ai_images";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiImage {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiToolCallLog {
    pub id: String,
    pub name: String,
    pub args_preview: String,
    pub result_preview: String,
    pub ok: bool,
    #[serde(default)]
    pub args_raw: String,
    #[serde(default)]
    pub result_raw: String,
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
    pub title_generated: bool,
    #[serde(default)]
    pub title_customized: bool,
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
            let args_len = if tc.args_raw.is_empty() {
                tc.args_preview.chars().count()
            } else {
                tc.args_raw.chars().count()
            };
            let res_len = if tc.result_raw.is_empty() {
                tc.result_preview.chars().count()
            } else {
                tc.result_raw.chars().count()
            };
            total += args_len + res_len;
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

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct IndexStore {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    sessions: Vec<AiSessionSummary>,
}

fn safe_id(id: &str) -> Result<&str, String> {
    if id.is_empty()
        || id.len() > 80
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("非法的会话或附件 ID".into());
    }
    Ok(id)
}

fn atomic_write_json<T: Serialize>(path: &Path, val: &T, label: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建{label}目录失败: {e}"))?;
    }
    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
    let json = serde_json::to_string(val).map_err(|e| format!("序列化{label}失败: {e}"))?;
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入{label}失败: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("保存{label}失败: {e}"))?;
    Ok(())
}

fn session_file_path(data_dir: &Path, id: &str) -> Result<PathBuf, String> {
    let id = safe_id(id)?;
    Ok(data_dir.join(SESSIONS_DIR).join(format!("{id}.json")))
}

fn image_file_path(data_dir: &Path, id: &str) -> Result<PathBuf, String> {
    let id = safe_id(id)?;
    Ok(data_dir.join(IMAGES_DIR).join(format!("{id}.dat")))
}

fn externalize_images(data_dir: &Path, session: &mut AiSession) -> Result<(), String> {
    let img_dir = data_dir.join(IMAGES_DIR);
    for msg in &mut session.messages {
        for img in &mut msg.images {
            if !img.data_url.is_empty() {
                let path = image_file_path(data_dir, &img.id)?;
                if !path.exists() {
                    fs::create_dir_all(&img_dir).map_err(|e| format!("创建图片目录失败: {e}"))?;
                    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
                    fs::write(&tmp, img.data_url.as_bytes())
                        .map_err(|e| format!("写入图片附件失败: {e}"))?;
                    fs::rename(&tmp, &path).map_err(|e| format!("保存图片附件失败: {e}"))?;
                }
                img.data_url.clear();
            }
        }
    }
    Ok(())
}

fn hydrate_images(data_dir: &Path, session: &mut AiSession) {
    for msg in &mut session.messages {
        for img in &mut msg.images {
            if img.data_url.is_empty() {
                if let Ok(path) = image_file_path(data_dir, &img.id) {
                    if let Ok(data) = fs::read_to_string(&path) {
                        img.data_url = data;
                    }
                }
            }
        }
    }
}

fn remove_session_images(data_dir: &Path, session: &AiSession) {
    for msg in &session.messages {
        for img in &msg.images {
            if let Ok(path) = image_file_path(data_dir, &img.id) {
                let _ = fs::remove_file(path);
            }
        }
    }
}

/// 若存在旧版单文件 ai_sessions.json 且尚未建索引，迁移为「索引 + 单会话文件 + 图片附件」
fn ensure_migrated(data_dir: &Path) -> Result<(), String> {
    let index_path = data_dir.join(INDEX_FILE);
    if index_path.exists() {
        return Ok(());
    }
    let legacy_path = data_dir.join(LEGACY_SESSIONS_FILE);
    if !legacy_path.exists() {
        return Ok(());
    }
    let text = fs::read_to_string(&legacy_path).map_err(|e| format!("读取 AI 会话失败: {e}"))?;
    let store: SessionsStore =
        serde_json::from_str(&text).map_err(|e| format!("解析 AI 会话失败: {e}"))?;

    let mut summaries = Vec::with_capacity(store.sessions.len());
    for mut sess in store.sessions {
        summaries.push(AiSessionSummary::from(&sess));
        externalize_images(data_dir, &mut sess)?;
        let sp = session_file_path(data_dir, &sess.id)?;
        atomic_write_json(&sp, &sess, " AI 会话")?;
    }
    let idx = IndexStore {
        version: 1,
        sessions: summaries,
    };
    atomic_write_json(&index_path, &idx, " AI 会话索引")?;
    let bak = data_dir.join(format!("{LEGACY_SESSIONS_FILE}.bak"));
    let _ = fs::rename(&legacy_path, &bak);
    Ok(())
}

fn load_index(data_dir: &Path) -> Result<IndexStore, String> {
    ensure_migrated(data_dir)?;
    let path = data_dir.join(INDEX_FILE);
    if !path.exists() {
        return Ok(IndexStore {
            version: 1,
            sessions: Vec::new(),
        });
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取 AI 会话索引失败: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("解析 AI 会话索引失败: {e}"))
}

fn save_index(data_dir: &Path, idx: &IndexStore) -> Result<(), String> {
    atomic_write_json(&data_dir.join(INDEX_FILE), idx, " AI 会话索引")
}

pub fn list_sessions(data_dir: &Path) -> Result<Vec<AiSessionSummary>, String> {
    let mut idx = load_index(data_dir)?;
    idx.sessions
        .sort_by_key(|a| std::cmp::Reverse(a.updated_at));
    Ok(idx.sessions)
}

pub fn get_session(data_dir: &Path, id: &str) -> Result<AiSession, String> {
    ensure_migrated(data_dir)?;
    let path = session_file_path(data_dir, id)?;
    if !path.exists() {
        return Err("找不到该对话会话".into());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取 AI 会话失败: {e}"))?;
    let mut sess: AiSession =
        serde_json::from_str(&text).map_err(|e| format!("解析 AI 会话失败: {e}"))?;
    hydrate_images(data_dir, &mut sess);
    Ok(sess)
}

pub fn create_session(data_dir: &Path, title: Option<String>) -> Result<AiSession, String> {
    let mut idx = load_index(data_dir)?;
    let now = now_ms();
    let has_custom_title = title
        .as_ref()
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false);
    let title = title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "新会话".into());
    let session = AiSession {
        id: gen_id("sess"),
        title,
        created_at: now,
        updated_at: now,
        title_generated: false,
        title_customized: has_custom_title,
        summary: String::new(),
        compacted_count: 0,
        messages: Vec::new(),
    };
    let sp = session_file_path(data_dir, &session.id)?;
    atomic_write_json(&sp, &session, " AI 会话")?;
    idx.sessions.insert(0, AiSessionSummary::from(&session));
    save_index(data_dir, &idx)?;
    Ok(session)
}

pub fn upsert_session(data_dir: &Path, mut session: AiSession) -> Result<(), String> {
    let mut idx = load_index(data_dir)?;
    let summary = AiSessionSummary::from(&session);
    externalize_images(data_dir, &mut session)?;
    let sp = session_file_path(data_dir, &session.id)?;
    atomic_write_json(&sp, &session, " AI 会话")?;
    if let Some(pos) = idx.sessions.iter().position(|s| s.id == session.id) {
        idx.sessions[pos] = summary;
    } else {
        idx.sessions.insert(0, summary);
    }
    save_index(data_dir, &idx)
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
    let mut sess = get_session(data_dir, id)?;
    sess.title = title;
    sess.title_customized = true;
    sess.updated_at = now_ms();
    let summary = AiSessionSummary::from(&sess);
    upsert_session(data_dir, sess)?;
    Ok(summary)
}

pub fn delete_session(data_dir: &Path, id: &str) -> Result<(), String> {
    let mut idx = load_index(data_dir)?;
    let before = idx.sessions.len();
    idx.sessions.retain(|s| s.id != id);
    if idx.sessions.len() == before {
        return Err("找不到该对话会话".into());
    }
    if let Ok(sess) = get_session(data_dir, id) {
        remove_session_images(data_dir, &sess);
    }
    if let Ok(sp) = session_file_path(data_dir, id) {
        let _ = fs::remove_file(sp);
    }
    save_index(data_dir, &idx)
}

/// 删除指定消息及之后的所有消息（用于重新生成），返回被删前的最后一条用户消息文本与图片
pub fn pop_for_regenerate(
    data_dir: &Path,
    session_id: &str,
    assistant_msg_id: &str,
) -> Result<(String, Vec<AiImage>), String> {
    let mut sess = get_session(data_dir, session_id)?;
    let pos = sess
        .messages
        .iter()
        .position(|m| m.id == assistant_msg_id && m.role == "assistant")
        .ok_or_else(|| "找不到该条回复".to_string())?;
    if pos == 0 {
        return Err("该回复前没有用户消息".into());
    }
    let user_idx = (0..pos)
        .rev()
        .find(|&i| sess.messages[i].role == "user")
        .ok_or_else(|| "找不到对应的用户提问".to_string())?;
    let user_msg = sess.messages[user_idx].clone();
    sess.messages.truncate(user_idx);
    if sess.compacted_count > sess.messages.len() {
        sess.compacted_count = sess.messages.len();
    }
    sess.updated_at = now_ms();
    upsert_session(data_dir, sess)?;
    Ok((user_msg.content, user_msg.images))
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
