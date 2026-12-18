/** 所有金额字段均为原始梦幻币数值（不是"万"） */

export type GrowthStage = "normal" | "ascended" | "tribulation" | "saint";

export type EquipmentSlot =
  | "weapon"
  | "helmet"
  | "necklace"
  | "armor"
  | "belt"
  | "boots"
  | "ring"
  | "earring"
  | "pendant"
  | "bracelet";

export interface CharacterSectSkill {
  name: string;
  isMain?: boolean;
  level: number;
}

export interface SectSkillTemplateItem {
  name: string;
  isMain?: boolean;
}

export interface CharacterNamedLevel {
  name: string;
  level: number;
}

export interface CharacterTreasure {
  id: string;
  name: string;
  tier: 1 | 2 | 3 | 4 | "lingbao";
  level: number;
  element?: "金" | "木" | "水" | "火" | "土";
  equipped: boolean;
  note?: string;
}

export interface CharacterEquipment {
  slot: EquipmentSlot;
  level: number;
  /** 装备/灵饰造型名称（如 魏武青虹、明月珰） */
  styleName?: string;
  gemType?: string;
  gemLevel: number;
  mainStats: string;
  subStats?: string;
  specialSkill?: string;
  specialEffect?: string;
  runes?: string;
  setEffect?: string;
  /** 关联的 InMood 装备/灵饰资产 UUID */
  inmoodAssetUuid?: string;
  /** 缓存的关联资产名称 */
  cachedAssetName?: string;
  /** 缓存的关联资产购入成本 */
  cachedPurchasePrice?: number;
  /** 缓存的关联资产估值 */
  cachedEstimatedValue?: number;
}

export interface CharacterProfile {
  basic: {
    nickname?: string;
    /** 角色造型（如 骨精灵、飞燕女、逍遥生） */
    role?: string;
    level: number;
    sect: string;
    school?: string;
    stage: GrowthStage;
    sanJie: number;
    sanJieCap: number;
    /** 储备金（梦幻币原值） */
    reserveCoin: number;
    /** 现金（梦幻币原值） */
    cashCoin: number;
    gangContrib: number;
    gangHistoryContrib: number;
  };
  charCultivation: {
    attack: number;
    defense: number;
    magic: number;
    magicDefense: number;
    hunting: number;
  };
  petCultivation: {
    attack: number;
    defense: number;
    magic: number;
    magicDefense: number;
  };
  sectSkills: CharacterSectSkill[];
  gangSkills: {
    qiangShen: number;
    mingXiang: number;
    qiangZhuang: number;
    shenSu: number;
    yangSheng: number;
    jianShen: number;
    lifeSkills: CharacterNamedLevel[];
  };
  storySkills: {
    availablePoints: number;
    learned: CharacterNamedLevel[];
  };
  meridian: {
    danCount: number;
    activeSchool: string;
    nodes: number[];
  };
  treasures: CharacterTreasure[];
  equipments: CharacterEquipment[];
  updatedAt: number;
}

export interface InMoodAssetLink {
  assetUuid: string;
  accountBookUuid: string;
  bizId?: string;
  /** 只读缓存：用于展示与 ROI 计算，不反向覆盖 InMood */
  cachedName?: string;
  cachedPurchasePrice?: number;
  cachedEstimatedValue?: number;
  cachedStatus?: "active" | "retired" | "sold";
  syncedAt?: number;
}

export interface Account {
  id: string;
  name: string;
  /** 开刷时是否默认勾选 */
  defaultSelected: boolean;
  /** 绑定的角色档案（可选，向后兼容旧数据） */
  profile?: CharacterProfile;
  /** 关联的 InMood 角色资产（可选，手动绑定） */
  assetLink?: InMoodAssetLink;
  /** 最后修改毫秒时间戳，用于多端冲突 LWW 合并 */
  updatedAt?: number;
}

export interface ItemPriceRecord {
  id: string;
  itemId: string;
  itemName: string;
  /** 改价前估值（梦幻币原值，首次定价可为空） */
  oldValue?: number | null;
  /** 改价后估值（梦幻币原值） */
  newValue: number;
  /** 改价原因备注 */
  note?: string | null;
  /** 改价毫秒时间戳 */
  changedAt: number;
}

export interface Item {
  id: string;
  name: string;
  /** 估值（梦幻币） */
  value: number;
  /** 图片 dataURL，可为空 */
  image?: string;
  createdAt: number;
  description?: string;
  origin?: "system" | "user";
  /** 创建时使用的系统模板，仅供追溯，物品数据独立保存。 */
  templateId?: string;
}

