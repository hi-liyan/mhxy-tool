/**
 * 主窗口与托盘之间的事件约定。
 */
import type { DB } from "./types";
import { onlineAccounts } from "./sessionTime";
import { fmtCoin, fmtDuration, sessionStats, startOfToday } from "./utils";

export const EV = {
  /** Rust → 主窗口：托盘菜单操作（start / offline） */
  trayAction: "tray-action",
  /** Rust → 主窗口：鼠标悬停托盘图标 */
  trayHover: "tray-hover",
} as const;

export function todayEndedProfit(db: DB): number {
  const t0 = startOfToday();
  return db.sessions.filter((s) => s.endAt !== null && s.startAt >= t0).reduce((sum, s) => sum + sessionStats(s).profit, 0);
}

const signed = (n: number) => (n > 0 ? "+" : "") + fmtCoin(n);

/** 托盘菜单状态行与悬停提示 */
export function trayText(db: DB, now = Date.now()): { status: string; tooltip: string; active: boolean } {
  const active = db.sessions.find((s) => s.endAt === null);
  if (!active) {
    const today = todayEndedProfit(db);
    return { status: "未上线", tooltip: `XuanZhi\n未上线 · 今日净收益 ${signed(today)}`, active: false };
  }
  const st = sessionStats(active, now);
  const online = onlineAccounts(active).length;
  const line = `正在刷 ${fmtDuration(st.duration)} · ${online} 号在线`;
  return { status: line, tooltip: `XuanZhi\n${line}\n本场净收益 ${signed(st.profit)}`, active: true };
}
