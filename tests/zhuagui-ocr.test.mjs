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
  matchCanonicalGhostName,
  parseGhostCompletionMessage,
  parseGhostOcrTasks,
  parseAiCalibrationResponse,
  shouldInvokeAiCalibration,
  learnFromCorrection,
} = await import("../src/components/zhuaguiOcr.ts");
const { mergeGhostTaskUpdate, ZHUAGUI_MAPS } = await import("../src/components/zhuaguiData.ts");
const { computeZhuaguiStats, formatDuration, sanitizeZhuaguiLogEntries } = await import("../src/components/zhuaguiSync.ts");
const { complete, isConfirmedAutoReplace, isTaskPanelVisible } = await import("../src/components/zhuaguiPipeline.ts");
const { buildObsCaptureTargetList } = await import("../src/components/obsClient.ts");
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

test("坐标演进与 ±50 几何不变量：统一保持范围框、超 ±50 重置为新任务，手工锁定不拦新鬼", () => {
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
  assert.equal(init.coordPrecision, "range");
  assert.deepEqual([init.initialX, init.initialY, init.x, init.y], [100, 80, 100, 80]);

  // 同图同环即使传入「exact」也不再自动切为精确点位，统一保持 ±50 范围红框与 initial/acceptedAt
  const updatedSame = mergeGhostTaskUpdate(init, {
    kind: "small",
    mapId: "al",
    x: 132,
    y: 65,
    round: 3,
    archetype: "mamian",
    coordPrecision: "exact",
    source: "ocr",
  }, 2000);
  assert.equal(updatedSame.coordRefined, false);
  assert.equal(updatedSame.coordPrecision, "range");
  assert.deepEqual([updatedSame.initialX, updatedSame.initialY, updatedSame.x, updatedSame.y], [100, 80, 132, 65]);
  assert.equal(updatedSame.acceptedAt, 1000);
  assert.equal(updatedSame.archetype, "mamian");

  // 即使未识别到环数，超出 initial ±50 也必须判定为新任务并重置计时与范围框
  const newSameMap = mergeGhostTaskUpdate(updatedSame, {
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

const { computeNameArchetypeTendency } = await import("../src/components/zhuaguiData.ts");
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
  // 恢复后仍需重新累积满 3 帧且跨度 >= 3.0s 才结算
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 24000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 26000 }), ["small"]);

  // 观察间隔过长（> 8s）也必须重置缺失计数，不能把历史漏读拼接起来
  settle.reset();
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 30000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 32000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 41000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 43000 }), []);
  assert.deepEqual(settle.observe({ activeSmall, activeBig, parsedTasks: [big], panelVisible: true, fromLive: true, now: 45000 }), ["small"]);

  // 新鬼顶替：7 -> 8 环合法顶替结算；7 -> 3 环（切五开窗口）不结算；新任务环数缺失但地图/坐标明确变化时允许替换结算
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "jw", x: 620, y: 17, round: 8, ghostTitle: "巳时二刻浇虚鬼", ghostName: "浇虚鬼" }, 20000), true);
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "jw", x: 620, y: 17, round: 3, ghostTitle: "巳时二刻浇虚鬼", ghostName: "浇虚鬼" }, 20000), false);
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "jw", x: 620, y: 17, round: null, ghostTitle: "巳时二刻浇虚鬼", ghostName: "浇虚鬼" }, 20000), true);
  // 同地图±50内即使环数缺失且名号抖动也不得误结算替换
  assert.equal(shouldSettleOnReplace(activeSmall, { mapId: "al", x: 105, y: 82, round: null, ghostTitle: "酉时幽鬼", ghostName: "幽鬼" }, 20000), false);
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

