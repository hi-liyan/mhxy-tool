import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { xiangyao } from "../storage";
import {
  XIANGYAO_ACTIONS,
  XIANGYAO_MAPS,
  XIANGYAO_MONSTERS,
  formatCountdown,
  getNextSpawnCountdown,
} from "./xiangyaoData";
import { XiangyaoMapCanvas } from "./XiangyaoMapCanvas";
import {
  XIANGYAO_EV,
  XIANGYAO_OVERLAY_PILL_SIZE,
  XIANGYAO_OVERLAY_PILL_WIDE_SIZE,
  formatXiangyaoSec,
  loadSavedXiangyaoOverlaySize,
  saveXiangyaoOverlaySize,
  type XiangyaoOverlayPayload,
} from "./xiangyaoSync";

const EMPTY_PAYLOAD: XiangyaoOverlayPayload = {
  activeTask: null,
  sharing: false,
  canToggleCapture: false,
  sessionCount: 0,
  avgDurationSec: 0,
  lastDurationSec: 0,
  showSpawnCountdown: true,
  statusText: "待命",
};

/**
 * 独立置顶降妖伏魔悬浮窗（label: "xiangyao-pad"）。
 * 严格对齐抓鬼悬浮窗（zhuagui-pad）视觉与类名体系：
 * 无任务时收束为玄墨琉璃灵动胶囊，识别到任务后无缝展开地图与动作提醒。
 */
