import type { UnitProfile, ZhuaguiPetStatsFile } from "./zhuaguiCombat";
import {
  DEFAULT_MOON_MAPS,
  GHOST_ARCHETYPES,
  ZHUAGUI_MAPS,
  type ActiveGhostTask,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";

export const ZHUAGUI_EV = {
  /** 主窗口 → zhuagui-pad：推送当前任务与统计快照 */
  stateUpdated: "zhuagui-state-updated",
  /** zhuagui-pad → 主窗口：悬浮窗挂载完成，请求同步 */
  overlayReady: "zhuagui-overlay-ready",
  /** zhuagui-pad → 主窗口：快捷标记已开眼 */
  markEye: "zhuagui-mark-eye",
  /** zhuagui-pad → 主窗口：快捷标记已抓完（写入日志） */
  markDone: "zhuagui-mark-done",
  /** zhuagui-pad → 主窗口：请求启停实时共享或监听 */
  toggleCapture: "zhuagui-toggle-capture",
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
  hintX?: number;
  hintY?: number;
  usedEye: boolean;
  archetype: GhostArchetypeId;
  durationSec?: number;
  source: "manual" | "ocr" | "ai";
}

export interface ZhuaguiLogFile {
  version: 1;
  entries: ZhuaguiLogEntry[];
}

export interface ZhuaguiPrefs {
  moonMaps: ZhuaguiMapId[];
  /** 是否允许低置信度时异步调用现有 AI 供应商辅助校准 */
  aiAssistEnabled: boolean;
  autoLocate: boolean;
  verifyPanelWithAi: boolean;
  /** 是否在低置信度/标记不准时保存裁剪小图样本 */
  autoSaveSamples: boolean;
  /** 是否在 OCR 检测到战斗画面文本时按防串台门控采集伤害统计 */
  combatCaptureEnabled: boolean;
  /** 队内角色与召唤兽档案（用于精确名称锚定防串台） */
  unitProfiles: UnitProfile[];
  /** 截图目录（可与慈心渡鬼共用） */
  watchDirs: string[];
  /** 任务追踪栏裁剪区域（相对游戏画面宽高 0~1） */
  cropRect: { x: number; y: number; w: number; h: number };
}

export const DEFAULT_ZHUAGUI_PREFS: ZhuaguiPrefs = {
  moonMaps: [...DEFAULT_MOON_MAPS],
  aiAssistEnabled: false,
  autoLocate: true,
  verifyPanelWithAi: false,
  autoSaveSamples: true,
  combatCaptureEnabled: true,
  unitProfiles: [],
  watchDirs: [],
  cropRect: { x: 0.72, y: 0.16, w: 0.27, h: 0.34 },
};

export interface ZhuaguiOverlayPayload {
  smallGhost: ActiveGhostTask | null;
  bigGhost: ActiveGhostTask | null;
  moonMaps: ZhuaguiMapId[];
  watching: boolean;
  sharing: boolean;
  canToggleCapture: boolean;
  hourCount: number;
  hourEyes: number;
  lastEntry: ZhuaguiLogEntry | null;
  statusText: string;
  petStats?: ZhuaguiPetStatsFile;
}

const PREFS_KEY = "xuanzhi-zhuagui-prefs";
const OVERLAY_SIZE_KEY = "xuanzhi-zhuagui-overlay-size";

export interface OverlayWindowSize {
  width: number;
  height: number;
}

export const ZHUAGUI_OVERLAY_MIN_SIZE: OverlayWindowSize = { width: 296, height: 260 };
export const ZHUAGUI_OVERLAY_DEFAULT_SIZE: OverlayWindowSize = { width: 324, height: 520 };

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

export function loadZhuaguiPrefs(): ZhuaguiPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_ZHUAGUI_PREFS;
    const p = JSON.parse(raw) as Partial<ZhuaguiPrefs>;
    const moonMaps = Array.isArray(p.moonMaps)
      ? p.moonMaps.filter((id): id is ZhuaguiMapId => typeof id === "string" && id in ZHUAGUI_MAPS)
      : [...DEFAULT_MOON_MAPS];
    const watchDirs = Array.isArray(p.watchDirs)
      ? p.watchDirs.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
      : [];
    const cr = p.cropRect;
    const cropRect =
      cr &&
      typeof cr.x === "number" &&
      typeof cr.y === "number" &&
      typeof cr.w === "number" &&
      typeof cr.h === "number" &&
      cr.w > 0.05 &&
      cr.h > 0.05
        ? {
            x: Math.max(0, Math.min(0.95, cr.x)),
            y: Math.max(0, Math.min(0.95, cr.y)),
            w: Math.max(0.05, Math.min(1, cr.w)),
            h: Math.max(0.05, Math.min(1, cr.h)),
          }
        : DEFAULT_ZHUAGUI_PREFS.cropRect;
    const unitProfiles = Array.isArray(p.unitProfiles)
      ? p.unitProfiles.filter(
          (u): u is UnitProfile =>
            Boolean(u && typeof u.unitId === "string" && typeof u.displayName === "string" && u.displayName.trim()),
        )
      : [];
    return {
      moonMaps,
      aiAssistEnabled: typeof p.aiAssistEnabled === "boolean" ? p.aiAssistEnabled : false,
      autoLocate: p.autoLocate !== false,
      verifyPanelWithAi: p.verifyPanelWithAi === true,
      autoSaveSamples: typeof p.autoSaveSamples === "boolean" ? p.autoSaveSamples : true,
      combatCaptureEnabled: typeof p.combatCaptureEnabled === "boolean" ? p.combatCaptureEnabled : true,
      unitProfiles,
      watchDirs,
      cropRect,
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
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "--";
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m${String(rem).padStart(2, "0")}s`;
}

export interface ZhuaguiStats {
  total: number;
  smallCount: number;
  bigCount: number;
  hourCount: number;
  hourEyes: number;
  eyeCount: number;
  eyeSavedRate: number;
  avgDurationSec: number;
  archetypeCounts: { id: GhostArchetypeId; name: string; count: number; pct: number }[];
  mapCounts: { mapId: ZhuaguiMapId; name: string; count: number; eyeCount: number; eyeRate: number; avgSec: number }[];
}

export function computeZhuaguiStats(entries: readonly ZhuaguiLogEntry[], nowMs = Date.now()): ZhuaguiStats {
  const total = entries.length;
  let smallCount = 0;
  let bigCount = 0;
  let eyeCount = 0;
  let hourCount = 0;
  let hourEyes = 0;
  let durSum = 0;
  let durCnt = 0;

  const archMap = new Map<GhostArchetypeId, number>();
  const mapAgg = new Map<ZhuaguiMapId, { count: number; eyeCount: number; durSum: number; durCnt: number }>();

  const oneHourAgo = nowMs - 3600 * 1000;
  for (const e of entries) {
    if (e.kind === "small") smallCount += 1;
    else bigCount += 1;
    if (e.usedEye) eyeCount += 1;
    if (e.ts >= oneHourAgo) {
      hourCount += 1;
      if (e.usedEye) hourEyes += 1;
    }
    if (e.durationSec && e.durationSec > 0 && e.durationSec < 3600) {
      durSum += e.durationSec;
      durCnt += 1;
    }
    archMap.set(e.archetype, (archMap.get(e.archetype) ?? 0) + 1);
    const cur = mapAgg.get(e.mapId) ?? { count: 0, eyeCount: 0, durSum: 0, durCnt: 0 };
    cur.count += 1;
    if (e.usedEye) cur.eyeCount += 1;
    if (e.durationSec && e.durationSec > 0 && e.durationSec < 3600) {
      cur.durSum += e.durationSec;
      cur.durCnt += 1;
    }
    mapAgg.set(e.mapId, cur);
  }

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
      eyeCount: v.eyeCount,
      eyeRate: v.count > 0 ? Math.round((v.eyeCount / v.count) * 100) : 0,
      avgSec: v.durCnt > 0 ? Math.round(v.durSum / v.durCnt) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    total,
    smallCount,
    bigCount,
    hourCount,
    hourEyes,
    eyeCount,
    eyeSavedRate: total > 0 ? Math.round(((total - eyeCount) / total) * 100) : 100,
    avgDurationSec: durCnt > 0 ? Math.round(durSum / durCnt) : 0,
    archetypeCounts,
    mapCounts,
  };
}

/** 基于真实日志生成动态提效建议 */
export function computeEfficiencyTips(
  entries: readonly ZhuaguiLogEntry[],
  moonMaps: readonly ZhuaguiMapId[],
): string[] {
  const tips: string[] = [];
  if (entries.length < 3) {
    tips.push("记录满 3 只鬼后，系统会自动分析你的高频地图、开眼率与省眼空间。");
    tips.push("小鬼坐标 X < 50 或 Y < 50 时靠边裁切，通常免眼即可扫到。");
    tips.push("大鬼推荐在「地狱迷宫三层」「天宫」「大唐境外」绑定月光宝匣。");
    return tips;
  }

  const stats = computeZhuaguiStats(entries);

  // 1. 靠边却开眼浪费提示
  const edgeEyeWastes = entries.filter((e) => {
    if (!e.usedEye) return false;
    const hx = e.hintX ?? e.x;
    const hy = e.hintY ?? e.y;
    return hx < 50 || hy < 50;
  }).length;
  if (edgeEyeWastes >= 2) {
    tips.push(`已记录 ${edgeEyeWastes} 次靠边（X 或 Y < 50）仍开了天眼，这类点位面积小，直接扫图更省钱。`);
  }

  // 2. 未绑月光的高频推荐图
  const highFreqMoon = stats.mapCounts.find(
    (m) => m.count >= 2 && ZHUAGUI_MAPS[m.mapId]?.moonRecommended && !moonMaps.includes(m.mapId),
  );
  if (highFreqMoon) {
    tips.push(`「${highFreqMoon.name}」已出现 ${highFreqMoon.count} 次且未勾选月光，绑定后可显著压缩跑图时间。`);
  }

  // 3. 高开眼率地图止损建议
  const highEyeMap = stats.mapCounts.find((m) => m.count >= 3 && m.eyeRate >= 70);
  if (highEyeMap) {
    tips.push(`「${highEyeMap.name}」开眼率达 ${highEyeMap.eyeRate}%，建议到点直接开眼止损，省去瞎转时间。`);
  }

  // 4. 效率评价
  if (stats.hourCount >= 18) {
    tips.push(`近 1 小时完成 ${stats.hourCount} 只（省眼率 ${stats.eyeSavedRate}%），节奏非常稳定。`);
  } else if (stats.avgDurationSec > 160) {
    tips.push(`当前平均耗时 ${formatDuration(stats.avgDurationSec)}/只，优先优化导标旗/月光与抗性集火。`);
  }

  if (tips.length === 0) {
    tips.push(`当前省眼率 ${stats.eyeSavedRate}%，继续保持按推荐顺序先抓直达目标。`);
  }
  return tips.slice(0, 4);
}
