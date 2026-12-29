use super::config::{AiConfig, AiProviderKind, ThinkingEffort};
use super::sessions::AiImage;
use super::tools::ToolDefinition;
use reqwest::Client;
use serde_json::{json, Value};
use tokio::sync::watch;

#[derive(Debug, Clone)]
pub struct ProviderToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone)]
pub enum ProviderMessage {
    User {
        text: String,
        images: Vec<AiImage>,
    },
    Assistant {
        text: String,
        tool_calls: Vec<ProviderToolCall>,
    },
    ToolResult {
        tool_call_id: String,
        #[allow(dead_code)]
        name: String,
        content: String,
    },
}

#[derive(Debug, Clone)]
pub struct ProviderResponse {
    pub text: String,
    pub tool_calls: Vec<ProviderToolCall>,
}

fn openai_endpoint(cfg: &AiConfig) -> String {
    let base = cfg.base_url.trim().trim_end_matches('/');
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else if cfg.provider == AiProviderKind::Ollama && !base.ends_with("/v1") {
        format!("{base}/v1/chat/completions")
    } else {
        format!("{base}/chat/completions")
    }
}

fn anthropic_endpoint(cfg: &AiConfig) -> String {
    let base = cfg.base_url.trim().trim_end_matches('/');
    if base.ends_with("/messages") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    }
}

fn parse_data_url(data_url: &str) -> Option<(String, String)> {
    let rest = data_url.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    let media_type = meta.strip_suffix(";base64").unwrap_or(meta);
    if media_type.is_empty() || data.is_empty() {
        return None;
    }
    Some((media_type.to_string(), data.to_string()))
}

fn openai_models_endpoint(cfg: &AiConfig) -> String {
    let base = cfg
        .base_url
        .trim()
        .trim_end_matches('/')
        .trim_end_matches("/chat/completions");
    if cfg.provider == AiProviderKind::Ollama && !base.ends_with("/v1") {
        format!("{base}/v1/models")
    } else {
        format!("{base}/models")
    }
}

fn anthropic_models_endpoint(cfg: &AiConfig) -> String {
    let base = cfg
        .base_url
        .trim()
        .trim_end_matches('/')
        .trim_end_matches("/messages");
    if base.ends_with("/v1") {
        format!("{base}/models")
    } else {
        format!("{base}/v1/models")
    }
}

