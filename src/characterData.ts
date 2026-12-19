import type {
  Account,
  CharacterEquipment,
  CharacterNamedLevel,
  CharacterProfile,
  CharacterSectSkill,
  CharacterTreasure,
  EquipmentSlot,
  GrowthStage,
  SectSkillTemplateItem,
} from "./types";

export type CharacterRace = "人族" | "魔族" | "仙族";

export interface SectMeta {
  name: string;
  shortName: string;
  race: CharacterRace;
  schools: string[];
  skills: string[];
}

export const SECT_LIST: SectMeta[] = [
  {
    name: "无底洞",
    shortName: "无底洞",
    race: "魔族",
    schools: ["妙谛金莲", "摄魂迷影", "幽冥鬼煞"],
    skills: ["枯骨心法", "阴风绝章", "鬼蛊灵蕴", "燃灯灵宝", "地冥妙法", "混元神功", "炼魂秘术"],
  },
  {
    name: "女儿村",
    shortName: "女儿",
    race: "人族",
    schools: ["绝代妖娆", "花雨伊人", "妙舞佳人"],
    skills: ["毒经", "沉鱼落雁", "清歌妙舞", "倾国倾城", "似玉生香", "闭月羞花", "香飘十里"],
  },
  {
    name: "阴曹地府",
    shortName: "地府",
    race: "魔族",
    schools: ["勾魂阎罗", "六道魔君", "诛刑毒师"],
    skills: ["灵通术", "六道轮回", "拘魂诀", "九幽阴魂", "阎罗令", "判官令", "幽冥术"],
  },
  {
    name: "普陀山",
    shortName: "普陀",
    race: "仙族",
    schools: ["莲台仙子", "五行咒师", "落伽神女"],
    skills: ["灵性", "护法金刚", "观音咒", "五行学说", "金刚经", "五行扭转", "静心禅"],
  },
  {
    name: "化生寺",
    shortName: "化生",
    race: "人族",
    schools: ["杏林妙手", "护法金刚", "无量尊者"],
    skills: ["佛法无边", "小乘佛法", "金刚伏魔", "大乘佛法", "歧黄之术", "诵经", "佛光普照"],
  },
  {
    name: "龙宫",
    shortName: "龙宫",
    race: "仙族",
    schools: ["海中蛟虬", "云龙真身", "沧海潜龙"],
    skills: ["九龙诀", "破浪诀", "呼风唤雨", "龙腾", "龙附", "逆鳞", "游龙术"],
  },
  {
    name: "神木林",
    shortName: "神木",
    race: "人族",
    schools: ["通天法王", "巫影祭司", "灵木药宗"],
    skills: ["瞬息万里", "万灵诸念", "神木恩泽", "巫咒", "滋养", "天人合一", "草木灵"],
  },
  {
    name: "魔王寨",
    shortName: "魔王",
    race: "魔族",
    schools: ["平天大圣", "盖世魔君", "风火妖王"],
    skills: ["牛逼神功", "震天诀", "火牛阵", "回身击", "牛虱阵", "裂石步", "踏山裂石"],
  },
  {
    name: "大唐官府",
    shortName: "大唐",
    race: "人族",
    schools: ["浴血豪侠", "无双战神", "虎贲上将"],
    skills: ["为官之道", "十方无敌", "无双一击", "紫薇之术", "文韬武略", "疾风步", "紫气东来"],
  },
  {
    name: "狮驼岭",
    shortName: "狮驼",
    race: "魔族",
    schools: ["嗜血狂魔", "狂兽战神", "万兽之王"],
    skills: ["魔兽神功", "生死搏", "训兽诀", "狂暴", "大鹏展翅", "魔息术", "威慑"],
  },
  {
    name: "凌波城",
    shortName: "凌波",
    race: "仙族",
    schools: ["九天圣尊", "灵霄斗士", "风云战将"],
    skills: ["灵霄宝典", "诛魔", "法天象地", "九转玄功", "武神枪法", "气吞山河", "腾云驾雾"],
  },
  {
    name: "方寸山",
    shortName: "方寸",
    race: "人族",
    schools: ["拘灵散修", "五雷正宗", "伏魔天师"],
    skills: ["黄庭经", "磐龙剑法", "霹雳咒", "符之术", "归元心法", "神道无念", "斜月步"],
  },
  {
    name: "五庄观",
    shortName: "五庄",
    race: "仙族",
    schools: ["清风望月", "乾坤力士", "万寿真仙"],
    skills: ["周易学", "潇湘仙雨", "乾坤袖", "修仙术", "混元道果", "七星步", "明性修身"],
  },
  {
    name: "天宫",
    shortName: "天宫",
    race: "仙族",
    schools: ["镇妖神使", "踏雷天尊", "霹雳真君"],
    skills: ["天罡气", "傲世诀", "清明自在", "宁气诀", "混天术", "云霄步", "乾坤塔"],
  },
  {
    name: "盘丝洞",
    shortName: "盘丝",
    race: "魔族",
    schools: ["风华舞圣", "迷情妖姬", "百媚魔姝"],
    skills: ["蛛丝阵法", "盘丝大法", "秋波暗送", "天罗地网", "移形换影", "倾情", "忘情"],
  },
  {
    name: "花果山",
    shortName: "花果",
    race: "仙族",
    schools: ["齐天大圣", "斗战真神", "通天行者"],
    skills: ["神通广大", "金刚之躯", "如意金箍", "火眼金睛", "七十二变", "筋斗云", "齐天棍法"],
  },
  {
    name: "女魃墓",
    shortName: "女魃",
    race: "魔族",
    schools: ["无相鬼魃", "唤魂幽煞", "幽影怨灵"],
    skills: ["天罚", "怨灵", "唤魔", "天火", "誓血", "诡步", "幽冥"],
  },
  {
    name: "天机城",
    shortName: "天机",
    race: "人族",
    schools: ["磐石宗匠", "千机修罗", "神机圣手"],
    skills: ["神工", "匠心", "千机", "破军", "天枢", "机巧", "鬼斧"],
  },
  {
    name: "东海渊",
    shortName: "东海",
    race: "人族",
    schools: ["溟海之渊"],
    skills: ["渊海心经", "蛙鸣", "龟甲", "虫噬", "碧波", "沧溟", "潜渊"],
  },
  {
    name: "九黎城",
    shortName: "九黎",
    race: "魔族",
    schools: ["狂斧战神", "铁血战狂"],
    skills: ["黎魂诀", "双斧裂空", "铁血", "狂澜", "战意", "踏风", "蛮荒"],
  },
];