/** 静态目录 ID 使用字符串，避免 JavaScript 数字精度问题并与用户 ID 隔离。 */
export interface BuiltinItem {
  id: string;
  name: string;
  iconPath: string | null;
  resourceId: string | null;
  description: string | null;
  source: string;
  /** 上游图片原文件名，用于追溯；未知时为 null。 */
  sourceIcon: string | null;
  verifiedAt: string | null;
}

export interface GoldRecord {
  time: number;
  /** 1 元 = 多少梦幻币 */
  price: number;
  source: "manual" | "cbg";
}

export interface CbgServer {
  id: number;
  name: string;
  areaName: string;
}

export interface Settings {
  /** 每 1 点点卡 = 多少梦幻币（由 金价 / 每元点数 算出，开刷时快照到场次里） */
  coinPerPoint: number;
  /** 每个号每小时消耗多少点（官方 6 点） */
  pointsPerHour: number;
  /** 金价：1 元 = 多少梦幻币 */
  goldPrice: number;
  /** 1 元 = 多少点（官方 1 点 = 0.1 元） */
  pointsPerYuan: number;
  /** 藏宝阁区服 */
  cbgServer: CbgServer | null;
  /** 金价变动记录，新的在前 */
  goldHistory: GoldRecord[];
  /** 偶然高价值判定阈值（单件估值，梦幻币），null 表示自动 */
  windfallThreshold: number | null;
  /** 全局快捷键 */
  hotkeys: Hotkeys;
  /** 关联的 InMood 资产账本 UUID */
  inmoodBookUuid?: string | null;
  /** 自定义门派技能模板（门派名 -> 技能顺序与主技能配置） */
  sectSkillTemplates?: Record<string, SectSkillTemplateItem[]>;
}

/** 快捷键写法如 "Ctrl+Alt+J"，null 表示不启用 */
export interface Hotkeys {
  /** 呼出小窗快速记账 */
  quickAdd: string | null;
  /** 显示 / 隐藏置顶小窗 */
  toggleMini: string | null;
}

interface DropBase {
  id: string;
  time: number;
  note?: string;
}

export interface CoinDrop extends DropBase {
  kind: "coin";
  coins: number;
}

export interface ItemDrop extends DropBase {
  kind: "item";
  itemId: string;
  /** 记录时的名称快照，物品被删除后仍可显示 */
  itemName: string;
  qty: number;
  /** 记录时的单价快照 */
  unitValue: number;
}

export type Drop = CoinDrop | ItemDrop;

export interface AccountSpan {
  /** 上线时刻，null 表示随场次上线 */
  from: number | null;
  /** 下线时刻，null 表示随场次下线（进行中的场次即仍在线） */
  to: number | null;
}

export interface SessionAccount {
  id: string;
  name: string;
  /** 在线时间段；缺省表示整场在线（旧数据和全程在线的号） */
  spans?: AccountSpan[];
}

export interface Session {
  id: string;
  startAt: number;
  /** null 表示正在刷 */
  endAt: number | null;
  /** 本场参与过的号（不重复） */
  accounts: SessionAccount[];
  /** 开刷时的配置快照 */
  pointsPerHour: number;
  coinPerPoint: number;
  /** 手动修正的点卡消耗，null 表示按时长自动计算 */
  pointsOverride: number | null;
  drops: Drop[];
  note: string;
}

export type TodoKind = "reminder" | "note";

export interface TodoItem {
  id: string;
  /** 本地日期键 YYYY-MM-DD */
  date: string;
  text: string;
  done: boolean;
  createdAt: number;
  /** 条目类型：reminder=提醒事项（默认，支持勾选完成），note=备注项（纯记录） */
  kind?: TodoKind;
}

export interface DB {
  version: 1;
  settings: Settings;
  accounts: Account[];
  items: Item[];
  builtinValues: Record<string, number>;
  sessions: Session[];
  todos: TodoItem[];
  itemPriceHistory: ItemPriceRecord[];
}

export type NoteCategory = "memo" | "character" | "guide" | "economy" | "other";

export interface Note {
  id: string;
  title: string;
  category: NoteCategory;
  tags: string[];
  content: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NoteCreateInput {
  title: string;
  category?: NoteCategory;
  tags?: string[];
  content: string;
  pinned?: boolean;
}

export interface NoteUpdateInput {
  id: string;
  title?: string;
  category?: NoteCategory;
  tags?: string[];
  content?: string;
  appendContent?: string;
  pinned?: boolean;
}
