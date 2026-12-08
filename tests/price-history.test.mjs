// 物品改价历史、旧数据迁移与云同步对齐测试。运行：node --experimental-strip-types --test tests/price-history.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { defaultDB, normalize } from "../src/storage.ts";
import { diffDBToSyncOps, isLocalNonEmpty, mergeDBs } from "../src/cloudSync.ts";
import { applyItemPrice, recordItemPriceChange } from "../src/utils.ts";

test("normalize 将旧版 item.priceHistory 迁移到顶层 itemPriceHistory 并移除 item 上的冗余字段", () => {
  const raw = {
    version: 1,
    items: [
      {
        id: "user:1",
        name: "珍珠",
        value: 120_000,
        createdAt: 1_700_000_000_000,
        priceHistory: [
          { time: 1_700_000_000_000, price: 100_000 },
          { time: 1_700_000_050_000, price: 120_000 },
        ],
      },
    ],
  };

  const db = normalize(raw);
  assert.equal("priceHistory" in db.items[0], false);
  assert.equal(db.itemPriceHistory.length, 2);
  assert.equal(db.itemPriceHistory[0].itemId, "user:1");
  assert.equal(db.itemPriceHistory[0].itemName, "珍珠");
  assert.equal(db.itemPriceHistory[0].oldValue, 100_000);
  assert.equal(db.itemPriceHistory[0].newValue, 120_000);
  assert.equal(db.itemPriceHistory[0].changedAt, 1_700_000_050_000);
  assert.equal(db.itemPriceHistory[1].oldValue, undefined);
  assert.equal(db.itemPriceHistory[1].newValue, 100_000);
});

test("applyItemPrice 与 recordItemPriceChange 记录改价历史和备注", () => {
  const db = defaultDB();
  const item = { id: "user:2", name: "金刚石", value: 1_200_000, createdAt: 1_700_000_000_000 };
  db.items.push(item);

  applyItemPrice(db, item, 1_350_000, "  周末比武涨价  ", 1_700_000_100_000);
  assert.equal(item.value, 1_350_000);
  assert.equal(db.itemPriceHistory.length, 1);
  assert.deepEqual(
    {
      itemId: db.itemPriceHistory[0].itemId,
      itemName: db.itemPriceHistory[0].itemName,
      oldValue: db.itemPriceHistory[0].oldValue,
      newValue: db.itemPriceHistory[0].newValue,
      note: db.itemPriceHistory[0].note,
      changedAt: db.itemPriceHistory[0].changedAt,
    },
    {
      itemId: "user:2",
      itemName: "金刚石",
      oldValue: 1_200_000,
      newValue: 1_350_000,
      note: "周末比武涨价",
      changedAt: 1_700_000_100_000,
    },
  );

  // 系统物品也可以记录改价历史
  recordItemPriceChange(db, {
    itemId: "system:0001",
    itemName: "金柳露",
    oldValue: 50_000,
    newValue: 65_000,
    note: "活动消耗增加",
    time: 1_700_000_200_000,
  });
  assert.equal(db.itemPriceHistory.length, 2);
  assert.equal(db.itemPriceHistory[0].itemId, "system:0001");
  assert.equal(db.itemPriceHistory[0].note, "活动消耗增加");
});

test("diffDBToSyncOps 生成 upsertItemPriceRecord 与 deleteItemPriceRecord", () => {
  const prev = defaultDB();
  const next = structuredClone(prev);
  const rec = {
    id: "pr-1",
    itemId: "system:0001",
    itemName: "金柳露",
    oldValue: 50_000,
    newValue: 65_000,
    note: "涨价",
    changedAt: 1_700_000_200_000,
  };
  next.itemPriceHistory.push(rec);

  const opsAdd = diffDBToSyncOps(prev, next);
  assert.deepEqual(opsAdd, [{ type: "upsertItemPriceRecord", record: rec }]);

  const opsDel = diffDBToSyncOps(next, prev);
  assert.deepEqual(opsDel, [{ type: "deleteItemPriceRecord", recordId: "pr-1" }]);
  assert.equal(isLocalNonEmpty(next), true);
});

test("mergeDBs 合并本地与云端 itemPriceHistory 并按时间倒序排列", () => {
  const local = defaultDB();
  local.itemPriceHistory.push({
    id: "pr-local",
    itemId: "user:1",
    itemName: "珍珠",
    newValue: 100_000,
    changedAt: 1_700_000_100_000,
  });
  const cloud = defaultDB();
  cloud.itemPriceHistory.push({
    id: "pr-cloud",
    itemId: "system:0001",
    itemName: "金柳露",
    newValue: 65_000,
    changedAt: 1_700_000_200_000,
  });

  const merged = mergeDBs(local, cloud);
  assert.deepEqual(
    merged.itemPriceHistory.map((r) => r.id),
    ["pr-cloud", "pr-local"],
  );
});