test("TaskTracker 不因名号/后缀抖动卡死、手动 45s 短抑制换图即解、统一 range 范围模式", () => {
  const tracker = new TaskTracker();
  const base = parse("钟馗 傲来国(38,122)")[0];
  // 确认键只看 kind|mapId|x|y：首帧名号/后缀轻微抖动不阻塞第 2 帧上屏，复核间隔压在 120~200ms
  const firstFrame = tracker.observe([{ ...base, ghostName: "胎卵鬼", coordPrecision: "unknown", round: 1 }], "s1", true, 1000);
  assert.equal(firstFrame.waiting, true);
  assert.ok(tracker.delay >= 120 && tracker.delay <= 200);
  const secondFrame = tracker.observe([{ ...base, ghostName: "浇虚鬼", coordPrecision: "range", round: 1 }], "s2", true, 1150);
  assert.equal(secondFrame.ready.length, 1);
  assert.equal(secondFrame.ready[0].ghostName, "浇虚鬼");

  // 手动点击「已抓 ✓」触发 45 秒短抑制，同坐标不同环/名号立即解除，超过 45 秒自动到期
  tracker.dismiss("small|al|38|122", 2000, { round: 1, ghostName: "浇虚鬼" });
  assert.equal(tracker.isDismissed("small|al|38|122", 2000 + 20_000, { round: 1, ghostName: "浇虚鬼" }), true);
  assert.equal(tracker.isDismissed("small|al|38|122", 2000 + 46_000, { round: 1, ghostName: "浇虚鬼" }), false);
  tracker.dismiss("small|al|38|122", 2000, { round: 1, ghostName: "浇虚鬼" });
  assert.equal(tracker.isDismissed("small|al|38|122", 2000 + 10_000, { round: 2, ghostName: "浇虚鬼" }), false);
  // 换图或换坐标时立即解除同类型旧抑制
  tracker.dismiss("small|al|38|122", 2000, { round: 1, ghostName: "浇虚鬼" });
  const moved = parse("钟馗 长寿村(80,100)")[0];
  assert.equal(tracker.observe([moved], "s3", false, 3000).ready.length, 1);
  assert.equal(tracker.isDismissed("small|al|38|122", 3000), false);
});

