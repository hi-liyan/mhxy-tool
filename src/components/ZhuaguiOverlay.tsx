import { useEffect, useMemo, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { zhuagui } from "../storage";
import { SegmentedControl, type SegOption } from "./ui";
import {
  EMPTY_PET_STATS_FILE,
  computePetBucketSummary,
  type PetStatsRecord,
  type RejectReason,
} from "./zhuaguiCombat";
import {
  DEFAULT_MOON_MAPS,
  GHOST_ARCHETYPES,
  ZHUAGUI_MAPS,
  getEyeAdvice,
  rankGhostTasks,
  type GhostKind,
} from "./zhuaguiData";
import { ZhuaguiMapCanvas } from "./ZhuaguiMapCanvas";
import {
  ZHUAGUI_EV,
  formatDuration,
  saveZhuaguiOverlaySize,
  type ZhuaguiOverlayPayload,
} from "./zhuaguiSync";

const EMPTY_PAYLOAD: ZhuaguiOverlayPayload = {
  smallGhost: null,
  bigGhost: null,
  moonMaps: [...DEFAULT_MOON_MAPS],
  watching: false,
  sharing: false,
  canToggleCapture: false,
  hourCount: 0,
  hourEyes: 0,
  lastEntry: null,
  statusText: "等待主窗推送或手动录入…",
  petStats: EMPTY_PET_STATS_FILE,
};

type StatDimTab = "char" | "pet" | "quality";

const STAT_DIM_OPTIONS: SegOption<StatDimTab>[] = [
  { key: "char", label: "角色" },
  { key: "pet", label: "召唤兽" },
  { key: "quality", label: "可信度" },
];

const REJECT_REASON_LABEL: Record<RejectReason, string> = {
  low_conf: "低置信度",
  ambiguous_margin: "间隔不足",
  duplicate_name: "重名冲突",
  occluded: "动画遮挡",
  conflict_type: "类型冲突",
  outlier_dropped: "离群噪点",
};

function summarizeUnit(unit: PetStatsRecord) {
  let accepted = 0;
  let rejected = 0;
  let maxNormal = 0;
  let maxCrit = 0;
  let p50Weighted = 0;
  let p50Weight = 0;
  let expWeighted = 0;
  let expWeight = 0;
  let cvWeighted = 0;
  let cvWeight = 0;
  const reasons: Partial<Record<RejectReason, number>> = {};

  for (const b of Object.values(unit.buckets)) {
    const s = computePetBucketSummary(b);
    accepted += s.accepted;
    rejected += s.rejected;
    if (s.normalMax > maxNormal) maxNormal = s.normalMax;
    if (s.critMax > maxCrit) maxCrit = s.critMax;
    if (s.samples > 0) {
      p50Weighted += s.normalP50 * s.samples;
      p50Weight += s.samples;
      expWeighted += s.expectedPerRound * s.samples;
      expWeight += s.samples;
      cvWeighted += s.cv * s.samples;
      cvWeight += s.samples;
    }
    for (const [k, v] of Object.entries(b.rejectReasons)) {
      const rk = k as RejectReason;
      reasons[rk] = (reasons[rk] ?? 0) + (v ?? 0);
    }
  }
  const total = accepted + rejected;
  return {
    unit,
    accepted,
    rejected,
    coveragePct: total > 0 ? Math.round((accepted / total) * 100) : 100,
    p50: p50Weight > 0 ? Math.round(p50Weighted / p50Weight) : 0,
    exp: expWeight > 0 ? Math.round(expWeighted / expWeight) : 0,
    cv: cvWeight > 0 ? Number((cvWeighted / cvWeight).toFixed(2)) : 0,
    maxNormal,
    maxCrit,
    reasons,
  };
}

/**
 * 独立置顶抓鬼悬浮窗（label: "zhuagui-pad"）。
 * 抓鬼任务区严格单页从上到下纵向堆叠，不使用 Tab 切换；
 * 下方「伤害统计」区域支持多 Tab 切换查看角色、召唤兽与可信度维度。
 */
export function ZhuaguiOverlay() {
  const [payload, setPayload] = useState<ZhuaguiOverlayPayload>(EMPTY_PAYLOAD);
  const [statTab, setStatTab] = useState<StatDimTab>("pet");

  useEffect(() => {
    if (!zhuagui.available) return;
    const unlisten = listen<ZhuaguiOverlayPayload>(ZHUAGUI_EV.stateUpdated, (ev) => {
      setPayload(ev.payload);
    });
    void emitTo("main", ZHUAGUI_EV.overlayReady, null).catch(() => {});
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    const onResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        saveZhuaguiOverlaySize(window.innerWidth, window.innerHeight);
      }, 200);
    };
    window.addEventListener("resize", onResize);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const ranked = useMemo(
    () => rankGhostTasks(payload.smallGhost, payload.bigGhost, payload.moonMaps),
    [payload.smallGhost, payload.bigGhost, payload.moonMaps],
  );

  const unitSummaries = useMemo(() => {
    const units = Object.values(payload.petStats?.units ?? {});
    return units.map(summarizeUnit).sort((a, b) => b.exp - a.exp);
  }, [payload.petStats]);

  const charSummaries = useMemo(() => unitSummaries.filter((u) => u.unit.role === "char"), [unitSummaries]);
  const petSummaries = useMemo(() => unitSummaries.filter((u) => u.unit.role === "pet"), [unitSummaries]);

  const qualityTotals = useMemo(() => {
    let accepted = 0;
    let rejected = 0;
    const reasons: Partial<Record<RejectReason, number>> = {};
    for (const u of unitSummaries) {
      accepted += u.accepted;
      rejected += u.rejected;
      for (const [k, v] of Object.entries(u.reasons)) {
        const rk = k as RejectReason;
        reasons[rk] = (reasons[rk] ?? 0) + (v ?? 0);
      }
    }
    const total = accepted + rejected;
    return {
      accepted,
      rejected,
      coveragePct: total > 0 ? Math.round((accepted / total) * 100) : 100,
      reasons: Object.entries(reasons)
        .filter(([, v]) => (v ?? 0) > 0)
        .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)) as [RejectReason, number][],
    };
  }, [unitSummaries]);

  const isActive = payload.sharing || payload.watching;

  function handleMarkEye(kind: GhostKind) {
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.markEye, kind);
    }
  }

  function handleMarkDone(kind: GhostKind) {
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.markDone, kind);
    }
  }

  function handleToggleCapture() {
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.toggleCapture, null);
    }
  }

  function handleOpenMain() {
    void zhuagui.showMainFromOverlay();
  }

  function handleClose() {
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.overlayClosed, null);
      void zhuagui.closeOverlay();
    }
  }

  return (
    <div className="zg-pad-root" data-tauri-drag-region="deep">
      <div className="zg-pad-head">
        <span className="zg-pad-status" title={payload.sharing ? "实时共享中" : payload.watching ? "目录监听中" : "待命"}>
          <span className={isActive ? "cixin-watch-dot on" : "cixin-watch-dot"} />
          <span>{payload.sharing ? "共享" : payload.watching ? "监听" : "待命"}</span>
        </span>
        {(isActive || payload.canToggleCapture) && (
          <button
            type="button"
            className="quick-pad-btn"
            data-tauri-drag-region="false"
            onClick={handleToggleCapture}
            title={isActive ? "停止识别" : "恢复识别"}
          >
            {isActive ? "停" : "启"}
          </button>
        )}
        <span className="zg-pad-metric">本时 {payload.hourCount} 只 · 眼 {payload.hourEyes}</span>
        <button type="button" className="quick-pad-btn" data-tauri-drag-region="false" onClick={handleOpenMain} title="打开主窗口">
          主窗
        </button>
        <button type="button" className="quick-pad-btn" data-tauri-drag-region="false" onClick={handleClose} title="关闭悬浮窗">
          ×
        </button>
      </div>

      {ranked.length === 2 && (
        <div className="zg-pad-recommend" data-tauri-drag-region="false">
          先①{ranked[0].task.kind === "small" ? "小鬼" : "大鬼"}({ZHUAGUI_MAPS[ranked[0].task.mapId].name}·{ranked[0].reason}) → 再②
          {ranked[1].task.kind === "small" ? "小鬼" : "大鬼"}
        </div>
      )}

      <div className="zg-pad-scroll" data-tauri-drag-region="false">
        {ranked.length === 0 ? (
          <div className="zg-pad-empty">
            <div className="zg-pad-empty-title">暂无进行中的抓鬼任务</div>
            <div className="zg-pad-empty-sub">{payload.statusText}</div>
          </div>
        ) : (
          ranked.map((item) => {
            const { task, rank, reason } = item;
            const map = ZHUAGUI_MAPS[task.mapId];
            const arch = GHOST_ARCHETYPES[task.archetype];
            const kindText = task.kind === "small" ? "小鬼" : "大鬼";
            return (
              <section
                key={task.kind}
                className={`zg-pad-card ${rank === 1 ? "is-top" : ""} ${task.archetype === "variant" ? "is-variant" : ""}`}
              >
                <div className="zg-pad-card-head">
                  <span className="zg-pad-rank">
                    {rank === 1 ? "① 推荐先抓" : "② 其次前往"} · {kindText} · 第{task.round}环
                  </span>
                  <span className={`zg-badge ${task.usedEye ? "exact" : "range"}`}>
                    {task.usedEye ? "已开眼" : "±50范围"}
                  </span>
                </div>

                <div className="zg-pad-card-loc">
                  <strong>
                    {map.name} ({task.x}, {task.y})
                  </strong>
                  <span className={`zg-arch-tag tone-${arch.tone}`}>{arch.short}</span>
                </div>

                <ZhuaguiMapCanvas map={map} x={task.x} y={task.y} mode={task.usedEye ? "exact" : "range"} compact />

                <div className="zg-pad-tip">
                  <b>打法：</b>
                  {arch.strategy}
                </div>
                <div className="zg-pad-tip muted">
                  <b>{rank === 1 ? "建议" : "路线"}：</b>
                  {rank === 1 ? getEyeAdvice(task) : `${reason} · ${map.routeHint}`}
                </div>

                <div className="zg-pad-actions">
                  {!task.usedEye && (
                    <button type="button" className="zg-mini-btn" onClick={() => handleMarkEye(task.kind)}>
                      标为已开眼
                    </button>
                  )}
                  <button type="button" className="zg-mini-btn primary" onClick={() => handleMarkDone(task.kind)}>
                    ✓ 已抓
                  </button>
                </div>
              </section>
            );
          })
        )}

        {/* 抓鬼卡片下方：角色 / 召唤兽伤害统计（多 Tab 不同维度） */}
        <section className="zg-pad-stats">
          <div className="zg-pad-stats-head">
            <span className="zg-pad-stats-title">伤害统计</span>
            <SegmentedControl
              layoutId="zg-pad-stat-tab"
              options={STAT_DIM_OPTIONS}
              value={statTab}
              onChange={setStatTab}
              className="zg-pad-seg"
            />
          </div>

          {statTab === "char" &&
            (charSummaries.length === 0 ? (
              <div className="zg-pad-stats-empty">暂无角色伤害样本（仅统计通过防串台门控的高置信度数据）</div>
            ) : (
              <div className="zg-pad-stat-list">
                {charSummaries.map((u) => (
                  <div key={u.unit.petId} className="zg-pad-stat-row">
                    <span className="zg-pad-stat-name">{u.unit.displayName}</span>
                    <span className="zg-pad-stat-val">
                      均{u.p50} · 顶{u.maxCrit || u.maxNormal}
                    </span>
                    <span className="zg-pad-stat-cov">
                      {u.accepted}/{u.accepted + u.rejected} ({u.coveragePct}%)
                    </span>
                  </div>
                ))}
              </div>
            ))}

          {statTab === "pet" &&
            (petSummaries.length === 0 ? (
              <div className="zg-pad-stats-empty">暂无召唤兽伤害样本（数据积累后显示上限、期望与波动）</div>
            ) : (
              <div className="zg-pad-stat-list">
                {petSummaries.map((u) => (
                  <div key={u.unit.petId} className="zg-pad-stat-row">
                    <span className="zg-pad-stat-name">{u.unit.displayName}</span>
                    <span className="zg-pad-stat-val">
                      E{u.exp} · 顶{u.maxCrit || u.maxNormal} · CV{u.cv}
                    </span>
                    <span className="zg-pad-stat-cov">{u.coveragePct}%</span>
                  </div>
                ))}
              </div>
            ))}

          {statTab === "quality" && (
            <div className="zg-pad-quality">
              <div className="zg-pad-stat-row">
                <span className="zg-pad-stat-name">总归属质量</span>
                <span className="zg-pad-stat-val">
                  成{qualityTotals.accepted} / 拒{qualityTotals.rejected}
                </span>
                <span className="zg-pad-stat-cov">{qualityTotals.coveragePct}%</span>
              </div>
              {qualityTotals.reasons.length === 0 ? (
                <div className="zg-pad-stats-empty">暂无拒识记录（低置信度/重名/类型冲突会单独落盘不串台）</div>
              ) : (
                <div className="zg-pad-reason-chips">
                  {qualityTotals.reasons.map(([rk, count]) => (
                    <span key={rk} className="zg-pad-reason-chip">
                      {REJECT_REASON_LABEL[rk] ?? rk} {count}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <div className="zg-pad-foot" data-tauri-drag-region="false">
        {payload.lastEntry ? (
          <span>
            最近：{payload.lastEntry.kind === "small" ? "小鬼" : "大鬼"}·{ZHUAGUI_MAPS[payload.lastEntry.mapId]?.name ?? payload.lastEntry.mapId}·
            {GHOST_ARCHETYPES[payload.lastEntry.archetype]?.name ?? "未知"}({formatDuration(payload.lastEntry.durationSec)})
          </span>
        ) : (
          <span>{payload.statusText}</span>
        )}
      </div>
    </div>
  );
}
