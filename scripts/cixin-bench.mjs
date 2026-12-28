/**
 * 慈心渡鬼（善恶棋盘）离线蒙特卡洛仿真基准脚本。
 *
 * 用途：不修改正式引擎，在多种“黑子 AI 假设”下横向对比：
 *   1. win           现有稳赢抢角模式
 *   2. speed-current 现有单步速刷模式
 *   3. greedy-cost   纯 1 步最小耗时（不看胜负、不看后续）
 *   4. cost-aware    候选：成本感知 2 步期望搜索 + 高密度同图簇保留
 *   5. cost-aware-w  候选：带弱胜率护栏的成本感知搜索（模拟首盘保胜）
 *
 * 运行方式：node scripts/cixin-bench.mjs [games=100]
 */
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && !specifier.endsWith(".mjs")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  applyMove,
  cellLabel,
  countBoard,
  createInitialBoard,
  getFlips,
  getLegalMoves,
  recommendMoves,
  DEFAULT_CIXIN_PREFS,
} = await import("../src/components/cixinEngine.ts");

const { BOARD_CELL_DATA, MAP_DEFS } = await import("../src/components/cixinData.ts");

const SIZE = 8;

// ─── 可复现随机源（Mulberry32） ────────────────────────────────────────────
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── 静态位置权重（与黑白棋常见启发一致） ─────────────────────────────────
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

// ─── 秒数成本模型（单位：秒，按典型 5 开效率队估算，可按需修改） ─────────
const ARRIVAL_POINTS = {
  csjw: [{ x: 146, y: 158 }], // 长寿村下出口
  hgs: [{ x: 16, y: 12 }],    // 傲来国右上入口
  dhw: [
    { x: 64, y: 112 },        // 傲来国下入口
    { x: 10, y: 58 },         // 建邺城东入口
  ],
  jy: [
    { x: 63, y: 115 },        // 飞行符
    { x: 274, y: 54 },        // 东海湾
    { x: 18, y: 128 },        // 江南野外
  ],
  jnyw: [
    { x: 18, y: 108 },        // 长安东门
    { x: 146, y: 16 },        // 建邺城
  ],
  jw: [
    { x: 18, y: 14 },         // 朱紫国出口
    { x: 620, y: 40 },        // 国境出口
  ],
  gj: [
    { x: 218, y: 188 },       // 长安驿站
    { x: 326, y: 292 },       // 长安西门
  ],
};

// 每单位坐标跑动约需秒数（含微小绕路）
const WALK_SEC_PER_UNIT = 0.085;

function nearestArrivalDist(mapId, x, y) {
  const custom = ARRIVAL_POINTS[mapId];
  if (custom && custom.length > 0) {
    let best = Infinity;
    for (const pt of custom) {
      const d = Math.hypot(x - pt.x, y - pt.y);
      if (d < best) best = d;
    }
    return best;
  }
  const map = MAP_DEFS[mapId];
  const exits = map.landmarks.filter((lm) => lm.kind === "exit");
  if (exits.length === 0) return Math.hypot(map.width * 0.5, map.height * 0.5);
  let best = Infinity;
  for (const ex of exits) {
    const d = Math.hypot(x - ex.x, y - ex.y);
    if (d < best) best = d;
  }
  return best;
}

