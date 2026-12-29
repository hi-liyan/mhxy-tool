import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { cixin, zhuagui, type CixinCaptureSource, type CixinWatcherImage, type ZhuaguiSamplesStats } from "../storage";
import {
  EMPTY_PET_STATS_FILE,
  buildAnonymizedAiBundle,
  computePetBucketSummary,
  extractCombatHitsFromOcrText,
  recordPetHit,
  type DamageType,
  type UnitProfile,
  type ZhuaguiPetStatsFile,
} from "./zhuaguiCombat";
import { CIXIN_EV } from "./cixinSync";
import {
  ObsWsClient,
  loadObsConfig,
  saveObsConfig,
  type ObsConfig,
  type ObsSceneItem,
} from "./obsClient";
import { Modal, Stat, useUi } from "./ui";
import {
  BIG_GHOST_MAPS,
  GHOST_ARCHETYPES,
  GHOST_ARCHETYPE_LIST,
  SMALL_GHOST_MAPS,
  ZHUAGUI_MAPS,
  ZHUAGUI_MAP_LIST,
  getEyeAdvice,
  rankGhostTasks,
  type ActiveGhostTask,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";
import { complete, mergePasses, readRows, TaskTracker, taskKey } from "./zhuaguiPipeline";
import { agrees, comparable, panelKey, PanelSession, scanPanel, validPanel, writePanel, type PanelEvidence } from "./zhuaguiPanel";
import { ZhuaguiMapCanvas } from "./ZhuaguiMapCanvas";
import {
  DEFAULT_OCR_PROFILE,
  decodeFrame,
  applyAiCalibrationToProfile,
  learnFromCorrection,
  markRuleFlagged,
  markRuleVerified,
  normalizeOcrProfile,
  parseAiCalibrationResponse,
  parseGhostOcrTasks,
  parseGhostOcrText,
  preprocessCropForOcr,
  shouldInvokeAiCalibration,
  type ParsedGhostResult,
  type OcrPreprocessConfig,
  type ZhuaguiOcrProfile,
} from "./zhuaguiOcr";
import {
  ZHUAGUI_EV,
  computeEfficiencyTips,
  computeZhuaguiStats,
  formatDuration,
  loadSavedZhuaguiOverlaySize,
  loadZhuaguiPrefs,
  saveZhuaguiPrefs,
  type ZhuaguiLogEntry,
  type ZhuaguiLogFile,
  type ZhuaguiOverlayPayload,
  type ZhuaguiPrefs,
} from "./zhuaguiSync";

const MOON_OPTIONS: ZhuaguiMapId[] = ["dm3", "tg", "jw", "nwsj", "bjlz", "hd1", "qls", "hgs"];

function makeEntryId(): string {
  return `zg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function ZhuaguiTool() {
  const { toast, confirm } = useUi();
  const [prefs, setPrefs] = useState<ZhuaguiPrefs>(() => loadZhuaguiPrefs());
  const [smallGhost, setSmallGhost] = useState<ActiveGhostTask | null>(null);
  const [bigGhost, setBigGhost] = useState<ActiveGhostTask | null>(null);
  const [logEntries, setLogEntries] = useState<ZhuaguiLogEntry[]>([]);
  const [logReady, setLogReady] = useState(false);
  const [ocrProfile, setOcrProfile] = useState<ZhuaguiOcrProfile>(DEFAULT_OCR_PROFILE);
  const [petStats, setPetStats] = useState<ZhuaguiPetStatsFile>(EMPTY_PET_STATS_FILE);
  const [samplesStats, setSamplesStats] = useState<ZhuaguiSamplesStats>({ count: 0, totalBytes: 0, dir: "" });
  const [newUnitName, setNewUnitName] = useState("");
  const [newUnitRole, setNewUnitRole] = useState<"char" | "pet">("pet");
  const [newUnitType, setNewUnitType] = useState<DamageType>("magic");

  // 捕获与悬浮窗状态
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [watching, setWatching] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [statusText, setStatusText] = useState("可选择实时共享、目录监听、Ctrl+V 粘贴或手动录入。");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSources, setPickerSources] = useState<CixinCaptureSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [pickerTab, setPickerTab] = useState<"window" | "obs">("window");
  const [obsConfig, setObsConfig] = useState<ObsConfig>(() => loadObsConfig());
  const [obsScenes, setObsScenes] = useState<ObsSceneItem[]>([]);
  const [obsConnecting, setObsConnecting] = useState(false);
  const [obsConnected, setObsConnected] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [ocrDebug, setOcrDebug] = useState<{ raw: string; preview: string; processed: string; engine: string; ms: number; conf: number; rawMapToken?: string; needAi?: boolean } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [logFilter, setLogFilter] = useState<"all" | "small" | "big">("all");

  // 手动录入表单
  const [formKind, setFormKind] = useState<GhostKind>("small");
  const [formMapId, setFormMapId] = useState<ZhuaguiMapId>("al");
  const [formX, setFormX] = useState("38");
  const [formY, setFormY] = useState("122");
  const [formRound, setFormRound] = useState("1");
  const [formArch, setFormArch] = useState<GhostArchetypeId>("mamian");
  const [formUsedEye, setFormUsedEye] = useState(false);

  const shareTimerRef = useRef<number | null>(null);
  const activeSourceRef = useRef<CixinCaptureSource | null>(null);
  const activeObsSceneRef = useRef<string | null>(null);
  const lastSourceRef = useRef<CixinCaptureSource | null>(null);
  const lastObsSceneRef = useRef<string | null>(null);
  const lastCaptureKindRef = useRef<"window" | "obs" | "watch" | null>(null);
  const obsClientRef = useRef<ObsWsClient | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [panelStatus, setPanelStatus] = useState("等待游戏画面");
  const panelRef = useRef(new PanelSession());
  const tracker = useRef(new TaskTracker());
  const queuedImage = useRef<{ dataUrl: string; source: string } | null>(null);
  const captureSession = useRef(0);
  const resetRecognition = useCallback(() => {
    tracker.current = new TaskTracker();
    panelRef.current = new PanelSession();
    setPanelStatus("等待游戏画面");
    queuedImage.current = null;
    setOcrDebug(null);
  }, []);
  useEffect(resetRecognition, [prefs.cropRect, prefs.autoLocate, ocrProfile.preprocess.mode, ocrProfile.preprocess.scale, resetRecognition]);
  const ocrBusyRef = useRef(false);
  const aiBusyRef = useRef(false);
  const lastAiAtRef = useRef(0);
  const lastEmptySampleAtRef = useRef(0);
  const sampleSeqRef = useRef(0);
  const sessionIdRef = useRef(`zg-${Date.now()}`);
  const combatAssignedRef = useRef<Set<string>>(new Set());
  const logEntriesRef = useRef(logEntries);
  logEntriesRef.current = logEntries;
  const petStatsRef = useRef(petStats);
  petStatsRef.current = petStats;
  const logWriteQueueRef = useRef(Promise.resolve());
  const ocrProfileRef = useRef(ocrProfile);
  ocrProfileRef.current = ocrProfile;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const smallRef = useRef(smallGhost);
  smallRef.current = smallGhost;
  const bigRef = useRef(bigGhost);
  bigRef.current = bigGhost;

  // 1. 启动时加载独立日志 zhuagui_log.json 与 OCR 经验 zhuagui_ocr_profile.json
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const rawLog = await zhuagui.loadLog();
        if (alive && rawLog) {
          const parsed = JSON.parse(rawLog) as Partial<ZhuaguiLogFile>;
          if (Array.isArray(parsed.entries)) {
            setLogEntries(parsed.entries);
          }
        }
        if (alive) setLogReady(true);
      } catch (e) {
        if (alive) toast(`读取抓鬼日志失败（未覆盖原文件）：${String(e)}`, "err");
      }

      try {
        const rawProf = await zhuagui.loadOcrProfile();
        if (alive && rawProf) {
          setOcrProfile(normalizeOcrProfile(JSON.parse(rawProf)));
        }
      } catch (e) {
        if (alive) toast(`读取 OCR 经验文件失败：${String(e)}`, "err");
      }

      try {
        const rawPet = await zhuagui.loadPetStats();
        if (alive && rawPet) {
          const parsedPet = JSON.parse(rawPet) as Partial<ZhuaguiPetStatsFile>;
          if (parsedPet && parsedPet.units && typeof parsedPet.units === "object") {
            setPetStats({ version: 1, units: parsedPet.units });
          }
        }
      } catch (e) {
        if (alive) toast(`读取召唤兽伤害档案失败：${String(e)}`, "err");
      }

      try {
        const ss = await zhuagui.samplesStats();
        if (alive) setSamplesStats(ss);
      } catch {
        // 忽略样本统计失败
      }
    })();
    return () => {
      alive = false;
    };
  }, [toast]);

  // 2. 保存偏好设置
  useEffect(() => {
    saveZhuaguiPrefs(prefs);
  }, [prefs]);

  const persistLog = useCallback(
    (entries: ZhuaguiLogEntry[]): Promise<boolean> => {
      logEntriesRef.current = entries;
      setLogEntries(entries);
      if (!logReady) return Promise.resolve(false);
      const task = logWriteQueueRef.current.then(async () => {
        try {
          const file: ZhuaguiLogFile = { version: 1, entries: logEntriesRef.current };
          await zhuagui.saveLog(JSON.stringify(file));
        } catch (e) {
          toast(`保存抓鬼日志失败：${String(e)}`, "err");
        }
      });
      logWriteQueueRef.current = task;
      return task.then(() => true);
    },
    [logReady, toast],
  );

  const persistPetStats = useCallback(
    async (next: ZhuaguiPetStatsFile) => {
      petStatsRef.current = next;
      setPetStats(next);
      try {
        await zhuagui.savePetStats(JSON.stringify(next));
      } catch (e) {
        toast(`保存召唤兽档案失败：${String(e)}`, "err");
      }
    },
    [toast],
  );

  const persistProfile = useCallback(
    async (next: ZhuaguiOcrProfile) => {
      setOcrProfile(next);
      try {
        await zhuagui.saveOcrProfile(JSON.stringify(next, null, 2));
      } catch (e) {
        toast(`保存 OCR 经验失败：${String(e)}`, "err");
      }
    },
    [toast],
  );

  /** 追加一条全量事件到 zhuagui_events.jsonl（不阻塞主流程） */
  const emitEvent = useCallback((event: string, payload: Record<string, unknown>, scene: "map" | "combat" | "unknown" = "map") => {
    void zhuagui
      .appendEvent({
        ts: Date.now(),
        sessionId: sessionIdRef.current,
        event,
        scene,
        profileSnap: ocrProfileRef.current.preprocess,
        payload,
      })
      .catch(() => {});
  }, []);

  /** 按需保存裁剪小图样本到 zhuagui_samples/（默认上限 500 张 / 100 MB） */
  const saveCropSample = useCallback(
    async (tag: string, dataUrl: string, meta: Record<string, unknown>) => {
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
    },
    [],
  );

  // 3. 统计与动态效率建议
  const stats = useMemo(() => computeZhuaguiStats(logEntries), [logEntries]);
  const tips = useMemo(() => computeEfficiencyTips(logEntries, prefs.moonMaps), [logEntries, prefs.moonMaps]);
  const ranked = useMemo(
    () => rankGhostTasks(smallGhost, bigGhost, prefs.moonMaps),
    [smallGhost, bigGhost, prefs.moonMaps],
  );

  // 4. 推送状态到独立悬浮窗 zhuagui-pad
  const pushOverlay = useCallback(
    (override?: Partial<ZhuaguiOverlayPayload>) => {
      if (!zhuagui.available) return;
      const payload: ZhuaguiOverlayPayload = {
        smallGhost,
        bigGhost,
        moonMaps: prefs.moonMaps,
        watching,
        sharing,
        canToggleCapture: Boolean(
          activeSourceRef.current ||
            activeObsSceneRef.current ||
            lastSourceRef.current ||
            lastObsSceneRef.current ||
            mediaStreamRef.current ||
            prefs.watchDirs.length > 0,
        ),
        hourCount: stats.hourCount,
        hourEyes: stats.hourEyes,
        lastEntry: logEntries[0] ?? null,
        statusText,
        petStats,
        ...override,
      };
      void emitTo("zhuagui-pad", ZHUAGUI_EV.stateUpdated, payload).catch(() => {});
    },
    [smallGhost, bigGhost, prefs.moonMaps, prefs.watchDirs.length, watching, sharing, stats.hourCount, stats.hourEyes, logEntries, statusText, petStats],
  );

  useEffect(() => {
    pushOverlay();
  }, [pushOverlay]);

  // 5. 核心操作：标记开眼 / 标记已抓 / 写入日志
  const handleMarkEye = useCallback(
    (kind: GhostKind) => {
      tracker.current.revision++;
      const setter = kind === "small" ? setSmallGhost : setBigGhost;
      setter((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          usedEye: true,
          hintX: prev.hintX ?? prev.x,
          hintY: prev.hintY ?? prev.y,
        };
      });
      toast(`已将${kind === "small" ? "小鬼" : "大鬼"}标记为已开眼`);
    },
    [toast],
  );

  const handleMarkDone = useCallback(
    (kind: GhostKind) => {
      const current = kind === "small" ? smallRef.current : bigRef.current;
      if (!current) return;
      tracker.current.revision++;
      tracker.current.dismissed.add(taskKey(current));
      const durationSec = Math.max(1, Math.round((Date.now() - current.acceptedAt) / 1000));
      const entry: ZhuaguiLogEntry = {
        id: makeEntryId(),
        ts: Date.now(),
        kind: current.kind,
        round: current.round,
        mapId: current.mapId,
        x: current.x,
        y: current.y,
        hintX: current.hintX,
        hintY: current.hintY,
        usedEye: current.usedEye,
        archetype: current.archetype,
        durationSec,
        source: current.source,
      };
      if (kind === "small") setSmallGhost(null);
      else setBigGhost(null);
      combatAssignedRef.current.clear();
      const nextLogs = [entry, ...logEntriesRef.current].slice(0, 2000);
      void persistLog(nextLogs).then((persisted) => {
        if (persisted) {
          toast(`已记录：${ZHUAGUI_MAPS[current.mapId].name}（${formatDuration(durationSec)}）`);
        } else {
          toast(`日志尚未就绪，仅本次展示未落盘：${ZHUAGUI_MAPS[current.mapId].name}`, "err");
        }
      });
      setStatusText(`已记录 ${kind === "small" ? "小鬼" : "大鬼"} · ${ZHUAGUI_MAPS[current.mapId].name}`);
    },
    [persistLog, toast],
  );

  // 本地和 AI 共用提交入口，保留人工修正和开眼前的提示坐标。
  const applyParsedTask = useCallback((parsed: ParsedGhostResult, source: "ocr" | "ai", manual = false) => {
    const { kind, mapId, x, y } = parsed;
    if (!kind || !mapId || x === null || y === null || !complete(parsed)) return false;
    const ref = kind === "small" ? smallRef : bigRef;
    const prev = ref.current;
    if (!manual && (prev?.source === "manual" || tracker.current.dismissed.has(taskKey(parsed)))) return false;
    const same = prev?.mapId === mapId && (parsed.round === null || parsed.round === prev.round);
    const usedEye = parsed.usedEye || !!(same && prev.usedEye);
    const archetype = parsed.archetype !== "unknown" ? parsed.archetype : same ? prev.archetype : "unknown";
    const round = parsed.round ?? (same ? prev.round : 1);
    if (same && prev.x === x && prev.y === y && prev.usedEye === usedEye && prev.archetype === archetype && prev.round === round) return false;
    const task: ActiveGhostTask = {
      kind, mapId, x, y, usedEye, archetype, round, source,
      acceptedAt: same ? prev.acceptedAt : Date.now(),
      hintX: same && usedEye ? prev.hintX ?? prev.x : undefined,
      hintY: same && usedEye ? prev.hintY ?? prev.y : undefined,
      rawText: parsed.rawText,
    };
    ref.current = task;
    if (kind === "small") setSmallGhost(task);
    else setBigGhost(task);
    setStatusText(`已识别：${ZHUAGUI_MAPS[mapId].name}（${x}, ${y}）`);
    return true;
  }, []);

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
        if (tracker.current !== session || session.revision !== revision || (!manual && !prefsRef.current.aiAssistEnabled)) return;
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
        const updated = parsed.tasks.filter(t => {
          if (!manual && local.some(item => item.kind === t.kind && complete(item) &&
              !shouldInvokeAiCalibration(item, ocrProfileRef.current))) return false;
          return applyParsedTask({ ...t, rawText }, "ai", manual);
        });
        session.resolveAi();
        if (!updated.length) {
          if (manual) toast("AI 结果与当前任务一致");
          return;
        }
        const candidate = updated.find(t => t.rawMapToken)?.rawMapToken;
        setOcrDebug(prev => prev && prev.preview === previewDataUrl
          ? { ...prev, rawMapToken: candidate ?? prev.rawMapToken } : prev);
        const nextProf = applyAiCalibrationToProfile(ocrProfileRef.current, { tasks: updated });
        if (nextProf !== ocrProfileRef.current) void persistProfile(nextProf);
        const sampleFile =
          prefsRef.current.autoSaveSamples && zhuagui.available
            ? await saveCropSample("ai_ok", previewDataUrl, {
                rawText,
                tasks: parsed.tasks,
                manual,
              })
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

  const reviewPanel = useCallback(async (evidence: PanelEvidence, manual: boolean) => {
    const panel = panelRef.current;
    const generation = panel.generation;
    const session = tracker.current;
    const revision = session.revision;
    const current = () => panel === panelRef.current && panel.generation === generation &&
      session === tracker.current && session.revision === revision &&
      (manual || prefsRef.current.verifyPanelWithAi);
    if (!comparable(evidence.tasks)) {
      if (manual) toast("本地尚未读全标题、地图和坐标，请先重新定位或在预览下方校准任务", "err");
      return;
    }
    if (aiBusyRef.current || !validPanel(evidence.rect)) {
      if (manual) toast("请等待 AI 空闲，或缩小任务栏范围后再校准", "err");
      return;
    }
    if (manual) {
      const ok = await confirm({
        title: "AI 校准任务栏位置",
        message: "将最近预览中的任务栏裁剪图发送给已配置的 AI。只有标题、地图和坐标完整且双方一致，才会保存位置。不会修改当前任务。",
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
      setPanelStatus("AI 与本地识别一致，已记住任务栏位置");
    } catch (e) {
      if (current()) setPanelStatus(`AI 位置校准失败，继续本地识别：${String(e)}`);
    } finally {
      if (panel === panelRef.current && !current()) setPanelStatus("画面或设置已变化，已忽略旧校准");
      aiBusyRef.current = false;
      setAiBusy(false);
    }
  }, [confirm, toast]);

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
      const session = tracker.current;
      if (!fromLive) session.revision++;
      const revision = session.revision;
      const stale = () => tracker.current !== session || session.revision !== revision;
      const profile = ocrProfileRef.current;
      const started = Date.now();
      try {
        const img = await decodeFrame(dataUrl);
        const native = activeSourceRef.current;
        const sourceId = fromLive ? (native ? native.kind + ":" + native.title : "obs:" + activeObsSceneRef.current) : source;
        const key = await panelKey(sourceId, img);
        if (stale()) return;
        const prefs = prefsRef.current;
        const panel = panelRef.current;
        if (key !== panel.key) {
          panel.begin(key, prefs.autoLocate);
          setPanelStatus(!prefs.autoLocate ? "手动裁剪" : panel.verified ? "正在复查已保存的位置" : "本地搜索任务栏");
        }
        if (prefs.autoLocate && (!panel.rect || panel.misses >= 3 || panel.rescan) && (!fromLive || started >= panel.nextScan)) {
          panel.nextScan = started + 8000;
          const found = await scanPanel(img, zhuagui.recognize).catch(() => null);
          if (stale()) return;
          panel.generation++;
          panel.evidence = undefined;
          panel.rect = found ?? undefined;
          panel.verified = false;
          panel.rescan = false;
          panel.misses = 0;
          setPanelStatus(found ? "PaddleOCR 已定位，正在核对任务" : "未定位到任务栏，暂用手动范围");
        }
        const rect = panel.rect ?? prefs.cropRect;
        const { original, signature, previewDataUrl } = preprocessCropForOcr(img, rect, profile.preprocess);
        if (stale() || (fromLive && panel.evidence && session.skip(signature, started))) return;
        let engine = "PP-OCRv6 Small";
        let hasBoxes = false;
        const pass = async (png: string) => {
          const payload = png.slice(png.indexOf(",") + 1);
          try {
            const regions = await zhuagui.recognize(payload);
            hasBoxes ||= regions.length >= 2;
            return readRows(regions.filter(r => r.confidence >= 0.45));
          } catch (error) {
            engine = "Windows OCR（备用）";
            emitEvent("ocr_fallback", { error: String(error) });
            return cixin.ocrHud(payload);
          }
        };
        let text = await pass(original);
        if (stale()) return;
        let multiTasks = parseGhostOcrTasks(text, profile);
        const needsHelp = (t: ParsedGhostResult) => !complete(t) || shouldInvokeAiCalibration(t, profile);
        if (original !== previewDataUrl && (!multiTasks.length || multiTasks.some(needsHelp))) {
          const enhanced = await pass(previewDataUrl);
          if (stale()) return;
          const more = parseGhostOcrTasks(enhanced, profile);
          if (!text || more.filter(complete).length > multiTasks.filter(complete).length) text = enhanced;
          multiTasks = mergePasses(multiTasks, more);
        }
        const primary = multiTasks[0] ?? parseGhostOcrText(text, profile);
        const needAi = !multiTasks.length || multiTasks.some(needsHelp);
        const ocrMs = Date.now() - started;
        const { ready, waiting, retryAi } = session.observe(multiTasks, signature, fromLive, Date.now());
        const evidence = { key, rect, tasks: engine === "PP-OCRv6 Small" ? multiTasks : [], preview: original };
        const stable = panel.observe(evidence, fromLive);
        if (panel.misses >= 3 && prefs.autoLocate) {
          setPanelStatus("未读到完整任务，将重新定位");
        } else if (stable && panel.verified) {
          setPanelStatus("已复用核对过的任务栏位置");
        } else if (stable && panel.rect && !aiBusyRef.current && started >= panel.nextReview) {
          setPanelStatus("本地已定位，尚未保存");
          if (prefs.autoLocate && prefsRef.current.verifyPanelWithAi) void reviewPanel(evidence, false);
        }
        setOcrDebug({ raw: text, preview: original, processed: previewDataUrl, engine, ms: ocrMs,
          conf: primary.confidence, rawMapToken: primary.rawMapToken, needAi });
        const updated = ready.filter(t => applyParsedTask(t, "ocr"));
        if (updated.length) emitEvent("task_applied", { taskCount: updated.length });
        const missing = multiTasks.filter(t => !complete(t)).map(t =>
          !t.kind ? "缺少任务标题" : (t.kind === "big" ? "大鬼" : "小鬼") +
            (!t.mapId ? "缺少地图" : t.x === null ? "缺少坐标" : "需复核"));
        const status = missing.join("、") || (!multiTasks.length ? (text ? "未找到抓鬼任务" : "未读到文字，请检查裁剪范围") : "");
        if (status) setStatusText(status + (fromLive ? "，自动重试中" : ""));
        else if (waiting) setStatusText("已读到任务，正在复核下一帧");
        else if (!updated.length && ready.length) setStatusText("任务栏已复核，保留当前任务");
        emitEvent("ocr_attempt", { engine, ocrMs, taskCount: ready.length, waiting, missing, needAi,
          nextMs: session.delay, confidence: primary.confidence });
        if (prefsRef.current.autoSaveSamples && (updated.length || (needAi && started - lastEmptySampleAtRef.current >= 10000))) {
          if (needAi) lastEmptySampleAtRef.current = started;
          void saveCropSample(updated.length ? "task_ok" : text ? "ocr_low" : "ocr_empty", original,
            { rawText: text, tasks: multiTasks, engine, preprocess: profile.preprocess });
        }
        // 战斗伤害采集管线（按精确率优先 + 4 道防串台硬防线）
        if (prefsRef.current.combatCaptureEnabled && prefsRef.current.unitProfiles.length > 0 && text.trim()) {
          const combatRes = extractCombatHitsFromOcrText(text, prefsRef.current.unitProfiles, combatAssignedRef.current);
          if (combatRes.isCombatFrame) {
            if (combatRes.round === 1) combatAssignedRef.current.clear();
            const activeArch = smallRef.current?.archetype ?? bigRef.current?.archetype ?? "unknown";
            let nextPetFile = petStatsRef.current;
            let petChanged = false;
            for (const hit of combatRes.accepted) {
              const res = recordPetHit(nextPetFile, {
                petId: hit.unitId,
                displayName: hit.displayName,
                role: hit.role,
                damageType: hit.damageType,
                archetypeKey: activeArch,
                damage: hit.damage,
                isCrit: hit.isCrit,
                isMiss: hit.isMiss,
              });
              nextPetFile = res.file;
              petChanged = true;
              emitEvent(
                res.droppedAsOutlier ? "outlier_dropped" : "combat_damage_hit",
                {
                  unitId: hit.unitId,
                  damage: hit.damage,
                  isCrit: hit.isCrit,
                  isMiss: hit.isMiss,
                  score: hit.score,
                  archetype: activeArch,
                  rawLine: hit.rawLine,
                },
                "combat",
              );
            }
            for (const rej of combatRes.rejected) {
              emitEvent(
                "combat_hit_rejected",
                {
                  reason: rej.reason,
                  topScore: rej.topScore,
                  margin: rej.margin,
                  rawLine: rej.rawLine,
                },
                "combat",
              );
            }
            if (petChanged) {
              void persistPetStats(nextPetFile);
            }
          }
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
    [applyParsedTask, emitEvent, persistPetStats, reviewPanel, runAiCalibration, saveCropSample],
  );

  // 7. 实时共享（桌面端复用 cixin_capture；浏览器降级 getDisplayMedia）
  const stopShare = useCallback((silent = false) => {
    captureSession.current++;
    resetRecognition();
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
    setSharing(false);
    if (!silent) setStatusText("已停止实时共享。");
  }, [resetRecognition]);

  const captureOneFrame = useCallback(async function capture() {
    const epoch = captureSession.current;
    const session = tracker.current;
    try {
      const obsScene = activeObsSceneRef.current;
      const obsClient = obsClientRef.current;
      if (obsScene && obsClient) {
        if (!obsClient.isOpen) {
          stopShare(true);
          setObsConnected(false);
          setStatusText("OBS WebSocket 已断开。");
          toast("OBS WebSocket 已断开", "err");
          return;
        }
        const dataUrl = await obsClient.getSourceScreenshot(obsScene);
        if (session !== tracker.current) return;
        await runOcrOnDataUrl(dataUrl, true);
        return;
      }
      const native = activeSourceRef.current;
      if (native && cixin.available) {
        const frame = await cixin.captureFrame(native.id);
        if (session !== tracker.current) return;
        await runOcrOnDataUrl(`data:${frame.mime};base64,${frame.dataBase64}`, true);
        return;
      }
      const video = videoRef.current;
      if (video && video.videoWidth > 0 && video.videoHeight > 0) {
        const cvs = document.createElement("canvas");
        cvs.width = video.videoWidth;
        cvs.height = video.videoHeight;
        const ctx = cvs.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0);
        await runOcrOnDataUrl(cvs.toDataURL("image/png"), true);
      }
    } catch (error) {
      if (session !== tracker.current) return;
      session.observe([], "", true, Date.now());
      setStatusText(`截图失败，正在重试：${String(error)}`);
      emitEvent("capture_error", { error: String(error) });
    } finally {
      if (epoch === captureSession.current) {
        shareTimerRef.current = window.setTimeout(() => void capture(), tracker.current.delay);
      }
    }
  }, [emitEvent, runOcrOnDataUrl, stopShare, toast]);

  const startNativeCapture = useCallback(
    (source: CixinCaptureSource) => {
      stopShare(true);
      activeSourceRef.current = source;
      lastSourceRef.current = source;
      lastCaptureKindRef.current = "window";
      setSharing(true);
      setPickerOpen(false);
      setStatusText(`实时共享中：${source.title}`);
      void captureOneFrame();
    },
    [captureOneFrame, stopShare],
  );

  const handleOpenSharePicker = useCallback(async () => {
    if (sharing) {
      stopShare();
      return;
    }
    if (!cixin.available) {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        toast("当前环境不支持屏幕共享，请使用手动录入或 Ctrl+V 粘贴。", "err");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        const video = videoRef.current ?? document.createElement("video");
        videoRef.current = video;
        video.srcObject = stream;
        await video.play();
        mediaStreamRef.current = stream;
        stream.getVideoTracks()[0]?.addEventListener("ended", () => stopShare());
        setSharing(true);
        setStatusText("浏览器仅预览，自动识别请使用 Windows 桌面端");
        void captureOneFrame();
      } catch {
        toast("已取消屏幕共享", "err");
      }
      return;
    }
    setPickerOpen(true);
    setPickerTab("window");
    setLoadingSources(true);
    try {
      const list = await cixin.listCaptureSources();
      setPickerSources(list);
    } catch (e) {
      toast(`获取窗口列表失败：${String(e)}`, "err");
    } finally {
      setLoadingSources(false);
    }
  }, [captureOneFrame, sharing, stopShare, toast]);

  async function handleConnectObs() {
    setObsConnecting(true);
    try {
      obsClientRef.current?.close();
      const client = await ObsWsClient.connect(obsConfig.url, obsConfig.password);
      obsClientRef.current = client;
      saveObsConfig(obsConfig);
      setObsConnected(true);
      const scenes = await client.listScenesWithThumbs();
      setObsScenes(scenes);
      toast(`已连接 OBS（发现 ${scenes.length} 个场景）`);
    } catch (e) {
      setObsConnected(false);
      toast(e instanceof Error ? e.message : `连接 OBS 失败：${String(e)}`, "err");
    } finally {
      setObsConnecting(false);
    }
  }

  const startObsCapture = useCallback(
    (sceneName: string) => {
      stopShare(true);
      activeObsSceneRef.current = sceneName;
      lastObsSceneRef.current = sceneName;
      lastCaptureKindRef.current = "obs";
      setSharing(true);
      setPickerOpen(false);
      setStatusText(`OBS 实时共享中：${sceneName}`);
      void captureOneFrame();
    },
    [captureOneFrame, stopShare],
  );

  // 8. 截图目录监听（复用 cixin_watcher）
  const toggleWatchDirs = useCallback(async () => {
    if (!cixin.available) {
      toast("截图目录监听仅桌面端可用，请使用实时共享或手动录入。", "err");
      return;
    }
    if (watching) {
      await cixin.stopWatch().catch(() => {});
      setWatching(false);
      setStatusText("已停止截图目录监听。");
      return;
    }
    let dirs = prefs.watchDirs;
    if (dirs.length === 0) {
      const picked = await cixin.pickDir();
      if (!picked) return;
      const resolved = await cixin.resolveDirs(picked);
      dirs = resolved;
      setPrefs((p) => ({ ...p, watchDirs: resolved }));
    }
    try {
      await cixin.startWatch(dirs);
      lastCaptureKindRef.current = "watch";
      setWatching(true);
      setStatusText(`监听截图目录中：${dirs.join("、")}`);
    } catch (e) {
      toast(`启动目录监听失败：${String(e)}`, "err");
    }
  }, [prefs.watchDirs, toast, watching]);

  useEffect(() => {
    if (!cixin.available) return;
    const unImg = listen<CixinWatcherImage>(CIXIN_EV.watcherImage, (ev) => {
      if (!watching) return;
      void runOcrOnDataUrl(`data:${ev.payload.mime};base64,${ev.payload.dataBase64}`, false, "目录截图");
    });
    return () => {
      void unImg.then((fn) => fn());
    };
  }, [runOcrOnDataUrl, watching]);

  // 9. 剪贴板 Ctrl+V 粘贴截图识别
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") {
              void runOcrOnDataUrl(reader.result, false, "粘贴截图");
            }
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [runOcrOnDataUrl]);

  // 10. 悬浮窗双向事件监听
  useEffect(() => {
    if (!zhuagui.available) return;
    const unReady = listen(ZHUAGUI_EV.overlayReady, () => pushOverlay());
    const unEye = listen<GhostKind>(ZHUAGUI_EV.markEye, (ev) => handleMarkEye(ev.payload));
    const unDone = listen<GhostKind>(ZHUAGUI_EV.markDone, (ev) => handleMarkDone(ev.payload));
    const unToggle = listen(ZHUAGUI_EV.toggleCapture, () => {
      if (sharing) {
        stopShare();
      } else if (watching) {
        void toggleWatchDirs();
      } else if (lastCaptureKindRef.current === "obs" && lastObsSceneRef.current && obsClientRef.current?.isOpen) {
        startObsCapture(lastObsSceneRef.current);
      } else if (lastCaptureKindRef.current === "window" && lastSourceRef.current) {
        startNativeCapture(lastSourceRef.current);
      } else if (prefsRef.current.watchDirs.length > 0) {
        void toggleWatchDirs();
      }
    });
    const unClosed = listen(ZHUAGUI_EV.overlayClosed, () => setOverlayOpen(false));
    return () => {
      void unReady.then((fn) => fn());
      void unEye.then((fn) => fn());
      void unDone.then((fn) => fn());
      void unToggle.then((fn) => fn());
      void unClosed.then((fn) => fn());
    };
  }, [handleMarkDone, handleMarkEye, pushOverlay, sharing, startNativeCapture, startObsCapture, stopShare, toggleWatchDirs, watching]);

  useEffect(() => {
    return () => {
      stopShare(true);
      obsClientRef.current?.close();
      obsClientRef.current = null;
    };
  }, [stopShare]);

  // 11. 悬浮窗开关
  async function handleToggleOverlay() {
    if (!zhuagui.available) {
      toast("独立悬浮窗仅桌面端可用，浏览器预览可在主窗查看同款布局。", "err");
      return;
    }
    if (overlayOpen) {
      await zhuagui.closeOverlay();
      setOverlayOpen(false);
    } else {
      const size = loadSavedZhuaguiOverlaySize();
      await zhuagui.openOverlay(size);
      setOverlayOpen(true);
    }
  }

  // 12. 手动录入/修正（并把地名修正沉淀进本地 zhuagui_ocr_profile.json）
  function handleApplyManual() {
    tracker.current.revision++;
    const map = ZHUAGUI_MAPS[formMapId];
    const x = Math.max(0, Math.min(map.width, Math.round(Number(formX) || 0)));
    const y = Math.max(0, Math.min(map.height, Math.round(Number(formY) || 0)));
    const round = Math.max(1, Math.min(10, Math.round(Number(formRound) || 1)));

    const prev = formKind === "small" ? smallGhost : bigGhost;
    const task: ActiveGhostTask = {
      kind: formKind,
      mapId: formMapId,
      x,
      y,
      usedEye: formUsedEye,
      archetype: formArch,
      round,
      acceptedAt: prev && prev.mapId === formMapId ? prev.acceptedAt : Date.now(),
      hintX: formUsedEye ? prev?.hintX ?? prev?.x : undefined,
      hintY: formUsedEye ? prev?.hintY ?? prev?.y : undefined,
      source: "manual",
    };
    if (formKind === "small") setSmallGhost(task);
    else setBigGhost(task);

    // 若刚做过低置信度 OCR，顺便沉淀错字别名
    if (ocrDebug && ocrDebug.raw && ocrDebug.conf < 0.85) {
      const parsed = parseGhostOcrText(ocrDebug.raw, ocrProfile);
      if (parsed.rawMapToken && parsed.rawMapToken !== map.name) {
        const nextProf = learnFromCorrection(ocrProfile, {
          rawMapToken: parsed.rawMapToken,
          correctedMapId: formMapId,
          rawText: ocrDebug.raw,
        });
        if (nextProf.learnedCount > ocrProfile.learnedCount) {
          void persistProfile(nextProf);
          toast(`已更新任务并沉淀别名「${parsed.rawMapToken} → ${map.name}」`);
          return;
        }
      }
    }
    toast(`已更新${formKind === "small" ? "小鬼" : "大鬼"}：${map.name}(${x}, ${y})`);
  }

  function handleExportCsv() {
    if (logEntries.length === 0) {
      toast("暂无抓鬼日志可导出", "err");
      return;
    }
    const header = "时间,类型,环数,地图,坐标X,坐标Y,已开眼,鬼种,耗时(秒),来源";
    const rows = logEntries.map((e) =>
      [
        new Date(e.ts).toLocaleString("zh-CN"),
        e.kind === "small" ? "小鬼" : "大鬼",
        e.round,
        ZHUAGUI_MAPS[e.mapId]?.name ?? e.mapId,
        e.x,
        e.y,
        e.usedEye ? "是" : "否",
        GHOST_ARCHETYPES[e.archetype]?.name ?? e.archetype,
        e.durationSec ?? "",
        e.source,
      ].join(","),
    );
    const blob = new Blob([`\uFEFF${header}\n${rows.join("\n")}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `抓鬼日志-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleExportAiBundle() {
    const bundle = buildAnonymizedAiBundle({
      logCount: logEntries.length,
      recentLogs: logEntries.map((e) => ({
        ts: e.ts,
        kind: e.kind,
        round: e.round,
        mapId: e.mapId,
        usedEye: e.usedEye,
        archetype: e.archetype,
        durationSec: e.durationSec,
        source: e.source,
      })),
      ocrProfile: ocrProfile as unknown as Record<string, unknown>,
      petStats,
    });
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `抓鬼AI分析包-脱敏-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast("已导出脱敏 AI 分析包");
  }

  async function handleClearSamples() {
    const ok = await confirm({
      title: "清空样本库",
      okText: "确认清空",
      message: `确认清空 zhuagui_samples/ 中全部 ${samplesStats.count} 张裁剪样本吗？`,
    });
    if (!ok) return;
    await zhuagui.clearSamples();
    setSamplesStats({ count: 0, totalBytes: 0, dir: samplesStats.dir });
    toast("已清空本地样本库");
  }

  async function handleClearLog() {
    const ok = await confirm({
      title: "清空抓鬼日志",
      okText: "确认清空",
      message: `确认清空全部 ${logEntries.length} 条抓鬼记录吗？清空后无法恢复。`,
    });
    if (!ok) return;
    await persistLog([]);
    toast("已清空抓鬼日志");
  }

  function toggleMoonMap(id: ZhuaguiMapId) {
    setPrefs((p) => {
      const exists = p.moonMaps.includes(id);
      return { ...p, moonMaps: exists ? p.moonMaps.filter((m) => m !== id) : [...p.moonMaps, id] };
    });
  }

  function updatePreprocess(patch: Partial<OcrPreprocessConfig>) {
    void persistProfile({
      ...ocrProfile,
      preprocess: { ...ocrProfile.preprocess, ...patch },
      updatedAt: Date.now(),
    });
  }

  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return logEntries;
    return logEntries.filter((e) => e.kind === logFilter);
  }, [logEntries, logFilter]);

  const formMapOptions = formKind === "small" ? SMALL_GHOST_MAPS : BIG_GHOST_MAPS;

  return (
    <div className="zg-root" data-tauri-drag-region="false">
      {/* 顶部工具栏 */}
      <div className="zg-toolbar">
        <button type="button" className={`btn ${overlayOpen ? "primary" : ""}`} onClick={() => void handleToggleOverlay()}>
          {overlayOpen ? "关闭悬浮窗" : "开启悬浮窗"}
        </button>
        <button type="button" className={`btn ${sharing ? "primary" : ""}`} onClick={() => void handleOpenSharePicker()}>
          {sharing ? "停止实时共享" : "实时共享"}
        </button>
        <button type="button" className={`btn ${watching ? "primary" : ""}`} onClick={() => void toggleWatchDirs()}>
          {watching ? "停止目录监听" : "目录监听"}
        </button>
        <button type="button" className="btn" onClick={() => setShowSettings((v) => !v)}>
          {showSettings ? "收起设置" : "月光 / OCR设置"}
        </button>
        <span className="zg-status-line">{statusText}</span>
      </div>

      <div className="zg-toolbar" aria-label="任务栏定位">
        <label className="zg-check">
          <input type="checkbox" checked={prefs.autoLocate}
            onChange={e => setPrefs(p => ({ ...p, autoLocate: e.target.checked }))} />
          自动定位任务栏
        </label>
        <label className="zg-check" title="仅发送候选裁剪图给已配置的 AI，双方结果一致才保存范围">
          <input type="checkbox" checked={prefs.verifyPanelWithAi} disabled={!prefs.autoLocate}
            onChange={e => setPrefs(p => ({ ...p, verifyPanelWithAi: e.target.checked }))} />
          自动发送裁剪图给 AI 复核
        </label>
        <button type="button" className="btn sm" disabled={!prefs.autoLocate || !sharing}
          onClick={() => {
            const key = panelRef.current.key;
            resetRecognition();
            panelRef.current.begin(key, false);
            setPanelStatus("下一帧重新定位");
          }}>重新定位</button>
        <button type="button" className="btn sm" disabled={aiBusy || !ocrDebug}
          onClick={() => {
            const evidence = panelRef.current.evidence;
            if (evidence) void reviewPanel(evidence, true);
          }}>AI 校准位置</button>
        <span className="zg-status-line" role="status">{panelStatus}</span>
      </div>

      {/* 可折叠设置：月光定点 + OCR 预处理与经验沉淀 */}
      {showSettings && (
        <div className="card zg-settings">
          <div className="zg-settings-row">
            <span className="zg-settings-label">月光宝匣定点：</span>
            <div className="zg-chip-group">
              {MOON_OPTIONS.map((id) => {
                const on = prefs.moonMaps.includes(id);
                return (
                  <button key={id} type="button" className={`zg-chip ${on ? "on" : ""}`} onClick={() => toggleMoonMap(id)}>
                    {ZHUAGUI_MAPS[id].name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">原图识别失败后增强：</span>
            <div className="zg-inline-controls">
              <select
                value={ocrProfile.preprocess.mode}
                onChange={(e) => updatePreprocess({ mode: e.target.value as OcrPreprocessConfig["mode"] })}
              >
                <option value="contrast">对比度增强</option>
                <option value="yellow_text">任务栏亮黄字提取</option>
                <option value="raw">原图直识</option>
              </select>
              <select
                value={ocrProfile.preprocess.scale}
                onChange={(e) => updatePreprocess({ scale: Number(e.target.value) as 1 | 2 | 3 })}
              >
                <option value={1}>1× 缩放</option>
                <option value={2}>2× 放大</option>
                <option value={3}>3× 放大</option>
              </select>
              <label className="zg-check">
                <input
                  type="checkbox"
                  checked={prefs.aiAssistEnabled}
                  onChange={(e) => setPrefs((p) => ({ ...p, aiAssistEnabled: e.target.checked }))}
                />
                <span>本地识别不完整时自动发送任务栏裁剪图和文字给 AI 校准</span>
              </label>
              <span className="muted">
                已沉淀 {ocrProfile.learnedCount} · 确认准确 {ocrProfile.verifiedCount} · 待重校 {ocrProfile.flaggedCount}
              </span>
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">参数微调：</span>
            <div className="zg-sliders">
              <label className="zg-slider-item">
                <span>阈值 {ocrProfile.preprocess.threshold}</span>
                <input
                  type="range"
                  min={60}
                  max={245}
                  step={5}
                  value={ocrProfile.preprocess.threshold}
                  onChange={(e) => updatePreprocess({ threshold: Number(e.target.value) })}
                />
              </label>
              <label className="zg-slider-item">
                <span>对比度 {ocrProfile.preprocess.contrast.toFixed(2)}</span>
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.05}
                  value={ocrProfile.preprocess.contrast}
                  onChange={(e) => updatePreprocess({ contrast: Number(e.target.value) })}
                />
              </label>
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">位置记忆：</span>
            <div className="zg-chip-group">
              <span className="muted">按来源和分辨率保存 AI 复核通过的范围。关闭自动定位可固定使用手动框。</span>
              <button type="button" className="btn sm" disabled={!ocrDebug}
                onClick={() => {
                  const key = panelRef.current.key;
                  if (!writePanel(key)) return toast("清除位置失败", "err");
                  resetRecognition();
                  setPanelStatus("已清除该来源和分辨率的位置");
                }}>忘记此位置</button>
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">手动备用框：</span>
            <div className="zg-crop-box">
              <div className="zg-chip-group">
                <button
                  type="button"
                  className="zg-chip"
                  onClick={() => setPrefs((p) => ({ ...p, cropRect: { x: 0.72, y: 0.16, w: 0.27, h: 0.34 } }))}
                >
                  右上默认
                </button>
                <button
                  type="button"
                  className="zg-chip"
                  onClick={() => setPrefs((p) => ({ ...p, cropRect: { x: 0.01, y: 0.16, w: 0.27, h: 0.38 } }))}
                >
                  左侧任务栏
                </button>
                <button
                  type="button"
                  className="zg-chip"
                  onClick={() => setPrefs((p) => ({ ...p, cropRect: { x: 0.55, y: 0.12, w: 0.44, h: 0.5 } }))}
                >
                  右半屏宽框
                </button>
              </div>
              <div className="zg-sliders">
                <label className="zg-slider-item">
                  <span>左 X {Math.round(prefs.cropRect.x * 100)}%</span>
                  <input
                    type="range"
                    min={0}
                    max={0.9}
                    step={0.01}
                    value={prefs.cropRect.x}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, cropRect: { ...p.cropRect, x: Number(e.target.value) } }))
                    }
                  />
                </label>
                <label className="zg-slider-item">
                  <span>上 Y {Math.round(prefs.cropRect.y * 100)}%</span>
                  <input
                    type="range"
                    min={0}
                    max={0.9}
                    step={0.01}
                    value={prefs.cropRect.y}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, cropRect: { ...p.cropRect, y: Number(e.target.value) } }))
                    }
                  />
                </label>
                <label className="zg-slider-item">
                  <span>宽 W {Math.round(prefs.cropRect.w * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.01}
                    value={prefs.cropRect.w}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, cropRect: { ...p.cropRect, w: Number(e.target.value) } }))
                    }
                  />
                </label>
                <label className="zg-slider-item">
                  <span>高 H {Math.round(prefs.cropRect.h * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.01}
                    value={prefs.cropRect.h}
                    onChange={(e) =>
                      setPrefs((p) => ({ ...p, cropRect: { ...p.cropRect, h: Number(e.target.value) } }))
                    }
                  />
                </label>
              </div>
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">样本库与全量日志：</span>
            <div className="zg-inline-controls">
              <label className="zg-check">
                <input
                  type="checkbox"
                  checked={prefs.autoSaveSamples}
                  onChange={(e) => setPrefs((p) => ({ ...p, autoSaveSamples: e.target.checked }))}
                />
                <span>低置信度 / 标记不准时保存裁剪小图</span>
              </label>
              <label className="zg-check">
                <input
                  type="checkbox"
                  checked={prefs.combatCaptureEnabled}
                  onChange={(e) => setPrefs((p) => ({ ...p, combatCaptureEnabled: e.target.checked }))}
                />
                <span>启用战斗伤害采集（防串台门控）</span>
              </label>
              <span className="muted">
                样本 {samplesStats.count} 张（{(samplesStats.totalBytes / 1024 / 1024).toFixed(1)} MB / 上限 100 MB）
              </span>
              {zhuagui.available && (
                <>
                  <button type="button" className="btn sm" onClick={() => void zhuagui.openSamplesDir()}>
                    打开样本目录
                  </button>
                  <button type="button" className="btn sm" onClick={() => void handleClearSamples()}>
                    清空样本
                  </button>
                </>
              )}
              <button type="button" className="btn sm" onClick={handleExportAiBundle}>
                导出 AI 分析包
              </button>
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">队内单位档案：</span>
            <div className="zg-crop-box">
              <div className="zg-inline-controls">
                <input
                  type="text"
                  placeholder="单位简称（如 须弥画魂-1）"
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                />
                <select value={newUnitRole} onChange={(e) => setNewUnitRole(e.target.value as "char" | "pet")}>
                  <option value="pet">召唤兽</option>
                  <option value="char">角色</option>
                </select>
                <select value={newUnitType} onChange={(e) => setNewUnitType(e.target.value as DamageType)}>
                  <option value="magic">法术</option>
                  <option value="physical">物理</option>
                  <option value="fixed">固伤</option>
                </select>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    const name = newUnitName.trim();
                    if (!name) return;
                    const profile: UnitProfile = {
                      unitId: `u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                      displayName: name,
                      role: newUnitRole,
                      damageType: newUnitType,
                    };
                    setPrefs((p) => ({ ...p, unitProfiles: [...p.unitProfiles, profile] }));
                    setNewUnitName("");
                    toast(`已添加单位档案：${name}`);
                  }}
                >
                  + 添加单位
                </button>
              </div>
              {prefs.unitProfiles.length > 0 && (
                <div className="zg-chip-group">
                  {prefs.unitProfiles.map((u) => (
                    <button
                      key={u.unitId}
                      type="button"
                      className="zg-chip on"
                      title="点击移除"
                      onClick={() =>
                        setPrefs((p) => ({ ...p, unitProfiles: p.unitProfiles.filter((x) => x.unitId !== u.unitId) }))
                      }
                    >
                      {u.role === "pet" ? "宠" : "角"} · {u.displayName} ({u.damageType === "magic" ? "法" : u.damageType === "physical" ? "物" : "固"}) ×
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="zg-settings-row">
            <span className="zg-settings-label">参数状态：</span>
            <span className="muted">
              优先使用本地 PP-OCRv6 Small 识别彩色原图，任务不完整时再按上方设置处理。模型不可用时尝试 Windows OCR。
            </span>
          </div>
        </div>
      )}

      {/* 主体两栏 */}
      <div className="zg-grid">
        {/* 左栏：当前任务（与悬浮窗一致，单页纵向）+ 手动录入 */}
        <div className="zg-col">
          <div className="card zg-panel">
            <div className="zg-panel-head">
              <h3>当前任务</h3>
              {ranked.length === 2 && (
                <span className="zg-rec-inline">
                  推荐先抓：{ranked[0].task.kind === "small" ? "小鬼" : "大鬼"}（{ranked[0].reason}）
                </span>
              )}
            </div>

            {ranked.length === 0 ? (
              <div className="zg-empty">暂无进行中的任务，可在下方快速录入，或开启实时共享 / Ctrl+V 粘贴截图。</div>
            ) : (
              <div className="zg-task-stack">
                {ranked.map(({ task, rank, reason }) => {
                  const map = ZHUAGUI_MAPS[task.mapId];
                  const arch = GHOST_ARCHETYPES[task.archetype];
                  return (
                    <div key={task.kind} className={`zg-task-card ${rank === 1 ? "is-top" : ""}`}>
                      <div className="zg-task-head">
                        <span>
                          <b>
                            {rank === 1 ? "① 推荐先抓" : "② 其次前往"} · {task.kind === "small" ? "小鬼" : "大鬼"} · 第{task.round}环
                          </b>{" "}
                          {map.name} ({task.x}, {task.y})
                        </span>
                        <span className={`zg-badge ${task.usedEye ? "exact" : "range"}`}>
                          {task.usedEye ? "已开眼" : "未开眼 ±50"}
                        </span>
                      </div>
                      <ZhuaguiMapCanvas map={map} x={task.x} y={task.y} mode={task.usedEye ? "exact" : "range"} />
                      <div className="zg-task-meta">
                        <span className={`zg-arch-tag tone-${arch.tone}`}>{arch.short}</span>
                        <span>{arch.strategy}</span>
                      </div>
                      <div className="zg-task-foot">
                        <span className="muted">
                          {getEyeAdvice(task)} · {reason}
                        </span>
                        <div className="zg-task-btns">
                          {!task.usedEye && (
                            <button type="button" className="btn sm" onClick={() => handleMarkEye(task.kind)}>
                              标为已开眼
                            </button>
                          )}
                          <button type="button" className="btn sm primary" onClick={() => handleMarkDone(task.kind)}>
                            ✓ 已抓
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card zg-panel">
            <h3>快速录入 / 修正</h3>
            <div className="zg-form">
              <label>
                类型
                <select
                  value={formKind}
                  onChange={(e) => {
                    const nextKind = e.target.value as GhostKind;
                    setFormKind(nextKind);
                    const opts = nextKind === "small" ? SMALL_GHOST_MAPS : BIG_GHOST_MAPS;
                    if (!opts.some((m) => m.id === formMapId)) setFormMapId(opts[0].id);
                  }}
                >
                  <option value="small">小鬼（钟馗）</option>
                  <option value="big">大鬼（黑无常）</option>
                </select>
              </label>
              <label>
                地图
                <select value={formMapId} onChange={(e) => setFormMapId(e.target.value as ZhuaguiMapId)}>
                  {formMapOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                  {ZHUAGUI_MAP_LIST.filter((m) => !formMapOptions.some((o) => o.id === m.id)).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                X
                <input type="number" min={0} max={640} value={formX} onChange={(e) => setFormX(e.target.value)} />
              </label>
              <label>
                Y
                <input type="number" min={0} max={360} value={formY} onChange={(e) => setFormY(e.target.value)} />
              </label>
              <label>
                环数
                <input type="number" min={1} max={10} value={formRound} onChange={(e) => setFormRound(e.target.value)} />
              </label>
              <label>
                鬼种
                <select value={formArch} onChange={(e) => setFormArch(e.target.value as GhostArchetypeId)}>
                  {GHOST_ARCHETYPE_LIST.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}（{g.trait}）
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="zg-form-actions">
              <label className="zg-check">
                <input type="checkbox" checked={formUsedEye} onChange={(e) => setFormUsedEye(e.target.checked)} />
                <span>已开眼（精确坐标）</span>
              </label>
              <button type="button" className="btn primary" onClick={handleApplyManual}>
                更新到悬浮窗
              </button>
            </div>
          </div>

          {ocrDebug && (
            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>最近 OCR 调试预览</h3>
                <span className="muted">
                  {ocrDebug.engine} · {ocrDebug.ms} ms · 规则评分 {Math.round(ocrDebug.conf * 100)}%
                  {ocrDebug.needAi ? " · 需复核" : " · 本地已解析"}
                </span>
              </div>
              <img src={ocrDebug.preview} alt="任务栏裁剪预览" className="zg-debug-img" />
              {ocrDebug.preview !== ocrDebug.processed && (
                <details><summary>查看增强图</summary><img src={ocrDebug.processed} alt="任务栏增强图" className="zg-debug-img" /></details>
              )}
              <pre className="zg-debug-text">{ocrDebug.raw || "未读到文字"}</pre>
              <div className="zg-task-btns">
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    const next = markRuleVerified(ocrProfile, ocrDebug.rawMapToken);
                    void persistProfile(next);
                    emitEvent("user_verify_ok", { rawText: ocrDebug.raw, rawMapToken: ocrDebug.rawMapToken, conf: ocrDebug.conf });
                    setOcrDebug((prev) => (prev ? { ...prev, needAi: false } : prev));
                    toast("已标记准确");
                  }}
                >
                  ✓ 识别准确
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    const next = markRuleFlagged(ocrProfile, ocrDebug.rawMapToken);
                    void persistProfile(next);
                    emitEvent("user_flag_bad", { rawText: ocrDebug.raw, rawMapToken: ocrDebug.rawMapToken, conf: ocrDebug.conf });
                    if (prefsRef.current.autoSaveSamples && zhuagui.available) {
                      void saveCropSample("user_flag_bad", ocrDebug.preview, {
                        rawText: ocrDebug.raw,
                        rawMapToken: ocrDebug.rawMapToken,
                        conf: ocrDebug.conf,
                      });
                    }
                    setOcrDebug((prev) => (prev ? { ...prev, needAi: true } : prev));
                    toast("已标记不准确，下次识别时会重新检查");
                  }}
                >
                  ✗ 不准确，待重校
                </button>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={aiBusy}
                  onClick={() => void runAiCalibration(ocrDebug.preview, ocrDebug.raw, true)}
                >
                  {aiBusy ? "AI 校准中…" : "立即 AI 校准"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 右栏：统计概览 + 分布 + 动态建议 */}
        <div className="zg-col">
          <div className="zg-stats-row">
            <Stat label="累计抓鬼" value={`${stats.total}`} sub={`小 ${stats.smallCount} / 大 ${stats.bigCount}`} />
            <Stat label="近1小时" value={`${stats.hourCount}`} sub={`用眼 ${stats.hourEyes} 次`} />
            <Stat label="省眼率" value={`${stats.eyeSavedRate}%`} sub={`均 ${formatDuration(stats.avgDurationSec)}`} />
          </div>

          <div className="card zg-panel">
            <h3>动态效率建议</h3>
            <ul className="zg-tip-list">
              {tips.map((t, idx) => (
                <li key={idx}>{t}</li>
              ))}
            </ul>
          </div>

          <div className="card zg-panel">
            <h3>鬼种分布</h3>
            {stats.archetypeCounts.length === 0 ? (
              <div className="muted">暂无数据</div>
            ) : (
              <div className="zg-bar-list">
                {stats.archetypeCounts.map((item) => (
                  <div key={item.id} className="zg-bar-row">
                    <span className="zg-bar-name">{item.name}</span>
                    <div className="zg-bar-track">
                      <div className="zg-bar-fill" style={{ width: `${Math.max(4, item.pct)}%` }} />
                    </div>
                    <span className="zg-bar-val">
                      {item.count} ({item.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card zg-panel">
            <h3>高频地图分布</h3>
            {stats.mapCounts.length === 0 ? (
              <div className="muted">暂无数据</div>
            ) : (
              <div className="zg-bar-list">
                {stats.mapCounts.slice(0, 8).map((m) => {
                  const pct = stats.total > 0 ? Math.round((m.count / stats.total) * 100) : 0;
                  return (
                    <div key={m.mapId} className="zg-bar-row">
                      <span className="zg-bar-name">{m.name}</span>
                      <div className="zg-bar-track">
                        <div className="zg-bar-fill map" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                      <span className="zg-bar-val">
                        {m.count}次 · 眼{m.eyeRate}%
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card zg-panel">
            <div className="zg-panel-head">
              <h3>召唤兽 / 角色可信度档案</h3>
              <button type="button" className="btn sm" onClick={handleExportAiBundle}>
                导出 AI 分析包
              </button>
            </div>
            {Object.keys(petStats.units).length === 0 ? (
              <div className="muted">
                已就绪（精密率优先拒识门控 + 分桶存储 zhuagui_pet_stats.json）。战斗识别采集接入后，将按「成功 / 拒识 / 覆盖率 / P10~P90 / Max」展示每只宝宝。
              </div>
            ) : (
              <div className="zg-bar-list">
                {Object.values(petStats.units).map((u) => {
                  const totalAcc = Object.values(u.buckets).reduce((s, b) => s + b.accepted, 0);
                  const totalRej = Object.values(u.buckets).reduce((s, b) => s + b.rejected, 0);
                  const cov = totalAcc + totalRej > 0 ? Math.round((totalAcc / (totalAcc + totalRej)) * 100) : 100;
                  const firstBucket = Object.values(u.buckets)[0];
                  const sum = firstBucket ? computePetBucketSummary(firstBucket) : null;
                  return (
                    <div key={u.petId} className="zg-bar-row">
                      <span className="zg-bar-name">{u.displayName}</span>
                      <span className="muted">
                        成功{totalAcc} / 拒识{totalRej} ({cov}%)
                      </span>
                      <span className="zg-bar-val">{sum ? `P50 ${sum.normalP50}` : "--"}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 日志明细 */}
      <div className="card zg-panel zg-log-panel">
        <div className="zg-panel-head">
          <h3>抓鬼日志明细（独立存储于 zhuagui_log.json）</h3>
          <div className="zg-log-actions">
            <select value={logFilter} onChange={(e) => setLogFilter(e.target.value as "all" | "small" | "big")}>
              <option value="all">全部类型</option>
              <option value="small">仅小鬼</option>
              <option value="big">仅大鬼</option>
            </select>
            <button type="button" className="btn sm" onClick={handleExportCsv}>
              导出 CSV
            </button>
            <button type="button" className="btn sm" onClick={() => void handleClearLog()}>
              清空
            </button>
          </div>
        </div>
        {filteredLogs.length === 0 ? (
          <div className="muted">暂无日志记录。点击任务卡右上「✓ 已抓」即可自动记入。</div>
        ) : (
          <div className="zg-table-wrap">
            <table className="zg-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>类型</th>
                  <th>环</th>
                  <th>地图</th>
                  <th>坐标</th>
                  <th>天眼</th>
                  <th>鬼种</th>
                  <th>耗时</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.slice(0, 50).map((e) => (
                  <tr key={e.id}>
                    <td>{new Date(e.ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</td>
                    <td>{e.kind === "small" ? "小鬼" : "大鬼"}</td>
                    <td>{e.round}</td>
                    <td>{ZHUAGUI_MAPS[e.mapId]?.name ?? e.mapId}</td>
                    <td>
                      {e.x}, {e.y}
                    </td>
                    <td>{e.usedEye ? "是" : "否"}</td>
                    <td>{GHOST_ARCHETYPES[e.archetype]?.name ?? "未识别"}</td>
                    <td>{formatDuration(e.durationSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 桌面端原生共享 / OBS 直连选择器 */}
      {pickerOpen && (
      <Modal
        title="选择共享源（窗口 / OBS 直连）"
        onClose={() => setPickerOpen(false)}
      >
        <div className="zg-chip-group zg-picker-tabs">
          <button
            type="button"
            className={`zg-chip ${pickerTab === "window" ? "on" : ""}`}
            onClick={() => setPickerTab("window")}
          >
            游戏窗口
          </button>
          <button
            type="button"
            className={`zg-chip ${pickerTab === "obs" ? "on" : ""}`}
            onClick={() => setPickerTab("obs")}
          >
            OBS 直连
          </button>
        </div>

        {pickerTab === "window" ? (
          loadingSources ? (
            <div className="muted">正在枚举窗口…</div>
          ) : pickerSources.length === 0 ? (
            <div className="muted">未找到可用窗口。</div>
          ) : (
            <div className="zg-picker-grid">
              {pickerSources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  className="zg-picker-item"
                  onClick={() => startNativeCapture(src)}
                >
                  <img src={`data:image/jpeg;base64,${src.thumbBase64}`} alt={src.title} />
                  <span>{src.title}</span>
                </button>
              ))}
            </div>
          )
        ) : (
          <div className="zg-obs-box">
            <div className="zg-obs-row">
              <input
                type="text"
                placeholder="ws://127.0.0.1:4455"
                value={obsConfig.url}
                onChange={(e) => setObsConfig((c) => ({ ...c, url: e.target.value }))}
              />
              <input
                type="password"
                placeholder="WebSocket 密码（未设可留空）"
                value={obsConfig.password}
                onChange={(e) => setObsConfig((c) => ({ ...c, password: e.target.value }))}
              />
              <button
                type="button"
                className="btn primary"
                disabled={obsConnecting}
                onClick={() => void handleConnectObs()}
              >
                {obsConnecting ? "连接中…" : obsConnected ? "刷新场景" : "连接 OBS"}
              </button>
            </div>
            {obsScenes.length === 0 ? (
              <div className="muted">请在 OBS 开启「工具 → WebSocket 服务器设置」，然后点击连接。</div>
            ) : (
              <div className="zg-picker-grid">
                {obsScenes.map((sc) => (
                  <button
                    key={sc.name}
                    type="button"
                    className="zg-picker-item"
                    onClick={() => startObsCapture(sc.name)}
                  >
                    {sc.thumbDataUrl ? <img src={sc.thumbDataUrl} alt={sc.name} /> : <div className="zg-obs-empty-thumb">无预览</div>}
                    <span>
                      {sc.isCurrent ? "● " : ""}
                      {sc.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
      )}
    </div>
  );
}
