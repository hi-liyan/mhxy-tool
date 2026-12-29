import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\/(zhuagui|modelCatalog)/.test(specifier) && !specifier.endsWith(".ts")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});

const {
  MODEL_CATALOG,
  evaluateModelCompatibility,
  recommendOcrModelId,
} = await import("../src/modelCatalog.ts");

const {
  EMPTY_COMBAT_PROFILES,
  buildRosterContextForAi,
  detectPetSlotSwitch,
  mergeCombatPartyFromAi,
  parseAiCombatPartyResponse,
} = await import("../src/components/zhuaguiCombatProfile.ts");

const rtx5060Hw = {
  os: "windows",
  cpuThreads: 16,
  cpuAvx2: true,
  totalRamMb: 16384,
  availableRamMb: 6000,
  gpus: [
    {
      adapterIndex: 0,
      name: "Intel(R) UHD Graphics",
      vendorId: 0x8086,
      vendorName: "Intel",
      dedicatedVramMb: 128,
      sharedVramMb: 8192,
      isDiscrete: false,
    },
    {
      adapterIndex: 1,
      name: "NVIDIA GeForce RTX 5060 Laptop GPU",
      vendorId: 0x10de,
      vendorName: "NVIDIA",
      dedicatedVramMb: 8192,
      sharedVramMb: 8192,
      isDiscrete: true,
    },
  ],
  preferredGpuIndex: 1,
  directmlRuntimeReady: true,
  directmlRuntimeSource: "外置 GPU 运行库",
  ollamaAvailable: false,
  ollamaModels: [],
};

const lowSpecHw = {
  os: "windows",
  cpuThreads: 4,
  cpuAvx2: true,
  totalRamMb: 8192,
  availableRamMb: 3200,
  gpus: [
    {
      adapterIndex: 0,
      name: "Intel(R) UHD Graphics",
      vendorId: 0x8086,
      vendorName: "Intel",
      dedicatedVramMb: 128,
      sharedVramMb: 4096,
      isDiscrete: false,
    },
  ],
  preferredGpuIndex: 0,
  directmlRuntimeReady: false,
  directmlRuntimeSource: "当前仅内置 CPU 版",
  ollamaAvailable: false,
  ollamaModels: [],
};

test("RTX 5060 8GB + 16GB 笔记本启用 DirectML 时推荐 PP-OCRv6 Medium", () => {
  const med = MODEL_CATALOG.find((m) => m.id === "ocr-medium");
  const srv = MODEL_CATALOG.find((m) => m.id === "ocr-server");
  assert.ok(med && srv);

  const medRes = evaluateModelCompatibility(med, rtx5060Hw);
  assert.equal(medRes.level, "recommended");

  const srvRes = evaluateModelCompatibility(srv, rtx5060Hw);
  assert.equal(srvRes.level, "warning");

  assert.equal(
    recommendOcrModelId(rtx5060Hw, [{ modelId: "ocr-medium", installed: true, valid: true, totalBytes: 1, dir: "" }]),
    "ocr-medium",
  );
  assert.equal(recommendOcrModelId(rtx5060Hw, []), "ocr-small");
});

test("缺少 DirectML 运行库或可用内存偏紧时给出预警", () => {
  const med = MODEL_CATALOG.find((m) => m.id === "ocr-medium");
  assert.ok(med);

  const noDml = evaluateModelCompatibility(med, { ...rtx5060Hw, directmlRuntimeReady: false });
  assert.equal(noDml.level, "warning");

  const lowAvail = evaluateModelCompatibility(med, { ...rtx5060Hw, availableRamMb: 900 });
  assert.equal(lowAvail.level, "warning");
});

test("核显 8GB 低配机拦截依赖独显的重型模型并保底内置 Small", () => {
  const med = MODEL_CATALOG.find((m) => m.id === "ocr-medium");
  const small = MODEL_CATALOG.find((m) => m.id === "ocr-small");
  assert.ok(med && small);

  assert.equal(evaluateModelCompatibility(med, lowSpecHw).level, "blocked");
  assert.equal(evaluateModelCompatibility(small, lowSpecHw).level, "recommended");
});

