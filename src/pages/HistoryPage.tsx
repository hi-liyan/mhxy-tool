import { useEffect, useMemo, useState } from "react";
import type { Session } from "../types";
import { resolveRoleAvatar } from "../cbgIcons";
import { accountDisplay } from "../characterData";
import { useStore } from "../store";
import { CoinDropForm, DropList, ItemDropForm } from "../components/drops";
import { ItemIcon } from "../components/items";
import { Stat, profitTone, useUi } from "../components/ui";
import { ReportModal } from "../components/ReportModal";
import { accountEvents } from "../sessionTime";
import {
  autoPoints,
  fmtCoin,
  fmtDate,
  fmtDateTime,
  fmtDuration,
  fmtPoints,
  fmtTime,
  fromLocalInput,
  groupSessionsByDay,
  resolveEnd,
  resolveStart,
  sessionStats,
  startOfDay,
  startOfToday,
  sumStats,
  toLocalInput,
} from "../utils";

const RANGES = [
  { key: "today", label: "今天", report: "今日战报" },
  { key: "7d", label: "近 7 天", report: "近 7 天战报" },
  { key: "30d", label: "近 30 天", report: "近 30 天战报" },
  { key: "all", label: "全部", report: "累计战报" },
] as const;

type RangeKey = (typeof RANGES)[number]["key"];

/** 战报副标题：日期范围与场次数 */
function rangeText(list: Session[]): string {
  const from = Math.min(...list.map((s) => s.startAt));
  const to = Math.max(...list.map((s) => s.endAt!));
  const days = fmtDate(from) === fmtDate(to) ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
  return `${days} · 共 ${list.length} 场`;
}

function sessionRangeText(s: Session): string {
  const sameDay = fmtDate(s.startAt) === fmtDate(s.endAt!);
  return `${fmtDateTime(s.startAt)} – ${sameDay ? fmtTime(s.endAt!) : fmtDateTime(s.endAt!)}`;
}

/** 组内单行时间：同一天只显示 HH:mm–HH:mm，跨天标明次日 */
function rowTimeText(s: Session): string {
  const startDay = startOfDay(s.startAt);
  const endDay = startOfDay(s.endAt!);
  const diffDays = Math.round((endDay - startDay) / 86_400_000);
  if (diffDays <= 0) return `${fmtTime(s.startAt)}–${fmtTime(s.endAt!)}`;
  if (diffDays === 1) return `${fmtTime(s.startAt)}–次日 ${fmtTime(s.endAt!)}`;
  return `${fmtTime(s.startAt)}–${fmtDate(s.endAt!)} ${fmtTime(s.endAt!)}`;
}

function fmtSignedCoin(n: number): string {
  if (n > 0 && Math.round(n) > 0) return `+${fmtCoin(n)}`;
  return fmtCoin(n);
}

function rangeStart(k: RangeKey): number {
  const t0 = startOfToday();
  if (k === "today") return t0;
  if (k === "7d") return t0 - 6 * 86_400_000;
  if (k === "30d") return t0 - 29 * 86_400_000;
  return 0;
}

