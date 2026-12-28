import { BOARD_CELL_DATA, MAP_DEFS, TASK_META, type MapId, type TaskKind } from "./cixinData";
import { resolveBestRoute, type ResolvedRoute } from "./cixinRoutes";

export type CellOwner = 0 | 1 | 2; // 0: 空, 1: 白子(善·我方), 2: 黑子(恶·系统)
export type BoardState = CellOwner[]; // 长度 64，row 0..7 * 8 + col 0..7
export type StrategyMode = "speed" | "win" | "draw";
export type SpeedBias = "balanced" | "travel" | "quadrant";

export interface CurrentLocation {
  mapId: MapId;
  x?: number;
  y?: number;
  source: "ocr_hud" | "auto_diff" | "new_board" | "manual";
}

export interface CixinPrefs {
  avoidSlowTasks: boolean;
  hasWestFlags: boolean;
  speedBias: SpeedBias;
}

export const DEFAULT_CIXIN_PREFS: CixinPrefs = {
  avoidSlowTasks: true,
  hasWestFlags: false,
  speedBias: "balanced",
};

export interface BoardCounts {
  white: number;
  black: number;
  empty: number;
}

export interface MoveRecommendation {
  rank: 1 | 2 | 3;
  idx: number;
  label: string;
  scene: string;
  x: number;
  y: number;
  task?: TaskKind;
  flips: number;
  tags: string[];
  reason: string;
  tip: string;
  score: number;
  route?: ResolvedRoute;
}

export interface EngineResult {
  counts: BoardCounts;
  legalMoves: number[];
  recommendations: MoveRecommendation[];
  status: "ready" | "no_moves" | "game_over";
}

const SIZE = 8;
const DIRS: readonly [number, number][] = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

// 经典黑白棋静态位置权重
const POS_WEIGHTS = [
  120, -20,  20,   5,   5,  20, -20, 120,
  -20, -45,  -5,  -5,  -5,  -5, -45, -20,
   20,  -5,  15,   3,   3,  15,  -5,  20,
    5,  -5,   3,   3,   3,   3,  -5,   5,
    5,  -5,   3,   3,   3,   3,  -5,   5,
   20,  -5,  15,   3,   3,  15,  -5,  20,
  -20, -45,  -5,  -5,  -5,  -5, -45, -20,
  120, -20,  20,   5,   5,  20, -20, 120,
];

const CORNER_ADJACENT: readonly [number, readonly number[]][] = [
  [0, [1, 8, 9]],
  [7, [6, 14, 15]],
  [56, [48, 49, 57]],
  [63, [54, 55, 62]],
];

export function cellLabel(idx: number): string {
  const r = Math.floor(idx / SIZE);
  const c = idx % SIZE;
  return `${String.fromCharCode(65 + c)}${r + 1}`;
}

export function createInitialBoard(): BoardState {
  const board: BoardState = new Array<CellOwner>(64).fill(0);
  // D4(3,3)=白, E4(3,4)=黑, D5(4,3)=黑, E5(4,4)=白
  board[3 * SIZE + 3] = 1;
  board[3 * SIZE + 4] = 2;
  board[4 * SIZE + 3] = 2;
  board[4 * SIZE + 4] = 1;
  return board;
}

export function countBoard(board: readonly CellOwner[]): BoardCounts {
  let white = 0;
  let black = 0;
  let empty = 0;
  for (let i = 0; i < 64; i++) {
    if (board[i] === 1) white++;
    else if (board[i] === 2) black++;
    else empty++;
  }
  return { white, black, empty };
}

/**
 * 通过对比前后两张截图的棋盘差值，自动反推玩家刚做完任务所处的地图与坐标。
 * 返回值约定：
 * - CurrentLocation: 明确推断出新位置（唯一新增白子，或重开新棋盘回到朱紫国）；
 * - undefined: 盘面未推进（无新增白子），调用方应保留当前位置记忆；
 * - null: 跳过了多个回合（新增白子 >= 2）无法确定最后一步在哪，调用方应清空旧记忆避免误导。
 */
