import { useMemo, useState, type ReactNode } from "react";

/**
 * 慈心渡鬼（善恶棋盘）活动工具：
 * 1. 8×8 黑白棋（玩家执白/善，系统执黑/恶）推演与最佳落子推荐；支持直接摆盘求当前残局最优解。
 * 2. 射箭小游戏必胜速算器 & 小任务应对。
 * 3. 周六上午活动时间、领取 NPC 坐标与效率秘籍。
 */

type Cell = 0 | 1 | 2; // 0=空, 1=白(善/玩家), 2=黑(恶/系统)
type Player = 1 | 2;

const SIZE = 8;
const DIRS: readonly [number, number][] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

// 经典黑白棋 8×8 位置权重（金角银边草肚皮，避开 X 位与 C 位送角）
const WEIGHTS = [
  [100, -20, 10, 5, 5, 10, -20, 100],
  [-20, -45, -2, -2, -2, -2, -45, -20],
  [10, -2, 4, 2, 2, 4, -2, 10],
  [5, -2, 2, 1, 1, 2, -2, 5],
  [5, -2, 2, 1, 1, 2, -2, 5],
  [10, -2, 4, 2, 2, 4, -2, 10],
  [-20, -45, -2, -2, -2, -2, -45, -20],
  [100, -20, 10, 5, 5, 10, -20, 100],
];

function createInitialBoard(): Cell[] {
  const b = new Array<Cell>(SIZE * SIZE).fill(0);
  b[3 * SIZE + 3] = 1; // 白
  b[3 * SIZE + 4] = 2; // 黑
  b[4 * SIZE + 3] = 2; // 黑
  b[4 * SIZE + 4] = 1; // 白
  return b;
}

function getFlips(board: Cell[], idx: number, player: Player): number[] {
  if (board[idx] !== 0) return [];
  const r = Math.floor(idx / SIZE);
  const c = idx % SIZE;
  const opp: Player = player === 1 ? 2 : 1;
  const flips: number[] = [];

  for (const [dr, dc] of DIRS) {
    let nr = r + dr;
    let nc = c + dc;
    const line: number[] = [];
    while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) {
      const ni = nr * SIZE + nc;
      if (board[ni] === opp) {
        line.push(ni);
        nr += dr;
        nc += dc;
      } else if (board[ni] === player && line.length > 0) {
        for (const p of line) flips.push(p);
        break;
      } else {
        break;
      }
    }
  }
  return flips;
}

interface LegalMove {
  idx: number;
  flips: number[];
}

function getLegalMoves(board: Cell[], player: Player): LegalMove[] {
  const moves: LegalMove[] = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i] !== 0) continue;
    const flips = getFlips(board, i, player);
    if (flips.length > 0) moves.push({ idx: i, flips });
  }
  return moves;
}

function applyMove(board: Cell[], idx: number, flips: number[], player: Player): Cell[] {
  const next = board.slice();
  next[idx] = player;
  for (const f of flips) next[f] = player;
  return next;
}

function countPieces(board: Cell[]) {
  let white = 0;
  let black = 0;
  for (const c of board) {
    if (c === 1) white++;
    else if (c === 2) black++;
  }
  return { white, black, empty: SIZE * SIZE - white - black };
}

function evaluateBoard(board: Cell[], me: Player): number {
  const opp: Player = me === 1 ? 2 : 1;
  const { white, black, empty } = countPieces(board);
  const myCount = me === 1 ? white : black;
  const oppCount = me === 1 ? black : white;

  // 终局或接近终局直接按子数差评估
  if (empty === 0) return (myCount - oppCount) * 1000;

  let posScore = 0;
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const cell = board[r * SIZE + c];
      if (cell === me) posScore += WEIGHTS[r][c];
      else if (cell === opp) posScore -= WEIGHTS[r][c];
    }
  }

  const myMoves = getLegalMoves(board, me).length;
  const oppMoves = getLegalMoves(board, opp).length;
  const mobility = (myMoves - oppMoves) * 8;
  const parity = empty < 16 ? (myCount - oppCount) * 6 : 0;

  return posScore + mobility + parity;
}

function alphabeta(
  board: Cell[],
  depth: number,
  alpha: number,
  beta: number,
  current: Player,
  me: Player,
  passedLast: boolean,
): number {
  const moves = getLegalMoves(board, current);
  if (depth === 0 || (moves.length === 0 && passedLast)) {
    return evaluateBoard(board, me);
  }
  const opp: Player = current === 1 ? 2 : 1;
  if (moves.length === 0) {
    return alphabeta(board, depth - 1, alpha, beta, opp, me, true);
  }

  // 按位置权重粗排序以加速剪枝
  moves.sort((a, b) => WEIGHTS[Math.floor(b.idx / SIZE)][b.idx % SIZE] - WEIGHTS[Math.floor(a.idx / SIZE)][a.idx % SIZE]);

  if (current === me) {
    let best = -Infinity;
    for (const m of moves) {
      const next = applyMove(board, m.idx, m.flips, current);
      const val = alphabeta(next, depth - 1, alpha, beta, opp, me, false);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of moves) {
      const next = applyMove(board, m.idx, m.flips, current);
      const val = alphabeta(next, depth - 1, alpha, beta, opp, me, false);
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (alpha >= beta) break;
    }
    return best;
  }
}

