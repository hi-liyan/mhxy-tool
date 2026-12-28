import type { BoardState, CixinPrefs, EngineResult, StrategyMode } from "./cixinEngine";

export const CIXIN_EV = {
  /** 主窗口 → 悬浮小窗：推送最新盘面与推荐结果 */
  boardUpdated: "cixin-board-updated",
  /** 悬浮小窗 → 主窗口：请求切换推荐策略 */
  setStrategy: "cixin-set-strategy",
  /** 悬浮小窗 → 主窗口：小窗挂载就绪，请求同步当前盘面 */
  overlayReady: "cixin-overlay-ready",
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
  result: EngineResult;
  statusText?: string;
  currentLocationName?: string;
}

const PREFS_KEY = "xuanzhi-cixin-prefs";
const DIRS_KEY = "xuanzhi-cixin-dirs";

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