export const GROWTH_STAGES: { value: GrowthStage; label: string }[] = [
  { value: "normal", label: "未飞升" },
  { value: "ascended", label: "已飞升" },
  { value: "tribulation", label: "已渡劫" },
  { value: "saint", label: "已化圣" },
];

export const EQUIPMENT_SLOTS: { slot: EquipmentSlot; label: string; group: "gear" | "lingShi" }[] = [
  { slot: "helmet", label: "头盔/发钗", group: "gear" },
  { slot: "necklace", label: "项链", group: "gear" },
  { slot: "weapon", label: "武器", group: "gear" },
  { slot: "armor", label: "衣服", group: "gear" },
  { slot: "belt", label: "腰带", group: "gear" },
  { slot: "boots", label: "鞋子", group: "gear" },
  { slot: "ring", label: "戒指", group: "lingShi" },
  { slot: "bracelet", label: "手镯", group: "lingShi" },
  { slot: "earring", label: "耳饰", group: "lingShi" },
  { slot: "pendant", label: "佩饰", group: "lingShi" },
];

export const STORY_SKILL_PRESETS = ["变化之术", "奇门遁甲", "仙灵店铺", "宝石工艺", "古董评估", "丹元济会", "妙手空空", "捕捉"];
export const LIFE_SKILL_PRESETS = ["烹饪技巧", "中药医理", "打造技巧", "裁缝技巧", "炼金术", "巧匠之术", "灵石技巧", "暗器技巧", "熔炼技巧"];
export const ELEMENTS: ("金" | "木" | "水" | "火" | "土")[] = ["金", "木", "水", "火", "土"];

