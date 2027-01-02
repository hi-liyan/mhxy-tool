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
 * 无任务时收束为灵动待命胶囊；识别到任务后无缝展开动作徽章 + 真实比例地图。
 */
export function XiangyaoOverlay() {
  const [payload, setPayload] = useState<XiangyaoOverlayPayload>(EMPTY_PAYLOAD);
  const [viewportH, setViewportH] = useState(() => window.innerHeight || 320);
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
  isExpandedRef.current = hasTask;
  const showToggleBtn = payload.sharing || payload.canToggleCapture;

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
      setViewportH(window.innerHeight || 320);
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

  if (!task) {
    return (
      <div className="zg-ov-root is-pill" data-tauri-drag-region="deep">
        <div className="zg-ov-pill">
          <span className={payload.sharing ? "cixin-watch-dot on" : "cixin-watch-dot"} />
          <span className="zg-ov-pill-title">
            {payload.sharing ? "降妖 · 监听中" : `降妖 · ${payload.statusText}`}
          </span>
          {payload.sessionCount > 0 && (
            <span className="zg-ov-pill-count">{payload.sessionCount}环</span>
          )}
          <div className="zg-ov-pill-acts" data-tauri-drag-region="false">
            {showToggleBtn && (
              <button
                type="button"
                className={`zg-ov-icon-btn ${payload.sharing ? "is-stop" : "is-play"}`}
                onClick={handleToggleCapture}
                title={payload.sharing ? "暂停识别" : "恢复识别"}
              >
                {payload.sharing ? "⏸" : "▶"}
              </button>
            )}
            <button type="button" className="zg-ov-icon-btn" onClick={handleOpenMain} title="打开主窗口">
              ↗
            </button>
            <button type="button" className="zg-ov-icon-btn" onClick={handleClose} title="关闭悬浮窗">
              ×
            </button>
          </div>
        </div>
      </div>
    );
  }

  const monster = XIANGYAO_MONSTERS[task.monsterId];
  const action = XIANGYAO_ACTIONS[task.actionKind];
  const mapDef = task.mapId ? XIANGYAO_MAPS[task.mapId] : null;
  const elapsedSec = Math.max(0, Math.floor((nowMs - task.acceptedAt) / 1000));
  const mapMaxH = Math.max(120, viewportH - 134);

  return (
    <div className="zg-ov-root is-expanded xy-ov-root" data-tauri-drag-region="deep">
      <div className="zg-ov-head">
        <div className="zg-ov-head-left">
          <span className={payload.sharing ? "cixin-watch-dot on" : "cixin-watch-dot"} />
          <span className={`xy-ov-monster tone-${monster.tone}`}>
            {monster.short}
            {task.monsterId === "qiaozhi" ? ` ${task.stage}/2` : ""}
          </span>
          <span className="xy-ov-timer">{formatXiangyaoSec(elapsedSec)}</span>
        </div>
        <div className="zg-ov-head-acts" data-tauri-drag-region="false">
          <button
            type="button"
            className="zg-ov-done-btn"
            onClick={handleMarkDone}
            title="标记本环已完成并记入日志"
          >
            ✓
          </button>
          <button type="button" className="zg-ov-icon-btn" onClick={handleOpenMain} title="打开主窗口">
            ↗
          </button>
          <button type="button" className="zg-ov-icon-btn" onClick={handleClose} title="关闭悬浮窗">
            ×
          </button>
        </div>
      </div>

      <div className={`xy-ov-action tone-${action.tone}`} title={action.tip}>
        <strong>{action.badge}</strong>
        <span>{action.tip}</span>
      </div>

      <div className="xy-ov-loc">
        <span className="xy-ov-map-name">{mapDef?.name ?? (task.rawMapName || "未知地图")}</span>
        <span className="xy-ov-coord">
          ({task.x ?? "?"}, {task.y ?? "?"})
        </span>
        {task.relocateCount > 0 && <span className="xy-ov-reloc">移位×{task.relocateCount}</span>}
      </div>

      <div className="xy-ov-map">
        {mapDef && task.x !== null && task.y !== null ? (
          <XiangyaoMapCanvas map={mapDef} x={task.x} y={task.y} compact maxHeight={mapMaxH} />
        ) : (
          <div className="xy-ov-map-fallback">
            <span>暂未收录该场景底图，请按坐标前往</span>
            <strong>
              {task.rawMapName || "未知场景"} ({task.x ?? "?"}, {task.y ?? "?"})
            </strong>
          </div>
        )}
      </div>

      <div className="xy-ov-foot">
        <span>
          本场 {payload.sessionCount} 环
          {payload.avgDurationSec > 0 ? ` · 均 ${formatXiangyaoSec(payload.avgDurationSec)}` : ""}
        </span>
        {countdown && <span className="xy-ov-countdown">{countdown.label} · {formatCountdown(countdown.secLeft)}</span>}
      </div>
    </div>
  );
}