function estimateTravelSeconds(prevLoc, nextIdx, prefs = DEFAULT_CIXIN_PREFS) {
  const data = BOARD_CELL_DATA[cellLabel(nextIdx)];
  if (!data) return 12;

  const sameMapDist =
    prevLoc && prevLoc.mapId === data.mapId && prevLoc.x !== undefined && prevLoc.y !== undefined
      ? Math.hypot(data.x - prevLoc.x, data.y - prevLoc.y)
      : null;

  // 飞旗 / 飞行符 / 过图基准耗时（秒）
  const exitDist = nearestArrivalDist(data.mapId, data.x, data.y);
  let tpCost;
  switch (data.mapId) {
    case "zz":
      tpCost = 2.5;
      break;
    case "al":
    case "cs":
      tpCost = 3.0;
      break;
    case "xl":
    case "bx":
      tpCost = prefs.hasWestFlags ? 3.5 : 10 + exitDist * WALK_SEC_PER_UNIT;
      break;
    case "jy":
      tpCost = 4.5 + Math.min(exitDist, 140) * WALK_SEC_PER_UNIT * 0.7;
      break;
    case "dhw":
      tpCost = 6.0 + exitDist * WALK_SEC_PER_UNIT;
      break;
    case "hgs":
      // 傲来旗飞门口 -> 进花果山
      tpCost = 6.5 + exitDist * WALK_SEC_PER_UNIT;
      break;
    case "csjw":
      // 长寿旗 -> 出长寿郊外
      tpCost = 6.5 + exitDist * WALK_SEC_PER_UNIT;
      break;
    case "jnyw":
      tpCost = 7.5 + exitDist * WALK_SEC_PER_UNIT;
      break;
    case "jw":
      tpCost = 9.0 + exitDist * WALK_SEC_PER_UNIT;
      break;
    case "gj":
      tpCost = 10.0 + exitDist * WALK_SEC_PER_UNIT;
      break;
    default:
      tpCost = 10.0;
  }

  // 如果已经在同图，可直接走过去；取“直接走”与“重新飞旗”的较快者
  if (sameMapDist !== null) {
    const walkCost = 1.0 + sameMapDist * WALK_SEC_PER_UNIT;
    return Math.min(walkCost, tpCost);
  }

  return tpCost;
}

function estimateTaskSeconds(nextIdx, prefs = DEFAULT_CIXIN_PREFS) {
  const data = BOARD_CELL_DATA[cellLabel(nextIdx)];
  if (!data) return 15;
  const row = Math.floor(nextIdx / SIZE);
  const col = nextIdx % SIZE;

  // 象限战斗耗时差异
  let battleSec;
  if (row < 4 && col < 4) battleSec = 14;       // 左上 6 怪（野鬼）
  else if (row < 4 && col >= 4) battleSec = 16; // 右上 6 怪（女娲）
  else if (row >= 4 && col < 4) battleSec = 20; // 左下 8 怪（左天将）
  else battleSec = 23;                          // 右下 8 怪（右天将）

  if (data.task === "archery") return 9;        // 射箭必胜免战
  if (data.task === "battle") return battleSec;
  // 猜拳 / 种种子：如果避开慢任务，通常直接切入战斗，略多 2~3 秒对话
  if (data.task === "rps" || data.task === "seed") {
    return prefs.avoidSlowTasks ? battleSec + 2.5 : 18;
  }
  return battleSec;
}

function estimateStepSeconds(prevLoc, nextIdx, prefs = DEFAULT_CIXIN_PREFS) {
  return estimateTravelSeconds(prevLoc, nextIdx, prefs) + estimateTaskSeconds(nextIdx, prefs);
}

// ─── 预先计算每张图在棋盘上的总格数，用于识别“高密度同图簇” ─────────────────
const MAP_CELL_COUNT = {};
for (const cell of Object.values(BOARD_CELL_DATA)) {
  MAP_CELL_COUNT[cell.mapId] = (MAP_CELL_COUNT[cell.mapId] || 0) + 1;
}

function locFromIdx(idx) {
  const d = BOARD_CELL_DATA[cellLabel(idx)];
  return d ? { mapId: d.mapId, x: d.x, y: d.y } : null;
}

// ─── 4 种黑子 AI 模型 ──────────────────────────────────────────────────────
function blackChooseRandom(board, legal, rng) {
  return legal[Math.floor(rng() * legal.length)];
}

function blackChooseMaxFlips(board, legal, rng) {
  let best = -1;
  let tied = [];
  for (const m of legal) {
    const f = getFlips(board, m, 2).length;
    if (f > best) {
      best = f;
      tied = [m];
    } else if (f === best) {
      tied.push(m);
    }
  }
  return tied[Math.floor(rng() * tied.length)];
}

