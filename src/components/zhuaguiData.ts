import type { MapId as CixinMapId } from "./cixinData";

export type GhostKind = "small" | "big";

export type GhostArchetypeId =
  // 钟馗捉鬼（小鬼 · 常规 5 类）
  | "mamian"
  | "niutou"
  | "jiangshi"
  | "yegui"
  | "kulou"
  // 钟馗捉鬼（变异小鬼 · 第 10 环特殊机制）
  | "variant_mamian"
  | "variant_jiangshi"
  | "variant_kulou"
  | "variant"
  // 黑无常鬼王（大鬼 · 100 级+ · 5 类）
  | "xixuegui"
  | "yeluosha"
  | "youling"
  | "guijiang"
  | "yanmoshen"
  // 兜底
  | "unknown";

export interface GhostArchetypeMeta {
  id: GhostArchetypeId;
  name: string;
  short: string;
  trait: string;
  strategy: string;
  /** 适用任务类型（用于筛选快捷点选与 AI 校对） */
  kinds: readonly GhostKind[];
  /** 是否属于变异鬼特殊机制 */
  isVariant?: boolean;
  /** 规范关键词（均 ≥2 字，避免单字误报） */
  keywords: readonly string[];
  tone: "warn" | "info" | "accent" | "muted";
}

/**
 * 抓鬼主怪库（依据官网 xyq.163.com、17173、3DM 多来源交叉校对）。
 * 保留原有小鬼 ID 与泛化 variant/unknown，兼容既有 zhuagui_log.json 历史记录。
 */
export const GHOST_ARCHETYPES: Record<GhostArchetypeId, GhostArchetypeMeta> = {
  // ===== 小鬼（钟馗） =====
  mamian: {
    id: "mamian",
    name: "马面",
    short: "马面·法抗",
    trait: "高法抗",
    strategy: "物理与攻宠点主，法系清小或防御。",
    kinds: ["small"],
    keywords: ["马面"],
    tone: "info",
  },
  niutou: {
    id: "niutou",
    name: "牛头",
    short: "牛头·物抗",
    trait: "高物抗",
    strategy: "法系与须弥轰主，物理清小或防御。",
    kinds: ["small"],
    keywords: ["牛头"],
    tone: "info",
  },
  jiangshi: {
    id: "jiangshi",
    name: "僵尸",
    short: "僵尸·血鬼",
    trait: "血量极厚",
    strategy: "全队集火压血；天宫五雷轰顶按百分比扣血最快。",
    kinds: ["small"],
    keywords: ["僵尸"],
    tone: "warn",
  },
  yegui: {
    id: "yegui",
    name: "野鬼",
    short: "野鬼·双抗",
    trait: "双抗血少",
    strategy: "优先固伤（普陀/地府/女儿）、暗器或溅射清理。",
    kinds: ["small"],
    keywords: ["野鬼"],
    tone: "warn",
  },
  kulou: {
    id: "kulou",
    name: "骷髅怪",
    short: "骷髅·高闪",
    trait: "高物理闪避",
    strategy: "法术必中；物理改用必中技能（横扫/天雷斩等）。",
    kinds: ["small"],
    keywords: ["骷髅怪", "骷髅"],
    tone: "info",
  },

  // ===== 变异小鬼（随机 / 高环特殊机制，不固定仅第10环） =====
  variant_mamian: {
    id: "variant_mamian",
    name: "变异马面",
    short: "变异马面",
    trait: "按台词单点·高奖励",
    strategy: "留意主怪首回合台词提示，按提示单点指定小怪或配合队友控制，避免盲目群秒。",
    kinds: ["small"],
    isVariant: true,
    keywords: ["变异马面"],
    tone: "accent",
  },
  variant_jiangshi: {
    id: "variant_jiangshi",
    name: "变异僵尸",
    short: "变异僵尸",
    trait: "杀牛头保幽灵",
    strategy: "留意主怪首回合台词，优先点杀牛头、勿伤幽灵；幽灵撤退后再集火主怪。",
    kinds: ["small"],
    isVariant: true,
    keywords: ["变异僵尸"],
    tone: "accent",
  },
  variant_kulou: {
    id: "variant_kulou",
    name: "变异骷髅怪",
    short: "变异骷髅",
    trait: "隐藏鬼机制",
    strategy: "留意隐藏机制提示（常见先观察首回合率先出手目标后再集火），切勿直接无脑挂机群秒。",
    kinds: ["small"],
    isVariant: true,
    keywords: ["变异骷髅怪", "变异骷髅"],
    tone: "accent",
  },
  variant: {
    id: "variant",
    name: "变异鬼",
    short: "变异鬼",
    trait: "特殊机制·切勿盲挂",
    strategy: "留意主怪首回合台词：变异马面单点指定怪其余防御；僵尸杀牛头保幽灵；骷髅全防看先手。",
    kinds: ["small"],
    isVariant: true,
    keywords: ["变异"],
    tone: "accent",
  },

  // ===== 大鬼（黑无常鬼王 · 100 级+） =====
  xixuegui: {
    id: "xixuegui",
    name: "吸血鬼",
    short: "吸血鬼·血/鬼魂",
    trait: "血最高·高鬼魂",
    strategy: "带驱鬼/高驱鬼宠或驱鬼卡克制，集中压血防复活。",
    kinds: ["big"],
    keywords: ["吸血鬼"],
    tone: "warn",
  },
  yeluosha: {
    id: "yeluosha",
    name: "夜罗刹",
    short: "夜罗刹·法抗",
    trait: "高法抗",
    strategy: "物理与固伤主力点杀，法系清小怪。",
    kinds: ["big"],
    keywords: ["夜罗刹"],
    tone: "info",
  },
  youling: {
    id: "youling",
    name: "幽灵",
    short: "幽灵·敏闪",
    trait: "高敏高闪·血少",
    strategy: "法术、固伤或必中技能输出，避免普通物理空刀。",
    kinds: ["big"],
    keywords: ["幽灵"],
    tone: "info",
  },
  guijiang: {
    id: "guijiang",
    name: "鬼将",
    short: "鬼将·攻鬼",
    trait: "高物理爆发·血少",
    strategy: "首回合优先点杀或控制；脆皮/残血注意防御保护。",
    kinds: ["big"],
    keywords: ["鬼将"],
    tone: "warn",
  },
  yanmoshen: {
    id: "yanmoshen",
    name: "炎魔神",
    short: "炎魔神·双抗",
    trait: "极致双抗·血最少",
    strategy: "靠固伤或“无心插柳”溅射快速清理，避免纯物法刮痧。",
    kinds: ["big"],
    keywords: ["炎魔神"],
    tone: "warn",
  },

  unknown: {
    id: "unknown",
    name: "未识别",
    short: "待辨主怪",
    trait: "切入战斗后看造型",
    strategy: "小鬼：马面物/牛头法/僵尸集火/野鬼固伤/骷髅法；大鬼：吸血鬼驱鬼/夜罗刹物/幽灵法/鬼将点杀/炎魔神固伤。",
    kinds: ["small", "big"],
    keywords: [],
    tone: "muted",
  },
};

