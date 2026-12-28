import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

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
  getLegalMoves,
  inferLocationFromBoardDiff,
  recommendMoves,
  evaluateCellEfficiency,
  DEFAULT_CIXIN_PREFS,
} = await import("../src/components/cixinEngine.ts");

const DEFAULT_PREFS = DEFAULT_CIXIN_PREFS;

test("initial board has 4 center pieces and 4 legal white moves", () => {
  const board = createInitialBoard();
  const counts = countBoard(board);
  assert.deepEqual(counts, { white: 2, black: 2, empty: 60 });

  const legal = getLegalMoves(board, 1).map(cellLabel).sort();
  assert.deepEqual(legal, ["C5", "D6", "E3", "F4"]);
});

test("applyMove flips opponent stones properly", () => {
  const board = createInitialBoard();
  // White plays E3 (idx = 2*8 + 4 = 20), flips E4 (idx = 3*8 + 4 = 28)
  const next = applyMove(board, 20, 1);
  assert.ok(next);
  assert.equal(next[20], 1);
  assert.equal(next[28], 1);
  assert.deepEqual(countBoard(next), { white: 4, black: 1, empty: 59 });
});

test("win mode prioritizes available corner", () => {
  const board = createInitialBoard();
  // Set up A1 (idx 0) legal capture: B1=black (1), C1=white (2)
  board[1] = 2;
  board[2] = 1;
  const res = recommendMoves(board, "win", DEFAULT_PREFS);
  assert.equal(res.status, "ready");
  assert.equal(res.recommendations[0].label, "A1");
});

test("speed mode favors upper-half / easy-travel moves over deep Gj", () => {
  const board = createInitialBoard();
  const res = recommendMoves(board, "speed", DEFAULT_PREFS);
  assert.equal(res.status, "ready");
  assert.equal(res.recommendations.length, 3);
  // On initial board, E3 is gj(51,188) (slow big map), while F4 is dhw(31,11), C5 is zz(36,95) (gold flag!)
  assert.equal(res.recommendations[0].label, "C5");
});

test("draw mode finds exact tie in endgame", () => {
  const board = createInitialBoard();
  // Fill board to leave 1 empty cell at H8 (63)
  // 31 white, 32 black; playing H8 as white flips G8 (62) -> 31 + 1 + 1 = 33 white, 31 black (or if 30 white, 33 black -> 32 vs 32)
  for (let i = 0; i < 63; i++) {
    board[i] = i < 30 ? 1 : 2;
  }
  board[61] = 1; // F8 = white
  board[62] = 2; // G8 = black
  board[63] = 0; // H8 = empty
  const res = recommendMoves(board, "draw", DEFAULT_PREFS);
  assert.equal(res.status, "ready");
  assert.equal(res.recommendations[0].label, "H8");
});

test("inferLocationFromBoardDiff detects newly placed white stone map and boosts only nearby same-map moves", () => {
  const prev = createInitialBoard();
  // White plays E3 (idx 20, gj 51,188) and black plays F5 (idx 37)
  const afterWhite = applyMove(prev, 20, 1);
  assert.ok(afterWhite);
  const afterBoth = applyMove(afterWhite, 37, 2);
  assert.ok(afterBoth);

  const loc = inferLocationFromBoardDiff(prev, afterBoth);
  assert.ok(loc);
  assert.equal(loc.mapId, "gj");
  assert.equal(loc.source, "auto_diff");

  // D3 (idx 19, gj 31,230) is ~46.5 units from E3 (51,188) -> gets 同图近点 boost
  // C6 (idx 42, gj 252,226) is ~205 units from E3 -> does NOT get same-map boost
  const nearEff = evaluateCellEfficiency(19, DEFAULT_PREFS, loc);
  const farEff = evaluateCellEfficiency(42, DEFAULT_PREFS, loc);
  assert.ok(nearEff.tags.some((t) => t.includes("同图")));
  assert.ok(!farEff.tags.some((t) => t.includes("同图")));
  assert.ok(nearEff.travelScore > farEff.travelScore + 40);
});

test("inferLocationFromBoardDiff returns undefined on no new white and null when skipping 2+ turns", () => {
  const b0 = createInitialBoard();
  assert.equal(inferLocationFromBoardDiff(b0, b0), undefined);

  const b1 = applyMove(b0, 20, 1); // E3
  const b2 = applyMove(b1, 19, 2); // D3
  const b3 = applyMove(b2, 18, 1); // C3
  assert.equal(inferLocationFromBoardDiff(b0, b3), null);
});

test("parseHudOcrText completes partial occluded map names with or without coordinates", async () => {
  const { parseHudOcrText } = await import("../src/components/cixinVision.ts");
  assert.deepEqual(parseHudOcrText("傲 来"), { mapId: "al", x: undefined, y: undefined });
  assert.deepEqual(parseHudOcrText("果 山"), { mapId: "hgs", x: undefined, y: undefined });
  assert.deepEqual(parseHudOcrText("戌 时 11:25:19 长 寿 31 ， 24 ]"), { mapId: "cs", x: 31, y: 24 });
});

test("speed mode does not rank far csjw(19,88) above jy/dhw", () => {
  const board = [
    2, 0, 1, 0, 0, 0, 0, 0,
    0, 2, 0, 0, 0, 0, 0, 0,
    1, 2, 2, 2, 0, 0, 2, 1,
    1, 2, 2, 2, 1, 1, 1, 1,
    1, 2, 2, 2, 2, 1, 1, 1,
    1, 2, 1, 2, 2, 0, 2, 1,
    1, 1, 1, 0, 2, 0, 0, 0,
    1, 1, 1, 0, 2, 0, 0, 0,
  ];
  const res = recommendMoves(board, "speed", DEFAULT_PREFS, { mapId: "cs", x: 31, y: 24, source: "ocr_hud" });
  assert.equal(res.status, "ready");
  assert.notEqual(res.recommendations[0].label, "H2");
  assert.ok(["F8", "F6"].includes(res.recommendations[0].label));
});
