import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.\/zhuagui(Data|Ocr|Pipeline|Vision)$/.test(specifier) ? specifier + ".ts" : specifier, context);
  },
});
const {
  normalizeOcrProfile,
  parseGhostOcrTasks,
  parseAiCalibrationResponse,
  shouldInvokeAiCalibration,
  learnFromCorrection,
} = await import("../src/components/zhuaguiOcr.ts");
const { mergeGhostTaskUpdate, ZHUAGUI_MAPS } = await import("../src/components/zhuaguiData.ts");
const { computeZhuaguiStats, sanitizeZhuaguiLogEntries } = await import("../src/components/zhuaguiSync.ts");
const { isConfirmedAutoReplace } = await import("../src/components/zhuaguiPipeline.ts");
const profile = normalizeOcrProfile(null);
const parse = text => parseGhostOcrTasks(text, profile);
test("保留中文及数字间的 OCR 空格容错", () => {
  const [task] = parse("钟 馗 捉 鬼 傲 来 国 （ 1 23 ， 45 ）");
  assert.deepEqual([task.kind, task.mapId, task.x, task.y], ["small", "al", 123, 45]);
});
test("共享地图缺类型时需要补识别", () => {
  const [task] = parse("花果山(123,45)附近");
  assert.equal(task.kind, null);
  assert.ok(shouldInvokeAiCalibration(task, profile));
});
test("忽略地图前的干扰数字并支持全角坐标", () => {
  const [t] = parse("捉鬼任务 2.5分钟 傲来国（１２３，４５）");
  assert.deepEqual([t.x, t.y], [123, 45]);
});
test("双任务独立返回，第二条缺逗号不丢失候选", () => {
  const tasks = parse("钟馗 傲来国(123,45) 鬼王 花果山(80 20)");
  assert.deepEqual(tasks.map(t => [t.kind,t.x]), [["small",123],["big",null]]);
  assert.ok(shouldInvokeAiCalibration(tasks[1], profile));
});
test("禁止跨标题拼坐标", () => {
  assert.ok(parse("钟馗 花果山 鬼王 (80,20)").every(t => !t.mapId || t.x === null));
});
test("AI 不得猜测缺失字段、越界或不兼容的地图", () => {
  for (const t of [{kind:"big",mapName:"傲来国"}, {mapName:"花果山"}, {kind:"small",mapName:"花果山",x:null}, {kind:"small",mapName:"花果山",x:999}]) {
    assert.deepEqual(parseAiCalibrationResponse(JSON.stringify({tasks:[{x:10,y:20,...t}]})).tasks, []);
  }
});

const { TaskTracker, mergePasses, readRows } = await import("../src/components/zhuaguiPipeline.ts");
const small = parse("钟馗 傲来国(123,45)")[0];
const big = parse("鬼王 花果山(80,20)")[0];
test("静止画面失败不跳帧，成功后定期复查", () => {
  const tracker = new TaskTracker();
  for (const delay of [350,700,1400,3000]) {
    tracker.observe([], "abc", true, 1);
    assert.equal(tracker.delay, delay);
    assert.equal(tracker.skip("abc", 2), false);
  }
  assert.ok(tracker.observe([small], "abc", true, 100).waiting);
  assert.equal(tracker.skip("abc", 101), false);
  assert.equal(tracker.observe([{...small, round:3}], "abc", true, 500).ready.length, 1);
  assert.equal(tracker.skip("abc", 2500), true);
  assert.equal(tracker.skip("abc", 3500), false);
});
test("双任务互不阻塞，空帧和超时打断确认", () => {
  const t = new TaskTracker();
  t.observe([small,big],"a",true,0);
  assert.deepEqual(t.observe([small],"b",true,1000).ready,[small]);
  assert.deepEqual(t.observe([small,big],"c",true,1200).ready,[small]);
  assert.equal(t.observe([big],"d",true,10000).ready.length,0);
});
test("同帧合并不能重复计数或自动提交冲突", () => {
  assert.deepEqual(mergePasses([small],[small,big]),[small,big]);
  const conflict = mergePasses([small],[{...small,x:11}]);
  assert.equal(new TaskTracker().observe(conflict,"",false,1).ready.length,0);
});
test("粘贴图片不替代实时确认帧", () => {
  const t = new TaskTracker();
  assert.deepEqual(t.observe([small], "a", false, 100).ready, [small]);
  assert.equal(t.skip("a", 200), false);
  assert.ok(t.observe([small], "a", true, 200).waiting);
});
test("按行及横坐标还原任务，独立数字框可补逗号", () => {
  assert.equal(readRows([
    {text:"45）",row:2,bbox:[90,0,120,20]},
    {text:"钟馗",row:1,bbox:[0,0,40,20]},
    {text:"傲来国（123",row:2,bbox:[0,0,80,20]},
  ]),"钟馗\n傲来国（123,45）");
});
test("AI 请求限次，切换任务使旧回复失效", () => {
  const t = new TaskTracker();
  t.observe([small],"a",false,1);
  const revision = t.revision;
  assert.ok(t.requestAi());
  assert.ok(t.requestAi());
  assert.equal(t.requestAi(),false);
  t.observe([big],"b",false,2);
  assert.notEqual(t.revision,revision);
  assert.ok(t.requestAi());
  t.resolveAi();
  assert.equal(t.requestAi(),false);
});

