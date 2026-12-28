import type { MapId as CixinMapId } from "./cixinData";

export type GhostKind = "small" | "big";

export type GhostArchetypeId = "mamian" | "niutou" | "jiangshi" | "yegui" | "kulou" | "variant" | "unknown";

export interface GhostArchetypeMeta {
  id: GhostArchetypeId;
  name: string;
  short: string;
  trait: string;
  strategy: string;
  /** 关键词匹配（任务栏文本出现任意关键词即命中） */
  keywords: readonly string[];
  tone: "warn" | "info" | "accent" | "muted";
}

export const GHOST_ARCHETYPES: Record<GhostArchetypeId, GhostArchetypeMeta> = {
  mamian: {
    id: "mamian",
    name: "马面",
    short: "马面·高法抗",
    trait: "高法抗",
    strategy: "物理系与攻宠点杀主怪，法系清小怪或防御。",
    keywords: ["马面", "马"],
    tone: "info",
  },
  niutou: {
    id: "niutou",
    name: "牛头",
    short: "牛头·高物抗",
    trait: "高物抗",
    strategy: "法系与须弥法宠轰炸主怪，物理清小怪或防御。",
    keywords: ["牛头", "牛"],
    tone: "info",
  },
  jiangshi: {
    id: "jiangshi",
    name: "僵尸",
    short: "僵尸·血鬼",
    trait: "血量极厚",
    strategy: "全队集火压血；天宫五雷轰顶按百分比扣血最快。",
    keywords: ["僵尸", "僵"],
    tone: "warn",
  },
  yegui: {
    id: "yegui",
    name: "野鬼",
    short: "野鬼·双抗",
    trait: "高物法双抗",
    strategy: "优先固定伤害（普陀/地府/女儿）或溅射快速清理。",
    keywords: ["野鬼"],
    tone: "warn",
  },
  kulou: {
    id: "kulou",
    name: "骷髅怪",
    short: "骷髅·高闪",
    trait: "物理闪避极高",
    strategy: "法术 100% 命中不受闪避；物理改用必中技能（横扫/裂石）。",
    keywords: ["骷髅", "骷髅怪"],
    tone: "info",
  },
  variant: {
    id: "variant",
    name: "变异鬼",
    short: "⚠ 变异鬼",
    trait: "特殊机制·高奖励",
    strategy: "第 8~10 环留意变异马面/僵尸，按主怪提示操作，切勿盲挂。",
    keywords: ["变异"],
    tone: "accent",
  },
  unknown: {
    id: "unknown",
    name: "未识别",
    short: "待辨鬼种",
    trait: "切入战斗前观察主怪造型",
    strategy: "马面攻宠杀、牛头法宠轰、僵尸集火、野鬼固伤、骷髅法术。",
    keywords: [],
    tone: "muted",
  },
};

export const GHOST_ARCHETYPE_LIST: GhostArchetypeMeta[] = [
  GHOST_ARCHETYPES.mamian,
  GHOST_ARCHETYPES.niutou,
  GHOST_ARCHETYPES.jiangshi,
  GHOST_ARCHETYPES.yegui,
  GHOST_ARCHETYPES.kulou,
  GHOST_ARCHETYPES.variant,
  GHOST_ARCHETYPES.unknown,
];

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
  | "dm3";

export interface ZhuaguiMapLandmark {
  name: string;
  x: number;
  y: number;
  kind: "exit" | "flag" | "moon";
}

export type ZhuaguiMapAssetId = CixinMapId | "dm3";

export interface ZhuaguiMapDef {
  id: ZhuaguiMapId;
  name: string;
  width: number;
  height: number;
  /** 复用现有 cixin 底图或抓鬼补充底图的 ID；缺失高清图时为 null */
  assetId: ZhuaguiMapAssetId | null;
  ghostKinds: readonly GhostKind[];
  /** 导标旗是否可直达 */
  hasFlag: boolean;
  /** 是否推荐月光宝匣定位（大鬼高频/难飞图） */
  moonRecommended: boolean;
  /** 地形复杂度：1 开阔、2 中等、3 遮挡多或不可飞行迷宫 */
  complexity: 1 | 2 | 3;
  /** 默认到达成本分（越小越近） */
  baseTravelCost: number;
  /** 常用传送/入口提示 */
  routeHint: string;
  landmarks: readonly ZhuaguiMapLandmark[];
  aliases: readonly string[];
  sourceNote?: string;
}

/**
 * 抓鬼常用地图池。
 * 已有 12 张高清底图直接复用 src/components/maps/；
 * 其余场景暂用坐标网格示意，待后续从 https://175lg.com/ 补齐底图。
 */
