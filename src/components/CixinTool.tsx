import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { cixin, type CixinCaptureSource, type CixinWatcherImage } from "../storage";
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
import { parseHudOcrText, recognizeBoardFromImageData, recognizeBoardFromSource, type VisionResult } from "./cixinVision";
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
  ObsWsClient,
  loadObsConfig,
  saveObsConfig,
  type ObsConfig,
  type ObsSceneItem,
} from "./obsClient";
import {
  CIXIN_EV,
  WATCHER_OWNER_EV,
  claimWatcher,
  getWatcherOwner,
  loadSavedCixinDirs,
  loadSavedCixinPrefs,
  loadSavedOverlaySize,
  releaseWatcher,
  saveCixinDirs,
  saveCixinPrefs,
  type CixinOverlayPayload,
  type WatcherOwner,
} from "./cixinSync";

/**
 * 慈心渡鬼（善恶棋盘）工具：
 * 1. 「识图推荐」独立 Tab：只读监听截图目录 / 识别最新截图 / Ctrl+V 粘贴，输出 Top 3 推荐并联动右侧地图；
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

type InputMode = "share" | "watch" | "paste";

const INPUT_MODE_OPTIONS: SegOption<InputMode>[] = [
  { key: "share", label: "实时共享" },
  { key: "watch", label: "目录监听" },
  { key: "paste", label: "手动粘贴" },
];

type PickerKind = "window" | "screen" | "camera" | "obs";

const PICKER_KIND_OPTIONS: SegOption<PickerKind>[] = [
  { key: "window", label: "窗口" },
  { key: "screen", label: "整个屏幕" },
  { key: "camera", label: "虚拟摄像头" },
  { key: "obs", label: "OBS 直连" },
];

interface CameraSourceItem {
  deviceId: string;
  label: string;
}

function shortDirLabel(dirs: string[]): string {
  if (dirs.length === 0) return "";
  if (dirs.length > 1) return `${dirs.length} 个目录`;
  const parts = dirs[0].split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? dirs[0];
}

/**
 * 独立 Tab：识图推荐（保持常驻挂载，切换其他 Tab 时不丢失当前盘面、监听与位置记忆）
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
  const [dirs, setDirs] = useState<string[]>(() => loadSavedCixinDirs());
  const [watching, setWatching] = useState(false);
  const watchingRef = useRef(watching);
  watchingRef.current = watching;
  const [sharing, setSharing] = useState(false);
  const [shareLabel, setShareLabel] = useState<string>("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerKind, setPickerKind] = useState<PickerKind>("window");
  const [pickerSources, setPickerSources] = useState<CixinCaptureSource[]>([]);
  const [pickerCameras, setPickerCameras] = useState<CameraSourceItem[]>([]);
  const [pickerObsScenes, setPickerObsScenes] = useState<ObsSceneItem[]>([]);
  const [obsConfig, setObsConfig] = useState<ObsConfig>(() => loadObsConfig());
  const [obsConnected, setObsConnected] = useState(false);
  const [obsConnecting, setObsConnecting] = useState(false);
  const [pickerSelectedId, setPickerSelectedId] = useState<string>("");
  const [pickerLoading, setPickerLoading] = useState(false);
  const [currentLocation, setCurrentLocation] = useState<CurrentLocation | null>(null);
  const [logEnabled, setLogEnabled] = useState<boolean>(() => loadMatchLogEnabled());
  const [matchLog, setMatchLog] = useState<CixinMatchLogEntry[]>(() => loadMatchLog());
  const [statusMsg, setStatusMsg] = useState<string>("开局参考 · 选择画面开始或按 Ctrl+V 粘贴");
  const lastBoardHashRef = useRef<string>("");
  const prevBoardRef = useRef<BoardState | null>(null);
  const lastTop1Ref = useRef<string | null>(null);
  const logEnabledRef = useRef(logEnabled);
  useEffect(() => {
    logEnabledRef.current = logEnabled;
  }, [logEnabled]);
  const lastRecognizedAtRef = useRef<number>(0);
  const processSeqRef = useRef<number>(0);
  const activeSourceRef = useRef<CixinCaptureSource | null>(null);
  const activeCameraRef = useRef<CameraSourceItem | null>(null);
  const activeObsSceneRef = useRef<string | null>(null);
  const obsClientRef = useRef<ObsWsClient | null>(null);
  const shareStreamRef = useRef<MediaStream | null>(null);
  const shareVideoRef = useRef<HTMLVideoElement | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  const shareCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastThumbRef = useRef<Uint8ClampedArray | null>(null);
  const shareBusyRef = useRef(false);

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
      nextWatching: boolean,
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
      const canToggle = Boolean(
        activeObsSceneRef.current || activeCameraRef.current || activeSourceRef.current || dirs.length > 0,
      );
      const payload: CixinOverlayPayload = {
        board: nextBoard,
        strategy: nextStrategy,
        prefs: nextPrefs,
        watching: nextWatching,
        sharing: nextSharing,
        canToggleCapture: canToggle,
        result: recommendMoves(nextBoard, nextStrategy, nextPrefs, nextLoc),
        statusText: nextStatus,
        currentLocationName: locText,
      };
      void emitTo("quick-pad", CIXIN_EV.boardUpdated, payload).catch(() => {});
    },
    [dirs.length],
  );

  useEffect(() => {
    pushOverlay(boardState, strategy, prefs, watching, sharing, currentLocation, statusMsg);
  }, [boardState, strategy, prefs, watching, sharing, currentLocation, statusMsg, pushOverlay]);

  const applyVisionResult = useCallback(
    async (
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
      const hash = res.board.join("");
      if (!force && hash === lastBoardHashRef.current) {
        if (!silentIfUnchanged) {
          setStatusMsg("盘面未变化（已复用当前推荐）");
        }
        return;
      }
      const boardChanged = hash !== lastBoardHashRef.current;
      lastBoardHashRef.current = hash;
      const now = Date.now();
      // 超过 10 分钟无新识图，视为新一轮活动，自动清理旧位置记忆
      const expired = lastRecognizedAtRef.current > 0 && now - lastRecognizedAtRef.current > 10 * 60 * 1000;
      const prevBoardBefore = expired ? null : prevBoardRef.current;
      const prevLocBefore = expired ? null : currentLocation;
      let nextLoc = expired ? null : currentLocation;
      if (expired) {
        prevBoardRef.current = null;
        setCurrentLocation(null);
      }
      let hudLoc = null;
      if (res.hudCropBase64 && cixin.available) {
        try {
          const ocrText = await cixin.ocrHud(res.hudCropBase64);
          if (seq !== processSeqRef.current) return;
          hudLoc = parseHudOcrText(ocrText);
        } catch {
          // OCR 失败时静默回退到差值反推
        }
      }
      if (hudLoc) {
        // 优先使用截图左上角识别到的真实地图（有坐标用坐标，无坐标仅用地图），覆盖上一次记忆
        nextLoc = {
          mapId: hudLoc.mapId,
          x: hudLoc.x,
          y: hudLoc.y,
          source: "ocr_hud",
        };
        setCurrentLocation(nextLoc);
      } else if (prevBoardBefore && boardChanged) {
        const inferred = inferLocationFromBoardDiff(prevBoardBefore, res.board);
        if (inferred !== undefined) {
          nextLoc = inferred;
          setCurrentLocation(inferred);
        }
      }
      if (logEnabledRef.current && prevBoardBefore && boardChanged) {
        const entry = buildMatchLogEntry({
          ts: now,
          prevBoard: prevBoardBefore,
          nextBoard: res.board,
          prevLoc: prevLocBefore,
          ocrLoc: hudLoc ? { mapId: hudLoc.mapId, x: hudLoc.x, y: hudLoc.y } : null,
          strategy,
          recommendedTop1: lastTop1Ref.current,
        });
        if (entry) {
          setMatchLog((prev) => {
            const next = [...prev, entry].slice(-600);
            saveMatchLog(next);
            return next;
          });
        }
      }
      lastRecognizedAtRef.current = now;
      prevBoardRef.current = res.board;
      setBoardState(res.board);
      setHasRecognized(true);

      const nextEngine = recommendMoves(res.board, strategy, prefs, nextLoc);
      lastTop1Ref.current = nextEngine.recommendations[0]?.label ?? null;
      if (nextEngine.recommendations.length > 0) {
        setSelectedIdx(nextEngine.recommendations[0].idx);
      }
      const locCoord =
        nextLoc?.x !== undefined && nextLoc?.y !== undefined ? `(${nextLoc.x},${nextLoc.y})` : "";
      const locLabel = nextLoc ? ` · 所在:${MAP_DEFS[nextLoc.mapId].name}${locCoord}` : "";
      const msg = res.reason
        ? res.reason
        : `已识别（白 ${nextEngine.counts.white} : 黑 ${nextEngine.counts.black}${locLabel}）`;
      setStatusMsg(msg);
    },
    [currentLocation, prefs, strategy, toast],
  );

  const processImageSource = useCallback(
    async (source: Blob | string, silentIfNotBoard: boolean, force = false) => {
      const seq = ++processSeqRef.current;
      try {
        const res = await recognizeBoardFromSource(source);
        await applyVisionResult(res, seq, silentIfNotBoard, force, false);
      } catch (e) {
        if (!silentIfNotBoard) {
          toast(e instanceof Error ? e.message : "识图失败", "err");
        }
      }
    },
    [applyVisionResult, toast],
  );

  const applyVisionResultRef = useRef(applyVisionResult);
  useEffect(() => {
    applyVisionResultRef.current = applyVisionResult;
  }, [applyVisionResult]);

  const stopShare = useCallback((silent = false) => {
    if (shareTimerRef.current !== null) {
      window.clearInterval(shareTimerRef.current);
      shareTimerRef.current = null;
    }
    const stream = shareStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      shareStreamRef.current = null;
    }
    if (shareVideoRef.current) {
      shareVideoRef.current.srcObject = null;
    }
    lastThumbRef.current = null;
    shareBusyRef.current = false;
    setSharing(false);
    if (!silent) {
      setStatusMsg("已停止实时共享");
    }
  }, []);

  useEffect(() => {
    return () => {
      stopShare(true);
      obsClientRef.current?.close();
      obsClientRef.current = null;
    };
  }, [stopShare]);

  const checkAndRecognizeCanvas = useCallback(async (source: CanvasImageSource, w: number, h: number) => {
    if (w < 200 || h < 200) return;
    // 第 1 层：64×36 极低分辨率缩略图对比，画面几乎无变化时直接跳过识别
    const tw = 64;
    const th = 36;
    if (!thumbCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = tw;
      c.height = th;
      thumbCanvasRef.current = c;
    }
    const tCtx = thumbCanvasRef.current.getContext("2d", { willReadFrequently: true });
    if (!tCtx) return;
    tCtx.drawImage(source, 0, 0, tw, th);
    const tData = tCtx.getImageData(0, 0, tw, th).data;
    const prevThumb = lastThumbRef.current;
    if (prevThumb && prevThumb.length === tData.length) {
      let diffSum = 0;
      for (let i = 0; i < tData.length; i += 4) {
        diffSum +=
          Math.abs(tData[i] - prevThumb[i]) +
          Math.abs(tData[i + 1] - prevThumb[i + 1]) +
          Math.abs(tData[i + 2] - prevThumb[i + 2]);
      }
      if (diffSum / (tw * th * 3) < 2.5) return;
    }
    lastThumbRef.current = new Uint8ClampedArray(tData);

    // 第 2 层：画全帧到离屏 canvas，直接调用内存级棋盘识别
    if (!shareCanvasRef.current) {
      shareCanvasRef.current = document.createElement("canvas");
    }
    const canvas = shareCanvasRef.current;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(source, 0, 0, w, h);
    const res = recognizeBoardFromImageData(ctx.getImageData(0, 0, w, h));
    // 实时捕获模式下过滤无合法落点的误识别帧（如白屏/浅色网页/弹窗动画），保留上一轮有效推荐
    if (!res.found || !res.board || res.reason) return;
    if (res.confidence < 0.55) return;

    // 第 3 层：仅盘面哈希变化时才更新状态并调用 1 次 HUD OCR
    if (res.board.join("") === lastBoardHashRef.current) return;
    const seq = ++processSeqRef.current;
    await applyVisionResultRef.current(res, seq, true, false, true);
  }, []);

  const captureShareFrame = useCallback(async () => {
    if (shareBusyRef.current) return;

    // OBS WebSocket 直连截图
    const obsScene = activeObsSceneRef.current;
    const obsClient = obsClientRef.current;
    if (obsScene && obsClient) {
      if (!obsClient.isOpen) {
        stopShare(true);
        setObsConnected(false);
        setStatusMsg("OBS WebSocket 已断开");
        toast("OBS WebSocket 已断开", "err");
        return;
      }
      shareBusyRef.current = true;
      try {
        const dataUrl = await obsClient.getSourceScreenshot(obsScene);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("OBS 画面解码失败"));
          el.src = dataUrl;
        });
        await checkAndRecognizeCanvas(img, img.naturalWidth, img.naturalHeight);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/已断开|已关闭/.test(msg)) {
          stopShare(true);
          setObsConnected(false);
          setStatusMsg(msg);
          toast(msg, "err");
        }
      } finally {
        shareBusyRef.current = false;
      }
      return;
    }

    // 桌面端原生抓屏
    const nativeSource = activeSourceRef.current;
    if (nativeSource && cixin.available) {
      shareBusyRef.current = true;
      try {
        const frame = await cixin.captureFrame(nativeSource.id);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("画面解码失败"));
          el.src = `data:${frame.mime};base64,${frame.dataBase64}`;
        });
        await checkAndRecognizeCanvas(img, img.naturalWidth, img.naturalHeight);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/已关闭|已断开|已最小化/.test(msg)) {
          stopShare(true);
          setStatusMsg(msg);
          toast(msg, "err");
        }
      } finally {
        shareBusyRef.current = false;
      }
      return;
    }

    // 虚拟摄像头 / 浏览器共享流
    const video = shareVideoRef.current;
    if (!video || video.readyState < 2) return;
    shareBusyRef.current = true;
    try {
      await checkAndRecognizeCanvas(video, video.videoWidth, video.videoHeight);
    } finally {
      shareBusyRef.current = false;
    }
  }, [checkAndRecognizeCanvas, stopShare, toast]);

  const refreshCameraSources = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      toast("当前环境不支持枚举摄像头设备", "err");
      return;
    }
    setPickerLoading(true);
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices
        .filter((d) => d.kind === "videoinput")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `视频设备 ${idx + 1}`,
        }))
        .sort((a, b) => {
          const aObs = /obs|virtual|虚拟/i.test(a.label) ? 0 : 1;
          const bObs = /obs|virtual|虚拟/i.test(b.label) ? 0 : 1;
          return aObs - bObs;
        });
      setPickerCameras(videos);
      setPickerSelectedId((prev) => {
        if (prev && videos.some((v) => v.deviceId === prev)) return prev;
        return videos[0]?.deviceId ?? "";
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "读取摄像头列表失败", "err");
    } finally {
      setPickerLoading(false);
    }
  }, [toast]);

  const refreshObsScenes = useCallback(async () => {
    const client = obsClientRef.current;
    if (!client || !client.isOpen) return;
    setPickerLoading(true);
    try {
      const scenes = await client.listScenesWithThumbs();
      setPickerObsScenes(scenes);
      setPickerSelectedId((prev) => {
        if (prev && scenes.some((s) => s.name === prev)) return prev;
        return scenes[0]?.name ?? "";
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "获取 OBS 场景列表失败", "err");
    } finally {
      setPickerLoading(false);
    }
  }, [toast]);

  async function handleConnectObs() {
    if (obsConnected && obsClientRef.current) {
      if (activeObsSceneRef.current) {
        stopShare(true);
        activeObsSceneRef.current = null;
      }
      obsClientRef.current.close();
      obsClientRef.current = null;
      setObsConnected(false);
      setPickerObsScenes([]);
      toast("已断开 OBS 连接");
      return;
    }
    saveObsConfig(obsConfig);
    setObsConnecting(true);
    try {
      obsClientRef.current?.close();
      const client = await ObsWsClient.connect(obsConfig.url, obsConfig.password);
      obsClientRef.current = client;
      setObsConnected(true);
      toast("已连接 OBS WebSocket");
      const scenes = await client.listScenesWithThumbs();
      setPickerObsScenes(scenes);
      if (scenes[0]) setPickerSelectedId(scenes[0].name);
    } catch (e) {
      toast(e instanceof Error ? e.message : "连接 OBS 失败", "err");
      setObsConnected(false);
    } finally {
      setObsConnecting(false);
    }
  }

  const refreshCaptureSources = useCallback(async () => {
    if (pickerKind === "camera") {
      await refreshCameraSources();
      return;
    }
    if (pickerKind === "obs") {
      await refreshObsScenes();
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
  }, [pickerKind, refreshCameraSources, refreshObsScenes, toast]);

  const startNativeCapture = useCallback(
    async (source: CixinCaptureSource) => {
      if (watching && cixin.available && getWatcherOwner() === "cixin") {
        await cixin.stopWatch();
        releaseWatcher("cixin");
        setWatching(false);
      }
      stopShare(true);
      activeObsSceneRef.current = null;
      activeCameraRef.current = null;
      activeSourceRef.current = source;
      lastThumbRef.current = null;
      setShareLabel(source.title);
      setSharing(true);
      setInputMode("share");
      setStatusMsg(`实时识别中 · ${source.title}`);
      toast(watching ? `已开始识别「${source.title}」（已暂停目录监听）` : `已开始识别「${source.title}」`);
      void captureShareFrame();
      shareTimerRef.current = window.setInterval(() => {
        void captureShareFrame();
      }, 900);
    },
    [captureShareFrame, stopShare, toast, watching],
  );

  const startCameraCapture = useCallback(
    async (cam: CameraSourceItem) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        toast("当前环境不支持读取虚拟摄像头", "err");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: cam.deviceId ? { exact: cam.deviceId } : undefined,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        const [track] = stream.getVideoTracks();
        if (!track) {
          for (const t of stream.getTracks()) t.stop();
          toast("未获取到摄像头视频流", "err");
          return;
        }
        if (watching && cixin.available) {
          await cixin.stopWatch();
          setWatching(false);
        }
        stopShare(true);
        activeObsSceneRef.current = null;
        activeSourceRef.current = null;
        activeCameraRef.current = cam;
        shareStreamRef.current = stream;
        lastThumbRef.current = null;
        track.addEventListener("ended", () => stopShare(false));

        const video = shareVideoRef.current ?? document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        shareVideoRef.current = video;
        await video.play();

        const label = cam.label || track.label || "虚拟摄像头";
        activeCameraRef.current = { deviceId: cam.deviceId, label };
        setShareLabel(label);
        setSharing(true);
        setInputMode("share");
        setStatusMsg(`实时识别中 · ${label}`);
        toast(`已接入「${label}」`);
        void captureShareFrame();
        shareTimerRef.current = window.setInterval(() => {
          void captureShareFrame();
        }, 900);
      } catch (e) {
        toast(`打开虚拟摄像头失败：${e instanceof Error ? e.message : String(e)}`, "err");
      }
    },
    [captureShareFrame, stopShare, toast, watching],
  );

  const startObsCapture = useCallback(
    async (sceneName: string) => {
      if (!obsClientRef.current?.isOpen) {
        toast("OBS WebSocket 未连接", "err");
        return;
      }
      if (watching && cixin.available && getWatcherOwner() === "cixin") {
        await cixin.stopWatch();
        releaseWatcher("cixin");
        setWatching(false);
      }
      stopShare(true);
      activeSourceRef.current = null;
      activeCameraRef.current = null;
      activeObsSceneRef.current = sceneName;
      lastThumbRef.current = null;
      setShareLabel(`OBS: ${sceneName}`);
      setSharing(true);
      setInputMode("share");
      setStatusMsg(`OBS 直连识别中 · ${sceneName}`);
      toast(`已连接 OBS 场景「${sceneName}」`);
      void captureShareFrame();
      shareTimerRef.current = window.setInterval(() => {
        void captureShareFrame();
      }, 900);
    },
    [captureShareFrame, stopShare, toast, watching],
  );

  async function handleOpenPicker() {
    setPickerOpen(true);
    if (!cixin.available && (pickerKind === "window" || pickerKind === "screen")) {
      setPickerKind("camera");
      await refreshCameraSources();
      return;
    }
    void refreshCaptureSources();
  }

  async function handleConfirmPicker() {
    if (pickerKind === "camera") {
      const cam = pickerCameras.find((c) => c.deviceId === pickerSelectedId);
      if (!cam) {
        toast("请先选择一个虚拟摄像头或视频设备", "err");
        return;
      }
      setPickerOpen(false);
      await startCameraCapture(cam);
      return;
    }
    if (pickerKind === "obs") {
      const scene = pickerObsScenes.find((s) => s.name === pickerSelectedId);
      if (!scene) {
        toast("请先连接 OBS 并选择一个场景", "err");
        return;
      }
      setPickerOpen(false);
      await startObsCapture(scene.name);
      return;
    }
    const chosen = pickerSources.find((s) => s.id === pickerSelectedId);
    if (!chosen) {
      toast("请先选择一个窗口或屏幕", "err");
      return;
    }
    setPickerOpen(false);
    await startNativeCapture(chosen);
  }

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

  useEffect(() => {
    const onOwner = (ev: Event) => {
      const owner = (ev as CustomEvent<WatcherOwner>).detail;
      if (owner !== "cixin" && watchingRef.current) {
        setWatching(false);
        setStatusMsg("目录监听已切换至抓鬼助手");
      }
    };
    window.addEventListener(WATCHER_OWNER_EV, onOwner);
    return () => window.removeEventListener(WATCHER_OWNER_EV, onOwner);
  }, []);

  useEffect(() => {
    if (!cixin.available) return;
    const un1 = listen<CixinWatcherImage>(CIXIN_EV.watcherImage, (ev) => {
      if (!watchingRef.current || getWatcherOwner() !== "cixin") return;
      const dataUrl = `data:${ev.payload.mime};base64,${ev.payload.dataBase64}`;
      void processImageSource(dataUrl, true);
    });
    const un2 = listen<StrategyMode>(CIXIN_EV.setStrategy, (ev) => {
      setStrategy(ev.payload);
    });
    const un3 = listen(CIXIN_EV.overlayReady, () => {
      pushOverlay(boardState, strategy, prefs, watching, sharing, currentLocation, statusMsg);
    });
    const un4 = listen(CIXIN_EV.toggleCapture, () => {
      if (sharing) {
        stopShare(false);
      } else if (watching) {
        if (getWatcherOwner() === "cixin") {
          void cixin.stopWatch();
          releaseWatcher("cixin");
        }
        setWatching(false);
        setStatusMsg("已暂停目录监听");
      } else if (activeObsSceneRef.current && obsClientRef.current?.isOpen) {
        void startObsCapture(activeObsSceneRef.current);
      } else if (activeCameraRef.current) {
        void startCameraCapture(activeCameraRef.current);
      } else if (activeSourceRef.current && cixin.available) {
        void startNativeCapture(activeSourceRef.current);
      } else if (dirs.length > 0 && cixin.available) {
        void handleToggleWatch();
      }
    });
    return () => {
      void un1.then((fn) => fn());
      void un2.then((fn) => fn());
      void un3.then((fn) => fn());
      void un4.then((fn) => fn());
    };
  }, [
    boardState,
    currentLocation,
    dirs.length,
    prefs,
    processImageSource,
    pushOverlay,
    sharing,
    startCameraCapture,
    startNativeCapture,
    startObsCapture,
    statusMsg,
    stopShare,
    strategy,
    watching,
  ]);

  async function resolveCurrentDirs(): Promise<string[]> {
    if (dirs.length === 0) {
      throw new Error("请先点击「选择目录」指定梦幻截图目录（screen\\jd 或 screen\\wm）");
    }
    const resolved: string[] = [];
    for (const p of dirs) {
      const list = await cixin.resolveDirs(p);
      for (const item of list) {
        if (!resolved.includes(item)) resolved.push(item);
      }
    }
    return resolved;
  }

  async function handlePickDir() {
    try {
      const picked = await cixin.pickDir();
      if (!picked) return;
      const resolved = await cixin.resolveDirs(picked);
      setDirs(resolved);
      saveCixinDirs(resolved);
      if (sharing) {
        stopShare(true);
      }
      const activeDirs = await cixin.startWatch(resolved);
      claimWatcher("cixin");
      setDirs(activeDirs);
      saveCixinDirs(activeDirs);
      setWatching(true);
      setInputMode("watch");
      setStatusMsg(`正在只读监听 ${shortDirLabel(activeDirs)}`);
      toast(`已定位并开始监听：${shortDirLabel(activeDirs)}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    }
  }

  async function handleToggleWatch() {
    if (!cixin.available) {
      toast("目录监听仅桌面版可用，浏览器预览请直接 Ctrl+V 粘贴截图", "err");
      return;
    }
    if (watching) {
      if (getWatcherOwner() === "cixin") {
        await cixin.stopWatch();
        releaseWatcher("cixin");
      }
      setWatching(false);
      setStatusMsg("已暂停目录监听");
      return;
    }
    try {
      const resolved = await resolveCurrentDirs();
      const activeDirs = await cixin.startWatch(resolved);
      claimWatcher("cixin");
      if (sharing) {
        stopShare(true);
      }
      setDirs(activeDirs);
      saveCixinDirs(activeDirs);
      setWatching(true);
      setStatusMsg(`正在只读监听 ${shortDirLabel(activeDirs)}`);
      toast(sharing ? "已开启截图目录监听（已自动停止实时共享）" : "已开启截图目录监听");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    }
  }

  async function handleReadLatest() {
    if (!cixin.available) {
      toast("读取目录最新图片仅桌面版可用，浏览器预览请按 Ctrl+V 粘贴截图", "err");
      return;
    }
    try {
      const resolved = await resolveCurrentDirs();
      saveCixinDirs(resolved);
      const latest = await cixin.readLatest(resolved);
      const dataUrl = `data:${latest.mime};base64,${latest.dataBase64}`;
      await processImageSource(dataUrl, false, true);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    }
  }

  async function handleOpenOverlay() {
    try {
      await cixin.openOverlay(loadSavedOverlaySize());
      pushOverlay(boardState, strategy, prefs, watching, sharing, currentLocation, statusMsg);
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
                  <button type="button" className="btn small" onClick={() => void handleOpenPicker()}>
                    切换画面
                  </button>
                  <button type="button" className="btn small primary" onClick={() => stopShare(false)}>
                    停止
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="btn small primary" onClick={() => void handleOpenPicker()}>
                    选择画面并开始
                  </button>
                  <span className="muted small">支持选游戏窗口或整个屏幕，无原生共享条</span>
                </>
              ))}

            {inputMode === "watch" &&
              (dirs.length === 0 ? (
                <>
                  <button type="button" className="btn small primary" onClick={() => void handlePickDir()}>
                    选择目录
                  </button>
                  <span className="muted small">指定截图目录（screen\jd 或 screen\wm）</span>
                </>
              ) : (
                <>
                  <span
                    className={watching ? "cixin-status-chip on" : "cixin-status-chip"}
                    title={dirs.join("\n")}
                  >
                    <span className={watching ? "cixin-watch-dot on" : "cixin-watch-dot"} />
                    <span className="cixin-status-chip-text">
                      {watching ? "监听中：" : "已选："}
                      {shortDirLabel(dirs)}
                    </span>
                  </span>
                  <button type="button" className="btn small" onClick={() => void handleReadLatest()}>
                    重算最新
                  </button>
                  <button type="button" className="btn small" onClick={() => void handlePickDir()}>
                    换目录
                  </button>
                  <button
                    type="button"
                    className={watching ? "btn small primary" : "btn small"}
                    onClick={() => void handleToggleWatch()}
                  >
                    {watching ? "停止" : "开始监听"}
                  </button>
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
                setCurrentLocation(v ? { mapId: v, source: "manual" } : null);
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

        <div className="cixin-safety-note">
          安全提示：仅作纯视觉参考（退出慈心工具即自动停止捕获与监听），请保持全程真人手动点击与跑图，切勿搭配连点器、鼠标宏或同步器使用。
        </div>
      </section>

      {pickerOpen && (
        <Modal
          title="选择要识别的画面"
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
                onClick={() => void handleConfirmPicker()}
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
                if (k === "camera") {
                  void refreshCameraSources();
                } else if (k === "obs") {
                  void refreshObsScenes();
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
                placeholder="密码（可选）"
                disabled={obsConnected}
              />
              <button
                type="button"
                className={obsConnected ? "btn small" : "btn small primary"}
                disabled={obsConnecting}
                onClick={() => void handleConnectObs()}
              >
                {obsConnecting ? "连接中..." : obsConnected ? "断开" : "连接 OBS"}
              </button>
            </div>
          )}

          <div className="cixin-picker-grid">
            {(pickerKind === "window" || pickerKind === "screen") &&
              pickerSources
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
                      void startNativeCapture(src);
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

            {pickerKind === "camera" &&
              pickerCameras.map((cam) => (
                <button
                  key={cam.deviceId || cam.label}
                  type="button"
                  className={
                    pickerSelectedId === cam.deviceId
                      ? "cixin-picker-card active"
                      : "cixin-picker-card"
                  }
                  onClick={() => setPickerSelectedId(cam.deviceId)}
                  onDoubleClick={() => {
                    setPickerSelectedId(cam.deviceId);
                    setPickerOpen(false);
                    void startCameraCapture(cam);
                  }}
                >
                  <div className="cixin-picker-thumb">
                    <span className="muted small">
                      {/obs|virtual|虚拟/i.test(cam.label) ? "OBS 虚拟画面" : "视频设备"}
                    </span>
                  </div>
                  <div className="cixin-picker-title" title={cam.label}>
                    {cam.label}
                  </div>
                  <div className="cixin-picker-meta">低特征 · 零原生共享条</div>
                </button>
              ))}

            {pickerKind === "obs" &&
              pickerObsScenes.map((scene) => (
                <button
                  key={scene.name}
                  type="button"
                  className={
                    pickerSelectedId === scene.name
                      ? "cixin-picker-card active"
                      : "cixin-picker-card"
                  }
                  onClick={() => setPickerSelectedId(scene.name)}
                  onDoubleClick={() => {
                    setPickerSelectedId(scene.name);
                    setPickerOpen(false);
                    void startObsCapture(scene.name);
                  }}
                >
                  <div className="cixin-picker-thumb">
                    {scene.thumbDataUrl ? (
                      <img src={scene.thumbDataUrl} alt={scene.name} />
                    ) : (
                      <span className="muted small">无预览图</span>
                    )}
                  </div>
                  <div className="cixin-picker-title" title={scene.name}>
                    {scene.name}
                  </div>
                  <div className="cixin-picker-meta">
                    {scene.isCurrent ? "当前场景" : "OBS 场景"}
                  </div>
                </button>
              ))}

            {!pickerLoading &&
              (pickerKind === "window" || pickerKind === "screen") &&
              pickerSources.filter((s) => s.kind === pickerKind).length === 0 && (
                <div className="muted small cixin-picker-empty">
                  {cixin.available
                    ? `未找到可用的${pickerKind === "window" ? "窗口" : "屏幕"}，请确认目标窗口未最小化后点「刷新列表」。`
                    : "窗口/屏幕原生捕获仅桌面版可用，浏览器预览请切换「虚拟摄像头」或「OBS 直连」。"}
                </div>
              )}

            {!pickerLoading && pickerKind === "camera" && pickerCameras.length === 0 && (
              <div className="muted small cixin-picker-empty">
                未检测到虚拟摄像头。请在 OBS 中点击「启动虚拟摄像机」，再点「刷新列表」。
              </div>
            )}

            {!pickerLoading && pickerKind === "obs" && !obsConnected && (
              <div className="muted small cixin-picker-empty">
                请在 OBS 开启「工具 → WebSocket 服务器设置」（默认端口 4455），然后点击上方「连接 OBS」。
              </div>
            )}

            {!pickerLoading && pickerKind === "obs" && obsConnected && pickerObsScenes.length === 0 && (
              <div className="muted small cixin-picker-empty">
                已连接 OBS，但未读取到场景，请点击「刷新列表」。
              </div>
            )}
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

  // 退出慈心渡鬼工具（组件卸载）时，仅在慈心自身持有 watcher 时才停止监听
  useEffect(() => {
    return () => {
      if (cixin.available) {
        if (getWatcherOwner() === "cixin") {
          void cixin.stopWatch();
          releaseWatcher("cixin");
        }
        void cixin.closeOverlay();
      }
    };
  }, []);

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