function describeMove(idx: number, flipsCount: number): string {
  const r = Math.floor(idx / SIZE);
  const c = idx % SIZE;
  const isCorner = (r === 0 || r === 7) && (c === 0 || c === 7);
  const isEdge = r === 0 || r === 7 || c === 0 || c === 7;
  const isX = (r === 1 || r === 6) && (c === 1 || c === 6);
  if (isCorner) return `金角必占，可翻 ${flipsCount} 子`;
  if (isEdge) return `抢占银边，可翻 ${flipsCount} 子`;
  if (isX) return `谨慎落子（X位），可翻 ${flipsCount} 子`;
  return `稳健过渡，可翻 ${flipsCount} 子`;
}

function findBestMove(board: Cell[], player: Player): { move: LegalMove; reason: string } | null {
  const moves = getLegalMoves(board, player);
  if (moves.length === 0) return null;
  const opp: Player = player === 1 ? 2 : 1;
  const { empty } = countPieces(board);
  const depth = empty <= 10 ? empty : 4;

  let bestMove = moves[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    const next = applyMove(board, m.idx, m.flips, player);
    const score = alphabeta(next, depth - 1, -Infinity, Infinity, opp, player, false);
    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }
  }
  return { move: bestMove, reason: describeMove(bestMove.idx, bestMove.flips.length) };
}

