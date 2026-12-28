mod agent;
pub(crate) mod config;
mod gang_skill;
mod ledger;
pub(crate) mod provider;
pub(crate) mod sessions;
mod tools;
mod xiulian;

use crate::data_dir;
use config::{
    derive_compact_threshold_chars, load_config, save_config, AiConfig, AiConfigInput, AiConfigView,
};
use reqwest::Client;
use sessions::{
    create_session, delete_session, get_session, list_sessions, pop_for_regenerate, rename_session,
    AiImage, AiSession, AiSessionSummary,
};
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tokio::sync::{oneshot, watch, Mutex};

pub type ConfirmMap = Arc<Mutex<HashMap<String, oneshot::Sender<(bool, String)>>>>;

pub struct AiState {
    client: Client,
    active: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    pending_confirms: ConfirmMap,
}

impl Default for AiState {
    fn default() -> Self {
        let client = Client::builder()
            .user_agent(concat!("mhxy-tools/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            client,
            active: Arc::new(Mutex::new(HashMap::new())),
            pending_confirms: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

#[tauri::command]
pub fn ai_get_config(app: AppHandle) -> Result<AiConfigView, String> {
    let dir = data_dir(&app)?;
    let cfg = load_config(&dir)?;
    Ok(AiConfigView::from(&cfg))
}

#[tauri::command]
pub fn ai_save_config(app: AppHandle, input: AiConfigInput) -> Result<AiConfigView, String> {
    let dir = data_dir(&app)?;
    save_config(&dir, input)
}

#[tauri::command]
pub async fn ai_test_connection(
    app: AppHandle,
    state: State<'_, AiState>,
    input: Option<AiConfigInput>,
) -> Result<String, String> {
    let dir = data_dir(&app)?;
    let saved = load_config(&dir)?;
    let cfg = match input {
        Some(inp) => {
            let context_window_tokens = inp
                .context_window_tokens
                .unwrap_or(saved.context_window_tokens);
            AiConfig {
                provider: inp.provider,
                base_url: inp.base_url.trim().trim_end_matches('/').to_string(),
                api_key: inp
                    .api_key
                    .map(|k| k.trim().to_string())
                    .unwrap_or(saved.api_key),
                model: inp.model.trim().to_string(),
                context_window_tokens,
                thinking_effort: inp.thinking_effort.unwrap_or(saved.thinking_effort),
                compact_threshold_chars: derive_compact_threshold_chars(context_window_tokens),
            }
        }
        None => saved,
    };
    provider::test_connection(&state.client, &cfg).await
}

#[tauri::command]
pub async fn ai_list_models(
    app: AppHandle,
    state: State<'_, AiState>,
    input: Option<AiConfigInput>,
) -> Result<Vec<String>, String> {
    let dir = data_dir(&app)?;
    let saved = load_config(&dir)?;
    let cfg = match input {
        Some(inp) => {
            let context_window_tokens = inp
                .context_window_tokens
                .unwrap_or(saved.context_window_tokens);
            AiConfig {
                provider: inp.provider,
                base_url: inp.base_url.trim().trim_end_matches('/').to_string(),
                api_key: inp
                    .api_key
                    .map(|k| k.trim().to_string())
                    .unwrap_or(saved.api_key),
                model: inp.model.trim().to_string(),
                context_window_tokens,
                thinking_effort: inp.thinking_effort.unwrap_or(saved.thinking_effort),
                compact_threshold_chars: derive_compact_threshold_chars(context_window_tokens),
            }
        }
        None => saved,
    };
    provider::list_models(&state.client, &cfg).await
}

#[tauri::command]
pub fn ai_list_sessions(app: AppHandle) -> Result<Vec<AiSessionSummary>, String> {
    let dir = data_dir(&app)?;
    list_sessions(&dir)
}

#[tauri::command]
pub fn ai_get_session(app: AppHandle, session_id: String) -> Result<AiSession, String> {
    let dir = data_dir(&app)?;
    get_session(&dir, &session_id)
}

#[tauri::command]
pub fn ai_create_session(app: AppHandle, title: Option<String>) -> Result<AiSession, String> {
    let dir = data_dir(&app)?;
    create_session(&dir, title)
}

#[tauri::command]
pub fn ai_rename_session(
    app: AppHandle,
    session_id: String,
    title: String,
) -> Result<AiSessionSummary, String> {
    let dir = data_dir(&app)?;
    rename_session(&dir, &session_id, title)
}

#[tauri::command]
pub async fn ai_delete_session(
    app: AppHandle,
    state: State<'_, AiState>,
    session_id: String,
) -> Result<(), String> {
    if let Some(tx) = state.active.lock().await.remove(&session_id) {
        let _ = tx.send(true);
    }
    let dir = data_dir(&app)?;
    delete_session(&dir, &session_id)
}

#[tauri::command]
pub async fn ai_compact_session(
    app: AppHandle,
    state: State<'_, AiState>,
    session_id: String,
) -> Result<AiSession, String> {
    if state.active.lock().await.contains_key(&session_id) {
        return Err("当前会话正在回复中，请稍后再压缩".into());
    }
    let dir = data_dir(&app)?;
    let cfg = load_config(&dir)?;
    let mut sess = get_session(&dir, &session_id)?;
    let (_noop_tx, mut cancel_rx) = watch::channel(false);
    let compacted =
        agent::compact_session(&state.client, &cfg, &dir, &mut sess, true, &mut cancel_rx).await?;
    if !compacted {
        return Err("当前会话较短，暂无需要压缩的历史对话".into());
    }
    Ok(sess)
}

#[tauri::command]
pub async fn ai_chat_send(
    app: AppHandle,
    state: State<'_, AiState>,
    session_id: String,
    text: String,
    images: Vec<AiImage>,
    tz_offset_min: i32,
    builtin_names: HashMap<String, String>,
) -> Result<(), String> {
    if text.trim().is_empty() && images.is_empty() {
        return Err("请输入内容或添加图片".into());
    }
    let dir = data_dir(&app)?;
    let cfg = load_config(&dir)?;

    let (tx, rx) = watch::channel(false);
    {
        let mut active = state.active.lock().await;
        if active.contains_key(&session_id) {
            return Err("当前会话正在回复中，请稍候或先停止生成".into());
        }
        active.insert(session_id.clone(), tx);
    }

    let client = state.client.clone();
    let active_map = Arc::clone(&state.active);
    let confirm_map = Arc::clone(&state.pending_confirms);
    let sid = session_id.clone();
    let app_clone = app.clone();

    tauri::async_runtime::spawn(async move {
        let res = agent::run_agent_turn(
            &app_clone,
            &client,
            &cfg,
            &dir,
            &sid,
            text,
            images,
            tz_offset_min,
            &builtin_names,
            rx,
            confirm_map,
        )
        .await;
        active_map.lock().await.remove(&sid);
        if let Err(e) = res {
            let _ = tauri::Emitter::emit(
                &app_clone,
                "ai-stream",
                agent::AiStreamEvent::Error {
                    session_id: sid,
                    assistant_msg_id: String::new(),
                    message: e,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn ai_regenerate(
    app: AppHandle,
    state: State<'_, AiState>,
    session_id: String,
    assistant_msg_id: String,
    tz_offset_min: i32,
    builtin_names: HashMap<String, String>,
) -> Result<(), String> {
    let dir = data_dir(&app)?;
    let cfg = load_config(&dir)?;

    let (tx, rx) = watch::channel(false);
    {
        let mut active = state.active.lock().await;
        if active.contains_key(&session_id) {
            return Err("当前会话正在回复中，请稍候或先停止生成".into());
        }
        active.insert(session_id.clone(), tx);
    }

    let (text, images) = match pop_for_regenerate(&dir, &session_id, &assistant_msg_id) {
        Ok(v) => v,
        Err(e) => {
            state.active.lock().await.remove(&session_id);
            return Err(e);
        }
    };

    let client = state.client.clone();
    let active_map = Arc::clone(&state.active);
    let confirm_map = Arc::clone(&state.pending_confirms);
    let sid = session_id.clone();
    let app_clone = app.clone();

    tauri::async_runtime::spawn(async move {
        let res = agent::run_agent_turn(
            &app_clone,
            &client,
            &cfg,
            &dir,
            &sid,
            text,
            images,
            tz_offset_min,
            &builtin_names,
            rx,
            confirm_map,
        )
        .await;
        active_map.lock().await.remove(&sid);
        if let Err(e) = res {
            let _ = tauri::Emitter::emit(
                &app_clone,
                "ai-stream",
                agent::AiStreamEvent::Error {
                    session_id: sid,
                    assistant_msg_id: String::new(),
                    message: e,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn ai_tool_confirm(
    state: State<'_, AiState>,
    call_id: String,
    approved: bool,
    result: String,
) -> Result<(), String> {
    if let Some(tx) = state.pending_confirms.lock().await.remove(&call_id) {
        let _ = tx.send((approved, result));
    }
    Ok(())
}

#[tauri::command]
pub async fn ai_chat_cancel(state: State<'_, AiState>, session_id: String) -> Result<(), String> {
    if let Some(tx) = state.active.lock().await.get(&session_id) {
        let _ = tx.send(true);
    }
    Ok(())
}

#[tauri::command]
pub async fn ai_running_sessions(state: State<'_, AiState>) -> Result<Vec<String>, String> {
    Ok(state.active.lock().await.keys().cloned().collect())
}
