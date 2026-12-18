import { SECT_LIST, createEmptyProfile } from "./characterData";
import { authedFetch, type AuthSession } from "./cloudSync";
import { PET_CATEGORIES, PET_ELEMENTS, PET_KINDS, createEmptyPetProfile } from "./petData";
import type {
  Account,
  CharacterEquipment,
  CharacterProfile,
  EquipmentSlot,
  GrowthStage,
  Pet,
  PetCategory,
  PetElement,
  PetEquipItem,
  PetEquipSlot,
  PetKind,
  PetLowNeidanItem,
  PetProfile,
} from "./types";

export interface InMoodAccountBook {
  uuid: string;
  name: string;
  currency: string;
  isDefault: boolean;
}

export interface InMoodAsset {
  id: number;
  uuid: string;
  bizId?: string | null;
  accountBookUuid?: string | null;
  name: string;
  emoji?: string | null;
  itemType: string;
  status: "active" | "retired" | "sold";
  purchaseDate: string;
  purchasePrice: string | number;
  targetDailyUseCost?: string | number | null;
  valuedAt?: string | null;
  retiredDate?: string | null;
  soldDate?: string | null;
  soldPrice?: string | number | null;
  editVersion: number;
  tags?: string[];
  notes?: string | null;
  location?: unknown;
  fileUuids?: string[];
  subscriptionCycleUnit?: string | null;
  subscriptionCycleCount?: number | null;
  nextRenewalDate?: string | null;
  domainCode?: string | null;
  domainCategory?: string | null;
  domainSubCategory?: string | null;
  domainAttributes?: Record<string, unknown> | null;
}