function coordLabel(idx: number): string {
  const r = Math.floor(idx / SIZE) + 1;
  const c = String.fromCharCode(65 + (idx % SIZE));
  return `${c}${r}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card guide" data-tauri-drag-region="false">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function BoardTool() {
  const [board, setBoard] = useState<Cell[]>(createInitialBoard);
  const [turn, setTurn] = useState<Player>(1);
  const [editMode, setEditMode] = useState(false);
  const [history, setHistory] = useState<{ board: Cell[]; turn: Player }[]>([]);

  const counts = useMemo(() => countPieces(board), [board]);
  const legalMoves = useMemo(() => (editMode ? [] : getLegalMoves(board, turn)), [board, turn, editMode]);
  const legalMap = useMemo(() => {
    const m = new Map<number, number[]>();
    for (const mv of legalMoves) m.set(mv.idx, mv.flips);
    return m;
  }, [legalMoves]);

  // 推演模式下计算当前行动方的最佳推荐落子
  const recommendation = useMemo(() => {
    if (editMode) return null;
    return findBestMove(board, turn);
  }, [board, turn, editMode]);

  const whitePassed = !editMode && legalMoves.length === 0 && getLegalMoves(board, turn === 1 ? 2 : 1).length > 0;
  const gameOver = !editMode && legalMoves.length === 0 && getLegalMoves(board, turn === 1 ? 2 : 1).length === 0;

  function pushHistory(b: Cell[], t: Player) {
    setHistory((h) => [...h.slice(-30), { board: b, turn: t }]);
  }

  function handleCellClick(idx: number) {
    if (editMode) {
      pushHistory(board, turn);
      const next = board.slice();
      next[idx] = ((next[idx] + 1) % 3) as Cell;
      setBoard(next);
      return;
    }
    const flips = legalMap.get(idx);
    if (!flips) return;
    pushHistory(board, turn);
    const next = applyMove(board, idx, flips, turn);
    const opp: Player = turn === 1 ? 2 : 1;
    setBoard(next);
    // 若对手无合法落子且自己还有，自动停留在己方回合
    if (getLegalMoves(next, opp).length > 0) {
      setTurn(opp);
    }
  }

  function handleUndo() {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setBoard(prev.board);
    setTurn(prev.turn);
  }

  function handleReset() {
    setHistory([]);
    setBoard(createInitialBoard());
    setTurn(1);
    setEditMode(false);
  }

  function handleClear() {
    pushHistory(board, turn);
    setBoard(new Array<Cell>(SIZE * SIZE).fill(0));
    setEditMode(true);
  }

  return (
    <div className="cixin-layout">
      <section className="card cixin-board-card" data-tauri-drag-region="false">
        <div className="cixin-board-head">
          <h2>善恶棋盘（8×8）</h2>
          <div className="cixin-mode-btns">
            <button
              type="button"
              className={!editMode ? "btn small primary" : "btn small"}
              onClick={() => setEditMode(false)}
            >
              推演模式
            </button>
            <button
              type="button"
              className={editMode ? "btn small primary" : "btn small"}
              onClick={() => setEditMode(true)}
            >
              摆盘编辑
            </button>
          </div>
        </div>

        <div className="cixin-col-labels" aria-hidden="true">
          <span />
          {Array.from({ length: SIZE }, (_, c) => (
            <span key={c}>{String.fromCharCode(65 + c)}</span>
          ))}
        </div>

        <div className="cixin-board-body">
          <div className="cixin-row-labels" aria-hidden="true">
            {Array.from({ length: SIZE }, (_, r) => (
              <span key={r}>{r + 1}</span>
            ))}
          </div>
          <div className="cixin-grid" role="grid" aria-label="慈心渡鬼 8x8 棋盘">
            {board.map((cell, idx) => {
              const flips = legalMap.get(idx);
              const isRec = recommendation?.move.idx === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  className={[
                    "cixin-cell",
                    flips ? "legal" : "",
                    isRec ? "rec" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleCellClick(idx)}
                  title={
                    editMode
                      ? `${coordLabel(idx)}：点击切换 空 / 白(善) / 黑(恶)`
                      : flips
                        ? `${coordLabel(idx)}：可翻转 ${flips.length} 子${isRec ? "（推荐落子）" : ""}`
                        : coordLabel(idx)
                  }
                >
                  {cell === 1 && <span className="cixin-piece white" />}
                  {cell === 2 && <span className="cixin-piece black" />}
                  {cell === 0 && flips && <span className="cixin-hint">{flips.length}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <aside className="card cixin-panel" data-tauri-drag-region="false">
        <div className="cixin-score">
          <div className="cixin-score-item">
            <span className="cixin-piece white mini" />
            <span>白子（善·我方）</span>
            <b>{counts.white}</b>
          </div>
          <div className="cixin-score-item">
            <span className="cixin-piece black mini" />
            <span>黑子（恶·系统）</span>
            <b>{counts.black}</b>
          </div>
        </div>

        <div className="cixin-status">
          {editMode ? (
            <p className="small">
              <b>摆盘模式：</b>点击任意格子在「空 → 白(善) → 黑(恶)」间切换，摆好残局后点上方「推演模式」即可自动算出最佳落子。
            </p>
          ) : gameOver ? (
            <p className="small">
              <b>对局结束：</b>
              {counts.white >= counts.black
                ? `白子 ${counts.white} ≥ 黑子 ${counts.black}，我方获胜！`
                : `白子 ${counts.white} < 黑子 ${counts.black}，黑子领先。`}
            </p>
          ) : (
            <>
              <div className="cixin-turn-row">
                <span>当前执子：</span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setTurn((t) => (t === 1 ? 2 : 1))}
                  title="点击切换当前轮到谁落子"
                >
                  {turn === 1 ? "白方（点击切黑）" : "黑方（点击切白）"}
                </button>
              </div>
              {whitePassed && (
                <p className="muted small">当前执子方无合法落子，请点击上方切换至对方落子。</p>
              )}
              {recommendation ? (
                <div className="cixin-rec-box">
                  <div className="cixin-rec-title">
                    推荐落子：<b>{coordLabel(recommendation.move.idx)}</b>
                  </div>
                  <div className="muted small">{recommendation.reason}</div>
                </div>
              ) : (
                !gameOver && <p className="muted small">当前无合法落子点。</p>
              )}
            </>
          )}
        </div>

        <div className="cixin-actions">
          <button type="button" className="btn small" onClick={handleUndo} disabled={history.length === 0}>
            悔棋
          </button>
          <button type="button" className="btn small" onClick={handleReset}>
            标准开局
          </button>
          <button type="button" className="btn small ghost" onClick={handleClear}>
            清空摆盘
          </button>
        </div>

        <div className="cixin-tips muted small">
          <div>· 金角银边草肚皮：优先抢占 A1 / H1 / A8 / H8 四个角。</div>
          <div>· 尽量少踩角旁斜内格（B2/G2/B7/G7），防止把角送给黑子。</div>
          <div>· 结算时白子 ≥ 黑子即判定胜利，第一盘务必赢下拿物品奖励。</div>
        </div>
      </aside>
    </div>
  );
}

function ArcheryAndTasks() {
  const [targets, setTargets] = useState<number>(10);

  const advice = useMemo(() => {
    const rem = targets % 3;
    if (targets === 1) return { skill: "一箭穿心（打 1 个）", note: "直接清空获胜！" };
    if (targets === 2) return { skill: "一箭双雕（打 2 个）", note: "直接清空获胜！" };
    if (rem === 1) return { skill: "一箭穿心（打 1 个）", note: `打完剩 ${targets - 1} 个（3 的倍数），此后稳赢！` };
    if (rem === 2) return { skill: "一箭双雕（打 2 个）", note: `打完剩 ${targets - 2} 个（3 的倍数），此后稳赢！` };
    return {
      skill: "先任选 1 个或 2 个",
      note: "当前剩余为 3 的倍数（如对手会玩则处于后手劣势，等对手打完再凑 3 的倍数）。",
    };
  }, [targets]);

  return (
    <div className="sect-tab-scroll">
      <Section title="射箭小游戏必胜速算">
        <p className="small" style={{ marginTop: 0 }}>
          点击当前场上剩余的靶子数量，立即给出稳赢操作（核心原理：每次打完后留给对手 3 的倍数，如 9、6、3）：
        </p>
        <div className="cixin-target-picks">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              className={targets === n ? "chip active" : "chip"}
              onClick={() => setTargets(n)}
            >
              剩 {n} 个
            </button>
          ))}
        </div>
        <div className="cixin-rec-box" style={{ marginTop: 12 }}>
          <div className="cixin-rec-title">
            建议操作：<b>{advice.skill}</b>
          </div>
          <div className="muted small">{advice.note}</div>
        </div>
        <ul style={{ marginTop: 12 }}>
          <li>
            <b>标准开局口诀：</b>第一回合直接选<b>「一箭穿心」</b>（打 1 个）；之后对手打 1 你就打 2，对手打 2 你就打 1。
          </li>
          <li>
            <b>收尾提醒：</b>轮到自己时剩 4 个选「一箭穿心」，剩 5 个选「一箭双雕」，即可 100% 获胜。
          </li>
        </ul>
      </Section>

      <Section title="其他棋格任务应对">
        <ul>
          <li>
            <b>战斗任务：</b>怪物血量较低，硬件一般时优先集火主怪（主怪倒地小怪通常会逃跑），或优先清理「恶」怪。
          </li>
          <li>
            <b>猜拳 / 种花任务：</b>比较看运气且耗时较长；追求效率时可<b>直接切入战斗</b>，打怪通常比猜拳、种花更快。
          </li>
        </ul>
      </Section>
    </div>
  );
}

function ActivityGuide() {
  return (
    <div className="sect-tab-scroll">
      <Section title="活动基本信息">
        <ol className="guide-key">
          <li>
            <b>活动时间：</b>每周六上午 <code>10:00 - 11:30</code>。
          </li>
          <li>
            <b>参与条件：</b>角色等级 ≥ 30 级，至少 3 人组队。
          </li>
          <li>
            <b>领取 NPC（叶法善）：</b>
            <ul>
              <li>
                <b>朱紫国 (105, 62)</b> —— <b>强烈推荐</b>，离驿站和传送点最近，交领最省时。
              </li>
              <li>宝象国 (96, 107)</li>
              <li>西梁女国 (58, 72)</li>
            </ul>
          </li>
        </ol>
      </Section>

      <Section title="效率与奖励秘籍">
        <ul>
          <li>
            <b>跳过动画：</b>打开善恶棋盘后，<b>快速右击鼠标 2 次</b>可直接跳过系统落子动画，大幅节省时间。
          </li>
          <li>
            <b>第一盘务必赢：</b>首次上交获胜棋盘必有额外物品奖励（五宝、强化石、C66 等）；后续盘次若只刷效率，可专挑交通便利的坐标点落子。
          </li>
          <li>
            <b>上半区怪更少：</b>棋盘上半部分的战斗任务通常比下半部分少，硬件一般时优先往上半区落子。
          </li>
          <li>
            <b>朱紫国定一步旗：</b>队长在朱紫国叶法善 <code>(105, 62)</code> 旁定好导标旗，交完棋盘秒领下一盘。
          </li>
          <li>
            <b>舍弃偏远坐标：</b>当天棋盘各格对应的场景坐标固定；遇到长寿郊外、大唐境外偏远坐标时，可根据队伍节奏选择放弃重领。
          </li>
        </ul>
      </Section>
    </div>
  );
}

type TabKey = "board" | "tasks" | "guide";
const TABS: [TabKey, string][] = [
  ["board", "善恶棋盘推演"],
  ["tasks", "射箭速算与小任务"],
  ["guide", "活动流程与秘籍"],
];

export function CixinTool() {
  const [tab, setTab] = useState<TabKey>("board");
  return (
    <>
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "board" && <BoardTool />}
      {tab === "tasks" && <ArcheryAndTasks />}
      {tab === "guide" && <ActivityGuide />}
    </>
  );
}
