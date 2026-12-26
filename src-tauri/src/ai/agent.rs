use super::config::AiConfig;
use super::ledger::fmt_local_datetime;
use super::provider::{stream_chat, ProviderMessage, ProviderToolCall};
use super::sessions::{
    derive_title, estimate_context_chars, gen_id, get_session, now_ms, upsert_session, AiImage,
    AiMessage, AiSession, AiToolCallLog,
};
use super::tools::{describe_confirm_action, ToolAccess, ToolContext, ToolRegistry};
use super::ConfirmMap;
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, watch};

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
    ToolConfirm {
        session_id: String,
        assistant_msg_id: String,
        call_id: String,
        name: String,
        summary: String,
        args_json: String,
    },
    Compacted {
        session_id: String,
        summary: String,
        compacted_count: usize,
    },
    TitleUpdated {
        session_id: String,
        title: String,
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
        1. 回答任何关于账号、刷本场次、收益、点卡成本、物品掉落、日历提醒与备注或金价的问题前，必须先调用合适的工具获取真实数据，严禁凭空编造数字或场次。\n\
        2. 金额口径：账本原始数值单位为“梦幻币（两）”，1 万 = 10,000，1 亿 = 100,000,000；工具返回的 *Display 字段已包含格式化单位（如 15.2万），回答时请优先使用玩家习惯的“万/亿”单位，切勿把原始值再乘或除以一万。\n\
        3. 可用写操作工具（`add_todo`、`update_todo`、`delete_todo`、`set_item_value`、`record_gold_price`、`create_note`、`update_note`、`delete_note`、`update_character_profile`、`update_pet_profile`）在执行前会自动向用户弹出确认卡片，只有用户确认后才会写入；其他未支持的修改（如修改/删除历史场次）请引导用户在对应页面操作。\n\
        4. 需要查询实时藏宝阁金价时可调用 `get_cbg_gold_price`；查询系统内置物品（含未估值物品）时可使用 `query_items`。\n\
        4.1 当用户粘贴藏宝阁召唤兽链接或询问某只藏宝阁召唤兽的市场价值/性价比时，必须先调用 `cbg_get_pet_detail` 获取目标属性，再调用 `cbg_analyze_pet_market`（默认 `scope=\"both\"`、`include_fair_show=true`）检索本服与全服的在售及公示期同类样本进行客观估价，严禁凭空编造市场价格。汇报时需明确区分本服与全服（提示跨服交易费影响）、在售与公示期状态，并列出关键差异与相似样本链接；分析完成后主动询问用户是否保存至备忘录，若用户同意或明确要求保存，调用 `create_note`（分类可用 `pet` 或 `trade`）按以下 Markdown 模板写入：\n\
        - 标题：`藏宝阁估价 - <造型>（<等级>级·<核心特殊技能或技能数>）`\n\
        - 正文：`## 目标商品`（原链接、服务器、标价、状态、资质/成长/技能/灵性/内丹摘要）、`## 市场估值区间`（本服 vs 全服的最低可比价、25分位、中位价、加权均价与溢价率）、`## 相似在售/公示样本对比`（Markdown 表格含价格、状态、相似度、核心差异与链接）、`## 购买/出手建议`。\n\
        5. 当用户提到角色信息、底子、修炼、师门/帮派/剧情技能、乾元丹、法宝、装备灵饰或上传角色面板截图要求录入时，可调用 `get_character_profiles` 查看现有档案，并通过 `update_character_profile` 增量更新对应账号的档案（金额字段如 `reserveCoin`、`cashCoin` 仍使用梦幻币原值，支持 `petIds` 关联召唤兽）。\n\
        6. 当用户提到召唤兽、宝宝、资质、成长、内丹、赐福、召唤兽装备或上传召唤兽面板截图要求录入/修改时，可调用 `get_pet_profiles` 查看现有召唤兽档案，并通过 `update_pet_profile` 新增或增量更新对应召唤兽档案。\n\
        7. 当用户提到备忘录、角色提升、目标计划、游戏攻略、经商心得或笔记时，先调用 `search_notes` 获取相关笔记摘要，需要完整内容时再调用 `get_note`；记录进度时优先使用 `update_note` 的 `append_content`。\n\
        8. 当用户询问人物修炼、召唤兽修炼（宠修）或帮派技能（强身、强壮、神速、冥想、烹饪、炼药、打造等）的升级经验、角色等级要求、帮贡、资材、金钱、修炼果数量或折算人民币花费时，必须直接调用 `calc_character_xiulian`、`calc_pet_xiulian` 或 `calc_gang_skill` 工具获取精确结果，严禁凭记忆估算或自行推导公式。\n\
        9. 如果用户发送了图片（如游戏截图、掉落截图、藏宝阁截图、召唤兽面板截图等），结合图片内容和本地账本工具一起回答，简洁清晰，使用简体中文。"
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
    confirm_map: ConfirmMap,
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
    let mut title_changed = false;
    if !session.title_customized && session.messages.is_empty() && session.title == "新会话" {
        session.title = derive_title(&user_text, images.len());
        title_changed = true;
    }
    session.messages.push(user_msg);
    session.updated_at = now;
    upsert_session(data_dir, session.clone())?;

    if title_changed {
        emit_event(
            app,
            AiStreamEvent::TitleUpdated {
                session_id: session.id.clone(),
                title: session.title.clone(),
            },
        );
    }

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

    let mut llm_msgs: Vec<ProviderMessage> = Vec::new();
    for m in session.messages.iter().skip(session.compacted_count) {
        if m.role == "user" {
            llm_msgs.push(ProviderMessage::User {
                text: m.content.clone(),
                images: m.images.clone(),
            });
        } else if !m.tool_calls.is_empty() {
            let calls: Vec<ProviderToolCall> = m
                .tool_calls
                .iter()
                .map(|tc| ProviderToolCall {
                    id: tc.id.clone(),
                    name: tc.name.clone(),
                    arguments: if !tc.args_raw.is_empty() {
                        tc.args_raw.clone()
                    } else if !tc.args_preview.is_empty() {
                        tc.args_preview.clone()
                    } else {
                        "{}".into()
                    },
                })
                .collect();
            llm_msgs.push(ProviderMessage::Assistant {
                text: String::new(),
                tool_calls: calls,
            });
            for tc in &m.tool_calls {
                llm_msgs.push(ProviderMessage::ToolResult {
                    tool_call_id: tc.id.clone(),
                    name: tc.name.clone(),
                    content: if !tc.result_raw.is_empty() {
                        tc.result_raw.clone()
                    } else {
                        tc.result_preview.clone()
                    },
                });
            }
            if !m.content.is_empty() {
                llm_msgs.push(ProviderMessage::Assistant {
                    text: m.content.clone(),
                    tool_calls: Vec::new(),
                });
            }
        } else {
            llm_msgs.push(ProviderMessage::Assistant {
                text: m.content.clone(),
                tool_calls: Vec::new(),
            });
        }
    }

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
            let (ok, content) = match registry.access_of(&tc.name) {
                Some(ToolAccess::ConfirmRequired) => {
                    match describe_confirm_action(data_dir, &tc.name, &parsed_args, builtin_names) {
                        Err(e) => (false, json!({ "error": e }).to_string()),
                        Ok(summary) => {
                            let (tx, rx) = oneshot::channel::<(bool, String)>();
                            confirm_map.lock().await.insert(tc.id.clone(), tx);
                            emit_event(
                                app,
                                AiStreamEvent::ToolConfirm {
                                    session_id: session.id.clone(),
                                    assistant_msg_id: assistant_msg_id.clone(),
                                    call_id: tc.id.clone(),
                                    name: tc.name.clone(),
                                    summary,
                                    args_json: parsed_args.to_string(),
                                },
                            );
                            let wait_res = tokio::select! {
                                r = rx => match r {
                                    Ok((true, res)) => Ok((true, res)),
                                    Ok((false, reason)) => Ok((false, json!({ "cancelled": true, "reason": reason }).to_string())),
                                    Err(_) => Ok((false, json!({ "error": "确认通道已关闭" }).to_string())),
                                },
                                _ = async {
                                    while !*cancel_rx.borrow() {
                                        if cancel_rx.changed().await.is_err() {
                                            std::future::pending::<()>().await;
                                        }
                                    }
                                } => Err("已停止生成".to_string()),
                            };
                            confirm_map.lock().await.remove(&tc.id);
                            match wait_res {
                                Ok(pair) => pair,
                                Err(err) => {
                                    if !final_text.trim().is_empty() {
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
                            }
                        }
                    }
                }
                _ => match registry
                    .execute_async(Some(app), &ctx, &tc.name, &parsed_args)
                    .await
                {
                    Ok(val) => (true, val.to_string()),
                    Err(e) => (false, json!({ "error": e }).to_string()),
                },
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
                args_raw: preview_text(&tc.arguments, 4_000),
                result_raw: preview_text(&content, 4_000),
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

    let has_reply = !final_text.trim().is_empty();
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

    let should_gen_title = !session.title_customized && !session.title_generated && has_reply;
    let lock_title = user_text.trim().chars().count() >= 5 || session.messages.len() >= 4;
    let title_context = if should_gen_title {
        let mut snippet = String::new();
        for m in session
            .messages
            .iter()
            .rev()
            .take(4)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
        {
            let role = if m.role == "user" { "用户" } else { "助手" };
            let txt = preview_text(m.content.trim(), 160);
            if !txt.is_empty() {
                snippet.push_str(&format!("{role}: {txt}\n"));
            }
        }
        Some(snippet)
    } else {
        None
    };

    emit_event(
        app,
        AiStreamEvent::Done {
            session_id: session.id.clone(),
            assistant_msg_id,
        },
    );

    if let Some(snippet) = title_context {
        let app_c = app.clone();
        let client_c = client.clone();
        let cfg_c = cfg.clone();
        let dir_c = data_dir.to_path_buf();
        let sid_c = session.id.clone();
        tauri::async_runtime::spawn(async move {
            generate_session_title(
                &app_c, &client_c, &cfg_c, &dir_c, &sid_c, &snippet, lock_title,
            )
            .await;
        });
    }
    Ok(())
}

async fn generate_session_title(
    app: &AppHandle,
    client: &Client,
    cfg: &AiConfig,
    data_dir: &Path,
    session_id: &str,
    snippet: &str,
    lock_title: bool,
) {
    let (_tx, mut noop_rx) = watch::channel(false);
    let sys = "请根据以下对话内容，生成一个简短准确的中文会话标题（4到14个字），直接输出标题本身，不要加引号、书名号、句号或任何解释。如果只是简单打招呼还没有具体主题，请输出「日常问候」。";
    let msgs = vec![ProviderMessage::User {
        text: snippet.to_string(),
        images: Vec::new(),
    }];
    let Ok(resp) = stream_chat(client, cfg, sys, &msgs, &[], &mut noop_rx, |_| {}).await else {
        return;
    };
    let raw = resp
        .text
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .trim_matches(|c: char| {
            matches!(
                c,
                '"' | '\'' | '“' | '”' | '「' | '」' | '《' | '》' | '。' | '：' | ':'
            )
        });
    let cleaned = preview_text(raw.trim(), 20);
    if cleaned.is_empty() {
        return;
    }

    let Ok(mut latest) = get_session(data_dir, session_id) else {
        return;
    };
    if latest.title_customized {
        return;
    }
    if cleaned != "日常问候" || latest.title == "新会话" {
        latest.title = cleaned.clone();
    }
    if lock_title && latest.title != "日常问候" {
        latest.title_generated = true;
    }
    let _ = upsert_session(data_dir, latest.clone());
    emit_event(
        app,
        AiStreamEvent::TitleUpdated {
            session_id: session_id.to_string(),
            title: latest.title,
        },
    );
}
