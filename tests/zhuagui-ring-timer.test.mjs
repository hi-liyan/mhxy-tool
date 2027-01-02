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

const { orderGhostTasks } = await import("../src/components/zhuaguiData.ts");
const { advanceRingTimer, computeZhuaguiStats, RING_ANCHOR_TIMEOUT_MS } = await import("../src/components/zhuaguiSync.ts");

function makeTask(kind, mapId, x, y) {
  return {
    kind,
    mapId,
    x,
    y,
    initialX: x,
    initialY: y,
    coordRefined: false,
    coordPrecision: "range",
    archetype: "unknown",
    round: 1,
    acceptedAt: 1000,
    source: "ocr",
  };
}

test("orderGhostTasks always places small ghost before big ghost", () => {
  const small = makeTask("small", "al", 10, 20);
  const big = makeTask("big", "nwsj", 50, 60);
  assert.deepEqual(orderGhostTasks(null, null), []);
  assert.deepEqual(orderGhostTasks(small, null).map((t) => t.kind), ["small"]);
  assert.deepEqual(orderGhostTasks(null, big).map((t) => t.kind), ["big"]);
  assert.deepEqual(orderGhostTasks(small, big).map((t) => t.kind), ["small", "big"]);
});

test("advanceRingTimer: dual-ghost anchored on big closes on next big", () => {
  // 1) 接大鬼 A -> 锁定锚点 big
  const s1 = advanceRingTimer(null, { kind: "big", taskKey: "big|nwsj|10|10", acceptedAt: 0 });
  assert.equal(s1.closedRingSec, undefined);
  assert.equal(s1.nextAnchor.kind, "big");

  // 2) 同一环接小鬼 B -> 不触发结算，锚点保持 big
  const s2 = advanceRingTimer(s1.nextAnchor, { kind: "small", taskKey: "small|al|20|20", acceptedAt: 5_000 });
  assert.equal(s2.closedRingSec, undefined);
  assert.equal(s2.nextAnchor.kind, "big");
  assert.equal(s2.nextAnchor.acceptedAt, 0);

  // 3) 下一环先接了小鬼 D -> 锚点仍是 big，不提前截断
  const s3 = advanceRingTimer(s2.nextAnchor, { kind: "small", taskKey: "small|cs|30|30", acceptedAt: 115_000 });
  assert.equal(s3.closedRingSec, undefined);
  assert.equal(s3.nextAnchor.kind, "big");

  // 4) 下一环接到大鬼 C -> 结算 1 环（125s），锚点更新为 C
  const s4 = advanceRingTimer(s3.nextAnchor, { kind: "big", taskKey: "big|wzs|40|40", acceptedAt: 125_000 });
  assert.equal(s4.closedRingSec, 125);
  assert.equal(s4.closedAnchorKind, "big");
  assert.equal(s4.nextAnchor.taskKey, "big|wzs|40|40");
  assert.equal(s4.nextAnchor.acceptedAt, 125_000);
});

test("advanceRingTimer: single small ghost and duplicate task guard", () => {
  const s1 = advanceRingTimer(null, { kind: "small", taskKey: "small|al|10|10", acceptedAt: 1_000 });
  // 同任务重复触发不结算
  const dup = advanceRingTimer(s1.nextAnchor, { kind: "small", taskKey: "small|al|10|10", acceptedAt: 15_000 });
  assert.equal(dup.closedRingSec, undefined);
  assert.equal(dup.nextAnchor.acceptedAt, 1_000);

  // 新小鬼结算 1 环（90s）
  const s2 = advanceRingTimer(dup.nextAnchor, { kind: "small", taskKey: "small|zz|50|60", acceptedAt: 91_000 });
  assert.equal(s2.closedRingSec, 90);
  assert.equal(s2.closedAnchorKind, "small");
});

test("advanceRingTimer: resets anchor after timeout without closing abnormally long ring", () => {
  const s1 = advanceRingTimer(null, { kind: "small", taskKey: "small|al|10|10", acceptedAt: 0 });
  const s2 = advanceRingTimer(s1.nextAnchor, {
    kind: "big",
    taskKey: "big|nwsj|10|10",
    acceptedAt: RING_ANCHOR_TIMEOUT_MS + 1_000,
  });
  assert.equal(s2.closedRingSec, undefined);
  assert.equal(s2.timedOut, true);
  assert.equal(s2.nextAnchor.kind, "big");
  assert.equal(s2.nextAnchor.acceptedAt, RING_ANCHOR_TIMEOUT_MS + 1_000);
});

test("computeZhuaguiStats aggregates hourRingCount, lastRingSec, avgRingSec from confirmed logs", () => {
  const now = 500_000;
  const st = computeZhuaguiStats(
    [
      { id: "1", ts: now - 300_000, kind: "big", round: 1, mapId: "nwsj", x: 10, y: 20, archetype: "unknown", source: "ocr", outcome: "confirmed", ringSec: 120, ringClosedAt: now - 280_000 },
      { id: "2", ts: now - 295_000, kind: "small", round: 1, mapId: "al", x: 20, y: 30, archetype: "unknown", source: "ocr", outcome: "confirmed" },
      { id: "3", ts: now - 120_000, kind: "big", round: 2, mapId: "wzs", x: 30, y: 40, archetype: "unknown", source: "manual", outcome: "confirmed", ringSec: 160, ringClosedAt: now - 100_000 },
      // 待核记录不计入环统计
      { id: "4", ts: now - 60_000, kind: "big", round: 3, mapId: "byd", x: 40, y: 50, archetype: "unknown", source: "ocr", outcome: "unverified", ringSec: 80, ringClosedAt: now - 50_000 },
    ],
    now,
  );
  assert.equal(st.hourRingCount, 2);
  assert.equal(st.lastRingSec, 160);
  assert.equal(st.avgRingSec, 140);
});
