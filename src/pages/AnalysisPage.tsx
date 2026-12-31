import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { useStore } from "../store";
import {
  GRANS,
  QUADRANT_META,
  RANGES,
  accountCountStats,
  activityStats,
  autoThreshold,
  breakEvenHourly,
  breakdown,
  buildBuckets,
  inRange,
  itemStats,
  perHour,
  rangeBounds,
  timeSlotStats,
  weekdayStats,
  windfallEvents,
  type ActivityStat,
  type Breakdown,
  type Granularity,
  type GroupEffStat,
  type QuadrantKey,
  type RangeKey,
} from "../analysis";
import { ChartCard, Legend, LineChart, MetricBarChart, QuadrantChart, StackChart, VIZ } from "../components/charts";
import { ItemIcon } from "../components/items";
import { EASE_INK, NumberTicker, SPRING_MICRO, Segmented, fadeRiseItem, staggerContainer } from "../components/motion";
import { WanInput, profitTone, useUi } from "../components/ui";
import { fmtCoin, fmtDateTime, fmtDuration, fromWan, toWan } from "../utils";

type UnitKey = "coin" | "yuan";
type TabKey = "overview" | "focus" | "detail";

const pct = (v: number) => `${(v * 100).toFixed(v >= 0.1 || v === 0 ? 0 : 1)}%`;

function fmtYuan(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 && a >= 0.005 ? "-" : "";
  if (a >= 100) return `${sign}¥${Math.round(a)}`;
  return `${sign}¥${a.toFixed(a >= 10 ? 1 : 2)}`;
}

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

const QUAD_COLOR: Record<QuadrantKey, string> = {
  core: VIZ.regular,
  grow: VIZ.coin,
  fill: VIZ.context,
  trim: VIZ.expense,
};

