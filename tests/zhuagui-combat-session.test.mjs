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
  CombatHitDeduplicator,
  buildCombatUnitRoster,
  extractCombatHitsFromOcrText,
} = await import("../src/components/zhuaguiCombat.ts");

const {
  CombatRoundTracker,
  buildOverlayCombatStatsSummary,
  createEmptyCombatSession,
  generateDemoCombatBattles,
  generateDemoCombatEvents,
  normalizeCombatSessionFile,
  parseCombatHudSnapshot,
  reconcileBattleInSession,
  reconcileSessionWithLogs,
  recordRejectedCombatHits,
  recoverInterruptedCombatSession,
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
  // 连续非战斗帧且超过 1.8s -> 先记为待核 hud_exit 场次，避免直接污染已确认一回合率
  const exit2 = tracker.observeHud({ hudText: "朱紫国 (110,90)", activeTasks: [taskSmall], now: 10_200 });
  assert.ok(exit2.settledBattle);
  assert.equal(exit2.settledBattle.status, "unverified");
  assert.equal(exit2.settledBattle.completionSource, "hud_exit");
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
  assert.equal(done2.settledBattle.status, "completed");
  assert.equal(done2.settledBattle.completionSource, "settled");
  assert.equal(done2.settledBattle.totalRounds, 3);
  assert.equal(done2.settledBattle.roundBucket, "multi_round");

  let session = createEmptyCombatSession(1_000);
  session = upsertBattleInSession(session, exit2.settledBattle);
  session = upsertBattleInSession(session, done2.settledBattle);
  // 关联确认前，仅 done2 计入已确认完成场次，exit2 计入待核
  const pendingSummary = summarizeBattleRounds(session);
  assert.equal(pendingSummary.totalBattles, 1);
  assert.equal(pendingSummary.unverifiedBattles, 1);
  assert.equal(pendingSummary.oneRoundBattles, 0);
  assert.equal(pendingSummary.multiRoundBattles, 1);

  // 关联任务结算确认 exit2 后转正纳入一回合统计
  session = reconcileBattleInSession(session, exit2.settledBattle.battleId, "confirm");
  const summary = summarizeBattleRounds(session);
  assert.equal(summary.totalBattles, 2);
  assert.equal(summary.unverifiedBattles, 0);
  assert.equal(summary.oneRoundBattles, 1);
  assert.equal(summary.multiRoundBattles, 1);
  assert.equal(summary.oneRoundRatePct, 50);
  assert.equal(summary.avgRounds, 2);
  assert.equal(summary.oneRoundMonsters.some((m) => m.archetype === "niutou"), true);
  assert.equal(summary.multiRoundMonsters.some((m) => m.archetype === "jiangshi"), true);
});

