import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { cixin } from "../storage";
import { BOARD_CELL_DATA, MAP_DEFS, TASK_META } from "./cixinData";
import { CixinMapCanvas, type MapMarker } from "./CixinMapCanvas";
import {
  DEFAULT_CIXIN_PREFS,
  createInitialBoard,
  recommendMoves,
  type StrategyMode,
} from "./cixinEngine";
import { CIXIN_EV, saveOverlaySize, type CixinOverlayPayload } from "./cixinSync";

const STRATEGY_BTNS: readonly [StrategyMode, string][] = [
  ["speed", "速刷"],
  ["win", "稳赢"],
  ["draw", "平局"],
];

/**
 * 独立置顶悬浮小窗（label: "quick-pad" / title: "随手便签"）。
 * 纯展示、不抢夺游戏焦点，接收主窗口广播的善恶棋盘识别结果并展示极简 8×8 缩略图与 Top 3 推荐。
 */
export function CixinOverlay() {
  const [payload, setPayload] = useState<CixinOverlayPayload>(() => {
    const board = createInitialBoard();
    return {
      board,
      strategy: "speed",
      prefs: DEFAULT_CIXIN_PREFS,
      watching: false,
      result: recommendMoves(board, "speed", DEFAULT_CIXIN_PREFS),
      statusText: "等待游戏截图…",
    };
  });

  useEffect(() => {
    if (!cixin.available) return;
    const unlisten = listen<CixinOverlayPayload>(CIXIN_EV.boardUpdated, (ev) => {
      setPayload(ev.payload);
    });
    void emitTo("main", CIXIN_EV.overlayReady, null).catch(() => {});
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    const onResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        saveOverlaySize(window.innerWidth, window.innerHeight);
      }, 200);
    };
    window.addEventListener("resize", onResize);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const top1 = payload.result.recommendations[0] ?? null;
  const top2 = payload.result.recommendations[1] ?? null;
  const top3 = payload.result.recommendations[2] ?? null;

  const footText = top1 ? top1.tip : "在游戏内按 PrintScreen 截图，或主窗按 Ctrl+V 识别。";
  const footBoxRef = useRef<HTMLDivElement | null>(null);
  const footMeasureRef = useRef<HTMLSpanElement | null>(null);
  const [footOverflowPx, setFootOverflowPx] = useState(0);

  useLayoutEffect(() => {
    const checkOverflow = () => {
      const box = footBoxRef.current;
      const measure = footMeasureRef.current;
      if (!box || !measure) return;
      const diff = measure.scrollWidth - (box.clientWidth - 16);
      setFootOverflowPx(diff > 4 ? Math.ceil(diff) : 0);
    };
    checkOverflow();
    window.addEventListener("resize", checkOverflow);
    return () => window.removeEventListener("resize", checkOverflow);
  }, [footText]);

  const marqueeDuration = `${Math.max(10, Math.round(footOverflowPx / 22) + 4)}s`;

  const recMap = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of payload.result.recommendations) {
      m.set(r.idx, r.rank);
    }
    return m;
  }, [payload.result.recommendations]);

  const legalSet = useMemo(() => new Set(payload.result.legalMoves), [payload.result.legalMoves]);

  const top1MapInfo = useMemo(() => {
    if (!top1) return null;
    const data = BOARD_CELL_DATA[top1.label];
    if (!data) return null;
    const map = MAP_DEFS[data.mapId];
    const active: MapMarker = {
      boardLabel: top1.label,
      idx: top1.idx,
      x: data.x,
      y: data.y,
      taskLabel: data.task ? TASK_META[data.task].short : "",
    };
    const siblings: MapMarker[] = [];
    for (const [label, cell] of Object.entries(BOARD_CELL_DATA)) {
      if (cell.mapId !== data.mapId || label === top1.label) continue;
      const col = label.charCodeAt(0) - 65;
      const row = Number(label.slice(1)) - 1;
      siblings.push({
        boardLabel: label,
        idx: row * 8 + col,
        x: cell.x,
        y: cell.y,
        taskLabel: cell.task ? TASK_META[cell.task].short : "",
      });
    }
    return { map, active, siblings };
  }, [top1]);

  function handleStrategyChange(mode: StrategyMode) {
    setPayload((prev) => ({
      ...prev,
      strategy: mode,
      result: recommendMoves(prev.board, mode, prev.prefs),
    }));
    if (cixin.available) {
      void emitTo("main", CIXIN_EV.setStrategy, mode);
    }
  }

  function handleToggleCapture() {
    if (cixin.available) {
      void emitTo("main", CIXIN_EV.toggleCapture, null);
    }
  }

  function handleOpenMain() {
    void cixin.showMainFromOverlay();
  }

  function handleClose() {
    if (cixin.available) {
      void emitTo("main", CIXIN_EV.overlayClosed, null);
      void cixin.closeOverlay();
    }
  }

  return (
    <div className="quick-pad-root" data-tauri-drag-region="deep">
      <div className="quick-pad-head">
        <span className="quick-pad-title" title={payload.sharing ? "实时共享中" : payload.watching ? "目录监听中" : "已暂停"}>
          <span className={payload.sharing || payload.watching ? "cixin-watch-dot on" : "cixin-watch-dot"} />
          <span>{payload.sharing ? "共享" : payload.watching ? "监听" : "暂停"}</span>
        </span>
        {(payload.sharing || payload.watching || payload.canToggleCapture) && (
          <button
            type="button"
            className="quick-pad-btn"
            data-tauri-drag-region="false"
            onClick={handleToggleCapture}
            title={payload.sharing || payload.watching ? "停止当前识别" : "恢复识别"}
          >
            {payload.sharing || payload.watching ? "停" : "启"}
          </button>
        )}
        <div className="quick-pad-modes" data-tauri-drag-region="false">
          {STRATEGY_BTNS.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={payload.strategy === k ? "active" : ""}
              onClick={() => handleStrategyChange(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="quick-pad-btn" data-tauri-drag-region="false" onClick={handleOpenMain} title="打开主窗口">
          主窗
        </button>
        <button type="button" className="quick-pad-btn" data-tauri-drag-region="false" onClick={handleClose} title="隐藏悬浮窗">
          ×
        </button>
      </div>

      <div className="quick-pad-body" data-tauri-drag-region="false">
        <div className="quick-pad-board-shell">
          <div className="quick-pad-mini-board" aria-label="8x8 缩略棋盘">
            {payload.board.map((owner, idx) => {
              const rank = recMap.get(idx);
              const isLegal = owner === 0 && legalSet.has(idx);
              const cls = [
                "quick-pad-cell",
                isLegal ? "legal" : "",
                rank === 1 ? "rec-1" : rank === 2 ? "rec-2" : rank === 3 ? "rec-3" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div key={idx} className={cls}>
                  {rank ? (
                    <span>{rank}</span>
                  ) : owner === 1 ? (
                    <span className="quick-pad-dot white" />
                  ) : owner === 2 ? (
                    <span className="quick-pad-dot black" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <div className="quick-pad-info">
          {top1 ? (
            <div className="quick-pad-top">
              <div className="quick-pad-top-title">
                ① {top1.label} · {top1.scene}
              </div>
              <div className="quick-pad-top-sub">
                ({top1.x}, {top1.y}) · 翻{top1.flips}子 · {top1.reason}
              </div>
              {top1.route && (
                <div className="quick-pad-top-sub">走：{top1.route.shortLabel}</div>
              )}
            </div>
          ) : (
            <div className="quick-pad-top">
              <div className="quick-pad-top-title">暂无合法落点</div>
              <div className="quick-pad-top-sub">{payload.statusText ?? "等待新截图"}</div>
            </div>
          )}

          {top2 && (
            <div className="quick-pad-alt">
              ② {top2.label} {top2.scene}({top2.x},{top2.y})
            </div>
          )}
          {top3 && (
            <div className="quick-pad-alt">
              ③ {top3.label} {top3.scene}({top3.x},{top3.y})
            </div>
          )}

          <div className="quick-pad-alt">
            比分：白 {payload.result.counts.white} : 黑 {payload.result.counts.black}
            {payload.currentLocationName ? ` · 所在：${payload.currentLocationName}` : ""}
          </div>
        </div>
      </div>

      <div className="quick-pad-map" data-tauri-drag-region="false">
        {top1MapInfo ? (
          <CixinMapCanvas
            map={top1MapInfo.map}
            active={top1MapInfo.active}
            siblings={top1MapInfo.siblings}
            entryMarker={
              top1?.route?.entryX !== undefined && top1?.route?.entryY !== undefined
                ? { x: top1.route.entryX, y: top1.route.entryY, label: top1.route.shortLabel }
                : null
            }
          />
        ) : (
          <div className="quick-pad-map-empty">暂无推荐点位地图</div>
        )}
      </div>

      <div ref={footBoxRef} className="quick-pad-foot" data-tauri-drag-region="false" title={footText}>
        <span ref={footMeasureRef} className="quick-pad-foot-measure" aria-hidden="true">
          {footText}
        </span>
        {footOverflowPx > 0 ? (
          <div
            key={`${footText}-${footOverflowPx}`}
            className="quick-pad-marquee-track"
            style={
              {
                animationDuration: marqueeDuration,
                "--quick-pad-scroll-end": `-${footOverflowPx}px`,
              } as CSSProperties
            }
          >
            {footText}
          </div>
        ) : (
          <span className="quick-pad-foot-static">{footText}</span>
        )}
      </div>
    </div>
  );
}
