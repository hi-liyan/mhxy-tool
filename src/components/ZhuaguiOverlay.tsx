import { useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { zhuagui } from "../storage";
import { ZhuaguiDamageChart } from "./ZhuaguiDamageChart";
import {
  DEFAULT_FLAG_MAPS,
  DEFAULT_MOON_MAPS,
  GHOST_ARCHETYPES,
  ZHUAGUI_MAPS,
  getGhostLore,
  getQuickPickArchetypes,
  rankGhostTasks,
  type GhostArchetypeId,
  type GhostKind,
} from "./zhuaguiData";
import { ZhuaguiMapCanvas } from "./ZhuaguiMapCanvas";
import {
  ZHUAGUI_EV,
  ZHUAGUI_OVERLAY_PILL_SIZE,
  ZHUAGUI_OVERLAY_PILL_WIDE_SIZE,
  formatDuration,
  loadSavedZhuaguiOverlaySize,
  saveZhuaguiOverlaySize,
  type ZhuaguiOverlayPayload,
} from "./zhuaguiSync";

const EMPTY_PAYLOAD: ZhuaguiOverlayPayload = {
  smallGhost: null,
  bigGhost: null,
  flagMaps: [...DEFAULT_FLAG_MAPS],
  moonMaps: [...DEFAULT_MOON_MAPS],
  sharing: false,
  canToggleCapture: false,
  hourCount: 0,
  lastEntry: null,
  statusText: "待命",
};

type UnitFilter = "all" | "char" | "pet";

/**
 * 独立置顶抓鬼悬浮窗（label: "zhuagui-pad"）。
 * - 未开启伤害统计且无任务时自动收束为迷你悬浮胶囊；
 * - 开启伤害统计后，在透明单窗壳底部粘连展开独立的玄墨琉璃伤害统计面板，零多窗拖拽撕裂。
 */
export function ZhuaguiOverlay() {
  const [payload, setPayload] = useState<ZhuaguiOverlayPayload>(EMPTY_PAYLOAD);
  const [viewportH, setViewportH] = useState(() => window.innerHeight || 368);
  const [viewportW, setViewportW] = useState(() => window.innerWidth || 320);
  const [pickOpenKind, setPickOpenKind] = useState<GhostKind | null>(null);
  const [unitFilter, setUnitFilter] = useState<UnitFilter>("all");
  const [expandedUnitId, setExpandedUnitId] = useState<string | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const isExpandedRef = useRef(false);
  const lastSizeKeyRef = useRef("");
  const suppressSaveUntilRef = useRef(0);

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

  const ranked = useMemo(
    () => rankGhostTasks(payload.smallGhost, payload.bigGhost, payload.moonMaps, payload.flagMaps),
    [payload.smallGhost, payload.bigGhost, payload.moonMaps, payload.flagMaps],
  );

  const combatStats = payload.combatStats;
  const hasDamageDock = Boolean(combatStats?.enabled);
  const hasTasks = ranked.length > 0;
  const isExpanded = hasTasks || hasDamageDock;
  isExpandedRef.current = isExpanded;
  const isActive = payload.sharing;
  const showToggleBtn = isActive || payload.canToggleCapture;
  const showFoot = hasTasks && payload.lastEntry !== null;

  const filteredUnits = useMemo(() => {
    const units = combatStats?.units ?? [];
    if (unitFilter === "all") return units;
    return units.filter((u) => u.role === unitFilter);
  }, [combatStats?.units, unitFilter]);

  const activeExpandedUnit = useMemo(
    () => filteredUnits.find((u) => u.unitId === expandedUnitId) ?? null,
    [expandedUnitId, filteredUnits],
  );

  const estimatedDockHeight = useMemo(() => {
    if (!hasDamageDock) return 0;
    if (dockCollapsed) return 38;
    const hasRounds = Boolean(
      combatStats && (combatStats.rounds.totalBattles > 0 || combatStats.rounds.activeBattleRound !== null),
    );
    const roundStripH = hasRounds ? 30 : filteredUnits.length === 0 ? 28 : 0;
    const rows = Math.min(6, filteredUnits.length);
    const detailH = activeExpandedUnit ? 176 : 0;
    return Math.min(368, 40 + roundStripH + rows * 34 + detailH);
  }, [activeExpandedUnit, combatStats, dockCollapsed, filteredUnits.length, hasDamageDock]);

  // 在待命胶囊、地图面板与底部粘连统计窗之间自动切换真实窗口尺寸
  useEffect(() => {
    if (!zhuagui.available) return;
    const target = !isExpanded
      ? showToggleBtn
        ? ZHUAGUI_OVERLAY_PILL_WIDE_SIZE
        : ZHUAGUI_OVERLAY_PILL_SIZE
      : (() => {
          const saved = loadSavedZhuaguiOverlaySize();
          const minW = hasDamageDock ? Math.max(saved.width, 336) : saved.width;
          if (!hasTasks && hasDamageDock) {
            return {
              width: minW,
              height: dockCollapsed ? 90 : Math.max(126, Math.min(480, 52 + estimatedDockHeight)),
            };
          }
          const baseMinH = ranked.length === 2 ? 440 : 320;
          const wantedH = baseMinH + (hasDamageDock ? estimatedDockHeight : 0);
          return {
            width: minW,
            height: Math.max(saved.height, Math.min(760, wantedH)),
          };
        })();
    const key = `${hasTasks ? ranked.length : 0}:${hasDamageDock ? (dockCollapsed ? 1 : 2) : 0}:${target.width}x${target.height}`;
    if (key === lastSizeKeyRef.current) return;
    lastSizeKeyRef.current = key;
    suppressSaveUntilRef.current = Date.now() + 450;
    void zhuagui.resizeOverlay(target).catch(() => {});
  }, [dockCollapsed, estimatedDockHeight, hasDamageDock, hasTasks, isExpanded, ranked.length, showToggleBtn]);

  // 仅在展开态且非程序自动调尺寸期间，持久化用户手动调整的面板尺寸
  useEffect(() => {
    let timer: number | null = null;
    const onResize = () => {
      setViewportH(window.innerHeight || 368);
      setViewportW(window.innerWidth || 320);
      if (!isExpandedRef.current || Date.now() < suppressSaveUntilRef.current) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (isExpandedRef.current && Date.now() >= suppressSaveUntilRef.current) {
          saveZhuaguiOverlaySize(window.innerWidth, window.innerHeight);
        }
      }, 220);
    };
    window.addEventListener("resize", onResize);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const mapMaxHeight = useMemo(() => {
    if (!hasTasks) return 0;
    const charsPerLine = Math.max(16, Math.floor((viewportW - 32) / 11));
    const headH = 38;
    const bodyPad = 14;
    const footH = showFoot ? 20 : 0;
    const dockReserve = hasDamageDock ? estimatedDockHeight + 6 : 0;
    const panesChrome = ranked.reduce((sum, item, idx) => {
      const hasLore = item.task.archetype === "unknown" && Boolean(item.task.ghostName);
      const infoText =
        item.task.archetype !== "unknown"
          ? GHOST_ARCHETYPES[item.task.archetype].strategy +
            (item.task.ghostTitle ? ` · ${item.task.ghostTitle}` : "")
          : hasLore
            ? `${item.task.ghostTitle ?? item.task.ghostName} · ${getGhostLore(item.task.ghostName, item.task.kind)?.summary ?? ""}`
            : "";
      const stratH = infoText ? Math.ceil(infoText.length / charsPerLine) * 15 + 12 : 0;
      const pickerH = pickOpenKind === item.task.kind ? (item.task.kind === "small" ? 56 : 34) : 0;
      return sum + 32 + pickerH + stratH + (idx > 0 ? 8 : 0);
    }, 0);
    const usable = Math.max(88, viewportH - headH - bodyPad - footH - dockReserve - panesChrome);
    return ranked.length === 2 ? Math.floor(usable / 2) : usable;
  }, [estimatedDockHeight, hasDamageDock, hasTasks, pickOpenKind, ranked, showFoot, viewportH, viewportW]);

  function handleMarkDone(kind: GhostKind) {
    setPickOpenKind(null);
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.markDone, kind);
    }
  }

  function handlePickArchetype(kind: GhostKind, archetype: GhostArchetypeId) {
    setPickOpenKind(null);
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.setArchetype, { kind, archetype });
    }
  }

  function handleTogglePrecision(kind: GhostKind) {
    if (zhuagui.available) {
      void emitTo("main", ZHUAGUI_EV.togglePrecision, kind);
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

  const mainShellClass = hasDamageDock
    ? `zg-pad-main-card ${hasTasks ? "is-expanded" : "is-pill-bar"}`
    : "zg-pad-main-flat";

  return (
    <div
      className={`zg-pad-root ${hasDamageDock ? "has-dock" : isExpanded ? "is-expanded" : "is-pill"}`}
      data-tauri-drag-region="deep"
    >
      <div className={mainShellClass} data-tauri-drag-region="deep">
        <header className="zg-pad-head">
          <span className="zg-pad-status" title={payload.sharing ? "实时共享中" : "待命"}>
            <span className={isActive ? "cixin-watch-dot on" : "cixin-watch-dot zg-idle-dot"} />
            <span>{payload.sharing ? "共享" : "待命"}</span>
          </span>
          {showToggleBtn && (
            <button
              type="button"
              className="zg-dark-btn"
              data-tauri-drag-region="false"
              onClick={handleToggleCapture}
              title={isActive ? "停止识别" : "恢复识别"}
            >
              {isActive ? "停" : "启"}
            </button>
          )}
          <span className="zg-pad-sep" aria-hidden="true" />
          <span className="zg-pad-metric">本时 {payload.hourCount} 只</span>
          <button type="button" className="zg-dark-btn" data-tauri-drag-region="false" onClick={handleOpenMain} title="打开主窗口">
            主窗
          </button>
          <button type="button" className="zg-dark-btn icon" data-tauri-drag-region="false" onClick={handleClose} title="关闭悬浮窗">
            ×
          </button>
        </header>

        {hasTasks && (
          <main className="zg-pad-body" data-tauri-drag-region="false">
            {ranked.map((item) => {
              const { task, rank } = item;
              const map = ZHUAGUI_MAPS[task.mapId];
              const arch = GHOST_ARCHETYPES[task.archetype];
              const lore = getGhostLore(task.ghostName, task.kind);
              const kindText = task.kind === "small" ? "小鬼" : "大鬼";
              const showPicker = pickOpenKind === task.kind;
              return (
                <section
                  key={task.kind}
                  className={`zg-pad-map-pane ${rank === 1 && ranked.length === 2 ? "is-top" : ""} ${arch.isVariant ? "is-variant" : ""}`}
                >
                  <div className="zg-pad-pane-bar">
                    <span className="zg-pad-pane-title">
                      {ranked.length === 2 ? (rank === 1 ? "① " : "② ") : ""}
                      <b>{map.name}</b> ({task.x},{task.y})
                      {task.ghostTitle ? (
                        <b className="zg-pad-ghost-title" title={task.ghostTitle}>
                          {task.ghostTitle}
                        </b>
                      ) : (
                        <span className="zg-pad-pane-meta"> · 名号未识</span>
                      )}
                      <span className="zg-pad-pane-meta">
                        {kindText}
                        {task.round !== null ? `·${task.round}环` : ""}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={`zg-dark-arch ${task.coordRefined ? "tone-accent" : ""}`}
                      onClick={() => handleTogglePrecision(task.kind)}
                      title="点击切换「精确点位 / ±50 范围」"
                    >
                      {task.coordRefined ? "点位" : "±50"}
                    </button>
                    <button
                      type="button"
                      className={`zg-dark-arch tone-${arch.tone}`}
                      onClick={() => setPickOpenKind(showPicker ? null : task.kind)}
                      title="点击切换主怪造型"
                    >
                      {arch.name}
                    </button>
                    <button
                      type="button"
                      className="zg-dark-btn done"
                      onClick={() => handleMarkDone(task.kind)}
                      title="标记已抓"
                    >
                      ✓
                    </button>
                  </div>

                  {showPicker && (
                    <div className="zg-pad-arch-picker">
                      {getQuickPickArchetypes(task.kind).map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          className={`zg-dark-pill ${task.archetype === g.id ? "on" : ""}`}
                          onClick={() => handlePickArchetype(task.kind, g.id)}
                        >
                          {g.name}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="zg-pad-map-frame">
                    <ZhuaguiMapCanvas
                      map={map}
                      x={task.x}
                      y={task.y}
                      mode={task.coordRefined ? "pin" : "range"}
                      compact
                      maxHeight={mapMaxHeight}
                    />
                  </div>

                  {task.archetype !== "unknown" ? (
                    <div className="zg-pad-strat">
                      {arch.strategy}
                      {task.ghostTitle && <span className="zg-pad-strat-name"> · {task.ghostTitle}</span>}
                    </div>
                  ) : (
                    lore && (
                      <div className="zg-pad-strat">
                        <b className="zg-pad-ghost-title-inline">{task.ghostTitle ?? lore.name}</b> · {lore.summary}
                      </div>
                    )
                  )}
                </section>
              );
            })}
          </main>
        )}

        {showFoot && payload.lastEntry && (
          <footer className="zg-pad-foot" data-tauri-drag-region="false">
            最近：{payload.lastEntry.kind === "small" ? "小鬼" : "大鬼"} ·{" "}
            {ZHUAGUI_MAPS[payload.lastEntry.mapId]?.name ?? payload.lastEntry.mapId} ·{" "}
            {GHOST_ARCHETYPES[payload.lastEntry.archetype]?.name ?? "未识别"}（{formatDuration(payload.lastEntry.durationSec)}）
          </footer>
        )}
      </div>

      {/* 底部粘连战斗统计面板（同透明窗壳下挂，零双窗拖拽滞后） */}
      {hasDamageDock && combatStats && (
        <section className="zg-pad-damage-dock" data-tauri-drag-region="false">
          <div className="zg-pad-dock-head">
            <span className="zg-pad-dock-title">
              战斗统计
              {combatStats.rounds.totalBattles > 0 && (
                <span className="zg-pad-dock-count">
                  {" "}
                  · 1回 {combatStats.rounds.oneRoundBattles}/{combatStats.rounds.totalBattles}
                </span>
              )}
              {combatStats.rounds.activeBattleRound !== null && (
                <span className="zg-pad-dock-live"> · 第{combatStats.rounds.activeBattleRound}回</span>
              )}
              {combatStats.totalEvents > 0 && (
                <span className="zg-pad-dock-count"> · {combatStats.totalEvents}跳</span>
              )}
              {combatStats.rejectedCount > 0 && (
                <span className="zg-pad-dock-rej" title="防串台门控已拦截的模糊帧数">
                  （拒{combatStats.rejectedCount}）
                </span>
              )}
            </span>
            <div className="zg-pad-dock-actions">
              {!dockCollapsed && combatStats.units.length > 0 && (
                <div className="zg-pad-dock-filters">
                  {(
                    [
                      ["all", "全"],
                      ["char", "人"],
                      ["pet", "宠"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={`zg-dark-filter ${unitFilter === k ? "on" : ""}`}
                      onClick={() => setUnitFilter(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="zg-dark-btn"
                onClick={() => setDockCollapsed((c) => !c)}
                title={dockCollapsed ? "展开战斗统计" : "收起战斗统计"}
              >
                {dockCollapsed ? "展开" : "收起"}
              </button>
            </div>
          </div>

          {!dockCollapsed && (
            <div className="zg-pad-dock-body">
              {combatStats.rounds.totalBattles > 0 || combatStats.rounds.activeBattleRound !== null ? (
                <div className="zg-pad-round-strip">
                  <span className="zg-pad-round-kpi">
                    {combatStats.rounds.activeBattleRound !== null
                      ? `当前${combatStats.rounds.activeBattleArchetypeName ? `(${combatStats.rounds.activeBattleArchetypeName})` : ""}第${combatStats.rounds.activeBattleRound}回`
                      : `均${combatStats.rounds.avgRounds}回`}
                    {combatStats.rounds.totalBattles > 0 &&
                      ` · 一回合率 ${combatStats.rounds.oneRoundRatePct}%`}
                  </span>
                  <div className="zg-pad-round-chips">
                    {combatStats.rounds.oneRoundMonsters.slice(0, 3).map((m) => (
                      <span key={`1-${m.kind}-${m.archetype}`} className="zg-round-chip is-one" title={`一回合率 ${m.oneRoundRatePct}%`}>
                        1回:{m.name}
                      </span>
                    ))}
                    {combatStats.rounds.multiRoundMonsters.slice(0, 3).map((m) => (
                      <span key={`m-${m.kind}-${m.archetype}`} className="zg-round-chip is-multi" title={`多回合 ${m.multiRoundCount}/${m.battleCount} 场`}>
                        多回:{m.name}({m.avgRounds})
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                filteredUnits.length === 0 && (
                  <div className="zg-pad-dock-empty">等待进入战斗后自动记录回合与统计</div>
                )
              )}
              {filteredUnits.length > 0 && (
                <div className="zg-pad-unit-list">
                  {filteredUnits.map((u) => {
                    const isOpen = activeExpandedUnit?.unitId === u.unitId;
                    return (
                      <div key={u.unitId} className={`zg-pad-unit-item ${isOpen ? "is-open" : ""}`}>
                        <button
                          type="button"
                          className="zg-pad-unit-row"
                          onClick={() => setExpandedUnitId(isOpen ? null : u.unitId)}
                          title="点击查看最值、怪物抗性与分布图"
                        >
                          <span className={`zg-unit-role ${u.role}`}>{u.role === "char" ? "人" : "宠"}</span>
                          <span className="zg-unit-name">
                            {u.displayName}
                            {u.lowResWarning && <span className="zg-unit-warn-dot" title={u.lowResWarning}>!</span>}
                          </span>
                          <span className="zg-unit-dmg">
                            点{u.primaryAvg ?? "-"} · 副{u.splashAvg ?? "-"}
                          </span>
                          <span className="zg-unit-crit">
                            暴{u.critCount}/{u.totalHits} ({u.critRatePct}%)
                          </span>
                        </button>

                        {isOpen && (
                          <div className="zg-pad-unit-detail">
                            <div className="zg-unit-minmax">
                              <span>
                                点选 {u.primaryMin ?? "-"}~{u.primaryMax ?? "-"}
                              </span>
                              <span>
                                副秒 {u.splashMin ?? "-"}~{u.splashMax ?? "-"}
                              </span>
                              {u.comboCount > 0 && <span>连击 {u.comboCount}次</span>}
                            </div>
                            {u.lowResWarning && <div className="zg-unit-res-alert">⚠ {u.lowResWarning}</div>}
                            {u.byArchetype.length > 0 && (
                              <div className="zg-unit-arch-chips">
                                {u.byArchetype.slice(0, 5).map((a) => (
                                  <span
                                    key={a.archetype}
                                    className={`zg-unit-arch-chip ${a.resistanceFlag === "low" ? "is-low" : ""}`}
                                  >
                                    {a.name} {a.avgPrimary ?? a.avgAll}
                                    {a.resistanceFlag === "low" ? "(低)" : ""}
                                  </span>
                                ))}
                              </div>
                            )}
                            <ZhuaguiDamageChart unit={u} theme="dark" height={84} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