interface PaginatedAssetResponse {
  items: InMoodAsset[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function toFiniteNumber(val: string | number | null | undefined): number | undefined {
  if (val === null || val === undefined || val === "") return undefined;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : undefined;
}

export async function fetchInMoodBooks(
  session: AuthSession,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAccountBook[]> {
  const list = await authedFetch<InMoodAccountBook[]>(
    session,
    "/api/books",
    { method: "GET" },
    onSessionUpdated,
  );
  return Array.isArray(list) ? list : [];
}

export async function fetchInMoodMhxyAssets(
  session: AuthSession,
  bookUuid: string,
  domainCategories: string,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset[]> {
  const params = new URLSearchParams({
    bookUuid,
    domainCode: "mhxy",
    domainCategories,
    page: "1",
    pageSize: "100",
  });
  const res = await authedFetch<PaginatedAssetResponse>(
    session,
    `/api/assets?${params.toString()}`,
    { method: "GET" },
    onSessionUpdated,
  );
  return Array.isArray(res?.items) ? res.items : [];
}

export interface InMoodAssetRelationItem {
  uuid: string;
  relatedAssetUuid: string;
  relatedBizId?: string | null;
  relatedName: string;
  relatedStatus: string;
  relatedPurchasePrice: string | number;
  relatedEstimatedValue?: string | number | null;
  relatedDomainCode?: string | null;
  relatedDomainCategory?: string | null;
  relationType: string;
  slotKey: string;
  source: string;
  note?: string | null;
}

export interface InMoodAssetDetail {
  asset: InMoodAsset;
  childRelations: InMoodAssetRelationItem[];
}

export async function getInMoodAssetDetail(
  session: AuthSession,
  uuid: string,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAssetDetail> {
  const res = await authedFetch<
    InMoodAsset | { asset: InMoodAsset; childRelations?: InMoodAssetRelationItem[] }
  >(
    session,
    `/api/assets/${encodeURIComponent(uuid)}`,
    { method: "GET" },
    onSessionUpdated,
  );
  if ("asset" in res && res.asset) {
    return {
      asset: res.asset,
      childRelations: Array.isArray(res.childRelations) ? res.childRelations : [],
    };
  }
  return { asset: res as InMoodAsset, childRelations: [] };
}

export async function getInMoodAsset(
  session: AuthSession,
  uuid: string,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const detail = await getInMoodAssetDetail(session, uuid, onSessionUpdated);
  return detail.asset;
}

function stageToRealm(stage: GrowthStage): string {
  switch (stage) {
    case "ascended":
      return "飞升";
    case "tribulation":
      return "渡劫";
    case "saint":
      return "化圣";
    default:
      return "未飞升";
  }
}

function realmToStage(realm: unknown): GrowthStage {
  const text = typeof realm === "string" ? realm : "";
  if (text.includes("化圣")) return "saint";
  if (text.includes("渡劫")) return "tribulation";
  if (text.includes("飞升")) return "ascended";
  return "normal";
}

export function buildCharacterDomainPayload(
  account: Account,
  profile: CharacterProfile,
  extra?: { serverName?: string; existingAttrs?: Record<string, unknown> | null },
): { domainSubCategory?: string; domainAttributes: Record<string, unknown> } {
  const sectMeta = SECT_LIST.find((s) => s.name === profile.basic.sect);
  const race = sectMeta?.race;
  const domainSubCategory = race ? `${race}角色` : undefined;

  const cc = profile.charCultivation;
  const pc = profile.petCultivation;
  const gs = profile.gangSkills;

  const nonZeroSectSkills = profile.sectSkills.filter((s) => s.level > 0);
  const schoolSkills =
    nonZeroSectSkills.length > 0
      ? `${nonZeroSectSkills.length}个技能（最高${Math.max(...nonZeroSectSkills.map((s) => s.level))}级）`
      : undefined;

  const lifeParts: string[] = [];
  if (gs.qiangShen > 0) lifeParts.push(`强身${gs.qiangShen}`);
  if (gs.qiangZhuang > 0) lifeParts.push(`强壮${gs.qiangZhuang}`);
  if (gs.shenSu > 0) lifeParts.push(`神速${gs.shenSu}`);
  if (gs.mingXiang > 0) lifeParts.push(`冥想${gs.mingXiang}`);
  const lifeSkills = lifeParts.length > 0 ? lifeParts.join("/") : undefined;

  const totalCoin = (profile.basic.cashCoin || 0) + (profile.basic.reserveCoin || 0);
  const carrySummary =
    totalCoin > 0
      ? `现金${Math.round(profile.basic.cashCoin / 10000)}万 / 储备${Math.round(profile.basic.reserveCoin / 10000)}万`
      : undefined;

  const merged: Record<string, unknown> = {
    ...(extra?.existingAttrs ?? {}),
    roleName: profile.basic.nickname?.trim() || account.name,
    ...(race ? { race } : {}),
    ...(profile.basic.sect ? { sect: profile.basic.sect } : {}),
    ...(profile.basic.level > 0 ? { level: profile.basic.level } : {}),
    realm: stageToRealm(profile.basic.stage),
    humanCultivation: `攻${cc.attack}/防${cc.defense}/法${cc.magic}/抗${cc.magicDefense}`,
    petCultivation: `攻${pc.attack}/防${pc.defense}/法${pc.magic}/抗${pc.magicDefense}`,
    ...(schoolSkills ? { schoolSkills } : {}),
    ...(lifeSkills ? { lifeSkills } : {}),
    ...(profile.meridian.danCount > 0 ? { qianyuandan: profile.meridian.danCount } : {}),
    ...(carrySummary ? { carrySummary } : {}),
  };

  if (extra?.serverName?.trim()) {
    merged.serverName = extra.serverName.trim();
  }

  return { domainSubCategory, domainAttributes: merged };
}

export async function createInMoodCharacterAsset(
  session: AuthSession,
  params: {
    accountBookUuid: string;
    account: Account;
    profile: CharacterProfile;
    purchaseDate: string;
    purchasePrice: number;
    serverName?: string;
  },
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const { domainSubCategory, domainAttributes } = buildCharacterDomainPayload(
    params.account,
    params.profile,
    { serverName: params.serverName },
  );
  const roleName = params.profile.basic.nickname?.trim() || params.account.name;
  const levelPrefix = params.profile.basic.level > 0 ? `${params.profile.basic.level}级` : "";
  const sectText = params.profile.basic.sect || "";
  const assetName = [levelPrefix, sectText, roleName].filter(Boolean).join(" ").trim() || params.account.name;

  return authedFetch<InMoodAsset>(
    session,
    "/api/assets",
    {
      method: "POST",
      body: JSON.stringify({
        accountBookUuid: params.accountBookUuid,
        name: assetName,
        emoji: "🧙",
        itemType: "virtual",
        assetNature: "valued",
        purchaseDate: params.purchaseDate,
        purchasePrice: params.purchasePrice,
        status: "active",
        domainCode: "mhxy",
        domainCategory: "character",
        ...(domainSubCategory ? { domainSubCategory } : {}),
        domainAttributes,
      }),
    },
    onSessionUpdated,
  );
}

export interface AttrSyncDiffItem {
  key: string;
  label: string;
  before: string;
  after: string;
}

export interface CharacterAttrSyncPreview {
  current: InMoodAsset;
  domainSubCategory?: string;
  domainAttributes: Record<string, unknown>;
  diffs: AttrSyncDiffItem[];
}

const ATTR_LABELS: Record<string, string> = {
  domainSubCategory: "资产子分类",
  roleName: "角色昵称",
  race: "种族",
  sect: "门派",
  level: "等级",
  realm: "成长阶段",
  humanCultivation: "人物四修",
  petCultivation: "召唤兽修炼",
  schoolSkills: "师门技能",
  lifeSkills: "帮派生活技能",
  qianyuandan: "乾元丹",
  carrySummary: "携带现金/储备",
  serverName: "服务器",
};

function formatAttrValue(val: unknown): string {
  if (val === undefined || val === null || val === "") return "（空）";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return String(val);
  return JSON.stringify(val);
}

/** 拉取远端资产并生成待同步的属性差异清单（不执行写入） */
export async function prepareCharacterAttrSync(
  session: AuthSession,
  assetUuid: string,
  account: Account,
  profile: CharacterProfile,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<CharacterAttrSyncPreview> {
  const current = await getInMoodAsset(session, assetUuid, onSessionUpdated);
  const { domainSubCategory, domainAttributes } = buildCharacterDomainPayload(account, profile, {
    existingAttrs: current.domainAttributes,
  });
  const nextSubCategory = domainSubCategory ?? current.domainSubCategory ?? undefined;

  const diffs: AttrSyncDiffItem[] = [];
  if ((current.domainSubCategory ?? null) !== (nextSubCategory ?? null)) {
    diffs.push({
      key: "domainSubCategory",
      label: ATTR_LABELS.domainSubCategory,
      before: formatAttrValue(current.domainSubCategory),
      after: formatAttrValue(nextSubCategory),
    });
  }

  const prevAttrs = current.domainAttributes ?? {};
  const orderedKeys = [
    ...Object.keys(ATTR_LABELS).filter((k) => k !== "domainSubCategory"),
    ...Object.keys(domainAttributes).filter((k) => !(k in ATTR_LABELS)),
    ...Object.keys(prevAttrs).filter((k) => !(k in ATTR_LABELS) && !(k in domainAttributes)),
  ];

  for (const key of orderedKeys) {
    const beforeVal = prevAttrs[key];
    const afterVal = domainAttributes[key];
    if (JSON.stringify(beforeVal ?? null) !== JSON.stringify(afterVal ?? null)) {
      diffs.push({
        key,
        label: ATTR_LABELS[key] ?? key,
        before: formatAttrValue(beforeVal),
        after: formatAttrValue(afterVal),
      });
    }
  }

  return { current, domainSubCategory: nextSubCategory, domainAttributes, diffs };
}

/** 将确认后的属性变更通过局部更新接口写入 InMood，完整保留财务、图片、位置与订阅等原有字段 */
export async function commitCharacterAttrSync(
  session: AuthSession,
  preview: CharacterAttrSyncPreview,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const { current, domainSubCategory, domainAttributes } = preview;
  return authedFetch<InMoodAsset>(
    session,
    `/api/assets/${encodeURIComponent(current.uuid)}/domain`,
    {
      method: "PATCH",
      body: JSON.stringify({
        editVersion: current.editVersion,
        domainSubCategory: domainSubCategory ?? null,
        domainAttributes,
      }),
    },
    onSessionUpdated,
  );
}

/** 仅更新 InMood 资产的梦幻西游属性字段，完整保留其现有财务字段（购入价、状态等） */
export async function syncCharacterAttrsToInMood(
  session: AuthSession,
  assetUuid: string,
  account: Account,
  profile: CharacterProfile,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const preview = await prepareCharacterAttrSync(session, assetUuid, account, profile, onSessionUpdated);
  return commitCharacterAttrSync(session, preview, onSessionUpdated);
}

export function applyInMoodAssetToProfile(asset: InMoodAsset, base?: CharacterProfile): CharacterProfile {
  const next = base ? structuredClone(base) : createEmptyProfile();
  const attrs = asset.domainAttributes ?? {};

  if (typeof attrs.roleName === "string" && attrs.roleName.trim()) {
    next.basic.nickname = attrs.roleName.trim();
  }
  if (typeof attrs.sect === "string" && attrs.sect.trim()) {
    next.basic.sect = attrs.sect.trim();
  }
  const lv = toFiniteNumber(attrs.level as string | number | undefined);
  if (lv !== undefined && lv > 0) {
    next.basic.level = Math.trunc(lv);
  }
  if (attrs.realm !== undefined) {
    next.basic.stage = realmToStage(attrs.realm);
  }
  const dan = toFiniteNumber(attrs.qianyuandan as string | number | undefined);
  if (dan !== undefined && dan >= 0) {
    next.meridian.danCount = Math.trunc(dan);
  }
  next.updatedAt = Date.now();
  return next;
}

export function isEquipmentBlank(eq: Pick<CharacterEquipment, "level" | "gemLevel" | "mainStats" | "subStats" | "specialSkill" | "specialEffect" | "runes" | "setEffect">): boolean {
  return (
    eq.level <= 0 &&
    eq.gemLevel <= 0 &&
    !eq.mainStats.trim() &&
    !(eq.subStats ?? "").trim() &&
    !(eq.specialSkill ?? "").trim() &&
    !(eq.specialEffect ?? "").trim() &&
    !(eq.runes ?? "").trim() &&
    !(eq.setEffect ?? "").trim()
  );
}

function fmtAttrItem(item: unknown): string {
  if (!item || typeof item !== "object") return "";
  const r = item as Record<string, unknown>;
  const name = typeof r.attrName === "string" ? r.attrName.trim() : "";
  const val = toFiniteNumber(r.value as string | number | undefined);
  if (!name || val === undefined) return "";
  const bonus = toFiniteNumber(r.refineBonus as string | number | undefined);
  return bonus !== undefined && bonus > 0 ? `${name}+${val}[+${bonus}]` : `${name}+${val}`;
}

/** 将 InMood 装备/灵饰资产的 domainAttributes 映射为本地 CharacterEquipment 结构 */
export function mapInMoodAssetToEquipment(
  asset: InMoodAsset,
  slot: EquipmentSlot,
  base?: CharacterEquipment,
): CharacterEquipment {
  const attrs = (asset.domainAttributes && typeof asset.domainAttributes === "object"
    ? asset.domainAttributes
    : {}) as Record<string, unknown>;

  const next: CharacterEquipment = {
    slot,
    level: base?.level ?? 0,
    styleName:
      (typeof attrs.styleName === "string" && attrs.styleName.trim()) ||
      base?.styleName ||
      undefined,
    gemType: base?.gemType ?? "",
    gemLevel: base?.gemLevel ?? 0,
    mainStats: base?.mainStats ?? "",
    subStats: base?.subStats ?? "",
    specialSkill: base?.specialSkill ?? "",
    specialEffect: base?.specialEffect ?? "",
    runes: base?.runes ?? "",
    setEffect: base?.setEffect ?? "",
    durability: toFiniteNumber(attrs.durability as string | number | undefined) ?? base?.durability,
    failedCount: toFiniteNumber(attrs.failedCount as string | number | undefined) ?? base?.failedCount,
    maker: (typeof attrs.maker === "string" && attrs.maker.trim()) || base?.maker || undefined,
    serverName: (typeof attrs.serverName === "string" && attrs.serverName.trim()) || base?.serverName || undefined,
    equipRole: (typeof attrs.equipRole === "string" && attrs.equipRole.trim()) || base?.equipRole || undefined,
    isExclusive: typeof attrs.isExclusive === "boolean" ? attrs.isExclusive : base?.isExclusive,
    element: (typeof attrs.element === "string" && attrs.element.trim()) || base?.element || undefined,
    inmoodAssetUuid: asset.uuid,
    cachedAssetName: asset.name,
    cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
  };

  const lv = toFiniteNumber(attrs.level as string | number | undefined);
  if (lv !== undefined && lv > 0) next.level = Math.trunc(lv);

  if (asset.domainCategory === "ling_shi") {
    const refine = toFiniteNumber(attrs.refineLevel as string | number | undefined);
    if (refine !== undefined && refine > 0) {
      next.gemType = "星辉石";
      next.gemLevel = Math.trunc(refine);
    }
    const mainName = typeof attrs.mainAttrName === "string" ? attrs.mainAttrName.trim() : "";
    const mainVal = toFiniteNumber(attrs.mainAttrValue as string | number | undefined);
    if (mainName && mainVal !== undefined) {
      next.mainStats = `${mainName}+${mainVal}`;
    } else if (mainName) {
      next.mainStats = mainName;
    }

    if (Array.isArray(attrs.extraAttrs) && attrs.extraAttrs.length > 0) {
      const joined = attrs.extraAttrs.map(fmtAttrItem).filter(Boolean).join(" ");
      if (joined) next.subStats = joined;
    } else if (typeof attrs.summaryTag === "string" && attrs.summaryTag.trim()) {
      next.subStats = attrs.summaryTag.trim();
    }

    if (typeof attrs.specialEffect === "string") {
      const se = attrs.specialEffect.trim();
      if (se && se !== "无") next.specialEffect = se;
    }

    const zlName = typeof attrs.zhonglingName === "string" ? attrs.zhonglingName.trim() : "";
    const zlLv = toFiniteNumber(attrs.zhonglingLevel as string | number | undefined);
    if (zlName) {
      next.setEffect = zlLv !== undefined && zlLv > 0 ? `${zlName} ${Math.trunc(zlLv)}级` : zlName;
    }
    return next;
  }

  // 人物装备（equipment）
  if (typeof attrs.gemType === "string" && attrs.gemType.trim()) {
    next.gemType = attrs.gemType.trim();
  }
  const gemLv = toFiniteNumber(attrs.gemLevel as string | number | undefined);
  if (gemLv !== undefined && gemLv > 0) {
    next.gemLevel = Math.trunc(gemLv);
  }

  const mainParts: string[] = [];
  const pushNumAttr = (key: string, label: string) => {
    const v = toFiniteNumber(attrs[key] as string | number | undefined);
    if (v !== undefined && v > 0) mainParts.push(`${label}+${v}`);
  };
  pushNumAttr("damage", "伤害");
  pushNumAttr("hit", "命中");
  pushNumAttr("defense", "防御");
  pushNumAttr("magicPower", "灵力");
  pushNumAttr("hp", "气血");
  pushNumAttr("mana", "魔法");
  pushNumAttr("agility", "敏捷");
  if (mainParts.length > 0) next.mainStats = mainParts.join(" ");

  const subParts: string[] = [];
  if (typeof attrs.bonusAttrs === "string" && attrs.bonusAttrs.trim()) {
    subParts.push(attrs.bonusAttrs.trim());
  } else if (Array.isArray(attrs.bonusAttrItems) && attrs.bonusAttrItems.length > 0) {
    const joined = attrs.bonusAttrItems.map(fmtAttrItem).filter(Boolean).join(" ");
    if (joined) subParts.push(joined);
  }
  if (typeof attrs.meltAttrs === "string" && attrs.meltAttrs.trim()) {
    subParts.push(`熔炼 ${attrs.meltAttrs.trim()}`);
  }
  if (subParts.length > 0) next.subStats = subParts.join(" · ");

  if (typeof attrs.stunt === "string" && attrs.stunt.trim() && attrs.stunt.trim() !== "无") {
    next.specialSkill = attrs.stunt.trim();
  }
  if (Array.isArray(attrs.specialEffects) && attrs.specialEffects.length > 0) {
    const list = attrs.specialEffects
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0 && x.trim() !== "无")
      .map((x) => x.trim());
    if (list.length > 0) next.specialEffect = list.join("、");
  }

  const holes = toFiniteNumber(attrs.holes as string | number | undefined);
  const combo = typeof attrs.runestoneCombo === "string" ? attrs.runestoneCombo.trim() : "";
  if ((holes !== undefined && holes > 0) || combo) {
    next.runes = [holes && holes > 0 ? `${Math.trunc(holes)}孔` : "", combo].filter(Boolean).join(" ");
  }

  const setType = typeof attrs.setType === "string" ? attrs.setType.trim() : "";
  const setName = typeof attrs.setName === "string" ? attrs.setName.trim() : "";
  if (setType || setName) {
    next.setEffect = [setType, setName].filter(Boolean).join("·");
  }

  return next;
}

// ---------- 召唤兽 & 召唤兽装备 InMood 联动 ----------

const PET_ATTR_LABELS: Record<string, string> = {
  domainSubCategory: "召唤兽分类",
  serverName: "所属区服",
  species: "召唤兽造型",
  level: "当前等级",
  carryLevel: "参战等级",
  petType: "宠物类型",
  element: "五行",
  lifespan: "寿命",
  lockStatus: "公示期/锁期",
  equipSetSkill: "装备套装效果",
  addPointMode: "加点方向",
  attackApt: "攻击资质",
  defenseApt: "防御资质",
  hpApt: "体力资质",
  manaApt: "法力资质",
  speedApt: "速度资质",
  dodgeApt: "躲避资质",
  growth: "成长率",
  yuanxiaoCount: "已用元宵",
  qianjinluCount: "已用千金露",
  lianshouCount: "已用炼兽珍经",
  qinglingCount: "已用清灵仙露",
  huanseDan: "已用幻色丹",
  skillCount: "技能总数",
  certifiedSkill: "认证技能",
  specialSkills: "特殊技能",
  skills: "常规技能",
  blessingSkills: "赐福超级技能",
  isAdvanced: "是否进阶",
  lingxing: "当前灵性",
  historyLingxing: "历史灵性",
  trait: "特性名称",
  traitEnabled: "特性已开启",
  traitDesc: "特性效果描述",
  highNeidan: "高级内丹",
  highNeidanLayer: "高内丹层数",
  lowNeidanItems: "低级内丹",
  hp: "气血",
  mana: "魔法",
  attack: "攻击",
  defense: "防御",
  speed: "速度",
  magicPower: "法伤/灵力",
  magicDefense: "法防",
  constitution: "体质",
  magicStat: "魔力",
  strength: "力量",
  endurance: "耐力",
  agilityStat: "敏捷",
  potential: "潜能",
};

export function buildPetDomainPayload(
  pet: Pet,
  extra?: { serverName?: string; existingAttrs?: Record<string, unknown> | null },
): { domainSubCategory?: string; domainAttributes: Record<string, unknown> } {
  const p = pet.profile;
  const b = p.basic;
  const a = p.aptitude;
  const sk = p.skills;
  const adv = p.advance;
  const st = p.stats;

  const existingCustom =
    extra?.existingAttrs?.customAttrs && typeof extra.existingAttrs.customAttrs === "object"
      ? { ...(extra.existingAttrs.customAttrs as Record<string, unknown>) }
      : {};
  if (b.hasOrnament !== undefined) existingCustom["佩戴饰品"] = b.hasOrnament ? "是" : "否";
  if (b.isDyed !== undefined) existingCustom["染色"] = b.isDyed ? "是" : "否";
  if (adv.extraPotentialPoints !== undefined) existingCustom["进阶额外属性点"] = adv.extraPotentialPoints;

  const merged: Record<string, unknown> = {
    ...(extra?.existingAttrs ?? {}),
    ...(b.species ? { species: b.species } : {}),
    ...(b.level > 0 ? { level: b.level } : {}),
    ...(b.carryLevel !== undefined && b.carryLevel > 0 ? { carryLevel: b.carryLevel } : {}),
    ...(b.petType ? { petType: b.petType } : {}),
    ...(b.element ? { element: b.element } : {}),
    ...(b.lifespan ? { lifespan: b.lifespan } : {}),
    ...(b.lockStatus ? { lockStatus: b.lockStatus } : {}),
    ...(b.equipSetSkill ? { equipSetSkill: b.equipSetSkill } : {}),
    ...(b.addPointMode ? { addPointMode: b.addPointMode } : {}),
    ...(a.attackApt > 0 ? { attackApt: a.attackApt } : {}),
    ...(a.defenseApt > 0 ? { defenseApt: a.defenseApt } : {}),
    ...(a.hpApt > 0 ? { hpApt: a.hpApt } : {}),
    ...(a.manaApt > 0 ? { manaApt: a.manaApt } : {}),
    ...(a.speedApt > 0 ? { speedApt: a.speedApt } : {}),
    ...(a.dodgeApt > 0 ? { dodgeApt: a.dodgeApt } : {}),
    ...(a.growth > 0 ? { growth: a.growth } : {}),
    ...(a.yuanxiaoCount !== undefined ? { yuanxiaoCount: a.yuanxiaoCount } : {}),
    ...(a.qianjinluCount !== undefined ? { qianjinluCount: a.qianjinluCount } : {}),
    ...(a.lianshouCount !== undefined ? { lianshouCount: a.lianshouCount } : {}),
    ...(a.qinglingCount !== undefined ? { qinglingCount: a.qinglingCount } : {}),
    ...(a.huanseDan !== undefined ? { huanseDan: a.huanseDan } : {}),
    ...(sk.skillCount !== undefined && sk.skillCount > 0 ? { skillCount: sk.skillCount } : {}),
    ...(sk.certifiedSkill ? { certifiedSkill: sk.certifiedSkill } : {}),
    ...(sk.specialSkills.length > 0 ? { specialSkills: sk.specialSkills } : {}),
    ...(sk.regularSkills.length > 0 ? { skills: sk.regularSkills } : {}),
    ...(sk.blessingSkills.length > 0 ? { blessingSkills: sk.blessingSkills } : {}),
    isAdvanced: adv.isAdvanced,
    ...(adv.lingxing !== undefined ? { lingxing: adv.lingxing } : {}),
    ...(adv.historyLingxing !== undefined ? { historyLingxing: adv.historyLingxing } : {}),
    ...(adv.trait ? { trait: adv.trait } : {}),
    ...(adv.traitEnabled !== undefined ? { traitEnabled: adv.traitEnabled } : {}),
    ...(adv.traitDesc ? { traitDesc: adv.traitDesc } : {}),
    ...(adv.highNeidan ? { highNeidan: adv.highNeidan } : {}),
    ...(adv.highNeidanLayer !== undefined ? { highNeidanLayer: adv.highNeidanLayer } : {}),
    ...(adv.lowNeidanItems.length > 0
      ? {
          lowNeidanItems: adv.lowNeidanItems,
          lowNeidan: adv.lowNeidanItems.map((x) => (x.layer ? `${x.name}${x.layer}层` : x.name)),
        }
      : {}),
    ...(st.hp !== undefined ? { hp: st.hp } : {}),
    ...(st.mana !== undefined ? { mana: st.mana } : {}),
    ...(st.attack !== undefined ? { attack: st.attack } : {}),
    ...(st.defense !== undefined ? { defense: st.defense } : {}),
    ...(st.speed !== undefined ? { speed: st.speed } : {}),
    ...(st.magicPower !== undefined ? { magicPower: st.magicPower } : {}),
    ...(st.magicDefense !== undefined ? { magicDefense: st.magicDefense } : {}),
    ...(st.constitution !== undefined ? { constitution: st.constitution } : {}),
    ...(st.magicStat !== undefined ? { magicStat: st.magicStat } : {}),
    ...(st.strength !== undefined ? { strength: st.strength } : {}),
    ...(st.endurance !== undefined ? { endurance: st.endurance } : {}),
    ...(st.agilityStat !== undefined ? { agilityStat: st.agilityStat } : {}),
    ...(st.potential !== undefined ? { potential: st.potential } : {}),
  };

  if (Object.keys(existingCustom).length > 0) {
    merged.customAttrs = existingCustom;
  }

  const server = extra?.serverName?.trim() || b.serverName?.trim();
  if (server) merged.serverName = server;

  return {
    domainSubCategory: b.category,
    domainAttributes: merged,
  };
}

export async function createInMoodPetAsset(
  session: AuthSession,
  params: {
    accountBookUuid: string;
    pet: Pet;
    purchaseDate: string;
    purchasePrice: number;
    serverName?: string;
  },
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const { domainSubCategory, domainAttributes } = buildPetDomainPayload(params.pet, {
    serverName: params.serverName,
  });
  const lv = params.pet.profile.basic.level > 0 ? `${params.pet.profile.basic.level}级` : "";
  const species = params.pet.profile.basic.species.trim();
  const assetName =
    params.pet.name.trim() || [lv, species].filter(Boolean).join(" ").trim() || "梦幻西游召唤兽";

  return authedFetch<InMoodAsset>(
    session,
    "/api/assets",
    {
      method: "POST",
      body: JSON.stringify({
        accountBookUuid: params.accountBookUuid,
        name: assetName,
        emoji: "🐉",
        itemType: "virtual",
        assetNature: "valued",
        purchaseDate: params.purchaseDate,
        purchasePrice: params.purchasePrice,
        status: "active",
        domainCode: "mhxy",
        domainCategory: "pet",
        ...(domainSubCategory ? { domainSubCategory } : {}),
        domainAttributes,
      }),
    },
    onSessionUpdated,
  );
}

export interface PetAttrSyncPreview {
  current: InMoodAsset;
  domainSubCategory?: string;
  domainAttributes: Record<string, unknown>;
  diffs: AttrSyncDiffItem[];
}

export async function preparePetAttrSync(
  session: AuthSession,
  assetUuid: string,
  pet: Pet,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<PetAttrSyncPreview> {
  const current = await getInMoodAsset(session, assetUuid, onSessionUpdated);
  const { domainSubCategory, domainAttributes } = buildPetDomainPayload(pet, {
    existingAttrs: current.domainAttributes,
  });
  const nextSubCategory = domainSubCategory ?? current.domainSubCategory ?? undefined;

  const diffs: AttrSyncDiffItem[] = [];
  if ((current.domainSubCategory ?? null) !== (nextSubCategory ?? null)) {
    diffs.push({
      key: "domainSubCategory",
      label: PET_ATTR_LABELS.domainSubCategory,
      before: formatAttrValue(current.domainSubCategory),
      after: formatAttrValue(nextSubCategory),
    });
  }

  const prevAttrs = current.domainAttributes ?? {};
  const orderedKeys = [
    ...Object.keys(PET_ATTR_LABELS).filter((k) => k !== "domainSubCategory"),
    ...Object.keys(domainAttributes).filter((k) => !(k in PET_ATTR_LABELS)),
    ...Object.keys(prevAttrs).filter((k) => !(k in PET_ATTR_LABELS) && !(k in domainAttributes)),
  ];

  for (const key of orderedKeys) {
    const beforeVal = prevAttrs[key];
    const afterVal = domainAttributes[key];
    if (JSON.stringify(beforeVal ?? null) !== JSON.stringify(afterVal ?? null)) {
      diffs.push({
        key,
        label: PET_ATTR_LABELS[key] ?? key,
        before: formatAttrValue(beforeVal),
        after: formatAttrValue(afterVal),
      });
    }
  }

  return { current, domainSubCategory: nextSubCategory, domainAttributes, diffs };
}

export async function commitPetAttrSync(
  session: AuthSession,
  preview: PetAttrSyncPreview,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const { current, domainSubCategory, domainAttributes } = preview;
  return authedFetch<InMoodAsset>(
    session,
    `/api/assets/${encodeURIComponent(current.uuid)}/domain`,
    {
      method: "PATCH",
      body: JSON.stringify({
        editVersion: current.editVersion,
        domainSubCategory: domainSubCategory ?? null,
        domainAttributes,
      }),
    },
    onSessionUpdated,
  );
}

function asStrArr(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
}

function asLowNeidan(val: unknown): PetLowNeidanItem[] {
  if (!Array.isArray(val)) return [];
  const out: PetLowNeidanItem[] = [];
  for (const row of val) {
    if (row && typeof row === "object") {
      const r = row as Record<string, unknown>;
      const name = typeof r.name === "string" ? r.name.trim() : "";
      if (!name) continue;
      const layer = toFiniteNumber(r.layer as string | number | undefined);
      out.push({ name, layer: layer !== undefined ? Math.trunc(layer) : null });
    } else if (typeof row === "string" && row.trim()) {
      const m = row.trim().match(/^(.+?)(\d+)层$/);
      if (m) out.push({ name: m[1].trim(), layer: Number(m[2]) });
      else out.push({ name: row.trim(), layer: null });
    }
  }
  return out;
}

export function mapInMoodAssetToPetProfile(asset: InMoodAsset, base?: PetProfile): PetProfile {
  const next = base ? structuredClone(base) : createEmptyPetProfile();
  const attrs = (asset.domainAttributes && typeof asset.domainAttributes === "object"
    ? asset.domainAttributes
    : {}) as Record<string, unknown>;

  if (PET_CATEGORIES.includes(asset.domainSubCategory as PetCategory)) {
    next.basic.category = asset.domainSubCategory as PetCategory;
  }
  if (typeof attrs.species === "string" && attrs.species.trim()) next.basic.species = attrs.species.trim();
  if (typeof attrs.serverName === "string" && attrs.serverName.trim()) next.basic.serverName = attrs.serverName.trim();
  const lv = toFiniteNumber(attrs.level as string | number | undefined);
  if (lv !== undefined && lv > 0) next.basic.level = Math.trunc(lv);
  const carryLv = toFiniteNumber(attrs.carryLevel as string | number | undefined);
  if (carryLv !== undefined && carryLv > 0) next.basic.carryLevel = Math.trunc(carryLv);
  if (PET_KINDS.includes(attrs.petType as PetKind)) next.basic.petType = attrs.petType as PetKind;
  if (PET_ELEMENTS.includes(attrs.element as PetElement)) next.basic.element = attrs.element as PetElement;
  if (attrs.lifespan !== undefined && attrs.lifespan !== null && String(attrs.lifespan).trim()) {
    next.basic.lifespan = String(attrs.lifespan).trim();
  }
  if (typeof attrs.lockStatus === "string" && attrs.lockStatus.trim()) next.basic.lockStatus = attrs.lockStatus.trim();
  if (typeof attrs.addPointMode === "string" && attrs.addPointMode.trim()) {
    next.basic.addPointMode = attrs.addPointMode.trim();
  }
  if (typeof attrs.equipSetSkill === "string" && attrs.equipSetSkill.trim()) {
    next.basic.equipSetSkill = attrs.equipSetSkill.trim();
  }

  const custom = attrs.customAttrs && typeof attrs.customAttrs === "object"
    ? (attrs.customAttrs as Record<string, unknown>)
    : {};
  if (typeof custom["佩戴饰品"] === "string") next.basic.hasOrnament = custom["佩戴饰品"] === "是";
  if (typeof custom["染色"] === "string") next.basic.isDyed = custom["染色"] === "是";
  const extraPts = toFiniteNumber(custom["进阶额外属性点"] as string | number | undefined);
  if (extraPts !== undefined) next.advance.extraPotentialPoints = Math.trunc(extraPts);

  const setIntApt = (key: keyof PetProfile["aptitude"], attrKey: string) => {
    const v = toFiniteNumber(attrs[attrKey] as string | number | undefined);
    if (v !== undefined && v >= 0) (next.aptitude[key] as number) = Math.trunc(v);
  };
  setIntApt("attackApt", "attackApt");
  setIntApt("defenseApt", "defenseApt");
  setIntApt("hpApt", "hpApt");
  setIntApt("manaApt", "manaApt");
  setIntApt("speedApt", "speedApt");
  setIntApt("dodgeApt", "dodgeApt");
  const growth = toFiniteNumber(attrs.growth as string | number | undefined);
  if (growth !== undefined && growth > 0) next.aptitude.growth = Math.round(growth * 1000) / 1000;

  const optApt = (key: "yuanxiaoCount" | "qianjinluCount" | "lianshouCount" | "qinglingCount") => {
    const v = toFiniteNumber(attrs[key] as string | number | undefined);
    if (v !== undefined && v >= 0) next.aptitude[key] = Math.trunc(v);
  };
  optApt("yuanxiaoCount");
  optApt("qianjinluCount");
  optApt("lianshouCount");
  optApt("qinglingCount");
  if (typeof attrs.huanseDan === "boolean") next.aptitude.huanseDan = attrs.huanseDan;

  const skCnt = toFiniteNumber(attrs.skillCount as string | number | undefined);
  if (skCnt !== undefined && skCnt >= 0) next.skills.skillCount = Math.trunc(skCnt);
  if (typeof attrs.certifiedSkill === "string" && attrs.certifiedSkill.trim()) {
    next.skills.certifiedSkill = attrs.certifiedSkill.trim();
  }
  const specSk = asStrArr(attrs.specialSkills);
  if (specSk.length > 0) next.skills.specialSkills = specSk;
  const regSk = asStrArr(attrs.skills);
  if (regSk.length > 0) next.skills.regularSkills = regSk;
  const blsSk = asStrArr(attrs.blessingSkills);
  if (blsSk.length > 0) next.skills.blessingSkills = blsSk;

  if (typeof attrs.isAdvanced === "boolean") next.advance.isAdvanced = attrs.isAdvanced;
  const lx = toFiniteNumber(attrs.lingxing as string | number | undefined);
  if (lx !== undefined) next.advance.lingxing = Math.trunc(lx);
  const hlx = toFiniteNumber(attrs.historyLingxing as string | number | undefined);
  if (hlx !== undefined) next.advance.historyLingxing = Math.trunc(hlx);
  if (typeof attrs.trait === "string" && attrs.trait.trim()) next.advance.trait = attrs.trait.trim();
  if (typeof attrs.traitEnabled === "boolean") next.advance.traitEnabled = attrs.traitEnabled;
  if (typeof attrs.traitDesc === "string" && attrs.traitDesc.trim()) next.advance.traitDesc = attrs.traitDesc.trim();
  if (typeof attrs.highNeidan === "string" && attrs.highNeidan.trim()) next.advance.highNeidan = attrs.highNeidan.trim();
  const hnl = toFiniteNumber(attrs.highNeidanLayer as string | number | undefined);
  if (hnl !== undefined) next.advance.highNeidanLayer = Math.trunc(hnl);
  const lowItems = asLowNeidan(attrs.lowNeidanItems ?? attrs.lowNeidan);
  if (lowItems.length > 0) next.advance.lowNeidanItems = lowItems;

  const statKeys = [
    "hp",
    "mana",
    "attack",
    "defense",
    "speed",
    "magicPower",
    "magicDefense",
    "constitution",
    "magicStat",
    "strength",
    "endurance",
    "agilityStat",
    "potential",
  ] as const;
  for (const k of statKeys) {
    const v = toFiniteNumber(attrs[k] as string | number | undefined);
    if (v !== undefined) next.stats[k] = Math.trunc(v);
  }

  next.updatedAt = Date.now();
  return next;
}

export interface PetPullDiffItem {
  key: string;
  group: string;
  label: string;
  before: string;
  after: string;
  apply: (target: PetProfile, source: PetProfile) => void;
}

export interface PetPullPreview {
  asset: InMoodAsset;
  remoteProfile: PetProfile;
  diffs: PetPullDiffItem[];
}

function fmtPullVal(v: unknown): string {
  if (v === undefined || v === null || v === "" || v === 0) return "（空）";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (Array.isArray(v)) return v.length === 0 ? "（空）" : v.join("、");
  return String(v);
}

export async function preparePetPullPreview(
  session: AuthSession,
  assetUuid: string,
  localProfile: PetProfile,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<PetPullPreview> {
  const asset = await getInMoodAsset(session, assetUuid, onSessionUpdated);
  const remoteProfile = mapInMoodAssetToPetProfile(asset);
  const diffs: PetPullDiffItem[] = [];

  const pushField = <T>(
    key: string,
    group: string,
    label: string,
    getVal: (p: PetProfile) => T,
    setVal: (p: PetProfile, val: T) => void,
    format: (v: T) => string = fmtPullVal,
  ) => {
    const bVal = getVal(localProfile);
    const aVal = getVal(remoteProfile);
    if (JSON.stringify(bVal ?? null) === JSON.stringify(aVal ?? null)) return;
    // 远端为空时不主动覆盖本地非空值，除非仅作参考；这里只提议远端有值的变化
    if (aVal === undefined || aVal === null || aVal === "" || aVal === 0 || (Array.isArray(aVal) && aVal.length === 0)) {
      return;
    }
    diffs.push({
      key,
      group,
      label,
      before: format(bVal),
      after: format(aVal),
      apply: (t, s) => setVal(t, structuredClone(getVal(s))),
    });
  };

  pushField("basic.species", "基础信息", "造型", (p) => p.basic.species, (p, v) => (p.basic.species = v));
  pushField("basic.category", "基础信息", "用途分类", (p) => p.basic.category, (p, v) => (p.basic.category = v));
  pushField("basic.level", "基础信息", "等级", (p) => p.basic.level, (p, v) => (p.basic.level = v));
  pushField("basic.petType", "基础信息", "宠物类型", (p) => p.basic.petType, (p, v) => (p.basic.petType = v));
  pushField("basic.element", "基础信息", "五行", (p) => p.basic.element, (p, v) => (p.basic.element = v));
  pushField("basic.lifespan", "基础信息", "寿命", (p) => p.basic.lifespan, (p, v) => (p.basic.lifespan = v));
  pushField("basic.addPointMode", "基础信息", "加点方向", (p) => p.basic.addPointMode, (p, v) => (p.basic.addPointMode = v));
  pushField("basic.equipSetSkill", "基础信息", "套装效果", (p) => p.basic.equipSetSkill, (p, v) => (p.basic.equipSetSkill = v));
  pushField("basic.serverName", "基础信息", "所属区服", (p) => p.basic.serverName, (p, v) => (p.basic.serverName = v));
  pushField("basic.lockStatus", "基础信息", "锁期状态", (p) => p.basic.lockStatus, (p, v) => (p.basic.lockStatus = v));

  pushField("apt.attackApt", "资质成长", "攻击资质", (p) => p.aptitude.attackApt, (p, v) => (p.aptitude.attackApt = v));
  pushField("apt.defenseApt", "资质成长", "防御资质", (p) => p.aptitude.defenseApt, (p, v) => (p.aptitude.defenseApt = v));
  pushField("apt.hpApt", "资质成长", "体力资质", (p) => p.aptitude.hpApt, (p, v) => (p.aptitude.hpApt = v));
  pushField("apt.manaApt", "资质成长", "法力资质", (p) => p.aptitude.manaApt, (p, v) => (p.aptitude.manaApt = v));
  pushField("apt.speedApt", "资质成长", "速度资质", (p) => p.aptitude.speedApt, (p, v) => (p.aptitude.speedApt = v));
  pushField("apt.dodgeApt", "资质成长", "躲避资质", (p) => p.aptitude.dodgeApt, (p, v) => (p.aptitude.dodgeApt = v));
  pushField("apt.growth", "资质成长", "成长率", (p) => p.aptitude.growth, (p, v) => (p.aptitude.growth = v));
  pushField("apt.yuanxiaoCount", "资质成长", "已用元宵", (p) => p.aptitude.yuanxiaoCount, (p, v) => (p.aptitude.yuanxiaoCount = v));
  pushField("apt.lianshouCount", "资质成长", "已用炼兽珍经", (p) => p.aptitude.lianshouCount, (p, v) => (p.aptitude.lianshouCount = v));

  pushField("skills.certifiedSkill", "技能配置", "认证技能", (p) => p.skills.certifiedSkill, (p, v) => (p.skills.certifiedSkill = v));
  pushField("skills.specialSkills", "技能配置", "特殊技能", (p) => p.skills.specialSkills, (p, v) => (p.skills.specialSkills = v));
  pushField("skills.regularSkills", "技能配置", "常规技能", (p) => p.skills.regularSkills, (p, v) => (p.skills.regularSkills = v));
  pushField("skills.blessingSkills", "技能配置", "赐福超级技能", (p) => p.skills.blessingSkills, (p, v) => (p.skills.blessingSkills = v));

  pushField("adv.isAdvanced", "进阶内丹", "是否进阶", (p) => p.advance.isAdvanced, (p, v) => (p.advance.isAdvanced = v));
  pushField("adv.lingxing", "进阶内丹", "当前灵性", (p) => p.advance.lingxing, (p, v) => (p.advance.lingxing = v));
  pushField("adv.trait", "进阶内丹", "特性名称", (p) => p.advance.trait, (p, v) => (p.advance.trait = v));
  pushField("adv.highNeidan", "进阶内丹", "高级内丹", (p) => p.advance.highNeidan, (p, v) => (p.advance.highNeidan = v));
  pushField(
    "adv.lowNeidanItems",
    "进阶内丹",
    "低级内丹",
    (p) => p.advance.lowNeidanItems,
    (p, v) => (p.advance.lowNeidanItems = v),
    (list) => (list.length === 0 ? "（空）" : list.map((x) => (x.layer ? `${x.name}${x.layer}层` : x.name)).join("、")),
  );

  pushField("stats.hp", "面板属性", "气血", (p) => p.stats.hp, (p, v) => (p.stats.hp = v));
  pushField("stats.attack", "面板属性", "攻击", (p) => p.stats.attack, (p, v) => (p.stats.attack = v));
  pushField("stats.defense", "面板属性", "防御", (p) => p.stats.defense, (p, v) => (p.stats.defense = v));
  pushField("stats.speed", "面板属性", "速度", (p) => p.stats.speed, (p, v) => (p.stats.speed = v));
  pushField("stats.magicPower", "面板属性", "法伤/灵力", (p) => p.stats.magicPower, (p, v) => (p.stats.magicPower = v));

  return { asset, remoteProfile, diffs };
}

export function applyPetPullSelection(
  localProfile: PetProfile,
  preview: PetPullPreview,
  selectedKeys: Set<string>,
): PetProfile {
  const next = structuredClone(localProfile);
  for (const d of preview.diffs) {
    if (selectedKeys.has(d.key)) {
      d.apply(next, preview.remoteProfile);
    }
  }
  next.updatedAt = Date.now();
  return next;
}

export function mapInMoodAssetToPetEquip(
  asset: InMoodAsset,
  slot: PetEquipSlot,
  base?: PetEquipItem,
): PetEquipItem {
  const attrs = (asset.domainAttributes && typeof asset.domainAttributes === "object"
    ? asset.domainAttributes
    : {}) as Record<string, unknown>;
  const mainName = typeof attrs.mainAttrName === "string" ? attrs.mainAttrName.trim() : "";
  const rawVal = attrs.mainAttrValue;
  const mainVal = rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== "" ? String(rawVal).trim() : "";
  const mainStats = mainName && mainVal ? `${mainName}+${mainVal.replace(/^\++/, "")}` : base?.mainStats ?? "";

  return {
    slot,
    styleName: (typeof attrs.styleName === "string" && attrs.styleName.trim()) || base?.styleName,
    level: toFiniteNumber(attrs.level as string | number | undefined) ?? base?.level ?? 0,
    durability: toFiniteNumber(attrs.durability as string | number | undefined) ?? base?.durability,
    failedCount: toFiniteNumber(attrs.failedCount as string | number | undefined) ?? base?.failedCount,
    mainStats,
    bonusAttrs: (typeof attrs.bonusAttrs === "string" && attrs.bonusAttrs.trim()) || base?.bonusAttrs || "",
    gemAttr: (typeof attrs.gemAttr === "string" && attrs.gemAttr.trim()) || base?.gemAttr || "",
    gemLevel: toFiniteNumber(attrs.gemLevel as string | number | undefined) ?? base?.gemLevel ?? 0,
    gemDesc: (typeof attrs.gemDesc === "string" && attrs.gemDesc.trim()) || base?.gemDesc || "",
    setSkill: (typeof attrs.setSkill === "string" && attrs.setSkill.trim()) || base?.setSkill || "",
    maker: (typeof attrs.maker === "string" && attrs.maker.trim()) || base?.maker,
    inmoodAssetUuid: asset.uuid,
    cachedAssetName: asset.name,
    cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
  };
}
