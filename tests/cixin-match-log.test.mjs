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

const { applyMove, cellLabel, createInitialBoard } = await import("../src/components/cixinEngine.ts");
const { inferTurnTransition, buildMatchLogEntry, formatMatchLogJsonl } = await import(
  "../src/components/cixinMatchLog.ts"
);

test("inferTurnTransition recovers exact (whiteMove, blackMove) even when stones flip", () => {
  const b0 = createInitialBoard();
  // White plays C5 (idx = 4*8 + 2 = 34), flips D5 (35)
  const b1 = applyMove(b0, 34, 1);
  assert.ok(b1);
  // Black plays C4 (idx = 3*8 + 2 = 26), flips D4 (27)
  const b2 = applyMove(b1, 26, 2);
  assert.ok(b2);

  const tr = inferTurnTransition(b0, b2);
  assert.ok(tr);
  assert.equal(tr.exactMatch, true);
  assert.equal(tr.whiteMove, 34);
  assert.equal(tr.blackMove, 26);

  const entry = buildMatchLogEntry({
    ts: 123456,
    prevBoard: b0,
    nextBoard: b2,
    prevLoc: { mapId: "zz", x: 105, y: 62, source: "new_board" },
    ocrLoc: null,
    strategy: "speed",
    recommendedTop1: "C5",
  });
  assert.ok(entry);
  assert.equal(entry.whiteLabel, cellLabel(34));
  assert.equal(entry.blackLabel, cellLabel(26));
  const jsonl = formatMatchLogJsonl([entry]);
  assert.equal(jsonl.trim().split("\n").length, 1);
});

test("inferTurnTransition detects single white move without black response", () => {
  const b0 = createInitialBoard();
  const b1 = applyMove(b0, 34, 1); // C5
  assert.ok(b1);

  const tr = inferTurnTransition(b0, b1);
  assert.ok(tr);
  assert.equal(tr.exactMatch, true);
  assert.equal(tr.whiteMove, 34);
  assert.equal(tr.blackMove, null);
});

test("inferTurnTransition flags skipped multi-turn jump without guessing", () => {
  const b0 = createInitialBoard();
  const b1 = applyMove(b0, 34, 1); // C5
  const b2 = applyMove(b1, 26, 2); // C4
  const b3 = applyMove(b2, 19, 1); // D3
  assert.ok(b3);

  const tr = inferTurnTransition(b0, b3);
  assert.ok(tr);
  assert.equal(tr.exactMatch, false);
  assert.equal(tr.whiteMove, null);
  assert.equal(tr.blackMove, null);
});

test("inferTurnTransition returns null for unchanged or reset boards", () => {
  const b0 = createInitialBoard();
  assert.equal(inferTurnTransition(b0, b0), null);

  const b1 = applyMove(b0, 34, 1);
  assert.ok(b1);
  assert.equal(inferTurnTransition(b1, b0), null);
});