export default function HistoryPage({ focusSessionId, onFocusHandled }: { focusSessionId?: string | null; onFocusHandled?: () => void } = {}) {
  const { db, items } = useStore();
  const [range, setRange] = useState<RangeKey>("7d");
  const [openId, setOpenId] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  // 切换范围后按默认规则计算折叠状态，用户手动点过则以 userDays 为准
  const [dayToggles, setDayToggles] = useState<{ range: RangeKey; map: Record<number, boolean> }>({ range: "7d", map: {} });

  const ended = useMemo(() => db.sessions.filter((s) => s.endAt !== null), [db.sessions]);

  const list = useMemo(() => {
    const from = rangeStart(range);
    return ended.filter((s) => s.startAt >= from).sort((a, b) => b.startAt - a.startAt);
  }, [ended, range]);

  const groups = useMemo(() => groupSessionsByDay(list), [list]);

  useEffect(() => {
    if (!focusSessionId) return;
    const target = ended.find((s) => s.id === focusSessionId);
    const id = focusSessionId;
    setRange("all");
    setOpenId(id);
    if (target) {
      const targetDay = startOfDay(target.startAt);
      setDayToggles({ range: "all", map: { [targetDay]: true } });
    }
    onFocusHandled?.();
    requestAnimationFrame(() => {
      document.getElementById(`session-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [focusSessionId, ended, onFocusHandled]);

  const isDayOpen = (day: number, index: number): boolean => {
    if (dayToggles.range === range && day in dayToggles.map) return dayToggles.map[day];
    // 近 30 天 / 全部且天数较多时，默认展开最近 3 天
    if ((range === "30d" || range === "all") && groups.length > 3) return index < 3;
    return true;
  };

  const toggleDay = (day: number, index: number) => {
    const currentlyOpen = isDayOpen(day, index);
    setDayToggles((prev) => ({
      range,
      map: { ...(prev.range === range ? prev.map : {}), [day]: !currentlyOpen },
    }));
  };

  const allExpanded = groups.length > 0 && groups.every((g, i) => isDayOpen(g.day, i));
  const toggleAllDays = () => {
    const next: Record<number, boolean> = {};
    for (const g of groups) next[g.day] = !allExpanded;
    setDayToggles({ range, map: next });
  };

  const total = useMemo(() => sumStats(list.map((s) => sessionStats(s))), [list]);

  // 物品掉落汇总
  const itemAgg = useMemo(() => {
    const m = new Map<string, { itemId: string; name: string; qty: number; value: number }>();
    for (const s of list)
      for (const d of s.drops) {
        if (d.kind !== "item") continue;
        const e = m.get(d.itemId) ?? { itemId: d.itemId, name: d.itemName, qty: 0, value: 0 };
        e.qty += d.qty;
        e.value += d.qty * d.unitValue;
        m.set(d.itemId, e);
      }
    return [...m.values()].sort((a, b) => b.value - a.value);
  }, [list]);

  const itemTotalValue = useMemo(() => itemAgg.reduce((sum, a) => sum + a.value, 0), [itemAgg]);
  const hours = total.duration / 3_600_000;

  return (
    <div className="page">
      <div className="page-head">
        <h1>历史记录</h1>
        <div className="actions">
          <div className="seg">
            {RANGES.map((r) => (
              <button key={r.key} className={range === r.key ? "active" : ""} onClick={() => setRange(r.key)}>
                {r.label}
              </button>
            ))}
          </div>
          <button className="btn" onClick={() => setReporting(true)} disabled={list.length === 0}>
            生成战报
          </button>
        </div>
      </div>
      {reporting && (
        <ReportModal
          title={RANGES.find((r) => r.key === range)!.report}
          rangeText={rangeText(list)}
          sessions={list}
          onClose={() => setReporting(false)}
        />
      )}

      <div className="stats" style={{ marginBottom: 12 }}>
        <Stat label="场次" value={list.length} sub={fmtDuration(total.duration)} />
        <Stat label="点卡消耗" value={fmtCoin(total.cost)} sub={`${fmtPoints(total.points)} 点`} tone="loss" />
        <Stat label="梦幻币收入" value={fmtCoin(total.coinIncome)} tone="gold" />
        <Stat label="物品价值" value={fmtCoin(total.itemIncome)} tone="gold" />
        <Stat
          label="净收益"
          value={fmtCoin(total.profit)}
          tone={profitTone(total.profit)}
          sub={hours > 0 ? `平均 ${fmtCoin(total.profit / hours)}/小时` : undefined}
        />
      </div>

      <div className={itemAgg.length > 0 ? "history-layout" : undefined}>
        <section className="card" style={{ marginBottom: 0 }}>
          <div className="card-head">
            <h2>场次明细</h2>
            <div className="actions">
              <span className="muted small">按天汇总 · 点击单行展开编辑</span>
              {groups.length > 1 && (
                <button type="button" className="link small" onClick={toggleAllDays}>
                  {allExpanded ? "全部收起" : "全部展开"}
                </button>
              )}
            </div>
          </div>
          {groups.length === 0 ? (
            <div className="empty">这个时间段没有记录</div>
          ) : (
            <div className="history-days">
              {groups.map((g, index) => {
                const dayOpen = isDayOpen(g.day, index);
                return (
                  <div key={g.day} className="history-day">
                    <button
                      type="button"
                      className={`history-day-head ${dayOpen ? "open" : ""}`}
                      onClick={() => toggleDay(g.day, index)}
                      aria-expanded={dayOpen}
                    >
                      <div className="recent-day-title">
                        <span className={`day-tag ${g.label.title === "今天" ? "today" : ""}`}>{g.label.title}</span>
                        <span className="muted small">{g.label.sub}</span>
                        <span className="muted small">· {g.sessions.length} 场 · {fmtDuration(g.stats.duration)}</span>
                      </div>
                      <div className="history-day-nums">
                        <span className="num small loss history-day-sub">-{fmtCoin(g.stats.cost)}</span>
                        <span className="num small gold history-day-sub">+{fmtCoin(g.stats.income)}</span>
                        <b className={`num ${profitTone(g.stats.profit)}`}>{fmtSignedCoin(g.stats.profit)}</b>
                        <span className="chev">{dayOpen ? "▾" : "▸"}</span>
                      </div>
                    </button>
                    {dayOpen && (
                      <div className="history-day-rows">
                        {g.sessions.map((s) => (
                          <SessionRow key={s.id} session={s} open={openId === s.id} onToggle={() => setOpenId(openId === s.id ? null : s.id)} />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {itemAgg.length > 0 && (
          <section className="card" style={{ marginBottom: 0 }}>
            <div className="card-head">
              <h2>物品汇总</h2>
              <span className="muted small">
                {itemAgg.length} 种 · <b className="gold">{fmtCoin(itemTotalValue)}</b>
              </span>
            </div>
            <div className="history-agg">
              {itemAgg.map((a) => (
                <div key={a.itemId} className="agg-cell">
                  <ItemIcon item={items.find((x) => x.id === a.itemId)} name={a.name} size={28} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {a.name} <b>×{a.qty}</b>
                    </div>
                    <div className="muted small">{fmtCoin(a.value)}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function SessionRow({ session, open, onToggle }: { session: Session; open: boolean; onToggle: () => void }) {
  const st = sessionStats(session);
  const crossDay = startOfDay(session.endAt!) !== startOfDay(session.startAt);
  return (
    <div id={`session-${session.id}`} className={`session history-session ${open ? "open" : ""}`}>
      <button type="button" className="session-row history-session-row" onClick={onToggle}>
        <div className="history-row-top">
          <span className={`when ${crossDay ? "cross-day" : ""}`}>{rowTimeText(session)}</span>
          <span className="muted small">{fmtDuration(st.duration)}</span>
          <span className="note">{session.note}</span>
          <span className="chev">{open ? "▾" : "▸"}</span>
        </div>
        <div className="history-row-metrics">
          <span className="metric-chip">
            <span className="muted">总收益</span>
            <b className="num gold">+{fmtCoin(st.income)}</b>
          </span>
          <span className="metric-chip">
            <span className="muted">梦幻币</span>
            <b className="num gold">+{fmtCoin(st.coinIncome)}</b>
          </span>
          <span className="metric-chip">
            <span className="muted">物品</span>
            <b className="num gold">+{fmtCoin(st.itemIncome)}</b>
          </span>
          <span className="metric-chip">
            <span className="muted">点卡</span>
            <b className="num loss">-{fmtCoin(st.cost)}</b>
          </span>
          <span className="metric-chip metric-net">
            <span className="muted">净收益</span>
            <b className={`num strong ${profitTone(st.profit)}`}>{fmtSignedCoin(st.profit)}</b>
          </span>
        </div>
      </button>
      {open && <SessionDetail session={session} />}
    </div>
  );
}

function SessionDetail({ session }: { session: Session }) {
  const { db, update } = useStore();
  const { confirm, toast } = useUi();
  const [reporting, setReporting] = useState(false);
  const sessions = useMemo(() => [session], [session]);
  const st = sessionStats(session);
  const accountMap = useMemo(() => new Map(db.accounts.map((a) => [a.id, a])), [db.accounts]);
  const timeline = session.accounts
    .map((a) => {
      const { displayName } = accountDisplay(accountMap.get(a.id), a.name);
      return { id: a.id, name: displayName, events: accountEvents(session, a) };
    })
    .filter((t) => t.events.length > 0);

  const patch = (fn: (s: Session) => void) =>
    update((d) => {
      const s = d.sessions.find((x) => x.id === session.id);
      if (s) fn(s);
    });

  const setTime = (field: "startAt" | "endAt", v: string) => {
    const t = fromLocalInput(v);
    if (t === null) return;
    const resolved = field === "startAt" ? resolveStart(t, session.endAt!) : resolveEnd(session.startAt, t);
    if (resolved === null) return toast("下线时间不能早于上线时间", "err");
    patch((s) => {
      s[field] = resolved;
    });
  };

  const remove = async () => {
    const ok = await confirm({ title: "删除记录", message: "确定删除这一场记录？", okText: "删除", danger: true });
    if (ok) {
      update((d) => {
        d.sessions = d.sessions.filter((x) => x.id !== session.id);
      });
      toast("已删除");
    }
  };

  return (
    <div className="session-detail">
      <div className="session-meta-bar">
        <div className="session-meta-item">
          <span className="muted small">角色</span>
          <span className="session-meta-accounts">
            {session.accounts.map((a) => {
              const acc = accountMap.get(a.id);
              const { displayName, sect, sectShort, level } = accountDisplay(acc, a.name);
              const avatar = resolveRoleAvatar(acc?.profile, "small");
              const tip = [a.name, displayName !== a.name ? displayName : "", sect, level ? `${level}级` : ""].filter(Boolean).join(" · ");
              return (
                <span key={a.id} className="recent-acc session-acc-chip" title={tip}>
                  {avatar && <img className="char-avatar-xs" src={avatar} alt="" />}
                  <span>{displayName}</span>
                  {sectShort && <span className="account-sect">{sectShort}</span>}
                </span>
              );
            })}
          </span>
        </div>
        <span className="muted small">
          计费 {fmtPoints(session.pointsPerHour)} 点/号/小时 · 1 点 = {fmtCoin(session.coinPerPoint)}
        </span>
      </div>
      {timeline.length > 0 && (
        <div className="muted small account-timeline">
          中途上下线：
          {timeline.map((t) => (
            <span key={t.id}>
              {t.name} {t.events.map((e) => `${fmtTime(e.at)} ${e.online ? "上线" : "下线"}`).join(" · ")}
            </span>
          ))}
        </div>
      )}

      <div className="stats session-detail-stats">
        <Stat label="总收益" value={fmtCoin(st.income)} tone="gold" />
        <Stat label="梦幻币收益" value={fmtCoin(st.coinIncome)} tone="gold" />
        <Stat label="物品收益" value={fmtCoin(st.itemIncome)} tone="gold" />
        <Stat label="点卡消耗" value={fmtCoin(st.cost)} sub={`${fmtPoints(st.points)} 点`} tone="loss" />
        <Stat label="净收益" value={fmtSignedCoin(st.profit)} tone={profitTone(st.profit)} />
      </div>

      <div className="session-edit-fields">
        <div className="field field-time">
          <label>上线</label>
          <input type="datetime-local" value={toLocalInput(session.startAt)} onChange={(e) => setTime("startAt", e.target.value)} />
        </div>
        <div className="field field-time">
          <label>下线</label>
          <input type="datetime-local" value={toLocalInput(session.endAt!)} onChange={(e) => setTime("endAt", e.target.value)} />
        </div>
        <div className="field field-points">
          <label>点卡（点，留空自动）</label>
          <input
            type="number"
            min={0}
            step="any"
            placeholder={fmtPoints(autoPoints(session))}
            value={session.pointsOverride ?? ""}
            onChange={(e) => {
              const v = e.target.value.trim();
              const n = parseFloat(v);
              patch((s) => {
                s.pointsOverride = v === "" || !Number.isFinite(n) || n < 0 ? null : n;
              });
            }}
          />
        </div>
        <div className="field field-note">
          <label>备注</label>
          <input value={session.note} onChange={(e) => patch((s) => void (s.note = e.target.value))} />
        </div>
      </div>

      <div className="history-detail-ledger">
        <div className="detail-panel ledger-coin">
          <h3>补录梦幻币</h3>
          <CoinDropForm defaultTime={() => session.endAt!} onAdd={(drop) => patch((s) => void s.drops.push(drop))} />
        </div>
        <div className="detail-panel ledger-item">
          <div className="card-head">
            <h3>补录物品</h3>
            <span className="muted small nowrap">双击直接记录 ×1</span>
          </div>
          <ItemDropForm defaultTime={() => session.endAt!} onAdd={(drop) => patch((s) => void s.drops.push(drop))} />
        </div>
        <div className="detail-panel ledger-list">
          <h3>明细（{session.drops.length}）</h3>
          <DropList drops={session.drops} onRemove={(id) => patch((s) => void (s.drops = s.drops.filter((x) => x.id !== id)))} />
        </div>
      </div>

      <div className="session-detail-foot">
        <div className="muted small session-detail-summary">
          <span>总收益 <b className="gold">+{fmtCoin(st.income)}</b></span>
          <span>梦幻币 <b className="gold">+{fmtCoin(st.coinIncome)}</b></span>
          <span>物品 <b className="gold">+{fmtCoin(st.itemIncome)}</b></span>
          <span>点卡 <b className="loss">-{fmtCoin(st.cost)}</b></span>
          <span>净收益 <b className={profitTone(st.profit)}>{fmtSignedCoin(st.profit)}</b></span>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setReporting(true)}>
            生成这一场战报
          </button>
          <button className="btn danger ghost" onClick={remove}>
            删除这一场
          </button>
        </div>
      </div>
      {reporting && (
        <ReportModal title="本场战报" rangeText={sessionRangeText(session)} sessions={sessions} single onClose={() => setReporting(false)} />
      )}
    </div>
  );
}
