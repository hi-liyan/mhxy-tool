import type { DB, Drop, Item, ItemPriceRecord, Session } from "./types";
import { accountHours, sessionDuration } from "./sessionTime";

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const WAN = 10_000;
const YI = 100_000_000;

/** 保留 digits 位小数并去掉小数部分末尾的 0（整数不受影响：4130 不能变成 413） */
function trimNum(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/** 梦幻币友好显示：1234万 / 1.23亿 */
export function fmtCoin(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 && Math.round(a) > 0 ? "-" : "";
  if (a >= YI) return sign + trimNum(a / YI, 2) + "亿";
  if (a >= WAN) return sign + trimNum(a / WAN, a >= 1_000 * WAN ? 0 : 1) + "万";
  return sign + Math.round(a).toString();
}

/** 带正负号的梦幻币显示 */
export function fmtSignedCoin(n: number): string {
  if (n > 0 && Math.round(n) > 0) return `+${fmtCoin(n)}`;
  return fmtCoin(n);
}

/** 原始梦幻币 → "万" 输入框的值 */
export function toWan(n: number): string {
  return trimNum(n / WAN, 4);
}

/** "万" 输入框的值 → 原始梦幻币，非法返回 null */
export function fromWan(s: string): number | null {
  const v = parseFloat(s);
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v * WAN);
}

/** 允许负值的 "万" 输入框 → 原始梦幻币（用于梦幻币支出的负值记录） */
export function fromSignedWan(s: string): number | null {
  const v = parseFloat(s);
  if (!Number.isFinite(v)) return null;
  return Math.round(v * WAN);
}

/** 1 元 = n 梦幻币 → 单价（元/万两）输入框的值 */
export function toUnitPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return trimNum(WAN / n, 4);
}

/** 单价（元/万两）输入框的值 → 1 元 = 多少梦幻币，非法返回 null */
export function fromUnitPrice(s: string): number | null {
  const v = parseFloat(s);
  if (!Number.isFinite(v) || v <= 0) return null;
  const coins = Math.round(WAN / v);
  return coins > 0 ? coins : null;
}

export function fmtPoints(n: number): string {
  return trimNum(n, 1);
}