export function inferLocationFromBoardDiff(
  prev: readonly CellOwner[],
  next: readonly CellOwner[],
): CurrentLocation | null | undefined {
  const prevC = countBoard(prev);
  const nextC = countBoard(next);
  const prevTotal = prevC.white + prevC.black;
  const nextTotal = nextC.white + nextC.black;

  if (nextTotal < prevTotal || (nextTotal <= 5 && prevTotal > 5)) {
    return { mapId: "zz", x: 105, y: 62, source: "new_board" };
  }

  const newWhites: number[] = [];
  for (let i = 0; i < 64; i++) {
    if (prev[i] === 0 && next[i] === 1) {
      newWhites.push(i);
    }
  }

  if (newWhites.length === 0) {
    return undefined;
  }
  if (newWhites.length === 1) {
    const data = BOARD_CELL_DATA[cellLabel(newWhites[0])];
    if (data) {
      return { mapId: data.mapId, x: data.x, y: data.y, source: "auto_diff" };
    }
    return undefined;
  }
  // 跳过多个回合时无法确定最终停在哪张图，返回 null 清空过期位置
  return null;
}

export function getFlips(board: readonly CellOwner[], idx: number, player: 1 | 2): number[] {
  if (idx < 0 || idx >= 64 || board[idx] !== 0) return [];
  const opp: CellOwner = player === 1 ? 2 : 1;
  const r0 = Math.floor(idx / SIZE);
  const c0 = idx % SIZE;
  const flips: number[] = [];

  for (const [dr, dc] of DIRS) {
    let r = r0 + dr;
    let c = c0 + dc;
    const line: number[] = [];
    while (r >= 0 && r < SIZE && c >= 0 && c < SIZE) {
      const p = r * SIZE + c;
      if (board[p] === opp) {
        line.push(p);
      } else if (board[p] === player) {
        if (line.length > 0) flips.push(...line);
        break;
      } else {
        break;
      }
      r += dr;
      c += dc;
    }
  }
  return flips;
}

export function getLegalMoves(board: readonly CellOwner[], player: 1 | 2): number[] {
  const moves: number[] = [];
  for (let i = 0; i < 64; i++) {
    if (board[i] === 0 && getFlips(board, i, player).length > 0) {
      moves.push(i);
    }
  }
  return moves;
}

export function applyMove(board: readonly CellOwner[], idx: number, player: 1 | 2): BoardState | null {
  const flips = getFlips(board, idx, player);
  if (flips.length === 0) return null;
  const next = board.slice();
  next[idx] = player;
  for (const f of flips) next[f] = player;
  return next;
}

function evaluateOthello(board: readonly CellOwner[], player: 1 | 2, mode: StrategyMode): number {
  const opp: 1 | 2 = player === 1 ? 2 : 1;
  const counts = countBoard(board);
  const myCount = player === 1 ? counts.white : counts.black;
  const oppCount = player === 1 ? counts.black : counts.white;

  if (counts.empty === 0) {
    const diff = myCount - oppCount;
    if (mode === "draw") {
      return diff === 0 ? 100_000 : -Math.abs(diff) * 2_000;
    }
    return diff > 0 ? 50_000 + diff * 100 : diff === 0 ? 0 : -50_000 + diff * 100;
  }

  let posScore = 0;
  for (let i = 0; i < 64; i++) {
    if (board[i] === player) posScore += POS_WEIGHTS[i];
    else if (board[i] === opp) posScore -= POS_WEIGHTS[i];
  }

  // 若金角已被占据，解除对应 C/X 位惩罚
  for (const [corner, adj] of CORNER_ADJACENT) {
    if (board[corner] !== 0) {
      for (const a of adj) {
        if (board[a] === player) posScore -= POS_WEIGHTS[a] - 8;
        else if (board[a] === opp) posScore += POS_WEIGHTS[a] - 8;
      }
    }
  }

  const myMob = getLegalMoves(board, player).length;
  const oppMob = getLegalMoves(board, opp).length;
  const mobScore = (myMob - oppMob) * 14;

  if (mode === "draw") {
    // 控平局模式：中后期优先保持双方子数接近
    const balanceWeight = counts.empty <= 20 ? 22 : 6;
    return -Math.abs(myCount - oppCount) * balanceWeight + mobScore * 0.5 + posScore * 0.25;
  }

  const countWeight = counts.empty <= 14 ? 10 : -2; // 前中期少翻子（保留行动力），残局多抢子
  return posScore + mobScore + (myCount - oppCount) * countWeight;
}

