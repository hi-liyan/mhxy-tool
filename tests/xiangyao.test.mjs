import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\/(xiangyao(Data|Ocr|Pipeline)|zhuagui(Data|Ocr|Pipeline)|mapCatalog)$/.test(specifier)) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});

const { parseXiangyaoOcrText, extractXiangyaoBlock } = await import("../src/components/xiangyaoOcr.ts");
const {
  XiangyaoTracker,
  mergeXiangyaoPasses,
  isXiangyaoPanelVisible,
  isXiangyaoTaskComplete,
  xiangyaoTaskKey,
} = await import("../src/components/xiangyaoPipeline.ts");
const { getNextSpawnCountdown } = await import("../src/components/xiangyaoData.ts");

test("解析四大降妖伏魔环怪及道具分支", () => {
  const qz = parseXiangyaoOcrText("降妖伏魔\n在傲来国(120, 88)找到巧智魔并击败");
  assert.ok(qz);
  assert.equal(qz.monsterId, "qiaozhi");
  assert.equal(qz.mapId, "al");
  assert.equal(qz.x, 120);
  assert.equal(qz.y, 88);
  assert.equal(qz.actionKind, "qiaozhi_stage1");
  assert.equal(isXiangyaoTaskComplete(qz), true);

  const my = parseXiangyaoOcrText("降妖伏魔\n前往朱紫国(57,63)附近使用招魂贴诱出梦魇魔");
  assert.ok(my);
  assert.equal(my.monsterId, "mengyan");
  assert.equal(my.mapId, "zz");
  assert.equal(my.actionKind, "use_zhaohuntie");

  const mh = parseXiangyaoOcrText("降妖伏魔\n在长寿郊外(102, 44)使用逐妖蛊虫锁定迷幻妖");
  assert.ok(mh);
  assert.equal(mh.monsterId, "mihuan");
  assert.equal(mh.mapId, "csjw");
  assert.equal(mh.actionKind, "use_guchong");

  const qr = parseXiangyaoOcrText("降妖伏魔\n在西梁女国(80, 50)击败怯弱妖");
  assert.ok(qr);
  assert.equal(qr.monsterId, "qieruo");
  assert.equal(qr.mapId, "xl");
  assert.equal(qr.actionKind, "spam_click");
});

test("任务块隔离：混杂抓鬼与聊天噪点时不串坐标", () => {
  const mixed = [
    "[世界] 有人出售傲来国高兽决",
    "钟馗捉鬼",
    "前往大唐境外(320, 40)降服僵尸",
    "降妖伏魔",
    "前往建邺城(155, 62)击败梦魇魔",
    "师门任务",
    "前往长寿村(90, 120)拜访村长",
  ].join("\n");

  const block = extractXiangyaoBlock(mixed);
  assert.ok(block);
  assert.ok(block.includes("建邺城"));
  assert.ok(!block.includes("大唐境外"));
  assert.ok(!block.includes("长寿村"));

  const parsed = parseXiangyaoOcrText(mixed);
  assert.ok(parsed);
  assert.equal(parsed.mapId, "jy");
  assert.equal(parsed.x, 155);
  assert.equal(parsed.y, 62);
  assert.equal(parsed.monsterId, "mengyan");
});

test("OCR 错字容错、数字字符修正与越界坐标丢弃", () => {
  const typo = parseXiangyaoOcrText("降妖\n在西粱女国(l2O, 5S)找到巧知魔");
  assert.ok(typo);
  assert.equal(typo.mapId, "xl");
  assert.equal(typo.monsterId, "qiaozhi");
  assert.equal(typo.x, 120);
  assert.equal(typo.y, 55);

  const outOfBounds = parseXiangyaoOcrText("降妖伏魔\n在东海湾(999, 888)击败怯弱妖");
  assert.ok(outOfBounds);
  assert.equal(outOfBounds.mapId, "dhw");
  assert.equal(outOfBounds.x, null);
  assert.equal(outOfBounds.y, null);
  // 越界坐标已丢弃，但地图+怪型明确仍可展开无坐标场景地图
  assert.equal(isXiangyaoTaskComplete(outOfBounds), true);
});

