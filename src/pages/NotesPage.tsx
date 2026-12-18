import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { NoteEditor } from "../components/NoteEditor";
import { Modal, useUi } from "../components/ui";
import { notes as notesApi } from "../storage";
import type { Note, NoteCategory } from "../types";
import { fmtDateTime } from "../utils";

interface NoteTemplate {
  key: string;
  label: string;
  desc: string;
  category: NoteCategory;
  tags: string[];
  title: string;
  content: string;
}

const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    key: "character-upgrade",
    label: "角色提升清单",
    desc: "门派面板、修炼进度与下一步配装待办",
    category: "character",
    tags: ["提升"],
    title: "角色提升清单",
    content: [
      "# 角色提升清单",
      "",
      "## 基本信息",
      "",
      "- **角色 / 门派**：",
      "- **等级**：",
      "- **当前面板**：气血 / 防御 / 速度 / 固伤或法伤",
      "",
      "## 修炼与辅助",
      "",
      "| 项目 | 当前 | 目标 | 备注 |",
      "| :--- | :--- | :--- | :--- |",
      "| 攻修 / 法修 | | | |",
      "| 防修 / 抗法 | | | |",
      "| 强身 / 神速 | | | |",
      "",
      "## 提升待办",
      "",
      "- [ ] 更换关键装备",
      "- [ ] 补齐灵饰 / 星辉石",
      "- [ ] 更新召唤兽配置",
    ].join("\n"),
  },
  {
    key: "dungeon-guide",
    label: "副本速刷攻略",
    desc: "阵容配置、点卡消耗、关键节点与收益记录",
    category: "guide",
    tags: ["攻略"],
    title: "副本速刷攻略",
    content: [
      "# 副本速刷攻略",
      "",
      "## 副本概览",
      "",
      "- **推荐阵容**：",
      "- **预计耗时**：",
      "- **点卡成本**：",
      "",
      "## 流程要点",
      "",
      "1. 开场准备：",
      "2. 关键战斗 / 分支：",
      "3. 提速技巧：",
      "",
      "## 收益备注",
      "",
      "- 常规掉落：",
      "- 高价值出货：",
    ].join("\n"),
  },
  {
    key: "gear-compare",
    label: "配装 / 召唤兽对比",
    desc: "横向对比候选方案、价格与最终结论",
    category: "economy",
    tags: ["配装", "对比"],
    title: "配装对比表",
    content: [
      "# 配装对比表",
      "",
      "## 候选对比",
      "",
      "| 方案 | 核心属性 | 价格 | 优缺点 |",
      "| :--- | :--- | :--- | :--- |",
      "| 方案 A | | | |",
      "| 方案 B | | | |",
      "| 方案 C | | | |",
      "",
      "## 结论",
      "",
      "> 综合性价比推荐：",
    ].join("\n"),
  },
];

function stripMdLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s*/, "")
    .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+\.\s+/, "")
    .replace(/[*_`~]/g, "")
    .trim();
}

function deriveNoteTitle(content: string): { title: string; hasH1: boolean } {
  const lines = content.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    const h1 = trimmed.match(/^#\s+(.+)$/);
    if (h1) {
      const text = stripMdLine(h1[1]);
      if (text) {
        return { title: text.length > 48 ? `${text.slice(0, 48)}…` : text, hasH1: true };
      }
    }
  }
  for (const raw of lines) {
    const text = stripMdLine(raw.trim());
    if (text && !/^[-|:\s]+$/.test(text)) {
      return { title: text.length > 28 ? `${text.slice(0, 28)}…` : text, hasH1: false };
    }
  }
  return { title: "未命名笔记", hasH1: false };
}

const CATEGORIES: { key: "all" | NoteCategory; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "memo", label: "备忘录" },
  { key: "character", label: "角色提升" },
  { key: "guide", label: "游戏攻略" },
  { key: "economy", label: "经商物价" },
  { key: "other", label: "其他" },
];

const CATEGORY_LABEL: Record<NoteCategory, string> = {
  memo: "备忘录",
  character: "角色提升",
  guide: "游戏攻略",
  economy: "经商物价",
  other: "其他",
};

type ViewMode = "wysiwyg" | "source";

export default function NotesPage({ active }: { active: boolean }) {
  const { confirm, toast } = useUi();
  const [list, setList] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"all" | NoteCategory>("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("wysiwyg");
  const [tagDraft, setTagDraft] = useState("");
  const [showTemplates, setShowTemplates] = useState(false);
  const [tagScrolling, setTagScrolling] = useState(false);
  const [tagEdge, setTagEdge] = useState<{ up: boolean; down: boolean }>({ up: false, down: false });

  // 当前编辑区草稿
  const [category, setCategory] = useState<NoteCategory>("memo");
  const [tags, setTags] = useState<string[]>([]);
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");

  const saveTimerRef = useRef<number | null>(null);
  const tagBarRef = useRef<HTMLDivElement | null>(null);
  const tagScrollTimerRef = useRef<number | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const dirtyRef = useRef(false);

  const hydrateDraft = useCallback((note: Note | null) => {
    dirtyRef.current = false;
    setSaveState("saved");
    setTagDraft("");
    if (!note) {
      setCategory("memo");
      setTags([]);
      setContent("");
      setPinned(false);
      return;
    }
    setCategory(note.category);
    setTags(note.tags);
    setContent(note.content);
    setPinned(note.pinned);
  }, []);

  const refreshList = useCallback(async (preferredId?: string | null) => {
    try {
      setLoadError(null);
      const data = await notesApi.list();
      setList(data);
      const targetId =
        (preferredId && data.some((n) => n.id === preferredId) && preferredId) ||
        (selectedIdRef.current && data.some((n) => n.id === selectedIdRef.current) && selectedIdRef.current) ||
        data[0]?.id ||
        null;
      if (targetId !== selectedIdRef.current) {
        setSelectedId(targetId);
        hydrateDraft(data.find((n) => n.id === targetId) ?? null);
      } else if (targetId && !dirtyRef.current) {
        hydrateDraft(data.find((n) => n.id === targetId) ?? null);
      } else if (!targetId) {
        setSelectedId(null);
        hydrateDraft(null);
      }
    } catch (e) {
      setLoadError(String(e));
    } finally {
      setLoading(false);
    }
  }, [hydrateDraft]);

  useEffect(() => {
    refreshList();
    const onExternalUpdate = () => {
      refreshList();
    };
    window.addEventListener(notesApi.EVENT, onExternalUpdate);
    return () => window.removeEventListener(notesApi.EVENT, onExternalUpdate);
  }, [refreshList]);

  useEffect(() => {
    if (active && !dirtyRef.current) {
      refreshList();
    }
  }, [active, refreshList]);

  const flushSave = useCallback(
    async (
      id: string,
      draft: { category: NoteCategory; tags: string[]; content: string; pinned: boolean },
    ) => {
      const { title: derivedTitle } = deriveNoteTitle(draft.content);
      setSaveState("saving");
      try {
        const updated = await notesApi.update({
          id,
          title: derivedTitle,
          category: draft.category,
          tags: draft.tags,
          content: draft.content,
          pinned: draft.pinned,
        });
        setList((prev) =>
          [...prev.map((n) => (n.id === updated.id ? updated : n))].sort(
            (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
          ),
        );
        if (selectedIdRef.current === id) {
          dirtyRef.current = false;
          setSaveState("saved");
        }
      } catch (e) {
        if (selectedIdRef.current === id) {
          setSaveState("error");
        }
        toast(String(e), "err");
      }
    },
    [toast],
  );

  const scheduleSave = useCallback(
    (next: { category: NoteCategory; tags: string[]; content: string; pinned: boolean }) => {
      const id = selectedIdRef.current;
      if (!id) return;
      dirtyRef.current = true;
      setSaveState("dirty");
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        flushSave(id, next);
      }, 450);
    },
    [flushSave],
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const currentDraft = (overrides?: Partial<{ category: NoteCategory; tags: string[]; content: string; pinned: boolean }>) => ({
    category: overrides?.category ?? category,
    tags: overrides?.tags ?? tags,
    content: overrides?.content ?? content,
    pinned: overrides?.pinned ?? pinned,
  });

  const handleSelectNote = (note: Note) => {
    if (saveTimerRef.current !== null && selectedIdRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      flushSave(selectedIdRef.current, currentDraft());
    }
    setSelectedId(note.id);
    hydrateDraft(note);
  };

  const handleCreateNote = async (tpl?: NoteTemplate) => {
    const defaultCat: NoteCategory = tpl ? tpl.category : categoryFilter === "all" ? "memo" : categoryFilter;
    const baseTags = tpl ? tpl.tags : tagFilter ? [tagFilter] : [];
    try {
      const created = await notesApi.create({
        title: tpl ? tpl.title : "未命名笔记",
        category: defaultCat,
        tags: baseTags,
        content: tpl ? tpl.content : "",
        pinned: false,
      });
      setList((prev) =>
        [created, ...prev].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
      );
      setSelectedId(created.id);
      hydrateDraft(created);
      setShowTemplates(false);
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const handleDeleteNote = async () => {
    const target = list.find((n) => n.id === selectedId);
    if (!target) return;
    const ok = await confirm({
      title: "删除笔记",
      message: `确定删除「${target.title}」吗？删除后无法恢复。`,
      okText: "删除",
      danger: true,
    });
    if (!ok) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      await notesApi.remove(target.id);
      const nextList = list.filter((n) => n.id !== target.id);
      setList(nextList);
      const nextNote = nextList[0] ?? null;
      setSelectedId(nextNote?.id ?? null);
      hydrateDraft(nextNote);
      toast(`已删除「${target.title}」`);
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const addTag = () => {
    const t = tagDraft.trim();
    if (!t) return;
    if (tags.includes(t)) {
      setTagDraft("");
      return;
    }
    const nextTags = [...tags, t].slice(0, 20);
    setTags(nextTags);
    setTagDraft("");
    scheduleSave(currentDraft({ tags: nextTags }));
  };

  const removeTag = (target: string) => {
    const nextTags = tags.filter((t) => t !== target);
    setTags(nextTags);
    scheduleSave(currentDraft({ tags: nextTags }));
  };

  const onTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addTag();
    }
  };

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of list) {
      for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t);
  }, [list]);

  const syncTagEdges = useCallback(() => {
    const el = tagBarRef.current;
    if (!el) return;
    setTagEdge({
      up: el.scrollTop > 2,
      down: el.scrollTop + el.clientHeight < el.scrollHeight - 2,
    });
  }, []);

  useEffect(() => {
    syncTagEdges();
  }, [allTags, tagFilter, syncTagEdges]);

  const triggerTagScrollAnim = useCallback(() => {
    setTagScrolling(true);
    if (tagScrollTimerRef.current !== null) window.clearTimeout(tagScrollTimerRef.current);
    tagScrollTimerRef.current = window.setTimeout(() => setTagScrolling(false), 480);
  }, []);

  const filtered = useMemo(() => {
    const tokens = search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    return list.filter((n) => {
      if (categoryFilter !== "all" && n.category !== categoryFilter) return false;
      if (tagFilter && !n.tags.includes(tagFilter)) return false;
      if (tokens.length === 0) return true;
      const hay = `${n.title}\n${CATEGORY_LABEL[n.category]}\n${n.tags.join(" ")}\n${n.content}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [list, categoryFilter, tagFilter, search]);

  const selectedNote = list.find((n) => n.id === selectedId) ?? null;
  const titleInfo = useMemo(() => deriveNoteTitle(content), [content]);

  return (
    <div className="page notes-page">
      {loadError && (
        <div className="card notes-error">
          读取笔记失败：{loadError}（为避免覆盖已有数据，未自动清空）
        </div>
      )}

      <div className="notes-shell" data-tauri-drag-region="false">
        <aside className="card notes-sidebar">
          <div className="notes-sidebar-head">
            <span className="ai-sidebar-title">笔记列表</span>
            <div className="notes-sidebar-actions">
              <button type="button" className="btn small" onClick={() => setShowTemplates(true)}>
                模板
              </button>
              <button type="button" className="btn primary small" onClick={() => handleCreateNote()}>
                ＋ 新建
              </button>
            </div>
          </div>

          <input
            type="search"
            className="notes-search"
            placeholder="搜索标题、标签或正文…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="notes-cats">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`notes-cat-pill${categoryFilter === c.key ? " active" : ""}`}
                onClick={() => setCategoryFilter(c.key)}
              >
                {c.label}
              </button>
            ))}
          </div>

          {allTags.length > 0 && (
            <div
              className={`notes-tag-wrap${tagScrolling ? " is-scrolling" : ""}${tagEdge.up ? " can-up" : ""}${tagEdge.down ? " can-down" : ""}`}
            >
              <div
                ref={tagBarRef}
                className="notes-tag-bar"
                onScroll={() => {
                  syncTagEdges();
                  triggerTagScrollAnim();
                }}
                onWheel={(e) => {
                  const el = tagBarRef.current;
                  if (!el || el.scrollHeight <= el.clientHeight) return;
                  e.preventDefault();
                  el.scrollBy({ top: e.deltaY * 0.85, behavior: "smooth" });
                  triggerTagScrollAnim();
                }}
              >
                {tagFilter && (
                  <button type="button" className="notes-tag-chip active" onClick={() => setTagFilter(null)}>
                    #{tagFilter} ×
                  </button>
                )}
                {allTags
                  .filter((t) => t !== tagFilter)
                  .map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="notes-tag-chip"
                      onClick={() => setTagFilter(t)}
                    >
                      #{t}
                    </button>
                  ))}
              </div>
            </div>
          )}

          <div className="notes-list">
            {loading ? (
              <div className="muted small notes-empty">加载中…</div>
            ) : filtered.length === 0 ? (
              <div className="muted small notes-empty">
                {list.length === 0 ? "还没有笔记，点击右上角新建一条。" : "没有匹配的笔记。"}
              </div>
            ) : (
              filtered.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`notes-item${n.id === selectedId ? " active" : ""}`}
                  onClick={() => handleSelectNote(n)}
                >
                  <div className="notes-item-top">
                    <span className="notes-item-title">
                      {n.pinned && <span className="notes-pin-mark" title="已置顶">置顶</span>}
                      {n.title}
                    </span>
                    <span className="notes-item-cat">{CATEGORY_LABEL[n.category]}</span>
                  </div>
                  <div className="notes-item-meta">
                    <span>{fmtDateTime(n.updatedAt)}</span>
                    {n.tags.length > 0 && (
                      <span className="notes-item-tags">
                        {n.tags.slice(0, 2).map((t) => `#${t}`).join(" ")}
                      </span>
                    )}
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className="card notes-editor">
          {!selectedNote ? (
            <div className="notes-editor-empty">
              <div className="muted">选择左侧笔记开始编辑，或新建一条笔记。</div>
              <button type="button" className="btn primary" onClick={() => handleCreateNote()}>
                新建第一条笔记
              </button>
            </div>
          ) : (
            <>
              <div className="notes-meta-row notes-topbar">
                <select
                  className="notes-cat-select"
                  value={category}
                  onChange={(e) => {
                    const v = e.target.value as NoteCategory;
                    setCategory(v);
                    scheduleSave(currentDraft({ category: v }));
                  }}
                >
                  {CATEGORIES.filter((c) => c.key !== "all").map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>

                <div
                  className="notes-tags-editor"
                  onWheel={(e) => {
                    const el = e.currentTarget;
                    if (el.scrollWidth <= el.clientWidth) return;
                    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                      e.preventDefault();
                      el.scrollLeft += e.deltaY;
                    }
                  }}
                >
                  {tags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="notes-tag-chip active"
                      onClick={() => removeTag(t)}
                      title="点击移除标签"
                    >
                      #{t} ×
                    </button>
                  ))}
                  <input
                    type="text"
                    className="notes-tag-input"
                    placeholder="添加标签，回车确认"
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={onTagKeyDown}
                    onBlur={addTag}
                  />
                </div>

                <div className="notes-editor-actions">
                  {content.trim() && !titleInfo.hasH1 && (
                    <span
                      className="notes-title-hint"
                      title="正文中未检测到 # 一级标题，已自动使用内容摘要作为标题"
                    >
                      未设 # 标题，已用摘要
                    </span>
                  )}
                  <span className={`notes-save-state ${saveState}`}>
                    {saveState === "saving"
                      ? "保存中…"
                      : saveState === "dirty"
                        ? "待保存"
                        : saveState === "error"
                          ? "保存失败"
                          : "已保存"}
                  </span>
                  <div className="notes-view-switch">
                    {(["wysiwyg", "source"] as ViewMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={viewMode === m ? "active" : ""}
                        onClick={() => setViewMode(m)}
                      >
                        {m === "wysiwyg" ? "所见即所得" : "源码"}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={`btn small${pinned ? " primary" : ""}`}
                    onClick={() => {
                      const nextPinned = !pinned;
                      setPinned(nextPinned);
                      scheduleSave(currentDraft({ pinned: nextPinned }));
                    }}
                  >
                    {pinned ? "已置顶" : "置顶"}
                  </button>
                  <button type="button" className="btn small danger ghost" onClick={handleDeleteNote}>
                    删除
                  </button>
                </div>
              </div>

              <div className={`notes-body mode-${viewMode}`}>
                {viewMode === "wysiwyg" ? (
                  <NoteEditor
                    noteKey={selectedNote.id}
                    value={content}
                    onChange={(md) => {
                      setContent(md);
                      scheduleSave(currentDraft({ content: md }));
                    }}
                  />
                ) : (
                  <textarea
                    className="notes-textarea"
                    placeholder="直接编辑 Markdown 源码…"
                    value={content}
                    onChange={(e) => {
                      const v = e.target.value;
                      setContent(v);
                      scheduleSave(currentDraft({ content: v }));
                    }}
                  />
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {showTemplates && (
        <Modal title="从模板新建笔记" onClose={() => setShowTemplates(false)} width={520}>
          <div className="notes-tpl-grid">
            {NOTE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.key}
                type="button"
                className="notes-tpl-card"
                onClick={() => handleCreateNote(tpl)}
              >
                <div className="notes-tpl-top">
                  <strong>{tpl.label}</strong>
                  <span className="notes-item-cat">{CATEGORY_LABEL[tpl.category]}</span>
                </div>
                <div className="muted small">{tpl.desc}</div>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