function negamax(
  board: readonly CellOwner[],
  depth: number,
  alpha: number,
  beta: number,
  player: 1 | 2,
  mode: StrategyMode,
  passedLast: boolean,
): number {
  const counts = countBoard(board);
  if (depth === 0 || counts.empty === 0) {
    return evaluateOthello(board, player, mode);
  }

  const moves = getLegalMoves(board, player);
  const opp: 1 | 2 = player === 1 ? 2 : 1;

  if (moves.length === 0) {
    if (passedLast) {
      // 双方均无棋可走，提前终局
      const myCount = player === 1 ? counts.white : counts.black;
      const oppCount = player === 1 ? counts.black : counts.white;
      const diff = myCount - oppCount;
      if (mode === "draw") return diff === 0 ? 100_000 : -Math.abs(diff) * 2_000;
      return diff > 0 ? 50_000 + diff * 100 : diff === 0 ? 0 : -50_000 + diff * 100;
    }
    return -negamax(board, depth, -beta, -alpha, opp, mode, true);
  }

  // 简单排序：角点与高权重点优先，提升剪枝效率
  moves.sort((a, b) => POS_WEIGHTS[b] - POS_WEIGHTS[a]);

  let best = -Infinity;
  for (const m of moves) {
    const next = applyMove(board, m, player)!;
    const val = -negamax(next, depth - 1, -beta, -alpha, opp, mode, false);
    if (val > best) best = val;
    if (val > alpha) alpha = val;
    if (alpha >= beta) break;
  }
  return best;
}

const ARRIVAL_POINTS: Partial<Record<MapId, readonly { x: number; y: number; tag?: string }[]>> = {
  csjw: [{ x: 146, y: 158, tag: "近长寿出口" }],
  hgs: [{ x: 16, y: 12, tag: "近傲来入口" }],
  dhw: [
    { x: 64, y: 112, tag: "小图近点" },
    { x: 10, y: 58, tag: "小图近点" },
  ],
  jy: [
    { x: 63, y: 115, tag: "飞行符直达" },
    { x: 274, y: 54, tag: "近东海湾" },
    { x: 18, y: 128, tag: "近野外" },
  ],
  jnyw: [
    { x: 18, y: 108, tag: "近长安东门" },
    { x: 146, y: 16, tag: "近建邺出口" },
  ],
  jw: [
    { x: 18, y: 14, tag: "近朱紫出口" },
    { x: 620, y: 40, tag: "近国境出口" },
  ],
  gj: [
    { x: 218, y: 188, tag: "近长安驿站" },
    { x: 326, y: 292, tag: "近长安西门" },
  ],
};

function nearestArrivalInfo(
  mapId: keyof typeof MAP_DEFS,
  x: number,
  y: number,
): { dist: number; tag?: string } {
  const custom = ARRIVAL_POINTS[mapId];
  if (custom && custom.length > 0) {
    let best = Infinity;
    let bestTag: string | undefined;
    for (const pt of custom) {
      const d = Math.hypot(x - pt.x, y - pt.y);
      if (d < best) {
        best = d;
        bestTag = pt.tag;
      }
    }
    return { dist: best, tag: bestTag };
  }
  const map = MAP_DEFS[mapId];
  const exits = map.landmarks.filter((lm) => lm.kind === "exit");
  if (exits.length === 0) return { dist: Math.hypot(map.width * 0.5, map.height * 0.5) };
  let best = Infinity;
  for (const ex of exits) {
    const d = Math.hypot(x - ex.x, y - ex.y);
    if (d < best) best = d;
  }
  return { dist: best };
}

