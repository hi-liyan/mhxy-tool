import { ZHUAGUI_MAPS, type ZhuaguiMapId } from "./zhuaguiData";
import type { ExtraMapId } from "./mapCatalog";

export type XiangyaoMonsterId = "qiaozhi" | "mihuan" | "qieruo" | "mengyan" | "unknown";

export type XiangyaoActionKind =
  | "direct_battle"
  | "spam_click"
  | "use_zhaohuntie"
  | "use_guchong"
  | "qiaozhi_stage1"
  | "qiaozhi_stage2";

export type XiangyaoMapId = ZhuaguiMapId | ExtraMapId;

export interface XiangyaoMonsterMeta {
  id: XiangyaoMonsterId;
  name: string;
  short: string;
  trait: string;
  strategy: string;
  /** 常见 OCR 识别错字（供解析器容错） */
  typos: readonly string[];
  /** 浮窗色系标识 */
  tone: "warn" | "info" | "accent" | "muted";
}

export const XIANGYAO_MONSTERS: Record<XiangyaoMonsterId, XiangyaoMonsterMeta> = {
  qiaozhi: {
    id: "qiaozhi",
    name: "巧智魔",
    short: "巧智魔",
    trait: "两场战斗",
    strategy: "第一场主怪首回合招分身并防御、次回合逃跑，清小怪即可；第二场前往新坐标直接群秒。",
    typos: ["巧知魔", "巧智莫", "朽智魔", "巧智鬼", "考智魔"],
    tone: "warn",
  },
  mihuan: {
    id: "mihuan",
    name: "迷幻妖",
    short: "迷幻妖",
    trait: "传送 / 蛊虫",
    strategy: "无道具分支点击会被随机传送，靠近后 Alt+A 连点有机会原地强切；蛊虫分支到坐标后右键使用逐妖蛊虫。",
    typos: ["迷幼妖", "迷幻好", "送幻妖", "弥幻妖", "迷患妖"],
    tone: "accent",
  },
  qieruo: {
    id: "qieruo",
    name: "怯弱妖",
    short: "怯弱妖",
    trait: "逃跑移位",
    strategy: "点击会逃往同场景其他坐标，自动寻路靠近瞬间 Alt+A 强切。主怪天宫法躲，小怪大唐首回合横扫。",
    typos: ["怯弓妖", "怪弱妖", "怯弱好", "法弱妖", "怯弱鬼"],
    tone: "info",
  },
  mengyan: {
    id: "mengyan",
    name: "梦魇魔",
    short: "梦魇魔",
    trait: "招魂贴 / 直战",
    strategy: "招魂贴分支到坐标右键使用并点对话框切入。战斗主怪抗法，后排有高命中封系建议优先击杀。",
    typos: ["梦魔魔", "梦厌魔", "梦雁魔", "梦魇莫", "梦靥魔"],
    tone: "warn",
  },
  unknown: {
    id: "unknown",
    name: "待辨妖魔",
    short: "妖魔",
    trait: "按坐标前往",
    strategy: "巧智魔打两场；迷幻/怯弱靠近 Alt+A 强切；梦魇魔注意招魂贴与后排封系。",
    typos: [],
    tone: "muted",
  },
};

export const XIANGYAO_MONSTER_LIST: XiangyaoMonsterMeta[] = [
  XIANGYAO_MONSTERS.qiaozhi,
  XIANGYAO_MONSTERS.mihuan,
  XIANGYAO_MONSTERS.qieruo,
  XIANGYAO_MONSTERS.mengyan,
];

export interface XiangyaoActionMeta {
  kind: XiangyaoActionKind;
  badge: string;
  tip: string;
  tone: "warn" | "info" | "accent" | "muted";
}

export const XIANGYAO_ACTIONS: Record<XiangyaoActionKind, XiangyaoActionMeta> = {
  qiaozhi_stage1: {
    kind: "qiaozhi_stage1",
    badge: "1/2 清小怪",
    tip: "第一场：忽略主怪（次回合自逃），直接清小怪。",
    tone: "warn",
  },
  qiaozhi_stage2: {
    kind: "qiaozhi_stage2",
    badge: "2/2 速清",
    tip: "第二场：主怪狮驼岭，全队群秒 2–3 回合结束。",
    tone: "warn",
  },
  use_zhaohuntie: {
    kind: "use_zhaohuntie",
    badge: "右键招魂贴",
    tip: "到达坐标后右键背包「招魂贴」，点对话框切入。",
    tone: "accent",
  },
  use_guchong: {
    kind: "use_guchong",
    badge: "右键逐妖蛊虫",
    tip: "到达坐标后右键背包「逐妖蛊虫」引出妖魔。",
    tone: "accent",
  },
  spam_click: {
    kind: "spam_click",
    badge: "Alt+A 连点",
    tip: "靠近瞬间 Alt+A 连点，防止逃跑或随机传送。",
    tone: "info",
  },
  direct_battle: {
    kind: "direct_battle",
    badge: "直接切入",
    tip: "优先击杀后排封系；物理点主、固伤清前排。",
    tone: "muted",
  },
};