export const GHOST_ARCHETYPE_LIST: GhostArchetypeMeta[] = Object.values(GHOST_ARCHETYPES);

export function isGhostArchetypeId(id: string): id is GhostArchetypeId {
  return id in GHOST_ARCHETYPES;
}

export function getArchetypesForKind(kind: GhostKind, includeUnknown = true): GhostArchetypeMeta[] {
  return GHOST_ARCHETYPE_LIST.filter(
    (g) => g.kinds.includes(kind) && (includeUnknown || g.id !== "unknown"),
  );
}

/** 快捷点选列表（省略泛化 variant，保留最常用的具体造型） */
export function getQuickPickArchetypes(kind: GhostKind): GhostArchetypeMeta[] {
  if (kind === "big") {
    return [
      GHOST_ARCHETYPES.xixuegui,
      GHOST_ARCHETYPES.yeluosha,
      GHOST_ARCHETYPES.youling,
      GHOST_ARCHETYPES.guijiang,
      GHOST_ARCHETYPES.yanmoshen,
    ];
  }
  return [
    GHOST_ARCHETYPES.mamian,
    GHOST_ARCHETYPES.niutou,
    GHOST_ARCHETYPES.jiangshi,
    GHOST_ARCHETYPES.yegui,
    GHOST_ARCHETYPES.kulou,
    GHOST_ARCHETYPES.variant_mamian,
    GHOST_ARCHETYPES.variant_jiangshi,
    GHOST_ARCHETYPES.variant_kulou,
  ];
}

export type ZhuaguiMapId =
  | CixinMapId
  | "pt"
  | "wzg"
  | "nec"
  | "tg"
  | "bjlz"
  | "qls"
  | "nwsj"
  | "hd1"
  | "dm3"
  | "wzs"
  | "byd";

export interface ZhuaguiMapLandmark {
  name: string;
  x: number;
  y: number;
  kind: "exit" | "flag" | "moon";
}

export interface ZhuaguiMapDef {
  id: ZhuaguiMapId;
  name: string;
  width: number;
  height: number;
  ghostKinds: readonly GhostKind[];
  hasFlag: boolean;
  moonRecommended: boolean;
  complexity: 1 | 2 | 3;
  baseTravelCost: number;
  routeHint: string;
  landmarks: readonly ZhuaguiMapLandmark[];
  /** 地图规范简称（OCR 错字另置于 zhuaguiOcr.ts 的 MAP_OCR_TYPOS） */
  aliases: readonly string[];
}