test("双通交叉验证：冲突地点置信度归零", () => {
  const a = parseXiangyaoOcrText("降妖伏魔\n傲来国(100,50)巧智魔");
  const b = parseXiangyaoOcrText("降妖伏魔\n长寿村(100,50)巧智魔");
  const merged = mergeXiangyaoPasses(a, b);
  assert.ok(merged);
  assert.equal(merged.confidence, 0);
  assert.equal(isXiangyaoTaskComplete(merged), false);
});

test("状态机：连续2帧确认 + 巧智魔双场不提前结算 + 进战斗冻结", () => {
  const tracker = new XiangyaoTracker();
  const t0 = 1_700_000_000_000;

  const qz1 = parseXiangyaoOcrText("降妖伏魔\n傲来国(100,50)巧智魔");
  assert.equal(tracker.observe({ current: null, parsed: qz1, panelVisible: true, now: t0 }).type, "noop");
  const act = tracker.observe({ current: null, parsed: qz1, panelVisible: true, now: t0 + 1000 });
  assert.equal(act.type, "activated");
  assert.equal(act.task.stage, 1);

  // 进战斗：panelVisible=false，必须冻结
  assert.equal(tracker.observe({ current: act.task, parsed: null, panelVisible: false, now: t0 + 5000 }).reason, "panel_hidden");

  // 巧智魔第一场结束，新坐标出现（距离>15）
  const qz2 = parseXiangyaoOcrText("降妖伏魔\n傲来国(180,110)巧智魔");
  assert.equal(tracker.observe({ current: act.task, parsed: qz2, panelVisible: true, now: t0 + 40_000 }).type, "noop");
  const st2 = tracker.observe({ current: act.task, parsed: qz2, panelVisible: true, now: t0 + 41_000 });
  assert.equal(st2.type, "stage2");
  assert.equal(st2.task.stage, 2);
  assert.equal(st2.task.actionKind, "qiaozhi_stage2");
  assert.equal(st2.task.acceptedAt, act.task.acceptedAt);
});

test("状态机：怯弱妖逃跑移位累加 relocateCount + 新环自动结算 + 手动完成防回弹", () => {
  const tracker = new XiangyaoTracker();
  const t0 = 1_700_000_000_000;

  const qr1 = parseXiangyaoOcrText("降妖伏魔\n江南野外(40,40)怯弱妖");
  tracker.observe({ current: null, parsed: qr1, panelVisible: true, now: t0 });
  const act = tracker.observe({ current: null, parsed: qr1, panelVisible: true, now: t0 + 1000 });
  assert.equal(act.type, "activated");

  const qr2 = parseXiangyaoOcrText("降妖伏魔\n江南野外(120,80)怯弱妖");
  tracker.observe({ current: act.task, parsed: qr2, panelVisible: true, now: t0 + 15_000 });
  const rel = tracker.observe({ current: act.task, parsed: qr2, panelVisible: true, now: t0 + 16_000 });
  assert.equal(rel.type, "relocated");
  assert.equal(rel.task.relocateCount, 1);
  assert.equal(rel.task.acceptedAt, act.task.acceptedAt);

  // 接到新环（梦魇魔），自动结算上一环
  const my = parseXiangyaoOcrText("降妖伏魔\n朱紫国(60,50)使用招魂贴梦魇魔");
  tracker.observe({ current: rel.task, parsed: my, panelVisible: true, now: t0 + 60_000 });
  const rep = tracker.observe({ current: rel.task, parsed: my, panelVisible: true, now: t0 + 61_000 });
  assert.equal(rep.type, "replaced");
  assert.equal(rep.settled.monsterId, "qieruo");
  assert.equal(rep.next.monsterId, "mengyan");

  // 手动完成当前环后 45 秒内防回弹
  tracker.dismiss(xiangyaoTaskKey(my), t0 + 70_000);
  const afterDismiss = tracker.observe({ current: null, parsed: my, panelVisible: true, now: t0 + 80_000 });
  assert.equal(afterDismiss.reason, "dismissed");
});

