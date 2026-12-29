import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, TodoItem, TodoKind } from "../types";
import { useStore } from "../store";
import { Modal, SegmentedControl, profitTone, useUi, type SegOption } from "./ui";
import { ToolGlyph } from "./NavIcons";
import {
  PINNED_CHANGED_EV,
  TOOLS,
  loadPinnedTools,
  savePinnedTools,
  type ToolKey,
} from "../toolsRegistry";
import {
  fmtCoin,
  fmtDayLabel,
  fmtDuration,
  fmtTime,
  parseDateKey,
  sessionStats,
  sumStats,
  toDateKey,
  uid,
} from "../utils";

const WEEK_HEADERS = ["一", "二", "三", "四", "五", "六", "日"];

const TODO_KIND_OPTIONS: SegOption<TodoKind>[] = [
  { key: "reminder", label: "提醒" },
  { key: "note", label: "备注" },
];

const MAX_PILLS_PER_CELL = 3;

function fmtCalCoin(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 && Math.round(a) > 0 ? "-" : n > 0 ? "+" : "";
  if (a >= 100_000_000) return `${sign}${(a / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
  if (a >= 10_000) return `${sign}${Math.round(a / 10_000)}万`;
  return `${sign}${Math.round(a)}`;
}

function todoKindOf(t: TodoItem): TodoKind {
  return t.kind === "note" ? "note" : "reminder";
}

export function PinnedToolsModal({
  pinned,
  onChange,
  onClose,
}: {
  pinned: ToolKey[];
  onChange: (next: ToolKey[]) => void;
  onClose: () => void;
}) {
  const readyTools = TOOLS.filter((t) => t.ready);
  const toggle = (key: ToolKey) => {
    const next = pinned.includes(key) ? pinned.filter((k) => k !== key) : [...pinned, key];
    savePinnedTools(next);
    onChange(next);
  };
  return (
    <Modal
      title="管理首页快捷工具"
      width={460}
      onClose={onClose}
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          完成
        </button>
      }
    >
      <div className="muted small" style={{ marginBottom: 10 }}>
        勾选的工具会固定在「总览」右侧检查器及「正在刷」快捷条中，点击即可直达。
      </div>
      <div className="home-pin-list">
        {readyTools.map((t) => {
          const checked = pinned.includes(t.key);
          return (
            <label key={t.key} className={`home-pin-item ${checked ? "on" : ""}`}>
              <input type="checkbox" checked={checked} onChange={() => toggle(t.key)} />
              <div className="home-pin-info">
                <b>{t.title}</b>
                <span className="muted small">{t.desc}</span>
              </div>
              <span className="tool-tag">{t.tag}</span>
            </label>
          );
        })}
      </div>
    </Modal>
  );
}

export function usePinnedTools() {
  const [pinned, setPinned] = useState<ToolKey[]>(() => loadPinnedTools());
  useEffect(() => {
    const sync = () => setPinned(loadPinnedTools());
    window.addEventListener(PINNED_CHANGED_EV, sync);
    return () => window.removeEventListener(PINNED_CHANGED_EV, sync);
  }, []);
  return { pinned, setPinned };
}

export function OverviewCalendarPanel({
  centerTop,
  onOpenTool,
  onOpenSession,
  onGoHistory,
}: {
  centerTop?: ReactNode;
  onOpenTool: (tool: ToolKey) => void;
  onOpenSession: (sessionId: string) => void;
  onGoHistory: () => void;
}) {
  const { db, update } = useStore();
  const { toast } = useUi();
  const { pinned, setPinned } = usePinnedTools();
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const todayKey = toDateKey(Date.now());
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [selectedKey, setSelectedKey] = useState<string>(todayKey);
  const [draftKind, setDraftKind] = useState<TodoKind>("reminder");
  const [todoText, setTodoText] = useState("");
  const [focusTodoId, setFocusTodoId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusTodoId) return;
    const id = focusTodoId;
    const raf = requestAnimationFrame(() => {
      document.getElementById(`home-todo-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const timer = setTimeout(() => setFocusTodoId(null), 1500);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [focusTodoId, selectedKey]);

  const ended = useMemo(() => db.sessions.filter((s) => s.endAt !== null), [db.sessions]);

  const recentSessions = useMemo(
    () => [...ended].sort((a, b) => b.startAt - a.startAt).slice(0, 4),
    [ended],
  );

  const dayData = useMemo(() => {
    const map = new Map<string, { sessions: Session[]; stats: ReturnType<typeof sumStats> }>();
    for (const s of ended) {
      const k = toDateKey(s.startAt);
      let entry = map.get(k);
      if (!entry) {
        entry = { sessions: [], stats: sumStats([]) };
        map.set(k, entry);
      }
      entry.sessions.push(s);
    }
    for (const entry of map.values()) {
      entry.sessions.sort((a, b) => a.startAt - b.startAt);
      entry.stats = sumStats(entry.sessions.map((s) => sessionStats(s)));
    }
    return map;
  }, [ended]);

  const todoMap = useMemo(() => {
    const map = new Map<string, { reminders: TodoItem[]; notes: TodoItem[] }>();
    for (const t of db.todos) {
      let bucket = map.get(t.date);
      if (!bucket) {
        bucket = { reminders: [], notes: [] };
        map.set(t.date, bucket);
      }
      if (todoKindOf(t) === "note") bucket.notes.push(t);
      else bucket.reminders.push(t);
    }
    for (const bucket of map.values()) {
      bucket.reminders.sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt);
      bucket.notes.sort((a, b) => b.createdAt - a.createdAt);
    }
    return map;
  }, [db.todos]);

  const cells = useMemo(() => {
    const first = new Date(month.y, month.m, 1);
    const offset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(month.y, month.m + 1, 0).getDate();
    const total = Math.ceil((offset + daysInMonth) / 7) * 7;
    const list: { key: string; day: number; inMonth: boolean }[] = [];
    for (let i = 0; i < total; i++) {
      const d = new Date(month.y, month.m, 1 - offset + i);
      list.push({
        key: toDateKey(d.getTime()),
        day: d.getDate(),
        inMonth: d.getMonth() === month.m,
      });
    }
    return list;
  }, [month]);

  const monthProfit = useMemo(() => {
    let sum = 0;
    for (const c of cells) {
      if (!c.inMonth) continue;
      sum += dayData.get(c.key)?.stats.profit ?? 0;
    }
    return sum;
  }, [cells, dayData]);

  const shiftMonth = (delta: number) =>
    setMonth((cur) => {
      const d = new Date(cur.y, cur.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const goToday = () => {
    const d = new Date();
    setMonth({ y: d.getFullYear(), m: d.getMonth() });
    setSelectedKey(toDateKey(d.getTime()));
  };

  const addEntry = () => {
    const text = todoText.trim();
    if (!text) return;
    update((d) => {
      d.todos.push({
        id: uid(),
        date: selectedKey,
        text,
        done: false,
        createdAt: Date.now(),
        kind: draftKind,
      });
    });
    setTodoText("");
    toast(draftKind === "note" ? "已添加备注" : "已添加提醒");
  };

  const toggleTodo = (id: string) =>
    update((d) => {
      const t = d.todos.find((x) => x.id === id);
      if (t) t.done = !t.done;
    });

  const removeTodo = (id: string) =>
    update((d) => {
      d.todos = d.todos.filter((x) => x.id !== id);
    });

  const selectedDay = dayData.get(selectedKey);
  const selectedBucket = todoMap.get(selectedKey);
  const selectedReminders = selectedBucket?.reminders ?? [];
  const selectedNotes = selectedBucket?.notes ?? [];
  const selectedLabel = fmtDayLabel(parseDateKey(selectedKey).getTime());
  const pinnedMetas = pinned
    .map((k) => TOOLS.find((t) => t.key === k && t.ready))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  return (
    <div className="yj-overview-shell" data-tauri-drag-region="false">
      <div className="yj-center-pane">
        {centerTop}

        <section className="card yj-cal-card">
          <div className="yj-cal-head">
            <div className="cal-nav">
              <button
                type="button"
                className="icon-btn"
                onClick={() => shiftMonth(-1)}
                title="上个月"
                aria-label="上个月"
              >
                ‹
              </button>
              <b>
                {month.y}年{month.m + 1}月
              </b>
              <button
                type="button"
                className="icon-btn"
                onClick={() => shiftMonth(1)}
                title="下个月"
                aria-label="下个月"
              >
                ›
              </button>
              <span className="yj-cal-month-sum muted small">
                本月净收益{" "}
                <b className={`num ${profitTone(monthProfit)}`}>
                  {monthProfit > 0 ? "+" : ""}
                  {fmtCoin(monthProfit)}
                </b>
              </span>
            </div>

            <div className="yj-cal-head-right">
              <div className="cal-legend">
                <span className="cal-leg-item">
                  <i className="cal-leg-dot remind" /> 提醒
                </span>
                <span className="cal-leg-item">
                  <i className="cal-leg-dot note" /> 备注
                </span>
                <span className="cal-leg-item">
                  <i className="cal-leg-dot sess" /> 盈利
                </span>
                <span className="cal-leg-item">
                  <i className="cal-leg-dot loss" /> 亏损
                </span>
              </div>
              <button type="button" className="btn yj-today-btn" onClick={goToday}>
                今天
              </button>
            </div>
          </div>

          <div className="yj-cal-grid yj-cal-weekdays">
            {WEEK_HEADERS.map((w) => (
              <div key={w} className="yj-cal-wd">
                {w}
              </div>
            ))}
          </div>

          <div className="yj-cal-grid yj-cal-body">
            {cells.map((c) => {
              const info = dayData.get(c.key);
              const bucket = todoMap.get(c.key);
              const reminders = bucket?.reminders ?? [];
              const notes = bucket?.notes ?? [];
              const profit = info?.stats.profit ?? 0;
              const isToday = c.key === todayKey;
              const isSel = c.key === selectedKey;

              // 格子内依次展示：提醒（蓝）、备注（浅紫）、具体每场明细（绿盈/红亏）
              const entries: (
                | { kind: "reminder"; id: string; text: string; done: boolean }
                | { kind: "note"; id: string; text: string }
                | { kind: "sess"; id: string; text: string; profit: number; title: string }
              )[] = [
                ...reminders.map((t) => ({ kind: "reminder" as const, id: t.id, text: t.text, done: t.done })),
                ...notes.map((t) => ({ kind: "note" as const, id: t.id, text: t.text })),
                ...(info?.sessions.map((s) => {
                  const st = sessionStats(s);
                  const title = s.note.trim() || fmtTime(s.startAt);
                  return {
                    kind: "sess" as const,
                    id: s.id,
                    title,
                    text: `${title} ${fmtCalCoin(st.profit)}`,
                    profit: st.profit,
                  };
                }) ?? []),
              ];
              const visible = entries.slice(0, MAX_PILLS_PER_CELL);
              const more = entries.length - visible.length;

              return (
                <div
                  key={c.key}
                  role="button"
                  tabIndex={0}
                  className={`yj-cal-cell ${c.inMonth ? "" : "out"} ${isToday ? "today" : ""} ${isSel ? "selected" : ""}`}
                  onClick={() => setSelectedKey(c.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedKey(c.key);
                    }
                  }}
                >
                  <div className="yj-cal-cell-top">
                    <span className="yj-cal-day">{c.day}</span>
                    {info && (
                      <span className={`yj-cal-day-sum num ${profitTone(profit)}`}>
                        {fmtCalCoin(profit)}
                      </span>
                    )}
                  </div>
                  <div className="cal-events">
                    {visible.map((it) =>
                      it.kind === "reminder" ? (
                        <button
                          key={it.id}
                          type="button"
                          className={`cal-pill remind ${it.done ? "done" : ""}`}
                          title={`定位提醒：${it.text}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedKey(c.key);
                            setFocusTodoId(it.id);
                          }}
                        >
                          {it.text}
                        </button>
                      ) : it.kind === "note" ? (
                        <button
                          key={it.id}
                          type="button"
                          className="cal-pill note"
                          title={`定位备注：${it.text}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedKey(c.key);
                            setFocusTodoId(it.id);
                          }}
                        >
                          {it.text}
                        </button>
                      ) : (
                        <button
                          key={it.id}
                          type="button"
                          className={`cal-pill sess ${it.profit < 0 ? "loss" : ""}`}
                          title={`查看场次明细：${it.title}（${fmtCoin(it.profit)}）`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSession(it.id);
                          }}
                        >
                          {it.text}
                        </button>
                      ),
                    )}
                    {more > 0 && <div className="cal-more">+{more} 项</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <aside className="yj-inspector" aria-label="当日详情与快捷工具">
        <div className="yj-ins-head">
          <div className="yj-ins-date">
            <b>{selectedLabel.title}</b>
            <span className="muted small">{selectedLabel.sub}</span>
          </div>
          {selectedDay ? (
            <div className={`yj-ins-profit num ${profitTone(selectedDay.stats.profit)}`}>
              {selectedDay.stats.profit > 0 ? "+" : ""}
              {fmtCoin(selectedDay.stats.profit)}
            </div>
          ) : (
            <div className="muted small">当日无刷本记录</div>
          )}
        </div>

        <div className="yj-ins-section">
          <div className="yj-ins-sec-head">
            <h3>快捷工具</h3>
            <button type="button" className="link small" onClick={() => setPinModalOpen(true)}>
              管理
            </button>
          </div>
          {pinnedMetas.length === 0 ? (
            <div className="muted small home-tools-empty">点击「管理」固定常用工具入口。</div>
          ) : (
            <div className="yj-tools-grid">
              {pinnedMetas.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className="yj-tool-chip"
                  onClick={() => onOpenTool(t.key)}
                  title={t.desc}
                >
                  <ToolGlyph toolKey={t.key} className="yj-tool-icon" />
                  <span className="yj-tool-title">{t.shortTitle}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="yj-ins-section">
          <div className="yj-ins-sec-head">
            <h3>
              {selectedDay && selectedDay.sessions.length > 0
                ? `当日场次（${selectedDay.sessions.length}）`
                : "最近场次"}
            </h3>
            {selectedDay && selectedDay.sessions.length > 0 && (
              <span className="muted small num">{fmtDuration(selectedDay.stats.duration)}</span>
            )}
          </div>
          {selectedDay && selectedDay.sessions.length > 0 ? (
            <div className="yj-sess-list">
              {selectedDay.sessions.map((s) => {
                const st = sessionStats(s);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`yj-sess-card ${st.profit < 0 ? "loss" : ""}`}
                    onClick={() => onOpenSession(s.id)}
                    title="点击跳转到历史记录查看并编辑明细"
                  >
                    <div className="yj-sess-card-top">
                      <span className="num yj-sess-meta">
                        {fmtTime(s.startAt)}–{fmtTime(s.endAt!)} · {s.accounts.length}号 · {fmtDuration(st.duration)}
                      </span>
                      <b className={`yj-sess-badge num ${profitTone(st.profit)}`}>
                        {st.profit > 0 ? "+" : ""}
                        {fmtCoin(st.profit)}
                      </b>
                    </div>
                    {s.note.trim() && <div className="yj-sess-note">{s.note}</div>}
                  </button>
                );
              })}
            </div>
          ) : recentSessions.length > 0 ? (
            <div className="yj-sess-list">
              {recentSessions.map((s) => {
                const st = sessionStats(s);
                const lbl = fmtDayLabel(s.startAt);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`yj-sess-card ${st.profit < 0 ? "loss" : ""}`}
                    onClick={() => onOpenSession(s.id)}
                    title="点击跳转到历史记录查看并编辑明细"
                  >
                    <div className="yj-sess-card-top">
                      <span className="num yj-sess-meta">
                        {lbl.title} {fmtTime(s.startAt)} · {fmtDuration(st.duration)}
                      </span>
                      <b className={`yj-sess-badge num ${profitTone(st.profit)}`}>
                        {st.profit > 0 ? "+" : ""}
                        {fmtCoin(st.profit)}
                      </b>
                    </div>
                    {s.note.trim() && <div className="yj-sess-note">{s.note}</div>}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="muted small home-day-empty">暂无已结算场次</div>
          )}
        </div>

        <div className="yj-ins-section yj-ins-todos">
          <div className="yj-ins-sec-head">
            <h3>提醒与备注</h3>
            <span className="muted small">
              {selectedReminders.filter((r) => !r.done).length + selectedNotes.length} 项
            </span>
          </div>
          <div className="home-todo-form">
            <SegmentedControl
              layoutId="home-todo-kind"
              options={TODO_KIND_OPTIONS}
              value={draftKind}
              onChange={setDraftKind}
            />
            <div className="home-todo-input-row">
              <input
                type="text"
                className="input"
                value={todoText}
                onChange={(e) => setTodoText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addEntry()}
                placeholder={draftKind === "note" ? "回车记一条备注..." : "回车添加提醒..."}
              />
              <button
                type="button"
                className="btn small primary"
                onClick={addEntry}
                disabled={!todoText.trim()}
              >
                添加
              </button>
            </div>
          </div>

          <div className="home-day-list">
            {selectedReminders.map((t) => (
              <div
                key={t.id}
                id={`home-todo-${t.id}`}
                className={`home-todo-item remind ${t.done ? "done" : ""} ${focusTodoId === t.id ? "highlight" : ""}`}
              >
                <button
                  type="button"
                  className="home-todo-check"
                  onClick={() => toggleTodo(t.id)}
                  title={t.done ? "标记未完成" : "标记已完成"}
                >
                  {t.done ? "✓" : ""}
                </button>
                <span className="home-todo-text">{t.text}</span>
                <button
                  type="button"
                  className="home-todo-del"
                  onClick={() => removeTodo(t.id)}
                  title="删除"
                >
                  ×
                </button>
              </div>
            ))}
            {selectedNotes.map((t) => (
              <div
                key={t.id}
                id={`home-todo-${t.id}`}
                className={`home-todo-item note ${focusTodoId === t.id ? "highlight" : ""}`}
              >
                <i className="cal-leg-dot note" />
                <span className="home-todo-text">{t.text}</span>
                <button
                  type="button"
                  className="home-todo-del"
                  onClick={() => removeTodo(t.id)}
                  title="删除"
                >
                  ×
                </button>
              </div>
            ))}
            {selectedReminders.length === 0 && selectedNotes.length === 0 && (
              <div className="muted small home-day-empty">当日暂无提醒或备注</div>
            )}
          </div>
        </div>

        <div className="yj-ins-foot">
          <button type="button" className="yj-history-link" onClick={onGoHistory}>
            查看历史记录 ›
          </button>
        </div>
      </aside>

      {pinModalOpen && (
        <PinnedToolsModal
          pinned={pinned}
          onChange={setPinned}
          onClose={() => setPinModalOpen(false)}
        />
      )}
    </div>
  );
}
