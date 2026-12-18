use crate::data_dir;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const NOTES_FILE: &str = "notes.json";
const MAX_TITLE_CHARS: usize = 120;
const MAX_TAG_CHARS: usize = 24;
const MAX_TAGS: usize = 20;
const MAX_CONTENT_CHARS: usize = 100_000;

static ID_SEQ: AtomicU64 = AtomicU64::new(1);

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn gen_id() -> String {
    let seq = ID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("note-{}-{seq}", now_ms())
}

fn default_version() -> u32 {
    1
}

fn default_category() -> String {
    "memo".to_string()
}

pub fn normalize_category(raw: &str) -> String {
    match raw.trim().to_lowercase().as_str() {
        "memo" | "备忘录" | "备忘" => "memo".into(),
        "character" | "角色提升" | "角色" | "提升" => "character".into(),
        "guide" | "游戏攻略" | "攻略" => "guide".into(),
        "economy" | "经商物价" | "经商" | "物价" => "economy".into(),
        "other" | "其他" => "other".into(),
        _ => "memo".into(),
    }
}

pub fn category_label(cat: &str) -> &'static str {
    match cat {
        "memo" => "备忘录",
        "character" => "角色提升",
        "guide" => "游戏攻略",
        "economy" => "经商物价",
        "other" => "其他",
        _ => "备忘录",
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= max_chars {
        s.to_string()
    } else {
        chars.into_iter().take(max_chars).collect()
    }
}