/** 计时器格式 H:MM:SS */
export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** 时长文字 2小时15分 */
export function fmtDuration(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}分钟`;
  return m === 0 ? `${h}小时` : `${h}小时${m}分`;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function fmtDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 日期 11/18 */
export function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 场次单行时间：同一天只显示 HH:mm–HH:mm，跨天标明次日或结束日期 */
export function sessionRowTimeText(s: { startAt: number; endAt: number | null }): string {
  const endAt = s.endAt!;
  const startDay = startOfDay(s.startAt);
  const endDay = startOfDay(endAt);
  const diffDays = Math.round((endDay - startDay) / 86_400_000);
  if (diffDays <= 0) return `${fmtTime(s.startAt)}–${fmtTime(endAt)}`;
  if (diffDays === 1) return `${fmtTime(s.startAt)}–次日 ${fmtTime(endAt)}`;
  return `${fmtTime(s.startAt)}–${fmtDate(endAt)} ${fmtTime(endAt)}`;
}

/** 用于 <input type="datetime-local"> */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(s: string): number | null {
  const t = new Date(s).getTime();
  return Number.isFinite(t) ? t : null;
}

export function stampNow(): string {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 本地日期键 YYYY-MM-DD */
export function toDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** 智能日期标签：今天 / 昨天 / 前天 / 11/25 周三 */
export function fmtDayLabel(ms: number, now = Date.now()): { title: string; sub: string } {
  const day = new Date(ms);
  const today = new Date(now);
  const d0 = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const diff = Math.round((t0 - d0) / 86_400_000);
  const dateStr = day.getFullYear() === today.getFullYear() ? fmtDate(ms) : `${day.getFullYear()}/${fmtDate(ms)}`;
  const week = WEEKDAYS[day.getDay()];
  if (diff === 0) return { title: "今天", sub: `${dateStr} ${week}` };
  if (diff === 1) return { title: "昨天", sub: `${dateStr} ${week}` };
  if (diff === 2) return { title: "前天", sub: `${dateStr} ${week}` };
  return { title: dateStr, sub: week };
}

// ---------- 场次计算 ----------

export { sessionDuration } from "./sessionTime";

/** 按各号在线时长自动计算的点卡消耗 */
export function autoPoints(s: Session, now = Date.now()): number {
  return accountHours(s, now) * s.pointsPerHour;
}

export function sessionPoints(s: Session, now = Date.now()): number {
  return s.pointsOverride ?? autoPoints(s, now);
}

/** 每个物品累计获得的数量 */
export function itemCounts(sessions: Session[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of sessions) for (const d of s.drops) if (d.kind === "item") m.set(d.itemId, (m.get(d.itemId) ?? 0) + d.qty);
  return m;
}

export function dropValue(d: Drop): number {
  return d.kind === "coin" ? d.coins : d.qty * d.unitValue;
}

export interface SessionStats {
  duration: number;
  points: number;
  cost: number;
  coinIncome: number;
  itemIncome: number;
  income: number;
  profit: number;
}

export function sessionStats(s: Session, now = Date.now()): SessionStats {
  const points = sessionPoints(s, now);
  const cost = points * s.coinPerPoint;
  let coinIncome = 0;
  let itemIncome = 0;
  for (const d of s.drops) {
    if (d.kind === "coin") coinIncome += d.coins;
    else itemIncome += d.qty * d.unitValue;
  }
  const income = coinIncome + itemIncome;
  return {
    duration: sessionDuration(s, now),
    points,
    cost,
    coinIncome,
    itemIncome,
    income,
    profit: income - cost,
  };
}

export function sumStats(list: SessionStats[]): SessionStats {
  const acc: SessionStats = { duration: 0, points: 0, cost: 0, coinIncome: 0, itemIncome: 0, income: 0, profit: 0 };
  for (const s of list) {
    acc.duration += s.duration;
    acc.points += s.points;
    acc.cost += s.cost;
    acc.coinIncome += s.coinIncome;
    acc.itemIncome += s.itemIncome;
    acc.income += s.income;
    acc.profit += s.profit;
  }
  return acc;
}

export interface SessionDayGroup {
  day: number;
  label: ReturnType<typeof fmtDayLabel>;
  sessions: Session[];
  stats: SessionStats;
}

/** 按本地自然日将场次分组（按日期和开始时间倒序） */
export function groupSessionsByDay(sessions: Session[], now = Date.now()): SessionDayGroup[] {
  const sorted = [...sessions].sort((a, b) => b.startAt - a.startAt);
  const groups: SessionDayGroup[] = [];
  for (const s of sorted) {
    const day = startOfDay(s.startAt);
    let g = groups[groups.length - 1];
    if (!g || g.day !== day) {
      g = { day, label: fmtDayLabel(s.startAt, now), sessions: [], stats: sumStats([]) };
      groups.push(g);
    }
    g.sessions.push(s);
  }
  for (const g of groups) {
    g.stats = sumStats(g.sessions.map((s) => sessionStats(s, now)));
  }
  return groups;
}

// ---------- 图片 ----------

/** 把图片缩放到 max 像素内并转成 PNG dataURL，避免数据文件过大 */
export function resizeImage(file: Blob, max = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("无法处理图片"));
        return;
      }
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片读取失败"));
    };
    img.src = url;
  });
}

// ---------- 时间输入（datetime-local 只精确到分钟） ----------

const MINUTE = 60_000;
const minuteOf = (ms: number) => Math.floor(ms / MINUTE);

/** 输入的下线时间：与上线同一分钟视为合法（夹到上线时刻）；早于上线所在分钟返回 null */
export function resolveEnd(start: number, end: number): number | null {
  if (minuteOf(end) < minuteOf(start)) return null;
  return Math.max(end, start);
}

/** 输入的上线时间：与下线同一分钟视为合法（夹到下线时刻）；晚于下线所在分钟返回 null */
export function resolveStart(start: number, end: number): number | null {
  if (minuteOf(start) > minuteOf(end)) return null;
  return Math.min(start, end);
}

/** 记录物品改价历史（系统物品与自定义物品通用） */
export function recordItemPriceChange(
  db: DB,
  params: {
    itemId: string;
    itemName: string;
    oldValue?: number | null;
    newValue: number;
    note?: string;
    time?: number;
  },
) {
  const time = params.time ?? Date.now();
  const trimmedNote = params.note?.trim();
  const note = trimmedNote ? trimmedNote.slice(0, 500) : undefined;
  const prev = params.oldValue ?? 0;
  const hasHistory = db.itemPriceHistory.some((r) => r.itemId === params.itemId);
  // 未改价且无备注时：首次为 0 不记录，已有记录也不重复记录
  if (prev === params.newValue && !note && (prev === 0 || hasHistory)) {
    return;
  }
  const record: ItemPriceRecord = {
    id: uid(),
    itemId: params.itemId,
    itemName: params.itemName,
    newValue: params.newValue,
    changedAt: time,
  };
  if (prev > 0) record.oldValue = prev;
  if (note) record.note = note;
  db.itemPriceHistory.unshift(record);
}

/** 更新物品单价并记录时间、价格与备注，便于查看价格变化趋势 */
export function applyItemPrice(db: DB, item: Item, price: number, note?: string, time = Date.now()) {
  const prev = item.value;
  item.value = price;
  recordItemPriceChange(db, {
    itemId: item.id,
    itemName: item.name,
    oldValue: prev,
    newValue: price,
    note,
    time,
  });
}