const { agrees, locatePanel, panelKey, PanelSession, readPanel, validPanel, writePanel } =
  await import("../src/components/zhuaguiPanel.ts");

const region = (text, x, y, width=150) => ({ text, confidence: 0.97, bbox: [x, y, x + width, y + 20] });
const screen = [
  region("世界：来捉鬼", 430, 480),
  region("钟馗 捉鬼任务", 40, 110),
  region("傲来国（123，45）", 40, 145),
  region("鬼王任务", 40, 230),
  region("花果山（80，20）", 40, 265),
];
const rect = locatePanel(screen, 1000, 600);
test("左栏双任务的框包含标题和两条坐标，排除远处的聊天区", () => {
  assert.ok(validPanel(rect));
  assert.ok(rect.x < 0.04 && rect.y < 110/600);
  assert.ok(rect.x + rect.w < 0.43 && rect.y + rect.h > 285/600);
  const right = locatePanel([region("钟馗",890,30,100),region("傲来国(123,45)",880,60,120)],1000,600);
  assert.ok(validPanel(right) && right.x > 0.8 && right.x + right.w <= 1);
});
test("聊天、孤立标题、低分锚点和异常框不能作为定位结果", () => {
  assert.equal(locatePanel([region("世界 捉鬼 傲来国 (123,45)",5,5)],1000,600),null);
  assert.equal(locatePanel([screen[1]],1000,600),null);
  assert.equal(locatePanel([{...screen[1],confidence:0.1},screen[2]],1000,600),null);
  assert.equal(validPanel({x:0,y:0,w:1,h:1}),false);
  assert.equal(validPanel({...rect,x:NaN}),false);
});
test("AI 须明确确认完整且两条任务逐一匹配，不依赖返回顺序", () => {
  const reply = (tasks,panelComplete=true) => JSON.stringify({tasks,panelComplete});
  const a = {kind:"small",mapName:"傲来国",x:123,y:45};
  const b = {kind:"big",mapName:"花果山",x:80,y:20};
  assert.ok(agrees(reply([b,a]), [small,big]));
  for (const invalid of [reply([a,b],false),reply([a]),reply([a,a]),reply([a,{...b,x:81}]),"无法判定"]) {
    assert.equal(agrees(invalid,[small,big]),false);
  }
  assert.equal(agrees(reply([a]),parse("傲来国(123,45)")),false);
});
test("复核缓存按来源和分辨率隔离，仅保存位置，过期、损坏和清除后均失效", async () => {
  let saved;
  const storage = {getItem:()=>saved,setItem:(_,v)=>{saved=v;}};
  Object.defineProperty(globalThis, "localStorage", {value:storage,configurable:true});
  try {
    const img = {naturalWidth:1000,naturalHeight:600};
    const key = await panelKey("窗口甲",img);
    assert.ok(writePanel(key,rect));
    assert.deepEqual(readPanel(key),rect);
    assert.ok(!saved.includes("窗口甲") && !saved.includes("tasks"));
    assert.equal(readPanel(await panelKey("窗口乙",img)),undefined);
    assert.equal(readPanel(await panelKey("窗口甲",{...img,naturalHeight:700})),undefined);
    assert.equal(writePanel(key,{...rect,h:2}),false);
    assert.deepEqual(readPanel(key),rect);
    const stale = JSON.parse(saved);
    stale[0].at = 0;
    saved = JSON.stringify(stale);
    assert.equal(readPanel(key),undefined);
    saved = "bad";
    assert.equal(readPanel(key),undefined);
    writePanel(key,rect);
    assert.ok(writePanel(key));
    assert.equal(readPanel(key),undefined);
  } finally {
    delete globalThis.localStorage;
  }
});
test("实时两帧一致才复核，任务变化、切源和连续失败使旧请求失效", () => {
  const p = new PanelSession();
  const e = {key:"来源",preview:"",rect,tasks:[small]};
  p.begin(e.key,false);
  assert.ok(!p.observe(e,true));
  assert.ok(p.observe(e,true));
  const version = p.generation;
  assert.ok(!p.observe({...e,tasks:[big]},true));
  assert.notEqual(p.generation,version);
  for (let i=0;i<3;i++) p.observe({...e,tasks:[]},true);
  assert.equal(p.misses,3);
  const before = p.generation;
  p.begin("其他",false);
  assert.notEqual(p.generation,before);
  assert.equal(p.evidence,undefined);
  assert.ok(p.observe(e,false));
});

