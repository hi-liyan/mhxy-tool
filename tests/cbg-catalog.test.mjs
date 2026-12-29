import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const CATEGORY_DIR_MAP = {
  role: "roles",
  role_big: "roles_big",
  role_skill: "role_skills",
  pet: "pets",
  pet_skill: "pet_skills",
  pet_equip: "pet_equips",
  equipment: "equipments",
  ling_shi: "equipments",
  giftbox: "giftboxes",
  material: "materials",
  yupo: "yupo",
  currency: "currency",
  child_item: "child_items",
  item: "items",
};

const VALID_SLOTS = new Set([
  "weapon",
  "helmet",
  "necklace",
  "armor",
  "belt",
  "boots",
  "ring",
  "earring",
  "pendant",
  "bracelet",
]);

const ALLOWED_ASSETS_ROOT_ENTRIES = new Set(["items", "cbg", "maps", "mhxy-logo.png"]);

// 1. 禁止在 src/assets/ 下新建分散的未受管资源目录
for (const entry of readdirSync(resolve("src/assets"))) {
  assert.ok(
    ALLOWED_ASSETS_ROOT_ENTRIES.has(entry),
    `src/assets/${entry} 不符合统一目录规范：藏宝阁静态资源必须归入 src/assets/cbg/ 并登记到 src/cbgCatalog.json`,
  );
}

// 2. 校验 src/cbgCatalog.json 记录格式、字段、排序与文件一致性
const entries = JSON.parse(readFileSync(new URL("../src/cbgCatalog.json", import.meta.url), "utf8"));
assert.ok(Array.isArray(entries) && entries.length > 0, "藏宝阁资源目录不能为空");

const keys = new Set(entries.map((item) => `${item.category}:${item.id}`));
assert.equal(keys.size, entries.length, "藏宝阁资源存在重复的 category:id");

const referenced = new Set();
let prev = null;

for (const item of entries) {
  assert.ok(item.id && typeof item.id === "string", "缺少 id");
  assert.ok(
    Object.prototype.hasOwnProperty.call(CATEGORY_DIR_MAP, item.category),
    `非法 category：${item.category}（${item.id}）`,
  );
  assert.ok(item.subCategory && typeof item.subCategory === "string", `缺少 subCategory：${item.category}:${item.id}`);
  assert.ok(item.name && typeof item.name === "string", `缺少 name：${item.category}:${item.id}`);
  assert.equal(item.name, item.name.trim(), `名称含首尾空格：${item.category}:${item.id}`);
  assert.ok(item.source && typeof item.source === "string", `缺少 source：${item.name}`);
  assert.ok(item.variant === null || typeof item.variant === "boolean", `非法 variant：${item.name}`);
  assert.ok(
    item.level === null || (Number.isInteger(item.level) && item.level >= 0),
    `非法 level：${item.name}`,
  );

  if (item.category === "equipment" || item.category === "ling_shi") {
    assert.ok(VALID_SLOTS.has(item.slot), `装备/灵饰缺少合法 slot：${item.name}`);
    assert.ok(Number.isInteger(item.level) && item.level > 0, `装备/灵饰缺少合法 level：${item.name}`);
  } else {
    assert.ok(item.slot === null || VALID_SLOTS.has(item.slot), `非法 slot：${item.name}`);
  }

  const expectedDir = CATEGORY_DIR_MAP[item.category];
  assert.match(
    item.iconPath,
    new RegExp(`^\\./assets/cbg/${expectedDir}/${item.id}\\.(gif|png|jpg|webp)$`),
    `图标路径须为 ./assets/cbg/${expectedDir}/${item.id}.<ext>：实际 ${item.iconPath}`,
  );

  // 排序规范校验：category -> level -> Number(id)
  if (prev) {
    const cmpCat = prev.category.localeCompare(item.category);
    const cmpLv = (prev.level ?? 0) - (item.level ?? 0);
    const cmpId = Number(prev.id) - Number(item.id);
    const ordered = cmpCat < 0 || (cmpCat === 0 && (cmpLv < 0 || (cmpLv === 0 && cmpId <= 0)));
    assert.ok(ordered, `cbgCatalog.json 未按 category -> level -> id 排序：${prev.category}:${prev.id} -> ${item.category}:${item.id}`);
  }
  prev = item;

  const fullPath = resolve("src", item.iconPath);
  assert.ok(existsSync(fullPath), `缺少图标文件：${item.iconPath}`);
  const bytes = readFileSync(fullPath);
  assert.ok(bytes.length > 0, `图标文件为空：${item.iconPath}`);
  const valid = item.iconPath.endsWith(".png")
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : item.iconPath.endsWith(".jpg")
      ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : item.iconPath.endsWith(".webp")
        ? bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP"
        : ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"));
  assert.ok(valid, `图标扩展名与真实文件头不符：${item.iconPath}`);
  referenced.add(fullPath);
}

// 3. 禁止 src/assets/cbg/ 下存在未登记的孤立文件
const cbgRoot = resolve("src/assets/cbg");
function walk(dir) {
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, dirent.name);
    if (dirent.isDirectory()) walk(p);
    else assert.ok(referenced.has(p), `未在 cbgCatalog.json 中注册的资源：${p}`);
  }
}
walk(cbgRoot);

console.log(`藏宝阁静态资源 Lint 通过：${entries.length} 项`);