fn normalize_tags(raw: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    for t in raw {
        let cleaned = truncate_chars(t.trim(), MAX_TAG_CHARS);
        if cleaned.is_empty() {
            continue;
        }
        if !out.iter().any(|existing: &String| existing == &cleaned) {
            out.push(cleaned);
        }
        if out.len() >= MAX_TAGS {
            break;
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub title: String,
    #[serde(default = "default_category")]
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct NoteStore {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    notes: Vec<Note>,
}

impl Default for NoteStore {
    fn default() -> Self {
        Self {
            version: 1,
            notes: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteCreateInput {
    pub title: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteUpdateInput {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub append_content: Option<String>,
    #[serde(default)]
    pub pinned: Option<bool>,
}

#[derive(Debug, Clone, Default)]
pub struct NoteSearchQuery {
    pub keyword: Option<String>,
    pub category: Option<String>,
    pub tag: Option<String>,
    pub pinned_only: bool,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchHit {
    pub id: String,
    pub title: String,
    pub category: String,
    pub category_label: &'static str,
    pub tags: Vec<String>,
    pub pinned: bool,
    pub snippet: String,
    pub updated_at: i64,
    pub score: i64,
}

pub fn load_notes(data_dir: &Path) -> Result<Vec<Note>, String> {
    let path = data_dir.join(NOTES_FILE);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("读取笔记数据失败: {e}"))?;
    let store: NoteStore =
        serde_json::from_str(&text).map_err(|e| format!("解析笔记数据失败: {e}"))?;
    Ok(store.notes)
}

pub fn save_notes(data_dir: &Path, notes: &[Note]) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let store = NoteStore {
        version: 1,
        notes: notes.to_vec(),
    };
    let json = serde_json::to_string_pretty(&store).map_err(|e| format!("序列化笔记失败: {e}"))?;
    let path = data_dir.join(NOTES_FILE);
    let tmp = data_dir.join(format!("{NOTES_FILE}.tmp"));
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入笔记临时文件失败: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("保存笔记失败: {e}"))?;
    Ok(())
}

pub fn list_notes(data_dir: &Path) -> Result<Vec<Note>, String> {
    let mut notes = load_notes(data_dir)?;
    notes.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    Ok(notes)
}

pub fn get_note(data_dir: &Path, id: &str) -> Result<Note, String> {
    let target = id.trim();
    if target.is_empty() {
        return Err("缺少笔记 ID".into());
    }
    let notes = load_notes(data_dir)?;
    notes
        .into_iter()
        .find(|n| n.id == target)
        .ok_or_else(|| format!("找不到笔记: {target}"))
}

pub fn create_note(data_dir: &Path, input: NoteCreateInput) -> Result<Note, String> {
    let title = truncate_chars(input.title.trim(), MAX_TITLE_CHARS);
    if title.is_empty() {
        return Err("笔记标题不能为空".into());
    }
    let now = now_ms();
    let note = Note {
        id: gen_id(),
        title,
        category: input
            .category
            .as_deref()
            .map(normalize_category)
            .unwrap_or_else(default_category),
        tags: normalize_tags(input.tags.unwrap_or_default()),
        content: if crate::vault::is_encrypted_content(&input.content) {
            input.content
        } else {
            truncate_chars(&input.content, MAX_CONTENT_CHARS)
        },
        pinned: input.pinned,
        created_at: now,
        updated_at: now,
    };
    let mut notes = load_notes(data_dir)?;
    notes.insert(0, note.clone());
    save_notes(data_dir, &notes)?;
    Ok(note)
}

pub fn update_note(data_dir: &Path, input: NoteUpdateInput) -> Result<Note, String> {
    let target = input.id.trim();
    if target.is_empty() {
        return Err("缺少笔记 ID".into());
    }
    let mut notes = load_notes(data_dir)?;
    let Some(note) = notes.iter_mut().find(|n| n.id == target) else {
        return Err(format!("找不到笔记: {target}"));
    };

    if let Some(raw_title) = input.title {
        let title = truncate_chars(raw_title.trim(), MAX_TITLE_CHARS);
        if title.is_empty() {
            return Err("笔记标题不能为空".into());
        }
        note.title = title;
    }
    if let Some(cat) = input.category {
        note.category = normalize_category(&cat);
    }
    if let Some(tags) = input.tags {
        note.tags = normalize_tags(tags);
    }
    if let Some(content) = input.content {
        note.content = if crate::vault::is_encrypted_content(&content) {
            content
        } else {
            truncate_chars(&content, MAX_CONTENT_CHARS)
        };
    } else if let Some(append) = input.append_content {
        if crate::vault::is_encrypted_content(&note.content) {
            return Err("加密笔记不支持直接追加内容".into());
        }
        let trimmed = append.trim();
        if !trimmed.is_empty() {
            let combined = if note.content.trim().is_empty() {
                trimmed.to_string()
            } else {
                format!("{}\n\n{trimmed}", note.content.trim_end())
            };
            note.content = truncate_chars(&combined, MAX_CONTENT_CHARS);
        }
    }
    if let Some(pinned) = input.pinned {
        note.pinned = pinned;
    }
    note.updated_at = now_ms();
    let updated = note.clone();
    save_notes(data_dir, &notes)?;
    Ok(updated)
}

pub fn delete_note(data_dir: &Path, id: &str) -> Result<Note, String> {
    let target = id.trim();
    if target.is_empty() {
        return Err("缺少笔记 ID".into());
    }
    let mut notes = load_notes(data_dir)?;
    let Some(idx) = notes.iter().position(|n| n.id == target) else {
        return Err(format!("找不到笔记: {target}"));
    };
    let removed = notes.remove(idx);
    save_notes(data_dir, &notes)?;
    Ok(removed)
}

fn make_snippet(content: &str, tokens: &[String], max_chars: usize) -> String {
    let normalized = content.replace('\r', " ").replace('\n', " ");
    let compact = normalized.trim();
    if compact.is_empty() {
        return String::new();
    }
    let lower_chars: Vec<char> = compact.to_lowercase().chars().collect();
    let raw_chars: Vec<char> = compact.chars().collect();

    let mut match_pos: Option<usize> = None;
    for tok in tokens {
        let tok_chars: Vec<char> = tok.chars().collect();
        if tok_chars.is_empty() || tok_chars.len() > lower_chars.len() {
            continue;
        }
        if let Some(pos) = lower_chars
            .windows(tok_chars.len())
            .position(|w| w == tok_chars.as_slice())
        {
            match_pos = Some(pos);
            break;
        }
    }

    let total = raw_chars.len();
    if total <= max_chars {
        return compact.to_string();
    }
    let start = match match_pos {
        Some(pos) => pos.saturating_sub(max_chars / 3).min(total - max_chars),
        None => 0,
    };
    let end = (start + max_chars).min(total);
    let body: String = raw_chars[start..end].iter().collect();
    match (start > 0, end < total) {
        (true, true) => format!("…{body}…"),
        (true, false) => format!("…{body}"),
        (false, true) => format!("{body}…"),
        (false, false) => body,
    }
}

pub fn search_notes(
    data_dir: &Path,
    query: &NoteSearchQuery,
) -> Result<(usize, Vec<NoteSearchHit>), String> {
    let notes = load_notes(data_dir)?;
    let cat_filter = query
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_category);
    let tag_filter = query
        .tag
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let tokens: Vec<String> = query
        .keyword
        .as_deref()
        .unwrap_or("")
        .split_whitespace()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut hits: Vec<NoteSearchHit> = Vec::new();
    for n in notes {
        if crate::vault::is_encrypted_content(&n.content) {
            continue;
        }
        if query.pinned_only && !n.pinned {
            continue;
        }
        if let Some(cf) = &cat_filter {
            if &n.category != cf {
                continue;
            }
        }
        if let Some(tf) = &tag_filter {
            if !n.tags.iter().any(|t| t.to_lowercase() == *tf) {
                continue;
            }
        }

        let mut score: i64 = if n.pinned { 5 } else { 0 };
        if !tokens.is_empty() {
            let title_l = n.title.to_lowercase();
            let cat_l = category_label(&n.category).to_lowercase();
            let tags_l: Vec<String> = n.tags.iter().map(|t| t.to_lowercase()).collect();
            let content_l = n.content.to_lowercase();

            let mut matched_any = false;
            for tok in &tokens {
                let mut tok_hit = false;
                if title_l.contains(tok) {
                    score += 30;
                    tok_hit = true;
                }
                if tags_l.iter().any(|t| t.contains(tok)) {
                    score += 20;
                    tok_hit = true;
                }
                if cat_l.contains(tok) {
                    score += 12;
                    tok_hit = true;
                }
                let content_count = content_l.matches(tok).count().min(5) as i64;
                if content_count > 0 {
                    score += 6 + content_count * 2;
                    tok_hit = true;
                }
                if tok_hit {
                    matched_any = true;
                }
            }
            if !matched_any {
                continue;
            }
        }

        let snippet = make_snippet(&n.content, &tokens, 120);
        hits.push(NoteSearchHit {
            id: n.id,
            title: n.title,
            category_label: category_label(&n.category),
            category: n.category,
            tags: n.tags,
            pinned: n.pinned,
            snippet,
            updated_at: n.updated_at,
            score,
        });
    }

    hits.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| b.pinned.cmp(&a.pinned))
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    let total = hits.len();
    let limit = query.limit.clamp(1, 30);
    hits.truncate(limit);
    Ok((total, hits))
}

#[tauri::command]
pub fn notes_list(app: AppHandle) -> Result<Vec<Note>, String> {
    let dir = data_dir(&app)?;
    list_notes(&dir)
}

#[tauri::command]
pub fn notes_get(app: AppHandle, id: String) -> Result<Note, String> {
    let dir = data_dir(&app)?;
    get_note(&dir, &id)
}

#[tauri::command]
pub fn notes_create(app: AppHandle, input: NoteCreateInput) -> Result<Note, String> {
    let dir = data_dir(&app)?;
    create_note(&dir, input)
}

#[tauri::command]
pub fn notes_update(app: AppHandle, input: NoteUpdateInput) -> Result<Note, String> {
    let dir = data_dir(&app)?;
    update_note(&dir, input)
}

#[tauri::command]
pub fn notes_delete(app: AppHandle, id: String) -> Result<Note, String> {
    let dir = data_dir(&app)?;
    delete_note(&dir, &id)
}

#[tauri::command]
pub fn notes_replace_all(app: AppHandle, notes: Vec<Note>) -> Result<(), String> {
    let dir = data_dir(&app)?;
    save_notes(&dir, &notes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "mhxy-notes-{name}-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn crud_roundtrip_and_append() {
        let dir = temp_dir("crud");
        let n = create_note(
            &dir,
            NoteCreateInput {
                title: "109无底洞固伤提升".into(),
                category: Some("character".into()),
                tags: Some(vec!["无底洞".into(), "109".into(), "无底洞".into()]),
                content: "敏捷衣服已到位。".into(),
                pinned: true,
            },
        )
        .unwrap();
        assert_eq!(n.tags, vec!["无底洞", "109"]);
        assert_eq!(list_notes(&dir).unwrap().len(), 1);

        let updated = update_note(
            &dir,
            NoteUpdateInput {
                id: n.id.clone(),
                title: None,
                category: None,
                tags: None,
                content: None,
                append_content: Some("下一步换双固伤灵饰。".into()),
                pinned: None,
            },
        )
        .unwrap();
        assert!(updated.content.contains("敏捷衣服已到位。"));
        assert!(updated.content.contains("\n\n下一步换双固伤灵饰。"));

        let fetched = get_note(&dir, &n.id).unwrap();
        assert_eq!(fetched.title, "109无底洞固伤提升");

        let removed = delete_note(&dir, &n.id).unwrap();
        assert_eq!(removed.id, n.id);
        assert!(list_notes(&dir).unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_ranks_title_above_body_and_builds_snippet() {
        let dir = temp_dir("search");
        create_note(
            &dir,
            NoteCreateInput {
                title: "日常抓鬼记录".into(),
                category: Some("memo".into()),
                tags: Some(vec!["日常".into()]),
                content: "今天抓鬼顺便看了下须弥宝宝的价格，大概 1800 左右。".into(),
                pinned: false,
            },
        )
        .unwrap();
        create_note(
            &dir,
            NoteCreateInput {
                title: "须弥法宠选购指南".into(),
                category: Some("guide".into()),
                tags: Some(vec!["须弥".into(), "法宠".into()]),
                content: "优先高魔心 + 高法爆。".into(),
                pinned: false,
            },
        )
        .unwrap();

        let (total, hits) = search_notes(
            &dir,
            &NoteSearchQuery {
                keyword: Some("须弥".into()),
                limit: 10,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(total, 2);
        assert_eq!(hits[0].title, "须弥法宠选购指南");
        assert!(hits[1].snippet.contains("须弥"));

        let _ = fs::remove_dir_all(&dir);
    }
}
