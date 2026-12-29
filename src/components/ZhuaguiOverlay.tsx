import { useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { zhuagui } from "../storage";
import {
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
  moonMaps: [...DEFAULT_MOON_MAPS],
  watching: false,
  sharing: false,
  canToggleCapture: false,
  hourCount: 0,
  lastEntry: null,
  statusText: "待命",
};

/**
 * 独立置顶抓鬼悬浮窗（label: "zhuagui-pad"）。
 * 方案 C · 灵动胶囊（玄墨琉璃配色）：
 * - 待命无任务时自动收束为迷你悬浮胶囊（~256×44），不遮挡游戏画面；
 * - 接到任务后自动展开为深色烟熏半透玻璃面板并展示真实比例地图；
 * - 使用纯透明窗壳 + 细腻静态磨砂噪点 CSS，彻底消除 Win11 WebView2 拖拽闪烁与白边撕裂。
 */
export function ZhuaguiOverlay() {
  const [payload, setPayload] = useState<ZhuaguiOverlayPayload>(EMPTY_PAYLOAD);
  const [viewportH, setViewportH] = useState(() => window.innerHeight || 368);
  const [viewportW, setViewportW] = useState(() => window.innerWidth || 320);
  const [pickOpenKind, setPickOpenKind] = useState<GhostKind | null>(null);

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
    () => rankGhostTasks(payload.smallGhost, payload.bigGhost, payload.moonMaps),
    [payload.smallGhost, payload.bigGhost, payload.moonMaps],
  );

  const isExpanded = ranked.length > 0;
  isExpandedRef.current = isExpanded;
  const isActive = payload.sharing || payload.watching;
  const showToggleBtn = isActive || payload.canToggleCapture;
  const showFoot = isExpanded && payload.lastEntry !== null;

  // 在待命胶囊与展开地图面板之间自动切换真实窗口尺寸
  useEffect(() => {
    if (!zhuagui.available) return;
    const target = !isExpanded
      ? showToggleBtn
        ? ZHUAGUI_OVERLAY_PILL_WIDE_SIZE
        : ZHUAGUI_OVERLAY_PILL_SIZE
      : (() => {
          const saved = loadSavedZhuaguiOverlaySize();
          return ranked.length === 2 && saved.height < 440
            ? { width: saved.width, height: 440 }
            : saved;
        })();
    const key = `${isExpanded ? ranked.length : 0}:${target.width}x${target.height}`;
    if (key === lastSizeKeyRef.current) return;
    lastSizeKeyRef.current = key;
    suppressSaveUntilRef.current = Date.now() + 450;
    void zhuagui.resizeOverlay(target).catch(() => {});
  }, [isExpanded, ranked.length, showToggleBtn]);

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
    if (!isExpanded) return 0;
    const charsPerLine = Math.max(16, Math.floor((viewportW - 32) / 11));
    const headH = 38;
    const bodyPad = 14;
    const footH = showFoot ? 20 : 0;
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
    const usable = Math.max(88, viewportH - headH - bodyPad - footH - panesChrome);
    return ranked.length === 2 ? Math.floor(usable / 2) : usable;
  }, [isExpanded, pickOpenKind, ranked, showFoot, viewportH, viewportW]);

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
    <div className={`zg-pad-root ${isExpanded ? "is-expanded" : "is-pill"}`} data-tauri-drag-region="deep">
      <header className="zg-pad-head">
        <span className="zg-pad-status" title={payload.sharing ? "实时共享中" : payload.watching ? "目录监听中" : "待命"}>
          <span className={isActive ? "cixin-watch-dot on" : "cixin-watch-dot zg-idle-dot"} />
          <span>{payload.sharing ? "共享" : payload.watching ? "监听" : "待命"}</span>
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

      {isExpanded && (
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
                    {task.ghostTitle && (
                      <b className="zg-pad-ghost-title" title={task.ghostTitle}>
                        {task.ghostTitle}
                      </b>
                    )}
                    <span className="zg-pad-pane-meta">
                      {kindText}
                      {task.round !== null ? `·${task.round}环` : ""}
                    </span>
                  </span>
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
  );
}
