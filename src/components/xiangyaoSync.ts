import type {
  ActiveXiangyaoTask,
  XiangyaoActionKind,
  XiangyaoMapId,
  XiangyaoMonsterId,
} from "./xiangyaoData";

export const XIANGYAO_EV = {
  stateUpdated: "xiangyao-state-updated",
  overlayReady: "xiangyao-overlay-ready",
  markDone: "xiangyao-mark-done",
  toggleCapture: "xiangyao-toggle-capture",
  overlayClosed: "xiangyao-overlay-closed",
} as const;

export const XIANGYAO_OVERLAY_PILL_SIZE = { width: 256, height: 44 };
export const XIANGYAO_OVERLAY_PILL_WIDE_SIZE = { width: 292, height: 44 };
export const XIANGYAO_OVERLAY_DEFAULT_SIZE = { width: 296, height: 320 };

const PREFS_KEY = "xuanzhi-xiangyao-prefs-v1";
const OVERLAY_SIZE_KEY = "xuanzhi-xiangyao-overlay-size-v1";

export interface XiangyaoLogEntry {
  id: string;
  ts: number;
  monsterId: XiangyaoMonsterId;
  actionKind: XiangyaoActionKind;
  mapId: XiangyaoMapId | null;
  rawMapName: string;
  x: number | null;
  y: number | null;
  relocateCount: number;
  durationSec?: number;
  source: "manual" | "ocr";
  settleMode: "manual" | "auto_replaced" | "auto_vanished";
  outcome: "confirmed" | "unverified";
}

export interface XiangyaoLogFile {
  version: 1;
  entries: XiangyaoLogEntry[];
}

export interface XiangyaoPrefs {
  autoSettle: boolean;
  showSpawnCountdown: boolean;
  /** 可选手动裁剪区域（相对画面宽高 0~1），为空时自动扫描右侧任务栏 */
  cropRect: { x: number; y: number; w: number; h: number };
  /** 是否已通过可视化框选锁定任务栏区域 */
  panelLocked?: boolean;
  ocrModelId: string;
  gpuEnabled: boolean;
}

export const DEFAULT_XIANGYAO_PREFS: XiangyaoPrefs = {
  autoSettle: true,
  showSpawnCountdown: true,
  cropRect: { x: 0.68, y: 0.12, w: 0.31, h: 0.48 },
  panelLocked: false,
  ocrModelId: "ocr-small",
  gpuEnabled: true,
};

export function loadXiangyaoPrefs(): XiangyaoPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_XIANGYAO_PREFS, cropRect: { ...DEFAULT_XIANGYAO_PREFS.cropRect } };
    const p = JSON.parse(raw) as Partial<XiangyaoPrefs>;
    const r = p.cropRect;
    const validRect =
      r &&
      [r.x, r.y, r.w, r.h].every(Number.isFinite) &&
      r.x >= 0 &&
      r.y >= 0 &&
      r.w >= 0.04 &&
      r.w <= 0.65 &&
      r.h >= 0.04 &&
      r.h <= 0.85 &&
      r.w * r.h <= 0.45 &&
      r.x + r.w <= 1.001 &&
      r.y + r.h <= 1.001;
    return {
      autoSettle: typeof p.autoSettle === "boolean" ? p.autoSettle : DEFAULT_XIANGYAO_PREFS.autoSettle,
      showSpawnCountdown:
        typeof p.showSpawnCountdown === "boolean" ? p.showSpawnCountdown : DEFAULT_XIANGYAO_PREFS.showSpawnCountdown,
      cropRect: validRect ? { ...r } : { ...DEFAULT_XIANGYAO_PREFS.cropRect },
      panelLocked: typeof p.panelLocked === "boolean" ? p.panelLocked : false,
      ocrModelId: typeof p.ocrModelId === "string" && p.ocrModelId ? p.ocrModelId : DEFAULT_XIANGYAO_PREFS.ocrModelId,
      gpuEnabled: typeof p.gpuEnabled === "boolean" ? p.gpuEnabled : DEFAULT_XIANGYAO_PREFS.gpuEnabled,
    };
  } catch {
    return { ...DEFAULT_XIANGYAO_PREFS, cropRect: { ...DEFAULT_XIANGYAO_PREFS.cropRect } };
  }
}

export function saveXiangyaoPrefs(prefs: XiangyaoPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略存储配额限制
  }
}