test("取消自动精确点位判定（统一 range 红框）、碗子山/波月洞鬼王地图与待核日志统计", () => {
  const nearTask = parse("钟馗 傲来国(38,122)附近")[0];
  const exactSuffixTask = parse("钟馗 傲来国(38,122)处")[0];
  assert.equal(nearTask.coordPrecision, "range");
  assert.equal(exactSuffixTask.coordPrecision, "range");

  // 即使文本带「处」也始终保持 coordRefined = false，统一展示 ±50 范围红框 + 坐标点标记
  const mergedWithSuffix = mergeGhostTaskUpdate(null, { ...exactSuffixTask, archetype: "unknown", source: "ocr" }, 1000);
  assert.equal(mergedWithSuffix.coordRefined, false);
  assert.equal(mergedWithSuffix.coordPrecision, "range");
  const mergedNear = mergeGhostTaskUpdate(null, { ...nearTask, archetype: "unknown", source: "ocr" }, 1000);
  assert.equal(mergedNear.coordRefined, false);
  const nearJitter = mergeGhostTaskUpdate(
    mergedNear,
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
  assert.equal(bydTask.coordPrecision, "range");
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
  assert.equal(st.hourRoundCount, 2);
  assert.equal(st.unverifiedHourCount, 2);
  assert.equal(st.smallCount, 2);
  assert.equal(st.bigCount, 0);
  assert.equal(st.mapCounts.length, 2);

  // 大小鬼一起做：1 小 + 1 大在 1 小时内只算 1 环
  const pairStats = computeZhuaguiStats(
    [
      { id: "p1", ts: 1000, kind: "small", round: 1, mapId: "al", x: 10, y: 20, archetype: "mamian", source: "ocr", settleMode: "auto_vanished", outcome: "confirmed" },
      { id: "p2", ts: 2000, kind: "big", round: 1, mapId: "nwsj", x: 87, y: 95, archetype: "yeluosha", source: "ocr", settleMode: "auto_vanished", outcome: "confirmed" },
    ],
    3000,
  );
  assert.equal(pairStats.hourCount, 2);
  assert.equal(pairStats.hourRoundCount, 1);
});

test("F1/F2/F8：切源第二帧与重连不误确认旧任务、AI 输出统一 range、日志坏元素安全过滤", () => {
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
  // 同来源无环数但换图/超±50 也可确认替换
  assert.equal(
    isConfirmedAutoReplace(oldTask, { ...incomingNext, round: null }, 25_000, {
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

  // F2：parseAiCalibrationResponse 统一规范化为 range，coordRefined 始终为 false
  const aiRes = parseAiCalibrationResponse(
    JSON.stringify({
      tasks: [{ kind: "small", mapName: "傲来国", x: 124, y: 45, round: 2, archetype: "mamian", coordPrecision: "exact" }],
    }),
  );
  assert.ok(aiRes && aiRes.tasks.length === 1);
  assert.equal(aiRes.tasks[0].coordPrecision, "range");
  const aiMerged = mergeGhostTaskUpdate(
    oldTask,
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
  assert.equal(aiMerged.coordPrecision, "range");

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

const { mapStripRectToFull, PANEL_SCAN_STRIPS } = await import("../src/components/zhuaguiPanel.ts");

test("大鬼优先级、跨行地图名拼接、缺标题专属地图反推与双任务混排", () => {
  // 抓鬼王 / 捉鬼王 / 鬼王任务 / 混淆错字不被「抓鬼」截胡为小鬼
  for (const line of [
    "抓鬼王 去天宫(100,80)附近",
    "捉鬼王 第3个 去麒麟山(90,60)",
    "鬼王任务 去碗子山(63,173)",
    "抓鬼玉 去北俱芦洲(120,80)",
    "黑无党 去波月洞(14,93)",
  ]) {
    const [t] = parse(line);
    assert.equal(t.kind, "big", `期望大鬼: ${line}`);
    assert.equal(complete(t), true, `期望完整通过校验: ${line}`);
  }

  // 窄任务栏跨行拆断地图名与坐标拼接
  const [dmWrap] = parse("鬼王\n地狱迷\n宫三层(65,\n55)");
  assert.equal(dmWrap.kind, "big");
  assert.equal(dmWrap.mapId, "dm3");
  assert.deepEqual([dmWrap.x, dmWrap.y], [65, 55]);
  assert.equal(complete(dmWrap), true);

  const [hdWrap] = parse("抓鬼王\n海底迷\n宫一层(40,30)");
  assert.equal(hdWrap.kind, "big");
  assert.equal(hdWrap.mapId, "hd1");
  assert.deepEqual([hdWrap.x, hdWrap.y], [40, 30]);

  // 缺标题专属地图反推大鬼 / 小鬼
  const [noHeaderBig] = parse("地狱迷宫三层(65,55)附近");
  assert.equal(noHeaderBig.kind, "big");
  assert.equal(noHeaderBig.mapId, "dm3");
  assert.equal(complete(noHeaderBig), true);

  const [noHeaderSmall] = parse("傲来国(100,80)附近");
  assert.equal(noHeaderSmall.kind, "small");
  assert.equal(noHeaderSmall.mapId, "al");
  assert.equal(complete(noHeaderSmall), true);

  // 同一段文本中同时存在大小鬼但其中一个标题缺失，按地图+坐标独立提取不互盖
  const mixedNoBigHeader = parse("钟馗抓鬼去傲来国(123,45)附近 降服未时三刻毒鬼王 地狱迷宫三层(65,55)附近");
  assert.equal(mixedNoBigHeader.length, 2);
  assert.equal(mixedNoBigHeader.find((t) => t.kind === "small")?.mapId, "al");
  assert.equal(mixedNoBigHeader.find((t) => t.kind === "big")?.mapId, "dm3");

  const mixedLeadingBig = parse("天宫(100,80)附近 钟馗抓鬼傲来国(38,122)");
  assert.equal(mixedLeadingBig.length, 2);
  assert.equal(mixedLeadingBig.find((t) => t.kind === "big")?.mapId, "tg");
  assert.equal(mixedLeadingBig.find((t) => t.kind === "small")?.mapId, "al");

  // locatePanel 跨行合并“地狱迷 / 宫三层(65,55)”且在无大鬼标题时以右侧专属大鬼地图+坐标定位
  const wrappedPanel = locatePanel(
    [
      region("地狱迷", 760, 180, 70),
      region("宫三层(65,55)", 760, 202, 110),
    ],
    1000,
    600,
  );
  assert.ok(validPanel(wrappedPanel));
  assert.ok(wrappedPanel.x > 0.7);
});

test("进战斗任务栏变空不触发自动结算、方案 5C 三路径结算与 OBS 源选择/条带映射", () => {
  // 1. 进战斗任务栏变空（length === 0 <= 24）时严格判定为 panelVisible = false
  assert.equal(
    isTaskPanelVisible({
      usedLocalOcr: true,
      highConfText: "",
      parsedTasks: [],
      hasPanelBounds: true,
    }),
    false,
  );
  assert.equal(
    isTaskPanelVisible({
      usedLocalOcr: true,
      highConfText: "123",
      parsedTasks: [],
      hasPanelBounds: true,
    }),
    false,
  );
  assert.equal(
    isTaskPanelVisible({
      usedLocalOcr: true,
      highConfText: "任务追踪\n师门任务",
      parsedTasks: [],
      hasPanelBounds: true,
    }),
    true,
  );
  assert.equal(
    isTaskPanelVisible({
      usedLocalOcr: true,
      highConfText: "【世界】来捉鬼傲来国(100,80)",
      parsedTasks: [],
      hasPanelBounds: true,
    }),
    false,
  );

  // 2. 战斗隐藏 >= 4s 后任务栏复现，目标鬼消失 >= 3 帧 & >= 3s -> 路径 3 确认结算（confirmed: true）
  const activeSmall = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 3,
    archetype: "unknown",
    source: "ocr",
  }, 0);
  const settle = new AutoSettleTracker();
  // 进入战斗（4.5s 隐藏且检测到战斗态），绝不结算
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: false, sawCombat: true, fromLive: true, now: 12_000 }), []);
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: false, sawCombat: true, fromLive: true, now: 15_000 }), []);
  // 出战后任务栏复现且小鬼已不在任务栏上，连续 3 帧 >= 3.0s 确认为 confirmed
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 16_500 }), []);
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 18_000 }), []);
  const resAfterCombat = settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 19_600 });
  assert.deepEqual(resAfterCombat, [{ kind: "small", confirmed: true }]);

  // P0 回归：单纯打开地图/界面遮挡 >= 4s 后恢复（未发生战斗），不得确认为 confirmed
  settle.reset();
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: false, sawCombat: false, fromLive: true, now: 12_000 }), []);
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: false, sawCombat: false, fromLive: true, now: 17_000 }), []);
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 18_500 }), []);
  assert.deepEqual(settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 20_000 }), []);
  const resAfterOcclusion = settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 21_600 });
  assert.deepEqual(resAfterOcclusion, [{ kind: "small", confirmed: false }]);

  // 未经历战斗隐藏且无奖励提示时消失 -> confirmed: false（unverified）
  settle.reset();
  settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 20_000 });
  settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 21_500 });
  const resUnverified = settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 23_100 });
  assert.deepEqual(resUnverified, [{ kind: "small", confirmed: false }]);

  // 若命中通用奖励 pendingRewardAt（<=15s）-> confirmed: true
  settle.reset();
  settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 30_000, pendingRewardAt: 28_000 });
  settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 31_500, pendingRewardAt: 28_000 });
  const resReward = settle.observeDetailed({ activeSmall, activeBig: null, parsedTasks: [], panelVisible: true, fromLive: true, now: 33_100, pendingRewardAt: 28_000 });
  assert.deepEqual(resReward, [{ kind: "small", confirmed: true }]);

  // 3. 路径 1：系统消息文案解析（含否定词与频道过滤回归）
  assert.equal(parseGhostCompletionMessage("你完成了第8个捉鬼任务，获得了65000点经验").kind, "small");
  assert.equal(parseGhostCompletionMessage("你完成了第2个抓鬼王任务").kind, "big");
  assert.equal(parseGhostCompletionMessage("鬼王任务完成，获得三界功绩").kind, "big");
  assert.equal(parseGhostCompletionMessage("你获得了54321点经验，4200两银子。").kind, "generic");
  assert.equal(parseGhostCompletionMessage("你获得了5点三界功绩").kind, "generic");
  assert.equal(parseGhostCompletionMessage("【世界】谁去捉鬼？缺输出").matched, false);
  assert.equal(parseGhostCompletionMessage("鬼王任务未完成").matched, false);
  assert.equal(parseGhostCompletionMessage("【队伍】小鬼任务没有完成").matched, false);
  assert.equal(parseGhostCompletionMessage("任务失败，未完成捉鬼任务").matched, false);
  assert.equal(
    parseGhostCompletionMessage("【队伍】鬼王任务完成\n你完成了第8个捉鬼任务").kind,
    "small",
  );

  // P0 回归：8 → 9 → 8 单帧环数误读不得在单帧直接放行到 ready
  const tracker = new TaskTracker();
  const baseTask = {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    archetype: "unknown",
    confidence: 0.92,
    rawText: "钟馗 傲来国(100,80)",
    coordPrecision: "range",
  };
  tracker.observe([{ ...baseTask, round: 8 }], "sig1", true, 1_000);
  const frame2 = tracker.observe([{ ...baseTask, round: 8 }], "sig2", true, 1_500);
  assert.equal(frame2.ready.length, 1);
  assert.equal(frame2.ready[0].round, 8);
  const jitterFrame = tracker.observe([{ ...baseTask, round: 9 }], "sig3", true, 2_000);
  assert.equal(jitterFrame.ready.length, 0);
  assert.equal(jitterFrame.waiting, true);
  const recoverFrame = tracker.observe([{ ...baseTask, round: 8 }], "sig4", true, 2_500);
  assert.equal(recoverFrame.ready.length, 0);

  // 4. OBS 采集源排序过滤与条带坐标映射
  const targets = buildObsCaptureTargetList({
    currentSceneName: "梦幻多开场景",
    sceneNames: ["桌面场景", "梦幻多开场景"],
    inputs: [
      { inputName: "麦克风", inputKind: "wasapi_input_capture" },
      { inputName: "桌面音频", inputKind: "wasapi_output_capture" },
      { inputName: "梦幻西游主号", inputKind: "game_capture" },
      { inputName: "浏览器窗口", inputKind: "window_capture" },
    ],
    currentSceneSourceNames: ["梦幻西游主号", "麦克风"],
  });
  assert.equal(targets.some((t) => t.name === "麦克风" || t.name === "桌面音频"), false);
  assert.equal(targets[0].kind, "input");
  assert.equal(targets[0].name, "梦幻西游主号");
  assert.equal(targets[0].inCurrentScene, true);
  assert.equal(targets[2].kind, "scene");
  assert.equal(targets[2].name, "梦幻多开场景");
  assert.equal(targets[2].isCurrent, true);

  const mapped = mapStripRectToFull(PANEL_SCAN_STRIPS[0], { x: 0.1, y: 0.2, w: 0.8, h: 0.5 });
  assert.ok(mapped);
  assert.ok(Math.abs(mapped.x - (0.68 + 0.1 * 0.32)) < 1e-6);
  assert.ok(Math.abs(mapped.y - (0.06 + 0.2 * 0.72)) < 1e-6);
});

