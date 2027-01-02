import {
  DEFAULT_FLAG_MAPS,
  DEFAULT_MOON_MAPS,
  GHOST_ARCHETYPES,
  ZHUAGUI_MAPS,
  type ActiveGhostTask,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";
import type { OverlayCombatStatsSummary } from "./zhuaguiCombatSession";

export const ZHUAGUI_EV = {
  /** 主窗口 → zhuagui-pad：推送当前任务与统计快照 */
  stateUpdated: "zhuagui-state-updated",
  /** zhuagui-pad → 主窗口：悬浮窗挂载完成，请求同步 */
  overlayReady: "zhuagui-overlay-ready",
  /** zhuagui-pad → 主窗口：快捷标记已抓完（写入日志） */
  markDone: "zhuagui-mark-done",
  /** zhuagui-pad → 主窗口：快捷切换主怪造型 */
  setArchetype: "zhuagui-set-archetype",
  /** zhuagui-pad → 主窗口：快捷切换点位 / ±50 范围 */
  togglePrecision: "zhuagui-toggle-precision",
  /** zhuagui-pad → 主窗口：请求启停实时共享或监听 */
  toggleCapture: "zhuagui-toggle-capture",
  /** zhuagui-pad → 主窗口：抓拍当前诊断现场 */
  captureDiag: "zhuagui-capture-diag",
  /** zhuagui-pad → 主窗口：手动 -1 撤销最近 1 只计数 */
  decrementCount: "zhuagui-decrement-count",
  /** zhuagui-pad → 主窗口：悬浮窗关闭 */
  overlayClosed: "zhuagui-overlay-closed",
} as const;

export interface ZhuaguiLogEntry {
  id: string;
  ts: number;
  kind: GhostKind;
  round: number;
  mapId: ZhuaguiMapId;
  x: number;
  y: number;
  /** 保留可选字段以兼容既有 zhuagui_log.json 历史记录 */
  hintX?: number;
  hintY?: number;
  usedEye?: boolean;
  archetype: GhostArchetypeId;
  ghostTitle?: string;
  ghostName?: string;
  durationSec?: number;
  /** 闭环总周期：接任务 → 做任务 → 接到下一只任务 */
  cycleSec?: number;
  /** 统一环耗时：从上一环锚点任务接取到下一环同类型锚点任务接取的时间（秒） */
  ringSec?: number;
  /** 本环闭环时间戳（毫秒） */
  ringClosedAt?: number;
  /** 接任务间隙：上一只完成 → 接到本次任务 */
  gapSec?: number;
  /** 本只鬼战斗实际经过的回合数（1=一回合结束，>=2=多回合） */
  battleRounds?: number;
  /** 关联 zhuagui_combat_sessions 中的战斗 ID */
  battleId?: string;
  /** 关联 zhuagui_combat_sessions 中战斗所属阶段 ID（用于跨阶段确认/删除） */
  battleSessionId?: string;
  source: "manual" | "ocr" | "ai";
  settleMode?: "manual" | "auto_vanished" | "auto_replaced" | "auto_message";
  /** 结算可信状态：confirmed=确认完成；unverified=自动消失待核；缺省按 confirmed 兼容旧日志 */
  outcome?: "confirmed" | "unverified";
}

export interface ZhuaguiLogFile {
  version: 1;
  entries: ZhuaguiLogEntry[];
}

export interface ZhuaguiPrefs {
  flagMaps: ZhuaguiMapId[];
  moonMaps: ZhuaguiMapId[];
  /** 是否允许低置信度时异步调用现有 AI 供应商辅助校准 */
  aiAssistEnabled: boolean;
  autoLocate: boolean;
  verifyPanelWithAi: boolean;
  /** 是否允许在本地全图搜框连续失败时发送低分辨率全图给 AI 定位任务栏 */
  locatePanelWithAi: boolean;
  /** 抓完交任务或接下一只时自动结算记入日志 */
  autoSettle: boolean;
  /** 进战斗后自动识别主怪造型（本地 ONNX 模板库优先，未命中且开启 AI 时自动学习） */
  combatAutoRecognize: boolean;
  /** 是否在低置信度/标记不准时保存裁剪小图样本 */
  autoSaveSamples: boolean;
  /** 任务追踪栏裁剪区域（相对游戏画面宽高 0~1） */
  cropRect: { x: number; y: number; w: number; h: number };
  /** 可选：系统/当前消息栏区域（相对游戏画面宽高 0~1），用于精准识别任务结算文案 */
  chatRect: { x: number; y: number; w: number; h: number } | null;
  /** 选中的 OCR 模型档位 */
  ocrModelId: string;
  /** 选中的战斗外观特征模型档位 */
  visionModelId: string;
  /** 是否优先启用 DirectML 显卡加速（未就绪时自动回退 CPU） */
  gpuEnabled: boolean;
  /** 指定显卡适配器索引，null 表示自动选择最强独显 */
  gpuAdapterIndex: number | null;
  /** 是否允许慢线云 AI 异步分析战斗帧以沉淀角色/召唤兽先验档案 */
  combatAutoProfile: boolean;
  /** 是否开启悬浮窗战斗伤害统计（开启后悬浮窗底部粘连展开伤害统计卡片并阶段落盘） */
  combatStatsEnabled: boolean;
}

export const DEFAULT_ZHUAGUI_PREFS: ZhuaguiPrefs = {
  flagMaps: [...DEFAULT_FLAG_MAPS],
  moonMaps: [...DEFAULT_MOON_MAPS],
  aiAssistEnabled: false,
  autoLocate: true,
  verifyPanelWithAi: false,
  locatePanelWithAi: false,
  autoSettle: true,
  combatAutoRecognize: true,
  autoSaveSamples: true,
  cropRect: { x: 0.68, y: 0.12, w: 0.31, h: 0.46 },
  chatRect: null,
  ocrModelId: "ocr-small",
  visionModelId: "embed-mnv3s",
  gpuEnabled: true,
  gpuAdapterIndex: null,
  combatAutoProfile: false,
  combatStatsEnabled: false,
};

export const RING_ANCHOR_TIMEOUT_MS = 10 * 60 * 1000;

export interface RingTimerAnchor {
  kind: GhostKind;
  acceptedAt: number;
  taskKey: string;
}

/**
 * 统一「环」计时状态机：
 * - 无论单抓还是双抓，一次往返计为 1 环；
 * - 以本环最先接到的任务类型为锚点，直到下次接到同类型的新任务才结算 1 环耗时；
 * - 超过 timeoutMs（默认 10 分钟）视为中断休息，下次接到任意新任务直接重置锚点，不计入异常耗时。
 */
export function advanceRingTimer(
  anchor: RingTimerAnchor | null,
  incoming: { kind: GhostKind; taskKey: string; acceptedAt: number },
  timeoutMs = RING_ANCHOR_TIMEOUT_MS,
): {
  nextAnchor: RingTimerAnchor;
  closedRingSec?: number;
  closedAnchorKind?: GhostKind;
  timedOut?: boolean;
} {
  if (!anchor || incoming.acceptedAt - anchor.acceptedAt >= timeoutMs) {
    return {
      nextAnchor: { kind: incoming.kind, acceptedAt: incoming.acceptedAt, taskKey: incoming.taskKey },
      timedOut: Boolean(anchor),
    };
  }
  if (anchor.kind === incoming.kind && anchor.taskKey !== incoming.taskKey) {
    const closedRingSec = Math.max(1, Math.round((incoming.acceptedAt - anchor.acceptedAt) / 1000));
    return {
      nextAnchor: { kind: incoming.kind, acceptedAt: incoming.acceptedAt, taskKey: incoming.taskKey },
      closedRingSec,
      closedAnchorKind: anchor.kind,
    };
  }
  return { nextAnchor: anchor };
}

export interface ZhuaguiOverlayPayload {
  smallGhost: ActiveGhostTask | null;
  bigGhost: ActiveGhostTask | null;
  flagMaps: ZhuaguiMapId[];
  moonMaps: ZhuaguiMapId[];
  sharing: boolean;
  canToggleCapture: boolean;
  hourCount: number;
  hourRoundCount?: number;
  hourRingCount?: number;
  avgDurationSec?: number;
  timerAnchor?: { kind: GhostKind; acceptedAt: number } | null;
  lastRingSec?: number;
  avgRingSec?: number;
  lastCycleSec?: number;
  avgCycleSec?: number;
  lastEntry: ZhuaguiLogEntry | null;
  statusText: string;
  combatStats?: OverlayCombatStatsSummary;
}

const PREFS_KEY = "xuanzhi-zhuagui-prefs";
const OVERLAY_SIZE_KEY = "xuanzhi-zhuagui-overlay-size";

export interface OverlayWindowSize {
  width: number;
  height: number;
}

export const ZHUAGUI_OVERLAY_PILL_SIZE: OverlayWindowSize = { width: 256, height: 44 };
export const ZHUAGUI_OVERLAY_PILL_WIDE_SIZE: OverlayWindowSize = { width: 294, height: 44 };
export const ZHUAGUI_OVERLAY_MIN_SIZE: OverlayWindowSize = { width: 264, height: 220 };
export const ZHUAGUI_OVERLAY_DEFAULT_SIZE: OverlayWindowSize = { width: 320, height: 368 };

export function loadSavedZhuaguiOverlaySize(): OverlayWindowSize {
  try {
    const raw = localStorage.getItem(OVERLAY_SIZE_KEY);
    if (!raw) return ZHUAGUI_OVERLAY_DEFAULT_SIZE;
    const parsed = JSON.parse(raw) as Partial<OverlayWindowSize>;
    const width =
      typeof parsed.width === "number" && Number.isFinite(parsed.width)
        ? Math.min(1200, Math.max(ZHUAGUI_OVERLAY_MIN_SIZE.width, Math.round(parsed.width)))
        : ZHUAGUI_OVERLAY_DEFAULT_SIZE.width;
    const height =
      typeof parsed.height === "number" && Number.isFinite(parsed.height)
        ? Math.min(1200, Math.max(ZHUAGUI_OVERLAY_MIN_SIZE.height, Math.round(parsed.height)))
        : ZHUAGUI_OVERLAY_DEFAULT_SIZE.height;
    return { width, height };
  } catch {
    return ZHUAGUI_OVERLAY_DEFAULT_SIZE;
  }
}

export function saveZhuaguiOverlaySize(width: number, height: number): void {
  try {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const safe: OverlayWindowSize = {
      width: Math.min(1200, Math.max(ZHUAGUI_OVERLAY_MIN_SIZE.width, Math.round(width))),
      height: Math.min(1200, Math.max(ZHUAGUI_OVERLAY_MIN_SIZE.height, Math.round(height))),
    };
    localStorage.setItem(OVERLAY_SIZE_KEY, JSON.stringify(safe));
  } catch {
    // 忽略存储限制
  }
}

export function validChatRect(
  r: { x: number; y: number; w: number; h: number } | null | undefined,
): r is { x: number; y: number; w: number; h: number } {
  return (
    !!r &&
    [r.x, r.y, r.w, r.h].every(Number.isFinite) &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.w >= 0.05 &&
    r.w <= 0.85 &&
    r.h >= 0.04 &&
    r.h <= 0.65 &&
    r.x + r.w <= 1.000001 &&
    r.y + r.h <= 1.000001
  );
}

export function loadZhuaguiPrefs(): ZhuaguiPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_ZHUAGUI_PREFS;
    const p = JSON.parse(raw) as Partial<ZhuaguiPrefs>;
    const flagMaps = Array.isArray(p.flagMaps)
      ? p.flagMaps.filter((id): id is ZhuaguiMapId => typeof id === "string" && id in ZHUAGUI_MAPS)
      : [...DEFAULT_FLAG_MAPS];
    const moonMaps = Array.isArray(p.moonMaps)
      ? p.moonMaps.filter((id): id is ZhuaguiMapId => typeof id === "string" && id in ZHUAGUI_MAPS)
      : [...DEFAULT_MOON_MAPS];
    const cr = p.cropRect;
    let cropRect = DEFAULT_ZHUAGUI_PREFS.cropRect;
    if (
      cr &&
      typeof cr.x === "number" &&
      typeof cr.y === "number" &&
      typeof cr.w === "number" &&
      typeof cr.h === "number" &&
      cr.w > 0.04 &&
      cr.h > 0.04
    ) {
      const x = Math.max(0, Math.min(0.96, cr.x));
      const y = Math.max(0, Math.min(0.96, cr.y));
      const w = Math.max(0.04, Math.min(1 - x, cr.w));
      const h = Math.max(0.04, Math.min(1 - y, cr.h));
      cropRect = { x, y, w, h };
    }
    const chatRect = validChatRect(p.chatRect)
      ? { x: p.chatRect.x, y: p.chatRect.y, w: p.chatRect.w, h: p.chatRect.h }
      : null;
    return {
      flagMaps,
      moonMaps,
      aiAssistEnabled: typeof p.aiAssistEnabled === "boolean" ? p.aiAssistEnabled : false,
      autoLocate: p.autoLocate !== false,
      verifyPanelWithAi: p.verifyPanelWithAi === true,
      locatePanelWithAi: p.locatePanelWithAi === true,
      autoSettle: p.autoSettle !== false,
      combatAutoRecognize: p.combatAutoRecognize !== false,
      autoSaveSamples: typeof p.autoSaveSamples === "boolean" ? p.autoSaveSamples : true,
      cropRect,
      chatRect,
      ocrModelId: p.ocrModelId === "ocr-medium" ? "ocr-medium" : "ocr-small",
      visionModelId: "embed-mnv3s",
      gpuEnabled: typeof p.gpuEnabled === "boolean" ? p.gpuEnabled : true,
      gpuAdapterIndex:
        typeof p.gpuAdapterIndex === "number" && Number.isInteger(p.gpuAdapterIndex) && p.gpuAdapterIndex >= 0
          ? p.gpuAdapterIndex
          : null,
      combatAutoProfile: p.combatAutoProfile === true,
      combatStatsEnabled: p.combatStatsEnabled === true,
    };
  } catch {
    return DEFAULT_ZHUAGUI_PREFS;
  }
}

