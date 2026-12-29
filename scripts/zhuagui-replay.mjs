/**
 * 抓鬼 OCR 样本离线回放脚本（零依赖，直接复用 src/components/zhuaguiOcr.ts）。
 * 用法：
 *   node --experimental-strip-types scripts/zhuagui-replay.mjs [样本目录]
 * 默认读取 %APPDATA%\com.iyucode.mhxy-tools\zhuagui_samples（存在旧目录时优先读取旧目录）。
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.\/zhuagui(Data|Ocr|Pipeline)$/.test(specifier) ? specifier + ".ts" : specifier, context);
  },
});

const { normalizeOcrProfile, parseGhostOcrTasks } = await import("../src/components/zhuaguiOcr.ts");
const { complete } = await import("../src/components/zhuaguiPipeline.ts");

function defaultSamplesDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  const legacy = path.join(appData, "com.chenjinliang.mhxy-ledger", "zhuagui_samples");
  const modern = path.join(appData, "com.iyucode.mhxy-tools", "zhuagui_samples");
  if (fs.existsSync(legacy)) return legacy;
  return modern;
}

const dir = process.argv[2] ? path.resolve(process.argv[2]) : defaultSamplesDir();
if (!fs.existsSync(dir)) {
  console.log(`样本目录不存在：${dir}`);
  console.log("可通过参数指定目录：pnpm test:zhuagui:replay -- <样本目录>");
  process.exit(0);
}

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
if (files.length === 0) {
  console.log(`目录中没有样本 JSON：${dir}`);
  process.exit(0);
}

const profile = normalizeOcrProfile(null);
let total = 0;
let okCount = 0;
let missingKind = 0;
let missingMap = 0;
let missingCoord = 0;
let improved = 0;

for (const file of files) {
  const full = path.join(dir, file);
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(full, "utf8"));
  } catch {
    continue;
  }
  if (typeof meta?.rawText !== "string") continue;
  total++;
  const prevOk = Array.isArray(meta.tasks) && meta.tasks.some((t) => t && t.kind && t.mapId && t.x != null && t.y != null);
  const parsed = parseGhostOcrTasks(meta.rawText, profile);
  const nowOk = parsed.some(complete);
  if (nowOk) {
    okCount++;
    if (!prevOk) improved++;
  } else if (parsed.length === 0) {
    missingMap++;
  } else {
    const t = parsed[0];
    if (!t.kind) missingKind++;
    if (!t.mapId) missingMap++;
    if (t.x === null || t.y === null) missingCoord++;
  }
}

console.log(`=== 抓鬼样本回放报告 ===`);
console.log(`目录：${dir}`);
console.log(`有效样本：${total}`);
console.log(`当前解析完整：${okCount} (${total ? ((okCount / total) * 100).toFixed(1) : "0.0"}%)`);
console.log(`相对历史记录新修复：${improved}`);
console.log(`缺失汇总：缺标题 ${missingKind} | 缺地图 ${missingMap} | 缺坐标 ${missingCoord}`);