test("本次优化：女娲神迹容错、鬼名漏字匹配/残缺隐藏、海底迷宫校准、不补零计时与锁定框结算", () => {
  // 1. 女娲神迹形近/音近错字与双字近似容错
  for (const line of [
    "鬼王 女娲神迹(80,60)",
    "鬼王 女蜗神逐(80,60)",
    "鬼王 女蛙神经(80,60)",
    "黑无常 女祸神迹(45,36)",
    "鬼王\n降服千年厉鬼（第7个\n）：去女娲神迹，87\n，95降服已时二刻啖\n胎卵鬼王，剩余（39）\n分钟",
    "鬼王\n降服千年厉鬼（第7个\n）：去女娲神迹，87\n95降服已时二刻啖\n胎卵鬼王",
    "鬼王\n降服千年厉鬼（第3个\n)：去女娲神迹的7\n16附近降服子时四刻\n大爱敬鬼王，剩余(39\n分钟",
    "鬼王\n降服千年厉鬼（第5个\n：去女娲神迹，183\n72降服寅时二刻恶\n自鬼王，剩余(39)分\n钟",
  ]) {
    const [t] = parse(line);
    assert.equal(t.mapId, "nwsj", `应识别为女娲神迹: ${line}`);
    assert.equal(complete(t), true);
  }

  // 2. 鬼名漏字相似匹配，极度残缺找不到唯一匹配时直接隐藏（返回 undefined）
  assert.equal(matchCanonicalGhostName("浇鬼", "small"), "浇虚鬼");
  assert.equal(matchCanonicalGhostName("胎鬼王", "big"), "胎卵鬼王");
  assert.equal(matchCanonicalGhostName("鬼", "small"), undefined);
  assert.equal(matchCanonicalGhostName("xyz鬼", "small"), undefined);

  // 3. 海底迷宫一层坐标校准为 64×48
  assert.equal(ZHUAGUI_MAPS.hd1.width, 64);
  assert.equal(ZHUAGUI_MAPS.hd1.height, 48);

  // 4. 计时格式不补零
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(65), "1m 5s");
  assert.equal(formatDuration(605), "10m 5s");

  // 5. 手动锁定框下，未进战斗仅读空/遮挡不得误结算；经历战斗或奖励后退战读空才确认结算
  const settle = new AutoSettleTracker();
  const active = mergeGhostTaskUpdate(null, {
    kind: "small",
    mapId: "al",
    x: 100,
    y: 80,
    round: 2,
    archetype: "unknown",
    source: "ocr",
  }, 0);
  // 未进战、无奖励时，即使连续读空 >= 2.5s 也不得误结算
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 10_000, sawCombat: false }),
    [],
  );
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 11_500, sawCombat: false }),
    [],
  );
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 13_000, sawCombat: false }),
    [],
  );
  // 进战斗期间绝不结算
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 14_000, sawCombat: true }),
    [],
  );
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 18_500, sawCombat: true }),
    [],
  );
  // 退战后非战斗读空（框内无其他任务，panelVisible=false，但 hadCombatRecently=true）连续 3 帧且 >=2.5s 自动结算为 confirmed
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 20_000, sawCombat: false, hadCombatRecently: true }),
    [],
  );
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 21_500, sawCombat: false, hadCombatRecently: true }),
    [],
  );
  assert.deepEqual(
    settle.observeDetailed({ activeSmall: active, activeBig: null, parsedTasks: [], panelVisible: false, manualLocked: true, fromLive: true, now: 23_000, sawCombat: false, hadCombatRecently: true }),
    [{ kind: "small", confirmed: true }],
  );
});

