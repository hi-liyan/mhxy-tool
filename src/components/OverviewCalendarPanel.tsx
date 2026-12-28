import { useEffect, useMemo, useState } from "react";
import type { Session, TodoItem, TodoKind } from "../types";
import { useStore } from "../store";
import { Modal, SegmentedControl, profitTone, useUi, type SegOption } from "./ui";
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
        勾选的工具会固定在「总览」右侧及「正在刷」快捷条中，点击即可直达。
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
  onOpenTool,
  onOpenSession,
}: {
  onOpenTool: (tool: ToolKey) => void;
  onOpenSession: (sessionId: string) => void;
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

  const ended = useMemo(() => db.sessions.filter((s) => s.endAt !== null), [db.sessions]);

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
    <div className="home-workspace">
      <section className="card home-cal-card">
        <div className="home-cal-head">
          <div className="cal-nav">
            <button type="button" className="icon-btn" onClick={() => shiftMonth(-1)} title="上个月" aria-label="上个月">
              ‹
            </button>
            <b>
              {month.y}年{month.m + 1}月
            </b>
            <button type="button" className="icon-btn" onClick={() => shiftMonth(1)} title="下个月" aria-label="下个月">
              ›
            </button>
          </div>
          <div className="home-cal-meta">
            <span className="muted small">
              本月净收益{" "}
              <b className={`num ${profitTone(monthProfit)}`}>
                {monthProfit > 0 ? "+" : ""}
                {fmtCoin(monthProfit)}
              </b>
            </span>
            <button type="button" className="link small" onClick={goToday}>
              回到今天
            </button>
          </div>
        </div>

        <div className="home-cal-grid home-cal-weekdays">
          {WEEK_HEADERS.map((w) => (
            <div key={w} className="home-cal-wd">
              {w}
            </div>
          ))}
        </div>

        <div className="home-cal-grid">
          {cells.map((c) => {
            const info = dayData.get(c.key);
            const bucket = todoMap.get(c.key);
            const hasRemind = (bucket?.reminders.some((r) => !r.done) ?? false);
            const hasNote = (bucket?.notes.length ?? 0) > 0;
            const profit = info?.stats.profit ?? 0;
            const isToday = c.key === todayKey;
            const isSel = c.key === selectedKey;
            return (
              <button
                key={c.key}
                type="button"
                className={`home-cal-cell ${c.inMonth ? "" : "out"} ${isToday ? "today" : ""} ${isSel ? "selected" : ""}`}
                onClick={() => setSelectedKey(c.key)}
              >
                <div className="home-cal-cell-top">
                  <span className="home-cal-day">{c.day}</span>
                  {(hasRemind || hasNote) && (
                    <span className="home-cal-dots">
                      {hasRemind && <i className="cal-leg-dot remind" title="有未完成提醒" />}
                      {hasNote && <i className="cal-leg-dot note" title="有备注" />}
                    </span>
                  )}
                </div>
                {info ? (
                  <span className={`home-cal-amt num ${profitTone(profit)}`}>
                    {fmtCalCoin(profit)}
                  </span>
                ) : (
                  <span className="home-cal-amt empty" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="home-side-col">
        <section className="card home-tools-card">
          <div className="card-head">
            <h2>快捷工具</h2>
            <button type="button" className="link small" onClick={() => setPinModalOpen(true)}>
              管理
            </button>
          </div>
          {pinnedMetas.length === 0 ? (
            <div className="muted small home-tools-empty">
              还未固定工具，点击右上角「管理」添加常用入口。
            </div>
          ) : (
            <div className="home-tools-grid">
              {pinnedMetas.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className="home-tool-btn"
                  onClick={() => onOpenTool(t.key)}
                  title={t.desc}
                >
                  <span className="home-tool-title">{t.shortTitle}</span>
                  <span className="home-tool-tag">{t.tag}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="card home-day-card">
          <div className="card-head">
            <h2>
              {selectedLabel.title} <span className="muted small home-day-sub">{selectedLabel.sub}</span>
            </h2>
            {selectedDay && (
              <b className={`num small ${profitTone(selectedDay.stats.profit)}`}>
                {selectedDay.stats.profit > 0 ? "+" : ""}
                {fmtCoin(selectedDay.stats.profit)}
              </b>
            )}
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
                placeholder={draftKind === "note" ? "记一条备注..." : "加一条提醒..."}
              />
              <button type="button" className="btn small primary" onClick={addEntry}>
                添加
              </button>
            </div>
          </div>

          <div className="home-day-list">
            {selectedReminders.map((t) => (
              <div key={t.id} className={`home-todo-item ${t.done ? "done" : ""}`}>
                <button
                  type="button"
                  className="home-todo-check"
                  onClick={() => toggleTodo(t.id)}
                  title={t.done ? "标记未完成" : "标记已完成"}
                >
                  {t.done ? "✓" : ""}
                </button>
                <span className="home-todo-text">{t.text}</span>
                <button type="button" className="home-todo-del" onClick={() => removeTodo(t.id)} title="删除">
                  ×
                </button>
              </div>
            ))}
            {selectedNotes.map((t) => (
              <div key={t.id} className="home-todo-item note">
                <i className="cal-leg-dot note" />
                <span className="home-todo-text">{t.text}</span>
                <button type="button" className="home-todo-del" onClick={() => removeTodo(t.id)} title="删除">
                  ×
                </button>
              </div>
            ))}
            {selectedReminders.length === 0 && selectedNotes.length === 0 && (
              <div className="muted small home-day-empty">当日暂无提醒或备注</div>
            )}
          </div>

          {selectedDay && selectedDay.sessions.length > 0 && (
            <div className="home-day-sessions">
              <div className="home-day-sec-title">当日场次（{selectedDay.sessions.length}）</div>
              {selectedDay.sessions.map((s) => {
                const st = sessionStats(s);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="home-sess-row"
                    onClick={() => onOpenSession(s.id)}
                  >
                    <span className="num">
                      {fmtTime(s.startAt)} · {fmtDuration(st.duration)}
                    </span>
                    <b className={`num ${profitTone(st.profit)}`}>
                      {st.profit > 0 ? "+" : ""}
                      {fmtCoin(st.profit)}
                    </b>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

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
