import {
  applyMove,
  cellLabel,
  countBoard,
  getLegalMoves,
  type BoardState,
  type CellOwner,
  type CurrentLocation,
  type StrategyMode,
} from "./cixinEngine";

export interface CixinMatchLogEntry {
  ts: number;
  prevBoard: string;
  nextBoard: string;
  whiteMove: number | null;
  whiteLabel: string | null;
  blackMove: number | null;
  blackLabel: string | null;
  exactMatch: boolean;
  whiteAddedCount: number;
  blackAddedCount: number;
  prevLoc: { mapId: string; x?: number; y?: number; source: string } | null;
  ocrLoc: { mapId: string; x?: number; y?: number } | null;
  strategy: StrategyMode;
  recommendedTop1: string | null;
}

export interface TurnTransition {
  whiteMove: number | null;
  blackMove: number | null;
  exactMatch: boolean;
  whiteAddedCount: number;
  blackAddedCount: number;
}

const LOG_KEY = "xuanzhi-cixin-match-log";
const LOG_ENABLED_KEY = "xuanzhi-cixin-match-log-enabled";
const MAX_ENTRIES = 600;

function boardsEqual(a: readonly CellOwner[], b: readonly CellOwner[]): boolean {
  for (let i = 0; i < 64; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * 精确反推两张盘面之间发生的 `(白子落点, 黑子应手)`。
 * 优先穷举合法走法，确保在黑白子互相翻转时仍能 100% 还原真实落子格。
 */
export function inferTurnTransition(
  prev: readonly CellOwner[],
  next: readonly CellOwner[],
): TurnTransition | null {
  let whiteAddedCount = 0;
  let blackAddedCount = 0;
  for (let i = 0; i < 64; i++) {
    if (prev[i] === 0 && next[i] === 1) whiteAddedCount++;
    else if (prev[i] === 0 && next[i] === 2) blackAddedCount++;
  }

  const prevC = countBoard(prev);
  const nextC = countBoard(next);
  const prevTotal = prevC.white + prevC.black;
  const nextTotal = nextC.white + nextC.black;
  if (whiteAddedCount === 0 && blackAddedCount === 0 && nextTotal >= prevTotal) {
    return null;
  }
  // 明显是重开新棋盘，不记为正常推进回合
  if (nextTotal < prevTotal) {
    return null;
  }

  const delta = nextTotal - prevTotal;

  // 1) 常规 1 回合（白走 1 步 + 黑应 1 步）
  if (delta === 2) {
    const wMoves = getLegalMoves(prev, 1);
    for (const w of wMoves) {
      const afterW = applyMove(prev, w, 1);
      if (!afterW) continue;
      const bMoves = getLegalMoves(afterW, 2);
      for (const b of bMoves) {
        const afterB = applyMove(afterW, b, 2);
        if (afterB && boardsEqual(afterB, next)) {
          return { whiteMove: w, blackMove: b, exactMatch: true, whiteAddedCount, blackAddedCount };
        }
      }
    }
  }

  // 2) 仅白走 1 步（黑子无合法落点跳过，或尚未落子）
  if (delta === 1) {
    const wMoves = getLegalMoves(prev, 1);
    for (const w of wMoves) {
      const afterW = applyMove(prev, w, 1);
      if (afterW && boardsEqual(afterW, next)) {
        return { whiteMove: w, blackMove: null, exactMatch: true, whiteAddedCount, blackAddedCount };
      }
    }
    // 也可能是白子跳过、黑子单独落了 1 步
    const bMoves = getLegalMoves(prev, 2);
    for (const b of bMoves) {
      const afterB = applyMove(prev, b, 2);
      if (afterB && boardsEqual(afterB, next)) {
        return { whiteMove: null, blackMove: b, exactMatch: true, whiteAddedCount, blackAddedCount };
      }
    }
  }

  // 3) 无法精确匹配（如跳过多个回合或识图有误），仍记录原始盘面供离线排查
  return {
    whiteMove: null,
    blackMove: null,
    exactMatch: false,
    whiteAddedCount,
    blackAddedCount,
  };
}

export function buildMatchLogEntry(params: {
  ts?: number;
  prevBoard: BoardState;
  nextBoard: BoardState;
  prevLoc: CurrentLocation | null;
  ocrLoc: { mapId: string; x?: number; y?: number } | null;
  strategy: StrategyMode;
  recommendedTop1: string | null;
}): CixinMatchLogEntry | null {
  const transition = inferTurnTransition(params.prevBoard, params.nextBoard);
  if (!transition) return null;
  return {
    ts: params.ts ?? Date.now(),
    prevBoard: params.prevBoard.join(""),
    nextBoard: params.nextBoard.join(""),
    whiteMove: transition.whiteMove,
    whiteLabel: transition.whiteMove !== null ? cellLabel(transition.whiteMove) : null,
    blackMove: transition.blackMove,
    blackLabel: transition.blackMove !== null ? cellLabel(transition.blackMove) : null,
    exactMatch: transition.exactMatch,
    whiteAddedCount: transition.whiteAddedCount,
    blackAddedCount: transition.blackAddedCount,
    prevLoc: params.prevLoc
      ? {
          mapId: params.prevLoc.mapId,
          x: params.prevLoc.x,
          y: params.prevLoc.y,
          source: params.prevLoc.source,
        }
      : null,
    ocrLoc: params.ocrLoc
      ? {
          mapId: params.ocrLoc.mapId,
          x: params.ocrLoc.x,
          y: params.ocrLoc.y,
        }
      : null,
    strategy: params.strategy,
    recommendedTop1: params.recommendedTop1,
  };
}

export function loadMatchLogEnabled(): boolean {
  try {
    return localStorage.getItem(LOG_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveMatchLogEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(LOG_ENABLED_KEY, enabled ? "1" : "0");
  } catch {
    // 忽略浏览器存储限制
  }
}

export function loadMatchLog(): CixinMatchLogEntry[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CixinMatchLogEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveMatchLog(entries: CixinMatchLogEntry[]): void {
  try {
    const trimmed = entries.length > MAX_ENTRIES ? entries.slice(-MAX_ENTRIES) : entries;
    localStorage.setItem(LOG_KEY, JSON.stringify(trimmed));
  } catch {
    // 忽略浏览器存储限制
  }
}

export function clearMatchLog(): void {
  try {
    localStorage.removeItem(LOG_KEY);
  } catch {
    // 忽略
  }
}

export function formatMatchLogJsonl(entries: readonly CixinMatchLogEntry[]): string {
  return entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length > 0 ? "\n" : "");
}

export function downloadMatchLogJsonl(entries: readonly CixinMatchLogEntry[]): void {
  const date = new Date().toISOString().slice(0, 10);
  const blob = new Blob([formatMatchLogJsonl(entries)], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cixin-match-log-${date}.jsonl`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
