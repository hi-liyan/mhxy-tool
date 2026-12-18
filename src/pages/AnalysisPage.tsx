import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { useStore } from "../store";
import {
  GRANS,
  RANGES,
  autoThreshold,
  breakdown,
  buildBuckets,
  inRange,
  itemStats,
  perHour,
  rangeBounds,
  windfallEvents,
  type Breakdown,
  type Granularity,
  type RangeKey,
} from "../analysis";
import { ChartCard, Legend, LineChart, StackChart, VIZ } from "../components/charts";
import { ItemIcon } from "../components/items";
import { EASE_INK, NumberTicker, SPRING_MICRO, Segmented, fadeRiseItem, staggerContainer } from "../components/motion";
import { WanInput, profitTone, useUi } from "../components/ui";
import { fmtCoin, fmtDateTime, fmtDuration, fromWan, toWan } from "../utils";

const pct = (v: number) => `${(v * 100).toFixed(v >= 0.1 || v === 0 ? 0 : 1)}%`;

/** 环比：返回 +12% / -8%，无可比数据返回 null */
function delta(cur: number | null, prev: number | null): { text: string; up: boolean } | null {
  if (cur === null || prev === null || prev === 0) return null;
  const r = (cur - prev) / Math.abs(prev);
  return { text: `${r >= 0 ? "+" : ""}${(r * 100).toFixed(0)}%`, up: r >= 0 };
}

type SortDir = "asc" | "desc";

function SortHeader<K extends string>({
  label,
  col,
  sortKey,
  sortDir,
  onSort,
  numeric = false,
}: {
  label: string;
  col: K;
  sortKey: K;
  sortDir: SortDir;
  onSort: (col: K) => void;
  numeric?: boolean;
}) {
  const active = sortKey === col;
  return (
    <th className={numeric ? "num" : undefined}>
      <button type="button" className={`sort-th ${active ? "active" : ""} ${numeric ? "is-num" : ""}`} onClick={() => onSort(col)}>
        <span>{label}</span>
        <motion.span
          className="sort-arrow"
          animate={{ rotate: active && sortDir === "asc" ? 180 : 0, opacity: active ? 1 : 0.35 }}
          transition={SPRING_MICRO}
          aria-hidden="true"
        >
          ▾
        </motion.span>
      </button>
    </th>
  );
}

