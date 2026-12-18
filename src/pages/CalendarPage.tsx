import { useEffect, useMemo, useState } from "react";
import type { Session, TodoItem, TodoKind } from "../types";
import { useStore } from "../store";
import { profitTone, useUi } from "../components/ui";
import { fmtCoin, fmtDayLabel, fmtDuration, fmtTime, parseDateKey, sessionStats, sumStats, toDateKey, uid } from "../utils";

const WEEK_HEADERS = ["一", "二", "三", "四", "五", "六", "日"];

/** 日历格子专用紧凑金额：万元以上取整，避免小数导致截断 */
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

export default function CalendarPage({ onOpenSession }: { onOpenSession: (sessionId: string) => void }) {
  const { db, update } = useStore();
  const { toast } = useUi();
  const todayKey = toDateKey(Date.now());
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draftKind, setDraftKind] = useState<TodoKind>("reminder");
  const [todoText, setTodoText] = useState("");
  const [focusTodoId, setFocusTodoId] = useState<string | null>(null);

  useEffect(() => {
    if (!focusTodoId) return;
    const id = focusTodoId;
    const raf = requestAnimationFrame(() => {
      document.getElementById(`todo-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const timer = setTimeout(() => setFocusTodoId(null), 1400);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [focusTodoId, selectedKey]);

  useEffect(() => {
    if (!selectedKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedKey]);

  const ended = useMemo(() => db.sessions.filter((s) => s.endAt !== null), [db.sessions]);

  // 按日聚合刷本数据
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

  // 按日索引提醒事项与备注项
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

  const shiftMonth = (delta: number) =>
    setMonth((cur) => {
      const d = new Date(cur.y, cur.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const goToday = () => {
    const d = new Date();
    setMonth({ y: d.getFullYear(), m: d.getMonth() });
    if (selectedKey !== null) setSelectedKey(toDateKey(d.getTime()));
  };

  const addEntry = () => {
    if (!selectedKey) return;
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

  const selectedDay = selectedKey ? dayData.get(selectedKey) : undefined;
  const selectedBucket = selectedKey ? todoMap.get(selectedKey) : undefined;
  const selectedReminders = selectedBucket?.reminders ?? [];
  const selectedNotes = selectedBucket?.notes ?? [];
  const selectedLabel = selectedKey ? fmtDayLabel(parseDateKey(selectedKey).getTime()) : null;
  const pendingTotal = db.todos.filter((t) => todoKindOf(t) === "reminder" && !t.done).length;
  const maxVisiblePerCell = selectedKey ? 3 : 4;

  return (
    <div className="page">
      <div className="page-head">
        <h1>日历</h1>
        <div className="actions">
          <div className="cal-legend">
            <span className="cal-leg-item">
              <i className="cal-leg-dot remind" /> 提醒事项
            </span>
            <span className="cal-leg-item">
              <i className="cal-leg-dot note" /> 备注项
            </span>
            <span className="cal-leg-item">
              <i className="cal-leg-dot sess" /> 盈利场次
            </span>
            <span className="cal-leg-item">
              <i className="cal-leg-dot loss" /> 亏损场次
            </span>
          </div>
          {pendingTotal > 0 && <span className="chip static">未完成提醒 {pendingTotal}</span>}
        </div>
      </div>

      <div className={`cal-page-layout ${selectedKey ? "has-detail" : ""}`}>
        <section className="card cal-board" style={{ marginBottom: 0 }}>
          <div className="cal-head">
            <div className="cal-nav">
              <button className="icon-btn" onClick={() => shiftMonth(-1)} title="上个月" aria-label="上个月">
                ‹
              </button>
              <b>
                {month.y}年{month.m + 1}月
              </b>
              <button className="icon-btn" onClick={() => shiftMonth(1)} title="下个月" aria-label="下个月">
                ›
              </button>
            </div>
            <button className="link small" onClick={goToday}>
              回到今天
            </button>
          </div>

          <div className="cal-grid cal-weekdays">
            {WEEK_HEADERS.map((w) => (
              <div key={w} className="cal-wd">
                {w}
              </div>
            ))}
          </div>

          <div className="cal-grid">
            {cells.map((c) => {
              const info = dayData.get(c.key);
              const bucket = todoMap.get(c.key);
              const reminders = bucket?.reminders ?? [];
              const notes = bucket?.notes ?? [];
              const profit = info?.stats.profit ?? 0;
              // 格子内依次展示：提醒事项（蓝）、备注项（浅紫）、游玩场次（绿盈/红亏）
              const items: (
                | { kind: "reminder"; id: string; text: string; done: boolean }
                | { kind: "note"; id: string; text: string }
                | { kind: "sess"; id: string; text: string; profit: number }
              )[] = [
                ...reminders.map((t) => ({ kind: "reminder" as const, id: t.id, text: t.text, done: t.done })),
                ...notes.map((t) => ({ kind: "note" as const, id: t.id, text: t.text })),
                ...(info?.sessions.map((s) => {
                  const st = sessionStats(s);
                  const title = s.note.trim() || fmtTime(s.startAt);
                  return { kind: "sess" as const, id: s.id, text: `${title} ${fmtCalCoin(st.profit)}`, profit: st.profit };
                }) ?? []),
              ];
              const visible = items.slice(0, maxVisiblePerCell);
              const more = items.length - visible.length;

              return (
                <div
                  key={c.key}
                  role="button"
                  tabIndex={0}
                  className={`cal-cell ${c.inMonth ? "" : "out"} ${c.key === todayKey ? "today" : ""} ${c.key === selectedKey ? "selected" : ""}`}
                  onClick={() => setSelectedKey((cur) => (cur === c.key ? null : c.key))}
                  onKeyDown={(e) =>
                    (e.key === "Enter" || e.key === " ") && setSelectedKey((cur) => (cur === c.key ? null : c.key))
                  }
                >
                  <div className="cal-cell-top">
                    <span className="cal-num">{c.day}</span>
                    {info && <span className={`cal-day-sum ${profitTone(profit)}`}>{fmtCalCoin(profit)}</span>}
                  </div>
                  <div className="cal-events">
                    {visible.map((it) =>
                      it.kind === "reminder" ? (
                        <button
                          key={it.id}
                          className={`cal-pill remind ${it.done ? "done" : ""}`}
                          title={`点击定位提醒：${it.text}`}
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
                          className="cal-pill note"
                          title={`点击定位备注：${it.text}`}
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
                          className={`cal-pill sess ${it.profit < 0 ? "loss" : ""}`}
                          title="点击查看该场次明细"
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

        {selectedKey && selectedLabel && (
          <aside className="card cal-detail" style={{ marginBottom: 0 }}>
            <div className="cal-day-head">
              <div className="cal-day-head-info">
                <div>
                  <b>{selectedLabel.title}</b> <span className="muted small">{selectedLabel.sub}</span>
                </div>
                {selectedDay ? (
                  <span className="small">
                    {selectedDay.sessions.length} 场 ·{" "}
                    <b className={profitTone(selectedDay.stats.profit)}>
                      {selectedDay.stats.profit > 0 ? "+" : ""}
                      {fmtCoin(selectedDay.stats.profit)}
                    </b>
                  </span>
                ) : (
                  <span className="muted small">无刷本记录</span>
                )}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSelectedKey(null)}
                title="关闭面板 (Esc)"
                aria-label="关闭当日详情"
              >
                ✕
              </button>
            </div>

            <div className="cal-kind-tabs">
              <button
                type="button"
                className={`cal-kind-btn remind ${draftKind === "reminder" ? "active" : ""}`}
                onClick={() => setDraftKind("reminder")}
              >
                提醒事项
              </button>
              <button
                type="button"
                className={`cal-kind-btn note ${draftKind === "note" ? "active" : ""}`}
                onClick={() => setDraftKind("note")}
              >
                备注项
              </button>
            </div>

            <div className="cal-todo-add">
              <input
                placeholder={draftKind === "note" ? "添加该日备注（回车保存）…" : "添加该日提醒（回车保存）…"}
                value={todoText}
                onChange={(e) => setTodoText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addEntry()}
              />
              <button className="btn primary" onClick={addEntry} disabled={!todoText.trim()}>
                添加
              </button>
            </div>

            <div className="cal-sec-title remind">提醒事项（{selectedReminders.length}）</div>
            <div className="cal-todos">
              {selectedReminders.length === 0 ? (
                <div className="muted small cal-empty">这一天还没有提醒事项</div>
              ) : (
                selectedReminders.map((t) => (
                  <div
                    key={t.id}
                    id={`todo-${t.id}`}
                    className={`cal-todo remind ${t.done ? "done" : ""} ${focusTodoId === t.id ? "highlight" : ""}`}
                  >
                    <label>
                      <input type="checkbox" checked={t.done} onChange={() => toggleTodo(t.id)} />
                      <span>{t.text}</span>
                    </label>
                    <button className="icon-btn del" onClick={() => removeTodo(t.id)} title="删除提醒" aria-label="删除提醒">
                      ✕
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="cal-sec-title note">备注项（{selectedNotes.length}）</div>
            <div className="cal-todos">
              {selectedNotes.length === 0 ? (
                <div className="muted small cal-empty">这一天还没有备注项</div>
              ) : (
                selectedNotes.map((t) => (
                  <div
                    key={t.id}
                    id={`todo-${t.id}`}
                    className={`cal-todo note ${focusTodoId === t.id ? "highlight" : ""}`}
                  >
                    <span className="cal-todo-note-text">{t.text}</span>
                    <button className="icon-btn del" onClick={() => removeTodo(t.id)} title="删除备注" aria-label="删除备注">
                      ✕
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="cal-sec-title sess">当日场次（{selectedDay?.sessions.length ?? 0}）</div>
            {!selectedDay ? (
              <div className="muted small cal-empty">当日没有刷本记录</div>
            ) : (
              <div className="cal-sessions">
                {selectedDay.sessions.map((s) => {
                  const st = sessionStats(s);
                  return (
                    <button
                      key={s.id}
                      className={`cal-sess-card ${st.profit < 0 ? "loss" : ""}`}
                      onClick={() => onOpenSession(s.id)}
                      title="点击跳转到历史记录查看并编辑明细"
                    >
                      <div className="cal-sess-top">
                        <span className="cal-sess-time">
                          {fmtTime(s.startAt)}–{fmtTime(s.endAt!)}
                        </span>
                        <span className="muted small">
                          {fmtDuration(st.duration)} · {s.accounts.length}号
                        </span>
                        <b className={`num ${profitTone(st.profit)}`}>
                          {st.profit > 0 ? "+" : ""}
                          {fmtCoin(st.profit)}
                        </b>
                      </div>
                      {s.note.trim() && <div className="cal-sess-note">{s.note}</div>}
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