export function saveZhuaguiPrefs(prefs: ZhuaguiPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略存储限制
  }
}

export function formatDuration(sec?: number): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec < 0) return "--";
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export interface ZhuaguiStats {
  total: number;
  totalEntries: number;
  confirmedCount: number;
  unverifiedCount: number;
  smallCount: number;
  bigCount: number;
  hourCount: number;
  hourRoundCount: number;
  /** 近 1 小时实际触发锚点闭环的环数 */
  hourRingCount: number;
  /** 最近一环耗时（秒） */
  lastRingSec: number;
  /** 历史有效环平均耗时（秒） */
  avgRingSec: number;
  unverifiedHourCount: number;
  avgDurationSec: number;
  validDurationCount: number;
  excludedLongDurationCount: number;
  recordedRoundBattles: number;
  oneRoundCount: number;
  multiRoundCount: number;
  avgBattleRounds: number;
  archetypeCounts: { id: GhostArchetypeId; name: string; count: number; pct: number }[];
  mapCounts: { mapId: ZhuaguiMapId; name: string; count: number; avgSec: number }[];
}

export function isLogEntryUnverified(e: Pick<ZhuaguiLogEntry, "outcome" | "settleMode">): boolean {
  return e.outcome === "unverified" || (e.outcome === undefined && e.settleMode === "auto_vanished");
}