test("可见性门禁：聊天频道文字不得触发可见，连续 3 帧空面板才消失", () => {
  assert.equal(
    isXiangyaoPanelVisible({ highConfText: "[世界] 降妖伏魔招队", parsed: null, hasPanelBounds: true }),
    false,
  );
  assert.equal(
    isXiangyaoPanelVisible({ highConfText: "任务追踪\n师门任务", parsed: null, hasPanelBounds: true }),
    true,
  );

  const tracker = new XiangyaoTracker();
  const qz = parseXiangyaoOcrText("降妖伏魔\n傲来国(100,50)巧智魔");
  tracker.observe({ current: null, parsed: qz, panelVisible: true, now: 1000 });
  const act = tracker.observe({ current: null, parsed: qz, panelVisible: true, now: 2000 });
  assert.equal(tracker.observe({ current: act.task, parsed: null, panelVisible: true, now: 3000 }).reason, "vanish_pending");
  assert.equal(tracker.observe({ current: act.task, parsed: null, panelVisible: true, now: 4000 }).reason, "vanish_pending");
  assert.equal(tracker.observe({ current: act.task, parsed: null, panelVisible: true, now: 5000 }).type, "vanished");
});

test("回归：时间冒号 15:30 不得被误识为坐标，带前缀其他任务须隔离", () => {
  const timeText = "降妖伏魔\n剩余时间15:30 在傲来国寻找巧智魔";
  const t = parseXiangyaoOcrText(timeText);
  assert.ok(t);
  assert.equal(t.x, null);
  assert.equal(t.y, null);
  // 时间冒号不会误识为坐标，但地图+怪型明确仍可展开无坐标场景地图
  assert.equal(isXiangyaoTaskComplete(t), true);

  const prefixed = [
    "降妖伏魔",
    "在朱紫国(57, 63)使用招魂帖梦魇魔",
    "【捉鬼】大唐境外(320, 40)僵尸",
    "· 皇宫飞贼 长安城(100, 100)",
  ].join("\n");
  const p = parseXiangyaoOcrText(prefixed);
  assert.ok(p);
  assert.equal(p.mapId, "zz");
  assert.equal(p.x, 57);
  assert.equal(p.y, 63);
  assert.equal(p.actionKind, "use_zhaohuntie");
});

test("回归：hasPendingState 在待确认与待消失期间为 true，low_conf 重置待确认计数", () => {
  const tracker = new XiangyaoTracker();
  const qz = parseXiangyaoOcrText("降妖伏魔\n傲来国(100,50)巧智魔");
  const low = parseXiangyaoOcrText("降妖伏魔\n在未知之地(999,999)巧智魔");

  assert.equal(tracker.hasPendingState, false);
  assert.equal(tracker.observe({ current: null, parsed: qz, panelVisible: true, now: 1000 }).reason, "awaiting_confirm");
  assert.equal(tracker.hasPendingState, true);

  // 中间插入一帧 low_conf，必须清空待确认计数（严格要求连续 2 帧）
  assert.equal(tracker.observe({ current: null, parsed: low, panelVisible: true, now: 2000 }).reason, "low_conf");
  assert.equal(tracker.hasPendingState, false);
  assert.equal(tracker.observe({ current: null, parsed: qz, panelVisible: true, now: 3000 }).reason, "awaiting_confirm");
  const act = tracker.observe({ current: null, parsed: qz, panelVisible: true, now: 4000 });
  assert.equal(act.type, "activated");
  assert.equal(tracker.hasPendingState, false);

  // 待消失期间 hasPendingState 也必须为 true（防止静止帧卡死）
  assert.equal(tracker.observe({ current: act.task, parsed: null, panelVisible: true, now: 5000 }).reason, "vanish_pending");
  assert.equal(tracker.hasPendingState, true);
});

test("回归：双通交叉验证保留显著更高置信度的有效结果", () => {
  const clean = parseXiangyaoOcrText("降妖伏魔\n傲来国(120,88)巧智魔");
  const noisy = { ...clean, mapId: "cs", x: 12, y: 88, confidence: 0.72 };
  const merged = mergeXiangyaoPasses(clean, noisy);
  assert.ok(merged);
  assert.equal(merged.mapId, "al");
  assert.equal(merged.x, 120);
  assert.equal(isXiangyaoTaskComplete(merged), true);
});

