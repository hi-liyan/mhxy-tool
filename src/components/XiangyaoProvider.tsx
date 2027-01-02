import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { cixin, xiangyao, zhuagui, type CixinCaptureSource } from "../storage";
import {
  getSharedObsClient,
  subscribeObsConnection,
  type ObsWsClient,
} from "./obsClient";
import { useUi } from "./ui";
import { XIANGYAO_MAPS, XIANGYAO_MONSTERS, type ActiveXiangyaoTask } from "./xiangyaoData";
import {
  DEFAULT_XIANGYAO_OCR_PROFILE,
  normalizeXiangyaoOcrProfile,
  parseXiangyaoOcrText,
  type XiangyaoOcrProfile,
} from "./xiangyaoOcr";
import {
  XiangyaoTracker,
  isXiangyaoPanelVisible,
  isXiangyaoTaskComplete,
  mergeXiangyaoPasses,
  xiangyaoTaskKey,
} from "./xiangyaoPipeline";
import {
  XIANGYAO_EV,
  computeXiangyaoStats,
  loadSavedXiangyaoOverlaySize,
  loadXiangyaoPrefs,
  sanitizeXiangyaoLogEntries,
  saveXiangyaoPrefs,
  type XiangyaoLogEntry,
  type XiangyaoLogFile,
  type XiangyaoOverlayPayload,
  type XiangyaoPrefs,
  type XiangyaoStats,
} from "./xiangyaoSync";
import { decodeFrame, preprocessCropForOcr, signatureDiffRatio } from "./zhuaguiOcr";
import type { PanelRect } from "./zhuaguiPanel";
import { readRows } from "./zhuaguiPipeline";

export interface XiangyaoCropPreviewResult {
  rawText?: string;
  summary?: string;
  error?: string;
}

export interface XiangyaoOcrDebug {
  preview: string;
  raw: string;
  engine: string;
  ms: number;
  conf: number;
}

export interface XiangyaoContextValue {
  prefs: XiangyaoPrefs;
  updatePrefs: (patch: Partial<XiangyaoPrefs>) => void;
  activeTask: ActiveXiangyaoTask | null;
  logEntries: XiangyaoLogEntry[];
  stats: XiangyaoStats;
  sharing: boolean;
  overlayOpen: boolean;
  statusText: string;
  captureSources: CixinCaptureSource[];
  selectedSourceId: string;
  setSelectedSourceId: (id: string) => void;
  captureMode: "window" | "obs";
  captureSourceLabel: string;
  obsConnected: boolean;
  setObsConnected: (connected: boolean) => void;
  obsClientRef: MutableRefObject<ObsWsClient | null>;
  panelLocked: boolean;
  ocrDebug: XiangyaoOcrDebug | null;
  hasLastFullFrame: boolean;
  getLastFullFrame: () => string | null;
  saveManualPanelRect: (rect: PanelRect) => void;
  previewCropOcr: (rect: PanelRect) => Promise<XiangyaoCropPreviewResult>;
  runOcrOnDataUrl: (dataUrl: string, label?: string) => Promise<void>;
  refreshSources: () => Promise<void>;
  startCapture: (sourceId?: string) => Promise<void>;
  startNativeCapture: (src: CixinCaptureSource) => void;
  startObsCapture: (targetName: string) => void;
  stopCapture: () => void;
  toggleOverlay: () => Promise<void>;
  markCurrentDone: () => void;
  clearActiveTask: () => void;
  simulateText: (text: string) => string;
  deleteLogEntry: (id: string) => void;
  clearLog: () => void;
  backgroundActive: boolean;
}

const XiangyaoContext = createContext<XiangyaoContextValue | null>(null);

export function useXiangyao(): XiangyaoContextValue {
  const ctx = useContext(XiangyaoContext);
  if (!ctx) throw new Error("useXiangyao 必须在 XiangyaoProvider 内使用");
  return ctx;
}