export function XiangyaoOverlay() {
  const [payload, setPayload] = useState<XiangyaoOverlayPayload>(EMPTY_PAYLOAD);
  const [viewportH, setViewportH] = useState(() => window.innerHeight || 340);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isExpandedRef = useRef(false);
  const lastSizeKeyRef = useRef("");
  const suppressSaveUntilRef = useRef(0);

  useEffect(() => {
    if (!xiangyao.available) return;
    const unlisten = listen<XiangyaoOverlayPayload>(XIANGYAO_EV.stateUpdated, (ev) => {
      setPayload(ev.payload);
    });
    void emitTo("main", XIANGYAO_EV.overlayReady, null).catch(() => {});
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const task = payload.activeTask;
  const hasTask = Boolean(task);
  const isActive = payload.sharing;
  const showToggleBtn = isActive || payload.canToggleCapture;
  isExpandedRef.current = hasTask;

  useEffect(() => {
    if (!hasTask && !payload.showSpawnCountdown) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasTask, payload.showSpawnCountdown]);

  useEffect(() => {
    if (!xiangyao.available) return;
    const target = !hasTask
      ? showToggleBtn
        ? XIANGYAO_OVERLAY_PILL_WIDE_SIZE
        : XIANGYAO_OVERLAY_PILL_SIZE
      : loadSavedXiangyaoOverlaySize();
    const key = `${hasTask ? 1 : 0}:${showToggleBtn ? 1 : 0}:${target.width}x${target.height}`;
    if (key === lastSizeKeyRef.current) return;
    lastSizeKeyRef.current = key;
    suppressSaveUntilRef.current = Date.now() + 450;
    void xiangyao.resizeOverlay(target).catch(() => {});
  }, [hasTask, showToggleBtn]);

  useEffect(() => {
    let timer: number | null = null;
    const onResize = () => {
      setViewportH(window.innerHeight || 340);
      if (!isExpandedRef.current || Date.now() < suppressSaveUntilRef.current) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (isExpandedRef.current && Date.now() >= suppressSaveUntilRef.current) {
          saveXiangyaoOverlaySize(window.innerWidth, window.innerHeight);
        }
      }, 220);
    };
    window.addEventListener("resize", onResize);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const countdown = payload.showSpawnCountdown ? getNextSpawnCountdown(new Date(nowMs)) : null;
  const monster = task ? XIANGYAO_MONSTERS[task.monsterId] : null;
  const action = task ? XIANGYAO_ACTIONS[task.actionKind] : null;
  const mapDef = task?.mapId ? XIANGYAO_MAPS[task.mapId] : null;
  const elapsedSec = task ? Math.max(0, Math.floor((nowMs - task.acceptedAt) / 1000)) : null;
  const showFoot =
    hasTask && (payload.sessionCount > 0 || payload.avgDurationSec > 0 || Boolean(countdown));
  const mapMaxHeight = Math.max(120, viewportH - (showFoot ? 148 : 122));

  function handleMarkDone() {
    if (xiangyao.available) {
      void emitTo("main", XIANGYAO_EV.markDone, null).catch(() => {});
    }
  }

  function handleToggleCapture() {
    if (xiangyao.available) {
      void emitTo("main", XIANGYAO_EV.toggleCapture, null).catch(() => {});
    }
  }

  function handleOpenMain() {
    void xiangyao.showMainFromOverlay();
  }

  function handleClose() {
    if (xiangyao.available) {
      void emitTo("main", XIANGYAO_EV.overlayClosed, null).catch(() => {});
      void xiangyao.closeOverlay();
    }
  }

  return (
    <div
      className={`zg-pad-root ${hasTask ? "is-expanded" : "is-pill"}`}
      data-tauri-drag-region="deep"
    >
      <div className="zg-pad-main-flat" data-tauri-drag-region="deep">
        <header className="zg-pad-head">
          <span className="zg-pad-status" title={isActive ? "实时共享中" : payload.statusText}>
            <span className={isActive ? "cixin-watch-dot on" : "cixin-watch-dot zg-idle-dot"} />
            <span>{isActive ? "共享" : "待命"}</span>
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
          <span
            className="zg-pad-metric"
            data-tauri-drag-region="false"
            title={
              elapsedSec !== null
                ? "当前环已用时"
                : payload.lastDurationSec > 0
                  ? "上一环耗时"
                  : "等待接取降妖任务"
            }
          >
            <span>
              {elapsedSec !== null
                ? `本环 ${formatXiangyaoSec(elapsedSec)}`
                : payload.sessionCount > 0
                  ? `${payload.sessionCount} 环`
                  : "降妖 --"}
            </span>
          </span>
          <button
            type="button"
            className="zg-dark-btn"
            data-tauri-drag-region="false"
            onClick={handleOpenMain}
            title="打开主窗口"
          >
            主窗
          </button>
          <button
            type="button"
            className="zg-dark-btn icon"
            data-tauri-drag-region="false"
            onClick={handleClose}
            title="关闭悬浮窗"
          >
            ×
          </button>
        </header>

        {task && monster && action && (
          <main className="zg-pad-body" data-tauri-drag-region="false">
            <section className="zg-pad-map-pane">
              <div className="zg-pad-pane-bar">
                <span className="zg-pad-pane-title">
                  {monster.short}
                  {task.monsterId === "qiaozhi" ? ` ${task.stage}/2` : ""}
                  {" · "}
                  <b>{mapDef?.name ?? (task.rawMapName || "未知地图")}</b>
                  {task.x !== null && task.y !== null ? ` (${task.x},${task.y})` : " · 无坐标"}
                  {task.relocateCount > 0 ? ` 移×${task.relocateCount}` : ""}
                </span>
                <button
                  type="button"
                  className="zg-dark-btn done"
                  onClick={handleMarkDone}
                  title="标记本环已完成并记入日志"
                >
                  ✓
                </button>
              </div>

              <div className={`xy-ov-action tone-${action.tone}`} title={action.tip}>
                <strong>{action.badge}</strong>
                <span>{action.tip}</span>
              </div>

              <div className="zg-pad-map-frame">
                {mapDef ? (
                  <XiangyaoMapCanvas
                    map={mapDef}
                    x={task.x}
                    y={task.y}
                    compact
                    maxHeight={mapMaxHeight}
                  />
                ) : (
                  <div className="xy-ov-map-fallback">
                    <span>暂未收录该场景底图，请按提示前往</span>
                    <strong>
                      {task.rawMapName || "未知场景"}
                      {task.x !== null && task.y !== null ? ` (${task.x}, ${task.y})` : ""}
                    </strong>
                  </div>
                )}
              </div>
            </section>
          </main>
        )}

        {showFoot && (
          <footer className="zg-pad-foot" data-tauri-drag-region="false">
            <span>
              本场 {payload.sessionCount} 环
              {payload.avgDurationSec > 0 ? ` · 均 ${formatXiangyaoSec(payload.avgDurationSec)}` : ""}
            </span>
            {countdown && (
              <>
                {" · "}
                <span className="xy-ov-countdown">
                  {countdown.label} {formatCountdown(countdown.secLeft)}
                </span>
              </>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
