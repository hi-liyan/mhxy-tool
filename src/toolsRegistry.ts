export type ToolKey =
  | "damage"
  | "weaponCompare"
  | "characterXiulian"
  | "petXiulian"
  | "gangSkill"
  | "guide"
  | "sectRush"
  | "cixin"
  | "zhuagui"
  | "xiangyao"
  | "price";

export interface ToolMeta {
  key: ToolKey;
  title: string;
  shortTitle: string;
  desc: string;
  tag: string;
  ready: boolean;
}

export const TOOLS: ToolMeta[] = [
  {
    key: "damage",
    title: "固伤计算器",
    shortTitle: "固伤计算",
    desc: "地府、普陀、无底洞、女儿村对 NPC 的固伤；装备对比、提升收益排序。",
    tag: "计算",
    ready: true,
  },
  {
    key: "weaponCompare",
    title: "固伤武器对比",
    shortTitle: "武器对比",
    desc: "输入多把武器的伤害与敏捷，按社区实测公式对齐折算，对比点选与副秒固伤结果。",
    tag: "计算",
    ready: true,
  },
  {
    key: "characterXiulian",
    title: "人物修炼计算",
    shortTitle: "人物修炼",
    desc: "计算攻击、法术、防御、抗法、猎术修炼的逐级与总计经验、角色等级、帮贡、资材与金钱。",
    tag: "计算",
    ready: true,
  },
  {
    key: "petXiulian",
    title: "召唤兽修炼计算",
    shortTitle: "宝宝修炼",
    desc: "计算攻、防、法、抗法控制力升级所需经验、角色等级要求、修炼果数量，并折算梦幻币与人民币。",
    tag: "计算",
    ready: true,
  },
  {
    key: "gangSkill",
    title: "帮派技能计算",
    shortTitle: "帮派技能",
    desc: "计算强身、冥想、强壮、神速、烹饪、炼药、打造等高频帮派技能的帮贡、经验、资材、金钱与人民币折算。",
    tag: "计算",
    ready: true,
  },
  {
    key: "guide",
    title: "固伤提升攻略",
    shortTitle: "固伤攻略",
    desc: "221 常用的无底洞、女儿村、地府：提升顺序、经脉、装备细节、玩家心得和自查清单。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "sectRush",
    title: "十九门派闯关攻略",
    shortTitle: "门派闯关",
    desc: "周天活动十九门派护法坐标、快速前往路线、导标旗与月光宝盒定位建议。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "cixin",
    title: "慈心渡鬼攻略",
    shortTitle: "慈心渡鬼",
    desc: "周六活动 8×8 善恶棋盘位置图（颜色区分与图例）、四象限怪物规律、任务应对与效率秘籍。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "zhuagui",
    title: "抓鬼攻略",
    shortTitle: "抓鬼攻略",
    desc: "独立悬浮窗单页纵向展示大小鬼地图与 ±50 范围/天眼精确定位、先抓推荐、抗性打法与独立日志统计。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "xiangyao",
    title: "降妖伏魔",
    shortTitle: "降妖伏魔",
    desc: "周六铃铛活动 OCR 任务栏识别与独立悬浮窗：覆盖巧智魔双场、招魂贴、逐妖蛊虫、逃跑移位与整点刷怪提醒。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "price",
    title: "装备价格查询",
    shortTitle: "价格查询",
    desc: "从藏宝阁查询同类装备的在售价格和走势。",
    tag: "规划中",
    ready: false,
  },
];

const PINNED_KEY = "xuanzhi-pinned-tools";
export const PINNED_CHANGED_EV = "xuanzhi-pinned-tools-changed";
export const DEFAULT_PINNED_TOOLS: ToolKey[] = ["cixin", "damage", "weaponCompare", "sectRush"];

const READY_KEYS = new Set<ToolKey>(TOOLS.filter((t) => t.ready).map((t) => t.key));

export function loadPinnedTools(): ToolKey[] {
  try {
    const raw = localStorage.getItem(PINNED_KEY);
    if (!raw) return DEFAULT_PINNED_TOOLS;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return DEFAULT_PINNED_TOOLS;
    return arr.filter((k): k is ToolKey => typeof k === "string" && READY_KEYS.has(k as ToolKey));
  } catch {
    return DEFAULT_PINNED_TOOLS;
  }
}

export function savePinnedTools(keys: ToolKey[]): void {
  const unique = [...new Set(keys.filter((k) => READY_KEYS.has(k)))];
  try {
    localStorage.setItem(PINNED_KEY, JSON.stringify(unique));
  } catch {
    // 忽略浏览器存储限制
  }
  window.dispatchEvent(new CustomEvent(PINNED_CHANGED_EV));
}
