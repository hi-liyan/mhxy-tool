import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { BUILTIN_CATALOG } from "../itemCatalog";
import { normalizePetProfile } from "../petData";
import { applyProfileDraft, type ProfileDraftItem } from "../profileDraft";
import type { PetProfile } from "../types";
import { ai, notes as notesApi, type AiConfigView, type AiImage, type AiMessage, type AiSession, type AiSessionSummary, type AiStreamEvent, type AiToolCallLog } from "../storage";
import { useStore } from "../store";
import type { Account, NoteCategory } from "../types";
import { applyItemPrice, fmtCoin, fmtDateTime, fromWan, recordItemPriceChange, uid } from "../utils";
import { applyGold } from "../components/gold";
import { ProfileDraftConfirm } from "../components/ProfileDraftConfirm";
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
  query_todos_and_gold: "查询日历事项与金价",
  get_cbg_gold_price: "查询藏宝阁实时金价",
  cbg_get_pet_detail: "解析藏宝阁召唤兽链接",
  cbg_analyze_pet_market: "分析藏宝阁召唤兽市价",
  add_todo: "添加日历事项",
  update_todo: "更新日历事项",
  delete_todo: "删除日历事项",
  set_item_value: "设置物品估值",
  record_gold_price: "更新金价设置",
  search_notes: "检索笔记",
  get_note: "读取笔记详情",
  create_note: "新建笔记",
  update_note: "更新笔记",
  delete_note: "删除笔记",
  calc_character_xiulian: "计算人物修炼花费",
  calc_pet_xiulian: "计算宠修花费",
  calc_gang_skill: "计算帮派技能花费",
  get_character_profiles: "查询角色档案",
  update_character_profile: "更新角色档案",
  get_pet_profiles: "查询召唤兽档案",
  update_pet_profile: "更新/录入召唤兽档案",
};

const QUICK_PROMPTS = [
  "总结我本周的刷本收益和点卡成本",
  "最近 30 天哪天出货最好？有哪些高价值掉落？",
  "查一下最近的亏损场次和原因",
  "有哪些未完成的提醒？最近金价怎么变化？",
];

interface PendingConfirm {
  callId: string;
  name: string;
  summary: string;
  argsJson: string;
}

interface LiveTurn {
  assistantMsgId: string;
  content: string;
  toolCalls: AiToolCallLog[];
  pendingConfirm?: PendingConfirm;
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
  const { db, update } = useStore();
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
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<string | null>(activeId);
  activeIdRef.current = activeId;
  const activeRef = useRef(active);
  activeRef.current = active;
  // 是否处于“贴底锁定”状态：仅在可见且用户未主动上滚时自动保持在底部
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  // 60fps 流式缓冲：把突发 chunk 平滑拆分输出，避免块状跳变和频繁重渲染
  const streamBufRef = useRef<Map<string, { assistantMsgId: string; pending: string }>>(new Map());
  const streamRafRef = useRef<number | null>(null);