export function charXiulianCap(level: number, stage: GrowthStage): number {
  if (stage !== "normal") return 25;
  if (level <= 0 || level >= 120) return 20;
  if (level >= 100) return 17;
  if (level >= 80) return 13;
  if (level >= 60) return 9;
  return Math.max(0, Math.floor((level - 20) / 5));
}

export function petXiulianCap(level: number, stage: GrowthStage): number {
  if (stage !== "normal") return 25;
  if (level <= 0 || level >= 120) return 20;
  if (level >= 100) return 17;
  if (level >= 80) return 13;
  if (level >= 60) return 9;
  return 0;
}

export function sectSkillCap(level: number, stage: GrowthStage): number {
  if (level <= 0) return stage === "normal" ? 150 : 180;
  if (stage === "normal") return Math.min(150, level + 10);
  return level > 150 ? Math.min(180, level + 10) : 150;
}

export function qiangZhuangShenSuCap(level: number, stage: GrowthStage): number {
  if (stage !== "normal") return 60;
  if (level <= 0) return 60;
  return Math.min(60, Math.floor(level / 3) + 10);
}

export function qianyuanDanCap(level: number): number {
  if (level >= 171) return 9;
  if (level >= 168) return 8;
  if (level >= 164) return 7;
  if (level >= 159) return 6;
  if (level >= 155) return 5;
  if (level >= 129) return 4;
  if (level >= 109) return 3;
  if (level >= 89) return 2;
  if (level >= 69) return 1;
  return 0;
}

export function buildSectSkillTemplate(
  sectName: string,
  customTemplates?: Record<string, SectSkillTemplateItem[]>,
): CharacterSectSkill[] {
  const custom = customTemplates?.[sectName];
  if (Array.isArray(custom) && custom.length > 0) {
    return custom.map((t) => ({ name: t.name, isMain: Boolean(t.isMain), level: 0 }));
  }
  const meta = SECT_LIST.find((s) => s.name === sectName);
  if (!meta) return [];
  return meta.skills.map((name, idx) => ({ name, isMain: idx === 0, level: 0 }));
}

export function createEmptyProfile(): CharacterProfile {
  return {
    basic: {
      nickname: "",
      role: "",
      level: 0,
      sect: "",
      school: "",
      stage: "normal",
      sanJie: 0,
      sanJieCap: 3000,
      reserveCoin: 0,
      cashCoin: 0,
      gangContrib: 0,
      gangHistoryContrib: 0,
    },
    charCultivation: {
      attack: 0,
      defense: 0,
      magic: 0,
      magicDefense: 0,
      hunting: 0,
    },
    petCultivation: {
      attack: 0,
      defense: 0,
      magic: 0,
      magicDefense: 0,
    },
    sectSkills: [],
    gangSkills: {
      qiangShen: 0,
      mingXiang: 0,
      qiangZhuang: 0,
      shenSu: 0,
      yangSheng: 0,
      jianShen: 0,
      lifeSkills: [],
    },
    storySkills: {
      availablePoints: 0,
      learned: [],
    },
    meridian: {
      danCount: 0,
      activeSchool: "",
      nodes: [0, 0, 0, 0, 0, 0, 0],
    },
    treasures: [],
    equipments: EQUIPMENT_SLOTS.map(({ slot }) => ({
      slot,
      level: 0,
      gemType: "",
      gemLevel: 0,
      mainStats: "",
      subStats: "",
      specialSkill: "",
      specialEffect: "",
      runes: "",
      setEffect: "",
    })),
    updatedAt: 0,
  };
}

function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function intNum(v: unknown, fallback = 0): number {
  return Math.trunc(num(v, fallback));
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function normalizeNamedLevels(raw: unknown): CharacterNamedLevel[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({ name: str(x.name).trim(), level: intNum(x.level) }))
    .filter((x) => x.name.length > 0);
}

