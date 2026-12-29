import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.\/zhuagui(Data|Ocr)$/.test(specifier) ? specifier + ".ts" : specifier, context);
  },
});
const { normalizeOcrProfile, parseGhostOcrTasks, parseAiCalibrationResponse, shouldInvokeAiCalibration } =
  await import("../src/components/zhuaguiOcr.ts");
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