interface EfficiencyDetail {
  travelScore: number;
  quadScore: number;
  taskScore: number;
  tags: string[];
}

export function evaluateCellEfficiency(
  idx: number,
  prefs: CixinPrefs,
  currentLocation: CurrentLocation | null = null,
): EfficiencyDetail {
  const label = cellLabel(idx);
  const data = BOARD_CELL_DATA[label];
  if (!data) {
    return { travelScore: 0, quadScore: 0, taskScore: 0, tags: [] };
  }

  const row = Math.floor(idx / SIZE);
  const col = idx % SIZE;
  const map = MAP_DEFS[data.mapId];
  const tags: string[] = [];

  // 1. 跑路便捷分（仅当同图且有坐标且距离 <= 85 步时才优先于导标旗；远点直接按导标旗/真实入口算）
  let travelScore = 0;
  const { dist: exitDist, tag: arrivalTag } = nearestArrivalInfo(data.mapId, data.x, data.y);
  const sameMapDist =
    currentLocation &&
    data.mapId === currentLocation.mapId &&
    currentLocation.x !== undefined &&
    currentLocation.y !== undefined
      ? Math.hypot(data.x - currentLocation.x, data.y - currentLocation.y)
      : null;

  if (sameMapDist !== null && sameMapDist <= 85) {
    travelScore = sameMapDist <= 45 ? 52 : Math.round(52 - (sameMapDist - 45) * 0.45);
    tags.push(sameMapDist <= 45 ? "同图极近" : "同图近点");
  } else if (data.mapId === "zz") {
    travelScore = 44;
    tags.push("导标旗直达");
  } else if (data.mapId === "al" || data.mapId === "cs") {
    travelScore = 38;
    tags.push("导标旗直达");
  } else if (data.mapId === "xl" || data.mapId === "bx") {
    if (prefs.hasWestFlags) {
      travelScore = 34;
      tags.push("导标旗直达");
    } else {
      travelScore = Math.round(4 - exitDist * 0.12);
    }
  } else if (data.mapId === "jy") {
    travelScore = Math.round(25 - exitDist * 0.06);
    if (exitDist <= 95 && arrivalTag) tags.push(arrivalTag);
    else tags.push("飞行符直达");
  } else if (data.mapId === "dhw") {
    travelScore = Math.round(18 - exitDist * 0.10);
    if (exitDist <= 45) tags.push("小图近点");
  } else if (data.mapId === "hgs") {
    travelScore = Math.round(15 - exitDist * 0.15);
    if (exitDist <= 45) tags.push("近傲来入口");
    else if (exitDist > 100) tags.push("远点跑图");
  } else if (data.mapId === "csjw") {
    travelScore = Math.round(12 - exitDist * 0.16);
    if (exitDist <= 55) tags.push("近长寿出口");
    else if (exitDist > 100) tags.push("远点跑图");
  } else if (data.mapId === "jnyw") {
    travelScore = Math.round(12 - exitDist * 0.12);
    if (exitDist > 95) tags.push("远点跑图");
  } else if (data.mapId === "jw") {
    travelScore = Math.round(6 - exitDist * 0.14);
    if (exitDist <= 50 && arrivalTag) tags.push(arrivalTag);
    else tags.push("远点跑图");
  } else if (data.mapId === "gj") {
    travelScore = Math.round(-6 - exitDist * 0.10);
    if (exitDist > 110) tags.push("远点跑图");
  }

  // 2. 象限怪数分
  let quadScore = 0;
  if (row < 4 && col < 4) {
    quadScore = 18;
    tags.push("6怪左上");
  } else if (row < 4 && col >= 4) {
    quadScore = 12;
    tags.push("6怪右上");
  } else if (row >= 4 && col < 4) {
    quadScore = 2;
    tags.push("8怪左下");
  } else {
    quadScore = -6;
    tags.push("8怪右下");
  }

  // 3. 任务类型分
  let taskScore = 0;
  if (data.task === "archery") {
    taskScore = 14;
    tags.push("射箭免战");
  } else if (data.task === "battle") {
    taskScore = 10;
    if (map.fixedBattle) tags.push("固定战斗");
  } else if (data.task === "rps" || data.task === "seed") {
    taskScore = prefs.avoidSlowTasks ? -20 : 0;
  }

  return { travelScore, quadScore, taskScore, tags };
}

