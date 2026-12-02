import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { BUILTIN_CATALOG } from "../itemCatalog";
import { ai, type AiConfigView, type AiImage, type AiMessage, type AiSession, type AiSessionSummary, type AiStreamEvent, type AiToolCallLog } from "../storage";
import { fmtDateTime, uid } from "../utils";
import { Modal, useUi } from "../components/ui";
import { Markdown } from "../components/Markdown";

const ACTIVE_SESSION_KEY = "mhxy-ai-active-session";
const SIDEBAR_COLLAPSED_KEY = "mhxy-ai-sidebar-collapsed";

const TOOL_LABELS: Record<string, string> = {
  get_overview: "查询账本概览",
  query_sessions: "检索刷本场次",
  get_session_detail: "查询场次明细",
  query_analysis: "统计分析数据",
  query_items: "查询物品估值",
  query_todos_and_gold: "查询待办与金价",
};

const QUICK_PROMPTS = [
  "总结我本周的刷本收益和点卡成本",
  "最近 30 天哪天出货最好？有哪些高价值掉落？",
  "查一下最近的亏损场次和原因",
  "有哪些未完成的待办？最近金价怎么变化？",
];

interface LiveTurn {
  assistantMsgId: string;
  content: string;
  toolCalls: AiToolCallLog[];
}

/** 压缩超大图片到合理尺寸，避免单张截图过大拖慢请求与存储 */
async function readImageFile(file: File): Promise<AiImage> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`读取图片失败: ${file.name}`));
    reader.readAsDataURL(file);
  });

  if (file.size <= 700_000) {
    return { id: uid(), name: file.name || "image.png", data_url: rawUrl };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxSide = 1600;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve({ id: uid(), name: file.name || "image.png", data_url: rawUrl });
      ctx.drawImage(img, 0, 0, w, h);
      resolve({ id: uid(), name: file.name || "image.png", data_url: canvas.toDataURL("image/jpeg", 0.85) });
    };
    img.onerror = () => resolve({ id: uid(), name: file.name || "image.png", data_url: rawUrl });
    img.src = rawUrl;
  });
}