test("主怪库覆盖大鬼、变异小鬼、OCR 混淆字与别名学习", () => {
  assert.equal(parse("黑无常 鬼王 吸血鬼 北俱芦洲(120,80)")[0].archetype, "xixuegui");
  assert.equal(parse("鬼王 夜罗刹 麒麟山(90,60)")[0].archetype, "yeluosha");
  assert.equal(parse("鬼王 炎魔伸 地狱迷言三层(60,40)")[0].archetype, "yanmoshen");
  assert.equal(parse("钟馗 变异马面 傲来国(80,40)")[0].archetype, "variant_mamian");
  assert.equal(parse("钟馗 变异马而 傲来国(80,40)")[0].archetype, "variant_mamian");
  assert.equal(parse("钟馗 儡尸 长寿村(80,40)")[0].archetype, "jiangshi");

  const learned = learnFromCorrection(profile, {
    rawGhostToken: "鬼将王",
    correctedArchetype: "guijiang",
    correctedMapId: "dm3",
  });
  assert.equal(learned.ghostAliases["鬼将王"], "guijiang");
  assert.equal(parseGhostOcrTasks("鬼王 鬼将王 地狱迷宫三层(50,50)", learned)[0].archetype, "guijiang");
});

test("坐标演进与 ±50 几何不变量：同图收敛切点位，超 ±50 重置为新任务，手工锁定不拦新鬼", () => {
  const init = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 3,
    archetype: "unknown",
    source: "ocr",
  }, 1000);
  assert.equal(init.coordRefined, false);
  assert.deepEqual([init.initialX, init.initialY, init.x, init.y], [100, 80, 100, 80]);

  // 同图同环且带「处」语义更新坐标 -> 自动切换为点位，保留 initial 与 acceptedAt
  const refined = mergeGhostTaskUpdate(init, {
    kind: "small",
    mapId: "al",
    x: 132,
    y: 65,
    round: 3,
    archetype: "mamian",
    coordPrecision: "exact",
    source: "ocr",
  }, 2000);
  assert.equal(refined.coordRefined, true);
  assert.equal(refined.coordPrecision, "exact");
  assert.deepEqual([refined.initialX, refined.initialY, refined.x, refined.y], [100, 80, 132, 65]);
  assert.equal(refined.acceptedAt, 1000);
  assert.equal(refined.archetype, "mamian");

  // 即使未识别到环数，超出 initial ±50 也必须判定为新任务并重置计时与范围框
  const newSameMap = mergeGhostTaskUpdate(refined, {
    kind: "small",
    mapId: "al",
    x: 180,
    y: 80,
    round: null,
    archetype: "unknown",
    source: "ocr",
  }, 9000);
  assert.equal(newSameMap.coordRefined, false);
  assert.equal(newSameMap.acceptedAt, 9000);
  assert.deepEqual([newSameMap.initialX, newSameMap.initialY], [180, 80]);

  // 手工修正坐标后，旧 OCR 帧不得回盖手工坐标或主怪；新任务（换图）自动解除锁定
  const manual = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: null,
    archetype: "niutou",
    source: "manual",
  }, 1000);
  assert.equal(mergeGhostTaskUpdate(manual, {
    kind: "small",
    mapId: "al",
    x: 105,
    y: 85,
    round: null,
    archetype: "mamian",
    source: "ocr",
  }, 2000), null);
  // 首帧环数未知、次帧补全环数不误判为新任务
  const withRound = mergeGhostTaskUpdate(manual, {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 5,
    archetype: "niutou",
    source: "ocr",
  }, 2500);
  assert.equal(withRound.round, 5);
  assert.equal(withRound.acceptedAt, 1000);
  assert.equal(withRound.archetype, "niutou");
  const autoNext = mergeGhostTaskUpdate(withRound, {
    kind: "small",
    mapId: "cs",
    x: 80,
    y: 120,
    round: 6,
    archetype: "unknown",
    source: "ocr",
  }, 3000);
  assert.equal(autoNext.mapId, "cs");
  assert.equal(autoNext.source, "ocr");
});

test("PanelSession 按数值比较 rect，且自动定位复用 OCR 错字表且忽略泛化鬼魂词", () => {
  const p = new PanelSession();
  const e1 = { key: "k", preview: "", rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, tasks: [small] };
  const e2 = { key: "k", preview: "", rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, tasks: [small] };
  p.begin("k", false);
  p.observe(e1, true);
  assert.ok(p.observe(e2, true));
  const typoRect = locatePanel([region("鬼王", 40, 100), region("地狱迷言三层(60,40)", 40, 130)], 1000, 600);
  assert.ok(validPanel(typoRect));
  assert.equal(locatePanel([region("高鬼魂", 40, 100), region("野外(10,20)", 40, 130)], 1000, 600), null);
});

const {
  confirmAliasCandidate,
  dismissAliasCandidate,
  getPanelMemory,
  getPendingAliasCandidates,
  recordPanelHealth,
  removePanelMemory,
  upsertPanelMemory,
} = await import("../src/components/zhuaguiOcr.ts");
const { expandPanel, parseAiLocateResponse } = await import("../src/components/zhuaguiPanel.ts");

test("P0 拼音同音兜底与 Tier 2 自动扩框限制", () => {
  const [pyTask] = parse("钟馗 傲莱国(88,66)");
  assert.equal(pyTask.mapId, "al");
  assert.equal(pyTask.x, 88);
  assert.equal(pyTask.y, 66);

  const expanded = expandPanel({ x: 0.72, y: 0.16, w: 0.27, h: 0.34 });
  assert.ok(validPanel(expanded));
  assert.ok(expanded.x <= 0.72 && expanded.y <= 0.16);
  const clamped = expandPanel({ x: 0.9, y: 0.8, w: 0.1, h: 0.2 });
  assert.ok(validPanel(clamped));
  assert.ok(clamped.x + clamped.w <= 1.000001 && clamped.y + clamped.h <= 1.000001);
});