export function XiangyaoProvider({ children }: { children: ReactNode }) {
  const { toast } = useUi();
  const [prefs, setPrefs] = useState<XiangyaoPrefs>(() => loadXiangyaoPrefs());
  const [activeTask, setActiveTask] = useState<ActiveXiangyaoTask | null>(null);
  const [logEntries, setLogEntries] = useState<XiangyaoLogEntry[]>([]);
  const [sharing, setSharing] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [statusText, setStatusText] = useState("待命");
  const [captureSources, setCaptureSources] = useState<CixinCaptureSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [captureMode, setCaptureMode] = useState<"window" | "obs">("window");
  const [captureSourceLabel, setCaptureSourceLabel] = useState("");
  const [obsConnected, setObsConnected] = useState(() => Boolean(getSharedObsClient()?.isOpen));
  const [hasLastFullFrame, setHasLastFullFrame] = useState(false);
  const [ocrDebug, setOcrDebug] = useState<XiangyaoOcrDebug | null>(null);
  const [ocrProfile, setOcrProfile] = useState<XiangyaoOcrProfile>(() => ({
    ...DEFAULT_XIANGYAO_OCR_PROFILE,
  }));

  const trackerRef = useRef(new XiangyaoTracker());
  const activeTaskRef = useRef<ActiveXiangyaoTask | null>(null);
  const prefsRef = useRef(prefs);
  const profileRef = useRef(ocrProfile);
  const logRef = useRef<XiangyaoLogEntry[]>(logEntries);
  const sharingRef = useRef(false);
  const overlayOpenRef = useRef(false);
  const busyRef = useRef(false);
  const runEpochRef = useRef(0);
  const logLoadFailedRef = useRef(false);
  const logReadyRef = useRef(false);
  const profileLoadFailedRef = useRef(false);
  const profileReadyRef = useRef(false);
  const lastFrameDimsRef = useRef<{ w: number; h: number } | null>(null);
  const mediumVerifiedRef = useRef<boolean | null>(null);
  const lastSigRef = useRef("");
  const timerRef = useRef<number | null>(null);
  const captureModeRef = useRef<"window" | "obs">("window");
  const windowSourceIdRef = useRef("");
  const obsTargetRef = useRef("");
  const obsClientRef = useRef<ObsWsClient | null>(getSharedObsClient());
  const lastFullFrameRef = useRef<string | null>(null);

  activeTaskRef.current = activeTask;
  prefsRef.current = prefs;
  profileRef.current = ocrProfile;
  logRef.current = logEntries;
  sharingRef.current = sharing;
  overlayOpenRef.current = overlayOpen;

  // 订阅共享 OBS 连接状态（与抓鬼/慈心共用同一 WebSocket 客户端）
  useEffect(() => {
    return subscribeObsConnection((connected) => {
      setObsConnected(connected);
      obsClientRef.current = connected ? getSharedObsClient() : null;
    });
  }, []);

  // 启动加载独立日志与 OCR 纠错档案（失败不覆盖原文件）
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rawLog = await xiangyao.loadLog();
        if (!cancelled && rawLog) {
          const parsed = JSON.parse(rawLog) as Partial<XiangyaoLogFile>;
          setLogEntries(sanitizeXiangyaoLogEntries(parsed.entries));
        }
        if (!cancelled) {
          logReadyRef.current = true;
          logLoadFailedRef.current = false;
        }
      } catch (e) {
        if (!cancelled) {
          logLoadFailedRef.current = true;
          logReadyRef.current = false;
          toast(`读取降妖伏魔日志失败，已暂停自动写入以免覆盖原文件：${String(e)}`, "err");
        }
      }
      try {
        const rawProfile = await xiangyao.loadOcrProfile();
        if (!cancelled && rawProfile) {
          setOcrProfile(normalizeXiangyaoOcrProfile(JSON.parse(rawProfile)));
        }
        if (!cancelled) {
          profileReadyRef.current = true;
          profileLoadFailedRef.current = false;
        }
      } catch {
        // 识别档案损坏不影响记账与基础解析，但禁止覆盖写入原文件
        if (!cancelled) {
          profileLoadFailedRef.current = true;
          profileReadyRef.current = false;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const persistLog = useCallback(
    (entries: XiangyaoLogEntry[]) => {
      if (logLoadFailedRef.current || !logReadyRef.current) {
        toast("原日志读取失败或未就绪，已跳过写盘以保护原文件", "err");
        return;
      }
      setLogEntries(entries);
      logRef.current = entries;
      const payload: XiangyaoLogFile = { version: 1, entries };
      void xiangyao.saveLog(JSON.stringify(payload)).catch((e) => {
        toast(`保存降妖伏魔日志失败：${String(e)}`, "err");
      });
    },
    [toast],
  );

  const settleTask = useCallback(
    (
      task: ActiveXiangyaoTask,
      settleMode: XiangyaoLogEntry["settleMode"],
      outcome: XiangyaoLogEntry["outcome"] = "confirmed",
    ) => {
      const now = Date.now();
      const durationSec = Math.max(1, Math.round((now - task.acceptedAt) / 1000));
      const entry: XiangyaoLogEntry = {
        id: `xyl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        ts: now,
        monsterId: task.monsterId,
        actionKind: task.actionKind,
        mapId: task.mapId,
        rawMapName: task.rawMapName,
        x: task.x,
        y: task.y,
        relocateCount: task.relocateCount,
        durationSec: durationSec < 600 ? durationSec : undefined,
        source: task.source,
        settleMode,
        outcome,
      };
      persistLog([entry, ...logRef.current].slice(0, 2000));
    },
    [persistLog],
  );

  const stats = useMemo(() => computeXiangyaoStats(logEntries), [logEntries]);

  const canToggleCapture =
    captureMode === "obs" ? Boolean(obsTargetRef.current && obsConnected) : Boolean(selectedSourceId);

  const broadcastOverlay = useCallback(() => {
    if (!xiangyao.available || !overlayOpenRef.current) return;
    const payload: XiangyaoOverlayPayload = {
      activeTask: activeTaskRef.current,
      sharing: sharingRef.current,
      canToggleCapture,
      sessionCount: stats.sessionCount,
      avgDurationSec: stats.avgDurationSec,
      lastDurationSec: stats.lastDurationSec,
      showSpawnCountdown: prefsRef.current.showSpawnCountdown,
      statusText,
    };
    void emitTo("xiangyao-pad", XIANGYAO_EV.stateUpdated, payload).catch(() => {});
  }, [canToggleCapture, stats.avgDurationSec, stats.lastDurationSec, stats.sessionCount, statusText]);

  useEffect(() => {
    broadcastOverlay();
  }, [activeTask, sharing, statusText, stats, prefs.showSpawnCountdown, broadcastOverlay]);

  const updatePrefs = useCallback((patch: Partial<XiangyaoPrefs>) => {
    if ("ocrModelId" in patch) mediumVerifiedRef.current = null;
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveXiangyaoPrefs(next);
      return next;
    });
  }, []);

  const refreshSources = useCallback(async () => {
    if (!cixin.available) {
      setCaptureSources([]);
      return;
    }
    try {
      const list = await cixin.listCaptureSources();
      setCaptureSources(list);
      if (list.length > 0 && !list.some((s) => s.id === selectedSourceId)) {
        const game = list.find((s) => /梦幻西游|xyq|mhxy/i.test(s.title));
        const pick = game ?? list[0];
        setSelectedSourceId(pick.id);
        windowSourceIdRef.current = pick.id;
      }
    } catch (e) {
      toast(`获取窗口列表失败：${String(e)}`, "err");
    }
  }, [selectedSourceId, toast]);

  const computePanelKey = useCallback(async (w: number, h: number): Promise<string | null> => {
    const srcTag =
      captureModeRef.current === "obs"
        ? `obs:${obsTargetRef.current}`
        : `win:${windowSourceIdRef.current || "paste"}`;
    if (!srcTag || w <= 0 || h <= 0) return null;
    try {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(srcTag));
      const hash = Array.from(new Uint8Array(bytes).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hash}:${w}x${h}`;
    } catch {
      return `${srcTag}:${w}x${h}`;
    }
  }, []);

  const persistOcrProfile = useCallback(
    (next: XiangyaoOcrProfile) => {
      if (profileLoadFailedRef.current || !profileReadyRef.current) return;
      profileRef.current = next;
      setOcrProfile(next);
      void xiangyao.saveOcrProfile(JSON.stringify(next)).catch((e) => {
        toast(`保存降妖伏魔识别档案失败：${String(e)}`, "err");
      });
    },
    [toast],
  );

  const processDataUrl = useCallback(
    async (dataUrl: string, skipDiffCheck = false, sourceHint?: string, epoch?: number) => {
      const isStale = () => epoch !== undefined && epoch !== runEpochRef.current;
      if (isStale()) return;

      lastFullFrameRef.current = dataUrl;
      setHasLastFullFrame(true);

      const canvas = await decodeFrame(dataUrl);
      if (isStale()) return;
      const frameW = canvas.width;
      const frameH = canvas.height;
      lastFrameDimsRef.current = frameW > 0 && frameH > 0 ? { w: frameW, h: frameH } : null;

      // 优先读取「捕获源 + 分辨率」对应的面板记忆（xiangyao_ocr_profile.json），回退到基础 prefs.cropRect
      let rect = prefsRef.current.cropRect;
      if (frameW > 0 && frameH > 0) {
        const pKey = await computePanelKey(frameW, frameH);
        if (isStale()) return;
        const mem = pKey ? profileRef.current.panels[pKey] : undefined;
        if (mem?.rect) rect = mem.rect;
      }

      // 根据实际裁剪像素宽度自适应放大倍率：足够清晰时用 1x，减少检测像素 4 倍以大幅提速
      const cropPxW = Math.round(frameW * rect.w);
      const ocrScale: 1 | 2 = cropPxW >= 240 ? 1 : 2;
      const pass1 = preprocessCropForOcr(canvas, rect, {
        scale: ocrScale,
        mode: "contrast",
        threshold: 165,
        contrast: 1.35,
      });

      // 当状态机处于待确认（1/2 帧）或待消失（1~2/3 帧）时，禁止跳过静态帧以免永久卡死
      const mustConfirm = trackerRef.current.hasPendingState;
      if (
        !skipDiffCheck &&
        !mustConfirm &&
        lastSigRef.current &&
        signatureDiffRatio(lastSigRef.current, pass1.signature) < 0.008
      ) {
        return;
      }
      lastSigRef.current = pass1.signature;

      // 缓存 ocr-medium 安装校验结果，避免每帧重复调用 listInstalledModels IPC
      let targetModelId = prefsRef.current.ocrModelId || "ocr-small";
      if (targetModelId === "ocr-medium" && zhuagui.available) {
        if (mediumVerifiedRef.current === null) {
          try {
            const installed = await zhuagui.listInstalledModels();
            const m = installed.find((item) => item.modelId === "ocr-medium");
            mediumVerifiedRef.current = Boolean(m?.installed && m?.valid);
          } catch {
            mediumVerifiedRef.current = false;
          }
        }
        if (!mediumVerifiedRef.current) {
          targetModelId = "ocr-small";
          setPrefs((prev) => {
            const next = { ...prev, ocrModelId: "ocr-small" };
            saveXiangyaoPrefs(next);
            return next;
          });
          toast("检测到 PP-OCRv6 Medium 未安装，已自动回退至 Small", "err");
        }
      }
      if (isStale()) return;

      const stripDataPrefix = (s: string) => {
        const i = s.indexOf(",");
        return i >= 0 ? s.slice(i + 1) : s;
      };
      const pass1Url = pass1.getOriginal();
      const ocrOpts = {
        modelId: targetModelId,
        useGpu: prefsRef.current.gpuEnabled,
        gpuAdapterIndex: null,
      };
      const tStart = performance.now();
      const r1 = await zhuagui.recognize(stripDataPrefix(pass1Url), ocrOpts);
      if (isStale()) return;
      const text1 = readRows(r1);
      const parsed1 = parseXiangyaoOcrText(text1, profileRef.current);

      let finalParsed = parsed1;
      let highConfText = text1;
      let previewDataUrl = pass1Url;
      // 仅当第一通未解析出完整有效任务时才补跑第二通黄字增强，避免常规/悬停帧耗时翻倍
      if (!isXiangyaoTaskComplete(parsed1)) {
        const pass2 = preprocessCropForOcr(canvas, rect, {
          scale: ocrScale,
          mode: "yellow_text",
          threshold: 155,
          contrast: 1.4,
        });
        const pass2Url = pass2.buildEnhancedPreview();
        const r2 = await zhuagui.recognize(stripDataPrefix(pass2Url), ocrOpts);
        if (isStale()) return;
        const text2 = readRows(r2);
        const parsed2 = parseXiangyaoOcrText(text2, profileRef.current);
        finalParsed = mergeXiangyaoPasses(parsed1, parsed2);
        // 仅当第一通为空且第二通有效时替换高置信文本，避免黄字增强乱码污染可见性判定
        if (!highConfText.trim() && text2.trim()) {
          highConfText = text2;
          previewDataUrl = pass2Url;
        }
      }

      const elapsedMs = Math.round(performance.now() - tStart);
      setOcrDebug({
        preview: previewDataUrl.startsWith("data:") ? previewDataUrl : `data:image/png;base64,${previewDataUrl}`,
        raw: highConfText,
        engine: targetModelId === "ocr-medium" ? "PP-OCRv6 Medium" : "PP-OCRv6 Small",
        ms: elapsedMs,
        conf: finalParsed?.confidence ?? 0,
      });

      const panelVisible = isXiangyaoPanelVisible({
        highConfText,
        parsed: finalParsed,
        hasPanelBounds: true,
      });

      const outcome = trackerRef.current.observe({
        current: activeTaskRef.current,
        parsed: finalParsed,
        panelVisible,
      });

      if (outcome.type === "activated") {
        activeTaskRef.current = outcome.task;
        setActiveTask(outcome.task);
        setStatusText("已锁定任务");
      } else if (outcome.type === "stage2") {
        activeTaskRef.current = outcome.task;
        setActiveTask(outcome.task);
        setStatusText("巧智魔 2/2");
      } else if (outcome.type === "relocated") {
        activeTaskRef.current = outcome.task;
        setActiveTask(outcome.task);
        setStatusText("坐标已更新");
      } else if (outcome.type === "replaced") {
        if (prefsRef.current.autoSettle) {
          settleTask(outcome.settled, outcome.settledMode, "confirmed");
        }
        activeTaskRef.current = outcome.next;
        setActiveTask(outcome.next);
        setStatusText("已切下一环");
      } else if (outcome.type === "vanished") {
        if (prefsRef.current.autoSettle) {
          settleTask(outcome.settled, outcome.settledMode, "unverified");
        }
        activeTaskRef.current = null;
        setActiveTask(null);
        setStatusText("待接任务");
      } else if (outcome.reason === "panel_hidden") {
        setStatusText("画面冻结保护中");
      } else if (sourceHint) {
        setStatusText(finalParsed ? `${sourceHint}：待再确认一帧` : `${sourceHint}：未识别到降妖任务`);
      }
    },
    [computePanelKey, settleTask, toast],
  );

  const runOcrOnDataUrl = useCallback(
    async (dataUrl: string, label = "粘贴截图") => {
      lastFullFrameRef.current = dataUrl;
      setHasLastFullFrame(true);
      if (!zhuagui.available) {
        toast("已载入截图，可用于可视化框选（本地 OCR 仅桌面端可用）");
        return;
      }
      try {
        await processDataUrl(dataUrl, true, label);
      } catch (e) {
        toast(`识别${label}失败：${String(e)}`, "err");
      }
    },
    [processDataUrl, toast],
  );

  const getLastFullFrame = useCallback(() => lastFullFrameRef.current, []);

  const saveManualPanelRect = useCallback(
    (rect: PanelRect) => {
      lastSigRef.current = "";
      updatePrefs({ cropRect: { ...rect }, panelLocked: true });
      const dims = lastFrameDimsRef.current;
      if (dims) {
        void computePanelKey(dims.w, dims.h).then((pKey) => {
          if (!pKey) return;
          const prev = profileRef.current;
          persistOcrProfile({
            ...prev,
            panels: {
              ...prev.panels,
              [pKey]: { rect: { ...rect }, updatedAt: Date.now() },
            },
            updatedAt: Date.now(),
          });
        });
      }
      setStatusText("已锁定框选区域");
      toast("已保存并锁定降妖伏魔任务栏区域（按当前源与分辨率记忆）");
    },
    [computePanelKey, persistOcrProfile, toast, updatePrefs],
  );

  const previewCropOcr = useCallback(
    async (rect: PanelRect): Promise<XiangyaoCropPreviewResult> => {
      const snap = lastFullFrameRef.current;
      if (!snap) return { error: "暂无游戏画面快照" };
      if (!zhuagui.available) return { error: "浏览器预览模式不支持本地 OCR" };
      try {
        const canvas = await decodeFrame(snap);
        const prep = preprocessCropForOcr(canvas, rect, {
          scale: 2,
          mode: "contrast",
          threshold: 165,
          contrast: 1.35,
        });
        const prepUrl = prep.getOriginal();
        const commaIdx = prepUrl.indexOf(",");
        const regions = await zhuagui.recognize(commaIdx >= 0 ? prepUrl.slice(commaIdx + 1) : prepUrl, {
          modelId: prefsRef.current.ocrModelId,
          useGpu: prefsRef.current.gpuEnabled,
          gpuAdapterIndex: null,
        });
        const rawText = readRows(regions);
        const parsed = parseXiangyaoOcrText(rawText, profileRef.current);
        if (!parsed) {
          return { rawText, summary: "未检测到降妖伏魔任务锚点" };
        }
        const m = XIANGYAO_MONSTERS[parsed.monsterId].name;
        const mapName = (parsed.mapId && XIANGYAO_MAPS[parsed.mapId]?.name) || parsed.rawMapName || "未知地图";
        return {
          rawText,
          summary: `${m} · ${mapName}(${parsed.x ?? "?"}, ${parsed.y ?? "?"})`,
        };
      } catch (e) {
        return { error: String(e) };
      }
    },
    [],
  );

  const markCurrentDone = useCallback(() => {
    const cur = activeTaskRef.current;
    if (!cur) return;
    trackerRef.current.dismiss(xiangyaoTaskKey(cur));
    settleTask(cur, "manual", "confirmed");
    setActiveTask(null);
    activeTaskRef.current = null;
    setStatusText("已记入完成");
  }, [settleTask]);

  const clearActiveTask = useCallback(() => {
    const cur = activeTaskRef.current;
    if (cur) trackerRef.current.dismiss(xiangyaoTaskKey(cur));
    trackerRef.current.reset();
    setActiveTask(null);
    activeTaskRef.current = null;
    setStatusText("待命");
  }, []);

  const stopCapture = useCallback(() => {
    runEpochRef.current += 1;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    sharingRef.current = false;
    setSharing(false);
    setStatusText("已暂停");
  }, []);

  const runTick = useCallback(async () => {
    if (!sharingRef.current || busyRef.current) return;
    const epoch = runEpochRef.current;
    busyRef.current = true;
    try {
      let dataUrl: string | null = null;
      if (captureModeRef.current === "obs") {
        const client = obsClientRef.current ?? getSharedObsClient();
        const target = obsTargetRef.current;
        if (!client?.isOpen || !target) {
          if (epoch === runEpochRef.current) setStatusText("OBS 连接已断开");
          return;
        }
        dataUrl = await client.getSourceScreenshot(target);
      } else {
        const winId = windowSourceIdRef.current;
        if (!winId) return;
        const frame = await cixin.captureFrame(winId);
        dataUrl = `data:${frame.mime};base64,${frame.dataBase64}`;
      }
      if (!dataUrl || epoch !== runEpochRef.current) return;
      await processDataUrl(dataUrl, false, undefined, epoch);
    } catch (e) {
      if (epoch === runEpochRef.current) {
        const msg = e instanceof Error ? e.message : String(e);
        setStatusText(
          captureModeRef.current === "obs"
            ? `OBS 截图失败：${msg.slice(0, 28)}`
            : `捕获失败：${msg.slice(0, 28)}`,
        );
      }
    } finally {
      busyRef.current = false;
    }
  }, [processDataUrl]);

  const beginLoop = useCallback(
    (label: string) => {
      runEpochRef.current += 1;
      lastSigRef.current = "";
      sharingRef.current = true;
      setSharing(true);
      setCaptureSourceLabel(label);
      setStatusText("识别中…");
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      void runTick();
      // 提高轮询采样频率以瞬时捕捉鼠标悬停怪名弹出的坐标浮层；静态帧由 diff 节流跳过，不额外占用算力
      timerRef.current = window.setInterval(() => {
        void runTick();
      }, 450);
    },
    [runTick],
  );

  const startNativeCapture = useCallback(
    (src: CixinCaptureSource) => {
      if (!cixin.available) {
        toast("窗口捕获仅支持桌面客户端", "err");
        return;
      }
      captureModeRef.current = "window";
      setCaptureMode("window");
      windowSourceIdRef.current = src.id;
      setSelectedSourceId(src.id);
      beginLoop(src.title);
    },
    [beginLoop, toast],
  );

  const startObsCapture = useCallback(
    (targetName: string) => {
      const client = obsClientRef.current ?? getSharedObsClient();
      if (!client?.isOpen) {
        toast("请先连接 OBS WebSocket", "err");
        return;
      }
      obsClientRef.current = client;
      captureModeRef.current = "obs";
      setCaptureMode("obs");
      obsTargetRef.current = targetName;
      beginLoop(`OBS · ${targetName}`);
    },
    [beginLoop, toast],
  );

  const startCapture = useCallback(
    async (sourceId?: string) => {
      if (captureModeRef.current === "obs" && obsTargetRef.current) {
        startObsCapture(obsTargetRef.current);
        return;
      }
      if (!cixin.available) {
        toast("实时屏幕识别仅支持桌面客户端，浏览器预览下可使用模拟测试。");
        return;
      }
      const targetId = sourceId ?? (windowSourceIdRef.current || selectedSourceId);
      if (!targetId) {
        toast("请先选择游戏窗口或 OBS 采集源");
        return;
      }
      captureModeRef.current = "window";
      setCaptureMode("window");
      windowSourceIdRef.current = targetId;
      setSelectedSourceId(targetId);
      const found = captureSources.find((s) => s.id === targetId);
      beginLoop(found?.title ?? "游戏窗口");
    },
    [beginLoop, captureSources, selectedSourceId, startObsCapture, toast],
  );

  const toggleOverlay = useCallback(async () => {
    if (!xiangyao.available) {
      toast("独立悬浮窗仅支持桌面客户端");
      return;
    }
    try {
      if (overlayOpen) {
        await xiangyao.closeOverlay();
        overlayOpenRef.current = false;
        setOverlayOpen(false);
      } else {
        const size = activeTaskRef.current ? loadSavedXiangyaoOverlaySize() : undefined;
        await xiangyao.showOverlay(size);
        overlayOpenRef.current = true;
        setOverlayOpen(true);
        broadcastOverlay();
      }
    } catch (e) {
      toast(`切换降妖悬浮窗失败：${String(e)}`, "err");
    }
  }, [broadcastOverlay, overlayOpen, toast]);

  // 监听来自 xiangyao-pad 的跨窗指令
  useEffect(() => {
    if (!xiangyao.available) return;
    const unlisteners = [
      listen(XIANGYAO_EV.overlayReady, () => {
        overlayOpenRef.current = true;
        setOverlayOpen(true);
        broadcastOverlay();
      }),
      listen(XIANGYAO_EV.overlayClosed, () => {
        overlayOpenRef.current = false;
        setOverlayOpen(false);
      }),
      listen(XIANGYAO_EV.markDone, () => {
        markCurrentDone();
      }),
      listen(XIANGYAO_EV.toggleCapture, () => {
        if (sharingRef.current) stopCapture();
        else void startCapture();
      }),
    ];
    return () => {
      for (const p of unlisteners) void p.then((fn) => fn());
    };
  }, [broadcastOverlay, markCurrentDone, startCapture, stopCapture]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  /** 模拟识别：直接送入解析器与状态机，方便浏览器预览及实机校准 */
  const simulateText = useCallback(
    (text: string): string => {
      const parsed = parseXiangyaoOcrText(text, profileRef.current);
      if (!parsed) return "未检测到降妖伏魔任务锚点";
      const visible = isXiangyaoPanelVisible({ highConfText: text, parsed, hasPanelBounds: true });
      trackerRef.current.observe({ current: activeTaskRef.current, parsed, panelVisible: visible });
      const outcome = trackerRef.current.observe({
        current: activeTaskRef.current,
        parsed,
        panelVisible: visible,
      });
      if (outcome.type === "activated") {
        activeTaskRef.current = outcome.task;
        setActiveTask(outcome.task);
        setStatusText("模拟任务已生效");
        return `已识别：${outcome.task.monsterId} @ ${outcome.task.rawMapName || outcome.task.mapId}(${outcome.task.x},${outcome.task.y})`;
      }
      if (outcome.type === "stage2") {
        activeTaskRef.current = outcome.task;
        setActiveTask(outcome.task);
        return `巧智魔进入 2/2 阶段：(${outcome.task.x},${outcome.task.y})`;
      }
      if (outcome.type === "relocated") {
        activeTaskRef.current = outcome.task;
        setActiveTask(outcome.task);
        return `同环移位第 ${outcome.task.relocateCount} 次：(${outcome.task.x},${outcome.task.y})`;
      }
      if (outcome.type === "replaced") {
        if (prefsRef.current.autoSettle) settleTask(outcome.settled, "auto_replaced", "confirmed");
        activeTaskRef.current = outcome.next;
        setActiveTask(outcome.next);
        return `已自动结算上环并切换到新任务`;
      }
      return `未触发更新（${outcome.type === "noop" ? outcome.reason : outcome.type}）`;
    },
    [computePanelKey, settleTask, toast],
  );

  const deleteLogEntry = useCallback(
    (id: string) => {
      persistLog(logRef.current.filter((e) => e.id !== id));
    },
    [persistLog],
  );

  const clearLog = useCallback(() => {
    persistLog([]);
  }, [persistLog]);

  const value = useMemo<XiangyaoContextValue>(
    () => ({
      prefs,
      updatePrefs,
      activeTask,
      logEntries,
      stats,
      sharing,
      overlayOpen,
      statusText,
      captureSources,
      selectedSourceId,
      setSelectedSourceId,
      captureMode,
      captureSourceLabel,
      obsConnected,
      setObsConnected,
      obsClientRef,
      panelLocked: Boolean(prefs.panelLocked),
      ocrDebug,
      hasLastFullFrame,
      getLastFullFrame,
      saveManualPanelRect,
      previewCropOcr,
      runOcrOnDataUrl,
      refreshSources,
      startCapture,
      startNativeCapture,
      startObsCapture,
      stopCapture,
      toggleOverlay,
      markCurrentDone,
      clearActiveTask,
      simulateText,
      deleteLogEntry,
      clearLog,
      backgroundActive: sharing || overlayOpen,
    }),
    [
      activeTask,
      captureMode,
      captureSourceLabel,
      captureSources,
      clearActiveTask,
      clearLog,
      deleteLogEntry,
      getLastFullFrame,
      hasLastFullFrame,
      logEntries,
      markCurrentDone,
      obsConnected,
      ocrDebug,
      overlayOpen,
      prefs,
      previewCropOcr,
      refreshSources,
      runOcrOnDataUrl,
      saveManualPanelRect,
      selectedSourceId,
      sharing,
      simulateText,
      startCapture,
      startNativeCapture,
      startObsCapture,
      stats,
      statusText,
      stopCapture,
      toggleOverlay,
      updatePrefs,
    ],
  );

  return <XiangyaoContext.Provider value={value}>{children}</XiangyaoContext.Provider>;
}