/**
 * 对加载自磁盘的抓鬼日志做逐项结构过滤，保留原有合法扩展字段并丢弃 null/损坏项，防止渲染抛错。
 */
export function sanitizeZhuaguiLogEntries(rawEntries: readonly unknown[]): {
  entries: ZhuaguiLogEntry[];
  droppedCount: number;
} {
  const entries: ZhuaguiLogEntry[] = [];
  let droppedCount = 0;
  for (const item of rawEntries) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      droppedCount += 1;
      continue;
    }
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.id !== "string" ||
      !obj.id ||
      typeof obj.ts !== "number" ||
      !Number.isFinite(obj.ts) ||
      (obj.kind !== "small" && obj.kind !== "big") ||
      typeof obj.mapId !== "string" ||
      !(obj.mapId in ZHUAGUI_MAPS) ||
      typeof obj.x !== "number" ||
      !Number.isFinite(obj.x) ||
      typeof obj.y !== "number" ||
      !Number.isFinite(obj.y)
    ) {
      droppedCount += 1;
      continue;
    }
    const round =
      typeof obj.round === "number" && Number.isFinite(obj.round) ? Math.max(1, Math.round(obj.round)) : 1;
    const archetype =
      typeof obj.archetype === "string" && obj.archetype in GHOST_ARCHETYPES
        ? (obj.archetype as GhostArchetypeId)
        : "unknown";
    const source: ZhuaguiLogEntry["source"] =
      obj.source === "manual" || obj.source === "ocr" || obj.source === "ai" ? obj.source : "ocr";
    entries.push({
      ...(obj as Partial<ZhuaguiLogEntry>),
      id: obj.id,
      ts: obj.ts,
      kind: obj.kind,
      round,
      mapId: obj.mapId as ZhuaguiMapId,
      x: obj.x,
      y: obj.y,
      archetype,
      source,
    });
  }
  return { entries, droppedCount };
}

