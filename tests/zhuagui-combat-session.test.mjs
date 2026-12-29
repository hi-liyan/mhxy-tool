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
  CombatRoundTracker,
  buildOverlayCombatStatsSummary,
  createEmptyCombatSession,
  generateDemoCombatBattles,
  generateDemoCombatEvents,
  normalizeCombatSessionFile,
  parseCombatHudSnapshot,
  summarizeBattleRounds,
  summarizeSessionUnits,
  upsertBattleInSession,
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
  assert.deepEqual(parsed.battles, []);
});

test("CombatRoundTracker 正确追踪一回合与多回合战斗并抗 OCR 单帧数字抖动", () => {
  const hud = parseCombatHudSnapshot("剩余回合: 99 人物 召唤兽 自动 防御");
  assert.equal(hud.inCombat, true);
  assert.equal(hud.remainingRounds, 99);
  assert.equal(hud.hasCommandMenu, true);
  assert.equal(parseCombatHudSnapshot("长安城 (120, 88)").inCombat, false);

  const tracker = new CombatRoundTracker("cs_round_test");
  const taskSmall = {
    kind: "small",
    mapId: "zz",
    x: 110,
    y: 90,
    round: 3,
    archetype: "niutou",
    source: "ocr",
    acceptedAt: 1_000,
    updatedAt: 1_000,
  };

  // 第一场：一回合秒杀（剩余回合 99 -> 脱离战斗）
  const r1Start = tracker.observeHud({ hudText: "剩余回合 99 人物 召唤兽", activeTasks: [taskSmall], now: 2_000 });
  assert.equal(r1Start.inCombat, true);
  assert.equal(r1Start.journalEntries.length, 1);
  assert.equal(r1Start.journalEntries[0].phase, "round_started");
  assert.equal(r1Start.journalEntries[0].round, 1);

  tracker.attachDamageEvent({
    id: "d1",
    ts: 4_000,
    round: 1,
    unitId: "c1",
    displayName: "龙宫主力",
    role: "char",
    damageType: "magic",
    hitKind: "primary",
    targetKind: "small",
    targetArchetype: "niutou",
    damage: 4200,
    isCrit: true,
    isMiss: false,
  });

  // 脱离战斗第 1 帧先不误判结束
  const exit1 = tracker.observeHud({ hudText: "朱紫国 (110,90)", activeTasks: [taskSmall], now: 8_000 });
  assert.equal(exit1.settledBattle, null);
  // 连续非战斗帧且超过 1.8s -> 结算一回合胜利
  const exit2 = tracker.observeHud({ hudText: "朱紫国 (110,90)", activeTasks: [taskSmall], now: 10_200 });
  assert.ok(exit2.settledBattle);
  assert.equal(exit2.settledBattle.totalRounds, 1);
  assert.equal(exit2.settledBattle.roundBucket, "one_round");
  assert.equal(exit2.settledBattle.rounds[0].totalDamage, 4200);
  assert.equal(exit2.settledBattle.rounds[0].critCount, 1);
  assert.deepEqual(
    exit2.journalEntries.map((j) => j.phase),
    ["round_settled", "battle_completed"],
  );

  // 第二场：三回合（含 OCR 单帧误读 90 抗抖）
  const taskZombie = { ...taskSmall, x: 55, y: 66, archetype: "jiangshi", acceptedAt: 12_000 };
  tracker.observeHud({ hudText: "剩余回合 99", activeTasks: [taskZombie], now: 13_000 });
  // 单帧误读 90（步长 9），应忽略
  const glitch = tracker.observeHud({ hudText: "剩余回合 90", activeTasks: [taskZombie], now: 14_000 });
  assert.equal(glitch.activeBattle?.totalRounds, 1);
  // 第 2 回合（间隔 >= 2.5s 且步长为 1）
  const r2 = tracker.observeHud({ hudText: "剩余回合 98", activeTasks: [taskZombie], now: 19_000 });
  assert.equal(r2.activeBattle?.totalRounds, 2);
  assert.equal(r2.journalEntries.some((j) => j.phase === "round_settled" && j.round === 1), true);
  assert.equal(r2.journalEntries.some((j) => j.phase === "round_started" && j.round === 2), true);
  // 第 3 回合
  const r3 = tracker.observeHud({ hudText: "剩余回合 97", activeTasks: [taskZombie], now: 25_000 });
  assert.equal(r3.activeBattle?.totalRounds, 3);
  const done2 = tracker.finalizeNow("task_settled", 30_000);
  assert.ok(done2.settledBattle);
  assert.equal(done2.settledBattle.totalRounds, 3);
  assert.equal(done2.settledBattle.roundBucket, "multi_round");

  let session = createEmptyCombatSession(1_000);
  session = upsertBattleInSession(session, exit2.settledBattle);
  session = upsertBattleInSession(session, done2.settledBattle);
  const summary = summarizeBattleRounds(session);
  assert.equal(summary.totalBattles, 2);
  assert.equal(summary.oneRoundBattles, 1);
  assert.equal(summary.multiRoundBattles, 1);
  assert.equal(summary.oneRoundRatePct, 50);
  assert.equal(summary.avgRounds, 2);
  assert.equal(summary.oneRoundMonsters.some((m) => m.archetype === "niutou"), true);
  assert.equal(summary.multiRoundMonsters.some((m) => m.archetype === "jiangshi"), true);
});

test("generateDemoCombatBattles 生成完整一回合与多回合对照数据", () => {
  const session = createEmptyCombatSession(1_700_000_000_000);
  session.battles = generateDemoCombatBattles(session.sessionId);
  const rounds = summarizeBattleRounds(session);
  assert.equal(rounds.totalBattles, 10);
  assert.ok(rounds.oneRoundBattles >= 3);
  assert.ok(rounds.multiRoundBattles >= 4);
  assert.ok(rounds.oneRoundMonsters.some((m) => m.archetype === "niutou"));
  assert.ok(rounds.multiRoundMonsters.some((m) => m.archetype === "jiangshi"));
});