test("待核自动结算与日志确认/撤销/删除保持战斗场次状态一致", () => {
  const tracker = new CombatRoundTracker("cs_sync_test");
  const task = {
    kind: "big",
    mapId: "wzs",
    x: 63,
    y: 173,
    round: 4,
    archetype: "xixuegui",
    source: "ocr",
    acceptedAt: 1_000,
    updatedAt: 1_000,
  };
  tracker.observeHud({ hudText: "剩余回合 99 人物", activeTasks: [task], now: 2_000 });
  // 任务自动消失（未核实）触发结算时，战斗先记为 unverified，不污染已完成率
  const unverifiedOutcome = tracker.finalizeNow("task_unverified", 6_000);
  assert.ok(unverifiedOutcome.settledBattle);
  assert.equal(unverifiedOutcome.settledBattle.status, "unverified");
  assert.equal(unverifiedOutcome.settledBattle.completionSource, undefined);

  let session = createEmptyCombatSession(1_000);
  session = upsertBattleInSession(session, unverifiedOutcome.settledBattle);
  let stats = summarizeBattleRounds(session);
  assert.equal(stats.totalBattles, 0);
  assert.equal(stats.unverifiedBattles, 1);
  assert.equal(session.ghostCount, 0);

  // 点击日志「确认」后：战斗同步转为 completed + settled
  session = reconcileBattleInSession(session, unverifiedOutcome.settledBattle.battleId, "confirm");
  stats = summarizeBattleRounds(session);
  assert.equal(stats.totalBattles, 1);
  assert.equal(stats.unverifiedBattles, 0);
  assert.equal(stats.oneRoundBattles, 1);
  assert.equal(session.ghostCount, 1);

  // 撤销自动消失后保留关联并回到 unverified，重新手动完成可再次关联并转正
  session = reconcileBattleInSession(session, unverifiedOutcome.settledBattle.battleId, "unverified");
  const restored = session.battles.find((b) => b.battleId === unverifiedOutcome.settledBattle.battleId);
  assert.ok(restored);
  assert.equal(restored.status, "unverified");
  assert.equal(session.ghostCount, 0);
  const consumedPre = tracker.consumeCompletedBattleForTask(task, 8_000);
  if (consumedPre) tracker.restoreCompletedBattle(consumedPre);
  tracker.restoreCompletedBattle(restored);
  const reMatched = tracker.consumeCompletedBattleForTask(task, 9_000);
  assert.ok(reMatched);
  assert.equal(reMatched.battleId, unverifiedOutcome.settledBattle.battleId);

  // 删除日志记录后：关联战斗转为 aborted，同时从已完成与待核移除，ghostCount 同步下降
  session = reconcileBattleInSession(session, unverifiedOutcome.settledBattle.battleId, "confirm");
  assert.equal(session.ghostCount, 1);
  session = reconcileBattleInSession(session, unverifiedOutcome.settledBattle.battleId, "abort");
  stats = summarizeBattleRounds(session);
  assert.equal(stats.totalBattles, 0);
  assert.equal(stats.unverifiedBattles, 0);
  assert.equal(stats.abortedBattles, 1);
  assert.equal(session.ghostCount, 0);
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

test("extractCombatHitsFromOcrText 支持同单位多目标/连击、排除受击文本、拒识纯数字并跨帧去重", () => {
  const roster = buildCombatUnitRoster(
    {
      version: 1,
      slots: {
        "char:1": {
          slotKey: "char:1",
          role: "char",
          slotIndex: 1,
          boundAccountId: "acc-1",
          displayName: "龙宫主力",
          sect: "龙宫",
          primarySkills: ["龙卷雨击"],
          damageType: "magic",
          confidence: 0.95,
          source: "ai",
          updatedAt: 1000,
        },
      },
      nameAliases: { 龙宫老哥: "龙宫主力" },
      skillAliases: {},
      updatedAt: 1000,
    },
    [{ id: "acc-1", name: "龙宫主力" }],
    [
      {
        id: "pet-1",
        name: "全力童子",
        profile: {
          basic: { species: "毗舍童子", category: "攻宠" },
          skills: { specialSkills: [], regularSkills: ["连击", "必杀"] },
        },
      },
    ],
  );
  assert.equal(roster.length, 2);

  const ocrText = [
    "剩余回合: 99",
    "第1回合",
    "龙宫主力 龙卷雨击 点选 造成 3600 伤害",
    "龙宫主力 龙卷雨击 副秒 造成 2700 法爆",
    "全力童子 连击 2100",
    "龙宫主力受到伤害 850",
    "鬼将 对 龙宫主力 造成 1200",
    "4250",
  ].join("\n");

  const res = extractCombatHitsFromOcrText(ocrText, roster);
  assert.equal(res.isCombatFrame, true);
  assert.equal(res.round, 1);
  // 同一单位的多目标（点选 + 副秒）+ 连击均不被吞掉；受击文本不误计；纯数字进入 rejected
  assert.equal(res.accepted.length, 3);
  assert.equal(res.accepted[0].hitKind, "primary");
  assert.equal(res.accepted[1].hitKind, "splash");
  assert.equal(res.accepted[1].isCrit, true);
  assert.equal(res.accepted[2].unitId, "pet-1");
  assert.equal(res.accepted[2].hitKind, "combo");
  assert.equal(res.rejected.length, 1);
  assert.equal(res.rejected[0].reason, "low_conf");
  assert.equal(res.rejected[0].rawLine, "4250");

  // 跨帧去重：连续帧看到相同输出只计一次
  const dedup = new CombatHitDeduplicator(4000);
  const firstFrame = dedup.filterAccepted("bt_1", 1, res.accepted, 1000);
  const secondFrame = dedup.filterAccepted("bt_1", 1, res.accepted, 2200);
  assert.equal(firstFrame.length, 3);
  assert.equal(secondFrame.length, 0);
  // 切换场次后重新计数
  const nextBattleFrame = dedup.filterAccepted("bt_2", 1, res.accepted, 3000);
  assert.equal(nextBattleFrame.length, 3);
});

test("recordRejectedCombatHits 与 recoverInterruptedCombatSession 正确记录拒识并恢复中断场次", () => {
  let session = createEmptyCombatSession(1000);
  session.battles.push({
    battleId: "bt_active",
    sessionId: session.sessionId,
    kind: "small",
    taskRound: 4,
    archetype: "mamian",
    startedAt: 2000,
    endedAt: null,
    durationSec: 1,
    totalRounds: 2,
    roundBucket: "multi_round",
    status: "in_progress",
    rounds: [
      {
        round: 1,
        startedAt: 2000,
        lastSeenAt: 8000,
        durationSec: 6,
        hudRemaining: 99,
        archetypeSnapshot: "mamian",
        damageEventCount: 0,
        totalDamage: 0,
        critCount: 0,
        missCount: 0,
        unitHits: [],
      },
    ],
  });
  session = recordRejectedCombatHits(session, ["low_conf", "ambiguous_margin", "low_conf"]);
  assert.equal(session.rejectedCount, 3);
  assert.equal(session.rejectReasons.low_conf, 2);
  assert.equal(session.rejectReasons.ambiguous_margin, 1);

  const recovered = recoverInterruptedCombatSession(session, 15000);
  assert.equal(recovered.battles[0].status, "aborted");
  assert.equal(recovered.battles[0].endedAt, 8000);
  assert.equal(recovered.battles[0].durationSec, 6);
});

test("角色名含数字时不误取为伤害、共享技能不单独作为归属别名、中断战斗不计入已完成一回合率", () => {
  const roster = buildCombatUnitRoster(
    {
      version: 1,
      slots: {
        "char:1": {
          slotKey: "char:1",
          role: "char",
          slotIndex: 1,
          boundAccountId: "c2026",
          displayName: "龙宫角色2026",
          sect: "龙宫",
          primarySkills: ["泰山压顶"],
          damageType: "magic",
          confidence: 0.95,
          source: "ai",
          updatedAt: 1000,
        },
      },
      nameAliases: {},
      skillAliases: {},
      updatedAt: 1000,
    },
    [{ id: "c2026", name: "龙宫角色2026" }],
    [],
  );

  // 角色名含 2026，必须取后方真实法术伤害 1200；仅含技能名“泰山压顶”无单位名时应拒识
  const out = extractCombatHitsFromOcrText(
    "第1回合\n龙宫角色2026 法术伤害 1200\n泰山压顶 造成 2800 伤害",
    roster,
  );
  assert.equal(out.accepted.length, 1);
  assert.equal(out.accepted[0].damage, 1200);
  assert.equal(out.rejected.length, 1);

  // 停止共享中断战斗标记为 aborted，且不计入已完成一回合率
  const tracker = new CombatRoundTracker("cs_abort_test");
  const taskSmall = {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 1,
    archetype: "mamian",
    source: "ocr",
    acceptedAt: 1000,
    updatedAt: 1000,
  };
  const taskBig = {
    kind: "big",
    mapId: "tg",
    x: 60,
    y: 40,
    round: 1,
    archetype: "xixuegui",
    source: "ocr",
    acceptedAt: 1000,
    updatedAt: 1000,
  };
  const hudRes = tracker.observeHud({
    hudText: "剩余回合 99 人物 召唤兽",
    activeTasks: [taskSmall, taskBig],
    preferredKind: "big",
    now: 2000,
  });
  assert.equal(hudRes.activeBattle?.kind, "big");
  const stopped = tracker.finalizeNow("stopped", 5000);
  assert.equal(stopped.settledBattle?.status, "aborted");

  let s = createEmptyCombatSession(1000);
  s = upsertBattleInSession(s, stopped.settledBattle);
  const summary = summarizeBattleRounds(s);
  assert.equal(summary.totalBattles, 0);
  assert.equal(summary.abortedBattles, 1);
  assert.equal(summary.oneRoundRatePct, 0);
});

test("F5/F3：大小鬼并存未锚定时不猜小鬼、编辑另一任务不劫持活动战斗、跨日志自动对齐", () => {
  const tracker = new CombatRoundTracker("cs_f5_test");
  const taskSmall = {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 2,
    archetype: "unknown",
    source: "ocr",
    acceptedAt: 1000,
    updatedAt: 1000,
  };
  const taskBig = {
    kind: "big",
    mapId: "dm3",
    x: 45,
    y: 55,
    round: 2,
    archetype: "xixuegui",
    source: "ocr",
    acceptedAt: 1200,
    updatedAt: 1200,
  };

  // 大小鬼并存且未传 preferredKind：保持未确定归属（ambiguous），绝不默认猜小鬼
  const startAmbiguous = tracker.observeHud({
    hudText: "剩余回合 99 人物 召唤兽",
    activeTasks: [taskSmall, taskBig],
    now: 2000,
  });
  assert.ok(startAmbiguous.activeBattle);
  assert.equal(startAmbiguous.activeBattle.taskKey, undefined);
  assert.equal(startAmbiguous.activeBattle.bindingConfidence, "ambiguous");

  // 若通过名号脚标明确锚定为大鬼（force: true），才切换并锁定到大鬼
  const forcedBig = tracker.syncTask(taskBig, { force: true });
  assert.ok(forcedBig);
  assert.equal(forcedBig.kind, "big");
  assert.equal(forcedBig.bindingConfidence, "bound");

  // 已锁定大鬼后，玩家/视觉误触发修改小鬼任务卡（非 force），不得劫持正在进行的大鬼战斗
  const blockedHijack = tracker.syncTask({ ...taskSmall, archetype: "niutou" });
  assert.equal(blockedHijack, null);
  assert.equal(tracker.getActiveBattle()?.kind, "big");

  const doneBig = tracker.finalizeNow("task_unverified", 6000);
  assert.ok(doneBig.settledBattle);
  assert.equal(doneBig.settledBattle.kind, "big");
  assert.equal(doneBig.settledBattle.status, "unverified");

  // 不同坐标/任务的大鬼不得通过 byKind 误消费另一只大鬼的战斗
  const anotherBig = { ...taskBig, mapId: "tg", x: 10, y: 10, acceptedAt: 1000 };
  assert.equal(tracker.consumeCompletedBattleForTask(anotherBig, 7000), null);
  assert.equal(tracker.consumeCompletedBattleForTask(taskBig, 7000)?.battleId, doneBig.settledBattle.battleId);

  // reconcileSessionWithLogs 按权威日志状态自愈对齐战斗归属（F3/F4 启动对齐）
  let session = createEmptyCombatSession(1000);
  session = upsertBattleInSession(session, doneBig.settledBattle);
  session = reconcileSessionWithLogs(session, [
    {
      battleId: doneBig.settledBattle.battleId,
      outcome: "confirmed",
      settleMode: "auto_vanished",
    },
  ]);
  const stats = summarizeBattleRounds(session);
  assert.equal(stats.totalBattles, 1);
  assert.equal(stats.unverifiedBattles, 0);
  assert.equal(session.battles[0].completionSource, "settled");
});