export function computeZhuaguiStats(entries: readonly ZhuaguiLogEntry[], nowMs = Date.now()): ZhuaguiStats {
  const totalEntries = entries.length;
  let confirmedCount = 0;
  let unverifiedCount = 0;
  let smallCount = 0;
  let bigCount = 0;
  let hourCount = 0;
  let hourSmallCount = 0;
  let hourBigCount = 0;
  let hourRingCount = 0;
  let ringSum = 0;
  let ringCnt = 0;
  let lastRingSec = 0;
  let lastRingTs = -1;
  let unverifiedHourCount = 0;
  let durSum = 0;
  let durCnt = 0;
  let excludedLongDurationCount = 0;
  let recordedRoundBattles = 0;
  let oneRoundCount = 0;
  let multiRoundCount = 0;
  let battleRoundsSum = 0;

  const archMap = new Map<GhostArchetypeId, number>();
  const mapAgg = new Map<ZhuaguiMapId, { count: number; durSum: number; durCnt: number }>();

  const oneHourAgo = nowMs - 3600 * 1000;
  for (const e of entries) {
    if (!e || typeof e !== "object" || typeof e.ts !== "number" || !Number.isFinite(e.ts)) continue;
    const inHour = e.ts >= oneHourAgo && e.ts <= nowMs;
    if (isLogEntryUnverified(e)) {
      unverifiedCount += 1;
      if (inHour) unverifiedHourCount += 1;
      // 待核记录仅在日志列表中单独统计，不计入完成只数、均耗时、分布或建议基线
      continue;
    }
    confirmedCount += 1;
    if (e.kind === "small") smallCount += 1;
    else bigCount += 1;
    if (inHour) {
      hourCount += 1;
      if (e.kind === "small") hourSmallCount += 1;
      else hourBigCount += 1;
    }
    if (typeof e.ringSec === "number" && Number.isFinite(e.ringSec) && e.ringSec > 0 && e.ringSec < 600) {
      const rTs = typeof e.ringClosedAt === "number" && Number.isFinite(e.ringClosedAt) ? e.ringClosedAt : e.ts;
      ringSum += e.ringSec;
      ringCnt += 1;
      if (rTs >= oneHourAgo && rTs <= nowMs) hourRingCount += 1;
      if (rTs >= lastRingTs) {
        lastRingTs = rTs;
        lastRingSec = Math.round(e.ringSec);
      }
    }
    if (e.durationSec && e.durationSec > 0) {
      if (e.durationSec < 3600) {
        durSum += e.durationSec;
        durCnt += 1;
      } else {
        excludedLongDurationCount += 1;
      }
    }
    if (typeof e.battleRounds === "number" && Number.isFinite(e.battleRounds) && e.battleRounds >= 1) {
      const r = Math.round(e.battleRounds);
      recordedRoundBattles += 1;
      battleRoundsSum += r;
      if (r === 1) oneRoundCount += 1;
      else multiRoundCount += 1;
    }
    archMap.set(e.archetype, (archMap.get(e.archetype) ?? 0) + 1);
    const cur = mapAgg.get(e.mapId) ?? { count: 0, durSum: 0, durCnt: 0 };
    cur.count += 1;
    if (e.durationSec && e.durationSec > 0 && e.durationSec < 3600) {
      cur.durSum += e.durationSec;
      cur.durCnt += 1;
    }
    mapAgg.set(e.mapId, cur);
  }

  const total = confirmedCount;
  const archetypeCounts = [...archMap.entries()]
    .map(([id, count]) => ({
      id,
      name: GHOST_ARCHETYPES[id]?.name ?? "未识别",
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const mapCounts = [...mapAgg.entries()]
    .map(([mapId, v]) => ({
      mapId,
      name: ZHUAGUI_MAPS[mapId]?.name ?? mapId,
      count: v.count,
      avgSec: v.durCnt > 0 ? Math.round(v.durSum / v.durCnt) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    total,
    totalEntries,
    confirmedCount,
    unverifiedCount,
    smallCount,
    bigCount,
    hourCount,
    hourRoundCount: Math.max(hourSmallCount, hourBigCount),
    hourRingCount,
    lastRingSec,
    avgRingSec: ringCnt > 0 ? Math.round(ringSum / ringCnt) : 0,
    unverifiedHourCount,
    avgDurationSec: durCnt > 0 ? Math.round(durSum / durCnt) : 0,
    validDurationCount: durCnt,
    excludedLongDurationCount,
    recordedRoundBattles,
    oneRoundCount,
    multiRoundCount,
    avgBattleRounds:
      recordedRoundBattles > 0 ? Math.round((battleRoundsSum / recordedRoundBattles) * 10) / 10 : 0,
    archetypeCounts,
    mapCounts,
  };
}

/** 基于真实日志生成动态提效建议（不再提及开眼统计） */
export function computeEfficiencyTips(
  entries: readonly ZhuaguiLogEntry[],
  moonMaps: readonly ZhuaguiMapId[],
): string[] {
  const tips: string[] = [];
  if (entries.length < 3) {
    tips.push("记录满 3 只鬼后，系统会自动分析你的高频地图与平均耗时。");
    tips.push("大鬼推荐在「地狱迷宫三层」「天宫」「大唐境外」绑定月光宝匣。");
    tips.push("以本环最先接到的任务类型为锚点，统计下次接同类任务的单环总耗时。");
    return tips;
  }

  const stats = computeZhuaguiStats(entries);

  const highFreqMoon = stats.mapCounts.find(
    (m) => m.count >= 2 && ZHUAGUI_MAPS[m.mapId]?.moonRecommended && !moonMaps.includes(m.mapId),
  );
  if (highFreqMoon) {
    tips.push(`「${highFreqMoon.name}」已出现 ${highFreqMoon.count} 次且未勾选月光，绑定后可显著缩短跑图时间。`);
  }

  const slowest = stats.mapCounts.filter((m) => m.count >= 2 && m.avgSec > 160).sort((a, b) => b.avgSec - a.avgSec)[0];
  if (slowest) {
    tips.push(`「${slowest.name}」平均耗时 ${formatDuration(slowest.avgSec)}，建议优化切入路线或直达方式。`);
  }

  if (stats.hourCount >= 18) {
    tips.push(`近 1 小时完成 ${stats.hourCount} 只（均 ${formatDuration(stats.avgDurationSec)}/只），节奏稳定。`);
  } else if (stats.avgDurationSec > 160) {
    tips.push(`当前平均耗时 ${formatDuration(stats.avgDurationSec)}/只，优先按推荐顺序先抓直达目标。`);
  }

  if (tips.length === 0) {
    tips.push(`近 1 小时完成 ${stats.hourCount} 只，继续按推荐顺序高效清轮。`);
  }
  return tips.slice(0, 4);
}