test("P1 AI 全图定位解析校验与 ai_candidate 候选确认闭环", () => {
  const good = parseAiLocateResponse('```json\n{"found":true,"bbox":[0.7,0.15,0.95,0.5],"reason":"右上任务栏"}\n```');
  assert.ok(validPanel(good));
  assert.ok(Math.abs(good.w - 0.25) < 1e-6);
  assert.equal(parseAiLocateResponse('{"found":false,"bbox":[0.7,0.15,0.95,0.5]}'), null);
  assert.equal(parseAiLocateResponse('{"found":true,"bbox":[0,0,1,1]}'), null);
  assert.equal(parseAiLocateResponse('{"found":true,"bbox":[0.8,0.5,0.7,0.6]}'), null);
  assert.equal(parseAiLocateResponse("无法识别"), null);

  let p = learnFromCorrection(profile, { rawMapToken: "蓬莱仙境", correctedMapId: "al", source: "ai" });
  p = learnFromCorrection(p, { rawMapToken: "蓬莱仙境", correctedMapId: "al", source: "ai" });
  const pending = getPendingAliasCandidates(p);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].hits, 2);
  // 未确认前 detectMap 必须不采纳 ai_candidate
  assert.equal(parseGhostOcrTasks("钟馗 蓬莱仙境(20,30)", p)[0]?.mapId ?? null, null);
  const confirmed = confirmAliasCandidate(p, "蓬莱仙境");
  assert.equal(getPendingAliasCandidates(confirmed).length, 0);
  assert.equal(confirmed.mapAliasMeta["蓬莱仙境"].state, "verified");
  assert.equal(parseGhostOcrTasks("钟馗 蓬莱仙境(20,30)", confirmed)[0].mapId, "al");

  const dismissed = dismissAliasCandidate(p, "蓬莱仙境");
  assert.equal(getPendingAliasCandidates(dismissed).length, 0);
  assert.equal(dismissed.mapAliases["蓬莱仙境"], undefined);
});

test("P2 panels 位置记忆与旧版 profile 兼容性", () => {
  const legacy = normalizeOcrProfile({ version: 1, mapAliases: {}, learnedCount: 0 });
  assert.deepEqual(legacy.panels, {});

  let p = upsertPanelMemory(legacy, "src:1920x1080", { x: 0.72, y: 0.16, w: 0.25, h: 0.3 }, "manual");
  assert.equal(getPanelMemory(p, "src:1920x1080")?.origin, "manual");
  p = recordPanelHealth(p, "src:1920x1080", false);
  p = recordPanelHealth(p, "src:1920x1080", false);
  assert.equal(getPanelMemory(p, "src:1920x1080")?.fails, 2);
  p = recordPanelHealth(p, "src:1920x1080", true);
  assert.equal(getPanelMemory(p, "src:1920x1080")?.fails, 0);
  p = removePanelMemory(p, "src:1920x1080");
  assert.equal(getPanelMemory(p, "src:1920x1080"), undefined);
});

const { computeNameArchetypeTendency, getGhostLore } = await import("../src/components/zhuaguiData.ts");
const { AutoSettleTracker, shouldSettleOnReplace } = await import("../src/components/zhuaguiPipeline.ts");
const {
  EMPTY_MONSTER_TEMPLATES,
  isCombatHudText,
  locateCombatBossCropRect,
  matchMonsterEmbedding,
  parseCombatBossAiResponse,
  recordTemplateFeedback,
  upsertMonsterTemplate,
} = await import("../src/components/zhuaguiVision.ts");