export function loadSavedXiangyaoOverlaySize(): { width: number; height: number } {
  try {
    const raw = localStorage.getItem(OVERLAY_SIZE_KEY);
    if (!raw) return { ...XIANGYAO_OVERLAY_DEFAULT_SIZE };
    const p = JSON.parse(raw) as { width?: number; height?: number };
    const w = typeof p.width === "number" && Number.isFinite(p.width) ? Math.min(640, Math.max(248, p.width)) : 296;
    const h = typeof p.height === "number" && Number.isFinite(p.height) ? Math.min(640, Math.max(260, p.height)) : 320;
    return { width: Math.round(w), height: Math.round(h) };
  } catch {
    return { ...XIANGYAO_OVERLAY_DEFAULT_SIZE };
  }
}

export function saveXiangyaoOverlaySize(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return;
  const w = Math.round(Math.min(640, Math.max(248, width)));
  const h = Math.round(Math.min(640, Math.max(260, height)));
  try {
    localStorage.setItem(OVERLAY_SIZE_KEY, JSON.stringify({ width: w, height: h }));
  } catch {
    // 忽略存储配额限制
  }
}

export function sanitizeXiangyaoLogEntries(raw: unknown): XiangyaoLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: XiangyaoLogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Partial<XiangyaoLogEntry>;
    if (typeof e.id !== "string" || typeof e.ts !== "number" || !Number.isFinite(e.ts)) continue;
    out.push({
      id: e.id,
      ts: e.ts,
      monsterId: e.monsterId ?? "unknown",
      actionKind: e.actionKind ?? "direct_battle",
      mapId: e.mapId ?? null,
      rawMapName: typeof e.rawMapName === "string" ? e.rawMapName : "",
      x: typeof e.x === "number" && Number.isFinite(e.x) ? e.x : null,
      y: typeof e.y === "number" && Number.isFinite(e.y) ? e.y : null,
      relocateCount: typeof e.relocateCount === "number" && e.relocateCount >= 0 ? e.relocateCount : 0,
      durationSec: typeof e.durationSec === "number" && Number.isFinite(e.durationSec) ? e.durationSec : undefined,
      source: e.source === "manual" ? "manual" : "ocr",
      settleMode:
        e.settleMode === "manual" || e.settleMode === "auto_replaced" || e.settleMode === "auto_vanished"
          ? e.settleMode
          : "auto_replaced",
      outcome: e.outcome === "unverified" ? "unverified" : "confirmed",
    });
  }
  return out;
}

export interface XiangyaoStats {
  todayCount: number;
  sessionCount: number;
  avgDurationSec: number;
  lastDurationSec: number;
  byMonster: Record<XiangyaoMonsterId, number>;
}

export function computeXiangyaoStats(entries: readonly XiangyaoLogEntry[], nowMs = Date.now()): XiangyaoStats {
  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  const dayStartMs = startOfDay.getTime();
  const sessionStartMs = nowMs - 3 * 3600 * 1000;

  let todayCount = 0;
  let sessionCount = 0;
  const durations: number[] = [];
  let lastDurationSec = 0;
  const byMonster: Record<XiangyaoMonsterId, number> = {
    qiaozhi: 0,
    mihuan: 0,
    qieruo: 0,
    mengyan: 0,
    unknown: 0,
  };

  for (const e of entries) {
    if (e.outcome === "unverified") continue;
    byMonster[e.monsterId] = (byMonster[e.monsterId] ?? 0) + 1;
    if (e.ts >= dayStartMs) todayCount += 1;
    if (e.ts >= sessionStartMs) sessionCount += 1;
    if (e.durationSec && e.durationSec > 0 && e.durationSec < 600) {
      durations.push(e.durationSec);
      if (!lastDurationSec) lastDurationSec = Math.round(e.durationSec);
    }
  }

  const avgDurationSec = durations.length
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
    : 0;

  return { todayCount, sessionCount, avgDurationSec, lastDurationSec, byMonster };
}

export interface XiangyaoOverlayPayload {
  activeTask: ActiveXiangyaoTask | null;
  sharing: boolean;
  canToggleCapture: boolean;
  sessionCount: number;
  avgDurationSec: number;
  lastDurationSec: number;
  showSpawnCountdown: boolean;
  statusText: string;
}

export function formatXiangyaoSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}分${r.toString().padStart(2, "0")}秒`;
}
