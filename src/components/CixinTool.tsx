import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { cixin, zhuagui, type CixinCaptureSource } from "../storage";
import { Modal, SegmentedControl, useUi, type SegOption } from "./ui";
import { BOARD_CELL_DATA, MAP_DEFS, TASK_META, type BoardCellData, type MapId, type TaskKind } from "./cixinData";
import { CixinMapCanvas, type MapMarker } from "./CixinMapCanvas";
import { resolveBestRoute } from "./cixinRoutes";
import {
  DEFAULT_CIXIN_PREFS,
  createInitialBoard,
  inferLocationFromBoardDiff,
  recommendMoves,
  type BoardState,
  type CellOwner,
  type CixinPrefs,
  type CurrentLocation,
  type StrategyMode,
} from "./cixinEngine";
import {
  extractHudCropBase64,
  parseHudOcrText,
  recognizeBoardFromImageData,
  recognizeBoardFromSource,
  type VisionResult,
} from "./cixinVision";
import { readRows } from "./zhuaguiPipeline";
import {
  buildMatchLogEntry,
  clearMatchLog,
  downloadMatchLogJsonl,
  loadMatchLog,
  loadMatchLogEnabled,
  saveMatchLog,
  saveMatchLogEnabled,
  type CixinMatchLogEntry,
} from "./cixinMatchLog";
import {
  closeSharedObsClient,
  connectSharedObsClient,
  getSharedObsClient,
  loadObsConfig,
  saveObsConfig,
  subscribeObsConnection,
  type ObsCaptureTarget,
  type ObsConfig,
} from "./obsClient";
import {
  CIXIN_EV,
  isValidBoardCropRect,
  loadBoardCropRect,
  loadSavedCixinPrefs,
  loadSavedOverlaySize,
  removeBoardCropRect,
  saveBoardCropRect,
  saveCixinPrefs,
  setCixinBackgroundState,
  type BoardCropRect,
  type CixinOverlayPayload,
} from "./cixinSync";

/**
 * 慈心渡鬼（善恶棋盘）工具：
 * 1. 「识图推荐」独立 Tab：窗口 / 屏幕 / OBS 直连实时识别 + 手动粘贴，支持框选棋盘区域并输出 Top 3 推荐；
 * 2. 「善恶棋盘位置图」独立 Tab：纯参考位置图（按地图 / 任务类型 / 落子权重 / 象限难度）；
 * 3. 「活动流程与秘籍」Tab：活动流程、任务应对与奖励说明。
 */

const SIZE = 8;

type ViewMode = "map" | "task" | "weight" | "quadrant";
const MAP_ORDER: MapId[] = ["cs", "csjw", "xl", "bx", "zz", "al", "hgs", "dhw", "gj", "jw", "jnyw", "jy"];
type PositionType = "corner" | "edge" | "inner" | "c-pos" | "x-pos" | "start";
type QuadrantKey = "nw" | "ne" | "sw" | "se";

interface CellMeta {
  idx: number;
  row: number;
  col: number;
  label: string;
  posType: PositionType;
  quadrant: QuadrantKey;
  startPiece?: "white" | "black";
  data?: BoardCellData;
}

interface LegendItem {
  key: string;
  label: string;
  className: string;
  count: number;
}

const POSITION_META: Record<
  PositionType,
  { label: string; short: string; className: string; summary: string; advice: string }
> = {
  corner: {
    label: "金角",
    short: "角",
    className: "pos-corner",
    summary: "绝对安全格，一旦占领永远不会被翻转。",
    advice: "最高优先级：有机会能占到角就优先抢下。",
  },
  edge: {
    label: "银边",
    short: "边",
    className: "pos-edge",
    summary: "优质边缘格，稳定性高于内格（不含紧邻角的 C 位）。",
    advice: "次高优先级：控制外围，压缩黑子活动空间。",
  },
  inner: {
    label: "稳健内格",
    short: "内",
    className: "pos-inner",
    summary: "中心过渡区域（草肚皮），用于铺垫局势。",
    advice: "少给对手送外围落点，逼系统去踩危险格。",
  },
  "c-pos": {
    label: "C 位（谨慎）",
    short: "C",
    className: "pos-c",
    summary: "紧邻金角的正交边格，前期落子容易送角。",
    advice: "对应金角尚未被占据时，尽量避免主动踩 C 位。",
  },
  "x-pos": {
    label: "X 位（危险）",
    short: "X",
    className: "pos-x",
    summary: "紧邻金角的斜对角内格，极度危险的禁忌格。",
    advice: "除非能确定反手占角，否则不要主动下在 X 位。",
  },
  start: {
    label: "开局中心",
    short: "始",
    className: "pos-start",
    summary: "初始摆放的 4 枚棋子（白子善·我方，黑子恶·系统）。",
    advice: "开局固定占用，围绕这 4 子向外展开落子。",
  },
};

const QUADRANT_META: Record<
  QuadrantKey,
  { label: string; short: string; range: string; monsters: string; className: string; summary: string; advice: string }
> = {
  nw: {
    label: "左上角（6怪·效率最高）",
    short: "左上",
    range: "A1–D4",
    monsters: "6 怪",
    className: "quad-nw",
    summary: "上半盘 6 怪区域，主怪血量很少，小怪多为野鬼。",
    advice: "全盘耗时最短，速刷队伍优先往左上角落子。",
  },
  ne: {
    label: "右上角（6怪·主血稍厚）",
    short: "右上",
    range: "E1–H4",
    monsters: "6 怪",
    className: "quad-ne",
    summary: "上半盘 6 怪区域，主怪血量比左上多，小怪多为女娲。",
    advice: "仍属于 6 怪优势区，但耗时略长于左上角。",
  },
  sw: {
    label: "左下角（8怪·天将在左）",
    short: "左下",
    range: "A5–D8",
    monsters: "8 怪",
    className: "quad-sw",
    summary: "下半盘 8 怪区域，天将在主怪左侧，小怪出手较慢。",
    advice: "整体压力小于右下角；固伤可直接点秒双抗天将。",
  },
  se: {
    label: "右下角（8怪·天将在右）",
    short: "右下",
    range: "E5–H8",
    monsters: "8 怪",
    className: "quad-se",
    summary: "下半盘 8 怪区域，天将在主怪右侧，小怪出手很快。",
    advice: "耗时相对最长；固伤建议点秒主怪，硬件一般少走。",
  },
};

const STRATEGY_OPTIONS: readonly { key: StrategyMode; label: string }[] = [
  { key: "speed", label: "速刷效率" },
  { key: "win", label: "稳赢抢角" },
  { key: "draw", label: "控平局" },
];

function getPositionType(r: number, c: number): PositionType {
  if ((r === 3 || r === 4) && (c === 3 || c === 4)) return "start";
  const isEdgeR = r === 0 || r === 7;
  const isEdgeC = c === 0 || c === 7;
  if (isEdgeR && isEdgeC) return "corner";
  const isNearR = r === 1 || r === 6;
  const isNearC = c === 1 || c === 6;
  if (isNearR && isNearC) return "x-pos";
  if ((isEdgeR && isNearC) || (isEdgeC && isNearR)) return "c-pos";
  if (isEdgeR || isEdgeC) return "edge";
  return "inner";
}

function getQuadrant(r: number, c: number): QuadrantKey {
  if (r < 4) return c < 4 ? "nw" : "ne";
  return c < 4 ? "sw" : "se";
}

const BOARD_CELLS: CellMeta[] = Array.from({ length: SIZE * SIZE }, (_, idx) => {
  const row = Math.floor(idx / SIZE);
  const col = idx % SIZE;
  const label = `${String.fromCharCode(65 + col)}${row + 1}`;
  let startPiece: "white" | "black" | undefined;
  if ((row === 3 && col === 3) || (row === 4 && col === 4)) startPiece = "white";
  else if ((row === 3 && col === 4) || (row === 4 && col === 3)) startPiece = "black";
  return {
    idx,
    row,
    col,
    label,
    posType: getPositionType(row, col),
    quadrant: getQuadrant(row, col),
    startPiece,
    data: BOARD_CELL_DATA[label],
  };
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card guide" data-tauri-drag-region="false">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

type InputMode = "share" | "paste";

const INPUT_MODE_OPTIONS: SegOption<InputMode>[] = [
  { key: "share", label: "实时识别" },
  { key: "paste", label: "手动粘贴" },
];

type PickerKind = "window" | "screen" | "obs";

const PICKER_KIND_OPTIONS: SegOption<PickerKind>[] = [
  { key: "window", label: "窗口" },
  { key: "screen", label: "整个屏幕" },
  { key: "obs", label: "OBS 直连" },
];

const OBS_RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 10000] as const;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("读取图片失败"));
    };
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片解码失败"));
    el.src = src;
  });
}

/**
 * 独立 Tab：识图推荐（保持常驻挂载，切换其他 Tab 时不丢失当前盘面、画面连接与位置记忆）
 */