test("实机任务名号提取、典故简介与同图不同名号防误合并", () => {
  const [s1] = parse("钟馗抓鬼（第8个）：去大唐境外620,17附近抓巳时二刻浇虚鬼。");
  assert.equal(s1.kind, "small");
  assert.equal(s1.mapId, "jw");
  assert.equal(s1.round, 8);
  assert.deepEqual([s1.x, s1.y], [620, 17]);
  assert.equal(s1.timePrefix, "巳时二刻");
  assert.equal(s1.ghostName, "浇虚鬼");
  assert.equal(s1.ghostTitle, "巳时二刻浇虚鬼");

  const [b1] = parse("降服千年厉鬼（第8个）：去北俱芦洲的182,100附近降服亥时二刻毒鬼王，剩余(36)分钟");
  assert.equal(b1.kind, "big");
  assert.equal(b1.mapId, "bjlz");
  assert.equal(b1.round, 8);
  assert.equal(b1.ghostName, "毒鬼王");
  assert.equal(b1.ghostTitle, "亥时二刻毒鬼王");
  assert.ok(getGhostLore(b1.ghostName, "big")?.origin.includes("地藏经"));

  // 同图同邻近坐标但名号改变时必须判定为新任务
  const first = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "cs",
    x: 112,
    y: 66,
    round: null,
    archetype: "unknown",
    ghostTitle: "酉时一刻幽冥鬼",
    ghostName: "幽冥鬼",
    source: "ocr",
  }, 1000);
  // 名号相同但一侧少了时辰前缀，仍视为同一只鬼（不重置 acceptedAt）
  const sameWithoutPrefix = mergeGhostTaskUpdate(first, {
    kind: "small",
    mapId: "cs",
    x: 115,
    y: 68,
    round: null,
    archetype: "unknown",
    ghostTitle: "幽冥鬼",
    ghostName: "幽冥鬼",
    source: "ocr",
  }, 5000);
  assert.equal(sameWithoutPrefix.acceptedAt, 1000);
  // OCR 把「巳时」误识为「已时」仍能还原为「巳时」
  const [typoTimed] = parse("钟馗抓鬼：去大唐境外620,17附近抓已时二刻浇虚鬼");
  assert.equal(typoTimed.timePrefix, "巳时二刻");
  assert.equal(typoTimed.ghostName, "浇虚鬼");
  const nextSameArea = mergeGhostTaskUpdate(first, {
    kind: "small",
    mapId: "cs",
    x: 120,
    y: 70,
    round: null,
    archetype: "unknown",
    ghostTitle: "卯时一刻恶赖鬼",
    ghostName: "恶赖鬼",
    source: "ocr",
  }, 20000);
  assert.equal(nextSameArea.acceptedAt, 20000);
  assert.equal(nextSameArea.ghostTitle, "卯时一刻恶赖鬼");

  const logs = Array.from({ length: 5 }, (_, i) => ({
    ghostName: "温斯鬼",
    archetype: i < 4 ? "jiangshi" : "mamian",
  }));
  assert.equal(computeNameArchetypeTendency(logs, "温斯鬼")?.archetype, "jiangshi");
  assert.equal(computeNameArchetypeTendency(logs.slice(0, 4), "温斯鬼"), null);
});

test("自动结算状态机：遮挡不误结、双鬼独立、新鬼顶替与环数防切号", () => {
  const activeSmall = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 7,
    archetype: "unknown",
    ghostTitle: "酉时一刻幽冥鬼",
    ghostName: "幽冥鬼",
    source: "ocr",
  }, 0);
  const activeBig = mergeGhostTaskUpdate(null, {
    kind: "big",
    mapId: "tg",
    x: 210,
    y: 39,
    round: 8,
    archetype: "unknown",
    ghostTitle: "未时三刻胎卵鬼王",
    ghostName: "胎卵鬼王",
    source: "ocr",
  }, 0);

  const settle = new AutoSettleTracker();
  // 复现回归：遮挡前连续 2 次缺失，随后被遮挡（panelVisible=false），恢复后仅缺失 1 次不得误结算
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 15000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 19000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [], panelVisible: false, fromLive: true, now: 20500 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 22000 }), []);
  // 恢复后仍需重新累积满 3 帧且跨度 >= 3.5s 才结算
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 24000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 26000 }), ["small"]);

  // 观察间隔过长（> 8s）也必须重置缺失计数，不能把历史漏读拼接起来
  settle.reset();
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 30000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 32000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 41000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 43000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 45000 }), ["small"]);

  // 新鬼顶替：7 -> 8 环合法顶替结算；7 -> 3 环（切五开窗口）不结算；新任务环数缺失（null）时不误结算
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "jw", x: 620, y: 17, round: 8, ghostTitle: "巳时二刻浇虚鬼", ghostName: "浇虚鬼" }, 20000), true);
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "jw", x: 620, y: 17, round: 3, ghostTitle: "巳时二刻浇虚鬼", ghostName: "浇虚鬼" }, 20000), false);
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "jw", x: 620, y: 17, round: null, ghostTitle: "巳时二刻浇虚鬼", ghostName: "浇虚鬼" }, 20000), false);
});

