/** 梦幻西游电脑版：帮派技能升级消耗计算（高频技能） */

export type GangSkillCategory = "attr" | "life" | "craft" | "special";

export type GangSkillKey =
  | "qiangshen"
  | "mingxiang"
  | "qiangzhuang"
  | "shensu"
  | "pengren"
  | "zhongyao"
  | "dazao"
  | "caifeng"
  | "lianjin"
  | "anqi"
  | "qiaojiang"
  | "yangsheng"
  | "jianshen"
  | "lingshi";

export interface GangSkillMeta {
  key: GangSkillKey;
  label: string;
  category: GangSkillCategory;
  maxLevel: number;
  effect: string;
}

export const GANG_SKILLS: GangSkillMeta[] = [
  { key: "qiangshen", label: "强身术", category: "attr", maxLevel: 140, effect: "每级提高 1% 人物气血上限" },
  { key: "mingxiang", label: "冥想", category: "attr", maxLevel: 160, effect: "每级提高 1% 人物魔法上限" },
  { key: "qiangzhuang", label: "强壮", category: "special", maxLevel: 60, effect: "每级固定增加 15 点气血上限（受强身加成）" },
  { key: "shensu", label: "神速", category: "special", maxLevel: 60, effect: "每级增加 1.5 点人物速度" },
  { key: "pengren", label: "烹饪技巧", category: "life", maxLevel: 140, effect: "消耗活力制作各类烹饪食物" },
  { key: "zhongyao", label: "中药医理", category: "life", maxLevel: 140, effect: "消耗活力炼制二、三级药品" },
  { key: "dazao", label: "打造技巧", category: "craft", maxLevel: 160, effect: "打造武器及制作武器打造符" },
  { key: "caifeng", label: "裁缝技巧", category: "craft", maxLevel: 160, effect: "打造头盔/铠甲及制作裁缝符" },
  { key: "lianjin", label: "炼金术", category: "craft", maxLevel: 160, effect: "打造饰品/腰带/鞋子及制作炼金符" },
  { key: "lingshi", label: "灵石技巧", category: "craft", maxLevel: 120, effect: "分解精铁/天眼珠并合成镶嵌精魄灵石" },
  { key: "anqi", label: "暗器技巧", category: "attr", maxLevel: 160, effect: "提高暗器使用伤害与效果" },
  { key: "qiaojiang", label: "巧匠之术", category: "life", maxLevel: 160, effect: "制作家具及图纸" },
  { key: "yangsheng", label: "养生之道", category: "attr", maxLevel: 160, effect: "提高人物活力上限" },
  { key: "jianshen", label: "健身术", category: "attr", maxLevel: 160, effect: "提高人物体力上限" },
];

export const MIN_FEE_INDEX = 5;
export const MAX_FEE_INDEX = 20;
export const DEFAULT_FEE_INDEX = 10;

function singleLevelMetrics(
  key: GangSkillKey,
  lv: number,
  feeIndex: number,
): {
  exp: number;
  costCoin: number;
  banggongCost: number;
  banggongRequired: number;
  zicai: number;
  playerLevel: number;
} {
  if (key === "qiangzhuang" || key === "shensu") {
    const exp =
      lv <= 40
        ? Math.round(991.671624 * lv * lv * lv)
        : Math.round(871.735475 * lv * lv * lv);
    const ratio = lv <= 40 ? 0.25 : 0.245714;
    const costCoin = Math.round(exp * ratio * (feeIndex / 10));
    const banggongCost = lv <= 40 ? lv : lv * 2;
    return {
      exp,
      costCoin,
      banggongCost,
      banggongRequired: lv * 5,
      zicai: 1,
      playerLevel: Math.max(60, lv * 3),
    };
  }

  if (key === "lingshi") {
    const exp =
      lv <= 40
        ? Math.round(0.35 * lv * lv * lv + 10 * lv * lv + 200 * lv)
        : Math.round(1.66 * lv * lv * lv);
    const costCoin = Math.round(exp * 0.15 * (feeIndex / 10));
    return {
      exp,
      costCoin,
      banggongCost: lv,
      banggongRequired: lv * 5,
      zicai: 1,
      playerLevel: Math.max(0, lv - 20),
    };
  }

  // 常规辅助技能（含强身术 121~140 特殊段、160 级技能 151~160 突破段）
  let exp: number;
  let moneyAtFee5: number;
  let banggongCost = lv;

  if (lv <= 40) {
    exp = Math.round(0.35 * lv * lv * lv + 10 * lv * lv + 200 * lv);
    moneyAtFee5 = Math.round((exp * 3) / 16);
  } else if (lv <= 100) {
    exp = Math.round(0.573443 * lv * lv * lv);
    moneyAtFee5 = Math.round((exp * 3) / 16);
  } else if (lv <= 120) {
    exp = Math.round(0.76405 * lv * lv * lv);
    moneyAtFee5 = Math.round((exp * 3) / 16);
  } else if (key === "qiangshen") {
    exp = Math.round(1.53796 * lv * lv * lv);
    moneyAtFee5 = Math.round(exp * 0.105109);
  } else if (lv <= 150) {
    exp = Math.round(1.15 * lv * lv * lv);
    moneyAtFee5 = Math.round((exp * 3) / 16);
  } else {
    // 151~160 级突破公式
    exp = Math.round(2.3 * lv * lv * lv);
    moneyAtFee5 = Math.round((exp * 3) / 16);
    banggongCost = lv * 2;
  }

  const costCoin = Math.round(moneyAtFee5 * (feeIndex / 5));

  return {
    exp,
    costCoin,
    banggongCost,
    banggongRequired: lv * 5,
    zicai: 1,
    playerLevel: Math.max(0, lv - 20),
  };
}

