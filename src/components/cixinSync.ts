import type { BoardState, CixinPrefs, EngineResult, StrategyMode } from "./cixinEngine";

export const CIXIN_EV = {
  /** 主窗口 → 悬浮小窗：推送最新盘面与推荐结果 */
  boardUpdated: "cixin-board-updated",
  /** 悬浮小窗 → 主窗口：请求切换推荐策略 */
  setStrategy: "cixin-set-strategy",
  /** 悬浮小窗 → 主窗口：小窗挂载就绪，请求同步当前盘面 */
  overlayReady: "cixin-overlay-ready",
  /** 悬浮小窗 → 主窗口：请求启停当前实时识别 */
  toggleCapture: "cixin-toggle-capture",
  /** 悬浮小窗 → 主窗口：请求关闭/停止 */
  overlayClosed: "cixin-overlay-closed",
} as const;

export interface CixinOverlayPayload {
  board: BoardState;
  strategy: StrategyMode;
  prefs: CixinPrefs;
  sharing: boolean;
  canToggleCapture?: boolean;
  result: EngineResult;
  statusText?: string;
  currentLocationName?: string;
}

/** 归一化棋盘框选区域（0~1 比例坐标） */
export interface BoardCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PREFS_KEY = "xuanzhi-cixin-prefs";
const BOARD_CROPS_KEY = "xuanzhi-cixin-board-crops";
const OVERLAY_SIZE_KEY = "xuanzhi-cixin-overlay-size";
const DEFAULT_CROP_SOURCE_KEY = "__default__";

export function isValidBoardCropRect(rect: BoardCropRect | null | undefined): rect is BoardCropRect {
  if (!rect) return false;
  const { x, y, w, h } = rect;
  if (![x, y, w, h].every((v) => typeof v === "number" && Number.isFinite(v))) return false;
  return x >= 0 && y >= 0 && w >= 0.12 && h >= 0.12 && x + w <= 1.0001 && y + h <= 1.0001;
}

export function normalizeBoardSourceKey(sourceKey?: string | null): string {
  const trimmed = sourceKey?.trim() ?? "";
  return trimmed || DEFAULT_CROP_SOURCE_KEY;
}

function readAllBoardCrops(): Record<string, BoardCropRect> {
  try {
    const raw = localStorage.getItem(BOARD_CROPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, BoardCropRect> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidBoardCropRect(v as BoardCropRect)) {
        out[k] = v as BoardCropRect;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadBoardCropRect(sourceKey?: string | null): BoardCropRect | null {
  const all = readAllBoardCrops();
  const key = normalizeBoardSourceKey(sourceKey);
  return all[key] ?? null;
}

export function saveBoardCropRect(sourceKey: string | null | undefined, rect: BoardCropRect): void {
  if (!isValidBoardCropRect(rect)) return;
  try {
    const all = readAllBoardCrops();
    const key = normalizeBoardSourceKey(sourceKey);
    const clean: BoardCropRect = {
      x: Math.max(0, Math.min(1, rect.x)),
      y: Math.max(0, Math.min(1, rect.y)),
      w: Math.max(0, Math.min(1 - rect.x, rect.w)),
      h: Math.max(0, Math.min(1 - rect.y, rect.h)),
    };
    all[key] = clean;
    localStorage.setItem(BOARD_CROPS_KEY, JSON.stringify(all));
  } catch {
    // 忽略浏览器存储限制
  }
}

export function removeBoardCropRect(sourceKey?: string | null): void {
  try {
    const all = readAllBoardCrops();
    const key = normalizeBoardSourceKey(sourceKey);
    delete all[key];
    localStorage.setItem(BOARD_CROPS_KEY, JSON.stringify(all));
  } catch {
    // 忽略浏览器存储限制
  }
}

export interface OverlayWindowSize {
  width: number;
  height: number;
}

export const OVERLAY_MIN_SIZE: OverlayWindowSize = { width: 292, height: 360 };
export const OVERLAY_DEFAULT_SIZE: OverlayWindowSize = { width: 292, height: 416 };

export function loadSavedOverlaySize(): OverlayWindowSize {
  try {
    const raw = localStorage.getItem(OVERLAY_SIZE_KEY);
    if (!raw) return OVERLAY_DEFAULT_SIZE;
    const parsed = JSON.parse(raw) as Partial<OverlayWindowSize>;
    const width =
      typeof parsed.width === "number" && Number.isFinite(parsed.width)
        ? Math.min(1200, Math.max(OVERLAY_MIN_SIZE.width, Math.round(parsed.width)))
        : OVERLAY_DEFAULT_SIZE.width;
    const height =
      typeof parsed.height === "number" && Number.isFinite(parsed.height)
        ? Math.min(1200, Math.max(OVERLAY_MIN_SIZE.height, Math.round(parsed.height)))
        : OVERLAY_DEFAULT_SIZE.height;
    return { width, height };
  } catch {
    return OVERLAY_DEFAULT_SIZE;
  }
}

export function saveOverlaySize(width: number, height: number): void {
  try {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const safe: OverlayWindowSize = {
      width: Math.min(1200, Math.max(OVERLAY_MIN_SIZE.width, Math.round(width))),
      height: Math.min(1200, Math.max(OVERLAY_MIN_SIZE.height, Math.round(height))),
    };
    localStorage.setItem(OVERLAY_SIZE_KEY, JSON.stringify(safe));
  } catch {
    // 忽略浏览器存储限制
  }
}

export function loadSavedCixinPrefs(defaults: CixinPrefs): CixinPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    return {
      avoidSlowTasks: typeof p.avoidSlowTasks === "boolean" ? p.avoidSlowTasks : defaults.avoidSlowTasks,
      hasWestFlags: typeof p.hasWestFlags === "boolean" ? p.hasWestFlags : defaults.hasWestFlags,
      speedBias: p.speedBias === "travel" || p.speedBias === "quadrant" || p.speedBias === "balanced" ? p.speedBias : defaults.speedBias,
    };
  } catch {
    return defaults;
  }
}

export function saveCixinPrefs(prefs: CixinPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略
  }
}

export interface CixinBackgroundState {
  active: boolean;
  label: string;
}

const CIXIN_BG_EV = "xuanzhi-cixin-bg-state";
let currentCixinBg: CixinBackgroundState = { active: false, label: "" };

export function getCixinBackgroundState(): CixinBackgroundState {
  return currentCixinBg;
}

export function setCixinBackgroundState(next: CixinBackgroundState): void {
  if (currentCixinBg.active === next.active && currentCixinBg.label === next.label) return;
  currentCixinBg = next;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<CixinBackgroundState>(CIXIN_BG_EV, { detail: next }));
  }
}

export function subscribeCixinBackgroundState(
  listener: (state: CixinBackgroundState) => void,
): () => void {
  listener(currentCixinBg);
  const handler = (ev: Event) => {
    listener((ev as CustomEvent<CixinBackgroundState>).detail);
  };
  window.addEventListener(CIXIN_BG_EV, handler);
  return () => {
    window.removeEventListener(CIXIN_BG_EV, handler);
  };
}
