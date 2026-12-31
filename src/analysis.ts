/**
 * 统计分析：按周期分桶、收益拆分、偶然高价值掉落识别。
 * 纯函数，不依赖 React。
 */
import type { Drop, ItemDrop, Session } from "./types";
import { accountHours } from "./sessionTime";
import { sessionStats } from "./utils";

export type Granularity = "day" | "week" | "month";
export type RangeKey = "7d" | "30d" | "90d" | "1y" | "all";

export const RANGES: { key: RangeKey; label: string; gran: Granularity }[] = [
  { key: "7d", label: "近 7 天", gran: "day" },
  { key: "30d", label: "近 30 天", gran: "day" },
  { key: "90d", label: "近 90 天", gran: "week" },
  { key: "1y", label: "近一年", gran: "month" },
  { key: "all", label: "全部", gran: "month" },
];

export const GRANS: { key: Granularity; label: string }[] = [
  { key: "day", label: "按日" },
  { key: "week", label: "按周" },
  { key: "month", label: "按月" },
];

// ---------- 时间 ----------

function addDays(ms: number, n: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 周期起点：日 0 点 / 周一 0 点 / 每月 1 日 0 点 */
export function bucketStart(ms: number, g: Granularity): number {
  const d = new Date(dayStart(ms));
  if (g === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (g === "month") d.setDate(1);
  return d.getTime();
}

export function nextBucket(start: number, g: Granularity): number {
  const d = new Date(start);
  if (g === "day") d.setDate(d.getDate() + 1);
  else if (g === "week") d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

/** 统计区间 [from, to)，from 对齐到周期起点，保证每个桶都是完整周期 */
export function rangeBounds(key: RangeKey, g: Granularity, sessions: Session[], now = Date.now()): [number, number] {
  const to = addDays(dayStart(now), 1);
  let from: number;
  if (key === "7d") from = addDays(to, -7);
  else if (key === "30d") from = addDays(to, -30);
  else if (key === "90d") from = addDays(to, -90);
  else if (key === "1y") from = addDays(to, -365);
  else from = sessions.length ? Math.min(...sessions.map((s) => s.startAt)) : addDays(to, -1);
  return [bucketStart(from, g), to];
}

const pad = (n: number) => String(n).padStart(2, "0");
const md = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

function bucketLabels(start: number, end: number, g: Granularity): { label: string; fullLabel: string } {
  const d = new Date(start);
  if (g === "day") {
    const wd = "日一二三四五六"[d.getDay()];
    return { label: md(start), fullLabel: `${d.getFullYear()}/${md(start)} 周${wd}` };
  }
  if (g === "week") return { label: md(start), fullLabel: `${md(start)} – ${md(addDays(end, -1))}` };
  return { label: `${d.getMonth() + 1}月`, fullLabel: `${d.getFullYear()}年${pad(d.getMonth() + 1)}月` };
}

// ---------- 偶然高价值 ----------

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/** 自动阈值：所有已结束场次总收入的中位数（"一场的典型收入"） */
export function autoThreshold(sessions: Session[]): number {
  const incomes = sessions
    .filter((s) => s.endAt !== null)
    .map((s) => sessionStats(s).income)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  return incomes.length ? median(incomes) : Infinity;
}

/** 单件估值达到阈值的物品掉落视为偶然高价值 */
export function isWindfall(d: Drop, threshold: number): boolean {
  return d.kind === "item" && d.unitValue > 0 && d.unitValue >= threshold;
}

// ---------- 汇总 ----------

export interface Breakdown {
  count: number;
  duration: number;
  points: number;
  cost: number;
  coin: number;
  /** 常规物品收益 */
  regular: number;
  /** 偶然高价值物品收益 */
  windfall: number;
  income: number;
  profit: number;
  /** 剔除偶然收益后的净收益 */
  stable: number;
}

export function breakdown(sessions: Session[], threshold: number): Breakdown {
  const b: Breakdown = { count: 0, duration: 0, points: 0, cost: 0, coin: 0, regular: 0, windfall: 0, income: 0, profit: 0, stable: 0 };
  for (const s of sessions) {
    const st = sessionStats(s);
    b.count += 1;
    b.duration += st.duration;
    b.points += st.points;
    b.cost += st.cost;
    for (const d of s.drops) {
      if (d.kind === "coin") b.coin += d.coins;
      else if (isWindfall(d, threshold)) b.windfall += d.qty * d.unitValue;
      else b.regular += d.qty * d.unitValue;
    }
  }
  b.income = b.coin + b.regular + b.windfall;
  b.profit = b.income - b.cost;
  b.stable = b.profit - b.windfall;
  return b;
}

/** 每小时收益，没有在线时长时返回 null */
export function perHour(value: number, duration: number): number | null {
  return duration > 0 ? value / (duration / 3_600_000) : null;
}

export interface Bucket extends Breakdown {
  start: number;
  end: number;
  label: string;
  fullLabel: string;
}

export function inRange(sessions: Session[], from: number, to: number): Session[] {
  return sessions.filter((s) => s.endAt !== null && s.startAt >= from && s.startAt < to);
}

export function buildBuckets(sessions: Session[], from: number, to: number, g: Granularity, threshold: number): Bucket[] {
  const list: Bucket[] = [];
  for (let start = bucketStart(from, g); start < to; start = nextBucket(start, g)) {
    const end = nextBucket(start, g);
    list.push({ start, end, ...bucketLabels(start, end, g), ...breakdown(inRange(sessions, start, end), threshold) });
  }
  return list;
}

// ---------- 物品 ----------

export interface ItemStat {
  itemId: string;
  name: string;
  qty: number;
  value: number;
  /** 出现过该物品的场次数 */
  sessionHits: number;
  /** 出现率 = sessionHits / 区间内场次数 */
  rate: number;
  windfall: boolean;
}

export function itemStats(sessions: Session[], threshold: number): ItemStat[] {
  const m = new Map<string, ItemStat>();
  for (const s of sessions) {
    const seen = new Set<string>();
    for (const d of s.drops) {
      if (d.kind !== "item") continue;
      const e = m.get(d.itemId) ?? { itemId: d.itemId, name: d.itemName, qty: 0, value: 0, sessionHits: 0, rate: 0, windfall: false };
      e.qty += d.qty;
      e.value += d.qty * d.unitValue;
      e.windfall ||= isWindfall(d, threshold);
      if (!seen.has(d.itemId)) {
        e.sessionHits += 1;
        seen.add(d.itemId);
      }
      m.set(d.itemId, e);
    }
  }
  const n = sessions.length || 1;
  return [...m.values()].map((e) => ({ ...e, rate: e.sessionHits / n })).sort((a, b) => b.value - a.value);
}

export interface WindfallEvent {
  drop: ItemDrop;
  session: Session;
  value: number;
  /** 占当场总收入的比例 */
  shareOfSession: number;
}

export function windfallEvents(sessions: Session[], threshold: number): WindfallEvent[] {
  const out: WindfallEvent[] = [];
  for (const s of sessions) {
    const income = sessionStats(s).income;
    for (const d of s.drops) {
      if (d.kind !== "item" || !isWindfall(d, threshold)) continue;
      const value = d.qty * d.unitValue;
      out.push({ drop: d, session: s, value, shareOfSession: income > 0 ? value / income : 0 });
    }
  }
  return out.sort((a, b) => b.value - a.value);
}

// ---------- 玩法重心 / 开号数 / 时段 ----------

export const ACTIVITY_RULES: { key: string; label: string; keywords: string[] }[] = [
  { key: "zhuagui", label: "抓鬼", keywords: ["抓鬼", "鬼王", "钟馗", "大小鬼"] },
  { key: "fuben", label: "副本", keywords: ["副本", "乌鸡", "水陆", "秘境", "金兜", "通天", "大闹", "石猴", "齐天", "红孩儿", "猴王", "车迟", "无底洞", "前世", "五更", "九色鹿", "维摩诘"] },
  { key: "lingdang", label: "铃铛", keywords: ["铃铛", "降妖伏魔"] },
  { key: "cixin", label: "慈心渡鬼", keywords: ["慈心", "渡鬼"] },
  { key: "shibamen", label: "门派闯关", keywords: ["门派", "十八门", "闯关"] },
  { key: "shimen", label: "师门", keywords: ["师门"] },
  { key: "shenqi", label: "神器", keywords: ["神器"] },
  { key: "watu", label: "挖图", keywords: ["挖图", "藏宝图", "高图", "低图"] },
  { key: "fengyao", label: "封妖/星宿", keywords: ["封妖", "星宿", "地煞", "天罡", "夜叉", "妖怪"] },
  { key: "weekend", label: "周末活动", keywords: ["周末", "彩虹", "文韵", "科举", "英雄大会", "比武", "帮战"] },
  { key: "expense", label: "支出/消费", keywords: ["买装备", "点修", "点技能", "买宝宝", "合宝石", "收货", "消费", "打书", "灵饰"] },
];

export function classifySessionActivity(s: Session): { key: string; label: string } {
  const text = [s.note, ...s.drops.map((d) => d.note ?? "")].filter(Boolean).join(" ");
  if (text.trim()) {
    for (const rule of ACTIVITY_RULES) {
      if (rule.keywords.some((kw) => text.includes(kw))) {
        return { key: rule.key, label: rule.label };
      }
    }
  }
  return { key: "other", label: "其他/未标注" };
}

export type QuadrantKey = "core" | "grow" | "fill" | "trim";

export const QUADRANT_META: Record<QuadrantKey, { label: string; hint: string }> = {
  core: { label: "主力压舱", hint: "保持节奏" },
  grow: { label: "高潜加仓", hint: "建议加时间" },
  fill: { label: "闲时补位", hint: "顺手做" },
  trim: { label: "低效减负", hint: "建议缩减" },
};

export interface ActivityStat extends Breakdown {
  key: string;
  label: string;
  durationShare: number;
  hourly: number | null;
  stableHourly: number | null;
  coinPerHour: number | null;
  regularPerHour: number | null;
  windfallShare: number;
  quadrant: QuadrantKey;
}

export function activityStats(sessions: Session[], threshold: number): ActivityStat[] {
  const groups = new Map<string, { label: string; list: Session[] }>();
  for (const s of sessions) {
    const { key, label } = classifySessionActivity(s);
    const g = groups.get(key) ?? { label, list: [] };
    g.list.push(s);
    groups.set(key, g);
  }
  const totalDur = sessions.reduce((acc, s) => acc + sessionStats(s).duration, 0);
  const overallStableHourly = perHour(breakdown(sessions, threshold).stable, totalDur) ?? 0;

  const raw = [...groups.entries()].map(([key, g]) => {
    const b = breakdown(g.list, threshold);
    return {
      key,
      label: g.label,
      ...b,
      durationShare: totalDur > 0 ? b.duration / totalDur : 0,
      hourly: perHour(b.profit, b.duration),
      stableHourly: perHour(b.stable, b.duration),
      coinPerHour: perHour(b.coin, b.duration),
      regularPerHour: perHour(b.regular, b.duration),
      windfallShare: b.income > 0 ? b.windfall / b.income : 0,
      quadrant: "fill" as QuadrantKey,
    };
  });

  const avgShare = raw.length ? 1 / raw.length : 0;
  return raw
    .map((item) => {
      const highEff = (item.stableHourly ?? -Infinity) >= overallStableHourly;
      const highTime = item.durationShare >= avgShare;
      const quadrant: QuadrantKey = highEff ? (highTime ? "core" : "grow") : highTime ? "trim" : "fill";
      return { ...item, quadrant };
    })
    .sort((a, b) => (b.stableHourly ?? -Infinity) - (a.stableHourly ?? -Infinity));
}

export interface GroupEffStat extends Breakdown {
  key: string;
  label: string;
  hourly: number | null;
  stableHourly: number | null;
  perAccountStableHourly: number | null;
  costRatio: number | null;
}

export function accountCountStats(sessions: Session[], threshold: number): GroupEffStat[] {
  const groups = new Map<string, { label: string; order: number; list: Session[]; accHours: number }>();
  for (const s of sessions) {
    const durH = sessionStats(s).duration / 3_600_000;
    const ah = accountHours(s);
    const avgN = durH > 0 ? Math.max(1, Math.round(ah / durH)) : Math.max(1, s.accounts.length);
    const key = avgN >= 5 ? "5+" : String(avgN);
    const label = avgN >= 5 ? (avgN === 5 ? "5开" : `${avgN}开`) : `${avgN}开`;
    const g = groups.get(key) ?? { label, order: avgN, list: [], accHours: 0 };
    if (avgN > g.order) g.order = avgN;
    g.list.push(s);
    g.accHours += ah;
    groups.set(key, g);
  }
  return [...groups.entries()]
    .sort((a, b) => a[1].order - b[1].order)
    .map(([key, g]) => {
      const b = breakdown(g.list, threshold);
      const stableHourly = perHour(b.stable, b.duration);
      return {
        key,
        label: g.label,
        ...b,
        hourly: perHour(b.profit, b.duration),
        stableHourly,
        perAccountStableHourly: g.accHours > 0 ? b.stable / g.accHours : null,
        costRatio: b.income > 0 ? b.cost / b.income : null,
      };
    });
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function weekdayStats(sessions: Session[], threshold: number): GroupEffStat[] {
  const buckets = new Map<number, Session[]>();
  for (const d of WEEKDAY_ORDER) buckets.set(d, []);
  for (const s of sessions) {
    const wd = new Date(s.startAt).getDay();
    buckets.get(wd)!.push(s);
  }
  return WEEKDAY_ORDER.map((wd) => {
    const list = buckets.get(wd)!;
    const b = breakdown(list, threshold);
    return {
      key: String(wd),
      label: WEEKDAY_NAMES[wd],
      ...b,
      hourly: perHour(b.profit, b.duration),
      stableHourly: perHour(b.stable, b.duration),
      perAccountStableHourly: null,
      costRatio: b.income > 0 ? b.cost / b.income : null,
    };
  });
}

const TIME_SLOTS = [
  { key: "morning", label: "上午 06–12", match: (h: number) => h >= 6 && h < 12 },
  { key: "afternoon", label: "下午 12–18", match: (h: number) => h >= 12 && h < 18 },
  { key: "evening", label: "晚间 18–23", match: (h: number) => h >= 18 && h < 23 },
  { key: "night", label: "深夜 23–06", match: (h: number) => h >= 23 || h < 6 },
];

export function timeSlotStats(sessions: Session[], threshold: number): GroupEffStat[] {
  return TIME_SLOTS.map((slot) => {
    const list = sessions.filter((s) => slot.match(new Date(s.startAt).getHours()));
    const b = breakdown(list, threshold);
    return {
      key: slot.key,
      label: slot.label,
      ...b,
      hourly: perHour(b.profit, b.duration),
      stableHourly: perHour(b.stable, b.duration),
      perAccountStableHourly: null,
      costRatio: b.income > 0 ? b.cost / b.income : null,
    };
  });
}

/** 每小时点卡保本成本 */
export function breakEvenHourly(b: Pick<Breakdown, "cost" | "duration">): number | null {
  return perHour(b.cost, b.duration);
}