export interface GangSkillLevelRow {
  fromLevel: number;
  toLevel: number;
  exp: number;
  costCoin: number;
  costRmb: number | null;
  banggongCost: number;
  banggongRequired: number;
  zicai: number;
  playerLevel: number;
}

export interface GangSkillResult {
  skillKey: GangSkillKey;
  skillLabel: string;
  currentLevel: number;
  targetLevel: number;
  feeIndex: number;
  goldPrice: number;
  levels: GangSkillLevelRow[];
  total: {
    exp: number;
    costCoin: number;
    costRmb: number | null;
    banggongCost: number;
    banggongRequired: number;
    zicai: number;
    playerLevel: number;
  };
  notes: string[];
}

export function calcGangSkill(
  skillKey: GangSkillKey,
  currentLevel: number,
  targetLevel: number,
  feeIndex = DEFAULT_FEE_INDEX,
  goldPrice = 0,
): GangSkillResult {
  const meta = GANG_SKILLS.find((s) => s.key === skillKey) ?? GANG_SKILLS[0];
  const cur = Math.max(0, Math.min(meta.maxLevel - 1, Math.floor(currentLevel)));
  const tgt = Math.max(cur + 1, Math.min(meta.maxLevel, Math.floor(targetLevel)));
  const fee = Math.max(MIN_FEE_INDEX, Math.min(MAX_FEE_INDEX, Math.round(feeIndex)));
  const gold = Number.isFinite(goldPrice) && goldPrice > 0 ? goldPrice : 0;

  const levels: GangSkillLevelRow[] = [];
  let totalExp = 0;
  let totalCostCoin = 0;
  let totalBanggongCost = 0;
  let totalZicai = 0;

  for (let lv = cur + 1; lv <= tgt; lv++) {
    const m = singleLevelMetrics(meta.key, lv, fee);
    const costRmb = gold > 0 ? m.costCoin / gold : null;
    levels.push({
      fromLevel: lv - 1,
      toLevel: lv,
      exp: m.exp,
      costCoin: m.costCoin,
      costRmb,
      banggongCost: m.banggongCost,
      banggongRequired: m.banggongRequired,
      zicai: m.zicai,
      playerLevel: m.playerLevel,
    });
    totalExp += m.exp;
    totalCostCoin += m.costCoin;
    totalBanggongCost += m.banggongCost;
    totalZicai += m.zicai;
  }

  const last = levels[levels.length - 1];
  const notes = [
    `当前按帮派学费指数 ${fee}（可选范围 ${MIN_FEE_INDEX}~${MAX_FEE_INDEX}，默认 ${DEFAULT_FEE_INDEX}）计算金钱，游戏内升级优先扣除储备金。`,
    "学习帮派技能除扣除帮贡外，通常还要求当前帮贡 ≥ 目标等级 × 5，且需帮派已研究并有剩余资材。",
  ];
  if (meta.key === "qiangzhuang" || meta.key === "shensu") {
    notes.push("强壮/神速要求人物等级 ≥ 60 且 ≥ 技能等级 × 3；50 级以上需完成飞升/化圣。");
  } else if (tgt > 120) {
    notes.push("120 级以上（含强身 121~140、160 级技能 151~160）消耗按高阶公式递增，具体以游戏内帮派书院实时提示为准。");
  }

  return {
    skillKey: meta.key,
    skillLabel: meta.label,
    currentLevel: cur,
    targetLevel: tgt,
    feeIndex: fee,
    goldPrice: gold,
    levels,
    total: {
      exp: totalExp,
      costCoin: totalCostCoin,
      costRmb: gold > 0 ? totalCostCoin / gold : null,
      banggongCost: totalBanggongCost,
      banggongRequired: last ? last.banggongRequired : tgt * 5,
      zicai: totalZicai,
      playerLevel: last ? last.playerLevel : 0,
    },
    notes,
  };
}