test("共享地图（大唐境外/花果山）缺标题或抓鬼王漏字时仅精确名号兜底反推大小鬼", () => {
  // 1) 缺标题 + 精确大鬼王名号 -> big
  const [jwBig] = parse("前往大唐境外(120,80)降服毒鬼王");
  assert.equal(jwBig.mapId, "jw");
  assert.equal(jwBig.kind, "big");

  // 2) 缺标题 + 精确小鬼名号 -> small
  const [hgsSmall] = parse("前往花果山(55,66)降服浇虚鬼");
  assert.equal(hgsSmall.mapId, "hgs");
  assert.equal(hgsSmall.kind, "small");

  // 3) 共享地图上“抓鬼王”漏字成“抓鬼”，但精确命中大鬼王名号且无钟馗/小鬼强标题 -> 纠偏为 big
  const [jwMissingWang] = parse("抓鬼 前往大唐境外(200,90)降服胎卵鬼王");
  assert.equal(jwMissingWang.kind, "big");

  // 4) 共享地图上无标题也无精确名号 -> 绝不瞎猜，保持 null
  const [jwUnknown] = parse("前往大唐境外(120,80)");
  assert.equal(jwUnknown.kind, null);

  // 5) 含强小鬼标题（钟馗/小鬼）时绝不被鬼王名号反向覆盖
  const [strongSmall] = parse("钟馗捉鬼 前往花果山(55,66)毒鬼王");
  assert.equal(strongSmall.kind, "small");
});