export default function AnalysisPage() {
  const { db, update } = useStore();
  const { toast } = useUi();
  const [range, setRange] = useState<RangeKey>("30d");
  const [gran, setGran] = useState<Granularity>("day");
  const [unit, setUnit] = useState<UnitKey>("coin");
  const [tab, setTab] = useState<TabKey>("overview");
  const [thInput, setThInput] = useState(db.settings.windfallThreshold === null ? "" : toWan(db.settings.windfallThreshold));

  const goldPrice = db.settings.goldPrice > 0 ? db.settings.goldPrice : 300_000;
  const fmtVal = useMemo(() => (v: number) => (unit === "yuan" ? fmtYuan(v / goldPrice) : fmtCoin(v)), [unit, goldPrice]);
  const fmtRate = useMemo(() => (v: number) => `${fmtVal(v)}/时`, [fmtVal]);

  const ended = useMemo(() => db.sessions.filter((s) => s.endAt !== null), [db.sessions]);
  const auto = useMemo(() => autoThreshold(ended), [ended]);
  const threshold = db.settings.windfallThreshold ?? auto;

  const a = useMemo(() => {
    const [from, to] = rangeBounds(range, gran, ended);
    const sessions = inRange(ended, from, to);
    const total = breakdown(sessions, threshold);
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
      activities: activityStats(sessions, threshold),
      accounts: accountCountStats(sessions, threshold),
      weekdays: weekdayStats(sessions, threshold),
      slots: timeSlotStats(sessions, threshold),
    };
  }, [ended, range, gran, threshold]);

  const t = a.total;
  const hourly = perHour(t.profit, t.duration);
  const stableHourly = perHour(t.stable, t.duration);
  const costHourly = breakEvenHourly(t);
  const roiRatio = t.cost > 0 ? (t.income - t.windfall) / t.cost : null;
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

  const shareText = (v: number) => (t.income > 0 && v >= 0 ? `（${pct(v / t.income)}）` : v < 0 ? "（净支出）" : "");

  return (
    <div className="page">
      <div className="page-head">
        <h1>统计分析</h1>
        <Segmented
          layoutId="analysis-unit"
          small
          value={unit}
          options={[
            { key: "coin", label: "梦幻币" },
            { key: "yuan", label: "人民币 ¥" },
          ]}
          onChange={setUnit}
        />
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
          <Insight
            t={t}
            hourly={hourly}
            stableHourly={stableHourly}
            costHourly={costHourly}
            windfallCount={a.windfalls.length}
            threshold={threshold}
            isAuto={db.settings.windfallThreshold === null}
            activities={a.activities}
            fmtVal={fmtVal}
          />

          <motion.div className="stats" style={{ marginBottom: 8 }} variants={staggerContainer} initial="hidden" animate="show">
            <Kpi
              label="总收益"
              numericValue={t.income}
              format={fmtVal}
              valueNote={unit === "coin" ? `（≈${fmtYuan(t.income / goldPrice)}）` : `（${fmtCoin(t.income)}）`}
              tone={t.income < 0 ? "loss" : "gold"}
              sub={`梦幻币 + 物品`}
              d={delta(t.income, p?.income ?? null)}
            />
            <Kpi
              label="净收益"
              numericValue={t.profit}
              format={fmtVal}
              valueNote={unit === "coin" ? `（≈${fmtYuan(t.profit / goldPrice)}）` : `（${fmtCoin(t.profit)}）`}
              tone={profitTone(t.profit)}
              sub={`${t.count} 场 · ${fmtDuration(t.duration)}`}
              d={delta(t.profit, p?.profit ?? null)}
            />
            <Kpi
              label="稳定时薪（剔除偶然）"
              numericValue={stableHourly}
              format={fmtRate}
              tone={stableHourly !== null && stableHourly < 0 ? "loss" : undefined}
              sub={costHourly !== null ? `保本线 ${fmtRate(costHourly)}` : undefined}
              d={delta(stableHourly, p ? perHour(p.stable, p.duration) : null)}
            />
            <Kpi
              label="点卡回本率"
              value={roiRatio === null ? "—" : `${(roiRatio * 100).toFixed(0)}%`}
              tone={roiRatio !== null && roiRatio < 1 ? "loss" : "gain"}
              sub={`点卡 ${fmtVal(t.cost)} · ${Math.round(t.points)} 点`}
            />
            <Kpi
              label="偶然收益占比"
              value={t.income > 0 && t.windfall >= 0 ? pct(t.windfall / t.income) : "—"}
              sub={`${a.windfalls.length} 次 · ${fmtVal(t.windfall)}`}
            />
          </motion.div>

          <div className="analysis-strip card">
            <span>
              <i className="key-rect" style={{ background: VIZ.coin }} />
              梦幻币 <b className={t.coin < 0 ? "loss" : undefined}>{fmtVal(t.coin)}</b>
              <span className="muted small">{shareText(t.coin)}</span>
            </span>
            <span>
              <i className="key-rect" style={{ background: VIZ.regular }} />
              常规物品 <b>{fmtVal(t.regular)}</b>
              <span className="muted small">{shareText(t.regular)}</span>
            </span>
            <span>
              <i className="key-rect" style={{ background: VIZ.windfall }} />
              偶然高价值 <b>{fmtVal(t.windfall)}</b>
              <span className="muted small">{shareText(t.windfall)}</span>
            </span>
            <span>
              <i className="key-rect" style={{ background: VIZ.cost }} />
              点卡成本 <b className="loss">-{fmtVal(t.cost)}</b>
            </span>
            <span>
              <i className="key-rect" style={{ background: VIZ.context }} />
              实际时薪 <b>{hourly === null ? "—" : fmtRate(hourly)}</b>
            </span>
          </div>

          <div style={{ marginBottom: 12 }}>
            <Segmented
              layoutId="analysis-tab"
              value={tab}
              options={[
                { key: "overview", label: "总览趋势" },
                { key: "focus", label: "玩法重心" },
                { key: "detail", label: "物品与时段" },
              ]}
              onChange={setTab}
            />
          </div>

          {tab === "overview" && (
            <>
              <ProfitTrend buckets={a.buckets} fmtVal={fmtVal} />
              <HourlyTrend buckets={a.buckets} costHourly={costHourly} fmtVal={fmtVal} />
            </>
          )}

          {tab === "focus" && (
            <>
              <ActivityFocusSection activities={a.activities} total={t} costHourly={costHourly} fmtVal={fmtVal} />
              <GroupEffCard
                title="开号数效率对比"
                desc="对比不同开号规模下的队伍稳定时薪与单号平均稳定时薪，判断多开是否被点卡成本拖累。"
                rows={a.accounts}
                fmtVal={fmtVal}
                showPerAccount
              />
            </>
          )}

          {tab === "detail" && (
            <>
              <div className="two-col" style={{ marginBottom: 12 }}>
                <ItemRanking items={a.items} sessionCount={t.count} fmtVal={fmtVal} />
                <WindfallList events={a.windfalls} total={t} fmtVal={fmtVal} />
              </div>
              <div className="two-col">
                <GroupEffCard
                  title="星期效率分布"
                  desc="按开刷日统计稳定时薪（柱）与实际时薪（点），识别周末活动或黄金日。"
                  rows={a.weekdays}
                  fmtVal={fmtVal}
                  refLine={costHourly !== null ? { label: "保本线", value: costHourly, color: VIZ.expense } : null}
                />
                <GroupEffCard
                  title="时段效率分布"
                  desc="按上线时刻分桶，找出搬砖效率最高的时间段。"
                  rows={a.slots}
                  fmtVal={fmtVal}
                  refLine={costHourly !== null ? { label: "保本线", value: costHourly, color: VIZ.expense } : null}
                />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** 智能结论卡片 */
function Insight({
  t,
  hourly,
  stableHourly,
  costHourly,
  windfallCount,
  threshold,
  isAuto,
  activities,
  fmtVal,
}: {
  t: Breakdown;
  hourly: number | null;
  stableHourly: number | null;
  costHourly: number | null;
  windfallCount: number;
  threshold: number;
  isAuto: boolean;
  activities: ActivityStat[];
  fmtVal: (v: number) => string;
}) {
  const share = t.income > 0 && t.windfall >= 0 ? t.windfall / t.income : 0;
  let verdict: string;
  if (t.coin < 0) verdict = "本期梦幻币净值为负（含支出记账），评估搬砖效率时请结合备注查看大额消费。";
  else if (windfallCount === 0) verdict = "这段时间没有出现偶然的高价值掉落，收益比较稳定，可以作为常态参考。";
  else if (share >= 0.5) verdict = "收益有一半以上来自偶然高价值掉落，运气成分很大，不能当成常态收益。";
  else if (share >= 0.2) verdict = "有一部分收益来自偶然高价值掉落，评估常态收益时建议看「稳定时薪」。";
  else verdict = "偶然高价值掉落占比不高，收益主要来自稳定产出。";

  const tagged = activities.filter((x) => x.key !== "other" && x.key !== "expense" && x.stableHourly !== null);
  const bestAct = tagged[0];
  const trimAct = activities.find((x) => x.key !== "expense" && x.quadrant === "trim" && x.key !== bestAct?.key);

  return (
    <section className="card insight">
      <p>
        共 <b>{t.count}</b> 场、在线 <b>{fmtDuration(t.duration)}</b>，净收益 <b className={profitTone(t.profit)}>{fmtVal(t.profit)}</b>
        {hourly !== null && (
          <>
            （时薪 <b>{fmtVal(hourly)}/时</b>）
          </>
        )}
        。
        {windfallCount > 0 && (
          <>
            其中 <b className="windfall-text">{fmtVal(t.windfall)}</b>
            {t.income > 0 && `（${pct(share)}）`}来自 {windfallCount} 次高价值掉落，剔除后稳定时薪为{" "}
            <b className={stableHourly !== null && stableHourly < 0 ? "loss" : ""}>{stableHourly === null ? "—" : `${fmtVal(stableHourly)}/时`}</b>。
          </>
        )}
      </p>
      {bestAct && (
        <p className="small" style={{ marginTop: 4 }}>
          重心建议：当前 <b>{bestAct.label}</b> 稳定时薪最高（<b>{fmtVal(bestAct.stableHourly!)}/时</b>，占时长 {pct(bestAct.durationShare)}）
          {bestAct.quadrant === "grow" ? "，投入占比偏低，建议适当加时间。" : "，是核心压舱活动。"}
          {trimAct && (
            <>
              {" "}
              <b>{trimAct.label}</b> 占时长 {pct(trimAct.durationShare)} 但稳定时薪仅 {fmtVal(trimAct.stableHourly ?? 0)}/时
              {costHourly !== null && (trimAct.stableHourly ?? 0) < 0 ? "（低于点卡保本线）" : ""}，建议缩减或优化配置。
            </>
          )}
        </p>
      )}
      <p className="muted small" style={{ marginTop: 4 }}>
        {verdict} 高价值判定：单件估值 ≥ {Number.isFinite(threshold) ? fmtCoin(threshold) : "—"}
        {isAuto ? "（自动：取所有场次总收入的中位数）" : "（手动设置）"}。
      </p>
    </section>
  );
}

type ProfitSortKey = "start" | "count" | "duration" | "coin" | "regular" | "windfall" | "income" | "cost" | "profit";

function ProfitTrend({ buckets, fmtVal }: { buckets: ReturnType<typeof buildBuckets>; fmtVal: (v: number) => string }) {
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

  const hasNegCoin = buckets.some((b) => b.coin < 0);

  const data = buckets.map((b) => {
    const posCoin = Math.max(0, b.coin);
    const negCoin = b.coin < 0 ? -b.coin : 0;
    return {
      label: b.label,
      fullLabel: `${b.fullLabel} · ${b.count} 场 · ${fmtDuration(b.duration)}`,
      stack: [
        { key: "coin", label: "梦幻币", value: posCoin, color: VIZ.coin },
        { key: "regular", label: "常规物品", value: b.regular, color: VIZ.regular },
        { key: "windfall", label: "偶然高价值", value: b.windfall, color: VIZ.windfall },
      ],
      negative: { label: "点卡成本", value: b.cost, color: VIZ.cost },
      negatives: [
        { key: "cost", label: "点卡成本", value: b.cost, color: VIZ.cost },
        ...(negCoin > 0 ? [{ key: "expense", label: "梦幻币净支出", value: negCoin, color: VIZ.expense }] : []),
      ],
      line: { label: "净收益", value: b.count > 0 ? b.profit : null, color: VIZ.ink },
      topExtra: [{ label: "总收益", value: fmtVal(b.income), strong: true }],
    };
  });

  return (
    <ChartCard
      title="收支构成"
      desc="零线以上为收入（梦幻币 / 常规物品 / 偶然高价值），零线以下为点卡成本与梦幻币净支出，折线为净收益。"
      legend={
        <Legend
          items={[
            { label: "梦幻币", color: VIZ.coin, kind: "rect" },
            { label: "常规物品", color: VIZ.regular, kind: "rect" },
            { label: "偶然高价值", color: VIZ.windfall, kind: "rect" },
            { label: "点卡成本", color: VIZ.cost, kind: "rect" },
            ...(hasNegCoin ? [{ label: "梦幻币净支出", color: VIZ.expense, kind: "rect" as const }] : []),
            { label: "净收益", color: VIZ.ink, kind: "line" },
          ]}
        />
      }
      chart={<StackChart data={data} fmt={fmtVal} />}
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
                <td className={`num ${b.coin === 0 ? "is-zero" : b.coin < 0 ? "loss" : ""}`}>{fmtVal(b.coin)}</td>
                <td className={`num ${b.regular === 0 ? "is-zero" : ""}`}>{fmtVal(b.regular)}</td>
                <td className={`num ${b.windfall === 0 ? "is-zero" : "windfall-text"}`}>{fmtVal(b.windfall)}</td>
                <td className={`num strong ${b.income === 0 ? "is-zero" : b.income < 0 ? "loss" : ""}`}>{fmtVal(b.income)}</td>
                <td className={`num ${b.cost === 0 ? "is-zero" : ""}`}>{fmtVal(b.cost)}</td>
                <td className={`num strong ${b.count ? profitTone(b.profit) : "is-zero"}`}>{b.count ? fmtVal(b.profit) : "—"}</td>
              </motion.tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>合计（{buckets.length} 期）</td>
              <td className="num">{totals.count}</td>
              <td className="num">{totals.count ? fmtDuration(totals.duration) : "—"}</td>
              <td className={`num ${totals.coin < 0 ? "loss" : ""}`}>{fmtVal(totals.coin)}</td>
              <td className="num">{fmtVal(totals.regular)}</td>
              <td className="num">{fmtVal(totals.windfall)}</td>
              <td className={`num strong ${totals.income < 0 ? "loss" : ""}`}>{fmtVal(totals.income)}</td>
              <td className="num">{fmtVal(totals.cost)}</td>
              <td className={`num strong ${totals.count ? profitTone(totals.profit) : ""}`}>{totals.count ? fmtVal(totals.profit) : "—"}</td>
            </tr>
          </tfoot>
        </table>
      }
    />
  );
}

type HourlySortKey = "start" | "actual" | "stable" | "lucky";

function HourlyTrend({
  buckets,
  costHourly,
  fmtVal,
}: {
  buckets: ReturnType<typeof buildBuckets>;
  costHourly: number | null;
  fmtVal: (v: number) => string;
}) {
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

  const series = [
    { label: "实际时薪", color: VIZ.context, values: rows.map((r) => r.actual) },
    { label: "稳定时薪", color: VIZ.regular, values: rows.map((r) => r.stable) },
    ...(costHourly !== null
      ? [{ label: "点卡保本线", color: VIZ.expense, dashed: true, values: rows.map(() => costHourly) }]
      : []),
  ];

  return (
    <ChartCard
      title="时薪趋势"
      desc="每小时净收益。虚线为平均每小时点卡成本（保本线）；两条实线的差距就是偶然掉落带来的额外收益。"
      legend={
        <Legend
          items={[
            { label: "稳定时薪（剔除偶然）", color: VIZ.regular, kind: "line" },
            { label: "实际时薪", color: VIZ.context, kind: "line" },
            ...(costHourly !== null ? [{ label: `点卡保本线（${fmtVal(costHourly)}/时）`, color: VIZ.expense, kind: "dash" as const }] : []),
          ]}
        />
      }
      chart={<LineChart labels={buckets.map((b) => b.label)} fullLabels={buckets.map((b) => b.fullLabel)} fmt={fmtVal} series={series} />}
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
                <td className={`num ${r.actual === null ? "is-zero" : profitTone(r.actual)}`}>{r.actual === null ? "—" : fmtVal(r.actual)}</td>
                <td className={`num ${r.stable === null ? "is-zero" : ""}`}>{r.stable === null ? "—" : fmtVal(r.stable)}</td>
                <td className={`num ${r.lucky === null || r.lucky === 0 ? "is-zero" : "windfall-text"}`}>{r.lucky === null ? "—" : fmtVal(r.lucky)}</td>
              </motion.tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>加权平均</td>
              <td className={`num strong ${avgActual !== null ? profitTone(avgActual) : ""}`}>{avgActual === null ? "—" : fmtVal(avgActual)}</td>
              <td className="num strong">{avgStable === null ? "—" : fmtVal(avgStable)}</td>
              <td className="num strong">{avgActual === null || avgStable === null ? "—" : fmtVal(avgActual - avgStable)}</td>
            </tr>
          </tfoot>
        </table>
      }
    />
  );
}

type ActSortKey = "count" | "duration" | "durationShare" | "coinPerHour" | "regularPerHour" | "stableHourly" | "hourly" | "windfallShare";

function ActivityFocusSection({
  activities,
  total,
  costHourly,
  fmtVal,
}: {
  activities: ActivityStat[];
  total: Breakdown;
  costHourly: number | null;
  fmtVal: (v: number) => string;
}) {
  const [sortKey, setSortKey] = useState<ActSortKey>("stableHourly");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const handleSort = (col: ActSortKey) => {
    if (sortKey === col) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(col);
      setSortDir("desc");
    }
  };

  const valid = activities.filter((x) => x.duration > 0);
  const avgX = perHour(total.stable, total.duration) ?? 0;
  const avgY = valid.length ? 1 / valid.length : 0.25;

  const points = valid.map((x) => ({
    key: x.key,
    label: x.label,
    x: x.stableHourly ?? 0,
    y: x.durationShare,
    size: x.stable,
    color: QUAD_COLOR[x.quadrant],
    badge: QUADRANT_META[x.quadrant].label,
    rows: [
      { label: "稳定时薪", value: x.stableHourly === null ? "—" : `${fmtVal(x.stableHourly)}/时`, color: QUAD_COLOR[x.quadrant], strong: true },
      { label: "实际时薪", value: x.hourly === null ? "—" : `${fmtVal(x.hourly)}/时` },
      { label: "时长占比", value: `${pct(x.durationShare)}（${fmtDuration(x.duration)}）` },
      { label: "场次", value: `${x.count} 场` },
      { label: "稳定净收益", value: fmtVal(x.stable) },
      { label: "建议", value: QUADRANT_META[x.quadrant].hint },
    ],
  }));

  const sorted = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...activities].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return (av - bv) * dir;
    });
  }, [activities, sortKey, sortDir]);

  return (
    <section className="card" style={{ marginBottom: 12 }}>
      <div className="card-head">
        <h2>玩法投入产出四象限</h2>
        <span className="muted small">自动从场次/掉落备注关键词归类 · 气泡大小代表稳定总收益</span>
      </div>
      <p className="muted small viz-desc">横轴为稳定时薪，纵轴为时长占比。右下角「高潜加仓」最值得把后续时间往这里倾斜。</p>
      <Legend
        items={[
          { label: "主力压舱", color: QUAD_COLOR.core, kind: "rect" },
          { label: "高潜加仓", color: QUAD_COLOR.grow, kind: "rect" },
          { label: "闲时补位", color: QUAD_COLOR.fill, kind: "rect" },
          { label: "低效减负", color: QUAD_COLOR.trim, kind: "rect" },
        ]}
      />
      <QuadrantChart points={points} avgX={avgX} avgY={avgY} breakEvenX={costHourly} fmtX={fmtVal} />

      <div className="viz-table-wrap" style={{ marginTop: 12 }} data-tauri-drag-region="false">
        <table className="table viz-table">
          <thead>
            <tr>
              <th>玩法</th>
              <th>定位</th>
              <SortHeader label="场次" col="count" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="时长" col="duration" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="占比" col="durationShare" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="梦幻币/时" col="coinPerHour" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="常规物品/时" col="regularPerHour" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="稳定时薪" col="stableHourly" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="实际时薪" col="hourly" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
              <SortHeader label="偶然占比" col="windfallShare" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} numeric />
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.key}>
                <td><b>{r.label}</b></td>
                <td><span className={`quad-tag q-${r.quadrant}`}>{QUADRANT_META[r.quadrant].label}</span></td>
                <td className="num">{r.count}</td>
                <td className="num">{fmtDuration(r.duration)}</td>
                <td className="num">{pct(r.durationShare)}</td>
                <td className={`num ${r.coinPerHour !== null && r.coinPerHour < 0 ? "loss" : ""}`}>{r.coinPerHour === null ? "—" : fmtVal(r.coinPerHour)}</td>
                <td className="num">{r.regularPerHour === null ? "—" : fmtVal(r.regularPerHour)}</td>
                <td className={`num strong ${r.stableHourly !== null ? profitTone(r.stableHourly) : ""}`}>{r.stableHourly === null ? "—" : fmtVal(r.stableHourly)}</td>
                <td className="num">{r.hourly === null ? "—" : fmtVal(r.hourly)}</td>
                <td className="num">{r.income > 0 ? pct(r.windfallShare) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function GroupEffCard({
  title,
  desc,
  rows,
  fmtVal,
  refLine,
  showPerAccount = false,
}: {
  title: string;
  desc: string;
  rows: GroupEffStat[];
  fmtVal: (v: number) => string;
  refLine?: { label: string; value: number; color: string } | null;
  showPerAccount?: boolean;
}) {
  const data = rows.map((r) => ({
    key: r.key,
    label: r.label,
    value: r.stableHourly,
    secondary: r.hourly,
    rows: [
      { label: "稳定时薪", value: r.stableHourly === null ? "—" : `${fmtVal(r.stableHourly)}/时`, color: VIZ.regular, strong: true },
      { label: "实际时薪", value: r.hourly === null ? "—" : `${fmtVal(r.hourly)}/时`, color: VIZ.context },
      ...(showPerAccount
        ? [{ label: "单号稳定时薪", value: r.perAccountStableHourly === null ? "—" : `${fmtVal(r.perAccountStableHourly)}/时` }]
        : []),
      { label: "场次 / 时长", value: `${r.count} 场 · ${fmtDuration(r.duration)}` },
      { label: "点卡占比", value: r.costRatio === null ? "—" : pct(r.costRatio) },
    ],
  }));

  return (
    <section className="card">
      <h2>{title}</h2>
      <p className="muted small viz-desc">{desc}</p>
      {rows.every((r) => r.count === 0) ? (
        <div className="empty">暂无数据</div>
      ) : (
        <MetricBarChart data={data} fmt={fmtVal} refLine={refLine} />
      )}
    </section>
  );
}

function ItemRanking({ items, sessionCount, fmtVal }: { items: ReturnType<typeof itemStats>; sessionCount: number; fmtVal: (v: number) => string }) {
  const { items: catalogItems } = useStore();
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <section className="card">
      <h2>物品收益排行</h2>
      <p className="muted small viz-desc">出现率 = 出过该物品的场次 / 总场次（{sessionCount} 场）。出现率高的是稳定现金流，出现率低的是摸奖。</p>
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
                  <b>{fmtVal(it.value)}</b>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </section>
  );
}

function WindfallList({ events, total, fmtVal }: { events: ReturnType<typeof windfallEvents>; total: Breakdown; fmtVal: (v: number) => string }) {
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
              <b className="windfall-text">+{fmtVal(e.value)}</b>
            </motion.li>
          ))}
        </ul>
      )}
    </section>
  );
}
