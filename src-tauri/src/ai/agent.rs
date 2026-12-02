use super::config::AiConfig;
use super::ledger::fmt_local_datetime;
use super::provider::{stream_chat, ProviderMessage};
use super::sessions::{
    derive_title, estimate_context_chars, gen_id, get_session, now_ms, upsert_session, AiImage,
    AiMessage, AiSession, AiToolCallLog,
};
use super::tools::{ToolContext, ToolRegistry};
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;

const MAX_AGENT_STEPS: usize = 8;
const KEEP_RECENT_MESSAGES: usize = 4;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AiStreamEvent {
    Started {
        session_id: String,
        assistant_msg_id: String,
    },
    Delta {
        session_id: String,
        assistant_msg_id: String,
        chunk: String,
    },
    ToolStart {
        session_id: String,
        assistant_msg_id: String,
        call_id: String,
        name: String,
        args_preview: String,
    },
    ToolDone {
        session_id: String,
        assistant_msg_id: String,
        call_id: String,
        name: String,
        result_preview: String,
        ok: bool,
    },
    Compacted {
        session_id: String,
        summary: String,
        compacted_count: usize,
    },
    Done {
        session_id: String,
        assistant_msg_id: String,
    },
    Error {
        session_id: String,
        assistant_msg_id: String,
        message: String,
    },
}

fn emit_event(app: &AppHandle, ev: AiStreamEvent) {
    let _ = app.emit("ai-stream", ev);
}

fn preview_text(s: &str, max_chars: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= max_chars {
        s.to_string()
    } else {
        let prefix: String = chars.into_iter().take(max_chars).collect();
        format!("{prefix}…")
    }
}

fn build_system_prompt(now_ms: i64, tz_offset_min: i32, summary: &str) -> String {
    let now_str = fmt_local_datetime(now_ms, tz_offset_min);
    let mut prompt = format!(
        "你是「梦幻记账」桌面应用的内置 AI 助手（Agent 模式），专精于分析用户在《梦幻西游》电脑版中的多开刷本记账数据。\n\
        当前本地时间：{now_str}。\n\
        使用规则：\n\
        1. 回答任何关于账号、刷本场次、收益、点卡成本、物品掉落、待办或金价的问题前，必须先调用合适的只读工具获取真实数据，严禁凭空编造数字或场次。\n\
        2. 金额口径：账本原始数值单位为“梦幻币（两）”，1 万 = 10,000，1 亿 = 100,000,000；工具返回的 *Display 字段已包含格式化单位（如 15.2万），回答时请优先使用玩家习惯的“万/亿”单位，切勿把原始值再乘或除以一万。\n\
        3. 当前仅开放只读查询工具；如果用户要求直接修改、删除账本记录或待办，请说明目前只支持查询与分析，引导用户在对应页面操作。\n\
        4. 如果用户发送了图片（如游戏截图、掉落截图、藏宝阁截图等），结合图片内容和本地账本工具一起回答，简洁清晰，使用简体中文。"
    );
    if !summary.trim().is_empty() {
        prompt.push_str("\n\n【此前对话的摘要记忆】\n");
        prompt.push_str(summary.trim());
    }
    prompt
}

