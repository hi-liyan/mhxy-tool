import type { ReactNode } from "react";
import type { Session } from "../types";
import { profitTone } from "./ui";
import { fmtCoin, fmtDuration, fmtSignedCoin, sessionRowTimeText, sessionStats, startOfDay } from "../utils";

/** 场次单行摘要：时间、时长、备注与收支指标（供开刷页最近记录与历史页场次明细复用） */
export function SessionSummaryRow({ session, trailing }: { session: Session; trailing?: ReactNode }) {
  const st = sessionStats(session);
  const crossDay = startOfDay(session.endAt!) !== startOfDay(session.startAt);

  return (
    <>
      <div className="history-row-top">
        <span className={`when ${crossDay ? "cross-day" : ""}`}>{sessionRowTimeText(session)}</span>
        <span className="muted small">{fmtDuration(st.duration)}</span>
        <span className="note">{session.note}</span>
        {trailing}
      </div>
      <div className="history-row-metrics">
        <span className="metric-chip">
          <span className="muted">总收益</span>
          <b className={`num ${st.income < 0 ? "loss" : "gold"}`}>{fmtSignedCoin(st.income)}</b>
        </span>
        <span className="metric-chip">
          <span className="muted">梦幻币</span>
          <b className={`num ${st.coinIncome < 0 ? "loss" : "gold"}`}>{fmtSignedCoin(st.coinIncome)}</b>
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
    </>
  );
}