export default function AiPage({ active, onGoSettings }: { active: boolean; onGoSettings: () => void }) {
  const { confirm, toast } = useUi();
  const [sessions, setSessions] = useState<AiSessionSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_SESSION_KEY);
    } catch {
      return null;
    }
  });
  const [session, setSession] = useState<AiSession | null>(null);
  const [liveBySession, setLiveBySession] = useState<Record<string, LiveTurn>>({});
  const [text, setText] = useState("");
  const [images, setImages] = useState<AiImage[]>([]);
  const [dragging, setDragging] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [previewImg, setPreviewImg] = useState<AiImage | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };
  const [thresholdChars, setThresholdChars] = useState(24_000);
  const [hasConfig, setHasConfig] = useState<boolean | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<string | null>(activeId);
  activeIdRef.current = activeId;

  const builtinNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const it of BUILTIN_CATALOG) map[it.id] = it.name;
    return map;
  }, []);

  const selectSession = useCallback(async (id: string) => {
    setActiveId(id);
    try {
      localStorage.setItem(ACTIVE_SESSION_KEY, id);
    } catch {
      // ignore
    }
    try {
      const s = await ai.getSession(id);
      setSession(s);
    } catch (e) {
      toast(String(e), "err");
    }
  }, [toast]);

  const refreshList = useCallback(async (preferredId?: string | null) => {
    const list = await ai.listSessions();
    setSessions(list);
    const target =
      (preferredId && list.some((s) => s.id === preferredId) && preferredId) ||
      (activeIdRef.current && list.some((s) => s.id === activeIdRef.current) && activeIdRef.current) ||
      list[0]?.id ||
      null;
    if (target) {
      await selectSession(target);
    } else {
      const created = await ai.createSession();
      setSessions([
        {
          id: created.id,
          title: created.title,
          created_at: created.created_at,
          updated_at: created.updated_at,
          message_count: 0,
          has_summary: false,
          context_chars: 0,
        },
      ]);
      setActiveId(created.id);
      setSession(created);
    }
  }, [selectSession]);

  const applyConfig = useCallback((c: AiConfigView) => {
    setThresholdChars(c.compact_threshold_chars);
    setHasConfig(c.provider === "ollama" ? Boolean(c.base_url && c.model) : c.has_api_key && Boolean(c.base_url && c.model));
  }, []);

  const refreshConfig = useCallback(() => {
    if (!ai.available) return;
    ai.getConfig().then(applyConfig).catch(() => {});
  }, [applyConfig]);

  useEffect(() => {
    if (!ai.available) return;
    refreshConfig();
    refreshList(activeIdRef.current).catch((e) => toast(String(e), "err"));
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<AiConfigView>).detail;
      if (detail) applyConfig(detail);
      else refreshConfig();
    };
    window.addEventListener("mhxy-ai-config-updated", onUpdated);
    return () => window.removeEventListener("mhxy-ai-config-updated", onUpdated);
  }, [applyConfig, refreshConfig, refreshList, toast]);

  useEffect(() => {
    if (active) refreshConfig();
  }, [active, refreshConfig]);

  useEffect(() => {
    if (!ai.available) return;
    const unlistenPromise = listen<AiStreamEvent>(ai.EVENT, (ev) => {
      const p = ev.payload;
      if (p.type === "started") {
        setLiveBySession((prev) => ({
          ...prev,
          [p.session_id]: { assistantMsgId: p.assistant_msg_id, content: "", toolCalls: [] },
        }));
      } else if (p.type === "delta") {
        setLiveBySession((prev) => {
          const cur = prev[p.session_id] ?? { assistantMsgId: p.assistant_msg_id, content: "", toolCalls: [] };
          return { ...prev, [p.session_id]: { ...cur, content: cur.content + p.chunk } };
        });
      } else if (p.type === "tool_start") {
        setLiveBySession((prev) => {
          const cur = prev[p.session_id] ?? { assistantMsgId: p.assistant_msg_id, content: "", toolCalls: [] };
          return {
            ...prev,
            [p.session_id]: {
              ...cur,
              toolCalls: [...cur.toolCalls, { id: p.call_id, name: p.name, args_preview: p.args_preview, result_preview: "", ok: true }],
            },
          };
        });
      } else if (p.type === "tool_done") {
        setLiveBySession((prev) => {
          const cur = prev[p.session_id];
          if (!cur) return prev;
          return {
            ...prev,
            [p.session_id]: {
              ...cur,
              toolCalls: cur.toolCalls.map((t) =>
                t.id === p.call_id ? { ...t, result_preview: p.result_preview, ok: p.ok } : t,
              ),
            },
          };
        });
      } else if (p.type === "compacted") {
        if (p.session_id === activeIdRef.current) {
          ai.getSession(p.session_id).then(setSession).catch(() => {});
        }
        ai.listSessions().then(setSessions).catch(() => {});
        toast("上下文较长，已自动摘要压缩");
      } else if (p.type === "done" || p.type === "error") {
        setLiveBySession((prev) => {
          const next = { ...prev };
          delete next[p.session_id];
          return next;
        });
        if (p.type === "error" && p.message !== "已停止生成") {
          toast(p.message, "err");
        }
        ai.listSessions().then(setSessions).catch(() => {});
        if (p.session_id === activeIdRef.current) {
          ai.getSession(p.session_id).then(setSession).catch(() => {});
        }
      }
    });
    return () => {
      unlistenPromise.then((u) => u());
    };
  }, [toast]);

  const live = activeId ? liveBySession[activeId] : undefined;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session?.messages.length, live?.content, live?.toolCalls.length]);

  if (!ai.available) {
    return (
      <div className="page">
        <h1>AI 助手</h1>
        <section className="card">
          <p className="muted">AI 助手需要在桌面应用中使用（当前是浏览器预览模式）。</p>
        </section>
      </div>
    );
  }

  const addImageFiles = async (files: FileList | File[]) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (imgs.length === 0) return;
    try {
      const loaded = await Promise.all(imgs.map(readImageFile));
      setImages((prev) => [...prev, ...loaded].slice(0, 6));
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      addImageFiles(files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) addImageFiles(e.dataTransfer.files);
  };

  const sendMessage = async (overrideText?: string) => {
    if (!session || live) return;
    const content = (overrideText ?? text).trim();
    const imgs = overrideText ? [] : images;
    if (!content && imgs.length === 0) return;

    const optimisticMsg: AiMessage = {
      id: uid(),
      role: "user",
      content,
      images: imgs,
      tool_calls: [],
      created_at: Date.now(),
    };
    setSession((s) => (s ? { ...s, messages: [...s.messages, optimisticMsg] } : s));
    if (!overrideText) {
      setText("");
      setImages([]);
    }
    try {
      await ai.chatSend(session.id, content, imgs, builtinNames);
    } catch (e) {
      toast(String(e), "err");
      ai.getSession(session.id).then(setSession).catch(() => {});
    }
  };

  const createNewSession = async () => {
    try {
      const created = await ai.createSession();
      const list = await ai.listSessions();
      setSessions(list);
      setActiveId(created.id);
      setSession(created);
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, created.id);
      } catch {
        // ignore
      }
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const removeSession = async (s: AiSessionSummary) => {
    const ok = await confirm({
      title: "删除会话",
      message: `确定删除会话「${s.title}」？删除后不可恢复。`,
      okText: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await ai.deleteSession(s.id);
      await refreshList(activeId === s.id ? null : activeId);
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const compactNow = async () => {
    if (!session || live || compacting) return;
    setCompacting(true);
    try {
      const updated = await ai.compactSession(session.id);
      setSession(updated);
      setSessions(await ai.listSessions());
      toast("已完成上下文摘要压缩");
    } catch (e) {
      toast(String(e), "err");
    } finally {
      setCompacting(false);
    }
  };

  const activeSummary = sessions.find((s) => s.id === activeId);

  return (
    <div className="page ai-page">
      <div className={`ai-shell ${sidebarCollapsed ? "collapsed" : ""}`}>
        {!sidebarCollapsed && (
          <aside className="card ai-sidebar">
            <div className="ai-sidebar-head">
              <span className="ai-sidebar-title">会话列表</span>
              <div className="row" style={{ gap: 4 }}>
                <button type="button" className="btn primary small" onClick={createNewSession}>
                  ＋ 新建
                </button>
                <button type="button" className="icon-btn" title="收起会话列表" onClick={toggleSidebar}>
                  «
                </button>
              </div>
            </div>
            <div className="ai-session-list" data-tauri-drag-region="false">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className={`ai-session-item ${s.id === activeId ? "active" : ""}`}
                >
                  <button
                    type="button"
                    className="ai-session-main"
                    onClick={() => selectSession(s.id)}
                  >
                    <div className="ai-session-title" title={s.title}>
                      {s.title}
                    </div>
                    <div className="ai-session-meta">
                      {s.message_count} 条 · {fmtDateTime(s.updated_at)}
                      {s.has_summary ? " · 已压缩" : ""}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="icon-btn del"
                    title="删除会话"
                    onClick={() => removeSession(s)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </aside>
        )}

        <section className="card ai-main">
          <div className="ai-topbar">
            <div className="ai-topbar-title">
              {sidebarCollapsed && (
                <button type="button" className="btn small" title="展开会话列表" onClick={toggleSidebar}>
                  » 会话
                </button>
              )}
              <strong>{session?.title ?? "AI 助手"}</strong>
              <span className="chip static">Agent 模式</span>
              {activeSummary && (
                <span className="muted small">
                  上下文 {Math.round(activeSummary.context_chars / 100) / 10}k / {Math.round(thresholdChars / 100) / 10}k 字
                </span>
              )}
            </div>
            <div className="row">
              <button
                type="button"
                className="btn small"
                disabled={!session || !!live || compacting || (session?.messages.length ?? 0) < 3}
                onClick={compactNow}
                title="将较早对话压缩为摘要，节省上下文"
              >
                {compacting ? "压缩中…" : "压缩上下文"}
              </button>
              <button type="button" className="btn small ghost" onClick={onGoSettings}>
                模型设置
              </button>
            </div>
          </div>

          {hasConfig === false && (
            <div className="ai-banner">
              <span>尚未配置 AI 模型或 API Key，请先前往设置完成配置。</span>
              <button type="button" className="btn primary small" onClick={onGoSettings}>
                去设置
              </button>
            </div>
          )}

          <div className="ai-messages" data-tauri-drag-region="false">
            {session && session.messages.length === 0 && !live && (
              <div className="ai-empty">
                <p>可以直接询问你的刷本收益、点卡成本、历史场次、物品估值、待办或截图分析：</p>
                <div className="ai-quick-list">
                  {QUICK_PROMPTS.map((q) => (
                    <button key={q} type="button" className="chip" onClick={() => sendMessage(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {session?.messages.map((m, idx) => (
              <Fragment key={m.id}>
                {session.compacted_count > 0 && idx === session.compacted_count && session.summary && (
                  <div className="ai-summary-card">
                    <div className="ai-summary-head">以上 {session.compacted_count} 条对话已摘要压缩</div>
                    <div className="ai-summary-body">{session.summary}</div>
                  </div>
                )}
                <MessageBubble msg={m} onPreviewImage={setPreviewImg} />
              </Fragment>
            ))}

            {session && session.compacted_count > 0 && session.compacted_count >= session.messages.length && session.summary && (
              <div className="ai-summary-card">
                <div className="ai-summary-head">历史对话摘要</div>
                <div className="ai-summary-body">{session.summary}</div>
              </div>
            )}

            {live && (
              <MessageBubble
                msg={{
                  id: live.assistantMsgId,
                  role: "assistant",
                  content: live.content,
                  images: [],
                  tool_calls: live.toolCalls,
                  created_at: Date.now(),
                }}
                streaming
                onPreviewImage={setPreviewImg}
              />
            )}
            <div ref={chatEndRef} />
          </div>

          <div
            className={`ai-composer ${dragging ? "dragging" : ""}`}
            data-tauri-drag-region="false"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            {images.length > 0 && (
              <div className="ai-image-strip">
                {images.map((img) => (
                  <div key={img.id} className="ai-thumb">
                    <img src={img.data_url} alt={img.name} title="点击查看大图" onClick={() => setPreviewImg(img)} />
                    <button
                      type="button"
                      className="ai-thumb-del"
                      onClick={() => setImages((prev) => prev.filter((x) => x.id !== img.id))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <textarea
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              placeholder={dragging ? "松开即可添加图片…" : "输入问题（Enter 发送，Shift+Enter 换行；支持拖拽或 Ctrl+V 粘贴图片）"}
            />
            <div className="ai-composer-bar">
              <div className="row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files) addImageFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                <button type="button" className="btn small" onClick={() => fileInputRef.current?.click()}>
                  ＋ 添加图片
                </button>
                <span className="muted small">支持拖入 / 粘贴图片（最多 6 张）</span>
              </div>
              {live && activeId ? (
                <button type="button" className="btn danger" onClick={() => ai.chatCancel(activeId)}>
                  停止生成
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  disabled={!session || (!text.trim() && images.length === 0)}
                  onClick={() => sendMessage()}
                >
                  发送
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
      {previewImg && (
        <Modal title={previewImg.name || "图片预览"} onClose={() => setPreviewImg(null)} width={760}>
          <img className="ai-preview-img" src={previewImg.data_url} alt={previewImg.name} />
        </Modal>
      )}
    </div>
  );
}

function MessageBubble({
  msg,
  streaming,
  onPreviewImage,
}: {
  msg: AiMessage;
  streaming?: boolean;
  onPreviewImage: (img: AiImage) => void;
}) {
  const isUser = msg.role === "user";
  return (
    <div className={`ai-msg ${isUser ? "user" : "assistant"}`}>
      <div className="ai-msg-role">{isUser ? "我" : "AI 助手"}</div>
      {msg.tool_calls.length > 0 && (
        <div className="ai-tools">
          {msg.tool_calls.map((tc) => (
            <details key={tc.id} className={`ai-tool ${tc.ok ? "ok" : "err"}`}>
              <summary>
                <span>{TOOL_LABELS[tc.name] ?? tc.name}</span>
                <span className="muted small">{tc.result_preview ? (tc.ok ? "已完成" : "失败") : "查询中…"}</span>
              </summary>
              {tc.args_preview && <div className="ai-tool-detail">参数：{tc.args_preview}</div>}
              {tc.result_preview && <div className="ai-tool-detail">结果：{tc.result_preview}</div>}
            </details>
          ))}
        </div>
      )}
      {msg.images.length > 0 && (
        <div className="ai-msg-images">
          {msg.images.map((img) => (
            <img key={img.id} src={img.data_url} alt={img.name} title="点击查看大图" onClick={() => onPreviewImage(img)} />
          ))}
        </div>
      )}
      <div className="ai-msg-content">
        {isUser ? (
          msg.content
        ) : msg.content ? (
          <Markdown text={msg.content} />
        ) : streaming ? (
          <span className="muted">思考中…</span>
        ) : null}
      </div>
    </div>
  );
}
