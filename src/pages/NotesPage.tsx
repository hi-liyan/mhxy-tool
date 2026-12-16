import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { NoteEditor } from "../components/NoteEditor";
import { useUi } from "../components/ui";
import { notes as notesApi } from "../storage";
import type { Note, NoteCategory } from "../types";
import { fmtDateTime } from "../utils";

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

function makeSnippet(content: string): string {
  const compact = content.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  if (!compact) return "暂无正文";
  return compact.length > 52 ? `${compact.slice(0, 52)}…` : compact;
}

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

  // 当前编辑区草稿
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<NoteCategory>("memo");
  const [tags, setTags] = useState<string[]>([]);
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");

  const saveTimerRef = useRef<number | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const dirtyRef = useRef(false);

  const hydrateDraft = useCallback((note: Note | null) => {
    dirtyRef.current = false;
    setSaveState("saved");
    setTagDraft("");
    if (!note) {
      setTitle("");
      setCategory("memo");
      setTags([]);
      setContent("");
      setPinned(false);
      return;
    }
    setTitle(note.title);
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
      draft: { title: string; category: NoteCategory; tags: string[]; content: string; pinned: boolean },
    ) => {
      const cleanTitle = draft.title.trim();
      if (!cleanTitle) {
        setSaveState("error");
        return;
      }
      setSaveState("saving");
      try {
        const updated = await notesApi.update({
          id,
          title: cleanTitle,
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
    (next: { title: string; category: NoteCategory; tags: string[]; content: string; pinned: boolean }) => {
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

  const currentDraft = (overrides?: Partial<{ title: string; category: NoteCategory; tags: string[]; content: string; pinned: boolean }>) => ({
    title: overrides?.title ?? title,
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

  const handleCreateNote = async () => {
    const defaultCat: NoteCategory = categoryFilter === "all" ? "memo" : categoryFilter;
    try {
      const created = await notesApi.create({
        title: "新笔记",
        category: defaultCat,
        tags: tagFilter ? [tagFilter] : [],
        content: "",
        pinned: false,
      });
      setList((prev) =>
        [created, ...prev].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
      );
      setSelectedId(created.id);
      hydrateDraft(created);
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

  return (
    <div className="page notes-page">
      <div className="notes-header">
        <div>
          <h1>笔记</h1>
          <div className="muted small">记录备忘录、角色提升与游戏攻略；AI 助手可直接检索，修改/删除前会弹卡片确认。</div>
        </div>
        <button type="button" className="btn primary" onClick={handleCreateNote}>
          + 新建笔记
        </button>
      </div>

      {loadError && (
        <div className="card notes-error">
          读取笔记失败：{loadError}（为避免覆盖已有数据，未自动清空）
        </div>
      )}

      <div className="notes-shell" data-tauri-drag-region="false">
        <aside className="card notes-sidebar">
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
            <div className="notes-tag-bar">
              {tagFilter && (
                <button type="button" className="notes-tag-chip active" onClick={() => setTagFilter(null)}>
                  #{tagFilter} ×
                </button>
              )}
              {allTags
                .filter((t) => t !== tagFilter)
                .slice(0, 10)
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
                  <div className="notes-item-snippet">{makeSnippet(n.content)}</div>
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
              <button type="button" className="btn primary" onClick={handleCreateNote}>
                新建第一条笔记
              </button>
            </div>
          ) : (
            <>
              <div className="notes-editor-head">
                <input
                  type="text"
                  className="notes-title-input"
                  placeholder="笔记标题"
                  value={title}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTitle(v);
                    scheduleSave(currentDraft({ title: v }));
                  }}
                />
                <div className="notes-editor-actions">
                  <span className={`notes-save-state ${saveState}`}>
                    {saveState === "saving"
                      ? "保存中…"
                      : saveState === "dirty"
                        ? "待保存"
                        : saveState === "error"
                          ? "标题不能为空"
                          : "已保存"}
                  </span>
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
                  <button type="button" className="btn small danger" onClick={handleDeleteNote}>
                    删除
                  </button>
                </div>
              </div>

              <div className="notes-meta-row">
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

                <div className="notes-tags-editor">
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
    </div>
  );
}
