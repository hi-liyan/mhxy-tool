/** 梦幻西游电脑版：人物修炼与召唤兽修炼计算逻辑 */

export const MAX_XIULIAN_LEVEL = 25;
export const EXP_PER_CLICK = 10;
export const ZICAI_PER_CLICK = 5;
export const BANGGONG_PER_LEVEL = 150;
export const EXP_PER_FRUIT = 150;
export const MAX_FRUITS_PER_DAY = 10;

export type CharacterXiulianType = "attack" | "spell" | "defense" | "anti_spell" | "hunting";

export const CHARACTER_XIULIAN_TYPES: {
  key: CharacterXiulianType;
  label: string;
  costPerClick: number;
  effect: string;
}[] = [
  { key: "attack", label: "攻击修炼", costPerClick: 30_000, effect: "每级提高物理伤害结果 2% + 5" },
  { key: "spell", label: "法术修炼", costPerClick: 30_000, effect: "每级提高法术伤害结果 2% + 5，封印命中率 +2%" },
  { key: "defense", label: "防御修炼", costPerClick: 20_000, effect: "每级降低受到的物理伤害结果 2% + 5" },
  { key: "anti_spell", label: "抗法修炼", costPerClick: 20_000, effect: "每级降低受到的法术伤害结果 2% + 5，抗封 +2%" },
  { key: "hunting", label: "猎术修炼", costPerClick: 30_000, effect: "每级提高捕捉召唤兽成功率" },
];

export type PetXiulianType = "attack" | "defense" | "spell" | "anti_spell";

export const PET_XIULIAN_TYPES: {
  key: PetXiulianType;
  label: string;
  effect: string;
}[] = [
  { key: "attack", label: "攻击控制力", effect: "提高召唤兽物理攻击伤害" },
  { key: "defense", label: "防御控制力", effect: "降低召唤兽受到的物理伤害" },
  { key: "spell", label: "法术控制力", effect: "提高召唤兽法术攻击伤害" },
  { key: "anti_spell", label: "抗法控制力", effect: "降低召唤兽受到的法术伤害" },
];

/** 升到第 level 级（即 level-1 -> level）所需修炼经验 */
export function levelRequiredExp(level: number): number {
  return (level * level + level * 3 + 11) * 10;
}

/** 常规角色等级要求：修炼等级 × 5 + 20 */
export function charRequiredPlayerLevel(level: number): number {
  return level * 5 + 20;
}

/** 召唤兽修炼对应角色等级上限要求 */
export function petRequiredPlayerLevel(level: number): { minLevel: number; label: string } {
  if (level <= 9) return { minLevel: 65, label: "≥65级（69级上限9级）" };
  if (level <= 13) return { minLevel: 85, label: "≥85级（89级上限13级）" };
  if (level <= 17) return { minLevel: 105, label: "≥105级（109级上限17级）" };
  if (level <= 20) return { minLevel: 120, label: "≥120级（129级上限20级）" };
  if (level === 21) return { minLevel: 129, label: "≥129级（需飞升）" };
  return { minLevel: 145, label: "≥145级（需飞升/化圣）" };
}

export interface CharacterLevelRow {
  fromLevel: number;
  toLevel: number;
  exp: number;
  clicks: number;
  playerLevel: number;
  banggongRequired: number;
  zicai: number;
  costCoin: number;
  costRmb: number | null;
}

export interface CharacterXiulianResult {
  type: CharacterXiulianType;
  typeLabel: string;
  costPerClick: number;
  currentLevel: number;
  targetLevel: number;
  goldPrice: number;
  levels: CharacterLevelRow[];
  total: {
    exp: number;
    clicks: number;
    playerLevel: number;
    banggongRequired: number;
    zicai: number;
    costCoin: number;
    costRmb: number | null;
  };
  notes: string[];
}

export function calcCharacterXiulian(
  type: CharacterXiulianType,
  currentLevel: number,
  targetLevel: number,
  goldPrice = 0,
): CharacterXiulianResult {
  const meta = CHARACTER_XIULIAN_TYPES.find((t) => t.key === type) ?? CHARACTER_XIULIAN_TYPES[0];
  const cur = Math.max(0, Math.min(MAX_XIULIAN_LEVEL - 1, Math.floor(currentLevel)));
  const tgt = Math.max(cur + 1, Math.min(MAX_XIULIAN_LEVEL, Math.floor(targetLevel)));
  const gold = Number.isFinite(goldPrice) && goldPrice > 0 ? goldPrice : 0;

  const levels: CharacterLevelRow[] = [];
  let totalExp = 0;
  let totalClicks = 0;
  let totalZicai = 0;
  let totalCostCoin = 0;

  for (let lv = cur + 1; lv <= tgt; lv++) {
    const exp = levelRequiredExp(lv);
    const clicks = exp / EXP_PER_CLICK;
    const zicai = clicks * ZICAI_PER_CLICK;
    const costCoin = clicks * meta.costPerClick;
    const costRmb = gold > 0 ? costCoin / gold : null;
    const playerLevel = charRequiredPlayerLevel(lv);
    const banggongRequired = lv * BANGGONG_PER_LEVEL;

    levels.push({
      fromLevel: lv - 1,
      toLevel: lv,
      exp,
      clicks,
      playerLevel,
      banggongRequired,
      zicai,
      costCoin,
      costRmb,
    });

    totalExp += exp;
    totalClicks += clicks;
    totalZicai += zicai;
    totalCostCoin += costCoin;
  }

  const notes = [
    `帮派点修每次 +${EXP_PER_CLICK} 经验、消耗 ${ZICAI_PER_CLICK} 资材；${meta.label}每次消耗 ${(meta.costPerClick / 10_000).toFixed(0)} 万两。`,
    "帮贡为历史总帮贡门槛（目标等级 × 150），正常点修不扣除帮贡，且需入帮满 14 天。",
  ];
  if (tgt > 20) {
    notes.push("21～25 级修炼需角色完成飞升或化圣突破修炼上限，常规等级要求公式推算需 ≥145 级。");
  }

  return {
    type: meta.key,
    typeLabel: meta.label,
    costPerClick: meta.costPerClick,
    currentLevel: cur,
    targetLevel: tgt,
    goldPrice: gold,
    levels,
    total: {
      exp: totalExp,
      clicks: totalClicks,
      playerLevel: charRequiredPlayerLevel(tgt),
      banggongRequired: tgt * BANGGONG_PER_LEVEL,
      zicai: totalZicai,
      costCoin: totalCostCoin,
      costRmb: gold > 0 ? totalCostCoin / gold : null,
    },
    notes,
  };
}

