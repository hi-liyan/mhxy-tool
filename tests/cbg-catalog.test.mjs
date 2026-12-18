import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const entries = JSON.parse(readFileSync(new URL("../src/cbgCatalog.json", import.meta.url), "utf8"));
assert.ok(Array.isArray(entries) && entries.length > 0, "藏宝阁资源目录不能为空");

const keys = new Set(entries.map((item) => `${item.category}:${item.id}`));
assert.equal(keys.size, entries.length, "藏宝阁资源存在重复的 category:id");

const referenced = new Set();
for (const item of entries) {
  assert.ok(item.id && typeof item.id === "string", `缺少 id`);
  assert.ok(item.category && typeof item.category === "string", `缺少 category：${item.id}`);
  assert.ok(item.name && typeof item.name === "string", `缺少 name：${item.id}`);
  assert.equal(item.name, item.name.trim(), `名称含首尾空格：${item.id}`);
  assert.ok(item.source, `缺少 source：${item.name}`);
  assert.match(item.iconPath, /^\.\/assets\/cbg\/[a-z_]+\/\d+\.(gif|png|jpg|webp)$/, `图标路径不规范：${item.iconPath}`);

  const fullPath = resolve("src", item.iconPath);
  assert.ok(existsSync(fullPath), `缺少图标文件：${item.iconPath}`);
  const bytes = readFileSync(fullPath);
  const valid = item.iconPath.endsWith(".png")
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : item.iconPath.endsWith(".jpg")
      ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : item.iconPath.endsWith(".webp")
        ? bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP"
        : ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"));
  assert.ok(valid, `图标扩展名与内容不符：${item.iconPath}`);
  referenced.add(fullPath);
}

const cbgRoot = resolve("src/assets/cbg");
function walk(dir) {
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, dirent.name);
    if (dirent.isDirectory()) walk(p);
    else assert.ok(referenced.has(p), `未在 cbgCatalog.json 中注册的资源：${p}`);
  }
}
walk(cbgRoot);

console.log(`藏宝阁资源目录检查通过：${entries.length} 项`);
