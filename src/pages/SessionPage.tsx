import { useEffect, useMemo, useState } from "react";
import type { Session, SessionAccount } from "../types";
import { resolveRoleAvatar } from "../cbgIcons";
import { accountDisplay } from "../characterData";
import { useNow, useStore } from "../store";
import { CoinDropForm, DropList, ItemDropForm } from "../components/drops";
import { Modal, Stat, profitTone, useUi } from "../components/ui";
import { SessionSummaryRow } from "../components/SessionSummaryRow";
import { OverviewCalendarPanel, PinnedToolsModal, usePinnedTools } from "../components/OverviewCalendarPanel";
import { TOOLS, type ToolKey } from "../toolsRegistry";
import { useGoldRefresh } from "../components/gold";
import { setAccountOnline, startSession } from "../sessionActions";
import { accountHours, isAccountOnline, lastLeaveAt, onlineAccounts } from "../sessionTime";
import {
  autoPoints,
  fmtClock,
  fmtCoin,
  fmtDateTime,
  fmtDuration,
  fmtPoints,
  fmtTime,
  fromLocalInput,
  groupSessionsByDay,
  resolveEnd,
  sessionStats,
  startOfDay,
  startOfToday,
  sumStats,
  toLocalInput,
} from "../utils";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function SessionPage({
  offlineRequested,
  onOfflineHandled,
  onOpenTool,
  onOpenSession,
}: {
  offlineRequested: boolean;
  onOfflineHandled: () => void;
  onOpenTool: (tool: ToolKey) => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const { db } = useStore();
  const active = db.sessions.find((s) => s.endAt === null);
  // 没有进行中的场次时无需结算
  useEffect(() => {
    if (offlineRequested && !active) onOfflineHandled();
  }, [offlineRequested, active, onOfflineHandled]);
  return active ? (
    <ActiveSession
      session={active}
      offlineRequested={offlineRequested}
      onOfflineHandled={onOfflineHandled}
      onOpenTool={onOpenTool}
    />
  ) : (
    <StartPanel onOpenTool={onOpenTool} onOpenSession={onOpenSession} />
  );
}

function StartPanel({
  onOpenTool,
  onOpenSession,
}: {
  onOpenTool: (tool: ToolKey) => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const { db, update } = useStore();
  const { toast } = useUi();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(db.accounts.filter((a) => a.defaultSelected).map((a) => a.id)));
  const [customStartAt, setCustomStartAt] = useState<number | null>(null);
  const [timeModalOpen, setTimeModalOpen] = useState(false);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const start = () => {
    try {
      const at = customStartAt === null ? Date.now() : Math.min(customStartAt, Date.now());
      update((d) => void startSession(d, [...selected], at));
      toast("开刷！祝你出神兜");
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const gold$ = useGoldRefresh();
  const n = selected.size;
  const hourPoints = n * db.settings.pointsPerHour;

  const today = useMemo(() => {
    const t0 = startOfToday();
    const list = db.sessions.filter((s) => s.endAt !== null && s.startAt >= t0);
    return { count: list.length, stats: sumStats(list.map((s) => sessionStats(s))) };
  }, [db.sessions]);

  const recentGroups = useMemo(() => {
    const list = db.sessions
      .filter((s) => s.endAt !== null)
      .sort((a, b) => b.startAt - a.startAt)
      .slice(0, 8);
    return groupSessionsByDay(list);
  }, [db.sessions]);

  return (
    <div className="page home-page">
      <div className="page-head home-page-head">
        <h1>总览</h1>
        <div className="muted small num">
          今日 {today.count} 场 · {fmtDuration(today.stats.duration)} · 净收益{" "}
          <b className={profitTone(today.stats.profit)}>{fmtCoin(today.stats.profit)}</b>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>选择本次上线的号</h2>
          <div className="actions">
            <button className="link" onClick={() => setSelected(new Set(db.accounts.map((a) => a.id)))}>
              全选
            </button>
            <button className="link" onClick={() => setSelected(new Set())}>
              清空
            </button>
          </div>
        </div>
        {db.accounts.length === 0 ? (
          <div className="empty">还没有账号，请到「设置」中添加</div>
        ) : (
          <div className="accounts">
            {db.accounts.map((a) => {
              const { displayName, sect, sectShort } = accountDisplay(a, a.name);
              const avatar = resolveRoleAvatar(a.profile, "small");
              const isOn = selected.has(a.id);
              const tip = [a.name, displayName !== a.name ? displayName : "", sect].filter(Boolean).join(" · ");
              return (
                <button key={a.id} className={`account ${isOn ? "on" : ""}`} onClick={() => toggle(a.id)} title={tip}>
                  <span className="check">{isOn ? "✓" : ""}</span>
                  {avatar && (
                    <img className={`account-avatar ${isOn ? "online" : "offline"}`} src={avatar} alt="" />
                  )}
                  <span>{displayName}</span>
                  {sectShort && <span className="account-sect">{sectShort}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div className="start-row">
          <div className="muted small">
            {n} 个号 · 每小时约 {fmtPoints(hourPoints)} 点 ≈ {fmtCoin(hourPoints * db.settings.coinPerPoint)} 梦幻币 · 金价 1 元 = {fmtCoin(db.settings.goldPrice)}
            {db.settings.goldHistory[0] && `（${fmtDateTime(db.settings.goldHistory[0].time)} ${db.settings.goldHistory[0].source === "cbg" ? "藏宝阁" : "手动"}）`}
            {gold$.available && (
              <button className="link" style={{ marginLeft: 8 }} onClick={gold$.refresh} disabled={gold$.loading}>
                {gold$.loading ? "获取中…" : "刷新金价"}
              </button>
            )}
          </div>
          <div className="start-actions">
            <button
              className={`btn ghost start-time-btn ${customStartAt !== null ? "edited" : ""}`}
              onClick={() => setTimeModalOpen(true)}
              title="已经登录游戏一段时间时，可提前设置开刷时间"
            >
              {customStartAt !== null ? `上线 ${fmtTime(customStartAt)}` : "上线时间：现在"}
            </button>
            <button className="btn primary big" onClick={start} disabled={n === 0}>
              开刷
            </button>
          </div>
        </div>
      </section>

      {timeModalOpen && (
        <StartTimeModal
          initialAt={customStartAt}
          accountCount={n}
          pointsPerHour={db.settings.pointsPerHour}
          coinPerPoint={db.settings.coinPerPoint}
          allowNowReset
          onConfirm={(at) => {
            setCustomStartAt(at);
            setTimeModalOpen(false);
          }}
          onClose={() => setTimeModalOpen(false)}
        />
      )}

      <div className="stats home-kpi-grid">
        <Stat label="今日场次" value={today.count} />
        <Stat label="今日在线" value={fmtDuration(today.stats.duration)} />
        <Stat label="点卡消耗" value={fmtCoin(today.stats.cost)} sub={`${fmtPoints(today.stats.points)} 点`} />
        <Stat label="总收入" value={fmtCoin(today.stats.income)} tone="gold" />
        <Stat label="净收益" value={fmtCoin(today.stats.profit)} tone={profitTone(today.stats.profit)} />
      </div>

      <OverviewCalendarPanel onOpenTool={onOpenTool} onOpenSession={onOpenSession} />

      {recentGroups.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>最近记录</h2>
            <span className="muted small">按天汇总</span>
          </div>
          <div className="recent-days">
            {recentGroups.map((g) => (
              <div key={g.day} className="recent-day">
                <div className="recent-day-head">
                  <div className="recent-day-title">
                    <span className={`day-tag ${g.label.title === "今天" ? "today" : ""}`}>{g.label.title}</span>
                    <span className="muted small">{g.label.sub}</span>
                    <span className="muted small">· {g.sessions.length} 场 · {fmtDuration(g.stats.duration)}</span>
                  </div>
                  <b className={`num ${profitTone(g.stats.profit)}`}>
                    {g.stats.profit > 0 ? "+" : ""}
                    {fmtCoin(g.stats.profit)}
                  </b>
                </div>
                <div className="recent-rows">
                  {g.sessions.map((s) => (
                    <div key={s.id} className="recent-row">
                      <SessionSummaryRow session={s} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ActiveSession({
  session,
  offlineRequested,
  onOfflineHandled,
  onOpenTool,
}: {
  session: Session;
  offlineRequested: boolean;
  onOfflineHandled: () => void;
  onOpenTool: (tool: ToolKey) => void;
}) {
  const { update } = useStore();
  const { confirm, toast } = useUi();
  const { pinned, setPinned } = usePinnedTools();
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const now = useNow(1000);
  const [offline, setOffline] = useState(false);
  const [editStartOpen, setEditStartOpen] = useState(false);
  const st = sessionStats(session, now);
  const online = onlineAccounts(session).length;
  const pinnedMetas = pinned
    .map((k) => TOOLS.find((t) => t.key === k && t.ready))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  // 托盘或小窗发起的下线结算
  useEffect(() => {
    if (!offlineRequested) return;
    setOffline(true);
    onOfflineHandled();
  }, [offlineRequested, onOfflineHandled]);

  const cancel = async () => {
    const ok = await confirm({
      title: "取消本次",
      message: "将删除本次上线记录（包括已记录的收入），不会保存到历史。确定吗？",
      okText: "删除本次",
      danger: true,
    });
    if (!ok) return;
    update((d) => {
      d.sessions = d.sessions.filter((s) => s.id !== session.id);
    });
    toast("已取消");
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>
          <span className="live-dot" /> 正在刷
        </h1>
        <div className="actions">
          <button className="btn ghost" onClick={cancel}>
            取消本次
          </button>
          <button className="btn danger big" onClick={() => setOffline(true)}>
            下线
          </button>
        </div>
      </div>

      <section className="card hero">
        <div className="hero-bar">
          <div className="hero-main">
            <div className="clock">{fmtClock(st.duration)}</div>
            <div className="muted small">
              {fmtDateTime(session.startAt)} 上线 · {online}/{session.accounts.length} 号在线
              <button className="link" style={{ marginLeft: 8 }} onClick={() => setEditStartOpen(true)}>
                调整开刷时间
              </button>
            </div>
          </div>
          <div className="muted small">
            累计 {fmtPoints(accountHours(session, now))} 号·小时 × {fmtPoints(session.pointsPerHour)} 点 · 1 点 = {fmtCoin(session.coinPerPoint)}
          </div>
        </div>
        <div className="stats">
          <Stat label="总收益" value={fmtCoin(st.income)} tone="gold" />
          <Stat label="梦幻币收益" value={fmtCoin(st.coinIncome)} tone="gold" />
          <Stat label="物品收益" value={fmtCoin(st.itemIncome)} tone="gold" />
          <Stat label="点卡消耗" value={fmtCoin(st.cost)} sub={`${fmtPoints(st.points)} 点`} tone="loss" />
          <Stat label="净收益" value={fmtCoin(st.profit)} tone={profitTone(st.profit)} />
        </div>
      </section>

      <div className="home-active-tools">
        <span className="muted small home-active-tools-label">快捷工具</span>
        <div className="home-active-tools-list">
          {pinnedMetas.map((t) => (
            <button key={t.key} type="button" className="btn small" onClick={() => onOpenTool(t.key)}>
              {t.shortTitle}
            </button>
          ))}
        </div>
        <button type="button" className="link small" onClick={() => setPinModalOpen(true)}>
          管理
        </button>
      </div>

      {pinModalOpen && (
        <PinnedToolsModal pinned={pinned} onChange={setPinned} onClose={() => setPinModalOpen(false)} />
      )}

      <div className="session-ledger">
        <section className="card ledger-coin">
          <h2>梦幻币</h2>
          <CoinDropForm
            autoFocus
            onAdd={(drop) =>
              update((d) => {
                d.sessions.find((s) => s.id === session.id)?.drops.push(drop);
              })
            }
          />
        </section>
        <section className="card ledger-item">
          <div className="card-head">
            <h2>物品</h2>
            <span className="muted small nowrap">双击直接记录 ×1</span>
          </div>
          <ItemDropForm
            onAdd={(drop) =>
              update((d) => {
                d.sessions.find((s) => s.id === session.id)?.drops.push(drop);
              })
            }
          />
        </section>
        <section className="card ledger-list">
          <h2>本次明细（{session.drops.length}）</h2>
          <DropList
            drops={session.drops}
            onRemove={(id) =>
              update((d) => {
                const s = d.sessions.find((x) => x.id === session.id);
                if (s) s.drops = s.drops.filter((x) => x.id !== id);
              })
            }
          />
        </section>
      </div>

      <SessionAccounts session={session} />

      {editStartOpen && (
        <StartTimeModal
          initialAt={session.startAt}
          accountCount={online || session.accounts.length}
          pointsPerHour={session.pointsPerHour}
          coinPerPoint={session.coinPerPoint}
          onConfirm={(at) => {
            const nextAt = at ?? Date.now();
            update((d) => {
              const s = d.sessions.find((x) => x.id === session.id);
              if (s) s.startAt = Math.min(nextAt, Date.now());
            });
            toast(`开刷时间已调整为 ${fmtDateTime(nextAt)}`);
            setEditStartOpen(false);
          }}
          onClose={() => setEditStartOpen(false)}
        />
      )}

      {offline && <OfflineModal session={session} onClose={() => setOffline(false)} />}
    </div>
  );
}

/** 场次中途让号下线、再上线或加号 */
function SessionAccounts({ session }: { session: Session }) {
  const { db, update } = useStore();
  const { toast } = useUi();
  const [adding, setAdding] = useState(false);
  const others = db.accounts.filter((a) => !session.accounts.some((x) => x.id === a.id));

  const toggle = (a: SessionAccount) => {
    const online = !isAccountOnline(a);
    const { displayName } = accountDisplay(
      db.accounts.find((x) => x.id === a.id),
      a.name,
    );
    try {
      update((d) => setAccountOnline(d, session.id, a.id, online));
      toast(`${displayName} 已${online ? "上线" : "下线"}`);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const add = (id: string, name: string) => {
    try {
      update((d) => setAccountOnline(d, session.id, id, true));
      toast(`${name} 已加入本场`);
      if (others.length <= 1) setAdding(false);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  /** 中途上线或下线的时间 */
  const changedAt = (a: SessionAccount) => {
    const last = a.spans?.[a.spans.length - 1];
    if (!last) return null;
    if (last.to !== null) return `${fmtTime(last.to)} 下线`;
    return last.from !== null && last.from > session.startAt ? `${fmtTime(last.from)} 上线` : null;
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>上线的号</h2>
        {others.length > 0 && (
          <button className="link" onClick={() => setAdding((v) => !v)}>
            {adding ? "收起" : "＋ 中途加号"}
          </button>
        )}
      </div>
      <div className="accounts">
        {session.accounts.map((a) => {
          const on = isAccountOnline(a);
          const at = changedAt(a);
          const acc = db.accounts.find((x) => x.id === a.id);
          const { displayName, sect, sectShort } = accountDisplay(acc, a.name);
          const avatar = resolveRoleAvatar(acc?.profile, "small");
          const actionHint = on ? "点击让这个号下线" : "点击让这个号重新上线";
          const tip = [a.name, displayName !== a.name ? displayName : "", sect, actionHint].filter(Boolean).join(" · ");
          return (
            <button
              key={a.id}
              className={`account account-slot ${on ? "on" : ""}`}
              onClick={() => toggle(a)}
              title={tip}
            >
              <span className="check">{on ? "✓" : ""}</span>
              {avatar && <img className={`account-avatar ${on ? "online" : "offline"}`} src={avatar} alt="" />}
              <span className="account-meta">
                <span className="account-name">
                  <span>{displayName}</span>
                  {sectShort && <span className="account-sect">{sectShort}</span>}
                </span>
                <span className="account-at">{at ?? (on ? "在线中" : "已下线")}</span>
              </span>
            </button>
          );
        })}
      </div>
      {adding && (
        <div className="accounts add-accounts">
          {others.map((a) => {
            const { displayName, sect, sectShort } = accountDisplay(a, a.name);
            const avatar = resolveRoleAvatar(a.profile, "small");
            const tip = [a.name, displayName !== a.name ? displayName : "", sect].filter(Boolean).join(" · ");
            return (
              <button key={a.id} className="account" onClick={() => add(a.id, displayName)} title={tip}>
                <span className="check">＋</span>
                {avatar && <img className="account-avatar offline" src={avatar} alt="" />}
                <span>{displayName}</span>
                {sectShort && <span className="account-sect">{sectShort}</span>}
              </button>
            );
          })}
        </div>
      )}
      <p className="muted small">点击切换上线 / 下线，点卡按每个号各自的在线时间计算；所有号都下线的时段不计入在线时长。</p>
    </section>
  );
}

function OfflineModal({ session, onClose }: { session: Session; onClose: () => void }) {
  const { update } = useStore();
  const { toast } = useUi();
  const now = useNow(1000);
  // 所有号都已下线时，默认下线时间取最后一个号下线的时刻
  const lastLeave = lastLeaveAt(session);
  // null 表示没改过：下线时间默认跟随当前时间（或最后一个号下线的时刻），确认时取精确时刻
  const [endInput, setEndInput] = useState<string | null>(null);
  const [pointsInput, setPointsInput] = useState("");
  const [note, setNote] = useState(session.note);

  const edited = endInput === null ? null : fromLocalInput(endInput);
  const endAt = endInput === null ? (lastLeave ?? now) : edited === null ? null : resolveEnd(session.startAt, edited);
  const endError = endAt === null ? "下线时间不能早于上线时间" : endAt > Date.now() + 60_000 ? "下线时间不能晚于现在" : null;
  const draft: Session = { ...session, endAt: endError ? now : endAt };
  const computed = autoPoints(draft);
  const override = pointsInput.trim() === "" ? null : parseFloat(pointsInput);
  draft.pointsOverride = override !== null && Number.isFinite(override) && override >= 0 ? override : null;
  const st = sessionStats(draft);

  const confirmOffline = () => {
    if (endError) return toast(endError, "err");
    const finalEnd = endInput === null ? (lastLeave ?? Date.now()) : endAt!;
    update((d) => {
      const s = d.sessions.find((x) => x.id === session.id);
      if (!s) return;
      s.endAt = finalEnd;
      s.pointsOverride = draft.pointsOverride;
      s.note = note.trim();
    });
    toast(`已下线，本次净收益 ${fmtCoin(st.profit)}`);
    onClose();
  };

  return (
    <Modal
      title="下线结算"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            继续刷
          </button>
          <button className="btn danger" onClick={confirmOffline}>
            确认下线
          </button>
        </>
      }
    >
      <div className="form">
        <div className="grid-2">
          <div className="field">
            <label>
              下线时间（默认{lastLeave === null ? "现在" : "最后一个号下线的时间"}，忘记点下线可以改）
              {endInput !== null && (
                <button className="link" style={{ marginLeft: 6 }} onClick={() => setEndInput(null)}>
                  恢复默认
                </button>
              )}
            </label>
            <input type="datetime-local" value={endInput ?? toLocalInput(lastLeave ?? now)} onChange={(e) => setEndInput(e.target.value)} />
            {endError && <span className="loss small">{endError}</span>}
          </div>
          <div className="field">
            <label>点卡消耗（点，留空按时长自动算）</label>
            <input type="number" min={0} step="any" placeholder={fmtPoints(computed)} value={pointsInput} onChange={(e) => setPointsInput(e.target.value)} />
          </div>
        </div>
        <div className="summary">
          <div>
            <span>在线时长</span>
            <b>{fmtDuration(st.duration)}</b>
          </div>
          <div>
            <span>号·小时（{session.accounts.length} 个号）</span>
            <b>{fmtPoints(accountHours(draft))}</b>
          </div>
          <div>
            <span>点卡消耗</span>
            <b className="loss">
              {fmtPoints(st.points)} 点 ≈ -{fmtCoin(st.cost)}
            </b>
          </div>
          <div>
            <span>梦幻币收入</span>
            <b className="gold">{fmtCoin(st.coinIncome)}</b>
          </div>
          <div>
            <span>物品价值</span>
            <b className="gold">{fmtCoin(st.itemIncome)}</b>
          </div>
          <div className="total">
            <span>净收益</span>
            <b className={profitTone(st.profit)}>{fmtCoin(st.profit)}</b>
          </div>
        </div>
        <div className="field">
          <label>备注</label>
          <input placeholder="例如：五开抓鬼 + 秘境" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

const QUICK_OFFSETS = [0, 10, 20, 30, 45, 60, 120];
const NUDGE_STEPS = [-15, -5, -1, 1, 5, 15];

function StartTimeModal({
  initialAt,
  accountCount,
  pointsPerHour,
  coinPerPoint,
  allowNowReset = false,
  onConfirm,
  onClose,
}: {
  initialAt: number | null;
  accountCount: number;
  pointsPerHour: number;
  coinPerPoint: number;
  allowNowReset?: boolean;
  onConfirm: (at: number | null) => void;
  onClose: () => void;
}) {
  const [anchorNow] = useState(() => Date.now());
  const initialOffset = initialAt === null ? 0 : Math.max(0, Math.round((anchorNow - initialAt) / 60_000));
  const [offsetMin, setOffsetMin] = useState(initialOffset);
  const [maxMin, setMaxMin] = useState(() => (initialOffset > 360 ? Math.min(720, Math.ceil(initialOffset / 60) * 60) : 360));

  const clampOffset = (next: number) => Math.max(0, Math.min(maxMin, next));
  const targetAt = anchorNow - offsetMin * 60_000;
  const isYesterday = startOfDay(targetAt) < startOfDay(anchorNow);
  const elapsedMs = offsetMin * 60_000;
  const estPoints = (accountCount * offsetMin * pointsPerHour) / 60;
  const estCost = estPoints * coinPerPoint;
  const fillLeftPct = ((maxMin - offsetMin) / maxMin) * 100;

  const ticks = maxMin > 360 ? [720, 480, 360, 240, 120, 0] : [360, 240, 180, 120, 60, 30, 0];
  const fmtTick = (m: number) => (m === 0 ? "现在" : m >= 60 ? `-${m / 60}小时` : `-${m}分`);

  const handleConfirm = () => {
    if (offsetMin === 0) {
      onConfirm(allowNowReset ? null : Date.now());
      return;
    }
    onConfirm(targetAt);
  };

  return (
    <Modal
      title="调整开刷时间"
      onClose={onClose}
      width={540}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={handleConfirm}>
            确定时间
          </button>
        </>
      }
    >
      <div className="time-picker" data-tauri-drag-region="false">
        <div className="time-preview-card">
          <div className="time-preview-col">
            <span className="muted small">
              开刷时刻 · {isYesterday ? fmtDateTime(targetAt).split(" ")[0] : "今天"}
            </span>
            <b className="time-preview-clock">{fmtTime(targetAt)}</b>
          </div>
          <div className="time-preview-bridge">
            <span className="time-preview-dur">{offsetMin === 0 ? "现在" : `已上线 ${fmtDuration(elapsedMs)}`}</span>
            <span className="time-preview-arrow" aria-hidden="true">
              ───▶
            </span>
          </div>
          <div className="time-preview-col right">
            <span className="muted small">当前时间</span>
            <b className="time-preview-now">{fmtTime(anchorNow)}</b>
          </div>
        </div>

        {offsetMin > 0 && accountCount > 0 && (
          <div className="time-estimate muted small">
            将补计 <b>{accountCount}</b> 个号 × {fmtDuration(elapsedMs)} ≈ <b className="loss">{fmtPoints(estPoints)}</b> 点（{fmtCoin(estCost)} 梦幻币）
          </div>
        )}

        <div className="time-ruler-wrap">
          <div className="time-ruler-head">
            <span className="muted small">拖动时间轴选择上线时刻</span>
            <button
              type="button"
              className="link"
              onClick={() => {
                if (maxMin <= 360) setMaxMin(720);
                else {
                  setMaxMin(360);
                  if (offsetMin > 360) setOffsetMin(360);
                }
              }}
            >
              {maxMin <= 360 ? "展开到12小时" : "收回到6小时"}
            </button>
          </div>
          <div className="time-track-box">
            <div className="time-track-bg">
              <div className="time-track-fill" style={{ left: `${fillLeftPct}%` }} />
            </div>
            <input
              type="range"
              className="time-range"
              min={-maxMin}
              max={0}
              step={1}
              value={-offsetMin}
              onChange={(e) => setOffsetMin(clampOffset(-Number(e.target.value)))}
              aria-label="开刷时间偏移"
            />
          </div>
          <div className="time-ticks">
            {ticks.map((m) => (
              <button
                key={m}
                type="button"
                className={`time-tick ${offsetMin === m ? "on" : ""}`}
                onClick={() => setOffsetMin(clampOffset(m))}
              >
                {fmtTick(m)}
              </button>
            ))}
          </div>
        </div>

        <div className="time-quick-row">
          {QUICK_OFFSETS.map((m) => (
            <button
              key={m}
              type="button"
              className={`time-chip ${offsetMin === m ? "on" : ""}`}
              onClick={() => setOffsetMin(m)}
            >
              {m === 0 ? "现在" : m >= 60 ? `${m / 60}小时前` : `${m}分钟前`}
            </button>
          ))}
        </div>

        <div className="time-nudge-row">
          <span className="muted small">微调：</span>
          {NUDGE_STEPS.map((delta) => (
            <button
              key={delta}
              type="button"
              className="btn ghost time-nudge"
              disabled={delta < 0 ? offsetMin >= maxMin : offsetMin <= 0}
              onClick={() => setOffsetMin((v) => clampOffset(v - delta))}
            >
              {delta > 0 ? `+${delta}分` : `${delta}分`}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