export interface PetLevelRow {
  fromLevel: number;
  toLevel: number;
  exp: number;
  playerLevelText: string;
  minPlayerLevel: number;
  /** 余数顺延法：本级实际需吃修炼果数（整数） */
  fruits: number;
  /** 吃完本级后结转到下一级的溢出经验 */
  carryOutExp: number;
  costCoin: number;
  costRmb: number | null;
}

export interface PetXiulianResult {
  type: PetXiulianType;
  typeLabel: string;
  currentLevel: number;
  targetLevel: number;
  fruitPriceCoin: number;
  goldPrice: number;
  levels: PetLevelRow[];
  total: {
    exp: number;
    fruits: number;
    carryOutExp: number;
    minDays: number;
    minPlayerLevel: number;
    playerLevelText: string;
    costCoin: number;
    costRmb: number | null;
  };
  notes: string[];
}

export function calcPetXiulian(
  type: PetXiulianType,
  currentLevel: number,
  targetLevel: number,
  fruitPriceCoin: number,
  goldPrice: number,
): PetXiulianResult {
  const meta = PET_XIULIAN_TYPES.find((t) => t.key === type) ?? PET_XIULIAN_TYPES[0];
  const cur = Math.max(0, Math.min(MAX_XIULIAN_LEVEL - 1, Math.floor(currentLevel)));
  const tgt = Math.max(cur + 1, Math.min(MAX_XIULIAN_LEVEL, Math.floor(targetLevel)));
  const price = Number.isFinite(fruitPriceCoin) && fruitPriceCoin > 0 ? Math.round(fruitPriceCoin) : 0;
  const gold = Number.isFinite(goldPrice) && goldPrice > 0 ? goldPrice : 0;

  const levels: PetLevelRow[] = [];
  let totalExp = 0;
  let totalFruits = 0;
  let carryExp = 0;

  for (let lv = cur + 1; lv <= tgt; lv++) {
    const exp = levelRequiredExp(lv);
    const need = Math.max(0, exp - carryExp);
    const fruits = Math.ceil(need / EXP_PER_FRUIT);
    carryExp = carryExp + fruits * EXP_PER_FRUIT - exp;

    const req = petRequiredPlayerLevel(lv);
    const costCoin = fruits * price;
    const costRmb = gold > 0 && price > 0 ? costCoin / gold : null;

    levels.push({
      fromLevel: lv - 1,
      toLevel: lv,
      exp,
      playerLevelText: req.label,
      minPlayerLevel: req.minLevel,
      fruits,
      carryOutExp: carryExp,
      costCoin,
      costRmb,
    });

    totalExp += exp;
    totalFruits += fruits;
  }

  const targetReq = petRequiredPlayerLevel(tgt);
  const totalCostCoin = totalFruits * price;
  const totalCostRmb = gold > 0 && price > 0 ? totalCostCoin / gold : null;

  const notes = [
    `每个修炼果增加 ${EXP_PER_FRUIT} 点召唤兽修炼经验，人物 ≥65 级可用，每日最多使用 ${MAX_FRUITS_PER_DAY} 个。`,
    "逐级果数按「余数顺延」计算：上一级溢出的经验自动结转至下一级，各等级果数之和严格等于总计果数。",
    "召唤兽修炼不消耗帮派资材与帮贡；若同时跑宝宝环，当人物等级 ≤ 修炼等级 × 5 + 20 时将不再获得该项修炼经验。",
  ];

  return {
    type: meta.key,
    typeLabel: meta.label,
    currentLevel: cur,
    targetLevel: tgt,
    fruitPriceCoin: price,
    goldPrice: gold,
    levels,
    total: {
      exp: totalExp,
      fruits: totalFruits,
      carryOutExp: carryExp,
      minDays: Math.ceil(totalFruits / MAX_FRUITS_PER_DAY),
      minPlayerLevel: targetReq.minLevel,
      playerLevelText: targetReq.label,
      costCoin: totalCostCoin,
      costRmb: totalCostRmb,
    },
    notes,
  };
}