test("战斗阵容 AI 建档可对齐本地账号与宝宝闭集并检测换宠", () => {
  const accounts = [
    {
      id: "acc-1",
      name: "1号",
      defaultSelected: true,
      profile: {
        basic: {
          nickname: "逍遥大仙",
          role: "逍遥生",
          level: 129,
          sect: "龙宫",
          stage: "ascended",
          sanJie: 0,
          sanJieCap: 0,
          reserveCoin: 0,
          cashCoin: 0,
          gangContrib: 0,
          gangHistoryContrib: 0,
        },
        charCultivation: { attack: 0, defense: 0, magic: 20, magicDefense: 10, hunting: 0 },
        petCultivation: { attack: 20, defense: 10, magic: 20, magicDefense: 10 },
        sectSkills: [],
        gangSkills: { qiangShen: 0, mingXiang: 0, qiangZhuang: 0, shenSu: 0, yangSheng: 0, jianShen: 0, lifeSkills: [] },
        storySkills: { availablePoints: 0, learned: [] },
        meridian: { danCount: 0, activeSchool: "", nodes: [] },
        treasures: [],
        equipments: [],
        updatedAt: 1,
      },
    },
  ];
  const pets = [
    {
      id: "pet-1",
      name: "须弥小红",
      updatedAt: 1,
      profile: {
        basic: { species: "画魂", category: "法宠", level: 139, petType: "宝宝" },
        aptitude: { attackApt: 0, defenseApt: 0, hpApt: 0, manaApt: 2500, speedApt: 1300, dodgeApt: 0, growth: 1.25 },
        skills: { specialSkills: ["须弥真言"], regularSkills: ["泰山压顶"], blessingSkills: [] },
        advance: { isAdvanced: true, lowNeidanItems: [] },
        stats: {},
        equipments: [],
        updatedAt: 1,
      },
    },
  ];

  const ctx = buildRosterContextForAi(accounts, pets);
  assert.ok(ctx.includes("逍遥大仙") && ctx.includes("龙宫") && ctx.includes("须弥小红"));

  const aiReply = JSON.stringify({
    units: [
      {
        role: "char",
        slotIndex: 1,
        name: "逍遥大仙",
        sect: "",
        species: "",
        primarySkill: "龙卷雨击",
        damageType: "magic",
        bbox: [0.68, 0.52, 0.78, 0.68],
        confidence: 0.92,
      },
      {
        role: "pet",
        slotIndex: 1,
        name: "须弥小紅",
        sect: "",
        species: "画魂",
        primarySkill: "泰山压顶",
        damageType: "magic",
        bbox: [0.58, 0.45, 0.67, 0.6],
        confidence: 0.9,
      },
    ],
    nameAliases: { 须弥小紅: "须弥小红" },
  });

  const parsed = parseAiCombatPartyResponse(aiReply);
  assert.ok(parsed);
  assert.equal(parsed.units.length, 2);

  const vecA = Array.from({ length: 64 }, (_, i) => (i === 0 ? 1 : 0));
  const vecB = Array.from({ length: 64 }, (_, i) => (i === 1 ? 1 : 0));
  const store = mergeCombatPartyFromAi(EMPTY_COMBAT_PROFILES, parsed, accounts, pets, { "pet:1": vecA });

  assert.equal(store.slots["char:1"].boundAccountId, "acc-1");
  assert.equal(store.slots["char:1"].sect, "龙宫");
  assert.equal(store.slots["pet:1"].boundPetId, "pet-1");
  assert.equal(store.slots["pet:1"].species, "画魂");
  assert.equal(store.nameAliases["须弥小紅"], "须弥小红");

  assert.equal(detectPetSlotSwitch(store.slots["pet:1"], vecA).switched, false);
  assert.equal(detectPetSlotSwitch(store.slots["pet:1"], vecB).switched, true);
});
