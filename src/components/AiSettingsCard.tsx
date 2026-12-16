import { useEffect, useMemo, useRef, useState } from "react";
import { ai, type AiConfigView, type AiProviderKind, type ThinkingEffort } from "../storage";
import { useUi } from "./ui";

const PRESETS: { label: string; provider: AiProviderKind; baseUrl: string; model: string; ctxTokens: number }[] = [
  { label: "DeepSeek", provider: "openai", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", ctxTokens: 64_000 },
  { label: "通义千问", provider: "openai", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", ctxTokens: 128_000 },
  { label: "OpenAI", provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", ctxTokens: 128_000 },
  { label: "Ollama", provider: "ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b", ctxTokens: 32_000 },
  { label: "Claude", provider: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-3-5-sonnet-latest", ctxTokens: 200_000 },
];

const CONTEXT_PRESETS = [
  { label: "32K", value: 32_000 },
  { label: "64K", value: 64_000 },
  { label: "128K", value: 128_000 },
  { label: "200K", value: 200_000 },
  { label: "1M", value: 1_000_000 },
];

function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(2).replace(/\.?0+$/, "")}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(Math.round(n));
}

export function AiSettingsCard() {
  const { toast } = useUi();
  const [view, setView] = useState<AiConfigView | null>(null);
  const [provider, setProvider] = useState<AiProviderKind>("openai");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [contextTokens, setContextTokens] = useState("128000");
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>("default");
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [busy, setBusy] = useState(false);
  const comboRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!modelDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (comboRef.current && !comboRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [modelDropdownOpen]);

  const filteredModels = useMemo(() => {
    const q = model.trim().toLowerCase();
    if (!q || availableModels.includes(model)) return availableModels;
    const matched = availableModels.filter((m) => m.toLowerCase().includes(q));
    return matched.length > 0 ? matched : availableModels;
  }, [availableModels, model]);

  useEffect(() => {
    if (!ai.available) return;
    ai.getConfig()
      .then((c) => {
        setView(c);
        setProvider(c.provider);
        setBaseUrl(c.base_url);
        setModel(c.model);
        setContextTokens(String(c.context_window_tokens || 128_000));
        setThinkingEffort(c.thinking_effort || "default");
      })
      .catch((e) => toast(String(e), "err"));
  }, [toast]);

  if (!ai.available) {
    return (
      <section className="card">
        <h2>AI 助手</h2>
        <p className="muted">AI 助手需要在桌面应用中使用（当前是浏览器预览模式）。</p>
      </section>
    );
  }

  const parsedTokens = parseInt(contextTokens, 10);
  const safeTokens = Number.isFinite(parsedTokens)
    ? Math.min(2_000_000, Math.max(4_000, parsedTokens))
    : 128_000;
  const compactAtTokens = Math.round(safeTokens * 0.7);

  const buildInput = () => ({
    provider,
    base_url: baseUrl.trim(),
    api_key: clearKey ? "" : apiKey.trim() ? apiKey.trim() : null,
    model: model.trim(),
    context_window_tokens: safeTokens,
    thinking_effort: thinkingEffort,
  });

  const save = async () => {
    if (!baseUrl.trim() || !model.trim()) return toast("请填写 Base URL 和模型名称", "err");
    setBusy(true);
    try {
      const next = await ai.saveConfig(buildInput());
      setView(next);
      setContextTokens(String(next.context_window_tokens));
      setThinkingEffort(next.thinking_effort || "default");
      setApiKey("");
      setClearKey(false);
      window.dispatchEvent(new CustomEvent("mhxy-ai-config-updated", { detail: next }));
      toast("AI 配置已保存");
    } catch (e) {
      toast(String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const msg = await ai.testConnection(buildInput());
      toast(msg);
    } catch (e) {
      toast(String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const fetchModels = async () => {
    setFetchingModels(true);
    try {
      const list = await ai.listModels(buildInput());
      setAvailableModels(list);
      if (list.length > 0 && !model.trim()) {
        setModel(list[0]);
      }
      setModelDropdownOpen(list.length > 0);
      toast(`已获取 ${list.length} 个可用模型`);
    } catch (e) {
      toast(String(e), "err");
    } finally {
      setFetchingModels(false);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>AI 助手</h2>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="chip"
              onClick={() => {
                setProvider(p.provider);
                setBaseUrl(p.baseUrl);
                setModel(p.model);
                setContextTokens(String(p.ctxTokens));
                setAvailableModels([]);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-form-grid">
        <div className="field">
          <label>接口协议</label>
          <select value={provider} onChange={(e) => { setProvider(e.target.value as AiProviderKind); setAvailableModels([]); }}>
            <option value="openai">OpenAI 兼容（DeepSeek / 通义 / OpenAI）</option>
            <option value="anthropic">Claude（Anthropic）</option>
            <option value="ollama">本地 Ollama</option>
          </select>
        </div>

        <div className="field">
          <label>Base URL</label>
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" />
        </div>

        <div className="field">
          <label>
            API Key{" "}
            {view?.has_api_key && !clearKey && <span className="muted">（已配置：{view.api_key_masked}，留空不变）</span>}
          </label>
          <div className="row">
            <input
              type="password"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (e.target.value) setClearKey(false);
              }}
              placeholder={provider === "ollama" ? "本地 Ollama 通常无需填写" : view?.has_api_key ? "留空保持现有密钥" : "输入 API Key"}
            />
            {view?.has_api_key && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setApiKey("");
                  setClearKey((v) => !v);
                }}
              >
                {clearKey ? "恢复保留" : "清空"}
              </button>
            )}
          </div>
        </div>

        <div className="field">
          <label>
            模型名称 <span className="muted">（发送图片需选视觉模型）</span>
          </label>
          <div className="row">
            <div className="ai-model-combo" ref={comboRef}>
              <input
                value={model}
                onFocus={() => {
                  if (availableModels.length > 0) setModelDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setModelDropdownOpen(false);
                }}
                onChange={(e) => {
                  setModel(e.target.value);
                  if (availableModels.length > 0) setModelDropdownOpen(true);
                }}
                placeholder="gpt-4o-mini / deepseek-chat"
              />
              {availableModels.length > 0 && (
                <button
                  type="button"
                  className="ai-model-combo-btn"
                  title={`选择模型（共 ${availableModels.length} 个）`}
                  aria-label="展开模型列表"
                  onClick={() => setModelDropdownOpen((v) => !v)}
                >
                  ▾
                </button>
              )}
              {modelDropdownOpen && filteredModels.length > 0 && (
                <div className="ai-model-menu" data-tauri-drag-region="false">
                  {filteredModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`ai-model-opt${m === model ? " active" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setModel(m);
                        setModelDropdownOpen(false);
                      }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="btn" disabled={fetchingModels || busy} onClick={fetchModels}>
              {fetchingModels ? "获取中…" : "获取模型"}
            </button>
          </div>
        </div>

        <div className="field">
          <label>Thinking Effort（思考强度）</label>
          <select value={thinkingEffort} onChange={(e) => setThinkingEffort(e.target.value as ThinkingEffort)}>
            <option value="default">默认（不传参数，推荐普通模型）</option>
            <option value="low">Low（轻度思考 / 更快）</option>
            <option value="medium">Medium（均衡思考）</option>
            <option value="high">High（深度思考 / 更慢）</option>
          </select>
          <span className="muted small">
            OpenAI 兼容接口会传入 <code>reasoning_effort</code>，Anthropic 会启用 <code>thinking</code> 预算（2K/8K/16K）。
          </span>
        </div>

        <div className="field">
          <label>模型上下文大小（Tokens）</label>
          <div className="input-unit unit-wide">
            <input
              type="number"
              min={4000}
              max={2000000}
              step={1000}
              value={contextTokens}
              onChange={(e) => setContextTokens(e.target.value)}
            />
            <span>Tokens</span>
          </div>
          <div className="ai-ctx-meta">
            <span className="muted small">
              换算：<b>{fmtTokens(safeTokens)}</b>
              {safeTokens >= 100_000 && safeTokens < 1_000_000 ? `（约 ${(safeTokens / 1_000_000).toFixed(2)}M）` : ""}
              {" · "}约于 70%（{fmtTokens(compactAtTokens)} Tokens）自动摘要压缩
            </span>
            <div className="ai-ctx-chips">
              {CONTEXT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`chip${safeTokens === p.value ? " active" : ""}`}
                  onClick={() => setContextTokens(String(p.value))}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="start-row" style={{ marginTop: 14 }}>
        <p className="muted small" style={{ margin: 0 }}>
          密钥独立保存在数据目录的 ai_config.json 中，不进 data.json 与备份；只读 Agent 会按需把相关统计摘要发往所选模型。
        </p>
        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={test}>
            测试连接
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={save}>
            保存
          </button>
        </div>
      </div>
    </section>
  );
}