pub async fn list_models(client: &Client, cfg: &AiConfig) -> Result<Vec<String>, String> {
    let base = cfg.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("请先填写 Base URL".into());
    }
    if cfg.provider != AiProviderKind::Ollama && cfg.api_key.trim().is_empty() {
        return Err("请先填写 API Key".into());
    }

    let mut models: Vec<String> = Vec::new();
    match cfg.provider {
        AiProviderKind::Anthropic => {
            let url = anthropic_models_endpoint(cfg);
            let resp = client
                .get(&url)
                .header("x-api-key", cfg.api_key.trim())
                .header("anthropic-version", "2023-06-01")
                .send()
                .await
                .map_err(|e| format!("获取模型列表失败: {e}"))?;
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                return Err(format!("获取模型列表失败（HTTP {status}）: {text}"));
            }
            let val: Value =
                serde_json::from_str(&text).map_err(|e| format!("解析模型列表响应失败: {e}"))?;
            if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                        let clean = id.trim();
                        if !clean.is_empty() {
                            models.push(clean.to_string());
                        }
                    }
                }
            }
        }
        AiProviderKind::Openai | AiProviderKind::Ollama => {
            let url = openai_models_endpoint(cfg);
            let mut req = client.get(&url);
            if !cfg.api_key.trim().is_empty() {
                req = req.bearer_auth(cfg.api_key.trim());
            }
            let resp = req.send().await;
            let mut fetched = false;
            if let Ok(r) = resp {
                let status = r.status();
                let text = r.text().await.unwrap_or_default();
                if status.is_success() {
                    if let Ok(val) = serde_json::from_str::<Value>(&text) {
                        if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                            for item in arr {
                                if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                                    let clean = id.trim();
                                    if !clean.is_empty() {
                                        models.push(clean.to_string());
                                    }
                                }
                            }
                            fetched = true;
                        }
                    }
                } else if cfg.provider == AiProviderKind::Openai {
                    return Err(format!("获取模型列表失败（HTTP {status}）: {text}"));
                }
            } else if let Err(e) = resp {
                if cfg.provider == AiProviderKind::Openai {
                    return Err(format!("获取模型列表失败: {e}"));
                }
            }

            // Ollama 回退原生 /api/tags
            if !fetched && cfg.provider == AiProviderKind::Ollama {
                let root = base
                    .trim_end_matches("/v1")
                    .trim_end_matches("/chat/completions");
                let tags_url = format!("{root}/api/tags");
                let resp = client
                    .get(&tags_url)
                    .send()
                    .await
                    .map_err(|e| format!("获取 Ollama 模型列表失败: {e}"))?;
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                if !status.is_success() {
                    return Err(format!("获取 Ollama 模型列表失败（HTTP {status}）: {text}"));
                }
                let val: Value = serde_json::from_str(&text)
                    .map_err(|e| format!("解析 Ollama 模型列表失败: {e}"))?;
                if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
                    for item in arr {
                        if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                            let clean = name.trim();
                            if !clean.is_empty() {
                                models.push(clean.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    models.sort();
    models.dedup();
    if models.is_empty() {
        return Err("接口未返回可用模型，请手动输入模型名称".into());
    }
    Ok(models)
}

pub async fn test_connection(client: &Client, cfg: &AiConfig) -> Result<String, String> {
    if cfg.base_url.trim().is_empty() || cfg.model.trim().is_empty() {
        return Err("请先填写 Base URL 和模型名称".into());
    }
    if cfg.provider != AiProviderKind::Ollama && cfg.api_key.trim().is_empty() {
        return Err("请先填写 API Key".into());
    }
    let (_noop_tx, mut noop_cancel) = watch::channel(false);
    let msgs = vec![ProviderMessage::User {
        text: "请只回复 OK".into(),
        images: Vec::new(),
    }];
    let resp = stream_chat(
        client,
        cfg,
        "你是连接测试助手。",
        &msgs,
        &[],
        &mut noop_cancel,
        |_| {},
    )
    .await?;
    Ok(if resp.text.trim().is_empty() {
        "连接成功".into()
    } else {
        format!("连接成功：{}", resp.text.trim())
    })
}

pub async fn stream_chat<F>(
    client: &Client,
    cfg: &AiConfig,
    system_prompt: &str,
    messages: &[ProviderMessage],
    tools: &[ToolDefinition],
    cancel_rx: &mut watch::Receiver<bool>,
    mut on_delta: F,
) -> Result<ProviderResponse, String>
where
    F: FnMut(&str),
{
    if cfg.base_url.trim().is_empty() || cfg.model.trim().is_empty() {
        return Err("请先在「设置 → AI 助手」中填写 Base URL 和模型名称".into());
    }
    if cfg.provider != AiProviderKind::Ollama && cfg.api_key.trim().is_empty() {
        return Err("请先在「设置 → AI 助手」中配置 API Key".into());
    }

    match cfg.provider {
        AiProviderKind::Openai | AiProviderKind::Ollama => {
            stream_openai(
                client,
                cfg,
                system_prompt,
                messages,
                tools,
                cancel_rx,
                &mut on_delta,
            )
            .await
        }
        AiProviderKind::Anthropic => {
            stream_anthropic(
                client,
                cfg,
                system_prompt,
                messages,
                tools,
                cancel_rx,
                &mut on_delta,
            )
            .await
        }
    }
}

async fn stream_openai<F>(
    client: &Client,
    cfg: &AiConfig,
    system_prompt: &str,
    messages: &[ProviderMessage],
    tools: &[ToolDefinition],
    cancel_rx: &mut watch::Receiver<bool>,
    on_delta: &mut F,
) -> Result<ProviderResponse, String>
where
    F: FnMut(&str),
{
    let mut api_msgs = vec![json!({ "role": "system", "content": system_prompt })];
    for m in messages {
        match m {
            ProviderMessage::User { text, images } => {
                if images.is_empty() {
                    api_msgs.push(json!({ "role": "user", "content": text }));
                } else {
                    let mut parts = Vec::new();
                    if !text.trim().is_empty() {
                        parts.push(json!({ "type": "text", "text": text }));
                    }
                    for img in images {
                        parts.push(json!({
                            "type": "image_url",
                            "image_url": { "url": img.data_url }
                        }));
                    }
                    api_msgs.push(json!({ "role": "user", "content": parts }));
                }
            }
            ProviderMessage::Assistant { text, tool_calls } => {
                let mut obj = json!({
                    "role": "assistant",
                    "content": if text.is_empty() { Value::Null } else { Value::String(text.clone()) }
                });
                if !tool_calls.is_empty() {
                    obj["tool_calls"] = Value::Array(
                        tool_calls
                            .iter()
                            .map(|tc| {
                                json!({
                                    "id": tc.id,
                                    "type": "function",
                                    "function": {
                                        "name": tc.name,
                                        "arguments": tc.arguments
                                    }
                                })
                            })
                            .collect(),
                    );
                }
                api_msgs.push(obj);
            }
            ProviderMessage::ToolResult {
                tool_call_id,
                content,
                ..
            } => {
                api_msgs.push(json!({
                    "role": "tool",
                    "tool_call_id": tool_call_id,
                    "content": content
                }));
            }
        }
    }

    let mut body = json!({
        "model": cfg.model,
        "messages": api_msgs,
        "stream": true
    });
    if cfg.provider == AiProviderKind::Ollama {
        // 16GB 笔记本五开场景下提示 Ollama 空闲后自动卸载，避免长期占用内存/显存
        body["keep_alive"] = json!("60s");
    }
    match cfg.thinking_effort {
        ThinkingEffort::Default => {}
        ThinkingEffort::Low => body["reasoning_effort"] = json!("low"),
        ThinkingEffort::Medium => body["reasoning_effort"] = json!("medium"),
        ThinkingEffort::High => body["reasoning_effort"] = json!("high"),
    }
    if !tools.is_empty() {
        body["tools"] = Value::Array(
            tools
                .iter()
                .map(|t| {
                    json!({
                        "type": "function",
                        "function": {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters
                        }
                    })
                })
                .collect(),
        );
        body["tool_choice"] = json!("auto");
    }

    let mut req = client.post(openai_endpoint(cfg)).json(&body);
    if !cfg.api_key.trim().is_empty() {
        req = req.bearer_auth(cfg.api_key.trim());
    }

    let mut resp = tokio::select! {
        r = req.send() => r.map_err(|e| format!("请求模型失败: {e}"))?,
        _ = wait_cancel(cancel_rx) => return Err("已停止生成".into()),
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let err_text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "模型接口返回错误 ({status}): {}",
            trim_err(&err_text)
        ));
    }

    let mut full_text = String::new();
    let mut tool_calls: Vec<ProviderToolCall> = Vec::new();
    let mut buf = String::new();
    let mut raw_bytes = Vec::new();

    loop {
        let chunk_opt = tokio::select! {
            c = resp.chunk() => c.map_err(|e| format!("读取流式响应失败: {e}"))?,
            _ = wait_cancel(cancel_rx) => return Err("已停止生成".into()),
        };
        let Some(chunk) = chunk_opt else { break };
        raw_bytes.extend_from_slice(&chunk);
        // 安全解码 UTF-8，保留不完整多字节尾部等待下一块
        let valid_len = utf8_valid_prefix_len(&raw_bytes);
        if valid_len > 0 {
            let s = std::str::from_utf8(&raw_bytes[..valid_len]).unwrap_or("");
            buf.push_str(s);
            raw_bytes.drain(..valid_len);
        }

        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if data.is_empty() || data == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(data) {
                    if let Some(err) = v.get("error") {
                        return Err(format!("模型返回错误: {}", trim_err(&err.to_string())));
                    }
                    let Some(delta) = v
                        .get("choices")
                        .and_then(|c| c.get(0))
                        .and_then(|c| c.get("delta"))
                    else {
                        continue;
                    };
                    if let Some(text) = delta.get("content").and_then(|x| x.as_str()) {
                        if !text.is_empty() {
                            full_text.push_str(text);
                            on_delta(text);
                        }
                    }
                    if let Some(tcs) = delta.get("tool_calls").and_then(|x| x.as_array()) {
                        for tc in tcs {
                            let idx =
                                tc.get("index").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
                            while tool_calls.len() <= idx {
                                tool_calls.push(ProviderToolCall {
                                    id: String::new(),
                                    name: String::new(),
                                    arguments: String::new(),
                                });
                            }
                            let slot = &mut tool_calls[idx];
                            if let Some(id) = tc.get("id").and_then(|x| x.as_str()) {
                                slot.id.push_str(id);
                            }
                            if let Some(func) = tc.get("function") {
                                if let Some(name) = func.get("name").and_then(|x| x.as_str()) {
                                    slot.name.push_str(name);
                                }
                                if let Some(args) = func.get("arguments").and_then(|x| x.as_str()) {
                                    slot.arguments.push_str(args);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 移除空 tool_calls 并补齐缺失的 id
    let tool_calls: Vec<ProviderToolCall> = tool_calls
        .into_iter()
        .enumerate()
        .filter(|(_, tc)| !tc.name.is_empty())
        .map(|(i, mut tc)| {
            if tc.id.is_empty() {
                tc.id = format!("call_{i}");
            }
            if tc.arguments.trim().is_empty() {
                tc.arguments = "{}".into();
            }
            tc
        })
        .collect();

    Ok(ProviderResponse {
        text: full_text,
        tool_calls,
    })
}

async fn stream_anthropic<F>(
    client: &Client,
    cfg: &AiConfig,
    system_prompt: &str,
    messages: &[ProviderMessage],
    tools: &[ToolDefinition],
    cancel_rx: &mut watch::Receiver<bool>,
    on_delta: &mut F,
) -> Result<ProviderResponse, String>
where
    F: FnMut(&str),
{
    let mut api_msgs = Vec::new();
    for m in messages {
        match m {
            ProviderMessage::User { text, images } => {
                let mut blocks = Vec::new();
                for img in images {
                    if let Some((media_type, data)) = parse_data_url(&img.data_url) {
                        blocks.push(json!({
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": media_type,
                                "data": data
                            }
                        }));
                    }
                }
                if !text.trim().is_empty() || blocks.is_empty() {
                    blocks.push(json!({ "type": "text", "text": text }));
                }
                api_msgs.push(json!({ "role": "user", "content": blocks }));
            }
            ProviderMessage::Assistant { text, tool_calls } => {
                let mut blocks = Vec::new();
                if !text.is_empty() {
                    blocks.push(json!({ "type": "text", "text": text }));
                }
                for tc in tool_calls {
                    let input: Value = serde_json::from_str(&tc.arguments).unwrap_or(json!({}));
                    blocks.push(json!({
                        "type": "tool_use",
                        "id": tc.id,
                        "name": tc.name,
                        "input": input
                    }));
                }
                api_msgs.push(json!({ "role": "assistant", "content": blocks }));
            }
            ProviderMessage::ToolResult {
                tool_call_id,
                content,
                ..
            } => {
                api_msgs.push(json!({
                    "role": "user",
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": tool_call_id,
                        "content": content
                    }]
                }));
            }
        }
    }

    let mut body = json!({
        "model": cfg.model,
        "max_tokens": 4096,
        "system": system_prompt,
        "messages": api_msgs,
        "stream": true
    });
    let budget = match cfg.thinking_effort {
        ThinkingEffort::Default => None,
        ThinkingEffort::Low => Some(2_048),
        ThinkingEffort::Medium => Some(8_192),
        ThinkingEffort::High => Some(16_384),
    };
    if let Some(budget_tokens) = budget {
        body["thinking"] = json!({
            "type": "enabled",
            "budget_tokens": budget_tokens
        });
        body["max_tokens"] = json!(budget_tokens + 4_096);
    }
    if !tools.is_empty() {
        body["tools"] = Value::Array(
            tools
                .iter()
                .map(|t| {
                    json!({
                        "name": t.name,
                        "description": t.description,
                        "input_schema": t.parameters
                    })
                })
                .collect(),
        );
    }

    let req = client
        .post(anthropic_endpoint(cfg))
        .header("x-api-key", cfg.api_key.trim())
        .header("anthropic-version", "2023-06-01")
        .json(&body);

    let mut resp = tokio::select! {
        r = req.send() => r.map_err(|e| format!("请求 Claude 失败: {e}"))?,
        _ = cancel_rx.changed() => return Err("已停止生成".into()),
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let err_text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Claude 接口返回错误 ({status}): {}",
            trim_err(&err_text)
        ));
    }

    let mut full_text = String::new();
    let mut tool_calls: Vec<(usize, ProviderToolCall)> = Vec::new();
    let mut buf = String::new();
    let mut raw_bytes = Vec::new();

    loop {
        let chunk_opt = tokio::select! {
            c = resp.chunk() => c.map_err(|e| format!("读取流式响应失败: {e}"))?,
            _ = wait_cancel(cancel_rx) => return Err("已停止生成".into()),
        };
        let Some(chunk) = chunk_opt else { break };
        raw_bytes.extend_from_slice(&chunk);
        let valid_len = utf8_valid_prefix_len(&raw_bytes);
        if valid_len > 0 {
            let s = std::str::from_utf8(&raw_bytes[..valid_len]).unwrap_or("");
            buf.push_str(s);
            raw_bytes.drain(..valid_len);
        }

        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data.is_empty() {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(data) else {
                continue;
            };
            match v.get("type").and_then(|x| x.as_str()).unwrap_or("") {
                "error" => {
                    return Err(format!("Claude 返回错误: {}", trim_err(&v.to_string())));
                }
                "content_block_start" => {
                    let idx = v.get("index").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
                    if let Some(cb) = v.get("content_block") {
                        if cb.get("type").and_then(|x| x.as_str()) == Some("tool_use") {
                            let id = cb
                                .get("id")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .to_string();
                            let name = cb
                                .get("name")
                                .and_then(|x| x.as_str())
                                .unwrap_or("")
                                .to_string();
                            tool_calls.push((
                                idx,
                                ProviderToolCall {
                                    id,
                                    name,
                                    arguments: String::new(),
                                },
                            ));
                        }
                    }
                }
                "content_block_delta" => {
                    let idx = v.get("index").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
                    if let Some(delta) = v.get("delta") {
                        match delta.get("type").and_then(|x| x.as_str()).unwrap_or("") {
                            "text_delta" => {
                                if let Some(text) = delta.get("text").and_then(|x| x.as_str()) {
                                    if !text.is_empty() {
                                        full_text.push_str(text);
                                        on_delta(text);
                                    }
                                }
                            }
                            "input_json_delta" => {
                                if let Some(pj) = delta.get("partial_json").and_then(|x| x.as_str())
                                {
                                    if let Some((_, tc)) =
                                        tool_calls.iter_mut().find(|(i, _)| *i == idx)
                                    {
                                        tc.arguments.push_str(pj);
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
                _ => {}
            }
        }
    }

    let tool_calls = tool_calls
        .into_iter()
        .map(|(_, mut tc)| {
            if tc.arguments.trim().is_empty() {
                tc.arguments = "{}".into();
            }
            tc
        })
        .collect();

    Ok(ProviderResponse {
        text: full_text,
        tool_calls,
    })
}

fn utf8_valid_prefix_len(bytes: &[u8]) -> usize {
    match std::str::from_utf8(bytes) {
        Ok(_) => bytes.len(),
        Err(e) => e.valid_up_to(),
    }
}

async fn wait_cancel(rx: &mut watch::Receiver<bool>) {
    loop {
        if *rx.borrow() {
            return;
        }
        if rx.changed().await.is_err() {
            std::future::pending::<()>().await;
            return;
        }
    }
}

fn trim_err(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 240 {
        s.to_string()
    } else {
        let prefix: String = chars.into_iter().take(240).collect();
        format!("{prefix}…")
    }
}