export function recommendMoves(
  board: readonly CellOwner[],
  mode: StrategyMode = "speed",
  prefs: CixinPrefs = DEFAULT_CIXIN_PREFS,
  currentLocation: CurrentLocation | null = null,
): EngineResult {
  const counts = countBoard(board);
  const legalMoves = getLegalMoves(board, 1);

  if (counts.empty === 0) {
    return { counts, legalMoves: [], recommendations: [], status: "game_over" };
  }
  if (legalMoves.length === 0) {
    return { counts, legalMoves: [], recommendations: [], status: "no_moves" };
  }

  const searchDepth = counts.empty <= 10 ? counts.empty : 4;
  const othelloScores = new Map<number, number>();
  let bestOthello = -Infinity;

  for (const m of legalMoves) {
    const next = applyMove(board, m, 1)!;
    const val = -negamax(next, searchDepth - 1, -Infinity, Infinity, 2, mode, false);
    othelloScores.set(m, val);
    if (val > bestOthello) bestOthello = val;
  }

  const scored = legalMoves.map((idx) => {
    const label = cellLabel(idx);
    const data = BOARD_CELL_DATA[label];
    const flips = getFlips(board, idx, 1).length;
    const othello = othelloScores.get(idx) ?? 0;
    const eff = evaluateCellEfficiency(idx, prefs, currentLocation);

    let total = othello;
    const tags = [...eff.tags];

    // 标出金角 / 危险X位
    const r = Math.floor(idx / SIZE);
    const c = idx % SIZE;
    const isCorner = (r === 0 || r === 7) && (c === 0 || c === 7);
    const isX = (r === 1 || r === 6) && (c === 1 || c === 6);
    if (isCorner) tags.unshift("金角必抢");
    else if (isX) tags.push("慎踩X位");

    if (mode === "speed") {
      const travelW = prefs.speedBias === "travel" ? 2.6 : prefs.speedBias === "quadrant" ? 1.2 : 2.0;
      const quadW = prefs.speedBias === "quadrant" ? 2.2 : prefs.speedBias === "travel" ? 0.8 : 1.2;
      const effTotal = eff.travelScore * travelW + eff.quadScore * quadW + eff.taskScore * 1.4;

      // 黑白棋安全护栏：大幅落后最优局面的步数给惩罚，避免送角崩盘
      const drop = bestOthello - othello;
      const safetyPenalty = drop > 85 ? (drop - 85) * 1.8 : 0;
      total = effTotal - safetyPenalty + Math.max(-40, Math.min(40, othello * 0.2));
    }

    const taskLabel = data?.task ? TASK_META[data.task].label : "";
    const tip = data?.task ? TASK_META[data.task].tip : "按推荐位置点击落子。";
    const reasonParts = tags.slice(0, 3);
    if (taskLabel && !reasonParts.some((t) => t.includes(taskLabel))) {
      reasonParts.push(taskLabel);
    }

    const route = resolveBestRoute(idx, prefs, currentLocation) ?? undefined;
    return {
      idx,
      label,
      scene: data?.scene ?? "棋盘格",
      x: data?.x ?? 0,
      y: data?.y ?? 0,
      task: data?.task,
      flips,
      tags: reasonParts,
      reason: reasonParts.join(" · "),
      tip,
      score: Math.round(total),
      route,
    };
  });

  scored.sort((a, b) => b.score - a.score || b.flips - a.flips);

  const recommendations: MoveRecommendation[] = scored.slice(0, 3).map((item, i) => ({
    ...item,
    rank: (i + 1) as 1 | 2 | 3,
  }));

  return {
    counts,
    legalMoves,
    recommendations,
    status: "ready",
  };
}
