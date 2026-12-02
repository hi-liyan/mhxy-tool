import { useEffect, useState } from "react";
import { ai, type AiConfigView, type AiProviderKind } from "../storage";
import { useUi } from "./ui";

const PRESETS: { label: string; provider: AiProviderKind; baseUrl: string; model: string }[] = [
  { label: "DeepSeek", provider: "openai", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { label: "通义千问", provider: "openai", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { label: "OpenAI", provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { label: "Ollama", provider: "ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b" },
  { label: "Claude", provider: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-3-5-sonnet-latest" },
];

export function AiSettingsCard() {
  const { toast } = useUi();
  const [view, setView] = useState<AiConfigView | null>(null);
  const [provider, setProvider] = useState<AiProviderKind>("openai");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [compactChars, setCompactChars] = useState("24000");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ai.available) return;
    ai.getConfig()
      .then((c) => {
        setView(c);
        setProvider(c.provider);
        setBaseUrl(c.base_url);
        setModel(c.model);
        setCompactChars(String(c.compact_threshold_chars));
      })
      .catch((e) => toast(String(e), "err"));
  }, [toast]);

  if (!ai.available) {
    return (
      <section className="card span-2">
        <h2>AI 助手</h2>
        <p className="muted">AI 助手需要在桌面应用中使用（当前是浏览器预览模式）。</p>
      </section>
    );
  }

  const buildInput = () => {
    const threshold = parseInt(compactChars, 10);
    return {
      provider,
      base_url: baseUrl.trim(),
      api_key: clearKey ? "" : apiKey.trim() ? apiKey.trim() : null,
      model: model.trim(),
      compact_threshold_chars: Number.isFinite(threshold) ? Math.min(200_000, Math.max(4000, threshold)) : 24000,
    };
  };

  const save = async () => {
    if (!baseUrl.trim() || !model.trim()) return toast("请填写 Base URL 和模型名称", "err");
    setBusy(true);
    try {
      const next = await ai.saveConfig(buildInput());
      setView(next);
      setCompactChars(String(next.compact_threshold_chars));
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

  return (
    <section className="card span-2">
      <div className="card-head">
        <h2>AI 助手</h2>
        <div className="row">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="chip"
              onClick={() => {
                setProvider(p.provider);
                setBaseUrl(p.baseUrl);
                setModel(p.model);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid-3">
        <div className="field">
          <label>接口协议</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value as AiProviderKind)}>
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
          <label>模型名称（发送图片需选视觉模型）</label>
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="gpt-4o-mini / deepseek-chat" />
        </div>
      </div>

      <div className="grid-2" style={{ marginTop: 12 }}>
        <div className="field">
          <label>
            API Key{" "}
            {view?.has_api_key && !clearKey && <span className="muted">（已配置：{view.api_key_masked}，留空则保持不变）</span>}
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
          <label>上下文自动摘要压缩阈值（字符数，最低 4000）</label>
          <div className="input-unit">
            <input type="number" min={4000} step={1000} value={compactChars} onChange={(e) => setCompactChars(e.target.value)} />
            <span>字</span>
          </div>
        </div>
      </div>

      <div className="start-row" style={{ marginTop: 12 }}>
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