test("方案 B 战斗态识别：名号脚标锚定主怪排除小怪、ONNX 模板库双门控与纠偏", () => {
  assert.equal(isCombatHudText("剩余回合: 7\n人物: 阎罗令\n召唤兽: 物理攻击"), true);
  assert.equal(isCombatHudText("大唐境外 620, 17"), false);

  const combatRegions = [
    region("马面", 120, 320, 60), // 干扰小怪名
    region("浇虚鬼", 680, 500, 70), // 已裁剪敌方半区右下偏远位置也能锚定（不再重复乘 0.72/0.78）
  ];
  const loc = locateCombatBossCropRect(combatRegions, 800, 600, "浇虚鬼");
  assert.equal(loc.anchored, true);
  assert.ok(loc.rect.x + loc.rect.w / 2 > 0.75 && loc.rect.y < 500 / 600);
  assert.equal(locateCombatBossCropRect([], 800, 600, "浇虚鬼").anchored, false);

  // 构造两类夹角向量测试双门控（高相似但差距不足 -> ambiguous_margin）与纠偏淘汰
  const norm = (a, b) => {
    const len = Math.hypot(a, b);
    return Array.from({ length: 64 }, (_, i) => (i === 0 ? a / len : i === 1 ? b / len : 0));
  };
  const vecA = norm(0.92, 0.39);
  const vecB = norm(0.39, 0.92);
  const vecMid = norm(1, 1); // 与 vecA / vecB 相似度均约为 0.926 >= 0.84，且 margin = 0

  let store = upsertMonsterTemplate(EMPTY_MONSTER_TEMPLATES, {
    embedding: vecA,
    archetype: "mamian",
    kind: "small",
    source: "ai",
  });
  store = upsertMonsterTemplate(store, {
    embedding: vecB,
    archetype: "niutou",
    kind: "small",
    source: "ai",
  });
  const okMatch = matchMonsterEmbedding(vecA, store, "small");
  assert.equal(okMatch.matched, true);
  assert.equal(okMatch.archetype, "mamian");
  // 模糊中间向量同时接近两个类别 -> margin 不足必须拒识
  const ambig = matchMonsterEmbedding(vecMid, store, "small");
  assert.equal(ambig.matched, false);
  assert.equal(ambig.reason, "ambiguous_margin");

  // 连续 3 次负反馈自动淘汰错误模板
  const id = okMatch.templateId;
  store = recordTemplateFeedback(store, id, false);
  store = recordTemplateFeedback(store, id, false);
  store = recordTemplateFeedback(store, id, false);
  assert.equal(store.entries.some((e) => e.id === id), false);

  // 满 12 条高命中模板时新入库样本仍保留（淘汰最弱旧条目）
  let fullStore = EMPTY_MONSTER_TEMPLATES;
  for (let i = 0; i < 12; i++) {
    const v = Array.from({ length: 64 }, (_, idx) => (idx === i ? 1 : 0));
    fullStore = upsertMonsterTemplate(fullStore, { embedding: v, archetype: "niutou", kind: "small", source: "ai" });
    fullStore = upsertMonsterTemplate(fullStore, { embedding: v, archetype: "niutou", kind: "small", source: "ai" });
  }
  const v13 = Array.from({ length: 64 }, (_, idx) => (idx === 20 ? 1 : 0));
  fullStore = upsertMonsterTemplate(fullStore, { embedding: v13, archetype: "niutou", kind: "small", source: "manual" });
  assert.equal(fullStore.entries.filter((e) => e.archetype === "niutou").length, 12);
  assert.ok(fullStore.entries.some((e) => e.embedding[20] === 1));

  assert.equal(parseCombatBossAiResponse('{"archetype":"xixuegui","confidence":0.92}').archetype, "xixuegui");
  assert.equal(parseCombatBossAiResponse('{"archetype":"unknown","confidence":0}'), null);
});

test("名号冲突需两帧一致才确认、同坐标不同环/名号不被抑制、点位回退初期坐标恢复范围框", () => {
  const tracker = new TaskTracker();
  const base = parse("钟馗 傲来国(38,122)")[0];
  // 两帧同坐标但名号不同 -> 暂不确认，直到连续两帧名号一致
  assert.equal(tracker.observe([{ ...base, ghostName: "胎卵鬼", round: 1 }], "s1", true, 1000).ready.length, 0);
  assert.equal(tracker.observe([{ ...base, ghostName: "浇虚鬼", round: 1 }], "s2", true, 1500).waiting, true);
  const confirmed = tracker.observe([{ ...base, ghostName: "浇虚鬼", round: 1 }], "s3", true, 2000);
  assert.equal(confirmed.ready.length, 1);
  assert.equal(confirmed.ready[0].ghostName, "浇虚鬼");

  // 已抓后 5 分钟内同坐标若出现新环数/新名号，不得被旧抑制吞掉（包括同名同坐标仅环次变化）
  tracker.dismiss("small|al|38|122", 2000, { round: 1, ghostName: "浇虚鬼" });
  assert.equal(tracker.isDismissed("small|al|38|122", 2000 + 300_000, { round: 1, ghostName: "浇虚鬼" }), true);
  assert.equal(tracker.isDismissed("small|al|38|122", 2000 + 300_000, { round: 2, ghostName: "浇虚鬼" }), false);
  tracker.dismiss("small|al|38|122", 2000, { round: 1, ghostName: "浇虚鬼" });
  assert.equal(tracker.isDismissed("small|al|38|122", 2000 + 300_000, { round: 2, ghostName: "温斯鬼" }), false);

  // 先识别到「附近」范围，随后即使坐标微变但后缀未知（unknown），不得仅凭数值变化误切为精确点位
  const initNear = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "al",
    x: 38,
    y: 122,
    round: 1,
    archetype: "unknown",
    coordPrecision: "range",
    source: "ocr",
  }, 1000);
  const shiftedUnknown = mergeGhostTaskUpdate(initNear, {
    kind: "small",
    mapId: "al",
    x: 39,
    y: 122,
    round: 1,
    archetype: "unknown",
    coordPrecision: "unknown",
    source: "ocr",
  }, 2000);
  assert.equal(shiftedUnknown.x, 39);
  assert.equal(shiftedUnknown.coordRefined, false);
  assert.equal(shiftedUnknown.coordPrecision, "unknown");
  // 若文本明确变为「处」，立即切换精确点位
  const becameExact = mergeGhostTaskUpdate(shiftedUnknown, {
    kind: "small",
    mapId: "al",
    x: 42,
    y: 118,
    round: 1,
    archetype: "unknown",
    coordPrecision: "exact",
    source: "ocr",
  }, 3000);
  assert.equal(becameExact.coordRefined, true);
  assert.equal(becameExact.coordPrecision, "exact");
});