test("回归：真实任务栏无坐标场景（去朱紫国找迷幻妖。）必须正常识别并隔离签到答题", () => {
  const realShot = [
    "降妖伏魔",
    "去朱紫国找迷幻妖。",
    "剩余时间1小时59分钟",
    "。",
    "签到答题",
    "◆完成活动日历-签到",
  ].join("\n");

  const parsed = parseXiangyaoOcrText(realShot);
  assert.ok(parsed);
  assert.equal(parsed.mapId, "zz");
  assert.equal(parsed.monsterId, "mihuan");
  assert.equal(parsed.x, null);
  assert.equal(parsed.y, null);
  assert.equal(parsed.actionKind, "spam_click");
  assert.equal(isXiangyaoTaskComplete(parsed), true);
  assert.ok(!parsed.rawText.includes("签到答题"));

  const tracker = new XiangyaoTracker();
  tracker.observe({ current: null, parsed, panelVisible: true, now: 1000 });
  const act = tracker.observe({ current: null, parsed, panelVisible: true, now: 2000 });
  assert.equal(act.type, "activated");
  assert.equal(act.task.mapId, "zz");
  assert.equal(act.task.monsterId, "mihuan");
});

test("回归：鼠标悬停怪名显示坐标时原地补全红点，移开后保持坐标不丢失", () => {
  const tracker = new XiangyaoTracker();
  const noCoord = parseXiangyaoOcrText("降妖伏魔\n去朱紫国找迷幻妖。\n剩余时间1小时59分钟");
  tracker.observe({ current: null, parsed: noCoord, panelVisible: true, now: 1000 });
  const act = tracker.observe({ current: null, parsed: noCoord, panelVisible: true, now: 2000 });
  assert.equal(act.type, "activated");
  assert.equal(act.task.x, null);

  // 鼠标悬停怪名弹出坐标提示（位于标题上方 1 行）
  const hovered = parseXiangyaoOcrText("(102, 74)\n降妖伏魔\n去朱紫国找迷幻妖。\n剩余时间1小时59分钟");
  assert.ok(hovered);
  assert.equal(hovered.x, 102);
  assert.equal(hovered.y, 74);

  const enriched = tracker.observe({ current: act.task, parsed: hovered, panelVisible: true, now: 3000 });
  assert.equal(enriched.type, "relocated");
  assert.equal(enriched.task.x, 102);
  assert.equal(enriched.task.y, 74);

  // 真实悬停浮层盖住标题、坐标在任务行上方 3 行（带建议路线折行）
  const multiLineHover = parseXiangyaoOcrText(
    [
      "在长寿村(99,49)处",
      "建议路线：西梁女国→丝绸",
      "之路→长寿郊外→长寿村",
      "去长寿村找巧智魔。",
      "剩余时间1小时59分钟",
      "签到答题",
    ].join("\n"),
  );
  assert.ok(multiLineHover);
  assert.equal(multiLineHover.mapId, "cs");
  assert.equal(multiLineHover.monsterId, "qiaozhi");
  assert.equal(multiLineHover.x, 99);
  assert.equal(multiLineHover.y, 49);

  // 鼠标移开，悬停提示消失，仍保留 (102, 74)
  const afterLeave = tracker.observe({ current: enriched.task, parsed: noCoord, panelVisible: true, now: 4000 });
  assert.equal(afterLeave.type, "noop");
  assert.equal(afterLeave.reason, "unchanged");
});

test("周六倒计时辅助：活动时段返回下一档刷新", () => {
  // 2027-01-02 是周六
  const sat = new Date(2027, 0, 2, 15, 25, 0);
  const cd = getNextSpawnCountdown(sat);
  assert.ok(cd);
  assert.equal(cd.label, "15:30 BOSS");
  assert.equal(cd.secLeft, 300);

  const sun = new Date(2027, 0, 3, 15, 25, 0);
  assert.equal(getNextSpawnCountdown(sun), null);
});