  const builtinNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const it of BUILTIN_CATALOG) map[it.id] = it.name;
    return map;
  }, []);

  const lockBottom = useCallback(() => {
    stickToBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  const snapToBottom = useCallback(() => {
    const el = messagesRef.current;
    if (!el || el.clientHeight === 0) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  const selectSession = useCallback(async (id: string) => {
    setActiveId(id);
    lockBottom();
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
  }, [lockBottom, toast]);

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
    ai.runningSessions()
      .then((running) => {
        if (running.length === 0) return;
        setLiveBySession((prev) => {
          const next = { ...prev };
          for (const sid of running) {
            if (!next[sid]) {
              next[sid] = { assistantMsgId: "", content: "", toolCalls: [] };
            }
          }
          return next;
        });
      })
      .catch(() => {});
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

    const tickStream = () => {
      streamRafRef.current = null;
      const buf = streamBufRef.current;
      if (buf.size === 0) return;

      const patches: { sessionId: string; assistantMsgId: string; chunk: string }[] = [];
      for (const [sid, entry] of buf.entries()) {
        if (!entry.pending) {
          buf.delete(sid);
          continue;
        }
        const chars = Array.from(entry.pending);
        const take =
          chars.length <= 12
            ? Math.min(chars.length, 2)
            : Math.min(chars.length, Math.max(3, Math.ceil(chars.length / 6)));
        const chunk = chars.slice(0, take).join("");
        const rest = chars.slice(take).join("");
        if (rest) entry.pending = rest;
        else buf.delete(sid);
        patches.push({ sessionId: sid, assistantMsgId: entry.assistantMsgId, chunk });
      }

      if (patches.length > 0) {
        setLiveBySession((prev) => {
          const next = { ...prev };
          for (const p of patches) {
            const cur = next[p.sessionId] ?? { assistantMsgId: p.assistantMsgId, content: "", toolCalls: [] };
            next[p.sessionId] = { ...cur, content: cur.content + p.chunk };
          }
          return next;
        });
      }

      if (buf.size > 0) {
        streamRafRef.current = window.requestAnimationFrame(tickStream);
      }
    };

    const scheduleTick = () => {
      if (streamRafRef.current === null) {
        streamRafRef.current = window.requestAnimationFrame(tickStream);
      }
    };

    const unlistenPromise = listen<AiStreamEvent>(ai.EVENT, (ev) => {
      const p = ev.payload;
      if (p.type === "started") {
        streamBufRef.current.delete(p.session_id);
        setLiveBySession((prev) => ({
          ...prev,
          [p.session_id]: { assistantMsgId: p.assistant_msg_id, content: "", toolCalls: [] },
        }));
        ai.listSessions().then(setSessions).catch(() => {});
      } else if (p.type === "delta") {
        const cur = streamBufRef.current.get(p.session_id);
        if (cur) {
          cur.pending += p.chunk;
        } else {
          streamBufRef.current.set(p.session_id, {
            assistantMsgId: p.assistant_msg_id,
            pending: p.chunk,
          });
        }
        scheduleTick();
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
              pendingConfirm: cur.pendingConfirm?.callId === p.call_id ? undefined : cur.pendingConfirm,
              toolCalls: cur.toolCalls.map((t) =>
                t.id === p.call_id ? { ...t, result_preview: p.result_preview, ok: p.ok } : t,
              ),
            },
          };
        });
      } else if (p.type === "tool_confirm") {
        setLiveBySession((prev) => {
          const cur = prev[p.session_id] ?? { assistantMsgId: p.assistant_msg_id, content: "", toolCalls: [] };
          return {
            ...prev,
            [p.session_id]: {
              ...cur,
              pendingConfirm: {
                callId: p.call_id,
                name: p.name,
                summary: p.summary,
                argsJson: p.args_json,
              },
            },
          };
        });
      } else if (p.type === "title_updated") {
        setSessions((prev) =>
          prev.map((s) => (s.id === p.session_id ? { ...s, title: p.title } : s)),
        );
        if (p.session_id === activeIdRef.current) {
          setSession((prev) => (prev && prev.id === p.session_id ? { ...prev, title: p.title } : prev));
        }
      } else if (p.type === "compacted") {
        if (p.session_id === activeIdRef.current) {
          ai.getSession(p.session_id).then(setSession).catch(() => {});
        }
        ai.listSessions().then(setSessions).catch(() => {});
        toast("上下文较长，已自动摘要压缩");
      } else if (p.type === "done" || p.type === "error") {
        streamBufRef.current.delete(p.session_id);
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
      if (streamRafRef.current !== null) {
        window.cancelAnimationFrame(streamRafRef.current);
        streamRafRef.current = null;
      }
      unlistenPromise.then((u) => u());
    };
  }, [toast]);

  const live = activeId ? liveBySession[activeId] : undefined;

  const scrollToBottom = useCallback(() => {
    lockBottom();
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lockBottom]);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesRef.current;
    if (!el || !activeRef.current || el.clientHeight === 0) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const prevTop = lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    if (distance <= 80) {
      stickToBottomRef.current = true;
      setShowScrollBottom(false);
    } else if (el.scrollTop < prevTop || !stickToBottomRef.current) {
      // 只有用户向上滚动（或已处于非贴底状态）才解锁，避免布局变化瞬间的高度差误解锁
      stickToBottomRef.current = false;
      setShowScrollBottom(true);
    }
  }, []);

  useEffect(() => {
    if (!active || !stickToBottomRef.current) return;
    snapToBottom();
    const raf = window.requestAnimationFrame(() => {
      if (activeRef.current && stickToBottomRef.current) {
        snapToBottom();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [active, session?.id, session?.messages.length, live?.content, live?.toolCalls.length, snapToBottom]);

  // 监听消息容器与内容区尺寸变化（图片加载、工具卡片展开、窗口缩放、从隐藏切为可见）
  useEffect(() => {
    const el = messagesRef.current;
    const content = messagesContentRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (activeRef.current && stickToBottomRef.current) {
        snapToBottom();
      }
    });
    ro.observe(el);
    if (content) ro.observe(content);
    return () => ro.disconnect();
  }, [snapToBottom]);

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
    lockBottom();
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
      lockBottom();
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

  const clearPendingConfirm = (sessionId: string) => {
    setLiveBySession((prev) => {
      const cur = prev[sessionId];
      if (!cur) return prev;
      return { ...prev, [sessionId]: { ...cur, pendingConfirm: undefined } };
    });
  };

  const handleCancelTool = async (sessionId: string, pending: PendingConfirm, reason = "用户取消了该操作") => {
    clearPendingConfirm(sessionId);
    await ai.toolConfirm(pending.callId, false, reason).catch(() => {});
  };

  const handleConfirmProfileDraft = async (
    sessionId: string,
    pending: PendingConfirm,
    draftItems: ProfileDraftItem[],
    account: Account,
  ) => {
    clearPendingConfirm(sessionId);
    try {
      const applied = draftItems.filter((it) => it.selected);
      if (applied.length === 0) {
        await ai.toolConfirm(pending.callId, false, "未选择任何修改项").catch(() => {});
        return;
      }
      let updatedSections: string[] = [];
      update((d) => {
        const acc = d.accounts.find((a) => a.id === account.id);
        if (!acc) return;
        const res = applyProfileDraft(acc.profile, draftItems);
        acc.profile = res.profile;
        updatedSections = res.updatedSections;
      });
      const resultObj = {
        ok: true,
        accountId: account.id,
        accountName: account.name,
        appliedCount: applied.length,
        updatedSections,
        appliedFields: applied.map((it) => `${it.sectionLabel}·${it.fieldLabel}`),
      };
      toast(`已更新「${account.name}」的 ${applied.length} 项角色档案`);
      await ai.toolConfirm(pending.callId, true, JSON.stringify(resultObj));
    } catch (e) {
      await ai.toolConfirm(pending.callId, false, `执行失败: ${String(e)}`).catch(() => {});
      toast(String(e), "err");
    }
  };

  const handleConfirmTool = async (sessionId: string, pending: PendingConfirm, approved: boolean) => {
    clearPendingConfirm(sessionId);
    if (!approved) {
      await ai.toolConfirm(pending.callId, false, "用户取消了该操作").catch(() => {});
      return;
    }
    try {
      const args = JSON.parse(pending.argsJson) as Record<string, unknown>;
      let resultObj: Record<string, unknown> = { ok: true };
      if (pending.name === "add_todo") {
        const date = String(args.date ?? "").trim();
        const todoText = String(args.text ?? "").trim();
        const kind = args.kind === "note" ? "note" : "reminder";
        const id = uid();
        update((d) => {
          d.todos.push({ id, date, text: todoText, done: false, createdAt: Date.now(), kind });
        });
        resultObj = { ok: true, id, date, text: todoText, kind };
        toast(`已添加${kind === "note" ? "日历备注" : "日历提醒"}：${todoText}`);
      } else if (pending.name === "update_todo") {
        const id = String(args.id ?? "").trim();
        const existing = db.todos.find((t) => t.id === id);
        if (!existing) {
          await ai.toolConfirm(pending.callId, false, `未找到 ID 为 ${id} 的日历事项`);
          return;
        }
        let nextKind: "reminder" | "note" = existing.kind === "note" ? "note" : "reminder";
        let nextDate = existing.date;
        let nextText = existing.text;
        let nextDone = existing.done;
        update((d) => {
          const target = d.todos.find((t) => t.id === id);
          if (!target) return;
          if (typeof args.date === "string" && args.date.trim()) target.date = args.date.trim();
          if (typeof args.text === "string" && args.text.trim()) target.text = args.text.trim();
          if (typeof args.done === "boolean") target.done = args.done;
          if (args.kind === "note" || args.kind === "reminder") target.kind = args.kind;
          nextKind = target.kind === "note" ? "note" : "reminder";
          nextDate = target.date;
          nextText = target.text;
          nextDone = target.done;
        });
        resultObj = { ok: true, id, date: nextDate, text: nextText, done: nextDone, kind: nextKind };
        toast(`已更新${nextKind === "note" ? "日历备注" : "日历提醒"}：${nextText}`);
      } else if (pending.name === "delete_todo") {
        const id = String(args.id ?? "").trim();
        const existing = db.todos.find((t) => t.id === id);
        if (!existing) {
          await ai.toolConfirm(pending.callId, false, `未找到 ID 为 ${id} 的日历事项`);
          return;
        }
        const kind = existing.kind === "note" ? "note" : "reminder";
        update((d) => {
          d.todos = d.todos.filter((t) => t.id !== id);
        });
        resultObj = { ok: true, id, date: existing.date, text: existing.text, kind };
        toast(`已删除${kind === "note" ? "日历备注" : "日历提醒"}：${existing.text}`);
      } else if (pending.name === "set_item_value") {
        const valueCoins = fromWan(String(args.value_wan ?? ""));
        if (valueCoins === null) {
          await ai.toolConfirm(pending.callId, false, "物品估值格式无效");
          return;
        }
        const reqId = typeof args.item_id === "string" ? args.item_id.trim() : "";
        const reqName = typeof args.item_name === "string" ? args.item_name.trim() : "";
        const note = typeof args.note === "string" ? args.note : undefined;
        const sysMatch = BUILTIN_CATALOG.find((it) => (reqId ? it.id === reqId : it.name === reqName));
        if (sysMatch) {
          update((d) => {
            const prev = d.builtinValues[sysMatch.id] ?? 0;
            d.builtinValues[sysMatch.id] = valueCoins;
            recordItemPriceChange(d, {
              itemId: sysMatch.id,
              itemName: sysMatch.name,
              oldValue: prev,
              newValue: valueCoins,
              note,
            });
          });
          resultObj = { ok: true, itemId: sysMatch.id, itemName: sysMatch.name, valueDisplay: fmtCoin(valueCoins) };
          toast(`已更新「${sysMatch.name}」估值为 ${fmtCoin(valueCoins)}`);
        } else {
          const userMatch = db.items.find((it) => (reqId ? it.id === reqId : it.name === reqName));
          if (!userMatch) {
            await ai.toolConfirm(pending.callId, false, `找不到物品「${reqId || reqName}」`);
            return;
          }
          update((d) => {
            const target = d.items.find((it) => it.id === userMatch.id);
            if (target) applyItemPrice(d, target, valueCoins, note);
          });
          resultObj = { ok: true, itemId: userMatch.id, itemName: userMatch.name, valueDisplay: fmtCoin(valueCoins) };
          toast(`已更新「${userMatch.name}」估值为 ${fmtCoin(valueCoins)}`);
        }
      } else if (pending.name === "record_gold_price") {
        const coins = Math.round(Number(args.coins_per_yuan ?? 0));
        const source = args.source === "cbg" ? "cbg" : "manual";
        update((d) => applyGold(d.settings, coins, source));
        resultObj = { ok: true, goldPrice: coins, display: `1 元 = ${fmtCoin(coins)}` };
        toast(`已更新金价：1 元 = ${fmtCoin(coins)}`);
      } else if (pending.name === "create_note") {
        const created = await notesApi.create({
          title: String(args.title ?? "").trim(),
          content: String(args.content ?? ""),
          category: typeof args.category === "string" ? (args.category as NoteCategory) : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map((t) => String(t)) : undefined,
          pinned: Boolean(args.pinned),
        });
        notesApi.notifyUpdated();
        resultObj = { ok: true, id: created.id, title: created.title, category: created.category };
        toast(`已新建笔记：「${created.title}」`);
      } else if (pending.name === "update_note") {
        const updated = await notesApi.update({
          id: String(args.note_id ?? "").trim(),
          title: typeof args.title === "string" ? args.title : undefined,
          category: typeof args.category === "string" ? (args.category as NoteCategory) : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map((t) => String(t)) : undefined,
          content: typeof args.content === "string" ? args.content : undefined,
          appendContent: typeof args.append_content === "string" ? args.append_content : undefined,
          pinned: typeof args.pinned === "boolean" ? args.pinned : undefined,
        });
        notesApi.notifyUpdated();
        resultObj = { ok: true, id: updated.id, title: updated.title, updatedAt: updated.updatedAt };
        toast(`已更新笔记：「${updated.title}」`);
      } else if (pending.name === "delete_note") {
        const removed = await notesApi.remove(String(args.note_id ?? "").trim());
        notesApi.notifyUpdated();
        resultObj = { ok: true, id: removed.id, title: removed.title };
        toast(`已删除笔记：「${removed.title}」`);
      } else if (pending.name === "update_pet_profile") {
        const petId = typeof args.pet_id === "string" ? args.pet_id.trim() : "";
        const petName = typeof args.pet_name === "string" ? args.pet_name.trim() : "";
        const patch = (args.patch && typeof args.patch === "object" ? args.patch : {}) as Record<string, unknown>;
        const existing = db.pets.find((p) => (petId ? p.id === petId : Boolean(petName) && p.name === petName));
        const now = Date.now();
        const mergeObj = (base: unknown, extra: unknown) =>
          extra && typeof extra === "object" && !Array.isArray(extra)
            ? { ...(base && typeof base === "object" ? (base as Record<string, unknown>) : {}), ...(extra as Record<string, unknown>) }
            : base;
        const baseProf = (existing?.profile ?? {}) as Partial<PetProfile>;
        const mergedRaw = {
          ...baseProf,
          basic: mergeObj(baseProf.basic, patch.basic),
          aptitude: mergeObj(baseProf.aptitude, patch.aptitude),
          skills: mergeObj(baseProf.skills, patch.skills),
          advance: mergeObj(baseProf.advance, patch.advance),
          stats: mergeObj(baseProf.stats, patch.stats),
          equipments: Array.isArray(patch.equipments) ? patch.equipments : baseProf.equipments,
          note: typeof patch.note === "string" ? patch.note : baseProf.note,
          updatedAt: now,
        };
        const nextProfile = normalizePetProfile(mergedRaw);
        nextProfile.updatedAt = now;
        const resolvedId = existing?.id ?? uid();
        const resolvedName =
          petName || existing?.name || nextProfile.basic.species || `召唤兽${db.pets.length + 1}`;
        update((d) => {
          const idx = d.pets.findIndex((p) => p.id === resolvedId);
          if (idx >= 0) {
            d.pets[idx] = {
              ...d.pets[idx],
              name: resolvedName,
              profile: nextProfile,
              updatedAt: now,
            };
          } else {
            d.pets.push({
              id: resolvedId,
              name: resolvedName,
              profile: nextProfile,
              updatedAt: now,
            });
          }
        });
        resultObj = { ok: true, id: resolvedId, name: resolvedName, created: !existing };
        toast(`${existing ? "已更新" : "已新增"}召唤兽「${resolvedName}」`);
      }
      await ai.toolConfirm(pending.callId, true, JSON.stringify(resultObj));
    } catch (e) {
      await ai.toolConfirm(pending.callId, false, `执行失败: ${String(e)}`).catch(() => {});
      toast(String(e), "err");
    }
  };

  const regenerateMessage = async (assistantMsgId: string) => {
    if (!session || live) return;
    lockBottom();
    try {
      await ai.regenerate(session.id, assistantMsgId, builtinNames);
      const updated = await ai.getSession(session.id);
      setSession(updated);
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const commitRename = async (s: AiSessionSummary) => {
    const next = editingTitle.trim();
    setEditingId(null);
    if (!next || next === s.title) return;
    try {
      const updated = await ai.renameSession(s.id, next);
      setSessions((prev) => prev.map((item) => (item.id === s.id ? updated : item)));
      if (session?.id === s.id) {
        setSession((prev) => (prev ? { ...prev, title: updated.title } : prev));
      }
    } catch (e) {
      toast(String(e), "err");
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
                  {editingId === s.id ? (
                    <input
                      className="ai-session-rename"
                      value={editingTitle}
                      autoFocus
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onBlur={() => commitRename(s)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitRename(s);
                        } else if (e.key === "Escape") {
                          setEditingId(null);
                        }
                      }}
                    />
                  ) : (
                    <>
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
                      <div className="ai-session-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title="重命名会话"
                          onClick={() => {
                            setEditingId(s.id);
                            setEditingTitle(s.title);
                          }}
                        >
                          ✎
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
                    </>
                  )}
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

          <div
            ref={messagesRef}
            className="ai-messages"
            data-tauri-drag-region="false"
            onScroll={handleMessagesScroll}
          >
            <div ref={messagesContentRef} className="ai-messages-content">
              {session && session.messages.length === 0 && !live && (
              <div className="ai-empty">
                <p>可以直接询问你的刷本收益、点卡成本、历史场次、物品估值、日历提醒或截图分析：</p>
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
                <MessageBubble
                  msg={m}
                  canRegenerate={!live && m.role === "assistant"}
                  onPreviewImage={setPreviewImg}
                  onCopy={(content) => {
                    navigator.clipboard?.writeText(content).then(() => toast("已复制回复")).catch(() => {});
                  }}
                  onSaveNote={async (content) => {
                    const firstLine = content
                      .split(/\r?\n/)
                      .map((l) => l.replace(/^#+\s*/, "").replace(/[*_`>]/g, "").trim())
                      .find(Boolean);
                    const rawTitle = firstLine || session.title || "AI 回复笔记";
                    const title = rawTitle.length > 28 ? `${rawTitle.slice(0, 28)}…` : rawTitle;
                    try {
                      await notesApi.create({
                        title,
                        category: "memo",
                        tags: ["AI"],
                        content,
                        pinned: false,
                      });
                      notesApi.notifyUpdated();
                      toast(`已存为笔记：「${title}」`);
                    } catch (e) {
                      toast(String(e), "err");
                    }
                  }}
                  onRegenerate={() => regenerateMessage(m.id)}
                />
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
                  id: live.assistantMsgId || "live",
                  role: "assistant",
                  content: live.content,
                  images: [],
                  tool_calls: live.toolCalls,
                  created_at: Date.now(),
                }}
                streaming
                pendingConfirm={live.pendingConfirm}
                accounts={db.accounts}
                onConfirm={(approved) => {
                  if (activeId && live.pendingConfirm) {
                    handleConfirmTool(activeId, live.pendingConfirm, approved);
                  }
                }}
                onConfirmProfileDraft={(items, account) => {
                  if (activeId && live.pendingConfirm) {
                    handleConfirmProfileDraft(activeId, live.pendingConfirm, items, account);
                  }
                }}
                onCancelTool={(reason) => {
                  if (activeId && live.pendingConfirm) {
                    handleCancelTool(activeId, live.pendingConfirm, reason);
                  }
                }}
                onPreviewImage={setPreviewImg}
              />
            )}
              <div ref={chatEndRef} />
            </div>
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
            {showScrollBottom && (
              <button
                type="button"
                className="ai-scroll-bottom-btn"
                onClick={scrollToBottom}
                title="回到底部"
              >
                ↓ 回到底部
              </button>
            )}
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
  canRegenerate,
  pendingConfirm,
  accounts,
  onConfirm,
  onConfirmProfileDraft,
  onCancelTool,
  onCopy,
  onSaveNote,
  onRegenerate,
  onPreviewImage,
}: {
  msg: AiMessage;
  streaming?: boolean;
  canRegenerate?: boolean;
  pendingConfirm?: PendingConfirm;
  accounts?: Account[];
  onConfirm?: (approved: boolean) => void;
  onConfirmProfileDraft?: (items: ProfileDraftItem[], account: Account) => void;
  onCancelTool?: (reason?: string) => void;
  onCopy?: (content: string) => void;
  onSaveNote?: (content: string) => void;
  onRegenerate?: () => void;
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
      {pendingConfirm &&
        pendingConfirm.name === "update_character_profile" &&
        onConfirmProfileDraft &&
        onCancelTool && (
          <ProfileDraftConfirm
            callId={pendingConfirm.callId}
            argsJson={pendingConfirm.argsJson}
            accounts={accounts ?? []}
            onConfirm={onConfirmProfileDraft}
            onCancel={onCancelTool}
          />
        )}
      {pendingConfirm && pendingConfirm.name !== "update_character_profile" && onConfirm && (
        <div className="ai-confirm-card">
          <div className="ai-confirm-title">待确认操作：{TOOL_LABELS[pendingConfirm.name] ?? pendingConfirm.name}</div>
          <div className="ai-confirm-body">{pendingConfirm.summary}</div>
          <div className="row" style={{ gap: 8, marginTop: 6 }}>
            <button type="button" className="btn primary small" onClick={() => onConfirm(true)}>
              确认执行
            </button>
            <button type="button" className="btn small" onClick={() => onConfirm(false)}>
              取消
            </button>
          </div>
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
          <>
            <Markdown text={msg.content} />
            {streaming && <span className="ai-stream-cursor" aria-hidden="true" />}
          </>
        ) : streaming ? (
          <span className="ai-thinking">
            <span className="ai-thinking-dot" />
            {pendingConfirm ? "等待确认…" : "思考中…"}
          </span>
        ) : null}
      </div>
      {!isUser && !streaming && (msg.content || canRegenerate) && (
        <div className="ai-msg-actions">
          {msg.content && onCopy && (
            <button type="button" className="ai-msg-act" onClick={() => onCopy(msg.content)}>
              复制
            </button>
          )}
          {msg.content && onSaveNote && (
            <button type="button" className="ai-msg-act" onClick={() => onSaveNote(msg.content)}>
              存为笔记
            </button>
          )}
          {canRegenerate && onRegenerate && (
            <button type="button" className="ai-msg-act" onClick={onRegenerate}>
              重新生成
            </button>
          )}
        </div>
      )}
    </div>
  );
}