function VisionPanel({ active }: { active: boolean }) {
  const { toast, confirm } = useUi();
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [boardState, setBoardState] = useState<BoardState>(() => createInitialBoard());
  const [hasRecognized, setHasRecognized] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [strategy, setStrategy] = useState<StrategyMode>("speed");
  const [prefs, setPrefs] = useState<CixinPrefs>(() => loadSavedCixinPrefs(DEFAULT_CIXIN_PREFS));
  const [inputMode, setInputMode] = useState<InputMode>("share");
  const [sharing, setSharing] = useState(false);
  const [shareLabel, setShareLabel] = useState<string>("");
  const [sourceKey, setSourceKey] = useState<string>("__default__");
  const [boardCrop, setBoardCrop] = useState<BoardCropRect | null>(() => loadBoardCropRect("__default__"));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerKind, setPickerKind] = useState<PickerKind>("window");
  const [pickerSources, setPickerSources] = useState<CixinCaptureSource[]>([]);
  const [pickerObsTargets, setPickerObsTargets] = useState<ObsCaptureTarget[]>([]);
  const [obsConfig, setObsConfig] = useState<ObsConfig>(() => loadObsConfig());
  const [obsConnected, setObsConnected] = useState(false);
  const [obsConnecting, setObsConnecting] = useState(false);
  const [pickerSelectedId, setPickerSelectedId] = useState<string>("");
  const [pickerLoading, setPickerLoading] = useState(false);

  // 框选棋盘弹窗状态（对齐抓鬼最新框选交互）
  const [boxSelectOpen, setBoxSelectOpen] = useState(false);
  const [boxSnapshot, setBoxSnapshot] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragRect, setDragRect] = useState<BoardCropRect | null>(null);
  const [boxCropPreview, setBoxCropPreview] = useState<string | null>(null);
  const [boxTestResult, setBoxTestResult] = useState<{
    busy: boolean;
    ok?: boolean;
    summary?: string;
    error?: string;
  } | null>(null);
  const boxImgRef = useRef<HTMLImageElement | null>(null);

  const [currentLocation, setCurrentLocation] = useState<CurrentLocation | null>(null);
  const [logEnabled, setLogEnabled] = useState<boolean>(() => loadMatchLogEnabled());
  const [matchLog, setMatchLog] = useState<CixinMatchLogEntry[]>(() => loadMatchLog());
  const [statusMsg, setStatusMsg] = useState<string>("开局参考 · 选择画面开始或按 Ctrl+V 粘贴");

  const lastBoardHashRef = useRef<string>("");
  const prevBoardRef = useRef<BoardState | null>(null);
  const lastTop1Ref = useRef<string | null>(null);
  const lastFullFrameRef = useRef<string | null>(null);
  const pendingBoardRef = useRef<{ hash: string; count: number } | null>(null);
  const boardVisibleRef = useRef<boolean>(false);
  const sourceKeyRef = useRef<string>("__default__");
  const boardCropRef = useRef<BoardCropRect | null>(boardCrop);
  const logEnabledRef = useRef(logEnabled);
  const lastRecognizedAtRef = useRef<number>(0);
  const processSeqRef = useRef<number>(0);
  const captureEpochRef = useRef<number>(0);
  const activeSourceRef = useRef<CixinCaptureSource | null>(null);
  const activeObsTargetRef = useRef<string | null>(null);
  const obsReconnectAttemptsRef = useRef<number>(0);
  const obsConnectBusyRef = useRef<boolean>(false);
  const strategyRef = useRef<StrategyMode>(strategy);
  const prefsRef = useRef<CixinPrefs>(prefs);
  const currentLocationRef = useRef<CurrentLocation | null>(currentLocation);
  const manualLocSeqRef = useRef<number>(0);
  const shareTimerRef = useRef<number | null>(null);
  const shareCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastThumbRef = useRef<Uint8ClampedArray | null>(null);
  const sharingRef = useRef(false);

  useEffect(() => {
    logEnabledRef.current = logEnabled;
  }, [logEnabled]);
  useEffect(() => {
    sourceKeyRef.current = sourceKey;
  }, [sourceKey]);
  useEffect(() => {
    boardCropRef.current = boardCrop;
  }, [boardCrop]);
  useEffect(() => {
    strategyRef.current = strategy;
  }, [strategy]);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);
  useEffect(() => {
    currentLocationRef.current = currentLocation;
  }, [currentLocation]);

  useEffect(() => {
    return subscribeObsConnection((connected) => {
      setObsConnected(connected);
    });
  }, []);

  const engineResult = useMemo(
    () => recommendMoves(boardState, strategy, prefs, currentLocation),
    [boardState, strategy, prefs, currentLocation],
  );

  const recByIdx = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of engineResult.recommendations) m.set(r.idx, r.rank);
    return m;
  }, [engineResult.recommendations]);

  const legalSet = useMemo(() => new Set(engineResult.legalMoves), [engineResult.legalMoves]);

  const pushOverlay = useCallback(
    (
      nextBoard: BoardState,
      nextStrategy: StrategyMode,
      nextPrefs: CixinPrefs,
      nextSharing: boolean,
      nextLoc: CurrentLocation | null,
      nextStatus?: string,
    ) => {
      if (!cixin.available) return;
      const locText = nextLoc
        ? nextLoc.x !== undefined && nextLoc.y !== undefined
          ? `${MAP_DEFS[nextLoc.mapId].name}(${nextLoc.x},${nextLoc.y})`
          : MAP_DEFS[nextLoc.mapId].name
        : undefined;
      const canToggle = Boolean(activeObsTargetRef.current || activeSourceRef.current);
      const payload: CixinOverlayPayload = {
        board: nextBoard,
        strategy: nextStrategy,
        prefs: nextPrefs,
        sharing: nextSharing,
        canToggleCapture: canToggle,
        result: recommendMoves(nextBoard, nextStrategy, nextPrefs, nextLoc),
        statusText: nextStatus,
        currentLocationName: locText,
      };
      void emitTo("quick-pad", CIXIN_EV.boardUpdated, payload).catch(() => {});
    },
    [],
  );

  useEffect(() => {
    pushOverlay(boardState, strategy, prefs, sharing, currentLocation, statusMsg);
  }, [boardState, strategy, prefs, sharing, currentLocation, statusMsg, pushOverlay]);

  useEffect(() => {
    setCixinBackgroundState({ active: sharing, label: shareLabel });
  }, [sharing, shareLabel]);

  /**
   * HUD 左上角 `地图名[X, Y]` 识别：优先走抓鬼内置 PP-OCRv6 Small，失败回退 Windows OCR。
   */
  const recognizeHudText = useCallback(async (hudCropBase64: string): Promise<string> => {
    if (!cixin.available || !hudCropBase64) return "";
    if (zhuagui.available) {
      try {
        const regions = await zhuagui.recognize(hudCropBase64, { modelId: "ocr-small" });
        const text = readRows(regions.filter((r) => r.confidence >= 0.45));
        if (text.trim()) return text;
      } catch {
        // PP-OCRv6 不可用或报错时静默回退 Windows OCR
      }
    }
    try {
      return await cixin.ocrHud(hudCropBase64);
    } catch {
      return "";
    }
  }, []);

  const applyVisionResult = useCallback(
    (
      res: VisionResult,
      seq: number,
      silentIfNotBoard: boolean,
      force = false,
      silentIfUnchanged = false,
    ) => {
      if (seq !== processSeqRef.current) return;
      if (!res.found || !res.board) {
        if (!silentIfNotBoard) {
          toast(res.reason ?? "未检测到善恶棋盘", "err");
        }
        return;
      }

      const now = Date.now();
      // 超过 10 分钟无新识图，视为新一轮活动，自动清理旧位置记忆（即使盘面未变也触发过期清理）
      const expired = lastRecognizedAtRef.current > 0 && now - lastRecognizedAtRef.current > 10 * 60 * 1000;
      if (expired) {
        prevBoardRef.current = null;
        currentLocationRef.current = null;
        setCurrentLocation(null);
      }

      const hash = res.board.join("");
      const boardChanged = hash !== lastBoardHashRef.current;
      if (!force && !boardChanged) {
        if (!silentIfUnchanged) {
          setStatusMsg("盘面未变化（已复用当前推荐）");
        }
        return;
      }

      const prevBoardBefore = expired ? null : prevBoardRef.current;
      const prevLocBefore = expired ? null : currentLocationRef.current;
      let nextLoc = prevLocBefore;
      if (prevBoardBefore && boardChanged) {
        const inferred = inferLocationFromBoardDiff(prevBoardBefore, res.board);
        if (inferred !== undefined) {
          nextLoc = inferred;
          currentLocationRef.current = inferred;
          setCurrentLocation(inferred);
        }
      }

      // 立即提交盘面与推荐，绝不被 HUD OCR 阻塞
      lastBoardHashRef.current = hash;
      lastRecognizedAtRef.current = now;
      prevBoardRef.current = res.board;
      setBoardState(res.board);
      setHasRecognized(true);

      const curStrategy = strategyRef.current;
      const curPrefs = prefsRef.current;
      const prevTop1 = lastTop1Ref.current;
      const nextEngine = recommendMoves(res.board, curStrategy, curPrefs, nextLoc);
      lastTop1Ref.current = nextEngine.recommendations[0]?.label ?? null;
      if (nextEngine.recommendations.length > 0) {
        setSelectedIdx(nextEngine.recommendations[0].idx);
      }
      const formatStatus = (loc: CurrentLocation | null) => {
        const locCoord =
          loc?.x !== undefined && loc?.y !== undefined ? `(${loc.x},${loc.y})` : "";
        const locLabel = loc ? ` · 所在:${MAP_DEFS[loc.mapId].name}${locCoord}` : "";
        return res.reason
          ? res.reason
          : `已识别（白 ${nextEngine.counts.white} : 黑 ${nextEngine.counts.black}${locLabel}）`;
      };
      setStatusMsg(formatStatus(nextLoc));

      const flushMatchLog = (ocrLoc: { mapId: MapId; x?: number; y?: number } | null) => {
        if (!logEnabledRef.current || !prevBoardBefore || !boardChanged) return;
        const entry = buildMatchLogEntry({
          ts: now,
          prevBoard: prevBoardBefore,
          nextBoard: res.board!,
          prevLoc: prevLocBefore,
          ocrLoc,
          strategy: curStrategy,
          recommendedTop1: prevTop1,
        });
        if (entry) {
          setMatchLog((prev) => {
            const next = [...prev, entry].slice(-600);
            saveMatchLog(next);
            return next;
          });
        }
      };

      // HUD OCR 异步执行：不阻塞下一次抓帧与落子推荐
      if (res.hudCropBase64 && cixin.available) {
        const locSeqAtStart = manualLocSeqRef.current;
        void recognizeHudText(res.hudCropBase64).then((ocrText) => {
          if (seq !== processSeqRef.current) return;
          const hudLoc = parseHudOcrText(ocrText);
          if (hudLoc && locSeqAtStart === manualLocSeqRef.current) {
            const freshLoc: CurrentLocation = {
              mapId: hudLoc.mapId,
              x: hudLoc.x,
              y: hudLoc.y,
              source: "ocr_hud",
            };
            currentLocationRef.current = freshLoc;
            setCurrentLocation(freshLoc);
            const refinedEngine = recommendMoves(res.board!, strategyRef.current, prefsRef.current, freshLoc);
            lastTop1Ref.current = refinedEngine.recommendations[0]?.label ?? null;
            if (refinedEngine.recommendations.length > 0) {
              setSelectedIdx(refinedEngine.recommendations[0].idx);
            }
            setStatusMsg(formatStatus(freshLoc));
          }
          flushMatchLog(hudLoc ? { mapId: hudLoc.mapId, x: hudLoc.x, y: hudLoc.y } : null);
        });
      } else {
        flushMatchLog(null);
      }
    },
    [recognizeHudText, toast],
  );

  const applyVisionResultRef = useRef(applyVisionResult);
  useEffect(() => {
    applyVisionResultRef.current = applyVisionResult;
  }, [applyVisionResult]);

  const processImageSource = useCallback(
    async (source: Blob | string, silentIfNotBoard: boolean, force = false) => {
      const seq = ++processSeqRef.current;
      try {
        const dataUrl = typeof source === "string" ? source : await blobToDataUrl(source);
        if (seq !== processSeqRef.current) return;
        lastFullFrameRef.current = dataUrl;
        const res = await recognizeBoardFromSource(dataUrl, {
          boardRect: boardCropRef.current,
        });
        applyVisionResult(res, seq, silentIfNotBoard, force, false);
      } catch (e) {
        if (!silentIfNotBoard) {
          toast(e instanceof Error ? e.message : "识图失败", "err");
        }
      }
    },
    [applyVisionResult, toast],
  );

  const stopShare = useCallback((silent = false) => {
    captureEpochRef.current += 1;
    processSeqRef.current += 1;
    if (shareTimerRef.current !== null) {
      window.clearTimeout(shareTimerRef.current);
      shareTimerRef.current = null;
    }
    lastThumbRef.current = null;
    pendingBoardRef.current = null;
    boardVisibleRef.current = false;
    obsReconnectAttemptsRef.current = 0;
    sharingRef.current = false;
    setSharing(false);
    if (!silent) {
      setStatusMsg("已停止实时识别");
    }
  }, []);

  useEffect(() => {
    return () => {
      // 卸载慈心工具时不关闭全局共享 OBS 连接（抓鬼可能仍在使用）
      stopShare(true);
    };
  }, [stopShare]);

  const checkAndRecognizeCanvas = useCallback(
    (source: HTMLImageElement, w: number, h: number, epoch: number): boolean => {
      if (w < 200 || h < 200 || epoch !== captureEpochRef.current) return false;
      const crop = boardCropRef.current;
      // 第 1 层：64×36 极低分辨率缩略图对比（锁定框选时仅采样框选区域）
      const tw = 64;
      const th = 36;
      if (!thumbCanvasRef.current) {
        const c = document.createElement("canvas");
        c.width = tw;
        c.height = th;
        thumbCanvasRef.current = c;
      }
      const tCtx = thumbCanvasRef.current.getContext("2d", { willReadFrequently: true });
      if (!tCtx) return false;
      if (crop) {
        const sx = Math.max(0, Math.floor(w * crop.x));
        const sy = Math.max(0, Math.floor(h * crop.y));
        const sw = Math.max(16, Math.min(w - sx, Math.round(w * crop.w)));
        const sh = Math.max(16, Math.min(h - sy, Math.round(h * crop.h)));
        tCtx.drawImage(source, sx, sy, sw, sh, 0, 0, tw, th);
      } else {
        tCtx.drawImage(source, 0, 0, tw, th);
      }
      const tData = tCtx.getImageData(0, 0, tw, th).data;
      const prevThumb = lastThumbRef.current;
      const diffThreshold = crop ? 1.8 : 1.5;
      if (prevThumb && prevThumb.length === tData.length) {
        let diffSum = 0;
        for (let i = 0; i < tData.length; i += 4) {
          diffSum +=
            Math.abs(tData[i] - prevThumb[i]) +
            Math.abs(tData[i + 1] - prevThumb[i + 1]) +
            Math.abs(tData[i + 2] - prevThumb[i + 2]);
        }
        if (diffSum / (tw * th * 3) < diffThreshold) {
          return true;
        }
      }

      // 第 2 层：复用 shareCanvasRef 避免二次 putImageData，且先跳过 3× HUD 裁剪编码
      if (!shareCanvasRef.current) {
        shareCanvasRef.current = document.createElement("canvas");
      }
      const canvas = shareCanvasRef.current;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return false;
      ctx.drawImage(source, 0, 0, w, h);
      const res = recognizeBoardFromImageData(ctx.getImageData(0, 0, w, h), {
        boardRect: crop,
        sourceCanvas: canvas,
        skipHudCrop: true,
      });
      if (epoch !== captureEpochRef.current) return false;

      // 关键修复：仅在确实识别出合法盘面后才提交 lastThumbRef，防止淡入/动画帧锁死导致漏识
      const minConf = crop ? 0.5 : 0.55;
      if (!res.found || !res.board || !res.rect || res.reason || res.confidence < minConf) {
        pendingBoardRef.current = null;
        if (boardVisibleRef.current) {
          boardVisibleRef.current = false;
          if (lastBoardHashRef.current) {
            setStatusMsg("棋盘已关闭或遮挡（保留上次推荐，等待重新打开…）");
          }
        }
        return false;
      }

      const hash = res.board.join("");
      if (hash === lastBoardHashRef.current) {
        pendingBoardRef.current = null;
        if (!boardVisibleRef.current) {
          boardVisibleRef.current = true;
          setStatusMsg("棋盘已重新打开（盘面未变化，已复用当前推荐）");
        }
        lastThumbRef.current = new Uint8ClampedArray(tData);
        return true;
      }

      // 时序防抖：单回合自然推进（新增 1~2 子且无已占格消失）或标准 4 子开局立即提交；
      // 其余跳变需连续 2 帧一致才提交，防止动画过渡/半遮挡/瞬间噪点导致浮窗乱跳
      const prev = prevBoardRef.current;
      let isNaturalProgression = false;
      if (!prev) {
        const total = res.board.reduce<number>((acc, v) => acc + (v !== 0 ? 1 : 0), 0);
        isNaturalProgression =
          total === 4 &&
          res.board[27] === 1 &&
          res.board[28] === 2 &&
          res.board[35] === 2 &&
          res.board[36] === 1;
      } else {
        let added = 0;
        let vanished = 0;
        for (let i = 0; i < 64; i++) {
          if (prev[i] === 0 && res.board[i] !== 0) added++;
          else if (prev[i] !== 0 && res.board[i] === 0) vanished++;
        }
        isNaturalProgression = vanished === 0 && added >= 1 && added <= 2;
      }

      if (!isNaturalProgression) {
        const pending = pendingBoardRef.current;
        if (pending && pending.hash === hash) {
          pending.count += 1;
        } else {
          pendingBoardRef.current = { hash, count: 1 };
        }
        if ((pendingBoardRef.current?.count ?? 0) < 2) {
          return false;
        }
      }

      pendingBoardRef.current = null;
      boardVisibleRef.current = true;
      lastThumbRef.current = new Uint8ClampedArray(tData);

      // 第 3 层：仅盘面哈希变化时才生成 3× HUD 裁剪图并派发异步 OCR
      const isSingleWindowSource =
        sourceKeyRef.current.startsWith("win:") || sourceKeyRef.current.startsWith("obs:input:");
      res.hudCropBase64 = cixin.available
        ? extractHudCropBase64(canvas, w, h, res.rect, isSingleWindowSource)
        : null;
      const seq = ++processSeqRef.current;
      applyVisionResultRef.current(res, seq, true, false, true);
      return true;
    },
    [],
  );

  /**
   * 链式单帧捕获调度（对齐抓鬼 captureEpoch + 动态 setTimeout 模式），杜绝并发积压与旧源回写。
   */
  const captureOneFrame = useCallback(
    async function capture(epoch: number) {
      if (epoch !== captureEpochRef.current || !sharingRef.current) return;
      let customScheduled = false;
      let boardStable = false;
      const isObsMode = Boolean(activeObsTargetRef.current);
      try {
        // OBS WebSocket 共享直连截图（含自动退避重连）
        const obsTarget = activeObsTargetRef.current;
        if (obsTarget) {
          let activeClient = getSharedObsClient();
          if (!activeClient) {
            const attempt = obsReconnectAttemptsRef.current + 1;
            if (attempt <= OBS_RECONNECT_DELAYS_MS.length) {
              obsReconnectAttemptsRef.current = attempt;
              setObsConnected(false);
              setStatusMsg(`OBS 连接断开，正在第 ${attempt}/${OBS_RECONNECT_DELAYS_MS.length} 次重连…`);
              const cfg = loadObsConfig();
              try {
                activeClient = await connectSharedObsClient(cfg.url, cfg.password, 3500, true);
                if (epoch !== captureEpochRef.current) return;
                obsReconnectAttemptsRef.current = 0;
                setObsConnected(true);
                setStatusMsg(`OBS 已重连：${obsTarget}`);
              } catch {
                if (epoch === captureEpochRef.current) {
                  customScheduled = true;
                  shareTimerRef.current = window.setTimeout(
                    () => void capture(epoch),
                    OBS_RECONNECT_DELAYS_MS[attempt - 1],
                  );
                }
                return;
              }
            } else {
              obsReconnectAttemptsRef.current = 0;
              stopShare(true);
              setObsConnected(false);
              setStatusMsg("OBS WebSocket 重连失败，请检查 OBS 后重新连接");
              toast("OBS WebSocket 已断开", "err");
              customScheduled = true;
              return;
            }
          } else {
            obsReconnectAttemptsRef.current = 0;
          }
          const dataUrl = await activeClient.getSourceScreenshot(obsTarget);
          if (epoch !== captureEpochRef.current) return;
          lastFullFrameRef.current = dataUrl;
          const img = await loadImageElement(dataUrl);
          if (epoch !== captureEpochRef.current) return;
          boardStable = checkAndRecognizeCanvas(img, img.naturalWidth, img.naturalHeight, epoch);
          return;
        }

        // 桌面端原生抓屏
        const nativeSource = activeSourceRef.current;
        if (nativeSource && cixin.available) {
          const frame = await cixin.captureFrame(nativeSource.id);
          if (epoch !== captureEpochRef.current) return;
          const dataUrl = `data:${frame.mime};base64,${frame.dataBase64}`;
          lastFullFrameRef.current = dataUrl;
          const img = await loadImageElement(dataUrl);
          if (epoch !== captureEpochRef.current) return;
          boardStable = checkAndRecognizeCanvas(img, img.naturalWidth, img.naturalHeight, epoch);
        }
      } catch (e) {
        if (epoch !== captureEpochRef.current) return;
        const msg = e instanceof Error ? e.message : String(e);
        // OBS 模式下不因“已断开”停用，交由 finally 调度下一拍触发退避重连
        if (!isObsMode && /已关闭|已最小化/.test(msg)) {
          stopShare(true);
          setStatusMsg(msg);
          toast(msg, "err");
          customScheduled = true;
        }
      } finally {
        if (epoch === captureEpochRef.current && sharingRef.current && !customScheduled) {
          // 动态节拍：等待玩家打开棋盘时 350ms 快速捕捉；已稳定看到棋盘时 650ms 省资源
          const nextDelay = boardStable ? 650 : 350;
          shareTimerRef.current = window.setTimeout(() => void capture(epoch), nextDelay);
        }
      }
    },
    [checkAndRecognizeCanvas, stopShare, toast],
  );

  const refreshObsTargets = useCallback(async () => {
    const client = getSharedObsClient();
    if (!client) return;
    setPickerLoading(true);
    try {
      const targets = await client.listCaptureTargetsWithThumbs();
      setPickerObsTargets(targets);
      setPickerSelectedId((prev) => {
        if (prev && targets.some((t) => `${t.kind}:${t.name}` === prev)) return prev;
        return targets[0] ? `${targets[0].kind}:${targets[0].name}` : "";
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "获取 OBS 采集源失败", "err");
    } finally {
      setPickerLoading(false);
    }
  }, [toast]);

  async function handleConnectObs() {
    if (obsConnectBusyRef.current) return;
    if (getSharedObsClient()) {
      await refreshObsTargets();
      return;
    }
    saveObsConfig(obsConfig);
    obsConnectBusyRef.current = true;
    setObsConnecting(true);
    try {
      const client = await connectSharedObsClient(obsConfig.url, obsConfig.password);
      setObsConnected(true);
      const targets = await client.listCaptureTargetsWithThumbs();
      setPickerObsTargets(targets);
      if (targets[0]) setPickerSelectedId(`${targets[0].kind}:${targets[0].name}`);
      const inputCount = targets.filter((t) => t.kind === "input").length;
      const sceneCount = targets.filter((t) => t.kind === "scene").length;
      toast(`已连接 OBS（发现 ${inputCount} 个采集源，${sceneCount} 个场景）`);
    } catch (e) {
      setObsConnected(false);
      toast(e instanceof Error ? e.message : "连接 OBS 失败", "err");
    } finally {
      obsConnectBusyRef.current = false;
      setObsConnecting(false);
    }
  }

  function handleDisconnectObs() {
    if (activeObsTargetRef.current) {
      stopShare(true);
      activeObsTargetRef.current = null;
    }
    closeSharedObsClient();
    setObsConnected(false);
    setPickerObsTargets([]);
    setPickerSelectedId("");
    toast("已断开 OBS 共享连接");
  }

  const refreshCaptureSources = useCallback(async () => {
    if (pickerKind === "obs") {
      await refreshObsTargets();
      return;
    }
    if (!cixin.available) return;
    setPickerLoading(true);
    try {
      const list = await cixin.listCaptureSources();
      setPickerSources(list);
      setPickerSelectedId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        const firstSame = list.find((s) => s.kind === pickerKind);
        return firstSame?.id ?? list[0]?.id ?? "";
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "枚举窗口列表失败", "err");
    } finally {
      setPickerLoading(false);
    }
  }, [pickerKind, refreshObsTargets, toast]);

  const applySourceKey = useCallback((nextKey: string) => {
    sourceKeyRef.current = nextKey;
    setSourceKey(nextKey);
    const saved = loadBoardCropRect(nextKey);
    boardCropRef.current = saved;
    setBoardCrop(saved);
  }, []);

  const resetBoardTrackingForNewSource = useCallback(() => {
    lastThumbRef.current = null;
    lastBoardHashRef.current = "";
    prevBoardRef.current = null;
    lastTop1Ref.current = null;
    lastFullFrameRef.current = null;
    lastRecognizedAtRef.current = 0;
    pendingBoardRef.current = null;
    boardVisibleRef.current = false;
  }, []);

  const startNativeCapture = useCallback(
    (source: CixinCaptureSource) => {
      stopShare(true);
      activeObsTargetRef.current = null;
      activeSourceRef.current = source;
      const nextKey = source.kind === "screen" ? `screen:${source.title}` : `win:${source.title}`;
      applySourceKey(nextKey);
      resetBoardTrackingForNewSource();
      sharingRef.current = true;
      setShareLabel(source.title);
      setSharing(true);
      setInputMode("share");
      setStatusMsg(`实时识别中 · ${source.title}`);
      toast(`已开始识别「${source.title}」`);
      const epoch = captureEpochRef.current;
      void captureOneFrame(epoch);
    },
    [applySourceKey, captureOneFrame, resetBoardTrackingForNewSource, stopShare, toast],
  );

  const startObsCapture = useCallback(
    (targetName: string, kind: "input" | "scene") => {
      if (!getSharedObsClient()) {
        toast("OBS WebSocket 未连接", "err");
        return;
      }
      stopShare(true);
      activeSourceRef.current = null;
      activeObsTargetRef.current = targetName;
      applySourceKey(`obs:${kind}:${targetName}`);
      resetBoardTrackingForNewSource();
      sharingRef.current = true;
      setShareLabel(`OBS: ${targetName}`);
      setSharing(true);
      setInputMode("share");
      setStatusMsg(`OBS 直连识别中 · ${targetName}`);
      toast(`已连接 OBS ${kind === "input" ? "采集源" : "场景"}「${targetName}」`);
      const epoch = captureEpochRef.current;
      void captureOneFrame(epoch);
    },
    [applySourceKey, captureOneFrame, resetBoardTrackingForNewSource, stopShare, toast],
  );

  function handleOpenPicker() {
    setPickerOpen(true);
    if (!cixin.available && (pickerKind === "window" || pickerKind === "screen")) {
      setPickerKind("obs");
      void refreshObsTargets();
      return;
    }
    void refreshCaptureSources();
  }

  function handleConfirmPicker() {
    if (pickerKind === "obs") {
      const target = pickerObsTargets.find((t) => `${t.kind}:${t.name}` === pickerSelectedId);
      if (!target) {
        toast("请先连接 OBS 并选择一个采集源或场景", "err");
        return;
      }
      setPickerOpen(false);
      startObsCapture(target.name, target.kind);
      return;
    }
    const chosen = pickerSources.find((s) => s.id === pickerSelectedId);
    if (!chosen) {
      toast("请先选择一个窗口或屏幕", "err");
      return;
    }
    setPickerOpen(false);
    startNativeCapture(chosen);
  }

  // 打开框选棋盘弹窗（对齐抓鬼：金色虚线回显上次区域，重新拖拽替换，点保存生效）
  const openBoxSelector = useCallback(() => {
    const snap = lastFullFrameRef.current;
    if (!snap) {
      toast("请先开启实时识别或 Ctrl+V 粘贴一帧游戏画面，再框选棋盘", "err");
      return;
    }
    setBoxSnapshot(snap);
    setDragRect(null);
    setDragStart(null);
    setBoxCropPreview(null);
    setBoxTestResult(null);
    setBoxSelectOpen(true);
  }, [toast]);

  useEffect(() => {
    if (!boxSelectOpen || !boxSnapshot || dragStart || !dragRect || !isValidBoardCropRect(dragRect)) {
      if (!dragStart && !dragRect) setBoxCropPreview(null);
      return;
    }
    const img = boxImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const sx = Math.max(0, Math.floor(img.naturalWidth * dragRect.x));
    const sy = Math.max(0, Math.floor(img.naturalHeight * dragRect.y));
    const sw = Math.max(24, Math.min(img.naturalWidth - sx, Math.floor(img.naturalWidth * dragRect.w)));
    const sh = Math.max(24, Math.min(img.naturalHeight - sy, Math.floor(img.naturalHeight * dragRect.h)));
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    setBoxCropPreview(canvas.toDataURL("image/png"));
    setBoxTestResult(null);
  }, [boxSelectOpen, boxSnapshot, dragRect, dragStart]);

  const handleTestBoxCrop = useCallback(async () => {
    if (!boxSnapshot || !dragRect || !isValidBoardCropRect(dragRect)) return;
    setBoxTestResult({ busy: true });
    try {
      const res = await recognizeBoardFromSource(boxSnapshot, { boardRect: dragRect });
      if (!res.found || !res.board) {
        setBoxTestResult({
          busy: false,
          ok: false,
          error: res.reason ?? "未在框选区域内检测到 8×8 善恶棋盘",
        });
        return;
      }
      const eng = recommendMoves(res.board, strategy, prefs, currentLocation);
      const top = eng.recommendations[0];
      const topText = top ? ` · Top1 ${top.label} ${top.scene}(${top.x},${top.y})` : "";
      setBoxTestResult({
        busy: false,
        ok: true,
        summary: `白 ${eng.counts.white} : 黑 ${eng.counts.black}${topText}`,
      });
    } catch (e) {
      setBoxTestResult({
        busy: false,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }, [boxSnapshot, currentLocation, dragRect, prefs, strategy]);

  const handleSaveBoxCrop = useCallback(() => {
    if (!dragRect || !isValidBoardCropRect(dragRect)) return;
    saveBoardCropRect(sourceKeyRef.current, dragRect);
    boardCropRef.current = dragRect;
    setBoardCrop(dragRect);
    lastThumbRef.current = null;
    setBoxSelectOpen(false);
    setBoxSnapshot(null);
    toast("已保存并锁定棋盘区域");
    if (lastFullFrameRef.current) {
      void processImageSource(lastFullFrameRef.current, false, true);
    }
  }, [dragRect, processImageSource, toast]);

  const handleClearBoxCrop = useCallback(() => {
    removeBoardCropRect(sourceKeyRef.current);
    boardCropRef.current = null;
    setBoardCrop(null);
    lastThumbRef.current = null;
    setDragRect(null);
    setBoxCropPreview(null);
    setBoxTestResult(null);
    toast("已清除棋盘框选，恢复全图自动定位");
    if (lastFullFrameRef.current) {
      void processImageSource(lastFullFrameRef.current, true, true);
    }
  }, [processImageSource, toast]);

  useEffect(() => {
    if (!active) return;
    const onPaste = (ev: ClipboardEvent) => {
      const items = ev.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            ev.preventDefault();
            void processImageSource(file, false, true);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [active, processImageSource]);

  const overlaySyncRef = useRef({
    pushOverlay,
    boardState,
    strategy,
    prefs,
    sharing,
    currentLocation,
    statusMsg,
    stopShare,
    startObsCapture,
    startNativeCapture,
  });
  overlaySyncRef.current = {
    pushOverlay,
    boardState,
    strategy,
    prefs,
    sharing,
    currentLocation,
    statusMsg,
    stopShare,
    startObsCapture,
    startNativeCapture,
  };

  useEffect(() => {
    if (!cixin.available) return;
    const un1 = listen<StrategyMode>(CIXIN_EV.setStrategy, (ev) => {
      setStrategy(ev.payload);
    });
    const un2 = listen(CIXIN_EV.overlayReady, () => {
      const s = overlaySyncRef.current;
      s.pushOverlay(s.boardState, s.strategy, s.prefs, s.sharing, s.currentLocation, s.statusMsg);
    });
    const un3 = listen(CIXIN_EV.toggleCapture, () => {
      const s = overlaySyncRef.current;
      if (sharingRef.current) {
        s.stopShare(false);
      } else if (activeObsTargetRef.current && getSharedObsClient()) {
        const kind = sourceKeyRef.current.startsWith("obs:scene:") ? "scene" : "input";
        s.startObsCapture(activeObsTargetRef.current, kind);
      } else if (activeSourceRef.current && cixin.available) {
        s.startNativeCapture(activeSourceRef.current);
      }
    });
    return () => {
      void un1.then((fn) => fn());
      void un2.then((fn) => fn());
      void un3.then((fn) => fn());
    };
  }, []);

  async function handleOpenOverlay() {
    try {
      await cixin.openOverlay(loadSavedOverlaySize());
      pushOverlay(boardState, strategy, prefs, sharing, currentLocation, statusMsg);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    }
  }

  async function handlePasteClick() {
    if (!navigator.clipboard?.read) {
      toast("请直接按 Ctrl+V 粘贴截图，或将图片拖入棋盘区域");
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith("image/"));
        if (imgType) {
          const blob = await item.getType(imgType);
          await processImageSource(blob, false, true);
          return;
        }
      }
      toast("剪贴板中没有图片，请先截图后粘贴", "err");
    } catch {
      toast("请直接按 Ctrl+V 粘贴截图，或将图片拖入棋盘区域");
    }
  }

  function handleDrop(ev: DragEvent<HTMLDivElement>) {
    ev.preventDefault();
    const file = ev.dataTransfer.files?.[0];
    if (file && file.type.startsWith("image/")) {
      void processImageSource(file, false, true);
    }
  }

  function handleResetBoard() {
    const initial = createInitialBoard();
    lastBoardHashRef.current = "";
    prevBoardRef.current = null;
    setCurrentLocation(null);
    setBoardState(initial);
    setHasRecognized(false);
    setStatusMsg("已重置为开局 4 子");
  }

  function updatePrefs(patch: Partial<CixinPrefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    saveCixinPrefs(next);
  }

  function handleCellClick(cell: CellMeta) {
    if (!editMode) {
      setSelectedIdx(cell.idx);
      return;
    }
    const next = boardState.slice();
    const cur = next[cell.idx];
    const nextOwner: CellOwner = cur === 0 ? 1 : cur === 1 ? 2 : 0;
    next[cell.idx] = nextOwner;
    lastBoardHashRef.current = next.join("");
    prevBoardRef.current = next;
    setBoardState(next);
    setHasRecognized(true);
    setSelectedIdx(cell.idx);
  }

  const selected = BOARD_CELLS[selectedIdx];
  const selectedPos = POSITION_META[selected.posType];
  const selectedQuad = QUADRANT_META[selected.quadrant];
  const selectedData = selected.data;
  const selectedMap = selectedData ? MAP_DEFS[selectedData.mapId] : null;
  const selectedTask = selectedData?.task ? TASK_META[selectedData.task] : null;

  const mapMarkers = useMemo<MapMarker[]>(() => {
    if (!selectedData) return [];
    return BOARD_CELLS.filter((cell) => cell.data?.mapId === selectedData.mapId).map((cell) => ({
      boardLabel: cell.label,
      idx: cell.idx,
      x: cell.data!.x,
      y: cell.data!.y,
      taskLabel: cell.data?.task ? TASK_META[cell.data.task].short : "",
    }));
  }, [selectedData]);

  const activeMarker = useMemo<MapMarker | null>(() => {
    if (!selectedData) return null;
    return {
      boardLabel: selected.label,
      idx: selected.idx,
      x: selectedData.x,
      y: selectedData.y,
      taskLabel: selectedTask?.short ?? "",
    };
  }, [selected, selectedData, selectedTask]);

  return (
    <div
      className="cixin-scroll"
      style={{ display: active ? undefined : "none" }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <section className="card cixin-vision-bar" data-tauri-drag-region="false">
        <div className="cixin-vision-row">
          <SegmentedControl
            layoutId="cixin-input-mode"
            options={INPUT_MODE_OPTIONS}
            value={inputMode}
            onChange={setInputMode}
          />

          <div className="cixin-mode-actions">
            {inputMode === "share" &&
              (sharing ? (
                <>
                  <span className="cixin-status-chip on" title={shareLabel || "实时识别中"}>
                    <span className="cixin-watch-dot on" />
                    <span className="cixin-status-chip-text">{shareLabel || "实时识别中"}</span>
                  </span>
                  <button type="button" className="btn small" onClick={handleOpenPicker}>
                    切换画面
                  </button>
                  <button type="button" className="btn small primary" onClick={() => stopShare(false)}>
                    停止
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn small primary" onClick={handleOpenPicker}>
                    选择画面并开始
                  </button>
                  <span className="muted small">支持窗口、屏幕与 OBS 直连</span>
                </>
              ))}

            {inputMode === "paste" && (
              <>
                <button type="button" className="btn small primary" onClick={() => void handlePasteClick()}>
                  粘贴截图 (Ctrl+V)
                </button>
                <span className="muted small">或直接将图片拖入下方棋盘区域</span>
              </>
            )}

            <button
              type="button"
              className={boardCrop ? "btn small" : "btn small"}
              onClick={openBoxSelector}
              title={
                lastFullFrameRef.current
                  ? "可选：拖拽框选 8×8 善恶棋盘区域（单游戏窗口默认全图识别即可；全屏/多开时推荐框选）"
                  : "请先开启实时识别或 Ctrl+V 粘贴一帧画面"
              }
            >
              {boardCrop ? "已框选棋盘" : "框选棋盘"}
            </button>
          </div>

          <button type="button" className="btn small cixin-overlay-btn" onClick={() => void handleOpenOverlay()}>
            置顶悬浮窗
          </button>
        </div>

        <div className="cixin-prefs-row">
          <SegmentedControl
            layoutId="cixin-strategy"
            options={STRATEGY_OPTIONS}
            value={strategy}
            onChange={setStrategy}
          />
          <label className="cixin-check">
            <input
              type="checkbox"
              checked={prefs.avoidSlowTasks}
              onChange={(e) => updatePrefs({ avoidSlowTasks: e.target.checked })}
            />
            <span>避开猜拳/种花</span>
          </label>
          <label className="cixin-check">
            <input
              type="checkbox"
              checked={prefs.hasWestFlags}
              onChange={(e) => updatePrefs({ hasWestFlags: e.target.checked })}
            />
            <span>有西梁/宝象旗</span>
          </label>
          <label className="cixin-check">
            <span>所在地图</span>
            <select
              className="input"
              style={{ width: "auto", padding: "3px 6px", fontSize: 12 }}
              value={currentLocation?.mapId ?? ""}
              onChange={(e) => {
                const v = e.target.value as MapId | "";
                manualLocSeqRef.current += 1;
                const next = v ? { mapId: v, source: "manual" as const } : null;
                currentLocationRef.current = next;
                setCurrentLocation(next);
              }}
              title="连续识图时会自动根据左上角坐标或新落白子反推你刚去的地图，也可手动指定"
            >
              <option value="">自动/未知</option>
              {MAP_ORDER.map((id) => (
                <option key={id} value={id}>
                  {MAP_DEFS[id].name}
                </option>
              ))}
            </select>
          </label>
          <label className="cixin-check" title="开启后自动记录每回合前后盘面与落点到本地（仅存浏览器存储，不写入记账数据）">
            <input
              type="checkbox"
              checked={logEnabled}
              onChange={(e) => {
                const v = e.target.checked;
                setLogEnabled(v);
                saveMatchLogEnabled(v);
                toast(v ? "已开启对局日志采集" : "已暂停对局日志采集");
              }}
            />
            <span>记录日志{matchLog.length > 0 ? `(${matchLog.length})` : ""}</span>
          </label>
          {matchLog.length > 0 && (
            <>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  downloadMatchLogJsonl(matchLog);
                  toast(`已导出 ${matchLog.length} 条对局日志`);
                }}
              >
                导出日志
              </button>
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  const ok = await confirm({
                    title: "清空对局日志",
                    message: `确定清空已采集的 ${matchLog.length} 条慈心渡鬼对局日志吗？`,
                    okText: "清空",
                    danger: true,
                  });
                  if (!ok) return;
                  clearMatchLog();
                  setMatchLog([]);
                  toast("已清空对局日志");
                }}
              >
                清空日志
              </button>
            </>
          )}
          <div className="cixin-prefs-right">
            <button
              type="button"
              className={editMode ? "btn small primary" : "btn small"}
              onClick={() => setEditMode((v) => !v)}
              title="开启后点击棋格可手动修正 空/白/黑"
            >
              {editMode ? "纠错中" : "手动纠错"}
            </button>
            <button type="button" className="btn small" onClick={handleResetBoard}>
              重置开局
            </button>
            <span className="cixin-score-pill" title={statusMsg}>
              <span>
                白 {engineResult.counts.white} : 黑 {engineResult.counts.black}
              </span>
            </span>
          </div>
        </div>

      </section>

      {pickerOpen && (
        <Modal
          title="选择要识别的画面（窗口 / 屏幕 / OBS 直连）"
          width={680}
          onClose={() => setPickerOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPickerOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={!pickerSelectedId}
                onClick={handleConfirmPicker}
              >
                开始实时识别
              </button>
            </>
          }
        >
          <div className="cixin-picker-head">
            <SegmentedControl
              layoutId="cixin-capture-kind"
              options={PICKER_KIND_OPTIONS}
              value={pickerKind}
              onChange={(k) => {
                setPickerKind(k);
                setPickerSelectedId("");
                if (k === "obs") {
                  void refreshObsTargets();
                } else {
                  const first = pickerSources.find((s) => s.kind === k);
                  if (first) setPickerSelectedId(first.id);
                }
              }}
            />
            <button
              type="button"
              className="btn small"
              disabled={pickerLoading}
              onClick={() => void refreshCaptureSources()}
            >
              {pickerLoading ? "刷新中..." : "刷新列表"}
            </button>
          </div>

          {pickerKind === "obs" && (
            <div className="cixin-obs-bar">
              <input
                type="text"
                className="input"
                value={obsConfig.url}
                onChange={(e) => setObsConfig((c) => ({ ...c, url: e.target.value }))}
                placeholder="ws://127.0.0.1:4455"
                disabled={obsConnected}
              />
              <input
                type="password"
                className="input cixin-obs-pwd"
                value={obsConfig.password}
                onChange={(e) => setObsConfig((c) => ({ ...c, password: e.target.value }))}
                placeholder="WebSocket 密码（可选）"
                disabled={obsConnected}
              />
              <button
                type="button"
                className="btn small primary"
                disabled={obsConnecting}
                onClick={() => void handleConnectObs()}
              >
                {obsConnecting ? "连接中..." : obsConnected ? "刷新采集源" : "连接 OBS"}
              </button>
              {obsConnected && (
                <button type="button" className="btn small" onClick={handleDisconnectObs}>
                  断开
                </button>
              )}
            </div>
          )}

          {(pickerKind === "window" || pickerKind === "screen") && (
            <div className="cixin-picker-grid">
              {pickerSources
                .filter((s) => s.kind === pickerKind)
                .map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    className={
                      pickerSelectedId === src.id ? "cixin-picker-card active" : "cixin-picker-card"
                    }
                    onClick={() => setPickerSelectedId(src.id)}
                    onDoubleClick={() => {
                      setPickerSelectedId(src.id);
                      setPickerOpen(false);
                      startNativeCapture(src);
                    }}
                  >
                    <div className="cixin-picker-thumb">
                      {src.thumbBase64 ? (
                        <img src={`data:image/bmp;base64,${src.thumbBase64}`} alt={src.title} />
                      ) : (
                        <span className="muted small">无预览图</span>
                      )}
                    </div>
                    <div className="cixin-picker-title" title={src.title}>
                      {src.title}
                    </div>
                    <div className="cixin-picker-meta">
                      {src.width} × {src.height}
                    </div>
                  </button>
                ))}

              {!pickerLoading &&
                pickerSources.filter((s) => s.kind === pickerKind).length === 0 && (
                  <div className="muted small cixin-picker-empty">
                    {cixin.available
                      ? `未找到可用的${pickerKind === "window" ? "窗口" : "屏幕"}，请确认目标窗口未最小化后点「刷新列表」。`
                      : "窗口/屏幕原生捕获仅桌面版可用，浏览器预览请切换「OBS 直连」。"}
                  </div>
                )}
            </div>
          )}

          {pickerKind === "obs" && (
            <>
              {pickerObsTargets.some((t) => t.kind === "input") && (
                <>
                  <div className="zg-picker-section-title">采集源（推荐，无黑边更快）</div>
                  <div className="cixin-picker-grid">
                    {pickerObsTargets
                      .filter((t) => t.kind === "input")
                      .map((item) => {
                        const key = `input:${item.name}`;
                        return (
                          <button
                            key={key}
                            type="button"
                            className={pickerSelectedId === key ? "cixin-picker-card active" : "cixin-picker-card"}
                            onClick={() => setPickerSelectedId(key)}
                            onDoubleClick={() => {
                              setPickerSelectedId(key);
                              setPickerOpen(false);
                              startObsCapture(item.name, "input");
                            }}
                          >
                            <div className="cixin-picker-thumb">
                              {item.thumbDataUrl ? (
                                <img src={item.thumbDataUrl} alt={item.name} />
                              ) : (
                                <span className="muted small">无预览图</span>
                              )}
                            </div>
                            <div className="cixin-picker-title" title={item.name}>
                              {item.inCurrentScene ? "● " : ""}
                              {item.name}
                            </div>
                            <div className="cixin-picker-meta">
                              {item.inputKindLabel || "采集源"}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                </>
              )}

              {pickerObsTargets.some((t) => t.kind === "scene") && (
                <>
                  <div className="zg-picker-section-title">场景</div>
                  <div className="cixin-picker-grid">
                    {pickerObsTargets
                      .filter((t) => t.kind === "scene")
                      .map((sc) => {
                        const key = `scene:${sc.name}`;
                        return (
                          <button
                            key={key}
                            type="button"
                            className={pickerSelectedId === key ? "cixin-picker-card active" : "cixin-picker-card"}
                            onClick={() => setPickerSelectedId(key)}
                            onDoubleClick={() => {
                              setPickerSelectedId(key);
                              setPickerOpen(false);
                              startObsCapture(sc.name, "scene");
                            }}
                          >
                            <div className="cixin-picker-thumb">
                              {sc.thumbDataUrl ? (
                                <img src={sc.thumbDataUrl} alt={sc.name} />
                              ) : (
                                <span className="muted small">无预览图</span>
                              )}
                            </div>
                            <div className="cixin-picker-title" title={sc.name}>
                              {sc.isCurrent ? "● " : ""}
                              {sc.name}
                            </div>
                            <div className="cixin-picker-meta">
                              {sc.isCurrent ? "当前场景" : "OBS 场景"}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                </>
              )}

              {!pickerLoading && !obsConnected && (
                <div className="muted small cixin-picker-empty">
                  请在 OBS 开启「工具 → WebSocket 服务器设置」（默认端口 4455），然后点击上方「连接 OBS」。
                </div>
              )}

              {!pickerLoading && obsConnected && pickerObsTargets.length === 0 && (
                <div className="muted small cixin-picker-empty">
                  已连接 OBS，但未读取到采集源或场景，请点击「刷新采集源」。
                </div>
              )}
            </>
          )}
        </Modal>
      )}

      {boxSelectOpen && boxSnapshot && (
        <Modal
          title="拖拽框选善恶棋盘区域（按画面源记忆并锁定）"
          width={720}
          onClose={() => {
            setBoxSelectOpen(false);
            setBoxSnapshot(null);
          }}
        >
          <div className="zg-diag-body">
            <div className="muted small">
              单游戏窗口/OBS 采集源默认全图识别即可；若使用「整个屏幕」或多开平铺画面，建议按住鼠标左键拖出完整的 8×8 善恶棋盘矩形（可贴边框选），点击「保存棋盘区域」后按画面源锁定，不影响左上角地图坐标识别。
            </div>
            <div
              data-tauri-drag-region="false"
              style={{ position: "relative", flexShrink: 0, userSelect: "none", cursor: "crosshair", width: "100%", maxWidth: "100%", overflow: "hidden" }}
              onMouseDown={(e) => {
                const el = boxImgRef.current;
                if (!el) return;
                const r = el.getBoundingClientRect();
                const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                setDragStart({ x, y });
                setDragRect({ x, y, w: 0, h: 0 });
                setBoxCropPreview(null);
                setBoxTestResult(null);
              }}
              onMouseMove={(e) => {
                if (!dragStart) return;
                const el = boxImgRef.current;
                if (!el) return;
                const r = el.getBoundingClientRect();
                const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                setDragRect({
                  x: Math.min(dragStart.x, cx),
                  y: Math.min(dragStart.y, cy),
                  w: Math.abs(cx - dragStart.x),
                  h: Math.abs(cy - dragStart.y),
                });
              }}
              onMouseUp={() => setDragStart(null)}
              onMouseLeave={() => setDragStart(null)}
            >
              <img
                ref={boxImgRef}
                src={boxSnapshot}
                alt="游戏画面"
                draggable={false}
                style={{ display: "block", width: "100%", height: "auto" }}
              />
              {boardCrop && !dragRect && (
                <div
                  style={{
                    position: "absolute",
                    left: `${boardCrop.x * 100}%`,
                    top: `${boardCrop.y * 100}%`,
                    width: `${boardCrop.w * 100}%`,
                    height: `${boardCrop.h * 100}%`,
                    border: "2px dashed var(--gold)",
                    background: "color-mix(in srgb, var(--gold) 14%, transparent)",
                    pointerEvents: "none",
                  }}
                />
              )}
              {dragRect && dragRect.w > 0.01 && dragRect.h > 0.01 && (
                <div
                  style={{
                    position: "absolute",
                    left: `${dragRect.x * 100}%`,
                    top: `${dragRect.y * 100}%`,
                    width: `${dragRect.w * 100}%`,
                    height: `${dragRect.h * 100}%`,
                    border: "2px solid var(--red)",
                    background: "color-mix(in srgb, var(--red) 15%, transparent)",
                    pointerEvents: "none",
                  }}
                />
              )}
            </div>

            {boxCropPreview && (
              <div className="card zg-panel" style={{ padding: 10 }}>
                <div className="zg-panel-head" style={{ marginBottom: 6 }}>
                  <span className="small">
                    <b>裁剪预览</b>（保存后仅在此区域内识别棋盘，HUD 坐标仍从原图提取）
                  </span>
                  {dragRect && isValidBoardCropRect(dragRect) && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={boxTestResult?.busy}
                      onClick={() => void handleTestBoxCrop()}
                    >
                      {boxTestResult?.busy ? "试识中…" : "试识此区域"}
                    </button>
                  )}
                </div>
                <img
                  src={boxCropPreview}
                  alt="棋盘裁剪预览"
                  style={{ display: "block", maxWidth: "100%", maxHeight: 180, border: "1px solid var(--line)" }}
                />
                {boxTestResult && !boxTestResult.busy && (
                  <div className="small" style={{ marginTop: 6 }}>
                    {boxTestResult.ok ? (
                      <span>
                        识别成功：<b>{boxTestResult.summary}</b>
                      </span>
                    ) : (
                      <span style={{ color: "var(--red-dark)" }}>
                        未命中：{boxTestResult.error}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="zg-form-actions">
              <span className="muted small">
                {(() => {
                  if (!dragRect) {
                    return boardCrop ? "已用虚线标出上次框选区域，拖拽可重新框选" : "尚未框选";
                  }
                  if (isValidBoardCropRect(dragRect)) {
                    return `X ${Math.round(dragRect.x * 100)}% · Y ${Math.round(dragRect.y * 100)}% · 宽 ${Math.round(dragRect.w * 100)}% · 高 ${Math.round(dragRect.h * 100)}%`;
                  }
                  return "框选范围过小（宽高均需 ≥ 12%）";
                })()}
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                {boardCrop && (
                  <button type="button" className="btn" onClick={handleClearBoxCrop}>
                    清除框选
                  </button>
                )}
                <button
                  type="button"
                  className="btn primary"
                  disabled={!dragRect || !isValidBoardCropRect(dragRect)}
                  onClick={handleSaveBoxCrop}
                >
                  保存棋盘区域
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}


      <div className="cixin-layout">
        <section className="card cixin-board-card" data-tauri-drag-region="false">
          <div className="cixin-board-head">
            <h2>当前棋盘与推荐落点（① ② ③）</h2>
            <span className="muted small">
              {editMode ? "点击任意格修正：空 → 白 → 黑" : "可拖入截图或按 Ctrl+V 识别"}
            </span>
          </div>

          <div className="cixin-quad-banner" aria-hidden="true">
            <span>上半盘（1–4 行）：6 怪（左上野鬼血少 · 右上女娲稍厚）</span>
          </div>

          <div className="cixin-board-scroll">
            <div className="cixin-game-shell">
              <div className="cixin-game-titlebar">
                <span className="cixin-game-title-spacer" aria-hidden="true" />
                <span className="cixin-game-title">善 恶 棋</span>
                <span className="cixin-game-score">
                  白 {engineResult.counts.white} : 黑 {engineResult.counts.black}
                </span>
              </div>
              <div className="cixin-col-labels" aria-hidden="true">
                <span />
                {Array.from({ length: SIZE }, (_, c) => (
                  <span key={c}>{String.fromCharCode(65 + c)}</span>
                ))}
              </div>

              <div className="cixin-board-body">
                <div className="cixin-row-labels" aria-hidden="true">
                  {Array.from({ length: SIZE }, (_, r) => (
                    <span key={r}>{r + 1}</span>
                  ))}
                </div>
                <div className="cixin-game-wood">
                  <div className="cixin-grid" role="grid" aria-label="慈心渡鬼识图对局棋盘">
                    {BOARD_CELLS.map((cell) => {
                      const isSelected = selectedIdx === cell.idx;
                      const isDividerCol = cell.col === 3;
                      const isDividerRow = cell.row === 3;
                      const stone = boardState[cell.idx];
                      const rank = recByIdx.get(cell.idx);
                      const isLegal = stone === 0 && legalSet.has(cell.idx);
                      const isAlt = (cell.row + cell.col) % 2 === 1;

                      return (
                        <button
                          key={cell.idx}
                          type="button"
                          className={[
                            "cixin-cell",
                            cell.startPiece ? "pos-start" : "pos-inner",
                            isAlt ? "is-alt" : "",
                            isLegal ? "is-legal" : "",
                            stone !== 0 ? "has-stone" : "",
                            rank === 1 ? "rec-1" : rank === 2 ? "rec-2" : rank === 3 ? "rec-3" : "",
                            isSelected ? "selected" : "",
                            isDividerCol ? "div-right" : "",
                            isDividerRow ? "div-bottom" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => handleCellClick(cell)}
                          title={
                            cell.data
                              ? `${cell.label} · ${cell.data.scene} (${cell.data.x}, ${cell.data.y})`
                              : `${cell.label} · 开局中心`
                          }
                        >
                          {cell.data ? (
                            <span className="cixin-cell-inner">
                              <span className="cixin-cell-top">
                                <span className="cixin-cell-pos">{cell.label}</span>
                              </span>
                              <span className="cixin-cell-scene">{cell.data.scene}</span>
                              <span className="cixin-cell-coord">
                                {cell.data.x},{cell.data.y}
                              </span>
                            </span>
                          ) : null}

                          {(hasRecognized || !cell.startPiece || stone !== 0) && stone !== 0 && (
                            <span className="cixin-cell-stone">
                              <span className={`cixin-piece mini ${stone === 1 ? "white" : "black"}`} />
                            </span>
                          )}

                          {rank && <span className={`cixin-rec-badge rank-${rank}`}>{rank}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="cixin-quad-banner bottom" aria-hidden="true">
            <span>下半盘（5–8 行）：8 怪（左下方天将在左小怪慢 · 右下方天将在右小怪快）</span>
          </div>
        </section>

        <aside className="card cixin-panel" data-tauri-drag-region="false">
          {engineResult.recommendations.length > 0 ? (
            <div className="cixin-rec-list">
              {engineResult.recommendations.map((rec) => (
                <button
                  key={rec.idx}
                  type="button"
                  className={selectedIdx === rec.idx ? "cixin-rec-item active" : "cixin-rec-item"}
                  onClick={() => setSelectedIdx(rec.idx)}
                >
                  <span className={`cixin-rec-rank rank-${rec.rank}`}>{rec.rank}</span>
                  <span className="cixin-rec-main">
                    <span className="cixin-rec-title">
                      {rec.label} · {rec.scene} ({rec.x},{rec.y})
                    </span>
                    <span className="cixin-rec-sub">
                      翻 {rec.flips} 子 · {rec.reason}
                    </span>
                    {rec.route && (
                      <span className="cixin-rec-sub">路线：{rec.route.label}</span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="cixin-detail-block muted-box">
              <p className="small">当前盘面暂无合法落点，可点击「识别最新截图」或「手动纠错」。</p>
            </div>
          )}

          <div className="cixin-detail-head">
            <span className="cixin-coord-badge">{selected.label}</span>
            <div className="cixin-detail-main">
              <div className="cixin-detail-title">
                {selectedData ? `${selectedData.scene} (${selectedData.x}, ${selectedData.y})` : "开局中心格"}
              </div>
              <div className="cixin-badges">
                {selectedTask && <span className={`cixin-pill ${selectedTask.className}`}>{selectedTask.label}</span>}
                <span className={`cixin-pill ${selectedPos.className}`}>{selectedPos.label}</span>
                {selectedMap?.hasFlag && <span className="cixin-pill flag">导标旗直达</span>}
                {selectedMap?.fixedBattle && <span className="cixin-pill fixed">固定战斗区</span>}
              </div>
            </div>
          </div>

          {selectedMap && activeMarker && (() => {
            const route = resolveBestRoute(selected.idx, prefs, currentLocation);
            const entryMarker =
              route?.entryX !== undefined && route?.entryY !== undefined
                ? { x: route.entryX, y: route.entryY, label: route.shortLabel }
                : null;
            return (
              <>
                <CixinMapCanvas
                  map={selectedMap}
                  active={activeMarker}
                  siblings={mapMarkers}
                  entryMarker={entryMarker}
                  onSelectMarker={setSelectedIdx}
                />
                {route && (
                  <p className="small" style={{ margin: "4px 0 0" }}>
                    推荐路线：<strong>{route.label}</strong>
                  </p>
                )}
                <p className="muted small cixin-map-desc">{selectedMap.desc}</p>
              </>
            );
          })()}

          {selectedTask && (
            <div className="cixin-detail-block">
              <div className="cixin-detail-label">
                <span className={`cixin-swatch ${selectedTask.className}`} aria-hidden="true" />
                <span>任务应对（{selectedTask.label}）</span>
              </div>
              <p className="small">{selectedTask.tip}</p>
            </div>
          )}

          <div className="cixin-detail-block">
            <div className="cixin-detail-label">
              <span className={`cixin-swatch ${selectedQuad.className}`} aria-hidden="true" />
              <span>
                {selectedPos.label} · {selectedQuad.label}
              </span>
            </div>
            <p className="small">{selectedPos.advice}</p>
            <p className="muted small">{selectedQuad.advice}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

/**
 * 独立 Tab：纯善恶棋盘位置图（不含识图栏，保持清爽）
 */
function BoardReference() {
  const [view, setView] = useState<ViewMode>("map");
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [activeLegend, setActiveLegend] = useState<string | null>(null);
  const [hoverLegend, setHoverLegend] = useState<string | null>(null);

  const highlightKey = hoverLegend ?? activeLegend;
  const selected = BOARD_CELLS[selectedIdx];
  const selectedPos = POSITION_META[selected.posType];
  const selectedQuad = QUADRANT_META[selected.quadrant];
  const selectedData = selected.data;
  const selectedMap = selectedData ? MAP_DEFS[selectedData.mapId] : null;
  const selectedTask = selectedData?.task ? TASK_META[selectedData.task] : null;

  const legends = useMemo<LegendItem[]>(() => {
    if (view === "map") {
      return [
        ...MAP_ORDER.map((id) => ({
          key: id,
          label: MAP_DEFS[id].name,
          className: `map-${id}`,
          count: BOARD_CELLS.filter((cell) => cell.data?.mapId === id).length,
        })),
        { key: "start", label: "开局中心", className: "pos-start", count: 4 },
      ];
    }
    if (view === "task") {
      const taskOrder: TaskKind[] = ["battle", "archery", "rps", "seed"];
      return [
        ...taskOrder.map((key) => ({
          key,
          label: TASK_META[key].label,
          className: TASK_META[key].className,
          count: BOARD_CELLS.filter((cell) => cell.data?.task === key).length,
        })),
        { key: "start", label: "开局中心", className: "pos-start", count: 4 },
      ];
    }
    if (view === "weight") {
      const order: PositionType[] = ["corner", "edge", "inner", "c-pos", "x-pos", "start"];
      return order.map((key) => ({
        key,
        label: POSITION_META[key].label,
        className: POSITION_META[key].className,
        count: BOARD_CELLS.filter((cell) => cell.posType === key).length,
      }));
    }
    const order: QuadrantKey[] = ["nw", "ne", "sw", "se"];
    return order.map((key) => ({
      key,
      label: `${QUADRANT_META[key].short}（${QUADRANT_META[key].monsters}）`,
      className: QUADRANT_META[key].className,
      count: BOARD_CELLS.filter((cell) => cell.quadrant === key).length,
    }));
  }, [view]);

  const mapMarkers = useMemo<MapMarker[]>(() => {
    if (!selectedData) return [];
    return BOARD_CELLS.filter((cell) => cell.data?.mapId === selectedData.mapId).map((cell) => ({
      boardLabel: cell.label,
      idx: cell.idx,
      x: cell.data!.x,
      y: cell.data!.y,
      taskLabel: cell.data?.task ? TASK_META[cell.data.task].short : "",
    }));
  }, [selectedData]);

  const activeMarker = useMemo<MapMarker | null>(() => {
    if (!selectedData) return null;
    return {
      boardLabel: selected.label,
      idx: selected.idx,
      x: selectedData.x,
      y: selectedData.y,
      taskLabel: selectedTask?.short ?? "",
    };
  }, [selected, selectedData, selectedTask]);

  function handleViewChange(next: ViewMode) {
    setView(next);
    setActiveLegend(null);
    setHoverLegend(null);
  }

  function handleLegendClick(key: string) {
    setActiveLegend((prev) => (prev === key ? null : key));
  }

  function getCellColorClass(cell: CellMeta): string {
    if (view === "map") {
      if (cell.startPiece) return "pos-start";
      return cell.data ? `map-${cell.data.mapId}` : "pos-inner";
    }
    if (view === "task") {
      if (cell.startPiece) return "pos-start";
      return cell.data?.task ? TASK_META[cell.data.task].className : "pos-inner";
    }
    if (view === "weight") return POSITION_META[cell.posType].className;
    return QUADRANT_META[cell.quadrant].className;
  }

  function getCellFilterKey(cell: CellMeta): string {
    if (view === "map") return cell.startPiece ? "start" : cell.data?.mapId ?? "none";
    if (view === "task") return cell.startPiece ? "start" : cell.data?.task ?? "none";
    if (view === "weight") return cell.posType;
    return cell.quadrant;
  }

  return (
    <div className="cixin-scroll">
      <div className="cixin-layout">
        <section className="card cixin-board-card" data-tauri-drag-region="false">
          <div className="cixin-board-head">
            <h2>善恶棋盘位置图（8×8）</h2>
            <div className="cixin-mode-btns">
              <button
                type="button"
                className={view === "map" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("map")}
              >
                按地图
              </button>
              <button
                type="button"
                className={view === "task" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("task")}
              >
                任务类型
              </button>
              <button
                type="button"
                className={view === "weight" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("weight")}
              >
                落子权重
              </button>
              <button
                type="button"
                className={view === "quadrant" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("quadrant")}
              >
                象限难度
              </button>
            </div>
          </div>

          <div className="cixin-legend" role="group" aria-label="棋盘颜色指示器">
            {legends.map((item) => {
              const isActive = activeLegend === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={["cixin-legend-item", isActive ? "active" : ""].filter(Boolean).join(" ")}
                  onClick={() => handleLegendClick(item.key)}
                  onMouseEnter={() => setHoverLegend(item.key)}
                  onMouseLeave={() => setHoverLegend(null)}
                  title={`${item.label}：点击或悬停高亮对应格子`}
                >
                  <span className={`cixin-swatch ${item.className}`} aria-hidden="true" />
                  <span className="cixin-legend-label">{item.label}</span>
                  <span className="cixin-legend-count">{item.count}</span>
                </button>
              );
            })}
            {activeLegend && (
              <button type="button" className="cixin-legend-clear" onClick={() => setActiveLegend(null)}>
                清除高亮
              </button>
            )}
          </div>

          <div className="cixin-quad-banner" aria-hidden="true">
            <span>上半盘（1–4 行）：6 怪（左上野鬼血少 · 右上女娲稍厚）</span>
          </div>

          <div className="cixin-board-scroll">
            <div className="cixin-col-labels" aria-hidden="true">
              <span />
              {Array.from({ length: SIZE }, (_, c) => (
                <span key={c}>{String.fromCharCode(65 + c)}</span>
              ))}
            </div>

            <div className="cixin-board-body">
              <div className="cixin-row-labels" aria-hidden="true">
                {Array.from({ length: SIZE }, (_, r) => (
                  <span key={r}>{r + 1}</span>
                ))}
              </div>
              <div className="cixin-grid" role="grid" aria-label="慈心渡鬼 8x8 棋盘位置图">
                {BOARD_CELLS.map((cell) => {
                  const posMeta = POSITION_META[cell.posType];
                  const taskMeta = cell.data?.task ? TASK_META[cell.data.task] : null;
                  const isDimmed = highlightKey !== null && highlightKey !== getCellFilterKey(cell);
                  const isSelected = selectedIdx === cell.idx;
                  const isDividerCol = cell.col === 3;
                  const isDividerRow = cell.row === 3;
                  const markCorner = view === "quadrant" && cell.posType === "corner" ? "mark-corner" : "";
                  const markX = view === "quadrant" && cell.posType === "x-pos" ? "mark-x" : "";

                  return (
                    <button
                      key={cell.idx}
                      type="button"
                      className={[
                        "cixin-cell",
                        getCellColorClass(cell),
                        markCorner,
                        markX,
                        isDimmed ? "dim" : "",
                        isSelected ? "selected" : "",
                        isDividerCol ? "div-right" : "",
                        isDividerRow ? "div-bottom" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => setSelectedIdx(cell.idx)}
                      title={
                        cell.data
                          ? `${cell.label} · ${cell.data.scene} (${cell.data.x}, ${cell.data.y}) · ${taskMeta?.label ?? ""} · ${posMeta.label}`
                          : `${cell.label} · 开局中心`
                      }
                    >
                      {cell.startPiece ? (
                        <span className={`cixin-piece ${cell.startPiece}`} />
                      ) : cell.data ? (
                        <span className="cixin-cell-inner">
                          <span className="cixin-cell-top">
                            <span className="cixin-cell-pos">{cell.label}</span>
                            {taskMeta && (
                              <span className={`cixin-cell-task ${taskMeta.className}`}>{taskMeta.short}</span>
                            )}
                          </span>
                          <span className="cixin-cell-scene">{cell.data.scene}</span>
                          <span className="cixin-cell-coord">
                            {cell.data.x},{cell.data.y}
                          </span>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="cixin-quad-banner bottom" aria-hidden="true">
            <span>下半盘（5–8 行）：8 怪（左下方天将在左小怪慢 · 右下方天将在右小怪快）</span>
          </div>
        </section>

        <aside className="card cixin-panel" data-tauri-drag-region="false">
          <div className="cixin-detail-head">
            <span className="cixin-coord-badge">{selected.label}</span>
            <div className="cixin-detail-main">
              <div className="cixin-detail-title">
                {selectedData ? `${selectedData.scene} (${selectedData.x}, ${selectedData.y})` : "开局中心格"}
              </div>
              <div className="cixin-badges">
                {selectedTask && <span className={`cixin-pill ${selectedTask.className}`}>{selectedTask.label}</span>}
                <span className={`cixin-pill ${selectedPos.className}`}>{selectedPos.label}</span>
                {selectedMap?.hasFlag && <span className="cixin-pill flag">导标旗直达</span>}
                {selectedMap?.fixedBattle && <span className="cixin-pill fixed">固定战斗区</span>}
              </div>
            </div>
          </div>

          {selectedMap && activeMarker ? (
            <>
              <CixinMapCanvas
                map={selectedMap}
                active={activeMarker}
                siblings={mapMarkers}
                onSelectMarker={setSelectedIdx}
              />
              <p className="muted small cixin-map-desc">{selectedMap.desc}</p>
              {mapMarkers.length > 1 && (
                <div className="cixin-siblings">
                  <span className="muted small">同图棋格：</span>
                  {mapMarkers.map((m) => (
                    <button
                      key={m.idx}
                      type="button"
                      className={m.idx === selected.idx ? "chip active" : "chip"}
                      onClick={() => setSelectedIdx(m.idx)}
                    >
                      {m.boardLabel} ({m.x},{m.y})
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="cixin-detail-block muted-box">
              <p className="small">
                <b>{selected.startPiece === "white" ? "白子（善·我方）" : "黑子（恶·系统）"}</b>：善恶棋盘开局固定占用，无需跑图。
              </p>
            </div>
          )}

          {selectedTask && (
            <div className="cixin-detail-block">
              <div className="cixin-detail-label">
                <span className={`cixin-swatch ${selectedTask.className}`} aria-hidden="true" />
                <span>任务应对（{selectedTask.label}）</span>
              </div>
              <p className="small">{selectedTask.tip}</p>
            </div>
          )}

          <div className="cixin-detail-block">
            <div className="cixin-detail-label">
              <span className={`cixin-swatch ${selectedQuad.className}`} aria-hidden="true" />
              <span>
                {selectedPos.label} · {selectedQuad.label}
              </span>
            </div>
            <p className="small">{selectedPos.advice}</p>
            <p className="muted small">{selectedQuad.advice}</p>
          </div>

          {selectedData?.note && (
            <div className="cixin-detail-block muted-box">
              <div className="cixin-detail-label">
                <span>校对备注</span>
              </div>
              <p className="muted small">{selectedData.note}</p>
            </div>
          )}
        </aside>
      </div>

      <div className="cixin-tips-grid" data-tauri-drag-region="false">
        <section className="card cixin-tip-card">
          <h2>落子与胜负口诀</h2>
          <ul>
            <li>
              <b>金角必抢：</b><code>A1 / H1 / A8 / H8</code> 占下后不会被翻转，是整盘胜负核心。
            </li>
            <li>
              <b>慎踩 X 位：</b><code>B2 / G2 / B7 / G7</code> 极易把角拱手让给系统黑子，尽量诱导系统去踩。
            </li>
            <li>
              <b>第一盘必赢：</b>首次上交获胜棋盘有额外物品奖励；结算时白子 = 黑子（平局）可触发隐藏任务。
            </li>
          </ul>
        </section>

        <section className="card cixin-tip-card">
          <h2>四象限怪物特征</h2>
          <ul>
            <li>
              <b>上半盘（1–4 行）6 怪：</b>左上主血少（野鬼）最快；右上主血稍厚（女娲）。
            </li>
            <li>
              <b>左下（A5–D8）8 怪：</b>天将在主怪左侧，小怪速度慢，固伤可直接点秒天将。
            </li>
            <li>
              <b>右下（E5–H8）8 怪：</b>天将在主怪右侧，小怪速度快，固伤建议点秒主怪。
            </li>
          </ul>
        </section>

        <section className="card cixin-tip-card">
          <h2>四类任务应对技巧</h2>
          <ul>
            <li>
              <b>战斗：</b>怪血量偏低；输出不足时集火主怪（倒地后小怪通常逃跑）或优先清「恶」怪。
            </li>
            <li>
              <b>射箭（必胜）：</b>首回合打 1 个；敌打 1 我打 2、敌打 2 我打 1；剩 4 打 1、剩 5 打 2 稳赢。
            </li>
            <li>
              <b>猜拳 / 种花：</b>看运气较慢，追求效率时可直接切入战斗（或种子种 1 次不成放弃）。
            </li>
          </ul>
        </section>

        <section className="card cixin-tip-card">
          <h2>五开 / 多开提速技巧</h2>
          <ul>
            <li>
              <b>跳过动画：</b>打开善恶棋盘后<b>快速右击 2 次</b>，可直接跳过系统落子演出。
            </li>
            <li>
              <b>黄金三图备旗：</b>提前定好<b>朱紫国、傲来国、长寿村</b>导标旗；朱紫叶法善旁定一步旗。
            </li>
            <li>
              <b>小窗口优化：</b>多开可将分辨率调至 <code>640×480</code>，切号与加载更流畅。
            </li>
          </ul>
        </section>
      </div>

      <p className="muted small cixin-source-note" data-tauri-drag-region="false">
        说明：60 格地图名称、坐标与任务类型整理自 17173 慈心渡鬼棋盘坐标图并交叉比对腾讯新闻对照图（不同版本攻略对少数格子略有差异，已在对应格子备注中标出）。右侧地图为 Canvas 绘制的梦幻西游近似地形与坐标示意（左下角为 0,0），供快速定位参考。
      </p>
    </div>
  );
}

function ActivityGuide() {
  return (
    <div className="sect-tab-scroll">
      <Section title="活动基本信息与准备">
        <ol className="guide-key">
          <li>
            <b>活动时间：</b>每周六上午 <code>10:00 - 11:30</code>（共 90 分钟）。
          </li>
          <li>
            <b>参与条件：</b>角色等级 ≥ 30 级，至少 3 人组队。
          </li>
          <li>
            <b>领取 NPC（叶法善）：</b>
            <ul>
              <li>
                <b>朱紫国 (105, 62)</b> —— <b>强烈推荐</b>，离驿站和传送点最近，建议旁定一步旗。
              </li>
              <li>宝象国 (96, 107)</li>
              <li>西梁女国 (58, 72)</li>
            </ul>
          </li>
          <li>
            <b>机制说明：</b>不受双倍 / 精修时间影响；战斗死亡<b>无损失</b>；计入<b>太清符</b>；每 10 个任务为一轮，完成第 10 环队长可开启转盘奖励。
          </li>
        </ol>
      </Section>

      <Section title="固定战斗与导标旗「黄金三图」">
        <ul>
          <li>
            <b>固定战斗场景：</b><b>朱紫国、东海湾、大唐国境、大唐境外</b>对应的棋盘格子必定直接切入战斗，不会刷出种花、射箭或猜拳。
          </li>
          <li>
            <b>黄金三图：</b><b>朱紫国、傲来国、长寿村</b>可用导标旗一步直达，是效率队伍优先挑选的区域。
          </li>
          <li>
            <b>偏远坐标取舍：</b>需要长距离跑图且无旗直达的格子，可根据队伍节奏避开或放弃棋盘重领。
          </li>
        </ul>
      </Section>

      <Section title="四类任务应对策略">
        <ul>
          <li>
            <b>战斗任务：</b>上半盘 6 怪（左上野鬼主血少、右上女娲主血稍厚），下半盘 8 怪（左下方天将在左小怪慢，右下方天将在右小怪快）。硬件一般可集火主怪或优先清理「恶」怪。
          </li>
          <li>
            <b>射箭小游戏（必胜套路）：</b>第一回合选「一箭穿心」（打 1 个）；之后敌打 1 我打 2、敌打 2 我打 1，保持打完后留给对手 3 的倍数（9、6、3）。收尾时剩 4 个选「一箭穿心」、剩 5 个选「一箭双雕」稳赢免战斗。
          </li>
          <li>
            <b>猜拳小游戏：</b>克制关系为「长眉灵猴 → 疾风剑豪 → 墨羽凤凰 → 长眉灵猴」。容易被连续克制拖节奏，效率队可直接<b>切入战斗</b>解决。
          </li>
          <li>
            <b>种花 / 种植任务：</b>每个种子可种 3 次，领取后原地种 1 次不成功可直接放弃或切入战斗，避免反复跑图浪费时间。
          </li>
        </ul>
      </Section>

      <Section title="效率提速、隐藏任务与奖励">
        <ul>
          <li>
            <b>快速跳过动画：</b>打开善恶棋盘后，<b>快速右击鼠标 2 次</b>可直接跳过系统落子动画。
          </li>
          <li>
            <b>道具栏布局：</b>将「善恶棋盘」放在固定顺手格，战斗结束秒开下一局。
          </li>
          <li>
            <b>盘数规划：</b>主流五开常见「稳健 6 盘」或「极限 10 盘」目标；只刷效率时专挑近点和上半盘落子。
          </li>
          <li>
            <b>隐藏任务：</b>最终结算<b>白子数 = 黑子数（平局）</b>时触发隐藏任务，速刷队一般不刻意控平局。
          </li>
          <li>
            <b>奖励一览：</b>经验与梦幻币（环数越往后经验越高）；物品含各级宝石、强化石、金柳露、超级金柳露（C66）、净瓶露、修行卷轴、金银锦盒、五宝等；每满 10 环队长获一次大转盘。
          </li>
        </ul>
      </Section>
    </div>
  );
}

type TabKey = "vision" | "board" | "guide";
const TABS: [TabKey, string][] = [
  ["vision", "识图推荐"],
  ["board", "善恶棋盘位置图"],
  ["guide", "活动流程与秘籍"],
];

export function CixinTool() {
  const [tab, setTab] = useState<TabKey>("vision");

  return (
    <>
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      <VisionPanel active={tab === "vision"} />
      {tab === "board" && <BoardReference />}
      {tab === "guide" && <ActivityGuide />}
    </>
  );
}