function blackChoosePositional(board, legal, rng) {
  let best = -Infinity;
  let tied = [];
  for (const m of legal) {
    const f = getFlips(board, m, 2).length;
    const score = POS_WEIGHTS[m] * 2 + f * 3;
    if (score > best) {
      best = score;
      tied = [m];
    } else if (score === best) {
      tied.push(m);
    }
  }
  return tied[Math.floor(rng() * tied.length)];
}

function evalBoardFor(board, player) {
  const opp = player === 1 ? 2 : 1;
  const c = countBoard(board);
  const my = player === 1 ? c.white : c.black;
  const op = player === 1 ? c.black : c.white;
  if (c.empty === 0) return my > op ? 5000 + (my - op) * 10 : my === op ? 0 : -5000 + (my - op) * 10;
  let s = 0;
  for (let i = 0; i < 64; i++) {
    if (board[i] === player) s += POS_WEIGHTS[i];
    else if (board[i] === opp) s -= POS_WEIGHTS[i];
  }
  const mob = (getLegalMoves(board, player).length - getLegalMoves(board, opp).length) * 12;
  const w = c.empty <= 14 ? 8 : -1;
  return s + mob + (my - op) * w;
}

function blackChooseStrong(board, legal) {
  let bestVal = -Infinity;
  let bestMove = legal[0];
  for (const m of legal) {
    const next = applyMove(board, m, 2);
    const wLegal = getLegalMoves(next, 1);
    let val;
    if (wLegal.length === 0) {
      val = evalBoardFor(next, 2);
    } else {
      let worst = Infinity;
      for (const wm of wLegal) {
        const afterW = applyMove(next, wm, 1);
        const v = evalBoardFor(afterW, 2);
        if (v < worst) worst = v;
      }
      val = worst;
    }
    if (val > bestVal) {
      bestVal = val;
      bestMove = m;
    }
  }
  return bestMove;
}

const OPPONENTS = [
  { id: "random", label: "随机黑子", pick: blackChooseRandom, stochastic: true },
  { id: "maxFlips", label: "最大翻子", pick: blackChooseMaxFlips, stochastic: true },
  { id: "positional", label: "权重抢角", pick: blackChoosePositional, stochastic: true },
  { id: "strong", label: "2层强AI", pick: blackChooseStrong, stochastic: false },
];

// ─── 候选算法：成本感知 Expectimax + 同图簇保留 ─────────────────────────────
function pickCostAwareMove(board, legal, prevLoc, prefs, { guardWin = false } = {}) {
  if (legal.length === 1) return legal[0];

  // 计算每一步的“立即耗时 + 黑子应手后我方下一步期望最佳耗时”
  let bestBoardEval = -Infinity;
  const evals = new Map();
  if (guardWin) {
    for (const m of legal) {
      const next = applyMove(board, m, 1);
      const bLegal = getLegalMoves(next, 2);
      let v;
      if (bLegal.length === 0) {
        v = evalBoardFor(next, 1);
      } else {
        // 用简单假设估胜率
        let worst = Infinity;
        for (const bm of bLegal) {
          const afterB = applyMove(next, bm, 2);
          const ev = evalBoardFor(afterB, 1);
          if (ev < worst) worst = ev;
        }
        v = worst;
      }
      evals.set(m, v);
      if (v > bestBoardEval) bestBoardEval = v;
    }
  }

  let bestScore = Infinity; // 越小越快
  let bestMove = legal[0];

  for (const m of legal) {
    const stepCost = estimateStepSeconds(prevLoc, m, prefs);
    const nextLoc = locFromIdx(m);
    const nextBoard = applyMove(board, m, 1);
    const bLegal = getLegalMoves(nextBoard, 2);

    // 预测黑子应手（按 50% 随机期望 + 50% 贪心翻子权重抽样，避免对单一 AI 过拟合）
    let futureCost = 0;
    if (bLegal.length > 0) {
      // 最多取最有代表性的 8 个黑子候选以控制计算量
      let sample = bLegal;
      if (bLegal.length > 8) {
        sample = [...bLegal]
          .sort((a, b) => POS_WEIGHTS[b] + getFlips(nextBoard, b, 2).length * 4 - (POS_WEIGHTS[a] + getFlips(nextBoard, a, 2).length * 4))
          .slice(0, 8);
      }
      let sumNextBest = 0;
      for (const bm of sample) {
        const afterB = applyMove(nextBoard, bm, 2);
        const wLegal2 = getLegalMoves(afterB, 1);
        if (wLegal2.length === 0) {
          sumNextBest += 0;
          continue;
        }
        let minNext = Infinity;
        let sameMapAvail = 0;
        for (const wm2 of wLegal2) {
          const c2 = estimateStepSeconds(nextLoc, wm2, prefs);
          if (c2 < minNext) minNext = c2;
          const d2 = BOARD_CELL_DATA[cellLabel(wm2)];
          if (d2 && nextLoc && d2.mapId === nextLoc.mapId) {
            sameMapAvail++;
          }
        }
        // 同图簇保留奖励：如果这一步之后还留着多个同图可落点（如花果山 H 列），给予轻微期望减免
        const clusterBonus = sameMapAvail > 0 ? Math.min(sameMapAvail, 3) * 1.4 : 0;
        sumNextBest += minNext - clusterBonus;
      }
      futureCost = (sumNextBest / sample.length) * 0.72;
    }

    let totalCost = stepCost + futureCost;

    // 弱胜率护栏（模拟首盘保胜）：大幅劣势时增加惩罚秒数
    if (guardWin) {
      const drop = bestBoardEval - (evals.get(m) ?? bestBoardEval);
      if (drop > 65) {
        totalCost += (drop - 65) * 0.14;
      }
    }

    if (totalCost < bestScore) {
      bestScore = totalCost;
      bestMove = m;
    }
  }

  return bestMove;
}