export const ZHUAGUI_MAPS: Record<ZhuaguiMapId, ZhuaguiMapDef> = {
  al: {
    id: "al",
    name: "傲来国",
    width: 224,
    height: 151,
    ghostKinds: ["small"],
    hasFlag: true,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 1,
    routeHint: "导标旗直达，场景开阔。",
    landmarks: [
      { name: "杂货店旗", x: 112, y: 80, kind: "flag" },
      { name: "花果山口", x: 205, y: 132, kind: "exit" },
      { name: "女儿村口", x: 14, y: 132, kind: "exit" },
    ],
    aliases: ["傲来"],
  },
  cs: {
    id: "cs",
    name: "长寿村",
    width: 160,
    height: 210,
    ghostKinds: ["small"],
    hasFlag: true,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 1,
    routeHint: "导标旗直达，树木房屋遮挡较多。",
    landmarks: [
      { name: "村长家", x: 108, y: 152, kind: "flag" },
      { name: "长寿郊外口", x: 80, y: 14, kind: "exit" },
      { name: "方寸山口", x: 132, y: 148, kind: "exit" },
    ],
    aliases: ["长寿"],
  },
  csjw: {
    id: "csjw",
    name: "长寿郊外",
    width: 192,
    height: 176,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "飞长寿村向下过图，或由境外右上进入。",
    landmarks: [
      { name: "长寿村口", x: 146, y: 158, kind: "exit" },
      { name: "境外入口", x: 16, y: 18, kind: "exit" },
    ],
    aliases: ["郊外"],
  },
  jy: {
    id: "jy",
    name: "建邺城",
    width: 288,
    height: 144,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "飞行符直达，开阔易找。",
    landmarks: [
      { name: "东海湾口", x: 268, y: 66, kind: "exit" },
      { name: "江南野外口", x: 18, y: 20, kind: "exit" },
    ],
    aliases: ["建邺"],
  },
  jnyw: {
    id: "jnyw",
    name: "江南野外",
    width: 160,
    height: 120,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 2,
    routeHint: "长安南门出或建邺左下过图。",
    landmarks: [
      { name: "长安口", x: 24, y: 100, kind: "exit" },
      { name: "建邺口", x: 145, y: 24, kind: "exit" },
    ],
    aliases: ["江南", "野外"],
  },
  dhw: {
    id: "dhw",
    name: "东海湾",
    width: 120,
    height: 120,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "傲来驿站或建邺右侧直达。",
    landmarks: [
      { name: "建邺口", x: 18, y: 58, kind: "exit" },
      { name: "傲来船夫", x: 96, y: 106, kind: "exit" },
    ],
    aliases: ["东海"],
  },
  gj: {
    id: "gj",
    name: "大唐国境",
    width: 352,
    height: 336,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 3,
    baseTravelCost: 3,
    routeHint: "面积大，建议从驿站/地府切入。",
    landmarks: [
      { name: "长安驿站口", x: 280, y: 280, kind: "exit" },
      { name: "地府入口", x: 48, y: 316, kind: "exit" },
      { name: "境外入口", x: 16, y: 168, kind: "exit" },
    ],
    aliases: ["国境"],
  },
  jw: {
    id: "jw",
    name: "大唐境外",
    width: 640,
    height: 120,
    ghostKinds: ["small", "big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "东西狭长，推荐五庄观口设月光。",
    landmarks: [
      { name: "国境入口", x: 620, y: 60, kind: "exit" },
      { name: "五庄观口", x: 350, y: 100, kind: "moon" },
      { name: "长寿郊外口", x: 120, y: 100, kind: "exit" },
    ],
    aliases: ["境外"],
  },
  xl: {
    id: "xl",
    name: "西梁女国",
    width: 164,
    height: 124,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "飞行符直达，地图紧凑规整。",
    landmarks: [{ name: "解阳山口", x: 148, y: 66, kind: "exit" }],
    aliases: ["西梁", "女国"],
  },
  bx: {
    id: "bx",
    name: "宝象国",
    width: 160,
    height: 120,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 2,
    routeHint: "飞行符直达，注意城墙拐角遮挡。",
    landmarks: [{ name: "碗子山口", x: 18, y: 60, kind: "exit" }],
    aliases: ["宝象"],
  },
  zz: {
    id: "zz",
    name: "朱紫国",
    width: 192,
    height: 120,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "飞行符直达，街道规整。",
    landmarks: [{ name: "麒麟山口", x: 18, y: 98, kind: "exit" }],
    aliases: ["朱紫"],
  },
  hgs: {
    id: "hgs",
    name: "花果山",
    width: 160,
    height: 120,
    ghostKinds: ["small", "big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "傲来旗飞右上出口过图，可与傲来顺路。",
    landmarks: [{ name: "傲来国口", x: 18, y: 20, kind: "exit" }],
    aliases: ["花果"],
  },
  pt: {
    id: "pt",
    name: "普陀山",
    width: 100,
    height: 80,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 3,
    routeHint: "大唐国境右下传送，地图小。",
    landmarks: [{ name: "传送入口", x: 16, y: 16, kind: "exit" }],
    aliases: ["普陀"],
  },
  wzg: {
    id: "wzg",
    name: "五庄观",
    width: 100,
    height: 75,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 4,
    routeHint: "大唐境外中部进入，地图不大。",
    landmarks: [{ name: "境外入口", x: 16, y: 14, kind: "exit" }],
    aliases: ["五庄"],
  },
  nec: {
    id: "nec",
    name: "女儿村",
    width: 130,
    height: 144,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "傲来国左上进入，可与傲来顺路。",
    landmarks: [{ name: "傲来国口", x: 112, y: 22, kind: "exit" }],
    aliases: ["女儿"],
  },
  tg: {
    id: "tg",
    name: "天宫",
    width: 240,
    height: 180,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "长寿郊外天将传送，推荐处刑台设月光。",
    landmarks: [
      { name: "南天门", x: 18, y: 24, kind: "exit" },
      { name: "处刑台月光", x: 140, y: 110, kind: "moon" },
    ],
    aliases: [],
  },
  bjlz: {
    id: "bjlz",
    name: "北俱芦洲",
    width: 228,
    height: 171,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 4,
    routeHint: "花果山/长安传送到达，雪地视野尚可。",
    landmarks: [
      { name: "传送点", x: 20, y: 20, kind: "exit" },
      { name: "传送女娲", x: 14, y: 156, kind: "exit" },
    ],
    aliases: ["北俱"],
  },
  qls: {
    id: "qls",
    name: "麒麟山",
    width: 192,
    height: 144,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "朱紫国左上出口直达。",
    landmarks: [{ name: "朱紫国口", x: 174, y: 22, kind: "exit" }],
    aliases: ["麒麟"],
  },
  nwsj: {
    id: "nwsj",
    name: "女娲神迹",
    width: 160,
    height: 120,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 5,
    routeHint: "需从北俱芦洲传送进入，全队须过女娲剧情。",
    landmarks: [{ name: "北俱传送", x: 22, y: 22, kind: "exit" }],
    aliases: ["女娲"],
  },
  hd1: {
    id: "hd1",
    name: "海底迷宫一层",
    width: 128,
    height: 96,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "迷宫不可飞行，地形绕路。",
    landmarks: [{ name: "入口", x: 18, y: 18, kind: "exit" }],
    aliases: ["海底迷宫", "海迷一层", "海底一层"],
  },
  dm3: {
    id: "dm3",
    name: "地狱迷宫三层",
    width: 128,
    height: 96,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 5,
    routeHint: "高频难飞迷宫，推荐月光绑定中心 (65, 55)。",
    landmarks: [{ name: "月光推荐", x: 65, y: 55, kind: "moon" }],
    aliases: ["地狱迷宫", "地迷三层", "地狱三层"],
  },
  wzs: {
    id: "wzs",
    name: "碗子山",
    width: 96,
    height: 192,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "宝象国(149,8)或境外驿站进入，山顶(63,173)通波月洞。",
    landmarks: [
      { name: "土地/无底洞", x: 28, y: 15, kind: "exit" },
      { name: "波月洞口", x: 63, y: 173, kind: "moon" },
    ],
    aliases: ["碗子"],
  },
  byd: {
    id: "byd",
    name: "波月洞",
    width: 80,
    height: 120,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 5,
    routeHint: "由碗子山山顶(63,173)进入，推荐门口设月光。",
    landmarks: [{ name: "洞口", x: 14, y: 93, kind: "exit" }],
    aliases: ["波月"],
  },
};

export const ZHUAGUI_MAP_LIST: ZhuaguiMapDef[] = Object.values(ZHUAGUI_MAPS);

export const SMALL_GHOST_MAPS: ZhuaguiMapDef[] = ZHUAGUI_MAP_LIST.filter((m) =>
  m.ghostKinds.includes("small"),
);

export const BIG_GHOST_MAPS: ZhuaguiMapDef[] = ZHUAGUI_MAP_LIST.filter((m) =>
  m.ghostKinds.includes("big"),
);

export const DEFAULT_FLAG_MAPS: ZhuaguiMapId[] = ["al", "cs"];
export const DEFAULT_MOON_MAPS: ZhuaguiMapId[] = ["dm3", "tg", "jw"];

/**
 * 进行中的抓鬼任务。
 * 不再维护或展示“是否开眼”文案：
 * - 初始接取坐标保存在 initialX / initialY，地图展示 ±50 范围框与点位；
 * - 同一任务（同图、同环且新坐标仍在 initial ±50 内）坐标更新时，自动切换为最新精确点位（coordRefined = true）。
 */
export interface GhostLoreEntry {
  name: string;
  kind: GhostKind;
  origin: string;
  summary: string;
}

/**
 * 任务栏常见鬼怪名号知识库（出处典故与说明；名号不直接绑定战斗造型，进战后按造型切打法）。
 */
export const GHOST_LORE_CATALOG: Record<string, GhostLoreEntry> = {
  浇虚鬼: { name: "浇虚鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "好说虚话、做作吹嘘之鬼；捉鬼随机 5 种造型之一，进战后看造型切打法。" },
  恶赖鬼: { name: "恶赖鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "撒泼耍赖、纠缠不休之鬼；进战后看造型切换物理/法术/固伤。" },
  急赖鬼: { name: "急赖鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "性急赖皮之鬼；进战后按实际造型应对。" },
  幽冥鬼: { name: "幽冥鬼", kind: "small", origin: "地府幽冥称谓", summary: "游荡阴间之幽魂；进战后按实际主怪造型点杀。" },
  温斯鬼: { name: "温斯鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "性情拖沓磨蹭之鬼；民间常与血厚僵尸联系，仍以进场造型为准。" },
  冒失鬼: { name: "冒失鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "鲁莽冲撞之鬼；与温斯鬼在原著中成对出现，进场看造型应对。" },
  丢谎鬼: { name: "丢谎鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "满口谎言之鬼；常被调侃身形滑溜，进战后看造型切换必中或法术。" },
  诓骗鬼: { name: "诓骗鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "惯于欺瞒狡诈之鬼；进战后按主怪造型应对。" },
  抠掏鬼: { name: "抠掏鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "小气算计、爱占便宜之鬼；进战后看造型切打法。" },
  撩桥鬼: { name: "撩桥鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "生事挑拨之鬼；进战后按主怪造型应对。" },
  邋遢鬼: { name: "邋遢鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "邋遢不修边幅之鬼；进战后看造型切打法。" },
  讨吃鬼: { name: "讨吃鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "乞讨贪食之鬼；进战后按主怪造型应对。" },
  叫街鬼: { name: "叫街鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "沿街喧闹之鬼；进战后按主怪造型应对。" },
  黑眼鬼: { name: "黑眼鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "贪婪眼红之鬼；进战后按主怪造型应对。" },
  醉死鬼: { name: "醉死鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "嗜酒醉亡之鬼；进战后按主怪造型应对。" },
  心病鬼: { name: "心病鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "心怀执念郁结之鬼；进战后按主怪造型应对。" },
  捣大鬼: { name: "捣大鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "虚张声势之鬼；进战后按主怪造型应对。" },
  寒碜鬼: { name: "寒碜鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "窘迫寒酸之鬼；进战后按主怪造型应对。" },
  轻薄鬼: { name: "轻薄鬼", kind: "small", origin: "《斩鬼传》鬼簿", summary: "浮躁轻佻之鬼；进战后按主怪造型应对。" },
  急急鬼: { name: "急急鬼", kind: "small", origin: "民间捉鬼称谓", summary: "急促催命之鬼；进战后按主怪造型应对。" },
  毒鬼王: { name: "毒鬼王", kind: "big", origin: "《地藏经》摄毒鬼王", summary: "出自《地藏菩萨本愿经》，司掌毒瘴；大鬼共吸血鬼/夜罗刹/幽灵/鬼将/炎魔神 5 种造型，进战后辨认。" },
  摄毒鬼王: { name: "摄毒鬼王", kind: "big", origin: "《地藏经》诸大鬼王", summary: "出自《地藏菩萨本愿经》，大鬼随机 5 种造型之一，进战后按实际造型应对。" },
  胎卵鬼王: { name: "胎卵鬼王", kind: "big", origin: "《地藏经》啖胎卵鬼王", summary: "出自《地藏菩萨本愿经》；大鬼共 5 种战斗造型，进战后看造型或自动识怪切换打法。" },
  血鬼王: { name: "血鬼王", kind: "big", origin: "《地藏经》啖血鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，注意吸血鬼带高鬼魂需驱鬼。" },
  行病鬼王: { name: "行病鬼王", kind: "big", origin: "《地藏经》诸大鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，进战后辨认。" },
  恶目鬼王: { name: "恶目鬼王", kind: "big", origin: "《地藏经》诸大鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，进战后辨认。" },
  精气鬼王: { name: "精气鬼王", kind: "big", origin: "《地藏经》啖精气鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，进战后辨认。" },
  主命鬼王: { name: "主命鬼王", kind: "big", origin: "《地藏经》诸大鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，进战后辨认。" },
  慈心鬼王: { name: "慈心鬼王", kind: "big", origin: "《地藏经》诸大鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，进战后辨认。" },
  福利鬼王: { name: "福利鬼王", kind: "big", origin: "《地藏经》诸大鬼王", summary: "出自《地藏菩萨本愿经》；大鬼随机 5 种造型之一，进战后辨认。" },
};

export function getGhostLore(ghostName: string | undefined, kind: GhostKind): GhostLoreEntry | null {
  if (!ghostName) return null;
  const clean = ghostName.trim();
  if (!clean) return null;
  if (GHOST_LORE_CATALOG[clean]) return GHOST_LORE_CATALOG[clean];
  return {
    name: clean,
    kind,
    origin: kind === "big" ? "黑无常 · 千年厉鬼" : "钟馗 · 捉鬼名号",
    summary:
      kind === "big"
        ? "大鬼名号不固定绑定造型（吸血鬼/夜罗刹/幽灵/鬼将/炎魔神），进战后识别造型切打法。"
        : "小鬼名号不固定绑定造型（马面/牛头/僵尸/野鬼/骷髅），进战后识别造型切打法。",
  };
}

export function computeNameArchetypeTendency(
  entries: readonly { ghostName?: string; archetype: GhostArchetypeId }[],
  ghostName?: string,
): { archetype: GhostArchetypeId; pct: number; samples: number } | null {
  if (!ghostName) return null;
  const matched = entries.filter((e) => e.ghostName === ghostName && e.archetype !== "unknown");
  if (matched.length < 5) return null;
  const counts = new Map<GhostArchetypeId, number>();
  for (const m of matched) counts.set(m.archetype, (counts.get(m.archetype) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top) return null;
  const pct = Math.round((top[1] / matched.length) * 100);
  return pct >= 80 ? { archetype: top[0], pct, samples: matched.length } : null;
}

export interface ActiveGhostTask {
  kind: GhostKind;
  mapId: ZhuaguiMapId;
  x: number;
  y: number;
  initialX: number;
  initialY: number;
  coordRefined: boolean;
  /** OCR 原文坐标语义：range=附近，exact=处，unknown=未识别出后缀（待核） */
  coordPrecision?: "range" | "exact" | "unknown";
  archetype: GhostArchetypeId;
  /** 完整任务名号（如：巳时二刻浇虚鬼、未时三刻胎卵鬼王） */
  ghostTitle?: string;
  /** 去掉时辰刻数后的主怪名号（如：浇虚鬼、胎卵鬼王） */
  ghostName?: string;
  /** 时辰刻数前缀（如：巳时二刻） */
  timePrefix?: string;
  round: number | null;
  acceptedAt: number;
  source: "manual" | "ocr" | "ai";
  rawText?: string;
  /** 连续实时捕获来源令牌（epoch:panelKey），防止跨窗口/重启抓到同环递增误确认为已完成 */
  captureToken?: string;
}

export interface SearchBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  areaRatio: number;
  isEdgeClipped: boolean;
}

export const GHOST_OFFSET_RADIUS = 50;

export function computeSearchBox(map: ZhuaguiMapDef, x: number, y: number): SearchBox {
  const minX = Math.max(0, Math.round(x - GHOST_OFFSET_RADIUS));
  const maxX = Math.min(map.width, Math.round(x + GHOST_OFFSET_RADIUS));
  const minY = Math.max(0, Math.round(y - GHOST_OFFSET_RADIUS));
  const maxY = Math.min(map.height, Math.round(y + GHOST_OFFSET_RADIUS));
  const fullArea = (GHOST_OFFSET_RADIUS * 2) ** 2;
  const actualArea = Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
  const areaRatio = Math.min(1, actualArea / fullArea);
  const isEdgeClipped = areaRatio < 0.85 || x < GHOST_OFFSET_RADIUS || y < GHOST_OFFSET_RADIUS;
  return { minX, maxX, minY, maxY, areaRatio, isEdgeClipped };
}

/**
 * 判断新坐标是否仍属于同一只鬼（依据 ±50 几何不变量）。
 * 同图且环数不冲突、且 |Δx|<=50 与 |Δy|<=50 才视为同一任务。
 */
export function isSameGhostInstance(
  prev: ActiveGhostTask | null,
  next: { mapId: ZhuaguiMapId; x: number; y: number; round: number | null; ghostTitle?: string; ghostName?: string },
): boolean {
  if (!prev) return false;
  if (prev.mapId !== next.mapId) return false;
  if (prev.round !== null && next.round !== null && prev.round !== next.round) return false;
  // 若两边均识别出主怪名号，以去掉时辰前缀的 ghostName 为准（避免前缀缺失或单帧抖动误拆分）
  if (prev.ghostName && next.ghostName) {
    if (prev.ghostName !== next.ghostName) return false;
  } else if (prev.ghostTitle && next.ghostTitle && prev.ghostTitle !== next.ghostTitle) {
    return false;
  }
  return (
    Math.abs(next.x - prev.initialX) <= GHOST_OFFSET_RADIUS &&
    Math.abs(next.y - prev.initialY) <= GHOST_OFFSET_RADIUS
  );
}

/**
 * 合并新识别或手工输入的任务状态，返回 null 表示无变化无需刷新。
 * - 自动源（ocr / ai）不会覆盖用户手工锁定后的同一只鬼（包括手工修正的坐标与主怪）；
 *   新任务到来（换图 / 环数冲突 / 超出 ±50 / 名号变化）会自动解除锁定。
 */
export function mergeGhostTaskUpdate(
  prev: ActiveGhostTask | null,
  incoming: {
    kind: GhostKind;
    mapId: ZhuaguiMapId;
    x: number;
    y: number;
    round: number | null;
    archetype: GhostArchetypeId;
    ghostTitle?: string;
    ghostName?: string;
    timePrefix?: string;
    source: "manual" | "ocr" | "ai";
    rawText?: string;
    coordRefined?: boolean;
    coordPrecision?: "range" | "exact" | "unknown";
    captureToken?: string;
  },
  now = Date.now(),
): ActiveGhostTask | null {
  const isManual = incoming.source === "manual";
  const same = isSameGhostInstance(prev, incoming);
  const precisionToRefined = (p?: "range" | "exact" | "unknown"): boolean | undefined =>
    p === "exact" ? true : p === "range" ? false : undefined;
  const incomingPrecision: "range" | "exact" | "unknown" =
    isManual && incoming.coordRefined !== undefined
      ? incoming.coordRefined
        ? "exact"
        : "range"
      : (incoming.coordPrecision ?? "unknown");

  if (!isManual && prev?.source === "manual" && same) {
    // 同一只鬼若已手工锁定，仅在主怪未知/环数缺失/名号缺失且新识别补全时填入，绝不覆盖手工坐标与已选主怪
    const canFillArch = prev.archetype === "unknown" && incoming.archetype !== "unknown";
    const canFillRound = prev.round === null && incoming.round !== null;
    const canFillTitle = !prev.ghostTitle && Boolean(incoming.ghostTitle);
    const nextToken = incoming.captureToken ?? prev.captureToken;
    if (!canFillArch && !canFillRound && !canFillTitle && nextToken === prev.captureToken) return null;
    return {
      ...prev,
      archetype: canFillArch ? incoming.archetype : prev.archetype,
      round: canFillRound ? incoming.round : prev.round,
      ghostTitle: prev.ghostTitle ?? incoming.ghostTitle,
      ghostName: prev.ghostName ?? incoming.ghostName,
      timePrefix: prev.timePrefix ?? incoming.timePrefix,
      captureToken: nextToken,
    };
  }

  if (!same || !prev) {
    const initialRefined =
      incoming.coordRefined !== undefined
        ? incoming.coordRefined
        : precisionToRefined(incomingPrecision) ?? false;
    const initialPrecision: "range" | "exact" | "unknown" =
      isManual || incoming.coordRefined !== undefined
        ? initialRefined
          ? "exact"
          : "range"
        : incomingPrecision;
    return {
      kind: incoming.kind,
      mapId: incoming.mapId,
      x: incoming.x,
      y: incoming.y,
      initialX: incoming.x,
      initialY: incoming.y,
      coordRefined: initialRefined,
      coordPrecision: initialPrecision,
      archetype: incoming.archetype,
      ghostTitle: incoming.ghostTitle,
      ghostName: incoming.ghostName,
      timePrefix: incoming.timePrefix,
      round: incoming.round,
      acceptedAt: now,
      source: incoming.source,
      rawText: incoming.rawText,
      captureToken: isManual ? undefined : incoming.captureToken,
    };
  }

  const coordsChanged = incoming.x !== prev.x || incoming.y !== prev.y;
  const explicitFromText = !isManual ? precisionToRefined(incomingPrecision) : undefined;
  // 坐标发生偏移且新文本或 AI 未给出明确「处 / 附近」精度时，禁止沿用旧的精确点位标志
  const coordRefined =
    isManual && incoming.coordRefined !== undefined
      ? incoming.coordRefined
      : explicitFromText !== undefined
        ? explicitFromText
        : !isManual && coordsChanged && incomingPrecision === "unknown"
          ? false
          : prev.coordRefined;
  const coordPrecision: "range" | "exact" | "unknown" = incomingPrecision;
  const archetype = isManual
    ? incoming.archetype
    : incoming.archetype !== "unknown"
      ? incoming.archetype
      : prev.archetype;
  const round = incoming.round ?? prev.round;
  const ghostTitle = incoming.ghostTitle ?? prev.ghostTitle;
  const ghostName = incoming.ghostName ?? prev.ghostName;
  const timePrefix = incoming.timePrefix ?? prev.timePrefix;
  // 手工修正坐标时以手工坐标作为新锚点，避免旧 OCR 帧立刻判定为偏移并回盖
  const initialX = isManual ? incoming.x : prev.initialX;
  const initialY = isManual ? incoming.y : prev.initialY;
  const nextCaptureToken = isManual ? undefined : (incoming.captureToken ?? prev.captureToken);

  if (
    prev.x === incoming.x &&
    prev.y === incoming.y &&
    prev.initialX === initialX &&
    prev.initialY === initialY &&
    prev.coordRefined === coordRefined &&
    prev.coordPrecision === coordPrecision &&
    prev.archetype === archetype &&
    prev.round === round &&
    prev.ghostTitle === ghostTitle &&
    prev.ghostName === ghostName &&
    prev.captureToken === nextCaptureToken &&
    (!isManual || prev.source === "manual")
  ) {
    return null;
  }

  return {
    ...prev,
    x: incoming.x,
    y: incoming.y,
    initialX,
    initialY,
    coordRefined,
    coordPrecision,
    archetype,
    ghostTitle,
    ghostName,
    timePrefix,
    round,
    source: isManual ? "manual" : incoming.source,
    rawText: incoming.rawText ?? prev.rawText,
    captureToken: nextCaptureToken,
  };
}

/** 生成简洁寻路/范围提示文案 */
export function getCoordAdvice(task: ActiveGhostTask): string {
  const map = ZHUAGUI_MAPS[task.mapId];
  if (task.coordRefined) {
    return "坐标已标定为精确点位，按图钉前往即可。";
  }
  const box = computeSearchBox(map, task.x, task.y);
  const pct = Math.round(box.areaRatio * 100);
  if (box.areaRatio <= 0.65) {
    return `靠边参考框：±50 矩形裁剪后占完整框 ${pct}%（非概率）。`;
  }
  if (map.complexity === 3) {
    return `大地图参考框（±50 矩形裁剪后约 ${pct}%）。`;
  }
  return `当前为 ±50 矩形参考框（约 ${pct}%）。`;
}

export interface RankedGhostTask {
  task: ActiveGhostTask;
  rank: 1 | 2;
  score: number;
  reason: string;
}

const SYNERGY_PAIRS: readonly (readonly [ZhuaguiMapId, ZhuaguiMapId, string])[] = [
  ["al", "hgs", "顺路去花果山"],
  ["al", "nec", "顺路去女儿村"],
  ["cs", "csjw", "顺路去长寿郊外"],
  ["csjw", "tg", "可顺路天将进天宫"],
  ["zz", "qls", "顺路去麒麟山"],
  ["bjlz", "nwsj", "可顺路进女娲神迹"],
  ["gj", "jw", "可顺路进大唐境外"],
  ["jw", "wzg", "顺路去五庄观"],
  ["bx", "wzs", "顺路去碗子山"],
  ["wzs", "byd", "顺路进波月洞"],
];

function scoreTask(
  task: ActiveGhostTask,
  moonMaps: readonly ZhuaguiMapId[],
  flagMaps: readonly ZhuaguiMapId[],
): { score: number; tags: string[] } {
  const map = ZHUAGUI_MAPS[task.mapId];
  const hasFlag = flagMaps.includes(task.mapId);
  const hasMoon = moonMaps.includes(task.mapId);
  let score = 100;
  const tags: string[] = [];

  const travelCost = hasFlag || hasMoon ? 1 : map.baseTravelCost;
  score -= travelCost * 10;
  if (hasFlag) tags.push("已配导标旗");
  else if (hasMoon) tags.push("已配月光");

  if (task.coordRefined) {
    score += 20;
    tags.push("精确点位");
  } else {
    const box = computeSearchBox(map, task.x, task.y);
    if (box.areaRatio <= 0.65) {
      score += 12;
      tags.push("靠边参考框");
    } else if (map.complexity === 3) {
      score -= 8;
    }
  }

  if (GHOST_ARCHETYPES[task.archetype]?.isVariant) {
    score += 18;
    tags.push("变异优先");
  } else if (task.round !== null && task.round >= 10) {
    score += 6;
    tags.push("第10环");
  }

  return { score, tags };
}

export function rankGhostTasks(
  small: ActiveGhostTask | null,
  big: ActiveGhostTask | null,
  moonMaps: readonly ZhuaguiMapId[] = DEFAULT_MOON_MAPS,
  flagMaps: readonly ZhuaguiMapId[] = DEFAULT_FLAG_MAPS,
): RankedGhostTask[] {
  const list = [small, big].filter((t): t is ActiveGhostTask => t !== null);
  if (list.length === 0) return [];
  if (list.length === 1) {
    const only = list[0];
    const { score, tags } = scoreTask(only, moonMaps, flagMaps);
    return [{ task: only, rank: 1, score, reason: tags.join(" + ") || "按预设估算" }];
  }

  const sInfo = scoreTask(list[0], moonMaps, flagMaps);
  const bInfo = scoreTask(list[1], moonMaps, flagMaps);

  for (const [from, to, label] of SYNERGY_PAIRS) {
    if (list[0].mapId === from && list[1].mapId === to) {
      sInfo.score += 16;
      sInfo.tags.unshift(label);
    } else if (list[1].mapId === from && list[0].mapId === to) {
      bInfo.score += 16;
      bInfo.tags.unshift(label);
    }
  }

  const pairs = [
    { task: list[0], score: sInfo.score, tags: sInfo.tags },
    { task: list[1], score: bInfo.score, tags: bInfo.tags },
  ].sort((a, b) => b.score - a.score);

  return [
    {
      task: pairs[0].task,
      rank: 1,
      score: pairs[0].score,
      reason: pairs[0].tags.slice(0, 2).join(" + ") || "按配置优先前往",
    },
    {
      task: pairs[1].task,
      rank: 2,
      score: pairs[1].score,
      reason: pairs[1].tags.slice(0, 2).join(" + ") || "按配置其次前往",
    },
  ];
}
