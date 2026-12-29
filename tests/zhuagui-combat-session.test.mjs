import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\/zhuagui/.test(specifier) && !specifier.endsWith(".ts")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});

const {
  buildOverlayCombatStatsSummary,
  createEmptyCombatSession,
  generateDemoCombatEvents,
  normalizeCombatSessionFile,
  summarizeSessionUnits,
} = await import("../src/components/zhuaguiCombatSession.ts");

test("点选与副秒分开均值，连击二次段不稀释主段均伤，且正确计算暴击率与集中区间", () => {
  const session = createEmptyCombatSession(1_700_000_000_000);
  session.events.push(
    {
      id: "1",
      ts: 1,
      round: 1,
      unitId: "u1",
      displayName: "须弥小红",
      role: "pet",
      damageType: "magic",
      hitKind: "primary",
      targetKind: "small",
      targetArchetype: "jiangshi",
      damage: 3500,
      isCrit: false,
      isMiss: false,
    },
    {
      id: "2",
      ts: 2,
      round: 1,
      unitId: "u1",
      displayName: "须弥小红",
      role: "pet",
      damageType: "magic",
      hitKind: "primary",
      targetKind: "small",
      targetArchetype: "jiangshi",
      damage: 7000,
      isCrit: true,
      isMiss: false,
    },
    {
      id: "3",
      ts: 3,
      round: 1,
      unitId: "u1",
      displayName: "须弥小红",
      role: "pet",
      damageType: "magic",
      hitKind: "splash",
      targetKind: "small",
      targetArchetype: "jiangshi",
      damage: 2500,
      isCrit: false,
      isMiss: false,
    },
    {
      id: "4",
      ts: 4,
      round: 1,
      unitId: "u1",
      displayName: "须弥小红",
      role: "pet",
      damageType: "magic",
      hitKind: "combo",
      targetKind: "small",
      targetArchetype: "jiangshi",
      damage: 1750,
      isCrit: false,
      isMiss: false,
    },
  );

  const [u] = summarizeSessionUnits(session);
  assert.equal(u.primaryAvg, 5250);
  assert.equal(u.primaryMin, 3500);
  assert.equal(u.primaryMax, 7000);
  assert.equal(u.splashAvg, 2500);
  assert.equal(u.comboCount, 1);
  assert.equal(u.critCount, 1);
  assert.equal(u.totalHits, 3);
  assert.equal(u.critRatePct, 33);
  assert.equal(u.minDamage, 2500);
  assert.equal(u.maxDamage, 7000);
  assert.ok(u.histogram.length >= 1);
});

test("按目标怪物拆分统计并识别高抗低伤异常（如法宠打马面、攻宠打牛头）", () => {
  const session = createEmptyCombatSession(1_700_000_000_000);
  session.events = generateDemoCombatEvents(
    [
      { id: "c1", name: "测试龙宫", sect: "龙宫" },
      { id: "c2", name: "测试凌波", sect: "凌波城" },
    ],
    [
      { id: "p1", name: "须弥画魂", species: "画魂" },
      { id: "p2", name: "全力童子", species: "毗舍童子" },
    ],
  );

  const summary = buildOverlayCombatStatsSummary(session, true);
  assert.equal(summary.enabled, true);
  assert.equal(summary.units.length, 4);

  const lg = summary.units.find((u) => u.unitId === "c1");
  assert.ok(lg);
  const mamianBucket = lg.byArchetype.find((a) => a.archetype === "mamian");
  const niutouBucket = lg.byArchetype.find((a) => a.archetype === "niutou");
  assert.ok(mamianBucket && niutouBucket);
  assert.equal(mamianBucket.resistanceFlag, "low");
  assert.equal(niutouBucket.resistanceFlag, "normal");
  assert.ok(lg.lowResWarning && lg.lowResWarning.includes("马面"));

  const pp = summary.units.find((u) => u.unitId === "p2");
  assert.ok(pp);
  assert.equal(pp.splashAvg, null);
  const ppNiutou = pp.byArchetype.find((a) => a.archetype === "niutou");
  assert.equal(ppNiutou?.resistanceFlag, "low");
});

test("阶段档案反序列化兼容旧字段并过滤非法事件", () => {
  const parsed = normalizeCombatSessionFile({
    sessionId: "cs_test_1",
    startedAt: 12345,
    status: "archived",
    events: [
      { id: "ok", unitId: "u1", displayName: "A", role: "char", damage: 3000, hitKind: "primary", targetArchetype: "niutou" },
      { id: "bad", unitId: "u1", displayName: "A", role: "invalid", damage: 100 },
    ],
  });
  assert.equal(parsed.sessionId, "cs_test_1");
  assert.equal(parsed.status, "archived");
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].targetArchetype, "niutou");
});