function Kpi({
  label,
  value,
  numericValue,
  format,
  valueNote,
  sub,
  tone,
  d,
}: {
  label: string;
  value?: string;
  numericValue?: number | null;
  format?: (v: number) => string;
  valueNote?: string;
  sub?: string;
  tone?: string;
  d?: ReturnType<typeof delta>;
}) {
  return (
    <motion.div className="stat stat-interactive" variants={fadeRiseItem}>
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ?? ""}`}>
        {numericValue !== undefined && format ? (
          numericValue === null ? (
            "—"
          ) : (
            <NumberTicker value={numericValue} format={format} />
          )
        ) : (
          value
        )}
        {valueNote && <span className="stat-value-note">{valueNote}</span>}
      </div>
      <div className="stat-sub">
        {d && (
          <span className={d.up ? "gain" : "loss"}>
            {d.up ? "▲" : "▼"} {d.text}
          </span>
        )}
        {d && <span> 较上期</span>}
        {d && sub && <span> · </span>}
        {sub}
      </div>
    </motion.div>
  );
}

export default function AnalysisPage() {
  const { db, update } = useStore();
  const { toast } = useUi();
  const [range, setRange] = useState<RangeKey>("30d");
  const [gran, setGran] = useState<Granularity>("day");
  const [thInput, setThInput] = useState(db.settings.windfallThreshold === null ? "" : toWan(db.settings.windfallThreshold));

  const ended = useMemo(() => db.sessions.filter((s) => s.endAt !== null), [db.sessions]);
  const auto = useMemo(() => autoThreshold(ended), [ended]);
  const threshold = db.settings.windfallThreshold ?? auto;

  const a = useMemo(() => {
    const [from, to] = rangeBounds(range, gran, ended);
    const sessions = inRange(ended, from, to);
    const total = breakdown(sessions, threshold);
    // 上一周期：紧挨着的同等长度区间（"全部" 不做对比）
    const prev = range === "all" ? null : breakdown(inRange(ended, from - (to - from), from), threshold);
    return {
      from,
      to,
      sessions,
      total,
      prev: prev && prev.count > 0 ? prev : null,
      buckets: buildBuckets(ended, from, to, gran, threshold),
      items: itemStats(sessions, threshold),
      windfalls: windfallEvents(sessions, threshold),
    };
  }, [ended, range, gran, threshold]);

  const t = a.total;
  const hourly = perHour(t.profit, t.duration);
  const stableHourly = perHour(t.stable, t.duration);
  const p = a.prev;

  const saveThreshold = () => {
    const v = thInput.trim() === "" ? null : fromWan(thInput);
    if (v === 0 || (thInput.trim() !== "" && v === null)) return toast("阈值需大于 0，留空为自动", "err");
    update((d) => {
      d.settings.windfallThreshold = v;
    });
    toast(v === null ? "已改为自动阈值" : `高价值阈值：${fmtCoin(v)}`);
  };

  const pickRange = (k: RangeKey) => {
    setRange(k);
    setGran(RANGES.find((r) => r.key === k)!.gran);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>统计分析</h1>
      </div>

      {/* 一行筛选，作用于下方所有内容 */}
      <div className="filter-row">
        <Segmented layoutId="analysis-range" value={range} options={RANGES} onChange={pickRange} />
        <Segmented
          layoutId="analysis-gran"
          value={gran}
          options={range === "7d" ? GRANS.filter((g) => g.key !== "month") : GRANS}
          onChange={setGran}
        />
        <div className="threshold">
          <span className="muted small">高价值判定：单件 ≥</span>
          <WanInput value={thInput} onChange={setThInput} placeholder={Number.isFinite(auto) ? `自动 ${toWan(auto)}` : "自动"} onEnter={saveThreshold} />
          <button className="btn" onClick={saveThreshold}>
            应用
          </button>
        </div>
      </div>

      {t.count === 0 ? (
        <section className="card empty big">这个时间段还没有下线的记录</section>
      ) : (
        <>
          <Insight t={t} hourly={hourly} stableHourly={stableHourly} windfallCount={a.windfalls.length} threshold={threshold} isAuto={db.settings.windfallThreshold === null} />

          <motion.div className="stats" style={{ marginBottom: 8 }} variants={staggerContainer} initial="hidden" animate="show">
            <Kpi
              label="净收益"
              numericValue={t.profit}
              format={fmtCoin}
              valueNote={`（${fmtCoin(t.income)}）`}
              tone={profitTone(t.profit)}
              sub={`${t.count} 场 · ${fmtDuration(t.duration)}`}
              d={delta(t.profit, p?.profit ?? null)}
            />
            <Kpi label="实际时薪" numericValue={hourly} format={(v) => `${fmtCoin(v)}/时`} d={delta(hourly, p ? perHour(p.profit, p.duration) : null)} />
            <Kpi
              label="稳定时薪（剔除偶然）"
              numericValue={stableHourly}
              format={(v) => `${fmtCoin(v)}/时`}
              tone={stableHourly !== null && stableHourly < 0 ? "loss" : undefined}
              d={delta(stableHourly, p ? perHour(p.stable, p.duration) : null)}
            />
            <Kpi label="偶然收益占比" value={t.income > 0 ? pct(t.windfall / t.income) : "—"} sub={`${a.windfalls.length} 次 · ${fmtCoin(t.windfall)}`} />
          </motion.div>
          <motion.div className="stats" style={{ marginBottom: 12 }} variants={staggerContainer} initial="hidden" animate="show">
            <Kpi label="梦幻币收入" numericValue={t.coin} format={fmtCoin} sub={t.income > 0 ? `占收入 ${pct(t.coin / t.income)}` : undefined} />
            <Kpi label="常规物品" numericValue={t.regular} format={fmtCoin} sub={t.income > 0 ? `占收入 ${pct(t.regular / t.income)}` : undefined} />
            <Kpi label="偶然高价值物品" numericValue={t.windfall} format={fmtCoin} sub={t.income > 0 ? `占收入 ${pct(t.windfall / t.income)}` : undefined} />
            <Kpi label="点卡成本" numericValue={t.cost} format={fmtCoin} sub={`${Math.round(t.points)} 点`} tone="loss" />
          </motion.div>

          <ProfitTrend buckets={a.buckets} />
          <HourlyTrend buckets={a.buckets} />

          <div className="two-col">
            <ItemRanking items={a.items} sessionCount={t.count} />
            <WindfallList events={a.windfalls} total={t} />
          </div>
        </>
      )}
    </div>
  );
}

/** 一句话结论 */
function Insight({
  t,
  hourly,
  stableHourly,
  windfallCount,
  threshold,
  isAuto,
}: {
  t: Breakdown;
  hourly: number | null;
  stableHourly: number | null;
  windfallCount: number;
  threshold: number;
  isAuto: boolean;
}) {
  const share = t.income > 0 ? t.windfall / t.income : 0;
  let verdict: string;
  if (windfallCount === 0) verdict = "这段时间没有出现偶然的高价值掉落，收益比较稳定，可以作为常态参考。";
  else if (share >= 0.5) verdict = "收益有一半以上来自偶然高价值掉落，运气成分很大，不能当成常态收益。";
  else if (share >= 0.2) verdict = "有一部分收益来自偶然高价值掉落，评估常态收益时建议看「稳定时薪」。";
  else verdict = "偶然高价值掉落占比不高，收益主要来自稳定产出。";

  return (
    <section className="card insight">
      <p>
        共 <b>{t.count}</b> 场、在线 <b>{fmtDuration(t.duration)}</b>，净收益 <b className={profitTone(t.profit)}>{fmtCoin(t.profit)}</b>
        {hourly !== null && (
          <>
            （时薪 <b>{fmtCoin(hourly)}</b>）
          </>
        )}
        。
        {windfallCount > 0 && (
          <>
            其中 <b className="windfall-text">{fmtCoin(t.windfall)}</b>（{pct(share)}）来自 {windfallCount} 次高价值掉落，剔除后稳定时薪为{" "}
            <b className={stableHourly !== null && stableHourly < 0 ? "loss" : ""}>{stableHourly === null ? "—" : fmtCoin(stableHourly)}</b>。
          </>
        )}
      </p>
      <p className="muted small">
        {verdict} 高价值判定：单件估值 ≥ {Number.isFinite(threshold) ? fmtCoin(threshold) : "—"}
        {isAuto ? "（自动：取所有场次总收入的中位数，即「一场的典型收入」）" : "（手动设置）"}。
      </p>
    </section>
  );
}

type ProfitSortKey = "start" | "count" | "duration" | "coin" | "regular" | "windfall" | "income" | "cost" | "profit";

function ProfitTrend({ buckets }: { buckets: ReturnType<typeof buildBuckets> }) {
  const [sortKey, setSortKey] = useState<ProfitSortKey>("start");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const handleSort = (col: ProfitSortKey) => {
    if (sortKey === col) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(col);
      setSortDir("desc");
    }
  };

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...buckets].sort((a, b) => (a[sortKey] - b[sortKey]) * dir);
  }, [buckets, sortKey, sortDir]);

  const totals = useMemo(
    () =>
      buckets.reduce(
        (acc, b) => ({
          count: acc.count + b.count,
          duration: acc.duration + b.duration,
          coin: acc.coin + b.coin,
          regular: acc.regular + b.regular,
          windfall: acc.windfall + b.windfall,
          income: acc.income + b.income,
          cost: acc.cost + b.cost,
          profit: acc.profit + b.profit,
        }),
        { count: 0, duration: 0, coin: 0, regular: 0, windfall: 0, income: 0, cost: 0, profit: 0 },
      ),
    [buckets],
  );

  const data = buckets.map((b) => ({
    label: b.label,
    fullLabel: `${b.fullLabel} · ${b.count} 场 · ${fmtDuration(b.duration)}`,
    stack: [
      { key: "coin", label: "梦幻币", value: b.coin, color: VIZ.coin },
      { key: "regular", label: "常规物品", value: b.regular, color: VIZ.regular },
      { key: "windfall", label: "偶然高价值", value: b.windfall, color: VIZ.windfall },
    ],
    negative: { label: "点卡成本", value: b.cost, color: VIZ.cost },
    line: { label: "净收益", value: b.count > 0 ? b.profit : null, color: VIZ.ink },
    topExtra: [{ label: "总收益", value: fmtCoin(b.income), strong: true }],
  }));
  return (
    <ChartCard
      title="收支构成"
      desc="零线以上为收入（梦幻币 / 常规物品 / 偶然高价值），零线以下为点卡成本，折线为净收益。紫色段越高，该周期越依赖运气。"
      legend={
        <Legend
          items={[
            { label: "梦幻币", color: VIZ.coin, kind: "rect" },
            { label: "常规物品", color: VIZ.regular, kind: "rect" },
            { label: "偶然高价值", color: VIZ.windfall, kind: "rect" },
            { label: "点卡成本", color: VIZ.cost, kind: "rect" },
            { label: "净收益", color: VIZ.ink, kind: "line" },
          ]}
        />
      }
      chart={<StackChart data={data} fmt={fmtCoin} />}
      table={
        <table className="table viz-table">
          <thead>
            <tr>
              <SortHeader label="周期" col="start" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
              <SortHeader label="场次" col="count" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="时长" col="duration" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="梦幻币" col="coin" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="常规物品" col="regular" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="偶然高价值" col="windfall" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="总收益" col="income" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="点卡成本" col="cost" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="净收益" col="profit" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
            </tr>
          </thead>
          <tbody>
            {sorted.map((b) => (
              <motion.tr key={b.start} layout="position" transition={{ duration: 0.22, ease: EASE_INK }} className={b.count === 0 ? "is-zero-row" : undefined}>
                <td>{b.fullLabel}</td>
                <td className={`num ${b.count === 0 ? "is-zero" : ""}`}>{b.count}</td>
                <td className={`num ${b.count === 0 ? "is-zero" : ""}`}>{b.count ? fmtDuration(b.duration) : "—"}</td>
                <td className={`num ${b.coin === 0 ? "is-zero" : ""}`}>{fmtCoin(b.coin)}</td>
                <td className={`num ${b.regular === 0 ? "is-zero" : ""}`}>{fmtCoin(b.regular)}</td>
                <td className={`num ${b.windfall === 0 ? "is-zero" : "windfall-text"}`}>{fmtCoin(b.windfall)}</td>
                <td className={`num strong ${b.income === 0 ? "is-zero" : ""}`}>{fmtCoin(b.income)}</td>
                <td className={`num ${b.cost === 0 ? "is-zero" : ""}`}>{fmtCoin(b.cost)}</td>
                <td className={`num strong ${b.count ? profitTone(b.profit) : "is-zero"}`}>{b.count ? fmtCoin(b.profit) : "—"}</td>
              </motion.tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>合计（{buckets.length} 期）</td>
              <td className="num">{totals.count}</td>
              <td className="num">{totals.count ? fmtDuration(totals.duration) : "—"}</td>
              <td className="num">{fmtCoin(totals.coin)}</td>
              <td className="num">{fmtCoin(totals.regular)}</td>
              <td className="num">{fmtCoin(totals.windfall)}</td>
              <td className="num strong">{fmtCoin(totals.income)}</td>
              <td className="num">{fmtCoin(totals.cost)}</td>
              <td className={`num strong ${totals.count ? profitTone(totals.profit) : ""}`}>{totals.count ? fmtCoin(totals.profit) : "—"}</td>
            </tr>
          </tfoot>
        </table>
      }
    />
  );
}

type HourlySortKey = "start" | "actual" | "stable" | "lucky";

function HourlyTrend({ buckets }: { buckets: ReturnType<typeof buildBuckets> }) {
  const [sortKey, setSortKey] = useState<HourlySortKey>("start");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const handleSort = (col: HourlySortKey) => {
    if (sortKey === col) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(col);
      setSortDir("desc");
    }
  };

  const rows = useMemo(
    () =>
      buckets.map((b) => {
        const a = perHour(b.profit, b.duration);
        const s = perHour(b.stable, b.duration);
        return {
          start: b.start,
          fullLabel: b.fullLabel,
          duration: b.duration,
          profit: b.profit,
          stableTotal: b.stable,
          actual: a,
          stable: s,
          lucky: a === null || s === null ? null : a - s,
        };
      }),
    [buckets],
  );

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (av - bv) * dir;
    });
  }, [rows, sortKey, sortDir]);

  const sumDur = rows.reduce((acc, r) => acc + r.duration, 0);
  const avgActual = perHour(rows.reduce((acc, r) => acc + r.profit, 0), sumDur);
  const avgStable = perHour(rows.reduce((acc, r) => acc + r.stableTotal, 0), sumDur);

  return (
    <ChartCard
      title="时薪趋势"
      desc="每小时净收益。两条线的差距就是偶然掉落带来的额外收益：差距越大，那段时间的收益越靠运气。没有在线的周期留空。"
      legend={
        <Legend
          items={[
            { label: "稳定时薪（剔除偶然）", color: VIZ.regular, kind: "line" },
            { label: "实际时薪", color: VIZ.context, kind: "line" },
          ]}
        />
      }
      chart={
        <LineChart
          labels={buckets.map((b) => b.label)}
          fullLabels={buckets.map((b) => b.fullLabel)}
          fmt={fmtCoin}
          series={[
            { label: "实际时薪", color: VIZ.context, values: rows.map((r) => r.actual) },
            { label: "稳定时薪", color: VIZ.regular, values: rows.map((r) => r.stable) },
          ]}
        />
      }
      table={
        <table className="table viz-table">
          <thead>
            <tr>
              <SortHeader label="周期" col="start" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
              <SortHeader label="实际时薪" col="actual" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="稳定时薪" col="stable" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="偶然贡献" col="lucky" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <motion.tr key={r.start} layout="position" transition={{ duration: 0.22, ease: EASE_INK }} className={r.actual === null ? "is-zero-row" : undefined}>
                <td>{r.fullLabel}</td>
                <td className={`num ${r.actual === null ? "is-zero" : profitTone(r.actual)}`}>{r.actual === null ? "—" : fmtCoin(r.actual)}</td>
                <td className={`num ${r.stable === null ? "is-zero" : ""}`}>{r.stable === null ? "—" : fmtCoin(r.stable)}</td>
                <td className={`num ${r.lucky === null || r.lucky === 0 ? "is-zero" : "windfall-text"}`}>{r.lucky === null ? "—" : fmtCoin(r.lucky)}</td>
              </motion.tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>加权平均</td>
              <td className={`num strong ${avgActual !== null ? profitTone(avgActual) : ""}`}>{avgActual === null ? "—" : fmtCoin(avgActual)}</td>
              <td className="num strong">{avgStable === null ? "—" : fmtCoin(avgStable)}</td>
              <td className="num strong">{avgActual === null || avgStable === null ? "—" : fmtCoin(avgActual - avgStable)}</td>
            </tr>
          </tfoot>
        </table>
      }
    />
  );
}

function ItemRanking({ items, sessionCount }: { items: ReturnType<typeof itemStats>; sessionCount: number }) {
  const { items: catalogItems } = useStore();
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <section className="card">
      <h2>物品收益排行</h2>
      <p className="muted small viz-desc">出现率 = 出过该物品的场次 / 总场次（{sessionCount} 场）。出现率低、价值高的物品不能指望每次都有。</p>
      {items.length === 0 ? (
        <div className="empty">这段时间没有物品收益</div>
      ) : (
        <div className="rank">
          {items.map((it, i) => (
            <motion.div
              key={it.itemId}
              className="rank-row"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.24, delay: Math.min(0.24, i * 0.025), ease: EASE_INK }}
            >
              <ItemIcon item={catalogItems.find((x) => x.id === it.itemId)} name={it.name} size={28} />
              <div className="rank-main">
                <div className="rank-name">
                  <span>{it.name}</span>
                  <span className="muted small">×{it.qty}</span>
                  {it.windfall && <span className="tag-windfall">偶然</span>}
                  <span className="muted small rank-rate">出现率 {pct(it.rate)}</span>
                </div>
                <div className="rank-bar">
                  <motion.i
                    style={{ width: `${(it.value / max) * 100}%`, background: it.windfall ? VIZ.windfall : VIZ.regular, transformOrigin: "left" }}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ duration: 0.48, delay: Math.min(0.28, i * 0.028), ease: EASE_INK }}
                  />
                  <b>{fmtCoin(it.value)}</b>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </section>
  );
}

function WindfallList({ events, total }: { events: ReturnType<typeof windfallEvents>; total: Breakdown }) {
  const { items } = useStore();
  return (
    <section className="card">
      <h2>高价值掉落</h2>
      <p className="muted small viz-desc">这些掉落不是每次都会有，它们推高了所在场次和周期的收益。</p>
      {events.length === 0 ? (
        <div className="empty">没有偶然高价值掉落</div>
      ) : (
        <ul className="windfall-list">
          {events.map((e, i) => (
            <motion.li
              key={e.drop.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: Math.min(0.24, i * 0.03), ease: EASE_INK }}
            >
              <ItemIcon item={items.find((x) => x.id === e.drop.itemId)} name={e.drop.itemName} size={32} />
              <div className="wf-main">
                <div>
                  <b>{e.drop.itemName}</b> ×{e.drop.qty}
                  <span className="tag-windfall">偶然</span>
                </div>
                <div className="muted small">
                  {fmtDateTime(e.drop.time)} · 占当场收入 {pct(e.shareOfSession)}
                  {total.income > 0 && ` · 占周期收入 ${pct(e.value / total.income)}`}
                </div>
              </div>
              <b className="windfall-text">+{fmtCoin(e.value)}</b>
            </motion.li>
          ))}
        </ul>
      )}
    </section>
  );
}
