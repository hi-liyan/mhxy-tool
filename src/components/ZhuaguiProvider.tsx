import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import {
  MODEL_CATALOG,
  type InstalledModelStatus,
  type ModelDownloadProgress,
  type RuntimeModelsStatus,
  type SystemHardwareInfo,
  type VisionBenchmarkResult,
} from "../modelCatalog";
import { useStore } from "../store";
import {
  cixin,
  zhuagui,
  type CixinCaptureSource,
  type ModelInferenceOpts,
  type OcrRegion,
  type ZhuaguiSamplesStats,
} from "../storage";
import {
  connectSharedObsClient,
  getSharedObsClient,
  loadObsConfig,
  subscribeObsConnection,
  type ObsWsClient,
} from "./obsClient";
import { useUi } from "./ui";
import {
  GHOST_ARCHETYPES,
  ZHUAGUI_MAPS,
  mergeGhostTaskUpdate,
  orderGhostTasks,
  type ActiveGhostTask,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";
import {
  AutoSettleTracker,
  complete,
  isConfirmedAutoReplace,
  isTaskPanelVisible,
  mergePasses,
  readRows,
  shouldSettleOnReplace,
  TaskTracker,
  taskKey,
} from "./zhuaguiPipeline";
import {
  COMBAT_HUD_RECT,
  EMPTY_MONSTER_TEMPLATES,
  cropRectToPngDataUrl,
  isCombatHudText,
  locateCombatBossCropRect,
  matchMonsterEmbedding,
  normalizeTemplateStore,
  parseCombatBossAiResponse,
  recordTemplateFeedback,
  upsertMonsterTemplate,
  type MonsterTemplateStore,
} from "./zhuaguiVision";
import {
  CombatHitDeduplicator,
  buildCombatUnitRoster,
  extractCombatHitsFromOcrText,
} from "./zhuaguiCombat";
import {
  EMPTY_COMBAT_PROFILES,
  buildRosterContextForAi,
  mergeCombatPartyFromAi,
  normalizeCombatProfilesStore,
  parseAiCombatPartyResponse,
  type CombatProfilesStore,
} from "./zhuaguiCombatProfile";
import {
  CombatRoundTracker,
  buildOverlayCombatStatsSummary,
  createEmptyCombatSession,
  generateDemoCombatBattles,
  generateDemoCombatEvents,
  normalizeCombatSessionFile,
  reconcileBattleInSession,
  reconcileSessionWithLogs,
  recordRejectedCombatHits,
  recoverInterruptedCombatSession,
  summarizeBattleRounds,
  upsertBattleInSession,
  type CombatDamageEvent,
  type CombatRoundJournalEntry,
  type CombatSessionListItem,
  type CombatStatsSessionFile,
  type OverlayCombatStatsSummary,
  type RoundObserveOutcome,
  type RoundStatsSummary,
} from "./zhuaguiCombatSession";
import {
  agrees,
  comparable,
  expandPanel,
  panelKey,
  PanelSession,
  parseAiLocateResponse,
  readPanel,
  readPanelEntries,
  scanPanel,
  validPanel,
  writePanel,
  type PanelEvidence,
  type PanelRect,
} from "./zhuaguiPanel";
import {
  DEFAULT_OCR_PROFILE,
  applyAiCalibrationToProfile,
  checkFrameHealth,
  confirmAliasCandidate,
  cropCoordSubImage,
  decodeFrame,
  dismissAliasCandidate,
  getPanelMemory,
  getPendingAliasCandidates,
  learnFromCorrection,
  matchMapNameInText,
  normalizeOcrProfile,
  parseAiCalibrationResponse,
  parseGhostCompletionMessage,
  parseGhostOcrTasks,
  parseGhostOcrText,
  preprocessCropForOcr,
  recordPanelHealth,
  removePanelMemory,
  shouldInvokeAiCalibration,
  signatureDiffRatio,
  upsertPanelMemory,
  type OcrPreprocessConfig,
  type ParsedGhostResult,
  type PendingAliasCandidate,
  type ZhuaguiOcrProfile,
} from "./zhuaguiOcr";
import {
  ZHUAGUI_EV,
  ZHUAGUI_OVERLAY_PILL_SIZE,
  ZHUAGUI_OVERLAY_PILL_WIDE_SIZE,
  advanceRingTimer,
  computeZhuaguiStats,
  formatDuration,
  isLogEntryUnverified,
  loadSavedZhuaguiOverlaySize,
  loadZhuaguiPrefs,
  sanitizeZhuaguiLogEntries,
  saveZhuaguiPrefs,
  validChatRect,
  type RingTimerAnchor,
  type ZhuaguiLogEntry,
  type ZhuaguiLogFile,
  type ZhuaguiOverlayPayload,
  type ZhuaguiPrefs,
  type ZhuaguiStats,
} from "./zhuaguiSync";

export interface OcrDebugSnapshot {
  raw: string;
  preview: string;
  processed: string;
  engine: string;
  ms: number;
  conf: number;
  rawMapToken?: string;
  needAi?: boolean;
}

export interface AutoSettleUndoNotice {
  entry: ZhuaguiLogEntry;
  restorableTask: ActiveGhostTask | null;
  expiresAt: number;
}

export interface ZhuaguiContextValue {
  prefs: ZhuaguiPrefs;
  updatePrefs: (updater: (prev: ZhuaguiPrefs) => ZhuaguiPrefs) => void;
  smallGhost: ActiveGhostTask | null;
  bigGhost: ActiveGhostTask | null;
  tasks: ActiveGhostTask[];
  ringAnchor: { kind: GhostKind; acceptedAt: number } | null;
  logEntries: ZhuaguiLogEntry[];
  logSaveError: string | null;
  retrySaveLog: () => Promise<boolean>;
  combatSaveError: string | null;
  retrySaveCombatSession: () => Promise<boolean>;
  roundJournalError: string | null;
  retrySaveRoundJournal: () => Promise<boolean>;
  clearRoundJournalError: () => void;
  stats: ZhuaguiStats;
  ocrProfile: ZhuaguiOcrProfile;
  samplesStats: ZhuaguiSamplesStats;
  templateCount: number;
  lastAutoSettled: AutoSettleUndoNotice | null;
  combatBusy: boolean;
  hardwareInfo: SystemHardwareInfo | null;
  installedModels: InstalledModelStatus[];
  runtimeStatus: RuntimeModelsStatus | null;
  downloadProgress: ModelDownloadProgress | null;
  downloadingModelId: string | null;
  benchmarkResult: VisionBenchmarkResult | null;
  benchmarkBusy: boolean;
  ocrP95Ms: number;
  perfWarning: string | null;
  combatProfiles: CombatProfilesStore;
  partyProfileBusy: boolean;
  combatSession: CombatStatsSessionFile;
  combatStatsSummary: OverlayCombatStatsSummary;
  roundStats: RoundStatsSummary;
  combatSessionList: CombatSessionListItem[];
  combatRoundJournal: string[];
  inspectedSession: CombatStatsSessionFile | null;
  overlayOpen: boolean;
  sharing: boolean;
  backgroundActive: boolean;
  statusText: string;
  panelStatus: string;
  ocrDebug: OcrDebugSnapshot | null;
  aiBusy: boolean;
  hasPanelEvidence: boolean;
  hasSavedPanel: boolean;
  panelLocked: boolean;
  activePanelRect: PanelRect | null;
  hasLastFullFrame: boolean;
  getLastFullFrame: () => string | null;
  captureDiagnosticSnapshot: () => Promise<void>;
  previewCropOcr: (rect: PanelRect) => Promise<{
    rawText: string;
    mapName?: string;
    x?: number | null;
    y?: number | null;
    ghostTitle?: string;
    kind?: GhostKind | null;
    error?: string;
  }>;
  pendingAliases: PendingAliasCandidate[];
  obsConnected: boolean;
  obsClientRef: React.MutableRefObject<ObsWsClient | null>;
  setObsConnected: (v: boolean) => void;
  toggleOverlay: () => Promise<void>;
  startNativeCapture: (source: CixinCaptureSource) => void;
  startObsCapture: (sceneName: string) => void;
  startBrowserCapture: () => Promise<void>;
  stopShare: (silent?: boolean) => void;
  markDone: (kind: GhostKind) => void;
  decrementCount: () => void;
  unlockPanelAutoLocate: (enable: boolean) => void;
  undoAutoSettle: () => void;
  setGhostArchetype: (kind: GhostKind, archetype: GhostArchetypeId) => void;
  applyManualTask: (input: {
    kind: GhostKind;
    mapId: ZhuaguiMapId;
    x: number;
    y: number;
    round: number;
    archetype: GhostArchetypeId;
    coordRefined?: boolean;
  }) => void;
  saveChatRect: (rect: PanelRect | null) => void;
  runOcrOnDataUrl: (dataUrl: string, fromLive: boolean, source?: string) => Promise<void>;
  runAiCalibration: (previewDataUrl: string, rawText: string, manual: boolean) => Promise<void>;
  recognizeCombatBossManual: () => Promise<void>;
  clearTemplates: () => Promise<void>;
  refreshHardwareAndModels: () => Promise<void>;
  downloadVisionModel: (modelId: string) => Promise<void>;
  cancelDownloadModel: (modelId: string) => Promise<void>;
  removeVisionModel: (modelId: string) => Promise<void>;
  runVisionBenchmark: () => Promise<void>;
  unloadModelsNow: () => Promise<void>;
  profileCombatPartyManual: () => Promise<void>;
  clearCombatProfiles: () => Promise<void>;
  toggleCombatStats: () => Promise<void>;
  recordObservedCombatEvent: (ev: Omit<CombatDamageEvent, "id" | "ts">) => void;
  previewDemoCombatSession: () => void;
  startNewCombatSession: (archiveCurrent?: boolean) => Promise<void>;
  loadHistoricalCombatSession: (sessionId: string) => Promise<void>;
  deleteHistoricalCombatSession: (sessionId: string) => Promise<void>;
  refreshCombatSessionList: () => Promise<void>;
  refreshCombatRoundJournal: () => Promise<void>;
  clearInspectedSession: () => void;
  reviewCurrentPanel: (manual: boolean) => Promise<void>;
  locateCurrentPanelWithAi: (manual: boolean) => Promise<void>;
  saveManualPanelRect: (rect: PanelRect) => void;
  confirmAlias: (token: string) => void;
  dismissAlias: (token: string) => void;
  requestRelocate: () => void;
  forgetPanelLocation: () => void;
  updatePreprocess: (patch: Partial<OcrPreprocessConfig>) => void;
  clearSamples: () => Promise<void>;
  clearLogs: () => Promise<void>;
  confirmLogEntry: (id: string) => void;
  deleteLogEntry: (id: string) => void;
  exportCsv: () => void;
  toggleFlagMap: (id: ZhuaguiMapId) => void;
  toggleMoonMap: (id: ZhuaguiMapId) => void;
}

const ZhuaguiContext = createContext<ZhuaguiContextValue | null>(null);

function makeEntryId(): string {
  return `zg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function ZhuaguiProvider({ children }: { children: ReactNode }) {
  const { toast, confirm } = useUi();
  const { db } = useStore();
  const dbRef = useRef(db);
  dbRef.current = db;
  const [prefs, setPrefs] = useState<ZhuaguiPrefs>(() => loadZhuaguiPrefs());
  const [smallGhost, setSmallGhost] = useState<ActiveGhostTask | null>(null);
  const [bigGhost, setBigGhost] = useState<ActiveGhostTask | null>(null);
  const [logEntries, setLogEntries] = useState<ZhuaguiLogEntry[]>([]);
  const [logReady, setLogReady] = useState(false);
  const [logSaveError, setLogSaveError] = useState<string | null>(null);
  const [combatSaveError, setCombatSaveError] = useState<string | null>(null);
  const [roundJournalError, setRoundJournalError] = useState<string | null>(null);
  const clearRoundJournalError = useCallback(() => setRoundJournalError(null), []);
  const [statsNowMs, setStatsNowMs] = useState(() => Date.now());
  const [ocrProfile, setOcrProfile] = useState<ZhuaguiOcrProfile>(DEFAULT_OCR_PROFILE);
  const [samplesStats, setSamplesStats] = useState<ZhuaguiSamplesStats>({ count: 0, totalBytes: 0, dir: "" });
  const [monsterTemplates, setMonsterTemplates] = useState<MonsterTemplateStore>(EMPTY_MONSTER_TEMPLATES);
  const [combatProfiles, setCombatProfiles] = useState<CombatProfilesStore>(EMPTY_COMBAT_PROFILES);
  const [combatSession, setCombatSession] = useState<CombatStatsSessionFile>(() => createEmptyCombatSession());
  const [combatSessionList, setCombatSessionList] = useState<CombatSessionListItem[]>([]);
  const [combatRoundJournal, setCombatRoundJournal] = useState<string[]>([]);
  const [inspectedSession, setInspectedSession] = useState<CombatStatsSessionFile | null>(null);
  const [lastAutoSettled, setLastAutoSettled] = useState<AutoSettleUndoNotice | null>(null);
  const [combatBusy, setCombatBusy] = useState(false);
  const [partyProfileBusy, setPartyProfileBusy] = useState(false);
  const [hardwareInfo, setHardwareInfo] = useState<SystemHardwareInfo | null>(null);
  const [installedModels, setInstalledModels] = useState<InstalledModelStatus[]>([]);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeModelsStatus | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<ModelDownloadProgress | null>(null);
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [benchmarkResult, setBenchmarkResult] = useState<VisionBenchmarkResult | null>(null);
  const [benchmarkBusy, setBenchmarkBusy] = useState(false);
  const [ocrP95Ms, setOcrP95Ms] = useState(0);
  const [perfWarning, setPerfWarning] = useState<string | null>(null);

  const [overlayOpen, setOverlayOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [statusText, setStatusText] = useState("可选择实时共享、Ctrl+V 粘贴截图或手动录入。");
  const [panelStatus, setPanelStatus] = useState("等待游戏画面");
  const [ocrDebug, setOcrDebug] = useState<OcrDebugSnapshot | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [obsConnected, setObsConnected] = useState(false);
  useEffect(() => {
    return subscribeObsConnection((connected, client) => {
      setObsConnected(connected);
      obsClientRef.current = client;
    });
  }, []);
  const [hasPanelEvidence, setHasPanelEvidence] = useState(false);
  const [hasSavedPanel, setHasSavedPanel] = useState(false);
  const [panelLocked, setPanelLocked] = useState(false);
  const [activePanelRect, setActivePanelRect] = useState<PanelRect | null>(null);
  const [hasLastFullFrame, setHasLastFullFrame] = useState(false);

  const shareTimerRef = useRef<number | null>(null);
  const activeSourceRef = useRef<CixinCaptureSource | null>(null);
  const activeObsSceneRef = useRef<string | null>(null);
  const lastSourceRef = useRef<CixinCaptureSource | null>(null);
  const lastObsSceneRef = useRef<string | null>(null);
  const lastCaptureKindRef = useRef<"window" | "obs" | null>(null);
  const obsClientRef = useRef<ObsWsClient | null>(null);
  const obsReconnectAttemptsRef = useRef(0);
  const lastAiLocateAtRef = useRef(0);
  const lastFullFrameRef = useRef<string | null>(null);
  const runOcrRef = useRef<((dataUrl: string, fromLive: boolean, source?: string) => Promise<void>) | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const panelRef = useRef(new PanelSession());
  const tracker = useRef(new TaskTracker());
  const nextCaptureDelayRef = useRef<number | null>(null);
  const autoSettleTracker = useRef(new AutoSettleTracker());
  const templatesRef = useRef<MonsterTemplateStore>(EMPTY_MONSTER_TEMPLATES);
  templatesRef.current = monsterTemplates;
  const combatProfilesRef = useRef<CombatProfilesStore>(EMPTY_COMBAT_PROFILES);
  combatProfilesRef.current = combatProfiles;
  const combatSessionRef = useRef<CombatStatsSessionFile>(combatSession);
  combatSessionRef.current = combatSession;
  const roundTrackerRef = useRef<CombatRoundTracker>(new CombatRoundTracker(combatSession.sessionId));
  roundTrackerRef.current.setSessionId(combatSession.sessionId);
  const combatHitDeduplicatorRef = useRef(new CombatHitDeduplicator());
  const lastHudObserveAtRef = useRef(0);
  const lastHudInCombatRef = useRef<{ at: number; inCombat: boolean }>({ at: 0, inCombat: false });
  const acceptTimerAnchorRef = useRef<RingTimerAnchor | null>(null);
  const [ringAnchor, setRingAnchor] = useState<{ kind: GhostKind; acceptedAt: number } | null>(null);
  const lastCombatDamageAtRef = useRef(0);
  const pendingRewardAtRef = useRef<number | null>(null);
  const lastCombatSeenAtRef = useRef<number>(0);
  const lastChatSigRef = useRef("");
  const lastChatOcrAtRef = useRef(0);
  const consumedChatMessagesRef = useRef<Set<string>>(new Set());
  const settledInstanceKeysRef = useRef<Set<string>>(new Set());
  const lastDiagContextRef = useRef<Record<string, unknown> | null>(null);
  const captureDiagFnRef = useRef<(() => Promise<void>) | null>(null);
  const combatSaveTimerRef = useRef<number | null>(null);
  const hardwareRef = useRef<SystemHardwareInfo | null>(null);
  hardwareRef.current = hardwareInfo;
  const ocrLatenciesRef = useRef<number[]>([]);
  const idleUnloadTimerRef = useRef<number | null>(null);
  const lastPartyAiAtRef = useRef(0);
  const combatBusyRef = useRef(false);
  const lastCombatCheckAtRef = useRef(0);
  const lastCombatAiAtRef = useRef(0);
  const lastCombatSampleRef = useRef<{
    kind: GhostKind;
    key: string;
    acceptedAt: number;
    anchored: boolean;
    embedding: number[];
    templateId?: string;
  } | null>(null);
  const queuedImage = useRef<{ dataUrl: string; source: string } | null>(null);
  const captureSession = useRef(0);
  const ocrBusyRef = useRef(false);
  const aiBusyRef = useRef(false);
  const lastAiAtRef = useRef(0);
  const lastEmptySampleAtRef = useRef(0);
  const sampleSeqRef = useRef(0);
  const sessionIdRef = useRef(`zg-${Date.now()}`);
  const logWriteQueueRef = useRef(Promise.resolve());
  const combatWriteQueueRef = useRef(Promise.resolve());
  const journalWriteQueueRef = useRef(Promise.resolve());
  const failedJournalQueueRef = useRef<CombatRoundJournalEntry[]>([]);
  const combatSessionListRef = useRef(combatSessionList);
  combatSessionListRef.current = combatSessionList;
  const inspectedSessionRef = useRef(inspectedSession);
  inspectedSessionRef.current = inspectedSession;

  const logEntriesRef = useRef(logEntries);
  logEntriesRef.current = logEntries;
  const ocrProfileRef = useRef(ocrProfile);
  ocrProfileRef.current = ocrProfile;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const smallRef = useRef(smallGhost);
  smallRef.current = smallGhost;
  const bigRef = useRef(bigGhost);
  bigRef.current = bigGhost;
  const sharingRef = useRef(sharing);
  sharingRef.current = sharing;

  // 仅重置跟踪状态与面板缓存，不清空预览图（修复调滑块清空预览的问题）
  const resetRecognitionState = useCallback((clearPreview = false) => {
    tracker.current = new TaskTracker();
    autoSettleTracker.current.reset();
    combatHitDeduplicatorRef.current.reset();
    pendingRewardAtRef.current = null;
    lastHudObserveAtRef.current = 0;
    lastHudInCombatRef.current = { at: 0, inCombat: false };
    // 暂停/恢复共享不清空环计时锚点，超时 10 分钟后由 advanceRingTimer 自动重置
    lastCombatSeenAtRef.current = 0;
    lastChatSigRef.current = "";
    lastChatOcrAtRef.current = 0;
    consumedChatMessagesRef.current.clear();
    settledInstanceKeysRef.current.clear();
    lastDiagContextRef.current = null;
    panelRef.current = new PanelSession();
    setHasPanelEvidence(false);
    setHasSavedPanel(false);
    setPanelLocked(false);
    setActivePanelRect(null);
    setPanelStatus("等待游戏画面");
    queuedImage.current = null;
    if (clearPreview) setOcrDebug(null);
  }, []);

  const updatePrefs = useCallback((updater: (prev: ZhuaguiPrefs) => ZhuaguiPrefs) => {
    setPrefs((prev) => updater(prev));
  }, []);

  // 参数变更时只使旧确认/缓存失效，保留当前预览图供用户对照调参
  const firstParamsEffect = useRef(true);
  useEffect(() => {
    if (firstParamsEffect.current) {
      firstParamsEffect.current = false;
      return;
    }
    tracker.current = new TaskTracker();
    panelRef.current.generation++;
    panelRef.current.evidence = undefined;
    panelRef.current.misses = 0;
    setHasPanelEvidence(false);
    queuedImage.current = null;
  }, [
    prefs.cropRect,
    prefs.autoLocate,
    ocrProfile.preprocess.mode,
    ocrProfile.preprocess.scale,
    ocrProfile.preprocess.threshold,
    ocrProfile.preprocess.contrast,
  ]);

  const enqueueLogSave = useCallback((): Promise<boolean> => {
    const task = logWriteQueueRef.current
      .catch(() => undefined)
      .then(async (): Promise<boolean> => {
        try {
          const file: ZhuaguiLogFile = { version: 1, entries: logEntriesRef.current };
          await zhuagui.saveLog(JSON.stringify(file));
          setLogSaveError(null);
          return true;
        } catch (e) {
          const msg = String(e);
          setLogSaveError(msg);
          toast(`保存抓鬼日志失败：${msg}`, "err");
          return false;
        }
      });
    logWriteQueueRef.current = task.then(() => undefined);
    return task;
  }, [toast]);

  // 1. 启动时加载抓鬼日志、OCR 经验与样本统计（不再加载已下线的伤害档案）
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const rawLog = await zhuagui.loadLog();
        if (alive && rawLog) {
          const parsed = JSON.parse(rawLog) as Partial<ZhuaguiLogFile>;
          if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.entries)) {
            setLogSaveError("抓鬼日志文件结构异常（缺少 entries 数组），已保护原文件不予覆盖");
            toast("读取抓鬼日志结构异常，已停止自动写入以免覆盖原文件", "err");
          } else {
            const { entries: validEntries, droppedCount } = sanitizeZhuaguiLogEntries(parsed.entries);
            const pendingInMemory = logEntriesRef.current;
            let merged = validEntries;
            if (pendingInMemory.length > 0) {
              const seen = new Set(pendingInMemory.map((e) => e.id));
              merged = [...pendingInMemory, ...validEntries.filter((e) => !seen.has(e.id))].slice(0, 2000);
            }
            logEntriesRef.current = merged;
            setLogEntries(merged);
            setLogReady(true);
            if (droppedCount > 0) {
              setLogSaveError(`抓鬼日志含 ${droppedCount} 条损坏记录，已跳过展示并保护原文件不予覆盖`);
              toast(`读取抓鬼日志时发现 ${droppedCount} 条异常记录，已跳过并保护原文件`, "err");
            } else if (pendingInMemory.length > 0) {
              void enqueueLogSave();
            }
          }
        } else if (alive) {
          setLogReady(true);
          if (logEntriesRef.current.length > 0) {
            void enqueueLogSave();
          }
        }
      } catch (e) {
        if (alive) {
          setLogSaveError(`读取抓鬼日志失败（未覆盖原文件）：${String(e)}`);
          toast(`读取抓鬼日志失败（未覆盖原文件）：${String(e)}`, "err");
        }
      }

      try {
        const rawProf = await zhuagui.loadOcrProfile();
        let loaded = rawProf ? normalizeOcrProfile(JSON.parse(rawProf)) : normalizeOcrProfile(null);
        // 兼容迁移：将旧版 localStorage 位置缓存并入 zhuagui_ocr_profile.json
        let migrated = false;
        for (const entry of readPanelEntries()) {
          if (!loaded.panels[entry.key]) {
            loaded = upsertPanelMemory(loaded, entry.key, entry.rect, "ai_verified");
            migrated = true;
          }
        }
        if (alive) {
          setOcrProfile(loaded);
          ocrProfileRef.current = loaded;
        }
        if (migrated) {
          void zhuagui.saveOcrProfile(JSON.stringify(loaded, null, 2)).catch(() => {});
        }
      } catch (e) {
        if (alive) toast(`读取 OCR 经验文件失败：${String(e)}`, "err");
      }

      try {
        const ss = await zhuagui.samplesStats();
        if (alive) setSamplesStats(ss);
      } catch {
        // 忽略样本统计失败
      }

      try {
        const rawTpl = await zhuagui.loadTemplates();
        if (alive && rawTpl) {
          const loaded = normalizeTemplateStore(JSON.parse(rawTpl));
          setMonsterTemplates(loaded);
          templatesRef.current = loaded;
        }
      } catch (e) {
        if (alive) toast(`读取主怪视觉模板库失败：${String(e)}`, "err");
      }

      try {
        const rawCp = await zhuagui.loadCombatProfiles();
        if (alive && rawCp) {
          const loaded = normalizeCombatProfilesStore(JSON.parse(rawCp));
          setCombatProfiles(loaded);
          combatProfilesRef.current = loaded;
        }
      } catch (e) {
        if (alive) toast(`读取战斗阵容先验档案失败：${String(e)}`, "err");
      }

      try {
        const sessions = await zhuagui.listCombatSessions();
        if (alive) setCombatSessionList(sessions);
        // 异常中断恢复：若存在上次未归档的 active 阶段且含战果或伤害，自动载入并收口残留进行中场次
        const latestActive = sessions.find((s) => s.status === "active");
        if (alive && latestActive && (latestActive.battleCount > 0 || latestActive.eventCount > 0)) {
          try {
            const rawSession = await zhuagui.loadCombatSession(latestActive.sessionId);
            const normalized = normalizeCombatSessionFile(JSON.parse(rawSession));
            const recovered = recoverInterruptedCombatSession(normalized);
            const aligned = reconcileSessionWithLogs(recovered, logEntriesRef.current);
            if (alive) {
              const live = combatSessionRef.current;
              const liveHasData = live.events.length > 0 || live.battles.length > 0 || live.rejectedCount > 0;
              if (!liveHasData) {
                roundTrackerRef.current.setSessionId(aligned.sessionId);
                combatSessionRef.current = aligned;
                setCombatSession(aligned);
              }
              if (aligned !== normalized) {
                const snapJson = JSON.stringify(aligned, null, 2);
                const snapId = aligned.sessionId;
                const task = combatWriteQueueRef.current
                  .catch(() => undefined)
                  .then(async () => {
                    try {
                      await zhuagui.saveCombatSession(snapId, snapJson);
                    } catch (saveErr) {
                      if (alive) setCombatSaveError(String(saveErr));
                    }
                  });
                combatWriteQueueRef.current = task;
              }
            }
          } catch (recoverErr) {
            if (alive) {
              setCombatSaveError(`恢复未归档战斗阶段失败：${String(recoverErr)}`);
              toast(`恢复上次战斗阶段失败（当前使用空白阶段，原文件未删除）：${String(recoverErr)}`, "err");
            }
          }
        }
      } catch (listErr) {
        if (alive) {
          toast(`读取历史统计阶段列表失败：${String(listErr)}`, "err");
        }
      }

      try {
        const rounds = await zhuagui.loadCombatRounds(120);
        if (alive) setCombatRoundJournal(rounds);
      } catch {
        // 忽略每回合流水日志读取异常
      }

      if (zhuagui.available) {
        try {
          const [hw, inst, rt] = await Promise.all([
            zhuagui.detectHardware(),
            zhuagui.listInstalledModels(),
            zhuagui.runtimeStatus(),
          ]);
          if (alive) {
            if (hw) setHardwareInfo(hw);
            setInstalledModels(inst);
            if (rt) setRuntimeStatus(rt);
          }
        } catch {
          // 忽略启动阶段硬件探测异常
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [enqueueLogSave, toast]);

  useEffect(() => {
    if (!lastAutoSettled) return;
    const ms = Math.max(0, lastAutoSettled.expiresAt - Date.now());
    const timer = window.setTimeout(() => setLastAutoSettled(null), ms);
    return () => window.clearTimeout(timer);
  }, [lastAutoSettled]);

  // 2. 保存偏好设置
  useEffect(() => {
    saveZhuaguiPrefs(prefs);
  }, [prefs]);

  const persistLog = useCallback(
    (entries: ZhuaguiLogEntry[]): Promise<boolean> => {
      logEntriesRef.current = entries;
      setLogEntries(entries);
      if (!logReady) {
        setLogSaveError("抓鬼日志尚未完成加载，当前变更暂未写入磁盘。");
        return Promise.resolve(false);
      }
      return enqueueLogSave();
    },
    [enqueueLogSave, logReady],
  );

  const retrySaveLog = useCallback(async () => {
    const ok = await persistLog(logEntriesRef.current);
    if (ok) toast("抓鬼日志已重新保存");
    return ok;
  }, [persistLog, toast]);

  const persistProfile = useCallback(
    async (next: ZhuaguiOcrProfile) => {
      ocrProfileRef.current = next;
      setOcrProfile(next);
      try {
        await zhuagui.saveOcrProfile(JSON.stringify(next, null, 2));
      } catch (e) {
        toast(`保存 OCR 经验失败：${String(e)}`, "err");
      }
    },
    [toast],
  );

  const persistTemplates = useCallback(
    async (next: MonsterTemplateStore) => {
      templatesRef.current = next;
      setMonsterTemplates(next);
      try {
        await zhuagui.saveTemplates(JSON.stringify(next));
      } catch (e) {
        toast(`保存主怪视觉模板库失败：${String(e)}`, "err");
      }
    },
    [toast],
  );

  const persistCombatProfiles = useCallback(
    async (next: CombatProfilesStore) => {
      combatProfilesRef.current = next;
      setCombatProfiles(next);
      try {
        await zhuagui.saveCombatProfiles(JSON.stringify(next, null, 2));
      } catch (e) {
        toast(`保存战斗阵容先验档案失败：${String(e)}`, "err");
      }
    },
    [toast],
  );

  const refreshRuntimeStatus = useCallback(async () => {
    if (!zhuagui.available) return;
    try {
      const rt = await zhuagui.runtimeStatus();
      if (rt) setRuntimeStatus(rt);
    } catch {
      // 忽略运行状态查询失败
    }
  }, []);

  const refreshHardwareAndModels = useCallback(async () => {
    if (!zhuagui.available) return;
    try {
      const [hw, inst, rt] = await Promise.all([
        zhuagui.detectHardware(),
        zhuagui.listInstalledModels(),
        zhuagui.runtimeStatus(),
      ]);
      if (hw) setHardwareInfo(hw);
      setInstalledModels(inst);
      if (rt) setRuntimeStatus(rt);
    } catch (e) {
      toast(`刷新硬件与模型状态失败：${String(e)}`, "err");
    }
  }, [toast]);

  const getOcrOpts = useCallback((): ModelInferenceOpts => {
    const p = prefsRef.current;
    return {
      modelId: p.ocrModelId === "ocr-medium" ? "ocr-medium" : "ocr-small",
      useGpu: p.gpuEnabled,
      gpuAdapterIndex: p.gpuAdapterIndex ?? hardwareRef.current?.preferredGpuIndex ?? null,
    };
  }, []);

  const getVisionOpts = useCallback((): ModelInferenceOpts => {
    const p = prefsRef.current;
    return {
      modelId: "embed-mnv3s",
      useGpu: p.gpuEnabled,
      gpuAdapterIndex: p.gpuAdapterIndex ?? hardwareRef.current?.preferredGpuIndex ?? null,
    };
  }, []);

  const cancelIdleUnload = useCallback(() => {
    if (idleUnloadTimerRef.current !== null) {
      window.clearTimeout(idleUnloadTimerRef.current);
      idleUnloadTimerRef.current = null;
    }
  }, []);

  const unloadModelsNow = useCallback(async () => {
    cancelIdleUnload();
    if (!zhuagui.available) return;
    try {
      await zhuagui.unloadModels();
      await refreshRuntimeStatus();
    } catch {
      // 忽略卸载异常
    }
  }, [cancelIdleUnload, refreshRuntimeStatus]);

  const scheduleIdleUnload = useCallback(() => {
    cancelIdleUnload();
    if (!zhuagui.available || sharingRef.current) return;
    idleUnloadTimerRef.current = window.setTimeout(() => {
      idleUnloadTimerRef.current = null;
      if (!sharingRef.current) {
        void zhuagui.unloadModels().then(() => refreshRuntimeStatus());
      }
    }, 45_000);
  }, [cancelIdleUnload, refreshRuntimeStatus]);

  const recordOcrLatency = useCallback((ms: number) => {
    const buf = ocrLatenciesRef.current;
    buf.push(ms);
    if (buf.length > 20) buf.shift();
    const sorted = [...buf].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? ms;
    setOcrP95Ms(Math.round(p95));
    setPerfWarning(null);
  }, []);

  useEffect(() => {
    ocrLatenciesRef.current = [];
    setOcrP95Ms(0);
    setPerfWarning(null);
  }, [prefs.ocrModelId, prefs.gpuEnabled, prefs.gpuAdapterIndex]);

  useEffect(() => {
    if (!zhuagui.available) return;
    const un = listen<ModelDownloadProgress>("model-download-progress", (ev) => {
      setDownloadProgress(ev.payload);
    });
    return () => {
      void un.then((fn) => fn());
    };
  }, []);

  const downloadVisionModel = useCallback(
    async (modelId: string) => {
      if (!zhuagui.available) {
        toast("模型下载仅桌面端可用", "err");
        return;
      }
      setDownloadingModelId(modelId);
      setDownloadProgress(null);
      try {
        await zhuagui.downloadModel(modelId);
        await refreshHardwareAndModels();
        toast(`模型 ${modelId} 下载并校验完成`);
      } catch (e) {
        toast(`下载模型失败：${String(e)}`, "err");
      } finally {
        setDownloadingModelId(null);
        setDownloadProgress(null);
      }
    },
    [refreshHardwareAndModels, toast],
  );

  const cancelDownloadModel = useCallback(async (modelId: string) => {
    if (!zhuagui.available) return;
    await zhuagui.cancelModelDownload(modelId).catch(() => {});
  }, []);

  const removeVisionModel = useCallback(
    async (modelId: string) => {
      if (!zhuagui.available) return;
      const ok = await confirm({
        title: "卸载已下载模型",
        okText: "确认卸载",
        message: `确认删除本地模型 ${modelId} 以释放磁盘空间吗？`,
      });
      if (!ok) return;
      if (prefsRef.current.ocrModelId === modelId) {
        setPrefs((p) => ({ ...p, ocrModelId: "ocr-small" }));
      }
      if (prefsRef.current.visionModelId === modelId) {
        setPrefs((p) => ({ ...p, visionModelId: "embed-mnv3s" }));
      }
      await unloadModelsNow();
      await zhuagui.removeModel(modelId);
      await refreshHardwareAndModels();
      toast(`已移除模型 ${modelId}`);
    },
    [confirm, refreshHardwareAndModels, toast, unloadModelsNow],
  );

  const runVisionBenchmark = useCallback(async () => {
    if (!zhuagui.available) {
      toast("模型测速仅桌面端可用", "err");
      return;
    }
    setBenchmarkBusy(true);
    try {
      const p = prefsRef.current;
      const res = await zhuagui.benchmarkVision({
        ocrModelId: p.ocrModelId === "ocr-medium" ? "ocr-medium" : "ocr-small",
        visionModelId: "embed-mnv3s",
        useGpu: p.gpuEnabled,
        gpuAdapterIndex: p.gpuAdapterIndex ?? hardwareRef.current?.preferredGpuIndex ?? null,
      });
      setBenchmarkResult(res);
      await refreshRuntimeStatus();
      if (!sharingRef.current) {
        scheduleIdleUnload();
      }
      toast(`测速完成：OCR ${res.ocrAvgMs} ms（${res.ocrBackend}）`);
    } catch (e) {
      toast(`模型测速失败：${String(e)}`, "err");
    } finally {
      setBenchmarkBusy(false);
    }
  }, [refreshRuntimeStatus, scheduleIdleUnload, toast]);

  const emitEvent = useCallback((event: string, payload: Record<string, unknown>) => {
    void zhuagui
      .appendEvent({
        ts: Date.now(),
        sessionId: sessionIdRef.current,
        event,
        scene: "map",
        profileSnap: ocrProfileRef.current.preprocess,
        payload,
      })
      .catch(() => {});
  }, []);

  const saveCropSample = useCallback(async (tag: string, dataUrl: string, meta: Record<string, unknown>) => {
    try {
      sampleSeqRef.current += 1;
      const id = `${Date.now()}_${sampleSeqRef.current}_${tag}`;
      const saved = await zhuagui.saveSample(id, dataUrl, meta);
      if (saved) {
        const ss = await zhuagui.samplesStats();
        setSamplesStats(ss);
      }
      return saved;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setStatsNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const stats = useMemo(() => computeZhuaguiStats(logEntries, statsNowMs), [logEntries, statsNowMs]);
  const tasks = useMemo(() => orderGhostTasks(smallGhost, bigGhost), [smallGhost, bigGhost]);
  const pendingAliases = useMemo(() => getPendingAliasCandidates(ocrProfile), [ocrProfile]);
  const combatStatsSummary = useMemo(
    () => buildOverlayCombatStatsSummary(combatSession, prefs.combatStatsEnabled),
    [combatSession, prefs.combatStatsEnabled],
  );
  const roundStats = useMemo(() => summarizeBattleRounds(combatSession), [combatSession]);

  const refreshCombatSessionList = useCallback(async () => {
    try {
      const list = await zhuagui.listCombatSessions();
      setCombatSessionList(list);
    } catch {
      // 忽略阶段列表刷新异常
    }
  }, []);

  const refreshCombatRoundJournal = useCallback(async () => {
    try {
      const lines = await zhuagui.loadCombatRounds(120);
      setCombatRoundJournal(lines);
    } catch {
      // 忽略每回合流水刷新异常
    }
  }, []);

  const persistCombatSessionNow = useCallback(
    (session: CombatStatsSessionFile): Promise<boolean> => {
      if (session.events.length === 0 && session.battles.length === 0 && session.rejectedCount === 0) {
        return Promise.resolve(true);
      }
      const snapshotJson = JSON.stringify(session, null, 2);
      const snapshotId = session.sessionId;
      const task = combatWriteQueueRef.current
        .catch(() => undefined)
        .then(async (): Promise<boolean> => {
          try {
            await zhuagui.saveCombatSession(snapshotId, snapshotJson);
            setCombatSaveError(null);
            await refreshCombatSessionList();
            return true;
          } catch (e) {
            const msg = String(e);
            setCombatSaveError(msg);
            toast(`保存战斗伤害阶段档案失败：${msg}`, "err");
            return false;
          }
        });
      combatWriteQueueRef.current = task.then(() => undefined);
      return task;
    },
    [refreshCombatSessionList, toast],
  );

  const retrySaveCombatSession = useCallback(async () => {
    const ok = await persistCombatSessionNow(combatSessionRef.current);
    if (ok) toast("战斗统计阶段档案已重新保存");
    return ok;
  }, [persistCombatSessionNow, toast]);

  const scheduleCombatSessionSave = useCallback(
    (session: CombatStatsSessionFile) => {
      if (combatSaveTimerRef.current !== null) {
        window.clearTimeout(combatSaveTimerRef.current);
      }
      combatSaveTimerRef.current = window.setTimeout(() => {
        combatSaveTimerRef.current = null;
        void persistCombatSessionNow(combatSessionRef.current);
      }, 2500);
      if (session.events.length > 0 && session.events.length % 20 === 0) {
        window.clearTimeout(combatSaveTimerRef.current);
        combatSaveTimerRef.current = null;
        void persistCombatSessionNow(session);
      }
    },
    [persistCombatSessionNow],
  );

  const flushRoundJournalEntries = useCallback((newEntries: CombatRoundJournalEntry[] = []): Promise<boolean> => {
    const task = journalWriteQueueRef.current
      .catch(() => undefined)
      .then(async (): Promise<boolean> => {
        const pending = [...failedJournalQueueRef.current, ...newEntries];
        if (pending.length === 0) {
          setRoundJournalError(null);
          return true;
        }
        const nextFailed: CombatRoundJournalEntry[] = [];
        let lastErr: unknown = null;
        for (let i = 0; i < pending.length; i++) {
          const entry = pending[i];
          try {
            await zhuagui.appendCombatRound(entry as unknown as Record<string, unknown>);
          } catch (err) {
            lastErr = err;
            nextFailed.push(...pending.slice(i));
            break;
          }
        }
        failedJournalQueueRef.current = nextFailed;
        if (nextFailed.length > 0) {
          setRoundJournalError(`写入回合流水失败（${nextFailed.length} 条待补写）：${String(lastErr)}`);
          return false;
        }
        setRoundJournalError(null);
        return true;
      });
    journalWriteQueueRef.current = task.then(() => undefined);
    return task;
  }, []);

  const retrySaveRoundJournal = useCallback(async () => {
    const ok = await flushRoundJournalEntries([]);
    if (ok) toast("回合流水待补写记录已全部落盘");
    return ok;
  }, [flushRoundJournalEntries, toast]);

  const applyRoundOutcome = useCallback(
    (outcome: RoundObserveOutcome) => {
      if (outcome.journalEntries.length > 0) {
        const serialized = outcome.journalEntries.map((entry) => JSON.stringify(entry));
        setCombatRoundJournal((prev) => [...serialized.reverse(), ...prev].slice(0, 120));
        void flushRoundJournalEntries(outcome.journalEntries);
      }
      const latestBattle = outcome.settledBattle ?? outcome.activeBattle;
      if (!latestBattle) return;
      const nextSession = upsertBattleInSession(combatSessionRef.current, latestBattle);
      combatSessionRef.current = nextSession;
      setCombatSession(nextSession);
      if (outcome.journalEntries.length > 0 || outcome.settledBattle) {
        if (combatSaveTimerRef.current !== null) {
          window.clearTimeout(combatSaveTimerRef.current);
          combatSaveTimerRef.current = null;
        }
        void persistCombatSessionNow(nextSession);
      } else {
        scheduleCombatSessionSave(nextSession);
      }
    },
    [flushRoundJournalEntries, persistCombatSessionNow, scheduleCombatSessionSave],
  );

  const recordObservedCombatEvent = useCallback(
    (input: Omit<CombatDamageEvent, "id" | "ts">) => {
      const now = Date.now();
      const activeBattle = roundTrackerRef.current.getActiveBattle();
      const ev: CombatDamageEvent = {
        ...input,
        battleId: input.battleId ?? activeBattle?.battleId,
        round: input.round || activeBattle?.totalRounds || 1,
        id: `cd-${now}-${Math.random().toString(36).slice(2, 6)}`,
        ts: now,
      };
      const updatedBattle = roundTrackerRef.current.attachDamageEvent(ev);
      setCombatSession((prev) => {
        let next: CombatStatsSessionFile = {
          ...prev,
          events: [...prev.events, ev],
        };
        if (updatedBattle) {
          next = upsertBattleInSession(next, updatedBattle);
        }
        combatSessionRef.current = next;
        scheduleCombatSessionSave(next);
        return next;
      });
    },
    [scheduleCombatSessionSave],
  );

  const previewDemoCombatSession = useCallback(() => {
    const accounts = dbRef.current.accounts.map((a) => ({
      id: a.id,
      name: a.profile?.basic.nickname?.trim() || a.name,
      sect: a.profile?.basic.sect,
    }));
    const pets = dbRef.current.pets.map((p) => ({
      id: p.id,
      name: p.name,
      species: p.profile.basic.species,
    }));
    const now = Date.now();
    const demoSession = createEmptyCombatSession(now);
    demoSession.sessionId = `cs_demo_${now}`;
    demoSession.endedAt = now;
    demoSession.status = "archived";
    demoSession.events = generateDemoCombatEvents(accounts, pets);
    demoSession.battles = generateDemoCombatBattles(demoSession.sessionId);
    demoSession.ghostCount = demoSession.battles.length;
    setInspectedSession(demoSession);
    toast(`已加载独立演示沙盒（${demoSession.battles.length} 场 · ${demoSession.events.length} 条），不影响真实记录`);
  }, [toast]);

  const startNewCombatSession = useCallback(
    async (archiveCurrent = true) => {
      if (combatSaveTimerRef.current !== null) {
        window.clearTimeout(combatSaveTimerRef.current);
        combatSaveTimerRef.current = null;
      }
      const finalized = roundTrackerRef.current.finalizeNow("new_session");
      if (finalized.journalEntries.length > 0 || finalized.settledBattle) {
        applyRoundOutcome(finalized);
      }
      const cur = combatSessionRef.current;
      if (archiveCurrent && (cur.events.length > 0 || cur.battles.length > 0 || cur.rejectedCount > 0)) {
        const archived: CombatStatsSessionFile = {
          ...cur,
          endedAt: Date.now(),
          status: "archived",
        };
        const archivedOk = await persistCombatSessionNow(archived);
        if (!archivedOk) {
          toast("旧阶段归档失败，已保留当前阶段以便重试", "err");
          return;
        }
      }
      const fresh = createEmptyCombatSession();
      roundTrackerRef.current.setSessionId(fresh.sessionId);
      combatSessionRef.current = fresh;
      setCombatSession(fresh);
      setCombatSaveError(null);
      if (failedJournalQueueRef.current.length === 0) setRoundJournalError(null);
      toast("已开启新的战斗伤害统计阶段");
    },
    [applyRoundOutcome, persistCombatSessionNow, toast],
  );

  const loadHistoricalCombatSession = useCallback(
    async (sessionId: string) => {
      try {
        const raw = await zhuagui.loadCombatSession(sessionId);
        const parsed = normalizeCombatSessionFile(JSON.parse(raw));
        setInspectedSession(parsed);
      } catch (e) {
        toast(`加载历史统计阶段失败：${String(e)}`, "err");
      }
    },
    [toast],
  );

  const deleteHistoricalCombatSession = useCallback(
    async (sessionId: string) => {
      try {
        await zhuagui.deleteCombatSession(sessionId);
        if (inspectedSession?.sessionId === sessionId) {
          setInspectedSession(null);
        }
        await refreshCombatSessionList();
        toast("已删除历史统计阶段文件");
      } catch (e) {
        toast(`删除历史统计阶段失败：${String(e)}`, "err");
      }
    },
    [inspectedSession?.sessionId, refreshCombatSessionList, toast],
  );

  const clearInspectedSession = useCallback(() => setInspectedSession(null), []);

  const pushOverlay = useCallback(
    (override?: Partial<ZhuaguiOverlayPayload>) => {
      if (!zhuagui.available) return;
      const payload: ZhuaguiOverlayPayload = {
        smallGhost,
        bigGhost,
        flagMaps: prefs.flagMaps,
        moonMaps: prefs.moonMaps,
        sharing,
        canToggleCapture: Boolean(
          activeSourceRef.current ||
            activeObsSceneRef.current ||
            lastSourceRef.current ||
            lastObsSceneRef.current ||
            mediaStreamRef.current,
        ),
        hourCount: stats.hourCount,
        hourRoundCount: stats.hourRoundCount,
        hourRingCount: stats.hourRingCount,
        avgDurationSec: stats.avgDurationSec,
        timerAnchor: ringAnchor,
        lastRingSec: stats.lastRingSec,
        avgRingSec: stats.avgRingSec,
        lastEntry: logEntries[0] ?? null,
        statusText,
        combatStats: combatStatsSummary,
        ...override,
      };
      void emitTo("zhuagui-pad", ZHUAGUI_EV.stateUpdated, payload).catch(() => {});
    },
    [
      smallGhost,
      bigGhost,
      prefs.flagMaps,
      prefs.moonMaps,
      sharing,
      stats.hourCount,
      stats.hourRoundCount,
      stats.hourRingCount,
      stats.avgDurationSec,
      stats.lastRingSec,
      stats.avgRingSec,
      ringAnchor,
      logEntries,
      statusText,
      combatStatsSummary,
    ],
  );

  useEffect(() => {
    pushOverlay();
  }, [pushOverlay]);

  const setGhostArchetype = useCallback(
    (kind: GhostKind, archetype: GhostArchetypeId, silent = false) => {
      const ref = kind === "small" ? smallRef : bigRef;
      const prev = ref.current;
      if (!prev || prev.archetype === archetype) return;
      const next: ActiveGhostTask = { ...prev, archetype };
      ref.current = next;
      if (kind === "small") setSmallGhost(next);
      else setBigGhost(next);
      const syncedBattle = roundTrackerRef.current.syncTask(next);
      if (syncedBattle) {
        const nextSession = upsertBattleInSession(combatSessionRef.current, syncedBattle);
        combatSessionRef.current = nextSession;
        setCombatSession(nextSession);
        scheduleCombatSessionSave(nextSession);
      }
      tracker.current.revision++;
      if (!silent) {
        // 仅使用已通过名号锚定且归属同一任务实例的战斗特征教导本地模板库
        const sample = lastCombatSampleRef.current;
        if (
          sample &&
          sample.anchored &&
          sample.kind === kind &&
          sample.key === taskKey(prev) &&
          sample.acceptedAt === prev.acceptedAt &&
          archetype !== "unknown"
        ) {
          let nextTpl = templatesRef.current;
          if (sample.templateId && prev.archetype !== "unknown" && prev.archetype !== archetype) {
            nextTpl = recordTemplateFeedback(nextTpl, sample.templateId, false);
          }
          nextTpl = upsertMonsterTemplate(nextTpl, {
            embedding: sample.embedding,
            archetype,
            kind,
            source: "manual",
          });
          if (nextTpl !== templatesRef.current) {
            void persistTemplates(nextTpl);
          }
        }
        toast(`已切换主怪：${GHOST_ARCHETYPES[archetype].name}`);
      }
    },
    [persistTemplates, scheduleCombatSessionSave, toast],
  );

  const settleTask = useCallback(
    (
      kind: GhostKind,
      mode: "manual" | "auto_vanished" | "auto_replaced" | "auto_message",
      overrideTask?: ActiveGhostTask,
      confirmedReplace = false,
      closedRingSec?: number,
    ) => {
      const ref = kind === "small" ? smallRef : bigRef;
      const current = overrideTask ?? ref.current;
      if (!current) return;
      const instanceKey = `${current.kind}|${current.mapId}|${current.x}|${current.y}|${current.acceptedAt}`;
      if (mode !== "manual" && settledInstanceKeysRef.current.has(instanceKey)) {
        return;
      }
      if (settledInstanceKeysRef.current.size >= 200) {
        const oldest = settledInstanceKeysRef.current.values().next().value;
        if (oldest !== undefined) settledInstanceKeysRef.current.delete(oldest);
      }
      settledInstanceKeysRef.current.add(instanceKey);
      const now = Date.now();
      const outcome: "confirmed" | "unverified" =
        mode === "manual" || mode === "auto_message"
          ? "confirmed"
          : (mode === "auto_replaced" || mode === "auto_vanished") && confirmedReplace
            ? "confirmed"
            : "unverified";
      const activeBattle = roundTrackerRef.current.getActiveBattle();
      const singleRemainingUnbound =
        activeBattle &&
        !activeBattle.taskKey &&
        activeBattle.bindingConfidence === "ambiguous" &&
        !(current.kind === "small" ? bigRef.current : smallRef.current);
      if (singleRemainingUnbound) {
        roundTrackerRef.current.syncTask(current);
      }
      const refreshedActive = roundTrackerRef.current.getActiveBattle();
      const matchesActiveBattle = Boolean(
        refreshedActive &&
          (refreshedActive.taskKey === taskKey(current) ||
            (!refreshedActive.taskKey &&
              refreshedActive.bindingConfidence !== "ambiguous" &&
              refreshedActive.kind === current.kind)),
      );
      if (matchesActiveBattle) {
        const finalized = roundTrackerRef.current.finalizeNow(
          outcome === "confirmed" ? "task_settled" : "task_unverified",
          now,
        );
        applyRoundOutcome(finalized);
      }
      const matchedBattle = roundTrackerRef.current.consumeCompletedBattleForTask(current, now);
      if (
        matchedBattle &&
        ((outcome === "confirmed" && (matchedBattle.status !== "completed" || matchedBattle.completionSource !== "settled")) ||
          (outcome === "unverified" && matchedBattle.status === "completed"))
      ) {
        const syncedSession = reconcileBattleInSession(
          combatSessionRef.current,
          matchedBattle.battleId,
          outcome === "confirmed" ? "confirm" : "unverified",
        );
        combatSessionRef.current = syncedSession;
        setCombatSession(syncedSession);
        if (combatSaveTimerRef.current !== null) {
          window.clearTimeout(combatSaveTimerRef.current);
          combatSaveTimerRef.current = null;
        }
        void persistCombatSessionNow(syncedSession);
      }
      const resolvedArchetype =
        current.archetype !== "unknown"
          ? current.archetype
          : matchedBattle && matchedBattle.archetype !== "unknown"
            ? matchedBattle.archetype
            : current.archetype;
      const durationSec = Math.max(1, Math.round((now - current.acceptedAt) / 1000));
      const prevSameKind = logEntriesRef.current.find((e) => e.kind === current.kind && e.outcome !== "unverified");
      const rawGapSec = prevSameKind ? Math.round((current.acceptedAt - prevSameKind.ts) / 1000) : undefined;
      const gapSec = rawGapSec !== undefined && rawGapSec >= 0 && rawGapSec < 600 ? rawGapSec : undefined;
      const cycleSec = mode === "auto_replaced" ? durationSec : undefined;
      const entry: ZhuaguiLogEntry = {
        id: makeEntryId(),
        ts: now,
        kind: current.kind,
        round: current.round ?? 1,
        mapId: current.mapId,
        x: current.x,
        y: current.y,
        archetype: resolvedArchetype,
        ghostTitle: current.ghostTitle,
        ghostName: current.ghostName,
        durationSec,
        ...(cycleSec !== undefined ? { cycleSec } : {}),
        ...(closedRingSec !== undefined ? { ringSec: closedRingSec, ringClosedAt: now } : {}),
        ...(gapSec !== undefined ? { gapSec } : {}),
        ...(matchedBattle
          ? {
              battleRounds: matchedBattle.totalRounds,
              battleId: matchedBattle.battleId,
              battleSessionId: matchedBattle.sessionId || combatSessionRef.current.sessionId,
            }
          : {}),
        source: current.source,
        settleMode: mode,
        outcome,
      };
      autoSettleTracker.current.reset(kind);
      pendingRewardAtRef.current = null;
      if (lastCombatSampleRef.current?.kind === kind) {
        lastCombatSampleRef.current = null;
      }
      if (mode !== "auto_replaced") {
        tracker.current.revision++;
        // 仅手动「已抓 ✓」写入 45s 短时抑制；消息结算仅设 5s 消抖冷却；自动消失/替换绝不拉黑
        if (mode === "manual") {
          tracker.current.dismiss(taskKey(current), now, {
            round: current.round,
            ghostName: current.ghostName,
          });
        } else if (mode === "auto_message") {
          tracker.current.dismiss(taskKey(current), now, {
            round: current.round,
            ghostName: current.ghostName,
            ttlMs: 5_000,
          });
        }
        ref.current = null;
        if (kind === "small") setSmallGhost(null);
        else setBigGhost(null);
      }
      if (mode !== "manual") {
        setLastAutoSettled({
          entry,
          restorableTask: current,
          expiresAt: Date.now() + 12_000,
        });
      }
      const nextLogs = [entry, ...logEntriesRef.current].slice(0, 2000);
      void persistLog(nextLogs).then((persisted) => {
        if (!persisted) {
          if (!logReady) {
            toast(`日志尚未就绪，仅本次展示未落盘：${ZHUAGUI_MAPS[current.mapId].name}`, "err");
          }
        } else if (mode === "manual") {
          toast(`已记录：${ZHUAGUI_MAPS[current.mapId].name}（${formatDuration(durationSec)}）`);
        } else {
          emitEvent("auto_settle", { kind, mode, mapId: current.mapId, durationSec, ghostTitle: current.ghostTitle });
        }
      });
      setStatusText(
        `${mode === "manual" ? "已记录" : mode === "auto_message" ? "消息结算" : "已自动结算"} ${kind === "small" ? "小鬼" : "大鬼"} · ${ZHUAGUI_MAPS[current.mapId].name}`,
      );
    },
    [applyRoundOutcome, emitEvent, logReady, persistCombatSessionNow, persistLog, toast],
  );

  const markDone = useCallback(
    (kind: GhostKind) => {
      settleTask(kind, "manual");
    },
    [settleTask],
  );

  const decrementCount = useCallback(() => {
    const oneHourAgo = Date.now() - 3600 * 1000;
    const recentEntries = logEntriesRef.current
      .map((e, idx) => ({ e, idx }))
      .filter(({ e }) => e && e.ts >= oneHourAgo && !isLogEntryUnverified(e));
    if (recentEntries.length === 0) {
      toast("近 1 小时没有可扣除的抓鬼记录", "err");
      return;
    }
    const smallRecent = recentEntries.filter(({ e }) => e.kind === "small");
    const bigRecent = recentEntries.filter(({ e }) => e.kind === "big");
    const removeIndices = new Set<number>();
    let target = recentEntries[0].e;
    if (smallRecent.length > bigRecent.length) {
      removeIndices.add(smallRecent[0].idx);
      target = smallRecent[0].e;
    } else if (bigRecent.length > smallRecent.length) {
      removeIndices.add(bigRecent[0].idx);
      target = bigRecent[0].e;
    } else {
      removeIndices.add(smallRecent[0].idx);
      removeIndices.add(bigRecent[0].idx);
      target = recentEntries[0].e;
    }
    const next = logEntriesRef.current.filter((_, i) => !removeIndices.has(i));
    void persistLog(next).then((ok) => {
      if (ok) {
        const mapName = ZHUAGUI_MAPS[target.mapId]?.name ?? target.mapId;
        toast(`已 -1 环：撤销 ${mapName}${target.ghostTitle ? ` · ${target.ghostTitle}` : ""}`);
      }
    });
  }, [persistLog, toast]);

  const syncBattleAcrossSessions = useCallback(
    async (
      battleId: string,
      battleSessionId: string | undefined,
      action: "confirm" | "unverified" | "abort",
    ): Promise<{ ok: boolean; error?: string }> => {
      const curSession = combatSessionRef.current;
      if (curSession.battles.some((b) => b.battleId === battleId)) {
        const synced = reconcileBattleInSession(curSession, battleId, action);
        if (synced === curSession) return { ok: true };
        combatSessionRef.current = synced;
        setCombatSession(synced);
        if (combatSaveTimerRef.current !== null) {
          window.clearTimeout(combatSaveTimerRef.current);
          combatSaveTimerRef.current = null;
        }
        const ok = await persistCombatSessionNow(synced);
        return ok ? { ok: true } : { ok: false, error: "当前阶段战斗档案保存失败" };
      }

      const candidateIds: string[] = [];
      if (battleSessionId && battleSessionId !== curSession.sessionId) candidateIds.push(battleSessionId);
      for (const item of combatSessionListRef.current) {
        if (item.sessionId !== curSession.sessionId && !candidateIds.includes(item.sessionId)) {
          candidateIds.push(item.sessionId);
        }
      }

      for (const sid of candidateIds) {
        try {
          const raw = await zhuagui.loadCombatSession(sid);
          const parsed = normalizeCombatSessionFile(JSON.parse(raw));
          if (!parsed.battles.some((b) => b.battleId === battleId)) continue;
          const reconciled = reconcileBattleInSession(parsed, battleId, action);
          if (reconciled === parsed) return { ok: true };
          const snapshotJson = JSON.stringify(reconciled, null, 2);
          let saveErr: string | null = null;
          const task = combatWriteQueueRef.current
            .catch(() => undefined)
            .then(async (): Promise<boolean> => {
              try {
                await zhuagui.saveCombatSession(sid, snapshotJson);
                if (inspectedSessionRef.current?.sessionId === sid) {
                  setInspectedSession(reconciled);
                }
                await refreshCombatSessionList();
                return true;
              } catch (e) {
                saveErr = String(e);
                setCombatSaveError(`更新历史战斗阶段 ${sid} 失败：${saveErr}`);
                return false;
              }
            });
          combatWriteQueueRef.current = task.then(() => undefined);
          const saved = await task;
          return saved ? { ok: true } : { ok: false, error: saveErr ?? "历史战斗阶段保存失败" };
        } catch {
          // 跳过已删除或损坏的历史档案并继续扫描其余候选阶段
        }
      }
      return { ok: false, error: "未在当前或历史战斗档案中找到关联战斗记录" };
    },
    [persistCombatSessionNow, refreshCombatSessionList],
  );

  const undoAutoSettle = useCallback(async () => {
    const notice = lastAutoSettled;
    if (!notice) return;
    setLastAutoSettled(null);
    const filtered = logEntriesRef.current.filter((e) => e.id !== notice.entry.id);
    let restoredTaskApplied = false;
    if (notice.restorableTask) {
      const t = notice.restorableTask;
      const ref = t.kind === "small" ? smallRef : bigRef;
      if (!ref.current || notice.entry.settleMode === "auto_replaced") {
        tracker.current.undismiss(taskKey(t));
        ref.current = t;
        if (t.kind === "small") setSmallGhost(t);
        else setBigGhost(t);
        autoSettleTracker.current.reset(t.kind);
        restoredTaskApplied = true;
      }
    }
    const [persisted, battleSync] = await Promise.all([
      persistLog(filtered),
      notice.entry.battleId
        ? syncBattleAcrossSessions(
            notice.entry.battleId,
            notice.entry.battleSessionId,
            restoredTaskApplied ? "unverified" : "abort",
          )
        : Promise.resolve({ ok: true as const }),
    ]);
    if (restoredTaskApplied && notice.entry.battleId && battleSync.ok) {
      const restoredBattle = combatSessionRef.current.battles.find((b) => b.battleId === notice.entry.battleId);
      if (restoredBattle) roundTrackerRef.current.restoreCompletedBattle(restoredBattle);
    }
    if (persisted && battleSync.ok) {
      toast("已撤销本次自动结算");
    } else if (persisted && !battleSync.ok) {
      toast(`已撤销日志，但关联战斗未完全同步：${battleSync.error ?? "未知原因"}`, "err");
    }
  }, [lastAutoSettled, persistLog, syncBattleAcrossSessions, toast]);

  /**
   * 推进「环」锚点计时器；返回本次是否闭环及环耗时（秒）。
   * 若 writeBackToLog 为 true（非 auto_replaced 场景），自动把 ringSec 写回最近一条同类型已确认日志。
   */
  const recordRingAccept = useCallback(
    (kind: GhostKind, key: string, now: number, writeBackToLog: boolean): number | undefined => {
      const step = advanceRingTimer(acceptTimerAnchorRef.current, { kind, taskKey: key, acceptedAt: now });
      acceptTimerAnchorRef.current = step.nextAnchor;
      setRingAnchor({ kind: step.nextAnchor.kind, acceptedAt: step.nextAnchor.acceptedAt });
      if (step.closedRingSec !== undefined && writeBackToLog && step.closedAnchorKind) {
        const targetIdx = logEntriesRef.current.findIndex(
          (e) => e.kind === step.closedAnchorKind && !isLogEntryUnverified(e) && e.ringSec === undefined,
        );
        if (targetIdx >= 0) {
          const updated = logEntriesRef.current.map((e, i) =>
            i === targetIdx ? { ...e, ringSec: step.closedRingSec, ringClosedAt: now } : e,
          );
          void persistLog(updated);
        }
      }
      return step.closedRingSec;
    },
    [persistLog],
  );

  const applyParsedTask = useCallback(
    (
      parsed: ParsedGhostResult,
      source: "ocr" | "ai",
      manual = false,
      options?: { fromLive?: boolean; sourceChanged?: boolean; captureToken?: string },
    ) => {
      const { kind, mapId, x, y } = parsed;
      if (!kind || !mapId || x === null || y === null || !complete(parsed)) return false;
      const now = Date.now();
      if (
        !manual &&
        tracker.current.isDismissed(taskKey(parsed), now, {
          round: parsed.round,
          ghostName: parsed.ghostName,
        })
      ) {
        return false;
      }
      const ref = kind === "small" ? smallRef : bigRef;
      const prev = ref.current;
      const willAutoReplace = !manual && prefsRef.current.autoSettle && shouldSettleOnReplace(prev, parsed, now);
      const next = mergeGhostTaskUpdate(
        prev,
        {
          kind,
          mapId,
          x,
          y,
          round: parsed.round,
          archetype: parsed.archetype,
          ghostTitle: parsed.ghostTitle,
          ghostName: parsed.ghostName,
          timePrefix: parsed.timePrefix,
          source,
          rawText: parsed.rawText,
          coordPrecision: parsed.coordPrecision,
          captureToken: options?.captureToken,
        },
        now,
      );
      if (!next) return false;
      const isNewAccept = !prev || next.acceptedAt !== prev.acceptedAt;
      let closedRingSec: number | undefined;
      if (isNewAccept) {
        closedRingSec = recordRingAccept(kind, taskKey(next), now, !willAutoReplace);
      }
      if (willAutoReplace) {
        const confirmedReplace = isConfirmedAutoReplace(prev, parsed, now, options);
        settleTask(kind, "auto_replaced", prev!, confirmedReplace, closedRingSec);
      }
      ref.current = next;
      if (kind === "small") setSmallGhost(next);
      else setBigGhost(next);
      setStatusText(`已更新：${ZHUAGUI_MAPS[mapId].name}（${x}, ${y}）`);
      return true;
    },
    [recordRingAccept, settleTask],
  );

  const runAiCalibration = useCallback(
    async (previewDataUrl: string, rawText: string, manual: boolean, local: ParsedGhostResult[] = []) => {
      if (!zhuagui.available) {
        if (manual) toast("AI 校准仅桌面端可用", "err");
        return;
      }
      if (aiBusyRef.current) return;
      const now = Date.now();
      const session = tracker.current;
      const revision = session.revision;
      if (!manual && (now - lastAiAtRef.current < 15000 || !session.requestAi())) return;
      aiBusyRef.current = true;
      lastAiAtRef.current = now;
      setAiBusy(true);
      try {
        const reply = await zhuagui.aiCalibrate(previewDataUrl, rawText);
        if (tracker.current !== session || session.revision !== revision || (!manual && !prefsRef.current.aiAssistEnabled)) {
          return;
        }
        const parsed = parseAiCalibrationResponse(reply);
        if (!parsed || parsed.tasks.length === 0) {
          const sampleFile =
            prefsRef.current.autoSaveSamples && zhuagui.available
              ? await saveCropSample("ai_fail", previewDataUrl, { rawText, reply, manual })
              : null;
          emitEvent("ai_calibrate", { ok: false, manual, taskCount: 0, sampleFile });
          if (manual) toast("AI 未能从当前图片解析出有效抓鬼任务", "err");
          return;
        }
        const updated = parsed.tasks.filter((t) => {
          if (
            !manual &&
            local.some(
              (item) => item.kind === t.kind && complete(item) && !shouldInvokeAiCalibration(item, ocrProfileRef.current),
            )
          ) {
            return false;
          }
          return applyParsedTask({ ...t, rawText }, "ai", manual);
        });
        session.resolveAi();
        if (!updated.length) {
          if (manual) toast("AI 结果与当前任务一致");
          return;
        }
        const candidate = updated.find((t) => t.rawMapToken)?.rawMapToken;
        setOcrDebug((prev) =>
          prev && prev.preview === previewDataUrl ? { ...prev, rawMapToken: candidate ?? prev.rawMapToken } : prev,
        );
        const nextProf = applyAiCalibrationToProfile(ocrProfileRef.current, { tasks: updated });
        if (nextProf !== ocrProfileRef.current) void persistProfile(nextProf);
        const sampleFile =
          prefsRef.current.autoSaveSamples && zhuagui.available
            ? await saveCropSample("ai_ok", previewDataUrl, { rawText, tasks: parsed.tasks, manual })
            : null;
        emitEvent("ai_calibrate", { ok: true, manual, taskCount: updated.length, sampleFile });
        if (manual && tracker.current === session) toast(`AI 已校准 ${updated.length} 条任务`);
      } catch (e) {
        const sampleFile =
          prefsRef.current.autoSaveSamples && zhuagui.available
            ? await saveCropSample("ai_fail", previewDataUrl, { rawText, error: String(e), manual })
            : null;
        emitEvent("ai_calibrate", { ok: false, manual, error: String(e), sampleFile });
        if (manual) toast(`AI 校准失败：${String(e)}`, "err");
      } finally {
        aiBusyRef.current = false;
        setAiBusy(false);
      }
    },
    [applyParsedTask, emitEvent, persistProfile, saveCropSample, toast],
  );

  const reviewPanel = useCallback(
    async (evidence: PanelEvidence, manual: boolean) => {
      const panel = panelRef.current;
      const generation = panel.generation;
      const session = tracker.current;
      const revision = session.revision;
      const current = () =>
        panel === panelRef.current &&
        panel.generation === generation &&
        session === tracker.current &&
        session.revision === revision &&
        (manual || prefsRef.current.verifyPanelWithAi);
      if (!comparable(evidence.tasks)) {
        if (manual) toast("本地尚未读全标题、地图和坐标，请先重新定位或调整手动框", "err");
        return;
      }
      if (aiBusyRef.current || !validPanel(evidence.rect)) {
        if (manual) toast("请等待 AI 空闲，或缩小任务栏范围后再校准", "err");
        return;
      }
      if (manual) {
        const ok = await confirm({
          title: "AI 校准任务栏位置",
          message:
            "将最近预览中的任务栏裁剪图发送给已配置的 AI。只有标题、地图和坐标完整且双方一致，才会保存位置。不会修改当前任务。",
          okText: "发送裁剪图",
        });
        if (!ok) return;
        if (!current() || aiBusyRef.current) {
          toast("任务画面已改变或 AI 正忙，请重新校准", "err");
          return;
        }
      }
      aiBusyRef.current = true;
      setAiBusy(true);
      panel.nextReview = Date.now() + 60000;
      setPanelStatus("AI 正在复核任务栏范围");
      try {
        const reply = await zhuagui.verifyPanel(evidence.preview);
        if (!current()) return;
        if (!agrees(reply, evidence.tasks)) {
          setPanelStatus("AI 未确认完整任务或结果不一致，保留原设置");
          if (!panel.verified) panel.rescan = true;
          return;
        }
        if (!writePanel(evidence.key, evidence.rect)) {
          setPanelStatus("位置已核对，本地保存失败");
          return;
        }
        panel.verified = true;
        panel.rect = evidence.rect;
        setHasSavedPanel(true);
        const nextProf = upsertPanelMemory(ocrProfileRef.current, evidence.key, evidence.rect, "ai_verified");
        void persistProfile(nextProf);
        setPanelStatus("AI 与本地识别一致，已记住任务栏位置");
      } catch (e) {
        if (current()) setPanelStatus(`AI 位置校准失败，继续本地识别：${String(e)}`);
      } finally {
        if (panel === panelRef.current && !current()) setPanelStatus("画面或设置已变化，已忽略旧校准");
        aiBusyRef.current = false;
        setAiBusy(false);
      }
    },
    [confirm, persistProfile, toast],
  );

  const reviewCurrentPanel = useCallback(
    async (manual: boolean) => {
      const evidence = panelRef.current.evidence;
      if (!evidence) {
        toast("请先捕获一帧游戏画面后再校准位置", "err");
        return;
      }
      await reviewPanel(evidence, manual);
    },
    [reviewPanel, toast],
  );

  const locateCurrentPanelWithAi = useCallback(
    async (manual: boolean) => {
      if (!zhuagui.available) {
        if (manual) toast("AI 全图定位仅桌面端可用", "err");
        return;
      }
      const frame = lastFullFrameRef.current;
      if (!frame) {
        if (manual) toast("请先捕获一帧游戏画面后再定位", "err");
        return;
      }
      if (aiBusyRef.current) {
        if (manual) toast("AI 正在处理中，请稍候", "err");
        return;
      }
      const panel = panelRef.current;
      const key = panel.key;
      const generation = panel.generation;
      if (manual) {
        const ok = await confirm({
          title: "AI 全图定位任务栏",
          message:
            "将当前游戏画面的低分辨率缩略图（最大宽 1280px）发送给已配置的 AI 以定位抓鬼任务栏。返回范围会先交由本地 OCR 核对，确认读出任务后才保存。",
          okText: "发送并定位",
        });
        if (
          !ok ||
          aiBusyRef.current ||
          panelRef.current !== panel ||
          panel.key !== key ||
          panel.generation !== generation ||
          lastFullFrameRef.current !== frame
        ) {
          return;
        }
      } else if (!prefsRef.current.locatePanelWithAi || Date.now() - lastAiLocateAtRef.current < 60000) {
        return;
      }
      aiBusyRef.current = true;
      lastAiLocateAtRef.current = Date.now();
      setAiBusy(true);
      setPanelStatus("AI 正在全图定位任务栏…");
      try {
        const img = await decodeFrame(frame);
        const scale = Math.min(1, 1280 / img.naturalWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("无法创建缩放画布");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const lowResJpeg = canvas.toDataURL("image/jpeg", 0.78);
        const reply = await zhuagui.locatePanel(lowResJpeg);
        if (panelRef.current !== panel || panel.key !== key || panel.generation !== generation) return;
        const rect = parseAiLocateResponse(reply);
        if (!rect) {
          setPanelStatus("AI 未能在全图中找到有效任务栏");
          emitEvent("ai_locate", { ok: false, manual });
          if (manual) toast("AI 未能定位到抓鬼任务栏，可尝试手动框选", "err");
          return;
        }
        panel.generation++;
        panel.evidence = undefined;
        panel.rect = rect;
        panel.verified = false;
        panel.misses = 0;
        panel.rescan = false;
        setHasPanelEvidence(false);
        setPanelStatus("AI 已给出候选位置，等待本地 OCR 核对");
        emitEvent("ai_locate", { ok: true, manual, rect });
        if (manual) {
          toast("AI 已给出候选任务栏框，正在用本地 OCR 复核");
          void runOcrRef.current?.(frame, false, "AI 定位复核");
        }
      } catch (e) {
        setPanelStatus(`AI 全图定位失败：${String(e)}`);
        emitEvent("ai_locate", { ok: false, manual, error: String(e) });
        if (manual) toast(`AI 定位失败：${String(e)}`, "err");
      } finally {
        aiBusyRef.current = false;
        setAiBusy(false);
      }
    },
    [confirm, emitEvent, toast],
  );

  const observeCombatHudFromFrame = useCallback(
    async (fullFrameSource: string | HTMLImageElement, fromLive: boolean): Promise<{ hudText: string; outcome: RoundObserveOutcome } | null> => {
      if (!zhuagui.available) return null;
      const now = Date.now();
      if (fromLive && now - lastHudObserveAtRef.current < 850) return null;
      lastHudObserveAtRef.current = now;
      const epoch = captureSession.current;
      const sid = combatSessionRef.current.sessionId;
      const pKey = panelRef.current.key;
      const ctxStale = () =>
        captureSession.current !== epoch ||
        combatSessionRef.current.sessionId !== sid ||
        (fromLive && (!sharingRef.current || (pKey !== "" && panelRef.current.key !== pKey)));
      try {
        const hudPng = await cropRectToPngDataUrl(fullFrameSource, COMBAT_HUD_RECT, 420);
        if (ctxStale()) return null;
        // 区分 OCR 异常与真正的空画面：调用失败时直接抛出并跳过本帧，不计入连续非战斗退战
        const hudRegions = await zhuagui.recognize(hudPng.slice(hudPng.indexOf(",") + 1), getOcrOpts());
        if (ctxStale()) return null;
        const hudText = readRows(hudRegions.filter((r) => r.confidence >= 0.4));
        const shouldTrackRounds =
          prefsRef.current.combatStatsEnabled || Boolean(roundTrackerRef.current.getActiveBattle());
        if (shouldTrackRounds) {
          const activeTasks = [smallRef.current, bigRef.current].filter((t): t is ActiveGhostTask => t !== null);
          const outcome = roundTrackerRef.current.observeHud({ hudText, activeTasks, now: Date.now() });
          if (outcome.journalEntries.length > 0 || outcome.settledBattle || outcome.activeBattle) {
            applyRoundOutcome(outcome);
          }
          lastHudInCombatRef.current = { at: Date.now(), inCombat: outcome.inCombat };
          return { hudText, outcome };
        }
        const inCombat = isCombatHudText(hudText);
        lastHudInCombatRef.current = { at: Date.now(), inCombat };
        return {
          hudText,
          outcome: {
            inCombat,
            battleChanged: false,
            activeBattle: null,
            settledBattle: null,
            journalEntries: [],
          },
        };
      } catch {
        return null;
      }
    },
    [applyRoundOutcome, getOcrOpts],
  );

  const observeCombatDamageFromFrame = useCallback(
    async (
      fullFrameSource: string | HTMLImageElement,
      fromLive: boolean,
      liveHud: { hudText: string; outcome: RoundObserveOutcome } | null,
      preCombatText?: string,
    ) => {
      if (!zhuagui.available || !fromLive || !prefsRef.current.combatStatsEnabled || !liveHud?.outcome.inCombat) {
        return;
      }
      const now = Date.now();
      if (preCombatText === undefined && now - lastCombatDamageAtRef.current < 900) return;
      const roster = buildCombatUnitRoster(
        combatProfilesRef.current,
        dbRef.current.accounts,
        dbRef.current.pets,
      );
      if (roster.length === 0) return;

      const epoch = captureSession.current;
      const sid = combatSessionRef.current.sessionId;
      const pKey = panelRef.current.key;
      const expectedBattleId = liveHud.outcome.activeBattle?.battleId;
      const ctxStale = () => {
        if (
          captureSession.current !== epoch ||
          combatSessionRef.current.sessionId !== sid ||
          !sharingRef.current ||
          (pKey !== "" && panelRef.current.key !== pKey)
        ) {
          return true;
        }
        const curBattle = roundTrackerRef.current.getActiveBattle();
        return Boolean(expectedBattleId && curBattle && curBattle.battleId !== expectedBattleId);
      };

      lastCombatDamageAtRef.current = now;
      try {
        let combatText = preCombatText;
        if (combatText === undefined) {
          const battleAreaRect = { x: 0, y: 0.08, w: 0.92, h: 0.78 };
          const areaPng = await cropRectToPngDataUrl(fullFrameSource, battleAreaRect, 960);
          if (ctxStale()) return;
          const areaRegions = await zhuagui
            .recognize(areaPng.slice(areaPng.indexOf(",") + 1), getOcrOpts())
            .catch(() => []);
          if (ctxStale()) return;
          combatText = readRows(areaRegions.filter((r) => r.confidence >= 0.4));
        }
        if (ctxStale() || !combatText.trim()) return;

        const extractRes = extractCombatHitsFromOcrText(combatText, roster);
        const activeBattle = liveHud.outcome.activeBattle ?? roundTrackerRef.current.getActiveBattle();
        const battleId = activeBattle?.battleId ?? "";
        const round = extractRes.round ?? activeBattle?.totalRounds ?? 1;
        const fallbackTask = smallRef.current ?? bigRef.current;
        const targetKind = activeBattle?.kind ?? fallbackTask?.kind ?? "small";
        const targetArchetype = activeBattle?.archetype ?? fallbackTask?.archetype ?? "unknown";
        const targetTitle = activeBattle?.ghostTitle ?? fallbackTask?.ghostTitle;

        const freshAccepted = combatHitDeduplicatorRef.current.filterAccepted(
          battleId,
          round,
          extractRes.accepted,
          now,
        );
        for (const hit of freshAccepted) {
          recordObservedCombatEvent({
            battleId: activeBattle?.battleId,
            round,
            unitId: hit.unitId,
            displayName: hit.displayName,
            role: hit.role,
            damageType: hit.damageType,
            hitKind: hit.hitKind,
            targetKind,
            targetArchetype,
            ...(targetTitle ? { targetTitle } : {}),
            damage: hit.isMiss ? 0 : (hit.damage ?? 0),
            isCrit: hit.isCrit,
            isMiss: hit.isMiss,
            simulated: false,
          });
        }

        const freshRejected = combatHitDeduplicatorRef.current.filterRejected(
          battleId,
          round,
          extractRes.rejected,
          now,
        );
        if (freshRejected.length > 0) {
          setCombatSession((prev) => {
            const next = recordRejectedCombatHits(
              prev,
              freshRejected.map((r) => r.reason),
            );
            combatSessionRef.current = next;
            scheduleCombatSessionSave(next);
            return next;
          });
          emitEvent("combat_hit_rejected", {
            battleId,
            round,
            count: freshRejected.length,
            samples: freshRejected.slice(0, 5),
          });
        }
      } catch {
        // 单帧战斗伤害提取失败不影响主抓鬼识别流程
      }
    },
    [emitEvent, getOcrOpts, recordObservedCombatEvent, scheduleCombatSessionSave],
  );

  const runCombatBossDetection = useCallback(
    async (fullFrameSource: string | HTMLImageElement, manual: boolean, preHudText?: string): Promise<string | undefined> => {
      if (!zhuagui.available || combatBusyRef.current) return undefined;
      const now = Date.now();
      if (!manual && templatesRef.current.entries.length === 0 && !prefsRef.current.aiAssistEnabled) return undefined;
      if (!manual && now - lastCombatCheckAtRef.current < 1800) return undefined;
      // 优先辨认尚未确定造型的任务（先小鬼后大鬼，与正常抓鬼节奏一致）
      const candidates = [smallRef.current, bigRef.current].filter(
        (t): t is ActiveGhostTask => t !== null && (manual || t.archetype === "unknown"),
      );
      if (candidates.length === 0) return undefined;
      combatBusyRef.current = true;
      lastCombatCheckAtRef.current = now;
      if (manual) setCombatBusy(true);
      const epoch = captureSession.current;
      const sid = combatSessionRef.current.sessionId;
      const pKey = panelRef.current.key;
      const ctxStale = () =>
        captureSession.current !== epoch ||
        combatSessionRef.current.sessionId !== sid ||
        (!manual && (!sharingRef.current || (pKey !== "" && panelRef.current.key !== pKey)));
      let enemyTextForReuse: string | undefined;
      try {
        // 1. 左上角战斗 HUD 检测（优先复用当前帧已观测的 HUD 文本，避免重复 OCR）
        let hudText = preHudText;
        if (hudText === undefined) {
          const hudPng = await cropRectToPngDataUrl(fullFrameSource, COMBAT_HUD_RECT, 420);
          if (ctxStale()) return undefined;
          const hudRegions = await zhuagui
            .recognize(hudPng.slice(hudPng.indexOf(",") + 1), getOcrOpts())
            .catch(() => []);
          if (ctxStale()) return undefined;
          hudText = readRows(hudRegions.filter((r) => r.confidence >= 0.4));
        }
        if (!isCombatHudText(hudText)) {
          if (manual) toast("当前画面未检测到战斗指令栏（需处于战斗中）", "err");
          return undefined;
        }

        // 2. 在敌方半区利用任务名号（如浇虚鬼/胎卵鬼王）精准定位主怪脚标并排除小怪
        const enemyRect = { x: 0, y: 0, w: 0.72, h: 0.78 };
        const enemyPng = await cropRectToPngDataUrl(fullFrameSource, enemyRect, 960);
        const enemyImg = await decodeFrame(enemyPng);
        if (ctxStale()) return undefined;
        const enemyRegions = await zhuagui
          .recognize(enemyPng.slice(enemyPng.indexOf(",") + 1), getOcrOpts())
          .catch(() => []);
        if (ctxStale()) return undefined;
        enemyTextForReuse = readRows(enemyRegions.filter((r) => r.confidence >= 0.4));

        let target: ActiveGhostTask | undefined;
        let bossLocate: ReturnType<typeof locateCombatBossCropRect> | null = null;
        for (const cand of candidates) {
          if (!cand.ghostName) continue;
          const loc = locateCombatBossCropRect(enemyRegions, enemyImg.naturalWidth, enemyImg.naturalHeight, cand.ghostName);
          if (loc.anchored) {
            target = cand;
            bossLocate = loc;
            break;
          }
        }
        if (!target || !bossLocate) {
          target = candidates[0];
          bossLocate = locateCombatBossCropRect(enemyRegions, enemyImg.naturalWidth, enemyImg.naturalHeight, target.ghostName);
        }
        if (bossLocate.anchored) {
          const synced = roundTrackerRef.current.syncTask(target, { force: true });
          if (synced) {
            const nextSession = upsertBattleInSession(combatSessionRef.current, synced);
            combatSessionRef.current = nextSession;
            setCombatSession(nextSession);
          }
        }

        const activeRef = target.kind === "small" ? smallRef : bigRef;
        const stillSameTask = () =>
          Boolean(
            !ctxStale() &&
              activeRef.current &&
              taskKey(activeRef.current) === taskKey(target) &&
              activeRef.current.acceptedAt === target.acceptedAt &&
              (manual || activeRef.current.archetype === "unknown"),
          );
        if (!stillSameTask()) return enemyTextForReuse;

        // 将敌方半区归一化框映射回全图比例
        const fullBossRect = {
          x: enemyRect.x + bossLocate.rect.x * enemyRect.w,
          y: enemyRect.y + bossLocate.rect.y * enemyRect.h,
          w: bossLocate.rect.w * enemyRect.w,
          h: bossLocate.rect.h * enemyRect.h,
        };
        const bossPng = await cropRectToPngDataUrl(fullFrameSource, fullBossRect, 224);
        const embedding = await zhuagui.embedMonster(
          bossPng.slice(bossPng.indexOf(",") + 1),
          getVisionOpts(),
        );
        if (!stillSameTask()) return;

        // 3. 方案 B：先查本地 MobileNetV3 ONNX 模板库
        const localMatch = matchMonsterEmbedding(embedding, templatesRef.current, target.kind);
        if (localMatch.matched) {
          lastCombatSampleRef.current = {
            kind: target.kind,
            key: taskKey(target),
            acceptedAt: target.acceptedAt,
            anchored: bossLocate.anchored,
            embedding,
            templateId: localMatch.templateId,
          };
          setGhostArchetype(target.kind, localMatch.archetype, true);
          if (localMatch.templateId) {
            const nextTpl = recordTemplateFeedback(templatesRef.current, localMatch.templateId, true);
            if (nextTpl !== templatesRef.current) void persistTemplates(nextTpl);
          }
          emitEvent("combat_boss_local", {
            kind: target.kind,
            archetype: localMatch.archetype,
            score: localMatch.score,
            margin: localMatch.margin,
            anchored: bossLocate.anchored,
          });
          setStatusText(
            `本地视觉识怪：${GHOST_ARCHETYPES[localMatch.archetype].name}（相似度 ${Math.round(localMatch.score * 100)}%）`,
          );
          if (manual) toast(`本地已识别主怪：${GHOST_ARCHETYPES[localMatch.archetype].name}`);
          return enemyTextForReuse;
        }

        lastCombatSampleRef.current = {
          kind: target.kind,
          key: taskKey(target),
          acceptedAt: target.acceptedAt,
          anchored: bossLocate.anchored,
          embedding,
        };

        // 4. 本地样本不足或分差不够时，按授权请求 AI 教师辨认并自动入库（在后台运行避免阻塞主 OCR 节拍）
        if (!manual && (!prefsRef.current.aiAssistEnabled || Date.now() - lastCombatAiAtRef.current < 8000)) {
          return;
        }
        if (aiBusyRef.current) return;
        aiBusyRef.current = true;
        lastCombatAiAtRef.current = Date.now();
        setAiBusy(true);
        const capturedTarget = target;
        const capturedAnchored = bossLocate.anchored;
        const runAiBoss = async () => {
          try {
            const ctxText = `${capturedTarget.kind === "small" ? "钟馗小鬼" : "黑无常大鬼"}${capturedTarget.ghostTitle ? ` · ${capturedTarget.ghostTitle}` : ""}`;
            const reply = await zhuagui.identifyCombatBoss(bossPng, ctxText);
            if (!stillSameTask()) return;
            const aiRes = parseCombatBossAiResponse(reply);
            if (!aiRes || !GHOST_ARCHETYPES[aiRes.archetype]?.kinds.includes(capturedTarget.kind)) {
              emitEvent("combat_boss_ai", { ok: false, reason: localMatch.reason });
              if (manual) toast("AI 未能确认主怪造型，可手动点击下方标签", "err");
              return;
            }
            setGhostArchetype(capturedTarget.kind, aiRes.archetype, true);
            // 仅在名号精准锚定或手动触发时写入本地模板库，避免遮挡兜底框污染模板
            if (capturedAnchored || manual) {
              const nextTpl = upsertMonsterTemplate(templatesRef.current, {
                embedding,
                archetype: aiRes.archetype,
                kind: capturedTarget.kind,
                source: "ai",
              });
              void persistTemplates(nextTpl);
            }
            emitEvent("combat_boss_ai", {
              ok: true,
              archetype: aiRes.archetype,
              confidence: aiRes.confidence,
              anchored: capturedAnchored,
              templatesTotal: templatesRef.current.entries.length,
            });
            setStatusText(`AI 已辨认并入库主怪：${GHOST_ARCHETYPES[aiRes.archetype].name}`);
            if (manual) toast(`AI 已辨认主怪：${GHOST_ARCHETYPES[aiRes.archetype].name}（已加入本地模板库）`);
          } finally {
            aiBusyRef.current = false;
            setAiBusy(false);
          }
        };
        if (manual) await runAiBoss();
        else void runAiBoss();
        return enemyTextForReuse;
      } catch (e) {
        if (manual) toast(`战斗识怪失败：${String(e)}`, "err");
        return enemyTextForReuse;
      } finally {
        combatBusyRef.current = false;
        if (manual) setCombatBusy(false);
      }
    },
    [emitEvent, getOcrOpts, getVisionOpts, persistTemplates, setGhostArchetype, toast],
  );

  const profileCombatPartyWithAi = useCallback(
    async (fullFrameUrl: string, manual: boolean) => {
      if (!zhuagui.available || aiBusyRef.current) {
        if (manual && aiBusyRef.current) toast("AI 正在处理中，请稍候", "err");
        return;
      }
      const now = Date.now();
      if (!manual && (!prefsRef.current.combatAutoProfile || now - lastPartyAiAtRef.current < 30_000)) {
        return;
      }
      if (manual) {
        const ok = await confirm({
          title: "云 AI 战斗阵容冷启动建档",
          message:
            "将当前低分辨率战斗画面与脱敏账号/宝宝名称摘要发给已配置的 AI，用于标定我方 10 个站位、门派、宝宝造型及主力技能，沉淀到本地供后续离线识别。",
          okText: "发送并建档",
        });
        if (!ok || aiBusyRef.current) return;
      }
      aiBusyRef.current = true;
      lastPartyAiAtRef.current = now;
      setAiBusy(true);
      setPartyProfileBusy(true);
      try {
        const img = await decodeFrame(fullFrameUrl);
        const scale = Math.min(1, 1280 / img.naturalWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("无法创建缩放画布");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const lowResJpeg = canvas.toDataURL("image/jpeg", 0.8);

        const roster = buildRosterContextForAi(dbRef.current.accounts, dbRef.current.pets);
        const reply = await zhuagui.identifyCombatParty(lowResJpeg, roster);
        const parsed = parseAiCombatPartyResponse(reply);
        if (!parsed || parsed.units.length === 0) {
          emitEvent("combat_party_ai", { ok: false, manual });
          if (manual) toast("AI 未能从当前画面识别出有效战斗阵容", "err");
          return;
        }

        // 慢线同时提取各槽位外观特征向量，供快线本地监测换宠/造型比对
        const embeddings: Record<string, number[]> = {};
        for (const u of parsed.units) {
          if (!u.bbox || u.confidence < 0.6) continue;
          try {
            const cropPng = await cropRectToPngDataUrl(fullFrameUrl, u.bbox, 224);
            const vec = await zhuagui.embedMonster(cropPng.slice(cropPng.indexOf(",") + 1), getVisionOpts());
            embeddings[`${u.role}:${u.slotIndex}`] = vec;
          } catch {
            // 单个槽位特征提取失败不影响主建档
          }
        }

        const nextProfiles = mergeCombatPartyFromAi(
          combatProfilesRef.current,
          parsed,
          dbRef.current.accounts,
          dbRef.current.pets,
          embeddings,
        );
        await persistCombatProfiles(nextProfiles);
        emitEvent("combat_party_ai", {
          ok: true,
          manual,
          unitCount: parsed.units.length,
          totalSlots: Object.keys(nextProfiles.slots).length,
        });
        toast(`已沉淀 ${parsed.units.length} 个战斗站位档案（累计 ${Object.keys(nextProfiles.slots).length} 槽位）`);
      } catch (e) {
        emitEvent("combat_party_ai", { ok: false, manual, error: String(e) });
        if (manual) toast(`战斗阵容建档失败：${String(e)}`, "err");
      } finally {
        aiBusyRef.current = false;
        setAiBusy(false);
        setPartyProfileBusy(false);
        if (!sharingRef.current) {
          scheduleIdleUnload();
        }
      }
    },
    [confirm, emitEvent, getVisionOpts, persistCombatProfiles, scheduleIdleUnload, toast],
  );

  const profileCombatPartyManual = useCallback(async () => {
    const frame = lastFullFrameRef.current;
    if (!frame) {
      toast("请先共享画面或 Ctrl+V 粘贴一张战斗截图", "err");
      return;
    }
    await profileCombatPartyWithAi(frame, true);
  }, [profileCombatPartyWithAi, toast]);

  const clearCombatProfiles = useCallback(async () => {
    const count = Object.keys(combatProfilesRef.current.slots).length;
    const ok = await confirm({
      title: "清空战斗阵容先验档案",
      okText: "确认清空",
      message: `确认清空本地已沉淀的 ${count} 个角色/宝宝站位先验吗？`,
    });
    if (!ok) return;
    await persistCombatProfiles({ ...EMPTY_COMBAT_PROFILES, updatedAt: Date.now() });
    toast("已清空战斗阵容先验档案");
  }, [confirm, persistCombatProfiles, toast]);

  const recognizeCombatBossManual = useCallback(async () => {
    const frame = lastFullFrameRef.current;
    if (!frame) {
      toast("请先共享画面或 Ctrl+V 粘贴一张战斗截图", "err");
      return;
    }
    await runCombatBossDetection(frame, true);
  }, [runCombatBossDetection, toast]);

  const clearTemplates = useCallback(async () => {
    const ok = await confirm({
      title: "清空主怪视觉模板库",
      okText: "确认清空",
      message: `确认清空本地已学习的 ${templatesRef.current.entries.length} 条主怪 ONNX 视觉模板吗？`,
    });
    if (!ok) return;
    await persistTemplates({ ...EMPTY_MONSTER_TEMPLATES, updatedAt: Date.now() });
    toast("已清空主怪视觉模板库");
  }, [confirm, persistTemplates, toast]);

  const observeChatCompletionFromFrame = useCallback(
    async (fullFrameImg: HTMLImageElement, fromLive: boolean, now: number): Promise<void> => {
      if (!zhuagui.available || !fromLive || !prefsRef.current.autoSettle) return;
      const chatRect = prefsRef.current.chatRect;
      if (!validChatRect(chatRect)) return;
      if (!smallRef.current && !bigRef.current) return;
      if (now - lastChatOcrAtRef.current < 750) return;

      const epoch = captureSession.current;
      const pKey = panelRef.current.key;
      const ctxStale = () =>
        captureSession.current !== epoch ||
        !sharingRef.current ||
        (pKey !== "" && panelRef.current.key !== pKey);

      try {
        const { signature, getOriginal } = preprocessCropForOcr(fullFrameImg, chatRect, {
          scale: 2,
          mode: "raw",
          threshold: 165,
          contrast: 1.35,
        });
        if (lastChatSigRef.current && signatureDiffRatio(lastChatSigRef.current, signature) < 0.008) {
          return;
        }
        lastChatSigRef.current = signature;
        lastChatOcrAtRef.current = now;
        const chatPng = getOriginal();
        const chatRegions = await zhuagui
          .recognize(chatPng.slice(chatPng.indexOf(",") + 1), getOcrOpts())
          .catch(() => []);
        if (ctxStale() || chatRegions.length === 0) return;
        const chatText = readRows(chatRegions.filter((r) => r.confidence >= 0.45));
        const signal = parseGhostCompletionMessage(chatText);
        if (!signal.matched) return;
        const dedupKey = `${signal.kind}:${signal.matchedText ?? ""}`;
        if (consumedChatMessagesRef.current.has(dedupKey)) {
          return;
        }
        if (consumedChatMessagesRef.current.size >= 200) {
          const oldest = consumedChatMessagesRef.current.values().next().value;
          if (oldest !== undefined) consumedChatMessagesRef.current.delete(oldest);
        }
        consumedChatMessagesRef.current.add(dedupKey);

        if (signal.kind === "small" && smallRef.current) {
          settleTask("small", "auto_message", undefined, true);
        } else if (signal.kind === "big" && bigRef.current) {
          settleTask("big", "auto_message", undefined, true);
        } else if (signal.kind === "generic") {
          // 通用经验/银子奖励不再直接结算任务，仅作为配合任务消失与战斗的辅助证据
          pendingRewardAtRef.current = now;
        }
      } catch {
        // 消息栏辅助结算异常不阻塞主流程
      }
    },
    [getOcrOpts, settleTask],
  );

  const runOcrOnDataUrl = useCallback(
    async function recognize(dataUrl: string, fromLive: boolean, source = "截图"): Promise<void> {
      if (!zhuagui.available) {
        setStatusText("自动识别仅支持 Windows 桌面端，浏览器可手动录入。");
        return;
      }
      if (ocrBusyRef.current) {
        if (!fromLive) queuedImage.current = { dataUrl, source };
        return;
      }
      ocrBusyRef.current = true;
      const captureEpoch = captureSession.current;
      const session = tracker.current;
      if (!fromLive) session.revision++;
      const revision = session.revision;
      const stale = () =>
        tracker.current !== session ||
        session.revision !== revision ||
        (fromLive && (captureSession.current !== captureEpoch || !sharingRef.current));
      const profile = ocrProfileRef.current;
      const started = Date.now();
      try {
        const img = await decodeFrame(dataUrl);
        lastFullFrameRef.current = dataUrl;
        setHasLastFullFrame(true);
        const health = checkFrameHealth(img);
        if (!health.ok) {
          autoSettleTracker.current.reset();
          setStatusText(health.reason ?? "画面异常，等待恢复");
          setPanelStatus("等待有效画面");
          return;
        }
        const native = activeSourceRef.current;
        const sourceId = fromLive ? (native ? native.kind + ":" + native.title : "obs:" + activeObsSceneRef.current) : source;
        const key = await panelKey(sourceId, img);
        if (stale()) return;
        const curPrefs = prefsRef.current;
        const panel = panelRef.current;
        const panelChangedThisFrame = key !== panel.key;
        if (panelChangedThisFrame) {
          autoSettleTracker.current.reset();
          tracker.current.clearPending();
          panel.begin(key, curPrefs.autoLocate);
          // 优先读取统一落盘在 zhuagui_ocr_profile.json 中的位置记忆
          const mem = getPanelMemory(ocrProfileRef.current, key);
          if (mem && validPanel(mem.rect)) {
            panel.rect = mem.rect;
            panel.verified = mem.origin === "manual" || mem.origin === "ai_verified";
            panel.locked = mem.origin === "manual";
            setActivePanelRect(mem.rect);
          } else {
            panel.locked = false;
            setActivePanelRect(readPanel(key) ?? null);
          }
          setPanelLocked(panel.locked);
          // 与设置弹窗「自动定位任务栏」勾选状态保持一致
          if (panel.locked && prefsRef.current.autoLocate) {
            setPrefs((p) => (p.autoLocate ? { ...p, autoLocate: false } : p));
          }
          setHasPanelEvidence(false);
          setHasSavedPanel(Boolean(mem) || readPanel(key) !== undefined);
          setPanelStatus(
            panel.locked
              ? "已锁定手动框选"
              : !curPrefs.autoLocate
                ? "手动裁剪"
                : panel.verified
                  ? "正在复查已保存的位置"
                  : "本地搜索任务栏",
          );
        }
        // Tier 2: 仅在未手动锁定时才允许自动扩框
        let expandedTemp: PanelRect | null = null;
        if (
          !panel.locked &&
          curPrefs.autoLocate &&
          panel.rect &&
          (panel.misses === 2 || panel.misses === 3) &&
          !panel.rescan
        ) {
          expandedTemp = expandPanel(panel.rect);
          setPanelStatus("未读全任务，自动扩框重试（Tier 2）");
        }
        let locateMs = 0;
        let locateAttempts = 0;
        let locateHit = false;
        // 仅在未手动锁定时才允许全图扫描重定位
        if (
          !panel.locked &&
          curPrefs.autoLocate &&
          (!panel.rect || panel.misses >= 4 || panel.rescan) &&
          (!fromLive || started >= panel.nextScan)
        ) {
          panel.nextScan = started + 2000;
          const ocrOpts = getOcrOpts();
          const locateStart = Date.now();
          const found = await scanPanel(img, (b64) => {
            locateAttempts += 1;
            return zhuagui.recognize(b64, ocrOpts);
          }).catch(() => null);
          locateMs = Date.now() - locateStart;
          locateHit = Boolean(found);
          if (stale()) return;
          panel.generation++;
          panel.evidence = undefined;
          setHasPanelEvidence(false);
          if (found) {
            panel.rect = found;
            panel.verified = false;
            panel.rescan = false;
            panel.misses = 0;
            setPanelStatus("已自动定位任务栏，正在核对");
          } else {
            // 有活跃任务等待自动结算时保留原任务栏区域，避免任务全清后全图重扫不到而丢失定位导致无法结算
            if (!(curPrefs.autoSettle && panel.rect && (smallRef.current || bigRef.current))) {
              panel.rect = undefined;
              panel.verified = false;
            }
            panel.rescan = false;
            panel.misses = 0;
            setPanelStatus(curPrefs.locatePanelWithAi ? "本地未定位，尝试 AI 全图定位" : "未定位到任务栏，暂用手动范围");
            if (curPrefs.locatePanelWithAi && fromLive) {
              void locateCurrentPanelWithAi(false);
            }
          }
        }
        const rect = panel.locked ? (panel.rect ?? curPrefs.cropRect) : (expandedTemp ?? panel.rect ?? curPrefs.cropRect);
        const preprocessStart = Date.now();
        const { signature, getOriginal, buildEnhancedPreview } = preprocessCropForOcr(img, rect, profile.preprocess);
        const preprocessMs = Date.now() - preprocessStart;
        if (stale()) return;
        const hasOpenBattle = Boolean(roundTrackerRef.current.getActiveBattle());
        const hasActiveTask = Boolean(smallRef.current || bigRef.current);
        const needCombatTrack =
          curPrefs.combatStatsEnabled || hasOpenBattle || (curPrefs.autoSettle && hasActiveTask);
        if (fromLive && panel.evidence && session.skip(signature, started)) {
          nextCaptureDelayRef.current = 350;
          // 任务栏仍有稳定任务时玩家必定不在战斗中，跳过多余战斗 HUD OCR；仅当有未关闭的进行中战斗或无任务时检测
          const skipCombatInSkipFrame =
            panel.evidence.tasks.some(complete) && !hasOpenBattle;
          if (needCombatTrack && !skipCombatInSkipFrame) {
            const liveHud = await observeCombatHudFromFrame(img, true);
            if (liveHud?.outcome.inCombat && curPrefs.combatStatsEnabled) {
              await observeCombatDamageFromFrame(img, true, liveHud, undefined);
            }
          }
          await observeChatCompletionFromFrame(img, true, started);
          return;
        }
        const original = getOriginal();
        const ocrOpts = getOcrOpts();
        const selectedModelMeta = MODEL_CATALOG.find((m) => m.id === ocrOpts.modelId);
        let engine = selectedModelMeta?.name ?? "PP-OCRv6 Small（内置默认）";
        let usedLocalOcr = true;
        let hasBoxes = false;
        let lastRegions: OcrRegion[] = [];
        const pass = async (png: string) => {
          const payload = png.slice(png.indexOf(",") + 1);
          try {
            const regions = await zhuagui.recognize(payload, ocrOpts);
            lastRegions = regions;
            hasBoxes ||= regions.length >= 2;
            return readRows(regions.filter((r) => r.confidence >= 0.45));
          } catch (error) {
            usedLocalOcr = false;
            engine = "Windows OCR（备用）";
            emitEvent("ocr_fallback", { error: String(error) });
            return cixin.ocrHud(payload);
          }
        };
        let text = await pass(original);
        if (stale()) return;
        const originalRegions = lastRegions;
        let multiTasks = parseGhostOcrTasks(text, profile);
        const needsHelp = (t: ParsedGhostResult) => !complete(t) || shouldInvokeAiCalibration(t, profile);
        const hasCompleteTasks = multiTasks.length > 0 && multiTasks.every(complete);
        const hasQuestOrCoordHint =
          multiTasks.some((t) => Boolean(t.mapId || t.kind)) ||
          /捉鬼|抓鬼|钟馗|鬼王|鬼玉|鬼主|免王|黑无常|黑无党|降服|小鬼|大鬼|轮回司|附近|一带|处|\d{1,3}\s*[,，.·]\s*\d{1,3}/.test(
            text,
          );
        let enhancedPreview: string | null = null;
        if (profile.preprocess.mode !== "raw" && !hasCompleteTasks && hasQuestOrCoordHint) {
          enhancedPreview = buildEnhancedPreview();
          if (enhancedPreview !== original) {
            const enhanced = await pass(enhancedPreview);
            if (stale()) return;
            const more = parseGhostOcrTasks(enhanced, profile);
            if (!text || more.filter(complete).length > multiTasks.filter(complete).length) text = enhanced;
            multiTasks = mergePasses(multiTasks, more);
          }
          // 若对比度增强仍未能完整识别（例如绿叶背景遮挡红字地图/坐标），补跑一次亮色/红字提取
          if (profile.preprocess.mode === "contrast" && !(multiTasks.length > 0 && multiTasks.every(complete))) {
            const colorPreview = preprocessCropForOcr(img, rect, {
              ...profile.preprocess,
              mode: "yellow_text",
            }).buildEnhancedPreview();
            if (colorPreview !== original && colorPreview !== enhancedPreview) {
              const colorText = await pass(colorPreview);
              if (stale()) return;
              const colorMore = parseGhostOcrTasks(colorText, profile);
              if (colorMore.filter(complete).length > multiTasks.filter(complete).length) {
                text = colorText;
                enhancedPreview = colorPreview;
              }
              multiTasks = mergePasses(multiTasks, colorMore);
            }
          }
        }
        // P1: 若已识别出地图但缺失坐标，对地图行局部放大 3x 并做亮字提取精读
        if (usedLocalOcr && originalRegions.length > 0 && multiTasks.some((t) => t.mapId && (t.x === null || t.y === null))) {
          const cropImg = await decodeFrame(original).catch(() => null);
          if (cropImg && !stale()) {
            for (let i = 0; i < multiTasks.length; i++) {
              const t = multiTasks[i];
              if (!t.mapId || (t.x !== null && t.y !== null)) continue;
              const region = originalRegions.find((r) => matchMapNameInText(r.text, false) === t.mapId);
              if (!region) continue;
              try {
                const subPng = await cropCoordSubImage(cropImg, region.bbox, cropImg.naturalWidth, cropImg.naturalHeight);
                const subPayload = subPng.slice(subPng.indexOf(",") + 1);
                // 局部重读独立调用，不污染主流程的 engine 状态
                const subRegions = await zhuagui.recognize(subPayload, ocrOpts).catch(() => null);
                if (stale()) return;
                if (!subRegions) continue;
                const subText = readRows(subRegions.filter((r) => r.confidence >= 0.45));
                const subTasks = parseGhostOcrTasks((t.kind === "big" ? "鬼王 " : t.kind === "small" ? "钟馗 " : "") + subText, profile);
                const patched = subTasks.find((s) => s.mapId === t.mapId && s.x !== null && s.y !== null);
                if (patched && complete(patched)) {
                  multiTasks = multiTasks.map((item, idx) => (idx === i ? { ...item, x: patched.x, y: patched.y, confidence: Math.max(item.confidence, patched.confidence) } : item));
                }
              } catch {
                // 局部重读失败不影响主流程
              }
            }
          }
        }
        const primary = multiTasks[0] ?? parseGhostOcrText(text, profile);
        const needAi = !multiTasks.length || multiTasks.some(needsHelp);
        const ocrMs = Date.now() - started;
        if (usedLocalOcr) {
          recordOcrLatency(ocrMs);
        }
        const { ready, waiting, retryAi } = session.observe(multiTasks, signature, fromLive, Date.now());
        nextCaptureDelayRef.current = waiting ? 120 : Math.min(session.delay, 650);
        const evidence = { key, rect, tasks: usedLocalOcr ? multiTasks : [], preview: original };
        const stable = panel.observe(evidence, fromLive);
        setHasPanelEvidence(true);
        if (panel.rect && ocrProfileRef.current.panels[key]) {
          const healthy = multiTasks.some(complete);
          if (!panel.locked && healthy && expandedTemp) {
            panel.rect = expandedTemp;
            panel.misses = 0;
          }
          const updatedProf = recordPanelHealth(ocrProfileRef.current, key, healthy);
          const entry = updatedProf.panels[key];
          if (!panel.locked && entry && entry.fails >= 5 && curPrefs.autoLocate) {
            panel.rescan = true;
          }
          ocrProfileRef.current = updatedProf;
        }
        if (panel.locked) {
          setPanelStatus("已锁定手动框选");
        } else if (panel.misses >= 4 && curPrefs.autoLocate) {
          setPanelStatus("未读到完整任务，将重新定位");
        } else if (stable && panel.verified) {
          setPanelStatus("已复用核对过的任务栏位置");
        } else if (stable && panel.rect && !aiBusyRef.current && started >= panel.nextReview) {
          setPanelStatus("本地已定位，尚未保存");
          if (curPrefs.autoLocate && prefsRef.current.verifyPanelWithAi) void reviewPanel(evidence, false);
        }
        setOcrDebug({
          raw: text,
          preview: original,
          processed: enhancedPreview ?? original,
          engine,
          ms: ocrMs,
          conf: primary.confidence,
          rawMapToken: primary.rawMapToken,
          needAi,
        });
        const captureToken = fromLive ? `${captureEpoch}:${key}` : undefined;
        const updated = ready.filter((t) =>
          applyParsedTask(t, "ocr", false, {
            fromLive,
            sourceChanged: panelChangedThisFrame,
            captureToken,
          }),
        );
        if (updated.length) emitEvent("task_applied", { taskCount: updated.length });
        // 1. 严格判定任务追踪栏是否真正可见（绝不使用空文本/短文本兜底，避免战斗隐藏时误清屏）
        const highConfText = readRows(originalRegions.filter((r) => r.confidence >= 0.55));
        const panelVisible = isTaskPanelVisible({
          usedLocalOcr,
          highConfText,
          parsedTasks: multiTasks,
          hasPanelBounds: Boolean(panel.rect) || !curPrefs.autoLocate,
        });
        const auxStart = Date.now();
        // 2. 若已开启可选消息栏框选，优先用轻量差分监听结算/奖励文案（路径 1）
        await observeChatCompletionFromFrame(img, fromLive, Date.now());
        // 3. 任务栏当前可见说明玩家不在战斗中，跳过战斗 HUD OCR（仅当尚有未收口战斗时核对退战）
        const shouldObserveHud = needCombatTrack && (!panelVisible || hasOpenBattle);
        const liveHud = shouldObserveHud ? await observeCombatHudFromFrame(img, fromLive) : null;
        const nowAfterHud = Date.now();
        const cachedHudInCombat =
          shouldObserveHud && liveHud === null && nowAfterHud - lastHudInCombatRef.current.at <= 1_500
            ? lastHudInCombatRef.current.inCombat
            : false;
        if (panelVisible && !hasOpenBattle) {
          lastHudInCombatRef.current = { at: nowAfterHud, inCombat: false };
        }
        const inCombatNow = Boolean(
          liveHud?.outcome.inCombat || cachedHudInCombat || roundTrackerRef.current.getActiveBattle(),
        );
        if (inCombatNow) lastCombatSeenAtRef.current = nowAfterHud;
        const hadCombatRecently =
          lastCombatSeenAtRef.current > 0 && nowAfterHud - lastCombatSeenAtRef.current <= 15_000;
        const auxMs = nowAfterHud - auxStart;
        // 4. 方案 5C 路径 3：仅在同一来源、任务栏确实可见且非战斗态下判断消失；隐藏期间须真实进战才确认完成
        if (!curPrefs.autoSettle) {
          autoSettleTracker.current.reset();
        } else if (fromLive && !panelChangedThisFrame && (smallRef.current || bigRef.current)) {
          const settledList = autoSettleTracker.current.observeDetailed({
            activeSmall: smallRef.current,
            activeBig: bigRef.current,
            parsedTasks: multiTasks,
            panelVisible: panelVisible && !inCombatNow,
            manualLocked: panel.locked,
            fromLive,
            now: nowAfterHud,
            pendingRewardAt: pendingRewardAtRef.current,
            sawCombat: inCombatNow,
            hadCombatRecently,
          });
          for (const item of settledList) {
            settleTask(item.kind, "auto_vanished", undefined, item.confirmed);
          }
        }
        // 已移除鬼造型识别，不再在战斗态执行主怪视觉识别
        if (fromLive && !waiting && liveHud?.outcome.inCombat && curPrefs.combatStatsEnabled) {
          await observeCombatDamageFromFrame(img, true, liveHud, undefined);
        }
        // 慢线云 AI 战斗阵容冷启动建档（仅在开启授权且尚未建立槽位档案时异步旁路执行，绝不阻塞快线）
        if (
          fromLive &&
          curPrefs.combatAutoProfile &&
          Object.keys(combatProfilesRef.current.slots).length === 0 &&
          !aiBusyRef.current
        ) {
          void profileCombatPartyWithAi(dataUrl, false);
        }
        void refreshRuntimeStatus();
        if (!fromLive && !sharingRef.current) {
          scheduleIdleUnload();
        }
        const missing = multiTasks
          .filter((t) => !complete(t))
          .map((t) => {
            if (!t.mapId && t.rawMapToken) {
              return `未收录或未识别地图「${t.rawMapToken}」`;
            }
            if (!t.kind) return "缺少任务标题";
            return (t.kind === "big" ? "大鬼" : "小鬼") + (!t.mapId ? "缺少地图" : t.x === null ? "缺少坐标" : "需复核");
          });
        const status =
          missing.join("、") || (!multiTasks.length ? (text ? "未找到抓鬼任务" : "未读到文字，请检查裁剪范围") : "");
        if (status) setStatusText(status + (fromLive ? "，自动重试中" : ""));
        else if (waiting) setStatusText("已读到任务，正在复核下一帧");
        else if (!updated.length && ready.length) setStatusText("任务栏已复核，保留当前任务");
        const totalMs = Date.now() - started;
        const timings = { locateMs, locateAttempts, locateHit, preprocessMs, ocrMs, auxMs, totalMs };
        lastDiagContextRef.current = {
          ts: Date.now(),
          engine,
          rect,
          panelBounds: panel.rect ?? null,
          cropRect: curPrefs.cropRect,
          chatRect: curPrefs.chatRect,
          panelVisible,
          inCombatNow,
          rawText: text,
          originalRegions,
          parsedTasks: multiTasks,
          timings,
        };
        emitEvent("ocr_attempt", {
          engine,
          ...timings,
          taskCount: ready.length,
          waiting,
          missing,
          needAi,
          nextMs: session.delay,
          confidence: primary.confidence,
        });
        if (prefsRef.current.autoSaveSamples && (updated.length || (needAi && started - lastEmptySampleAtRef.current >= 10000))) {
          if (needAi) lastEmptySampleAtRef.current = started;
          void saveCropSample(updated.length ? "task_ok" : text ? "ocr_low" : "ocr_empty", original, {
            rawText: text,
            tasks: multiTasks,
            engine,
            preprocess: profile.preprocess,
          });
        }
        const questHint = /捉鬼|抓鬼|钟馗|鬼王|降服|小鬼|大鬼|轮回司|附近|一带/.test(text) || multiTasks.length > 0;
        if (needAi && retryAi && prefsRef.current.aiAssistEnabled && (!fromLive || questHint || (!text && hasBoxes))) {
          void runAiCalibration(original, text, false, multiTasks);
        }
      } catch (e) {
        if (tracker.current !== session) return;
        session.observe([], "", fromLive, Date.now());
        setStatusText(`识别失败：${String(e)}`);
        emitEvent("ocr_error", { error: String(e) });
      } finally {
        ocrBusyRef.current = false;
        const queued = queuedImage.current;
        queuedImage.current = null;
        if (queued) void recognize(queued.dataUrl, false, queued.source);
      }
    },
    [
      applyParsedTask,
      emitEvent,
      getOcrOpts,
      locateCurrentPanelWithAi,
      observeChatCompletionFromFrame,
      observeCombatDamageFromFrame,
      observeCombatHudFromFrame,
      profileCombatPartyWithAi,
      recordOcrLatency,
      refreshRuntimeStatus,
      reviewPanel,
      runAiCalibration,
      runCombatBossDetection,
      saveCropSample,
      scheduleIdleUnload,
      settleTask,
    ],
  );
  runOcrRef.current = runOcrOnDataUrl;

  // 实时共享与 OBS：生命周期归属 ZhuaguiProvider，切回工具箱/切换工具不中断
  const stopShare = useCallback(
    (silent = false) => {
      captureSession.current++;
      obsReconnectAttemptsRef.current = 0;
      resetRecognitionState(false);
      lastCombatSampleRef.current = null;
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
        shareTimerRef.current = null;
      }
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) track.stop();
        mediaStreamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      activeSourceRef.current = null;
      activeObsSceneRef.current = null;
      sharingRef.current = false;
      setSharing(false);
      // 无论手动停止还是切源，都结束旧来源残留的进行中战斗，避免新来源接续旧场次
      const finalized = roundTrackerRef.current.finalizeNow("stopped");
      if (finalized.journalEntries.length > 0 || finalized.settledBattle) {
        applyRoundOutcome(finalized);
      }
      if (!silent) {
        setStatusText("已停止实时共享。");
        void unloadModelsNow();
      }
    },
    [applyRoundOutcome, resetRecognitionState, unloadModelsNow],
  );

  const captureOneFrame = useCallback(
    async function capture() {
      const epoch = captureSession.current;
      const session = tracker.current;
      let customScheduled = false;
      try {
        const obsScene = activeObsSceneRef.current;
        if (obsScene) {
          let activeClient = getSharedObsClient();
          if (!activeClient) {
            const attempt = obsReconnectAttemptsRef.current + 1;
            const delays = [1000, 2000, 5000, 10000, 10000];
            if (attempt <= delays.length) {
              obsReconnectAttemptsRef.current = attempt;
              setObsConnected(false);
              setStatusText(`OBS 连接断开，正在第 ${attempt}/${delays.length} 次重连…`);
              const cfg = loadObsConfig();
              try {
                const nextClient = await connectSharedObsClient(cfg.url, cfg.password, 3500, true);
                if (epoch !== captureSession.current) {
                  return;
                }
                obsClientRef.current = nextClient;
                activeClient = nextClient;
                obsReconnectAttemptsRef.current = 0;
                setObsConnected(true);
                setStatusText(`OBS 已重连：${obsScene}`);
              } catch {
                if (epoch === captureSession.current) {
                  customScheduled = true;
                  shareTimerRef.current = window.setTimeout(() => void capture(), delays[attempt - 1]);
                }
                return;
              }
            } else {
              obsReconnectAttemptsRef.current = 0;
              stopShare(true);
              setObsConnected(false);
              setStatusText("OBS WebSocket 重连失败，请检查 OBS 后重新连接。");
              toast("OBS WebSocket 已断开", "err");
              customScheduled = true;
              return;
            }
          } else {
            obsClientRef.current = activeClient;
            obsReconnectAttemptsRef.current = 0;
          }
          if (!activeClient?.isOpen) return;
          const dataUrl = await activeClient.getSourceScreenshot(obsScene);
          if (epoch !== captureSession.current || session !== tracker.current) return;
          await runOcrOnDataUrl(dataUrl, true);
          return;
        }
        const native = activeSourceRef.current;
        if (native && cixin.available) {
          const frame = await cixin.captureFrame(native.id);
          if (epoch !== captureSession.current || session !== tracker.current) return;
          await runOcrOnDataUrl(`data:${frame.mime};base64,${frame.dataBase64}`, true);
          return;
        }
        const video = videoRef.current;
        if (video && video.videoWidth > 0 && video.videoHeight > 0) {
          const cvs = document.createElement("canvas");
          cvs.width = video.videoWidth;
          cvs.height = video.videoHeight;
          const ctx = cvs.getContext("2d");
          if (!ctx || epoch !== captureSession.current || session !== tracker.current) return;
          ctx.drawImage(video, 0, 0);
          await runOcrOnDataUrl(cvs.toDataURL("image/png"), true);
        }
      } catch (error) {
        if (session !== tracker.current) return;
        autoSettleTracker.current.reset();
        session.observe([], "", true, Date.now());
        setStatusText(`截图失败，正在重试：${String(error)}`);
        emitEvent("capture_error", { error: String(error) });
      } finally {
        if (epoch === captureSession.current && !customScheduled) {
          const nextMs = nextCaptureDelayRef.current ?? Math.min(tracker.current.delay, 650);
          nextCaptureDelayRef.current = null;
          shareTimerRef.current = window.setTimeout(() => void capture(), nextMs);
        }
      }
    },
    [emitEvent, runOcrOnDataUrl, stopShare, toast],
  );

  const startNativeCapture = useCallback(
    (source: CixinCaptureSource) => {
      cancelIdleUnload();
      stopShare(true);
      activeSourceRef.current = source;
      lastSourceRef.current = source;
      lastCaptureKindRef.current = "window";
      sharingRef.current = true;
      setSharing(true);
      setStatusText(`实时共享中：${source.title}`);
      void captureOneFrame();
    },
    [cancelIdleUnload, captureOneFrame, stopShare],
  );

  const startObsCapture = useCallback(
    (sceneName: string) => {
      cancelIdleUnload();
      stopShare(true);
      activeObsSceneRef.current = sceneName;
      lastObsSceneRef.current = sceneName;
      lastCaptureKindRef.current = "obs";
      sharingRef.current = true;
      setSharing(true);
      setStatusText(`OBS 实时共享中：${sceneName}`);
      void captureOneFrame();
    },
    [cancelIdleUnload, captureOneFrame, stopShare],
  );

  const startBrowserCapture = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast("当前环境不支持屏幕共享，请使用手动录入或 Ctrl+V 粘贴。", "err");
      return;
    }
    try {
      cancelIdleUnload();
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      stopShare(true);
      const video = videoRef.current ?? document.createElement("video");
      videoRef.current = video;
      video.srcObject = stream;
      await video.play();
      mediaStreamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener("ended", () => stopShare());
      sharingRef.current = true;
      setSharing(true);
      setStatusText("浏览器仅预览，自动识别请使用 Windows 桌面端");
      void captureOneFrame();
    } catch {
      toast("已取消屏幕共享", "err");
    }
  }, [cancelIdleUnload, captureOneFrame, stopShare, toast]);

  // 常驻监听悬浮窗双向事件
  useEffect(() => {
    if (!zhuagui.available) return;
    const unReady = listen(ZHUAGUI_EV.overlayReady, () => pushOverlay());
    const unDone = listen<GhostKind>(ZHUAGUI_EV.markDone, (ev) => markDone(ev.payload));
    const unDec = listen(ZHUAGUI_EV.decrementCount, () => decrementCount());
    const unArch = listen<{ kind: GhostKind; archetype: GhostArchetypeId }>(ZHUAGUI_EV.setArchetype, (ev) =>
      setGhostArchetype(ev.payload.kind, ev.payload.archetype),
    );
    const unToggle = listen(ZHUAGUI_EV.toggleCapture, () => {
      if (sharingRef.current) {
        stopShare();
      } else if (lastCaptureKindRef.current === "obs" && lastObsSceneRef.current && getSharedObsClient()) {
        startObsCapture(lastObsSceneRef.current);
      } else if (lastCaptureKindRef.current === "window" && lastSourceRef.current) {
        startNativeCapture(lastSourceRef.current);
      }
    });
    const unClosed = listen(ZHUAGUI_EV.overlayClosed, () => setOverlayOpen(false));
    const unCaptureDiag = listen(ZHUAGUI_EV.captureDiag, () => {
      void captureDiagFnRef.current?.();
    });
    return () => {
      void unReady.then((fn) => fn());
      void unDone.then((fn) => fn());
      void unDec.then((fn) => fn());
      void unArch.then((fn) => fn());
      void unToggle.then((fn) => fn());
      void unClosed.then((fn) => fn());
      void unCaptureDiag.then((fn) => fn());
    };
  }, [decrementCount, markDone, pushOverlay, setGhostArchetype, startNativeCapture, startObsCapture, stopShare]);

  // 仅在整个应用真正退出卸载时清理资源、落盘战斗阶段并释放推理模型
  useEffect(() => {
    const flushCombatOnExit = () => {
      if (combatSaveTimerRef.current !== null) {
        window.clearTimeout(combatSaveTimerRef.current);
        combatSaveTimerRef.current = null;
      }
      const cur = combatSessionRef.current;
      if (cur.events.length > 0 || cur.battles.length > 0 || cur.rejectedCount > 0) {
        void zhuagui.saveCombatSession(cur.sessionId, JSON.stringify(cur, null, 2)).catch(() => {});
      }
    };
    window.addEventListener("beforeunload", flushCombatOnExit);
    return () => {
      window.removeEventListener("beforeunload", flushCombatOnExit);
      captureSession.current++;
      cancelIdleUnload();
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) track.stop();
      }
      // 卸载时不关闭全局共享 OBS 连接，避免影响慈心渡鬼
      flushCombatOnExit();
      void zhuagui.unloadModels().catch(() => {});
    };
  }, [cancelIdleUnload]);

  const toggleOverlay = useCallback(async () => {
    if (!zhuagui.available) {
      toast("独立悬浮窗仅桌面端可用，浏览器预览可在主窗查看同款布局。", "err");
      return;
    }
    if (overlayOpen) {
      await zhuagui.closeOverlay();
      setOverlayOpen(false);
    } else {
      const hasTask = Boolean(smallRef.current || bigRef.current);
      const hasDock = prefsRef.current.combatStatsEnabled;
      const hasToggle = Boolean(
        sharingRef.current ||
          activeSourceRef.current ||
          activeObsSceneRef.current ||
          lastSourceRef.current ||
          lastObsSceneRef.current,
      );
      const size =
        hasTask || hasDock
          ? loadSavedZhuaguiOverlaySize()
          : hasToggle
            ? ZHUAGUI_OVERLAY_PILL_WIDE_SIZE
            : ZHUAGUI_OVERLAY_PILL_SIZE;
      await zhuagui.openOverlay(size);
      setOverlayOpen(true);
    }
  }, [overlayOpen, toast]);

  const toggleCombatStats = useCallback(async () => {
    const nextEnabled = !prefsRef.current.combatStatsEnabled;
    setPrefs((p) => ({ ...p, combatStatsEnabled: nextEnabled }));
    if (nextEnabled && zhuagui.available && !overlayOpen) {
      const saved = loadSavedZhuaguiOverlaySize();
      await zhuagui.openOverlay({
        width: Math.max(saved.width, 336),
        height: Math.max(saved.height, 360),
      });
      setOverlayOpen(true);
    }
  }, [overlayOpen]);

  const applyManualTask = useCallback(
    (input: {
      kind: GhostKind;
      mapId: ZhuaguiMapId;
      x: number;
      y: number;
      round: number;
      archetype: GhostArchetypeId;
      coordRefined?: boolean;
    }) => {
      tracker.current.revision++;
      const map = ZHUAGUI_MAPS[input.mapId];
      const x = Math.max(0, Math.min(map.width, Math.round(input.x || 0)));
      const y = Math.max(0, Math.min(map.height, Math.round(input.y || 0)));
      const round = Math.max(1, Math.min(10, Math.round(input.round || 1)));
      const ref = input.kind === "small" ? smallRef : bigRef;
      const prev = ref.current;
      const now = Date.now();
      const next = mergeGhostTaskUpdate(
        prev,
        {
          kind: input.kind,
          mapId: input.mapId,
          x,
          y,
          round,
          archetype: input.archetype,
          coordRefined: input.coordRefined,
          source: "manual",
        },
        now,
      );
      if (next) {
        if (!prev || next.acceptedAt !== prev.acceptedAt) {
          recordRingAccept(input.kind, taskKey(next), now, true);
        }
        ref.current = next;
        if (input.kind === "small") setSmallGhost(next);
        else setBigGhost(next);
      }

      if (ocrDebug && ocrDebug.raw && ocrDebug.conf < 0.85) {
        const parsed = parseGhostOcrText(ocrDebug.raw, ocrProfileRef.current);
        const nextProf = learnFromCorrection(ocrProfileRef.current, {
          rawMapToken: parsed.rawMapToken && parsed.rawMapToken !== map.name ? parsed.rawMapToken : undefined,
          correctedMapId: input.mapId,
          rawGhostToken: parsed.rawGhostToken,
          correctedArchetype: input.archetype !== "unknown" ? input.archetype : undefined,
          rawText: ocrDebug.raw,
        });
        if (nextProf.learnedCount > ocrProfileRef.current.learnedCount) {
          void persistProfile(nextProf);
          toast(`已更新并沉淀本地纠错规则（累计 ${nextProf.learnedCount} 条）`);
          return;
        }
      }
      toast(`已更新${input.kind === "small" ? "小鬼" : "大鬼"}：${map.name}(${x}, ${y})`);
    },
    [ocrDebug, persistProfile, recordRingAccept, toast],
  );

  const requestRelocate = useCallback(() => {
    const key = panelRef.current.key;
    resetRecognitionState(false);
    if (key) {
      panelRef.current.begin(key, false);
      setHasSavedPanel(readPanel(key) !== undefined);
    }
    setPanelStatus("下一帧重新定位");
  }, [resetRecognitionState]);

  const previewCropOcr = useCallback(
    async (rect: PanelRect) => {
      const frame = lastFullFrameRef.current;
      if (!frame) return { rawText: "", error: "暂无可用画面" };
      if (!zhuagui.available) return { rawText: "", error: "OCR 试识仅桌面端可用" };
      try {
        const img = await decodeFrame(frame);
        const { getOriginal } = preprocessCropForOcr(img, rect, ocrProfileRef.current.preprocess);
        const png = getOriginal();
        const regions = await zhuagui.recognize(png.slice(png.indexOf(",") + 1), getOcrOpts());
        const rawText = readRows(regions.filter((r) => r.confidence >= 0.45));
        const tasks = parseGhostOcrTasks(rawText, ocrProfileRef.current);
        const first = tasks[0];
        return {
          rawText,
          mapName: first?.mapId ? ZHUAGUI_MAPS[first.mapId].name : undefined,
          x: first?.x ?? null,
          y: first?.y ?? null,
          ghostTitle: first?.ghostTitle,
          kind: first?.kind ?? null,
        };
      } catch (e) {
        return { rawText: "", error: String(e) };
      }
    },
    [getOcrOpts],
  );

  const saveManualPanelRect = useCallback(
    (rect: PanelRect) => {
      if (!validPanel(rect)) {
        toast("框选范围无效（面积需不超过画面 45%，且宽高均需 ≥ 4%）", "err");
        return;
      }
      const panel = panelRef.current;
      // 同步更新默认 cropRect 并联动关闭「自动定位任务栏」，避免与「已锁定手动框选」语义冲突
      setPrefs((p) => ({ ...p, cropRect: rect, autoLocate: false }));
      setActivePanelRect(rect);
      if (panel.key) {
        writePanel(panel.key, rect);
        const nextProf = upsertPanelMemory(ocrProfileRef.current, panel.key, rect, "manual");
        void persistProfile(nextProf);
        panel.rect = rect;
        panel.verified = true;
        panel.locked = true;
        panel.misses = 0;
        panel.rescan = false;
        panel.generation++;
        panel.evidence = undefined;
        setPanelLocked(true);
        setHasSavedPanel(true);
        setHasPanelEvidence(false);
        setPanelStatus("已锁定手动框选");
      }
      toast("已锁定手动框选区域（已自动关闭自动定位）");
      if (lastFullFrameRef.current) {
        void runOcrOnDataUrl(lastFullFrameRef.current, false, "手动框选复核");
      }
    },
    [persistProfile, runOcrOnDataUrl, toast],
  );

  const unlockPanelAutoLocate = useCallback((enable: boolean) => {
    setPrefs((p) => ({ ...p, autoLocate: enable }));
    if (enable && panelRef.current.locked) {
      panelRef.current.locked = false;
      panelRef.current.rescan = true;
      panelRef.current.misses = 0;
      setPanelLocked(false);
      setPanelStatus("已恢复自动定位任务栏");
    }
  }, []);

  const saveChatRect = useCallback(
    (rect: PanelRect | null) => {
      if (rect && !validChatRect(rect)) {
        toast("系统消息栏框选范围无效，请拖出左下角消息栏区域", "err");
        return;
      }
      lastChatSigRef.current = "";
      consumedChatMessagesRef.current.clear();
      setPrefs((p) => ({ ...p, chatRect: rect }));
      toast(rect ? "已保存系统消息栏区域（将自动监听抓鬼结算文案）" : "已清除系统消息栏框选");
    },
    [toast],
  );

  const confirmAlias = useCallback(
    (token: string) => {
      const next = confirmAliasCandidate(ocrProfileRef.current, token);
      if (next !== ocrProfileRef.current) {
        void persistProfile(next);
        toast(`已固化规则：${token} → ${ZHUAGUI_MAPS[next.mapAliases[token]].name}`);
      }
    },
    [persistProfile, toast],
  );

  const dismissAlias = useCallback(
    (token: string) => {
      const next = dismissAliasCandidate(ocrProfileRef.current, token);
      if (next !== ocrProfileRef.current) {
        void persistProfile(next);
        toast(`已忽略候选规则：${token}`);
      }
    },
    [persistProfile, toast],
  );

  const forgetPanelLocation = useCallback(() => {
    const key = panelRef.current.key;
    const hasLocal = key ? readPanel(key) !== undefined : false;
    const hasMem = key ? getPanelMemory(ocrProfileRef.current, key) !== undefined : false;
    if (!key || (!hasLocal && !hasMem)) {
      setHasSavedPanel(false);
      toast("当前来源尚未保存过位置记忆", "err");
      return;
    }
    if (hasLocal) writePanel(key);
    if (hasMem) void persistProfile(removePanelMemory(ocrProfileRef.current, key));
    resetRecognitionState(false);
    setPanelStatus("已清除该来源和分辨率的位置");
    toast("已清除该来源的任务栏位置记忆");
  }, [persistProfile, resetRecognitionState, toast]);

  const updatePreprocess = useCallback(
    (patch: Partial<OcrPreprocessConfig>) => {
      void persistProfile({
        ...ocrProfileRef.current,
        preprocess: { ...ocrProfileRef.current.preprocess, ...patch },
        updatedAt: Date.now(),
      });
    },
    [persistProfile],
  );

  const clearSamples = useCallback(async () => {
    const ok = await confirm({
      title: "清空样本库",
      okText: "确认清空",
      message: `确认清空 zhuagui_samples/ 中全部 ${samplesStats.count} 张裁剪样本吗？`,
    });
    if (!ok) return;
    await zhuagui.clearSamples();
    setSamplesStats({ count: 0, totalBytes: 0, dir: samplesStats.dir });
    toast("已清空本地样本库");
  }, [confirm, samplesStats.count, samplesStats.dir, toast]);

  const clearLogs = useCallback(async () => {
    const ok = await confirm({
      title: "清空抓鬼日志",
      okText: "确认清空",
      message: `确认清空全部 ${logEntriesRef.current.length} 条抓鬼记录吗？清空后无法恢复（仅清空日志列表，不影响已归档的战斗伤害与回合统计档案）。`,
    });
    if (!ok) return;
    const saved = await persistLog([]);
    if (saved) toast("已清空抓鬼日志");
  }, [confirm, persistLog, toast]);

  const confirmLogEntry = useCallback(
    async (id: string) => {
      const target = logEntriesRef.current.find((e) => e.id === id);
      const next = logEntriesRef.current.map((e) => (e.id === id ? { ...e, outcome: "confirmed" as const } : e));
      const [logOk, battleSync] = await Promise.all([
        persistLog(next),
        target?.battleId
          ? syncBattleAcrossSessions(target.battleId, target.battleSessionId, "confirm")
          : Promise.resolve({ ok: true as const }),
      ]);
      if (logOk && battleSync.ok) {
        toast("已确认该条自动结算记录");
      } else if (logOk && !battleSync.ok) {
        toast(`日志已确认，但关联战斗档案未同步：${battleSync.error ?? "未知原因"}`, "err");
      }
    },
    [persistLog, syncBattleAcrossSessions, toast],
  );

  const deleteLogEntry = useCallback(
    async (id: string) => {
      const target = logEntriesRef.current.find((e) => e.id === id);
      const next = logEntriesRef.current.filter((e) => e.id !== id);
      const [logOk, battleSync] = await Promise.all([
        persistLog(next),
        target?.battleId
          ? syncBattleAcrossSessions(target.battleId, target.battleSessionId, "abort")
          : Promise.resolve({ ok: true as const }),
      ]);
      if (logOk && battleSync.ok) {
        toast("已删除该条日志记录");
      } else if (logOk && !battleSync.ok) {
        toast(`日志已删除，但关联战斗档案未同步：${battleSync.error ?? "未知原因"}`, "err");
      }
    },
    [persistLog, syncBattleAcrossSessions, toast],
  );

  const exportCsv = useCallback(() => {
    const entries = logEntriesRef.current;
    if (entries.length === 0) {
      toast("暂无抓鬼日志可导出", "err");
      return;
    }
    const header = "时间,类型,环数,地图,坐标X,坐标Y,名号,主怪,战斗回合,耗时(秒),来源,结算,状态";
    const escapeCsvCell = (val: string | number | undefined | null): string => {
      const raw = val === undefined || val === null ? "" : String(val);
      const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const rows = entries.map((e) =>
      [
        new Date(e.ts).toLocaleString("zh-CN"),
        e.kind === "small" ? "小鬼" : "大鬼",
        e.round,
        ZHUAGUI_MAPS[e.mapId]?.name ?? e.mapId,
        e.x,
        e.y,
        e.ghostTitle ?? e.ghostName ?? "",
        GHOST_ARCHETYPES[e.archetype]?.name ?? e.archetype,
        e.battleRounds ?? "",
        e.durationSec ?? "",
        e.source,
        e.settleMode ?? "manual",
        isLogEntryUnverified(e) ? "待核" : "已确认",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
    const blob = new Blob([`\uFEFF${header}\n${rows.join("\n")}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `抓鬼日志-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [toast]);

  const toggleFlagMap = useCallback((id: ZhuaguiMapId) => {
    setPrefs((p) => {
      const exists = p.flagMaps.includes(id);
      return { ...p, flagMaps: exists ? p.flagMaps.filter((m) => m !== id) : [...p.flagMaps, id] };
    });
  }, []);

  const toggleMoonMap = useCallback((id: ZhuaguiMapId) => {
    setPrefs((p) => {
      const exists = p.moonMaps.includes(id);
      return { ...p, moonMaps: exists ? p.moonMaps.filter((m) => m !== id) : [...p.moonMaps, id] };
    });
  }, []);

  const getLastFullFrame = useCallback(() => lastFullFrameRef.current, []);

  const captureDiagnosticSnapshot = useCallback(async () => {
    if (!zhuagui.available) {
      toast("抓拍诊断现场仅支持 Windows 桌面端", "err");
      return;
    }
    const frame = lastFullFrameRef.current;
    if (!frame) {
      toast("请先开启实时共享或 Ctrl+V 粘贴一帧画面后再抓拍", "err");
      return;
    }
    const meta = {
      capturedAt: new Date().toISOString(),
      panelStatus,
      activeSmall: smallRef.current,
      activeBig: bigRef.current,
      ocrP95Ms,
      runtimeStatus,
      prefs: {
        autoLocate: prefsRef.current.autoLocate,
        autoSettle: prefsRef.current.autoSettle,
        cropRect: prefsRef.current.cropRect,
        chatRect: prefsRef.current.chatRect,
        gpuEnabled: prefsRef.current.gpuEnabled,
      },
      lastFrameDiag: lastDiagContextRef.current,
    };
    const saved = await saveCropSample("diag_manual", frame, meta);
    if (saved) {
      toast(`已抓拍诊断现场：${saved}`);
    } else {
      toast("抓拍诊断现场失败，请检查数据目录权限", "err");
    }
  }, [ocrP95Ms, panelStatus, runtimeStatus, saveCropSample, toast]);
  captureDiagFnRef.current = captureDiagnosticSnapshot;

  const value = useMemo<ZhuaguiContextValue>(
    () => ({
      prefs,
      updatePrefs,
      smallGhost,
      bigGhost,
      tasks,
      ringAnchor,
      logEntries,
      logSaveError,
      retrySaveLog,
      combatSaveError,
      retrySaveCombatSession,
      roundJournalError,
      retrySaveRoundJournal,
      clearRoundJournalError,
      stats,
      ocrProfile,
      samplesStats,
      templateCount: monsterTemplates.entries.length,
      lastAutoSettled,
      combatBusy,
      hardwareInfo,
      installedModels,
      runtimeStatus,
      downloadProgress,
      downloadingModelId,
      benchmarkResult,
      benchmarkBusy,
      ocrP95Ms,
      perfWarning,
      combatProfiles,
      partyProfileBusy,
      combatSession,
      combatStatsSummary,
      roundStats,
      combatSessionList,
      combatRoundJournal,
      inspectedSession,
      overlayOpen,
      sharing,
      backgroundActive: sharing,
      statusText,
      panelStatus,
      ocrDebug,
      aiBusy,
      hasPanelEvidence,
      hasSavedPanel,
      panelLocked,
      activePanelRect,
      hasLastFullFrame,
      getLastFullFrame,
      captureDiagnosticSnapshot,
      previewCropOcr,
      pendingAliases,
      obsConnected,
      obsClientRef,
      setObsConnected,
      toggleOverlay,
      startNativeCapture,
      startObsCapture,
      startBrowserCapture,
      stopShare,
      markDone,
      decrementCount,
      unlockPanelAutoLocate,
      undoAutoSettle,
      setGhostArchetype,
      applyManualTask,
      saveChatRect,
      runOcrOnDataUrl,
      runAiCalibration: (preview, raw, manual) => runAiCalibration(preview, raw, manual),
      recognizeCombatBossManual,
      clearTemplates,
      refreshHardwareAndModels,
      downloadVisionModel,
      cancelDownloadModel,
      removeVisionModel,
      runVisionBenchmark,
      unloadModelsNow,
      profileCombatPartyManual,
      clearCombatProfiles,
      toggleCombatStats,
      recordObservedCombatEvent,
      previewDemoCombatSession,
      startNewCombatSession,
      loadHistoricalCombatSession,
      deleteHistoricalCombatSession,
      refreshCombatSessionList,
      refreshCombatRoundJournal,
      clearInspectedSession,
      reviewCurrentPanel,
      locateCurrentPanelWithAi,
      saveManualPanelRect,
      confirmAlias,
      dismissAlias,
      requestRelocate,
      forgetPanelLocation,
      updatePreprocess,
      clearSamples,
      clearLogs,
      confirmLogEntry,
      deleteLogEntry,
      exportCsv,
      toggleFlagMap,
      toggleMoonMap,
    }),
    [
      prefs,
      updatePrefs,
      smallGhost,
      bigGhost,
      tasks,
      ringAnchor,
      logEntries,
      logSaveError,
      retrySaveLog,
      combatSaveError,
      retrySaveCombatSession,
      roundJournalError,
      retrySaveRoundJournal,
      clearRoundJournalError,
      stats,
      ocrProfile,
      samplesStats,
      monsterTemplates.entries.length,
      lastAutoSettled,
      combatBusy,
      hardwareInfo,
      installedModels,
      runtimeStatus,
      downloadProgress,
      downloadingModelId,
      benchmarkResult,
      benchmarkBusy,
      ocrP95Ms,
      perfWarning,
      combatProfiles,
      partyProfileBusy,
      combatSession,
      combatStatsSummary,
      roundStats,
      combatSessionList,
      combatRoundJournal,
      inspectedSession,
      overlayOpen,
      sharing,
      statusText,
      panelStatus,
      ocrDebug,
      aiBusy,
      hasPanelEvidence,
      hasSavedPanel,
      panelLocked,
      activePanelRect,
      hasLastFullFrame,
      getLastFullFrame,
      captureDiagnosticSnapshot,
      previewCropOcr,
      pendingAliases,
      obsConnected,
      toggleOverlay,
      startNativeCapture,
      startObsCapture,
      startBrowserCapture,
      stopShare,
      markDone,
      decrementCount,
      unlockPanelAutoLocate,
      undoAutoSettle,
      setGhostArchetype,
      applyManualTask,
      saveChatRect,
      runOcrOnDataUrl,
      runAiCalibration,
      recognizeCombatBossManual,
      clearTemplates,
      refreshHardwareAndModels,
      downloadVisionModel,
      cancelDownloadModel,
      removeVisionModel,
      runVisionBenchmark,
      unloadModelsNow,
      profileCombatPartyManual,
      clearCombatProfiles,
      toggleCombatStats,
      recordObservedCombatEvent,
      previewDemoCombatSession,
      startNewCombatSession,
      loadHistoricalCombatSession,
      deleteHistoricalCombatSession,
      refreshCombatSessionList,
      refreshCombatRoundJournal,
      clearInspectedSession,
      reviewCurrentPanel,
      locateCurrentPanelWithAi,
      saveManualPanelRect,
      confirmAlias,
      dismissAlias,
      requestRelocate,
      forgetPanelLocation,
      updatePreprocess,
      clearSamples,
      clearLogs,
      confirmLogEntry,
      deleteLogEntry,
      exportCsv,
      toggleFlagMap,
      toggleMoonMap,
    ],
  );

  return <ZhuaguiContext.Provider value={value}>{children}</ZhuaguiContext.Provider>;
}

export function useZhuagui(): ZhuaguiContextValue {
  const ctx = useContext(ZhuaguiContext);
  if (!ctx) throw new Error("useZhuagui 必须在 ZhuaguiProvider 内使用");
  return ctx;
}