export interface XiangyaoNpcPoint {
  name: string;
  role: string;
  mapId: XiangyaoMapId;
  mapName: string;
  x: number;
  y: number;
}

/** 鬼谷道士本体及三大分身坐标（领取任务 / 炼化镇妖拘魂铃） */
export const GUIGU_NPCS: readonly XiangyaoNpcPoint[] = [
  { name: "鬼谷道士", role: "本体 · 接任务 / 摇铃铛", mapId: "csjw", mapName: "长寿郊外", x: 182, y: 14 },
  { name: "鬼谷道士分身", role: "傲来国分身", mapId: "al", mapName: "傲来国", x: 68, y: 104 },
  { name: "鬼谷道士分身", role: "朱紫国分身", mapId: "zz", mapName: "朱紫国", x: 57, y: 63 },
  { name: "鬼谷道士分身", role: "西梁女国分身", mapId: "xl", mapName: "西梁女国", x: 139, y: 17 },
];

export interface XiangyaoMapDef {
  id: XiangyaoMapId;
  name: string;
  width: number;
  height: number;
  hasFlag: boolean;
  aliases: readonly string[];
  npc?: XiangyaoNpcPoint;
}

const EXTRA_MAP_DIMS: Record<
  Exclude<ExtraMapId, "wzs" | "byd">,
  { name: string; width: number; height: number; hasFlag: boolean; aliases: readonly string[] }
> = {
  ca: { name: "长安城", width: 550, height: 280, hasFlag: true, aliases: ["长安"] },
  dtgf: { name: "大唐官府", width: 120, height: 100, hasFlag: false, aliases: ["官府"] },
  hss: { name: "化生寺", width: 128, height: 96, hasFlag: false, aliases: ["化生"] },
  fcs: { name: "方寸山", width: 160, height: 140, hasFlag: false, aliases: ["方寸"] },
  lg: { name: "东海龙宫", width: 192, height: 128, hasFlag: false, aliases: ["龙宫"] },
  df: { name: "阴曹地府", width: 160, height: 120, hasFlag: false, aliases: ["地府"] },
  mwz: { name: "魔王寨", width: 128, height: 96, hasFlag: false, aliases: ["魔王"] },
  stl: { name: "狮驼岭", width: 160, height: 120, hasFlag: false, aliases: ["狮驼"] },
  psd: { name: "盘丝洞", width: 192, height: 144, hasFlag: false, aliases: ["盘丝"] },
  plxd: { name: "蓬莱仙岛", width: 192, height: 128, hasFlag: false, aliases: ["蓬莱"] },
  wmgc: { name: "无名鬼城", width: 160, height: 120, hasFlag: false, aliases: ["鬼城"] },
  yg: { name: "月宫", width: 160, height: 120, hasFlag: false, aliases: [] },
};

const NPC_BY_MAP = new Map<XiangyaoMapId, XiangyaoNpcPoint>();
for (const npc of GUIGU_NPCS) NPC_BY_MAP.set(npc.mapId, npc);

const ALL_MAP_ENTRIES: Record<string, XiangyaoMapDef> = {};
for (const m of Object.values(ZHUAGUI_MAPS)) {
  ALL_MAP_ENTRIES[m.id] = {
    id: m.id,
    name: m.name,
    width: m.width,
    height: m.height,
    hasFlag: m.hasFlag,
    aliases: m.aliases,
    npc: NPC_BY_MAP.get(m.id),
  };
}
for (const [id, meta] of Object.entries(EXTRA_MAP_DIMS) as [
  Exclude<ExtraMapId, "wzs" | "byd">,
  (typeof EXTRA_MAP_DIMS)[Exclude<ExtraMapId, "wzs" | "byd">],
][]) {
  ALL_MAP_ENTRIES[id] = {
    id,
    name: meta.name,
    width: meta.width,
    height: meta.height,
    hasFlag: meta.hasFlag,
    aliases: meta.aliases,
    npc: NPC_BY_MAP.get(id),
  };
}

