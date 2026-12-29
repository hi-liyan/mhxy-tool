import { useState } from "react";
import type { OverlayUnitDamageSummary } from "./zhuaguiCombatSession";

type ChartViewMode = "histogram" | "scatter";

export function ZhuaguiDamageChart({
  unit,
  theme = "dark",
  height = 88,
}: {
  unit: OverlayUnitDamageSummary;
  theme?: "dark" | "light";
  height?: number;
}) {
  const [mode, setMode] = useState<ChartViewMode>("histogram");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const w = 276;
  const padL = 28;
  const padR = 8;
  const padT = 8;
  const padB = 18;
  const innerW = w - padL - padR;
  const innerH = height - padT - padB;

  const hasData = unit.totalHits > 0;

  return (
    <div className={`zg-dmg-chart is-${theme}`} data-tauri-drag-region="false">
      <div className="zg-dmg-chart-head">
        <span className="zg-dmg-chart-meta">
          集中区 <b>{unit.concentratedRange}</b> · P50 <b>{unit.p50}</b> · 范围 {unit.minDamage}~{unit.maxDamage}
        </span>
        <div className="zg-dmg-chart-tabs">
          <button
            type="button"
            className={`zg-dmg-tab ${mode === "histogram" ? "on" : ""}`}
            onClick={() => {
              setMode("histogram");
              setHoverIdx(null);
            }}
          >
            分布
          </button>
          <button
            type="button"
            className={`zg-dmg-tab ${mode === "scatter" ? "on" : ""}`}
            onClick={() => {
              setMode("scatter");
              setHoverIdx(null);
            }}
          >
            轨迹
          </button>
        </div>
      </div>

      {!hasData ? (
        <div className="zg-dmg-chart-empty">暂无伤害数据</div>
      ) : mode === "histogram" ? (
        (() => {
          const bins = unit.histogram;
          const maxCnt = Math.max(1, ...bins.map((b) => b.totalCount));
          const gap = 3;
          const barW = Math.max(6, (innerW - gap * Math.max(0, bins.length - 1)) / Math.max(1, bins.length));
          const hovered = hoverIdx !== null ? bins[hoverIdx] : null;
          return (
            <>
              <svg viewBox={`0 0 ${w} ${height}`} className="zg-dmg-svg" role="img" aria-label="伤害集中分布直方图">
                <line x1={padL} y1={padT + innerH} x2={w - padR} y2={padT + innerH} className="zg-axis-line" />
                <text x={padL - 4} y={padT + 8} textAnchor="end" className="zg-axis-txt">
                  {maxCnt}
                </text>
                <text x={padL - 4} y={padT + innerH} textAnchor="end" className="zg-axis-txt">
                  0
                </text>
                {bins.map((b, i) => {
                  const x = padL + i * (barW + gap);
                  const totalH = (b.totalCount / maxCnt) * innerH;
                  const normalH = (b.normalCount / maxCnt) * innerH;
                  const critH = Math.max(0, totalH - normalH);
                  const yNormal = padT + innerH - normalH;
                  const yCrit = yNormal - critH;
                  return (
                    <g
                      key={b.from}
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                    >
                      <rect x={x} y={padT} width={barW} height={innerH} fill="transparent" />
                      {normalH > 0 && (
                        <rect x={x} y={yNormal} width={barW} height={normalH} rx={1.5} className="zg-bar-normal" />
                      )}
                      {critH > 0 && (
                        <rect x={x} y={yCrit} width={barW} height={critH} rx={1.5} className="zg-bar-crit" />
                      )}
                      {(i === 0 || i === bins.length - 1 || i === Math.floor(bins.length / 2)) && (
                        <text x={x + barW / 2} y={height - 4} textAnchor="middle" className="zg-axis-txt">
                          {b.from >= 1000 ? `${(b.from / 1000).toFixed(1)}k` : b.from}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
              {hovered && (
                <div className="zg-dmg-hover-tip">
                  区间 {hovered.from}~{hovered.to}：共 {hovered.totalCount} 次（普通 {hovered.normalCount} / 暴击{" "}
                  {hovered.critCount}）
                </div>
              )}
            </>
          );
        })()
      ) : (
        (() => {
          const pts = unit.recentPoints;
          const minY = Math.max(0, Math.floor(unit.minDamage * 0.9));
          const maxY = Math.max(minY + 100, Math.ceil(unit.maxDamage * 1.05));
          const toX = (i: number) =>
            pts.length <= 1 ? padL + innerW / 2 : padL + (i / (pts.length - 1)) * innerW;
          const toY = (val: number) => padT + innerH - ((val - minY) / (maxY - minY)) * innerH;
          const y25 = toY(unit.p25);
          const y75 = toY(unit.p75);
          const y50 = toY(unit.p50);
          const polyPoints = pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.damage).toFixed(1)}`).join(" ");
          const hovered = hoverIdx !== null ? pts[hoverIdx] : null;
          return (
            <>
              <svg viewBox={`0 0 ${w} ${height}`} className="zg-dmg-svg" role="img" aria-label="阶段伤害波动与集中带">
                {/* P25~P75 伤害集中带 */}
                <rect
                  x={padL}
                  y={Math.min(y25, y75)}
                  width={innerW}
                  height={Math.max(2, Math.abs(y25 - y75))}
                  className="zg-band-iqr"
                />
                <line x1={padL} y1={y50} x2={w - padR} y2={y50} className="zg-line-median" />
                <text x={padL - 4} y={padT + 8} textAnchor="end" className="zg-axis-txt">
                  {maxY >= 1000 ? `${(maxY / 1000).toFixed(1)}k` : maxY}
                </text>
                <text x={padL - 4} y={padT + innerH} textAnchor="end" className="zg-axis-txt">
                  {minY >= 1000 ? `${(minY / 1000).toFixed(1)}k` : minY}
                </text>
                {pts.length >= 2 && <polyline points={polyPoints} fill="none" className="zg-line-trend" />}
                {pts.map((p, i) => (
                  <circle
                    key={p.idx}
                    cx={toX(i)}
                    cy={toY(p.damage)}
                    r={p.isCrit ? 3.1 : 2.3}
                    className={p.isCrit ? "zg-dot-crit" : "zg-dot-normal"}
                    onMouseEnter={() => setHoverIdx(i)}
                    onMouseLeave={() => setHoverIdx(null)}
                  />
                ))}
                <text x={padL} y={height - 4} textAnchor="start" className="zg-axis-txt">
                  #1
                </text>
                <text x={w - padR} y={height - 4} textAnchor="end" className="zg-axis-txt">
                  #{pts.length}
                </text>
              </svg>
              {hovered && (
                <div className="zg-dmg-hover-tip">
                  第 {hovered.idx} 次：{hovered.damage}
                  {hovered.isCrit ? "（暴击）" : ""} ·{" "}
                  {hovered.hitKind === "primary" ? "点选" : hovered.hitKind === "splash" ? "副秒" : "常规"}
                  {hovered.skillName ? ` · ${hovered.skillName}` : ""}
                </div>
              )}
            </>
          );
        })()
      )}
    </div>
  );
}
