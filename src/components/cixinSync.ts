import type { BoardState, CixinPrefs, EngineResult, StrategyMode } from "./cixinEngine";

export const CIXIN_EV = {
  /** 主窗口 → 悬浮小窗：推送最新盘面与推荐结果 */
  boardUpdated: "cixin-board-updated",
  /** 悬浮小窗 → 主窗口：请求切换推荐策略 */
  setStrategy: "cixin-set-strategy",
  /** 悬浮小窗 → 主窗口：小窗挂载就绪，请求同步当前盘面 */
  overlayReady: "cixin-overlay-ready",
  /** 悬浮小窗 → 主窗口：请求启停当前实时共享或目录监听 */
  toggleCapture: "cixin-toggle-capture",
  /** 悬浮小窗 → 主窗口：请求关闭/停止 */
  overlayClosed: "cixin-overlay-closed",
  /** Rust → 主窗口：目录监听捕获到新增截图 */
  watcherImage: "cixin-watcher-image",
} as const;

export interface CixinOverlayPayload {
  board: BoardState;
  strategy: StrategyMode;
  prefs: CixinPrefs;
  watching: boolean;
  sharing?: boolean;
  canToggleCapture?: boolean;
  result: EngineResult;
  statusText?: string;
  currentLocationName?: string;
}

const PREFS_KEY = "xuanzhi-cixin-prefs";

export type WatcherOwner = "cixin" | "zhuagui" | null;
export const WATCHER_OWNER_EV = "xuanzhi-watcher-owner";
let currentWatcherOwner: WatcherOwner = null;

export function getWatcherOwner(): WatcherOwner {
  return currentWatcherOwner;
}

export function claimWatcher(owner: Exclude<WatcherOwner, null>): void {
  const prev = currentWatcherOwner;
  currentWatcherOwner = owner;
  if (prev !== owner && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<WatcherOwner>(WATCHER_OWNER_EV, { detail: owner }));
  }
}

export function releaseWatcher(owner: Exclude<WatcherOwner, null>): void {
  if (currentWatcherOwner !== owner) return;
  currentWatcherOwner = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<WatcherOwner>(WATCHER_OWNER_EV, { detail: null }));
  }
}
const DIRS_KEY = "xuanzhi-cixin-dirs";
const OVERLAY_SIZE_KEY = "xuanzhi-cixin-overlay-size";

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

export function loadSavedCixinDirs(): string[] {
  try {
    const raw = localStorage.getItem(DIRS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((s): s is string => typeof s === "string" && s.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export function saveCixinDirs(dirs: string[]): void {
  try {
    localStorage.setItem(DIRS_KEY, JSON.stringify(dirs));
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