export function normalizeCharacterProfile(raw: unknown): CharacterProfile {
  const base = createEmptyProfile();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;

  const b = (r.basic && typeof r.basic === "object" ? r.basic : {}) as Record<string, unknown>;
  const stage = b.stage === "ascended" || b.stage === "tribulation" || b.stage === "saint" ? b.stage : "normal";
  base.basic = {
    nickname: str(b.nickname).trim(),
    role: str(b.role).trim(),
    level: Math.min(175, intNum(b.level)),
    sect: str(b.sect).trim(),
    school: str(b.school).trim(),
    stage,
    sanJie: intNum(b.sanJie),
    sanJieCap: intNum(b.sanJieCap, 3000) || 3000,
    reserveCoin: num(b.reserveCoin),
    cashCoin: num(b.cashCoin),
    gangContrib: intNum(b.gangContrib),
    gangHistoryContrib: intNum(b.gangHistoryContrib),
  };

  const cc = (r.charCultivation && typeof r.charCultivation === "object" ? r.charCultivation : {}) as Record<string, unknown>;
  base.charCultivation = {
    attack: intNum(cc.attack),
    defense: intNum(cc.defense),
    magic: intNum(cc.magic),
    magicDefense: intNum(cc.magicDefense),
    hunting: intNum(cc.hunting),
  };

  const pc = (r.petCultivation && typeof r.petCultivation === "object" ? r.petCultivation : {}) as Record<string, unknown>;
  base.petCultivation = {
    attack: intNum(pc.attack),
    defense: intNum(pc.defense),
    magic: intNum(pc.magic),
    magicDefense: intNum(pc.magicDefense),
  };

  if (Array.isArray(r.sectSkills)) {
    base.sectSkills = r.sectSkills
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x) => ({
        name: str(x.name).trim(),
        isMain: Boolean(x.isMain),
        level: intNum(x.level),
      }))
      .filter((x) => x.name.length > 0);
  }

  const gs = (r.gangSkills && typeof r.gangSkills === "object" ? r.gangSkills : {}) as Record<string, unknown>;
  base.gangSkills = {
    qiangShen: intNum(gs.qiangShen),
    mingXiang: intNum(gs.mingXiang),
    qiangZhuang: intNum(gs.qiangZhuang),
    shenSu: intNum(gs.shenSu),
    yangSheng: intNum(gs.yangSheng),
    jianShen: intNum(gs.jianShen),
    lifeSkills: normalizeNamedLevels(gs.lifeSkills),
  };

  const ss = (r.storySkills && typeof r.storySkills === "object" ? r.storySkills : {}) as Record<string, unknown>;
  base.storySkills = {
    availablePoints: intNum(ss.availablePoints),
    learned: normalizeNamedLevels(ss.learned),
  };

  const md = (r.meridian && typeof r.meridian === "object" ? r.meridian : {}) as Record<string, unknown>;
  const rawNodes = Array.isArray(md.nodes) ? md.nodes : [];
  base.meridian = {
    danCount: Math.min(9, intNum(md.danCount)),
    activeSchool: str(md.activeSchool).trim(),
    nodes: Array.from({ length: 7 }, (_, i) => intNum(rawNodes[i])),
  };

  if (Array.isArray(r.treasures)) {
    base.treasures = r.treasures
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x, idx): CharacterTreasure => {
        const tier =
          x.tier === 1 || x.tier === 2 || x.tier === 3 || x.tier === 4 || x.tier === "lingbao" ? x.tier : 1;
        const element =
          x.element === "金" || x.element === "木" || x.element === "水" || x.element === "火" || x.element === "土"
            ? x.element
            : undefined;
        return {
          id: str(x.id).trim() || `tr-${idx}`,
          name: str(x.name).trim(),
          tier,
          level: intNum(x.level),
          element,
          equipped: Boolean(x.equipped),
          note: str(x.note).trim() || undefined,
        };
      })
      .filter((x) => x.name.length > 0);
  }

  if (Array.isArray(r.equipments)) {
    const bySlot = new Map<EquipmentSlot, CharacterEquipment>();
    for (const item of r.equipments) {
      if (!item || typeof item !== "object") continue;
      const e = item as Record<string, unknown>;
      const slot = EQUIPMENT_SLOTS.find((s) => s.slot === e.slot)?.slot;
      if (!slot) continue;
      const inmoodAssetUuid = str(e.inmoodAssetUuid).trim() || undefined;
      const styleName = str(e.styleName).trim() || undefined;
      const cachedAssetName = str(e.cachedAssetName).trim() || undefined;
      const cachedPurchasePrice =
        typeof e.cachedPurchasePrice === "number" && Number.isFinite(e.cachedPurchasePrice)
          ? e.cachedPurchasePrice
          : undefined;
      const durability =
        typeof e.durability === "number" && Number.isFinite(e.durability) ? Math.trunc(e.durability) : undefined;
      const failedCount =
        typeof e.failedCount === "number" && Number.isFinite(e.failedCount) ? Math.trunc(e.failedCount) : undefined;
      const maker = str(e.maker).trim() || undefined;
      const serverName = str(e.serverName).trim() || undefined;
      const equipRole = str(e.equipRole).trim() || undefined;
      const isExclusive = typeof e.isExclusive === "boolean" ? e.isExclusive : undefined;
      const element = str(e.element).trim() || undefined;
      bySlot.set(slot, {
        slot,
        level: intNum(e.level),
        gemType: str(e.gemType).trim(),
        gemLevel: intNum(e.gemLevel),
        mainStats: str(e.mainStats).trim(),
        subStats: str(e.subStats).trim(),
        specialSkill: str(e.specialSkill).trim(),
        specialEffect: str(e.specialEffect).trim(),
        runes: str(e.runes).trim(),
        setEffect: str(e.setEffect).trim(),
        ...(durability !== undefined ? { durability } : {}),
        ...(failedCount !== undefined ? { failedCount } : {}),
        ...(maker ? { maker } : {}),
        ...(serverName ? { serverName } : {}),
        ...(equipRole ? { equipRole } : {}),
        ...(isExclusive !== undefined ? { isExclusive } : {}),
        ...(element ? { element } : {}),
        ...(inmoodAssetUuid ? { inmoodAssetUuid } : {}),
        ...(styleName ? { styleName } : {}),
        ...(cachedAssetName ? { cachedAssetName } : {}),
        ...(cachedPurchasePrice !== undefined ? { cachedPurchasePrice } : {}),
      });
    }
    base.equipments = base.equipments.map((def) => bySlot.get(def.slot) ?? def);
  }

  if (Array.isArray(r.petIds)) {
    const seen = new Set<string>();
    base.petIds = r.petIds
      .filter((x): x is string => typeof x === "string")
      .map((x) => x.trim())
      .filter((x) => x.length > 0 && !seen.has(x) && (seen.add(x), true));
  }

  base.updatedAt = intNum(r.updatedAt);
  return base;
}

/** 读取账号对应的角色显示名、门派简称与等级（优先角色档案昵称） */
export function accountDisplay(account: Account | undefined, fallbackName: string) {
  const nickname = account?.profile?.basic.nickname?.trim() || "";
  const sect = account?.profile?.basic.sect?.trim() || "";
  const sectShort = sect ? (SECT_LIST.find((s) => s.name === sect)?.shortName ?? sect) : "";
  const level = account?.profile?.basic.level && account.profile.basic.level > 0 ? account.profile.basic.level : 0;
  const displayName = nickname || account?.name || fallbackName;
  return { displayName, sect, sectShort, level };
}

/** 战报等纯文本场景的角色展示：优先昵称，附带门派简称 */
export function formatAccountTag(account: Account | undefined, fallbackName: string): string {
  const { displayName, sectShort } = accountDisplay(account, fallbackName);
  if (!displayName) return "";
  return sectShort ? `${displayName}(${sectShort})` : displayName;
}
