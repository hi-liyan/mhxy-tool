import { useEffect, useMemo, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { zhuagui } from "../storage";
import {
  DEFAULT_MOON_MAPS,
  GHOST_ARCHETYPES,
  ZHUAGUI_MAPS,
  getQuickPickArchetypes,
  rankGhostTasks,
  type GhostArchetypeId,
  type GhostKind,
} from "./zhuaguiData";
import { ZhuaguiMapCanvas } from "./ZhuaguiMapCanvas";
import { ZHUAGUI_EV, formatDuration, saveZhuaguiOverlaySize, type ZhuaguiOverlayPayload } from "./zhuaguiSync";

const EMPTY_PAYLOAD: ZhuaguiOverlayPayload = {
  smallGhost: null,
  bigGhost: null,
  moonMaps: [...DEFAULT_MOON_MAPS],
  watching: false,
  sharing: false,
  canToggleCapture: false,
  hourCount: 0,
  lastEntry: null,
  statusText: "等待主窗推送或手动录入…",
};

/**
 * 独立置顶抓鬼悬浮窗（label: "zhuagui-pad"）。
 * 极简无外框卡片设计，优先按底图真实比例铺满地图显示区域；
 * 不显示“开眼”状态与已下线的伤害统计。
 */
export function ZhuaguiOverlay() {
  const [payload, setPayload] = useState<ZhuaguiOverlayPayload>(EMPTY_PAYLOAD);
  const [viewportH, setViewportH] = useState(() => window.innerHeight || 390);
  const [viewportW, setViewportW] = useState(() => window.innerWidth || 320);
  const [pickOpenKind, setPickOpenKind] = useState<GhostKind | null>(null);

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
      setViewportH(window.innerHeight || 390);
      setViewportW(window.innerWidth || 320);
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

  const isActive = payload.sharing || payload.watching;

  // 依据实际顶栏/底栏/任务标题栏/策略行数动态扣减非地图高度，避免默认尺寸下出现无谓滚动
  const mapMaxHeight = useMemo(() => {
    const charsPerLine = Math.max(18, Math.floor((viewportW - 14) / 11));
    const fixedChrome = 2 + 29 + 22; // 边框 + 顶栏 + 底栏
    const panesChrome = ranked.reduce((sum, item, idx) => {
      const stratH =
        item.task.archetype !== "unknown"
          ? Math.ceil(GHOST_ARCHETYPES[item.task.archetype].strategy.length / charsPerLine) * 15 + 9
          : 0;
      return sum + 28 + stratH + (idx > 0 ? 1 : 0);
    }, 0);
    const usable = Math.max(88, viewportH - fixedChrome - panesChrome);
    return ranked.length === 2 ? Math.floor(usable / 2) : usable;
  }, [ranked, viewportH, viewportW]);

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
        <span className="zg-pad-metric">本时 {payload.hourCount} 只</span>
        <button type="button" className="quick-pad-btn" data-tauri-drag-region="false" onClick={handleOpenMain} title="打开主窗口">
          主窗
        </button>
        <button type="button" className="quick-pad-btn" data-tauri-drag-region="false" onClick={handleClose} title="关闭悬浮窗">
          ×
        </button>
      </div>

      <div className="zg-pad-body" data-tauri-drag-region="false">
        {ranked.length === 0 ? (
          <div className="zg-pad-empty">
            <div className="zg-pad-empty-title">暂无进行中的抓鬼任务</div>
            <div className="zg-pad-empty-sub">{payload.statusText}</div>
          </div>
        ) : (
          ranked.map((item) => {
            const { task, rank } = item;
            const map = ZHUAGUI_MAPS[task.mapId];
            const arch = GHOST_ARCHETYPES[task.archetype];
            const kindText = task.kind === "small" ? "小鬼" : "大鬼";
            const showPicker = pickOpenKind === task.kind;
            return (
              <section
                key={task.kind}
                className={`zg-pad-map-pane ${rank === 1 ? "is-top" : ""} ${arch.isVariant ? "is-variant" : ""}`}
              >
                <div className="zg-pad-pane-bar">
                  <span className="zg-pad-pane-title">
                    {ranked.length === 2 ? (rank === 1 ? "① " : "② ") : ""}
                    <b>{map.name}</b> ({task.x},{task.y})
                    <span className="zg-pad-pane-meta">
                      {kindText}
                      {task.round !== null ? `·${task.round}环` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={`zg-arch-tag tone-${arch.tone} zg-arch-btn`}
                    onClick={() => setPickOpenKind(showPicker ? null : task.kind)}
                    title="点击切换主怪造型"
                  >
                    {arch.name}
                  </button>
                  <button type="button" className="zg-mini-btn primary" onClick={() => handleMarkDone(task.kind)}>
                    ✓
                  </button>
                </div>

                {showPicker && (
                  <div className="zg-pad-arch-picker">
                    {getQuickPickArchetypes(task.kind).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className={`zg-chip ${task.archetype === g.id ? "on" : ""}`}
                        onClick={() => handlePickArchetype(task.kind, g.id)}
                      >
                        {g.name}
                      </button>
                    ))}
                  </div>
                )}

                <ZhuaguiMapCanvas
                  map={map}
                  x={task.x}
                  y={task.y}
                  mode={task.coordRefined ? "pin" : "range"}
                  compact
                  maxHeight={mapMaxHeight}
                />

                {task.archetype !== "unknown" && (
                  <div className="zg-pad-strat">{arch.strategy}</div>
                )}
              </section>
            );
          })
        )}
      </div>

      <div className="zg-pad-foot" data-tauri-drag-region="false">
        {payload.lastEntry ? (
          <span>
            最近：{payload.lastEntry.kind === "small" ? "小鬼" : "大鬼"}·{ZHUAGUI_MAPS[payload.lastEntry.mapId]?.name ?? payload.lastEntry.mapId}·
            {GHOST_ARCHETYPES[payload.lastEntry.archetype]?.name ?? "未识别"}({formatDuration(payload.lastEntry.durationSec)})
          </span>
        ) : (
          <span>{payload.statusText}</span>
        )}
      </div>
    </div>
  );
}
