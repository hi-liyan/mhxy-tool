import { useEffect, useMemo, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { zhuagui } from "../storage";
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
};

/**
 * 独立置顶抓鬼悬浮窗（label: "zhuagui-pad"）。
 * 严格单页从上到下纵向堆叠，不使用 Tab 切换；
 * 仅 1 个任务时只显示 1 张卡，大小鬼同时存在时按推荐顺序置顶排 2 张卡。
 */
export function ZhuaguiOverlay() {
  const [payload, setPayload] = useState<ZhuaguiOverlayPayload>(EMPTY_PAYLOAD);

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