const STRATEGIES = [
  {
    id: "win",
    label: "win(现稳赢)",
    pick: (board) => recommendMoves(board, "win", DEFAULT_CIXIN_PREFS).recommendations[0]?.idx ?? getLegalMoves(board, 1)[0],
  },
  {
    id: "speed-cur",
    label: "speed(现速刷)",
    pick: (board, _legal, prevLoc) =>
      recommendMoves(board, "speed", DEFAULT_CIXIN_PREFS, prevLoc).recommendations[0]?.idx ?? getLegalMoves(board, 1)[0],
  },
  {
    id: "greedy-cost",
    label: "greedy(1步耗时)",
    pick: (_board, legal, prevLoc) => {
      let best = Infinity;
      let bm = legal[0];
      for (const m of legal) {
        const c = estimateStepSeconds(prevLoc, m, DEFAULT_CIXIN_PREFS);
        if (c < best) {
          best = c;
          bm = m;
        }
      }
      return bm;
    },
  },
  {
    id: "cost-aware",
    label: "cost(2步期望)",
    pick: (board, legal, prevLoc) => pickCostAwareMove(board, legal, prevLoc, DEFAULT_CIXIN_PREFS, { guardWin: false }),
  },
  {
    id: "cost-guard",
    label: "cost+护栏(首盘)",
    pick: (board, legal, prevLoc) => pickCostAwareMove(board, legal, prevLoc, DEFAULT_CIXIN_PREFS, { guardWin: true }),
  },
];