test("解析识别「附近 / 处」坐标语义、碗子山/波月洞鬼王地图、北俱传送女娲坐标与待核日志统计", () => {
  const nearTask = parse("钟馗 傲来国(38,122)附近")[0];
  const exactTask = parse("钟馗 傲来国(38,122)处")[0];
  assert.equal(nearTask.coordPrecision, "range");
  assert.equal(exactTask.coordPrecision, "exact");

  // 首次即抓到「处」时直接展示精确点位，同坐标由「附近」变「处」也切换精确点位
  const firstExact = mergeGhostTaskUpdate(null, { ...exactTask, archetype: "unknown", source: "ocr" }, 1000);
  assert.equal(firstExact.coordRefined, true);
  const firstNear = mergeGhostTaskUpdate(null, { ...nearTask, archetype: "unknown", source: "ocr" }, 1000);
  assert.equal(firstNear.coordRefined, false);
  // 若文本仍明确带「附近」，即便坐标出现 1 格抖动仍保留 ±50 范围
  const nearJitter = mergeGhostTaskUpdate(
    firstNear,
    { ...nearTask, x: 39, coordPrecision: "range", archetype: "unknown", source: "ocr" },
    2000,
  );
  assert.equal(nearJitter.coordRefined, false);

  // 鬼王高等级场景：碗子山与波月洞，以及北俱芦洲传送女娲坐标 (14,156)
  const wzsTask = parse("黑无常 鬼王 碗子山(63,173)附近")[0];
  const bydTask = parse("鬼王 波月洞(14,93)处")[0];
  assert.equal(wzsTask.mapId, "wzs");
  assert.equal(wzsTask.kind, "big");
  assert.equal(bydTask.mapId, "byd");
  assert.equal(bydTask.kind, "big");
  assert.equal(bydTask.coordPrecision, "exact");
  assert.ok(ZHUAGUI_MAPS.bjlz.landmarks.some((l) => l.x === 14 && l.y === 156));

  // 未收录地图应保留 rawMapToken 便于界面提示
  const unknownMap = parse("黑无常 鬼王 蓬莱仙岛(20,30)")[0];
  assert.equal(unknownMap.mapId, null);
  assert.equal(unknownMap.rawMapToken, "蓬莱仙岛");

  // 自动消失待核日志不计入完成数、近一小时完成数、地图分布及主怪分布，仅单独统计待核数（含旧版无 outcome 的 auto_vanished 记录）
  const st = computeZhuaguiStats(
    [
      { id: "1", ts: 1000, kind: "small", round: 1, mapId: "al", x: 38, y: 122, archetype: "mamian", source: "ocr", outcome: "confirmed" },
      { id: "2", ts: 2000, kind: "big", round: 2, mapId: "wzs", x: 63, y: 173, archetype: "xixuegui", source: "ocr", settleMode: "auto_vanished", outcome: "unverified" },
      { id: "3", ts: 2500, kind: "big", round: 3, mapId: "byd", x: 14, y: 93, archetype: "yanmoshen", source: "ocr", settleMode: "auto_vanished" },
      { id: "4", ts: 2600, kind: "small", round: 4, mapId: "zz", x: 110, y: 90, archetype: "niutou", source: "manual" },
    ],
    3000,
  );
  assert.equal(st.totalEntries, 4);
  assert.equal(st.total, 2);
  assert.equal(st.confirmedCount, 2);
  assert.equal(st.unverifiedCount, 2);
  assert.equal(st.hourCount, 2);
  assert.equal(st.unverifiedHourCount, 2);
  assert.equal(st.smallCount, 2);
  assert.equal(st.bigCount, 0);
  assert.equal(st.mapCounts.length, 2);
});

test("已确认点位在同图同鬼坐标偏移且文本无后缀时撤回为非点位，避免误画未核实点位", () => {
  const exact = mergeGhostTaskUpdate(
    null,
    {
      kind: "small",
      mapId: "al",
      x: 38,
      y: 122,
      round: 2,
      archetype: "unknown",
      coordPrecision: "exact",
      source: "ocr",
    },
    1000,
  );
  assert.equal(exact.coordRefined, true);

  // 坐标未变但单帧漏掉「处」后缀：保留精确点位抗抖
  const sameCoordUnknown = mergeGhostTaskUpdate(
    exact,
    {
      kind: "small",
      mapId: "al",
      x: 38,
      y: 122,
      round: 2,
      archetype: "unknown",
      coordPrecision: "unknown",
      source: "ocr",
    },
    1500,
  );
  assert.equal(sameCoordUnknown.coordRefined, true);

  // 坐标发生偏移且无「处」后缀：必须取消点位（coordRefined = false），防止对未核实坐标继续画图钉
  const shiftedUnknown = mergeGhostTaskUpdate(
    sameCoordUnknown,
    {
      kind: "small",
      mapId: "al",
      x: 39,
      y: 122,
      round: 2,
      archetype: "unknown",
      coordPrecision: "unknown",
      source: "ocr",
    },
    2000,
  );
  assert.equal(shiftedUnknown.x, 39);
  assert.equal(shiftedUnknown.coordRefined, false);
  assert.equal(shiftedUnknown.coordPrecision, "unknown");

  // 后续若新坐标明确带「处」后缀，则恢复点位
  const shiftedExact = mergeGhostTaskUpdate(
    shiftedUnknown,
    {
      kind: "small",
      mapId: "al",
      x: 39,
      y: 122,
      round: 2,
      archetype: "unknown",
      coordPrecision: "exact",
      source: "ocr",
    },
    2500,
  );
  assert.equal(shiftedExact.coordRefined, true);
  assert.equal(shiftedExact.coordPrecision, "exact");
});