export const ZHUAGUI_MAPS: Record<ZhuaguiMapId, ZhuaguiMapDef> = {
  al: {
    id: "al",
    name: "傲来国",
    width: 224,
    height: 151,
    assetId: "al",
    ghostKinds: ["small"],
    hasFlag: true,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 1,
    routeHint: "导标旗直达，场景开阔，优先免眼扫图。",
    landmarks: [
      { name: "杂货店旗", x: 112, y: 80, kind: "flag" },
      { name: "花果山口", x: 205, y: 132, kind: "exit" },
      { name: "女儿村口", x: 14, y: 132, kind: "exit" },
    ],
    aliases: ["傲来", "傲来圃"],
  },
  cs: {
    id: "cs",
    name: "长寿村",
    width: 160,
    height: 210,
    assetId: "cs",
    ghostKinds: ["small"],
    hasFlag: true,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 1,
    routeHint: "导标旗直达；树木房屋遮挡较多，找超 10 秒建议开眼。",
    landmarks: [
      { name: "村长家", x: 108, y: 152, kind: "flag" },
      { name: "长寿郊外口", x: 80, y: 14, kind: "exit" },
      { name: "方寸山口", x: 132, y: 148, kind: "exit" },
    ],
    aliases: ["长寿", "长寿林"],
  },
  csjw: {
    id: "csjw",
    name: "长寿郊外",
    width: 192,
    height: 176,
    assetId: "csjw",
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
    aliases: ["郊外", "长寿交外"],
  },
  jy: {
    id: "jy",
    name: "建邺城",
    width: 288,
    height: 144,
    assetId: "jy",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "长安驿站→东海湾或直接飞行符直达，开阔易找。",
    landmarks: [
      { name: "东海湾口", x: 268, y: 66, kind: "exit" },
      { name: "江南野外口", x: 18, y: 20, kind: "exit" },
    ],
    aliases: ["建邺", "建业城"],
  },
  jnyw: {
    id: "jnyw",
    name: "江南野外",
    width: 160,
    height: 120,
    assetId: "jnyw",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 2,
    routeHint: "长安南门出或建邺左下过图，注意右下树林遮挡。",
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
    assetId: "dhw",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "傲来驿站或建邺右侧直达，面积小免眼友好。",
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
    assetId: "gj",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 3,
    baseTravelCost: 3,
    routeHint: "面积很大！除靠边外建议优先配合天眼或从驿站/地府切入。",
    landmarks: [
      { name: "长安驿站口", x: 280, y: 280, kind: "exit" },
      { name: "地府入口", x: 48, y: 316, kind: "exit" },
      { name: "境外入口", x: 16, y: 168, kind: "exit" },
    ],
    aliases: ["国境", "大唐国竟"],
  },
  jw: {
    id: "jw",
    name: "大唐境外",
    width: 640,
    height: 120,
    assetId: "jw",
    ghostKinds: ["small", "big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "东西极狭长，推荐五庄观/波月洞口设月光，中远端建议直接开眼。",
    landmarks: [
      { name: "国境入口", x: 620, y: 60, kind: "exit" },
      { name: "五庄观口", x: 350, y: 100, kind: "moon" },
      { name: "长寿郊外口", x: 120, y: 100, kind: "exit" },
    ],
    aliases: ["境外", "大唐竟外"],
  },
  xl: {
    id: "xl",
    name: "西梁女国",
    width: 164,
    height: 124,
    assetId: "xl",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "飞行符直达，地图紧凑规整，通常免眼即可扫到。",
    landmarks: [{ name: "解阳山口", x: 148, y: 66, kind: "exit" }],
    aliases: ["西梁", "女国"],
  },
  bx: {
    id: "bx",
    name: "宝象国",
    width: 160,
    height: 120,
    assetId: "bx",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 2,
    routeHint: "飞行符直达，城墙建筑拐角遮挡较多。",
    landmarks: [{ name: "碗子山口", x: 18, y: 60, kind: "exit" }],
    aliases: ["宝象", "宝橡国"],
  },
  zz: {
    id: "zz",
    name: "朱紫国",
    width: 192,
    height: 120,
    assetId: "zz",
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 2,
    routeHint: "飞行符直达，街道规整，性价比高。",
    landmarks: [{ name: "麒麟山口", x: 18, y: 98, kind: "exit" }],
    aliases: ["朱紫", "朱子国"],
  },
  hgs: {
    id: "hgs",
    name: "花果山",
    width: 160,
    height: 120,
    assetId: "hgs",
    ghostKinds: ["small", "big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "傲来旗飞右上出口过图；若同时有傲来小鬼可顺路先抓傲来。",
    landmarks: [{ name: "傲来国口", x: 18, y: 20, kind: "exit" }],
    aliases: ["花果"],
  },
  pt: {
    id: "pt",
    name: "普陀山",
    width: 100,
    height: 80,
    assetId: null,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 3,
    routeHint: "大唐国境右下传传送；地图小，通常免眼。",
    landmarks: [{ name: "传送入口", x: 16, y: 16, kind: "exit" }],
    aliases: ["普陀"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  wzg: {
    id: "wzg",
    name: "五庄观",
    width: 100,
    height: 75,
    assetId: null,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 1,
    baseTravelCost: 4,
    routeHint: "大唐境外中部进入；地图不大，可免眼。",
    landmarks: [{ name: "境外入口", x: 16, y: 14, kind: "exit" }],
    aliases: ["五庄"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  nec: {
    id: "nec",
    name: "女儿村",
    width: 130,
    height: 144,
    assetId: null,
    ghostKinds: ["small"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "傲来国左上进入；与傲来小鬼同方向时顺路抓。",
    landmarks: [{ name: "傲来国口", x: 112, y: 22, kind: "exit" }],
    aliases: ["女儿"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  tg: {
    id: "tg",
    name: "天宫",
    width: 240,
    height: 180,
    assetId: null,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "长寿郊外天将传送；地图宽广，推荐处刑台设月光。",
    landmarks: [
      { name: "南天门", x: 18, y: 24, kind: "exit" },
      { name: "处刑台月光", x: 140, y: 110, kind: "moon" },
    ],
    aliases: ["天官"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  bjlz: {
    id: "bjlz",
    name: "北俱芦洲",
    width: 228,
    height: 171,
    assetId: null,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 4,
    routeHint: "花果山/长安传送到达，雪地视野尚可但面积较大。",
    landmarks: [
      { name: "传送点", x: 20, y: 20, kind: "exit" },
      { name: "女娲入口", x: 196, y: 148, kind: "exit" },
    ],
    aliases: ["北俱", "北惧芦洲", "北俱卢洲"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  qls: {
    id: "qls",
    name: "麒麟山",
    width: 192,
    height: 144,
    assetId: null,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 2,
    baseTravelCost: 3,
    routeHint: "朱紫国左上出口直达，地形高低起伏。",
    landmarks: [{ name: "朱紫国口", x: 174, y: 22, kind: "exit" }],
    aliases: ["麒麟"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  nwsj: {
    id: "nwsj",
    name: "女娲神迹",
    width: 160,
    height: 120,
    assetId: null,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 5,
    routeHint: "需从北俱芦洲传送女娲进入，路远建议月光或直接开眼。",
    landmarks: [{ name: "北俱传送", x: 22, y: 22, kind: "exit" }],
    aliases: ["女娲", "女蛙神迹"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  hd1: {
    id: "hd1",
    name: "海底迷宫一层",
    width: 128,
    height: 96,
    assetId: null,
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: false,
    complexity: 3,
    baseTravelCost: 4,
    routeHint: "迷宫不可飞行，地形绕路，建议开眼避免瞎转。",
    landmarks: [{ name: "入口", x: 18, y: 18, kind: "exit" }],
    aliases: ["海底迷宫", "海迷一层", "海底一层"],
    sourceNote: "高清底图待从 175lg.com 同步",
  },
  dm3: {
    id: "dm3",
    name: "地狱迷宫三层",
    width: 128,
    height: 96,
    assetId: "dm3",
    ghostKinds: ["big"],
    hasFlag: false,
    moonRecommended: true,
    complexity: 3,
    baseTravelCost: 5,
    routeHint: "高频难飞迷宫！强烈建议绑定月光宝匣在中心 (65, 55)。",
    landmarks: [{ name: "月光推荐", x: 65, y: 55, kind: "moon" }],
    aliases: ["地狱迷宫", "地迷三层", "地狱三层", "地狱迷言三层"],
  },
};

export const ZHUAGUI_MAP_LIST: ZhuaguiMapDef[] = Object.values(ZHUAGUI_MAPS);

export const SMALL_GHOST_MAPS: ZhuaguiMapDef[] = ZHUAGUI_MAP_LIST.filter((m) =>
  m.ghostKinds.includes("small"),
);

export const BIG_GHOST_MAPS: ZhuaguiMapDef[] = ZHUAGUI_MAP_LIST.filter((m) =>
  m.ghostKinds.includes("big"),
);

export const DEFAULT_MOON_MAPS: ZhuaguiMapId[] = ["dm3", "tg", "jw"];

export interface ActiveGhostTask {
  kind: GhostKind;
  mapId: ZhuaguiMapId;
  x: number;
  y: number;
  /** 是否已使用天眼通符精确定位 */
  usedEye: boolean;
  /** 鬼种 */
  archetype: GhostArchetypeId;
  /** 任务环数 1..10 */
  round: number;
  /** 接取时间戳（ms） */
  acceptedAt: number;
  /** 原始提示坐标（用于天眼升级后保留追溯与统计） */
  hintX?: number;
  hintY?: number;
  /** 数据来源 */
  source: "manual" | "ocr" | "ai";
  /** OCR 原文（便于调试与校准） */
  rawText?: string;
}

export interface SearchBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 相对完整 100×100 搜索框的占比（0~1） */
  areaRatio: number;
  /** 是否因靠近地图边界而显著缩小搜索面积 */
  isEdgeClipped: boolean;
}

export const GHOST_OFFSET_RADIUS = 50;

/**
 * 计算提示坐标 (x, y) ±50 并按地图真实边界裁剪后的有效搜索框。
 */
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

/** 生成免眼 / 开眼建议文案 */
export function getEyeAdvice(task: ActiveGhostTask): string {
  const map = ZHUAGUI_MAPS[task.mapId];
  if (task.usedEye) {
    return "已开眼精确定位，按图钉直奔即可。";
  }
  const box = computeSearchBox(map, task.x, task.y);
  const pct = Math.round(box.areaRatio * 100);
  if (box.areaRatio <= 0.65) {
    return `靠边免眼：有效范围仅约 ${pct}%，建议先目测扫一眼。`;
  }
  if (map.complexity === 3) {
    return `地形复杂/面积大（约 ${pct}%），若 10 秒未见建议直接开眼止损。`;
  }
  if (box.isEdgeClipped) {
    return `局部靠边（约 ${pct}%），可先扫边缘，找不到再补眼。`;
  }
  return `标准 ±50 范围，开阔图可先扫一圈，遮挡处直接开眼。`;
}

export interface RankedGhostTask {
  task: ActiveGhostTask;
  rank: 1 | 2;
  score: number;
  reason: string;
}

/** 顺路组合表：A 与 B 同向或相邻时加分 */
const SYNERGY_PAIRS: readonly (readonly [ZhuaguiMapId, ZhuaguiMapId, string])[] = [
  ["al", "hgs", "顺路去花果山"],
  ["al", "nec", "顺路去女儿村"],
  ["cs", "csjw", "顺路去长寿郊外"],
  ["csjw", "tg", "可顺路天将进天宫"],
  ["zz", "qls", "顺路去麒麟山"],
  ["bjlz", "nwsj", "可顺路进女娲神迹"],
  ["gj", "jw", "可顺路进大唐境外"],
  ["jw", "wzg", "顺路去五庄观"],
];

function scoreTask(task: ActiveGhostTask, moonMaps: readonly ZhuaguiMapId[]): { score: number; tags: string[] } {
  const map = ZHUAGUI_MAPS[task.mapId];
  const hasMoon = moonMaps.includes(task.mapId);
  let score = 100;
  const tags: string[] = [];

  // 1. 到达成本
  const travelCost = hasMoon ? 1 : map.baseTravelCost;
  score -= travelCost * 10;
  if (map.hasFlag) tags.push("导标旗直达");
  else if (hasMoon) tags.push("月光直达");

  // 2. 已开眼加分
  if (task.usedEye) {
    score += 22;
    tags.push("已开眼");
  } else {
    const box = computeSearchBox(map, task.x, task.y);
    if (box.areaRatio <= 0.65) {
      score += 12;
      tags.push("靠边免眼");
    } else if (map.complexity === 3) {
      score -= 8;
    }
  }

  // 3. 变异/第10环优先提醒
  if (task.archetype === "variant") {
    score += 18;
    tags.push("变异优先");
  } else if (task.round >= 10) {
    score += 6;
    tags.push("第10环");
  }

  return { score, tags };
}

/**
 * 返回按“推荐先抓”排序后的任务列表（1 个或 2 个）。
 * 单任务时原样返回 rank: 1；双任务时综合直达成本、已开眼、顺路、靠边面积与变异优先级。
 */
export function rankGhostTasks(
  small: ActiveGhostTask | null,
  big: ActiveGhostTask | null,
  moonMaps: readonly ZhuaguiMapId[] = DEFAULT_MOON_MAPS,
): RankedGhostTask[] {
  const list = [small, big].filter((t): t is ActiveGhostTask => t !== null);
  if (list.length === 0) return [];
  if (list.length === 1) {
    const only = list[0];
    const { score, tags } = scoreTask(only, moonMaps);
    return [{ task: only, rank: 1, score, reason: tags.join(" + ") || "当前唯一任务" }];
  }

  const sInfo = scoreTask(list[0], moonMaps);
  const bInfo = scoreTask(list[1], moonMaps);

  // 检查顺路加成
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
      reason: pairs[0].tags.slice(0, 2).join(" + ") || "综合距离更近",
    },
    {
      task: pairs[1].task,
      rank: 2,
      score: pairs[1].score,
      reason: pairs[1].tags.slice(0, 2).join(" + ") || "其次前往",
    },
  ];
}