export const XIANGYAO_MAPS: Record<XiangyaoMapId, XiangyaoMapDef> = ALL_MAP_ENTRIES as Record<XiangyaoMapId, XiangyaoMapDef>;
export const XIANGYAO_MAP_LIST: XiangyaoMapDef[] = Object.values(XIANGYAO_MAPS);

export function isXiangyaoMapId(id: string): id is XiangyaoMapId {
  return id in XIANGYAO_MAPS;
}

export function isCoordInMapBounds(mapId: XiangyaoMapId, x: number, y: number): boolean {
  const map = XIANGYAO_MAPS[mapId];
  if (!map) return false;
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= map.width + 8 && y <= map.height + 8;
}

export interface ActiveXiangyaoTask {
  id: string;
  monsterId: XiangyaoMonsterId;
  actionKind: XiangyaoActionKind;
  mapId: XiangyaoMapId | null;
  rawMapName: string;
  x: number | null;
  y: number | null;
  stage: 1 | 2;
  relocateCount: number;
  rawText: string;
  confidence: number;
  acceptedAt: number;
  updatedAt: number;
  source: "ocr" | "manual";
}

export const XIANGYAO_TIMED_MONSTERS = [
  { name: "饿鬼", tip: "给予「包子」直接拿经验免战" },
  { name: "酒鬼", tip: "给予任意「酒类」直接拿经验免战" },
  { name: "冥想幽魂", tip: "答题，不确定直接选错切入战斗（不影响经验）" },
  { name: "夜叉 / 勾魂幽灵 / 机械游魂", tip: "直接切入战斗，攻宠优先集火高威胁小怪" },
] as const;

export const XIANGYAO_BOSS_TIPS = {
  name: "千年魔灵 / 万年魔灵",
  times: ["15:30", "16:00", "16:30"],
  maps: ["傲来国", "长寿村", "长寿郊外", "花果山", "朱紫国", "江南野外"],
  tip: "主怪及两护法抗法且带反震！切忌法系群秒主怪，建议换攻宠物理点杀主怪，法系清小怪。",
} as const;

/** 周六活动整点/小怪/BOSS 刷新倒计时（仅 14:55–17:00 有效，force=true 可预览） */
export function getNextSpawnCountdown(now = new Date(), force = false): { label: string; secLeft: number } | null {
  const isSat = now.getDay() === 6;
  const mins = now.getHours() * 60 + now.getMinutes();
  const secs = now.getSeconds();
  if (!force && (!isSat || mins < 14 * 60 + 55 || mins >= 17 * 60)) return null;

  const events: { m: number; label: string }[] = [
    { m: 15 * 60, label: "15:00 小怪" },
    { m: 15 * 60 + 10, label: "15:10 小怪" },
    { m: 15 * 60 + 20, label: "15:20 小怪" },
    { m: 15 * 60 + 30, label: "15:30 BOSS" },
    { m: 15 * 60 + 40, label: "15:40 小怪" },
    { m: 15 * 60 + 50, label: "15:50 小怪" },
    { m: 16 * 60, label: "16:00 BOSS" },
    { m: 16 * 60 + 10, label: "16:10 小怪" },
    { m: 16 * 60 + 20, label: "16:20 小怪" },
    { m: 16 * 60 + 30, label: "16:30 BOSS" },
    { m: 17 * 60, label: "17:00 结束" },
  ];
  const curSec = mins * 60 + secs;
  for (const ev of events) {
    const diff = ev.m * 60 - curSec;
    if (diff > 0) return { label: ev.label, secLeft: diff };
  }
  return null;
}

export function formatCountdown(secLeft: number): string {
  const s = Math.max(0, Math.floor(secLeft));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}分${r.toString().padStart(2, "0")}秒` : `${r}秒`;
}

export function defaultActionForMonster(monsterId: XiangyaoMonsterId, stage: 1 | 2 = 1): XiangyaoActionKind {
  if (monsterId === "qiaozhi") return stage === 2 ? "qiaozhi_stage2" : "qiaozhi_stage1";
  if (monsterId === "mihuan" || monsterId === "qieruo") return "spam_click";
  return "direct_battle";
}