test("F1/F2/F8：切源第二帧与重连不误确认旧任务、AI 缺精度改坐标撤回图钉、日志坏元素安全过滤", () => {
  // F1：旧来源任务 N（captureToken = 1:winA）
  const oldTask = mergeGhostTaskUpdate(
    null,
    {
      kind: "small",
      mapId: "al",
      x: 50,
      y: 60,
      round: 3,
      archetype: "niutou",
      coordPrecision: "range",
      source: "ocr",
      captureToken: "1:winA",
    },
    1_000,
  );
  const incomingNext = parse("钟馗 第4环 朱紫国(120,80)")[0];
  // 切换窗口后的第二帧（panelChangedThisFrame 已变为 false，但 captureToken 变为 2:winB）：严禁按已确认完成替换
  assert.equal(
    isConfirmedAutoReplace(oldTask, incomingNext, 25_000, {
      fromLive: true,
      sourceChanged: false,
      captureToken: "2:winB",
    }),
    false,
  );
  // 停止后重新共享同一标题窗口（epoch 变化 1:winA -> 2:winA）：同样不得误确认
  assert.equal(
    isConfirmedAutoReplace(oldTask, incomingNext, 25_000, {
      fromLive: true,
      sourceChanged: false,
      captureToken: "2:winA",
    }),
    false,
  );
  // 同一连续来源同 epoch（1:winA）且第 3 -> 4 环：允许按连续递增确认完成
  assert.equal(
    isConfirmedAutoReplace(oldTask, incomingNext, 25_000, {
      fromLive: true,
      sourceChanged: false,
      captureToken: "1:winA",
    }),
    true,
  );
  const incomingWrap = parse("钟馗 第1环 朱紫国(120,80)")[0];
  assert.equal(
    isConfirmedAutoReplace({ ...oldTask, round: 10 }, incomingWrap, 25_000, {
      fromLive: true,
      sourceChanged: false,
      captureToken: "1:winA",
    }),
    true,
  );

  // F2：parseAiCalibrationResponse 缺省 coordPrecision 规范化为 unknown；原精确点位若 AI 改坐标则取消图钉
  const aiRes = parseAiCalibrationResponse(
    JSON.stringify({
      tasks: [{ kind: "small", mapName: "傲来国", x: 124, y: 45, round: 2, archetype: "mamian" }],
    }),
  );
  assert.ok(aiRes && aiRes.tasks.length === 1);
  assert.equal(aiRes.tasks[0].coordPrecision, "unknown");
  const prevExact = mergeGhostTaskUpdate(
    null,
    {
      kind: "small",
      mapId: "al",
      x: 123,
      y: 45,
      round: 2,
      archetype: "unknown",
      coordPrecision: "exact",
      source: "ocr",
    },
    1_000,
  );
  assert.equal(prevExact.coordRefined, true);
  const aiMerged = mergeGhostTaskUpdate(
    prevExact,
    {
      kind: "small",
      mapId: "al",
      x: aiRes.tasks[0].x,
      y: aiRes.tasks[0].y,
      round: aiRes.tasks[0].round,
      archetype: aiRes.tasks[0].archetype,
      coordPrecision: aiRes.tasks[0].coordPrecision,
      source: "ai",
    },
    2_000,
  );
  assert.equal(aiMerged.x, 124);
  assert.equal(aiMerged.coordRefined, false);
  assert.equal(aiMerged.coordPrecision, "unknown");

  // F8：损坏或含 null 的日志条目不得抛 TypeError，且过滤后保留扩展字段
  const sanitized = sanitizeZhuaguiLogEntries([
    null,
    "corrupted",
    { id: "missing-map", ts: 1000, kind: "small", x: 10, y: 20 },
    {
      id: "good-1",
      ts: 2000,
      kind: "small",
      round: 2,
      mapId: "al",
      x: 38,
      y: 122,
      archetype: "niutou",
      source: "ocr",
      extraField: "preserved",
    },
  ]);
  assert.equal(sanitized.droppedCount, 3);
  assert.equal(sanitized.entries.length, 1);
  assert.equal(sanitized.entries[0].extraField, "preserved");

  const statsWithBad = computeZhuaguiStats([null, undefined, sanitized.entries[0]], 3000);
  assert.equal(statsWithBad.total, 1);
  assert.equal(statsWithBad.confirmedCount, 1);
});