/// 执行上下文摘要压缩：将较早的消息（与已有 summary 合并）总结后写入 session.summary
pub async fn compact_session(
    client: &Client,
    cfg: &AiConfig,
    data_dir: &Path,
    session: &mut AiSession,
    force: bool,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Result<bool, String> {
    let uncompacted = session
        .messages
        .len()
        .saturating_sub(session.compacted_count);
    let min_to_compact = if force { 2 } else { KEEP_RECENT_MESSAGES + 2 };
    if uncompacted < min_to_compact {
        return Ok(false);
    }
    let keep = if force && uncompacted <= KEEP_RECENT_MESSAGES {
        1
    } else {
        KEEP_RECENT_MESSAGES
    };
    let split_idx = session.messages.len().saturating_sub(keep);
    if split_idx <= session.compacted_count {
        return Ok(false);
    }

    let mut transcript = String::new();
    if !session.summary.trim().is_empty() {
        transcript.push_str("【已有历史摘要】\n");
        transcript.push_str(session.summary.trim());
        transcript.push_str("\n\n");
    }
    transcript.push_str("【待压缩的对话片段】\n");
    for msg in &session.messages[session.compacted_count..split_idx] {
        let role = if msg.role == "user" {
            "用户"
        } else {
            "助手"
        };
        transcript.push_str(&format!("{role}: {}\n", msg.content.trim()));
        if !msg.images.is_empty() {
            transcript.push_str(&format!("[附带 {} 张图片]\n", msg.images.len()));
        }
        for tc in &msg.tool_calls {
            transcript.push_str(&format!(
                "[调用工具 {}({}) -> {}]\n",
                tc.name,
                preview_text(&tc.args_preview, 80),
                preview_text(&tc.result_preview, 160)
            ));
        }
    }

    let sys = "你是对话上下文压缩助手。请把已有摘要和待压缩对话精炼为一条客观准确的中文摘要，保留关键时间范围、具体数值结论、用户关注的物品/场次/问题偏好，控制在 500 字以内，不要编造信息。";
    let msgs = vec![ProviderMessage::User {
        text: transcript,
        images: Vec::new(),
    }];
    let resp = stream_chat(client, cfg, sys, &msgs, &[], cancel_rx, |_| {}).await?;
    let summary = resp.text.trim().to_string();
    if summary.is_empty() {
        return Ok(false);
    }
    session.summary = summary;
    session.compacted_count = split_idx;
    session.updated_at = now_ms();
    upsert_session(data_dir, session.clone())?;
    Ok(true)
}

#[allow(clippy::too_many_arguments)]
pub async fn run_agent_turn(
    app: &AppHandle,
    client: &Client,
    cfg: &AiConfig,
    data_dir: &Path,
    session_id: &str,
    user_text: String,
    images: Vec<AiImage>,
    tz_offset_min: i32,
    builtin_names: &HashMap<String, String>,
    mut cancel_rx: watch::Receiver<bool>,
) -> Result<(), String> {
    let mut session = get_session(data_dir, session_id)?;
    let now = now_ms();

    let user_msg = AiMessage {
        id: gen_id("msg"),
        role: "user".into(),
        content: user_text.clone(),
        images: images.clone(),
        tool_calls: Vec::new(),
        created_at: now,
    };
    if session.messages.is_empty() && session.title == "新会话" {
        session.title = derive_title(&user_text, images.len());
    }
    session.messages.push(user_msg);
    session.updated_at = now;
    upsert_session(data_dir, session.clone())?;

    let assistant_msg_id = gen_id("msg");
    emit_event(
        app,
        AiStreamEvent::Started {
            session_id: session.id.clone(),
            assistant_msg_id: assistant_msg_id.clone(),
        },
    );

    // 上下文超阈值时自动摘要压缩
    if estimate_context_chars(&session) >= cfg.compact_threshold_chars {
        match compact_session(client, cfg, data_dir, &mut session, false, &mut cancel_rx).await {
            Ok(true) => {
                emit_event(
                    app,
                    AiStreamEvent::Compacted {
                        session_id: session.id.clone(),
                        summary: session.summary.clone(),
                        compacted_count: session.compacted_count,
                    },
                );
            }
            Ok(false) => {}
            Err(e) if e == "已停止生成" => {
                emit_event(
                    app,
                    AiStreamEvent::Error {
                        session_id: session.id.clone(),
                        assistant_msg_id,
                        message: e,
                    },
                );
                return Ok(());
            }
            Err(_) => {}
        }
    }

    let registry = ToolRegistry::default_agent();
    let system_prompt = build_system_prompt(now, tz_offset_min, &session.summary);

    let mut llm_msgs: Vec<ProviderMessage> = session
        .messages
        .iter()
        .skip(session.compacted_count)
        .map(|m| {
            if m.role == "user" {
                ProviderMessage::User {
                    text: m.content.clone(),
                    images: m.images.clone(),
                }
            } else {
                ProviderMessage::Assistant {
                    text: m.content.clone(),
                    tool_calls: Vec::new(),
                }
            }
        })
        .collect();

    let mut final_text = String::new();
    let mut tool_logs: Vec<AiToolCallLog> = Vec::new();
    let ctx = ToolContext {
        data_dir,
        now_ms: now,
        tz_offset_min,
        builtin_names,
    };

    for step in 0..MAX_AGENT_STEPS {
        let mut step_text = String::new();
        let resp = stream_chat(
            client,
            cfg,
            &system_prompt,
            &llm_msgs,
            registry.definitions(),
            &mut cancel_rx,
            |chunk| {
                step_text.push_str(chunk);
                emit_event(
                    app,
                    AiStreamEvent::Delta {
                        session_id: session.id.clone(),
                        assistant_msg_id: assistant_msg_id.clone(),
                        chunk: chunk.to_string(),
                    },
                );
            },
        )
        .await;

        let resp = match resp {
            Ok(r) => r,
            Err(err) => {
                // 若已输出部分正文（例如用户中途停止），也保留下来
                if !final_text.trim().is_empty() || !step_text.trim().is_empty() {
                    if !step_text.is_empty() {
                        if !final_text.is_empty() && !final_text.ends_with('\n') {
                            final_text.push('\n');
                        }
                        final_text.push_str(&step_text);
                    }
                    session.messages.push(AiMessage {
                        id: assistant_msg_id.clone(),
                        role: "assistant".into(),
                        content: final_text,
                        images: Vec::new(),
                        tool_calls: tool_logs,
                        created_at: now_ms(),
                    });
                    session.updated_at = now_ms();
                    let _ = upsert_session(data_dir, session.clone());
                }
                emit_event(
                    app,
                    AiStreamEvent::Error {
                        session_id: session.id.clone(),
                        assistant_msg_id,
                        message: err,
                    },
                );
                return Ok(());
            }
        };

        if !resp.text.is_empty() {
            if !final_text.is_empty() && !final_text.ends_with('\n') {
                final_text.push('\n');
                emit_event(
                    app,
                    AiStreamEvent::Delta {
                        session_id: session.id.clone(),
                        assistant_msg_id: assistant_msg_id.clone(),
                        chunk: "\n".into(),
                    },
                );
            }
            final_text.push_str(&resp.text);
        }

        if resp.tool_calls.is_empty() {
            break;
        }

        llm_msgs.push(ProviderMessage::Assistant {
            text: resp.text,
            tool_calls: resp.tool_calls.clone(),
        });

        for tc in &resp.tool_calls {
            let args_preview = preview_text(&tc.arguments, 180);
            emit_event(
                app,
                AiStreamEvent::ToolStart {
                    session_id: session.id.clone(),
                    assistant_msg_id: assistant_msg_id.clone(),
                    call_id: tc.id.clone(),
                    name: tc.name.clone(),
                    args_preview: args_preview.clone(),
                },
            );

            let parsed_args: Value = serde_json::from_str(&tc.arguments).unwrap_or(json!({}));
            let (ok, content) = match registry.execute(&ctx, &tc.name, &parsed_args) {
                Ok(val) => (true, val.to_string()),
                Err(e) => (false, json!({ "error": e }).to_string()),
            };
            let result_preview = preview_text(&content, 240);

            emit_event(
                app,
                AiStreamEvent::ToolDone {
                    session_id: session.id.clone(),
                    assistant_msg_id: assistant_msg_id.clone(),
                    call_id: tc.id.clone(),
                    name: tc.name.clone(),
                    result_preview: result_preview.clone(),
                    ok,
                },
            );

            tool_logs.push(AiToolCallLog {
                id: tc.id.clone(),
                name: tc.name.clone(),
                args_preview,
                result_preview,
                ok,
            });
            llm_msgs.push(ProviderMessage::ToolResult {
                tool_call_id: tc.id.clone(),
                name: tc.name.clone(),
                content,
            });
        }

        if step + 1 == MAX_AGENT_STEPS {
            let note = "\n\n（已达到单轮最大工具调用步数上限）";
            final_text.push_str(note);
            emit_event(
                app,
                AiStreamEvent::Delta {
                    session_id: session.id.clone(),
                    assistant_msg_id: assistant_msg_id.clone(),
                    chunk: note.into(),
                },
            );
        }
    }

    session.messages.push(AiMessage {
        id: assistant_msg_id.clone(),
        role: "assistant".into(),
        content: final_text,
        images: Vec::new(),
        tool_calls: tool_logs,
        created_at: now_ms(),
    });
    session.updated_at = now_ms();
    upsert_session(data_dir, session.clone())?;

    emit_event(
        app,
        AiStreamEvent::Done {
            session_id: session.id,
            assistant_msg_id,
        },
    );
    Ok(())
}