// ─── 单局仿真 ──────────────────────────────────────────────────────────────
function simulateOneGame(strategy, opponent, rng) {
  let board = createInitialBoard();
  let prevLoc = { mapId: "zz", x: 105, y: 62 }; // 从朱紫国领棋出发
  let totalSec = 0;
  let whiteMoves = 0;
  let mapSwitches = 0;
  let hgsMoves = 0;
  let hgsStreak = 0;
  let maxHgsStreak = 0;
  let curStreak = 1;
  let maxAnyStreak = 1;
  let lastMap = prevLoc.mapId;
  let passedLast = false;
  let turn = 1;

  while (true) {
    const counts = countBoard(board);
    if (counts.empty === 0) break;

    const legal = getLegalMoves(board, turn);
    if (legal.length === 0) {
      if (passedLast) break;
      passedLast = true;
      turn = turn === 1 ? 2 : 1;
      continue;
    }
    passedLast = false;

    if (turn === 1) {
      const move = strategy.pick(board, legal, prevLoc);
      const stepSec = estimateStepSeconds(prevLoc, move, DEFAULT_CIXIN_PREFS);
      const nextLoc = locFromIdx(move);
      totalSec += stepSec;
      whiteMoves++;

      if (nextLoc) {
        if (nextLoc.mapId !== lastMap) {
          mapSwitches++;
          curStreak = 1;
        } else {
          curStreak++;
          if (curStreak > maxAnyStreak) maxAnyStreak = curStreak;
        }
        if (nextLoc.mapId === "hgs") {
          hgsMoves++;
          hgsStreak++;
          if (hgsStreak > maxHgsStreak) maxHgsStreak = hgsStreak;
        } else {
          hgsStreak = 0;
        }
        lastMap = nextLoc.mapId;
        prevLoc = nextLoc;
      }

      board = applyMove(board, move, 1);
    } else {
      const move = opponent.pick(board, legal, rng);
      board = applyMove(board, move, 2);
    }

    turn = turn === 1 ? 2 : 1;
  }

  const finalCounts = countBoard(board);
  const won = finalCounts.white >= finalCounts.black;
  return { totalSec, whiteMoves, mapSwitches, hgsMoves, maxHgsStreak, maxAnyStreak, won };
}

// ─── 主运行入口 ────────────────────────────────────────────────────────────
const gamesArg = Number(process.argv[2]);
const GAMES = Number.isFinite(gamesArg) && gamesArg > 0 ? Math.floor(gamesArg) : 60;

console.log(`慈心渡鬼离线蒙特卡洛仿真基准  |  每个随机对手模拟 ${GAMES} 盘`);
console.log(`地图高密度簇：${Object.entries(MAP_CELL_COUNT).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${MAP_DEFS[id].name}(${n})`).join("、")}`);
console.log("");

for (const opp of OPPONENTS) {
  const nGames = opp.stochastic ? GAMES : 1;
  console.log(`=== 黑子模型: ${opp.label} (${nGames} 盘) ===`);
  console.log(
    [
      "策略".padEnd(16),
      "整盘耗时(s)".padStart(11),
      "步均(s)".padStart(8),
      "白子步数".padStart(8),
      "换图率".padStart(8),
      "花果山步".padStart(8),
      "花果山连".padStart(8),
      "胜率(≥)".padStart(8),
    ].join(" | "),
  );
  console.log("-".repeat(94));

  for (let si = 0; si < STRATEGIES.length; si++) {
    const strat = STRATEGIES[si];
    const rng = createRng(20261228 + si * 97 + opp.id.length * 13);
    let sumSec = 0;
    let sumMoves = 0;
    let sumSwitches = 0;
    let sumHgs = 0;
    let sumMaxHgsStreak = 0;
    let sumWins = 0;

    for (let g = 0; g < nGames; g++) {
      const r = simulateOneGame(strat, opp, rng);
      sumSec += r.totalSec;
      sumMoves += r.whiteMoves;
      sumSwitches += r.mapSwitches;
      sumHgs += r.hgsMoves;
      sumMaxHgsStreak += r.maxHgsStreak;
      if (r.won) sumWins++;
    }

    const avgSec = sumSec / nGames;
    const avgMoves = sumMoves / nGames;
    const avgStep = avgSec / Math.max(1, avgMoves);
    const switchRate = (sumSwitches / Math.max(1, sumMoves)) * 100;
    const avgHgs = sumHgs / nGames;
    const avgHgsStreak = sumMaxHgsStreak / nGames;
    const winRate = (sumWins / nGames) * 100;

    console.log(
      [
        strat.label.padEnd(16),
        avgSec.toFixed(1).padStart(11),
        avgStep.toFixed(2).padStart(8),
        avgMoves.toFixed(1).padStart(8),
        `${switchRate.toFixed(1)}%`.padStart(8),
        avgHgs.toFixed(1).padStart(8),
        avgHgsStreak.toFixed(2).padStart(8),
        `${winRate.toFixed(1)}%`.padStart(8),
      ].join(" | "),
    );
  }
  console.log("");
}
