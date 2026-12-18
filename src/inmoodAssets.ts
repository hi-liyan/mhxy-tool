import { SECT_LIST, createEmptyProfile } from "./characterData";
import { authedFetch, type AuthSession } from "./cloudSync";
import type { Account, CharacterEquipment, CharacterProfile, EquipmentSlot, GrowthStage } from "./types";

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
  estimatedValue?: string | number | null;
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
    estimatedValue?: number;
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
        ...(params.estimatedValue !== undefined ? { estimatedValue: params.estimatedValue } : {}),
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

/** 仅更新 InMood 资产的梦幻西游属性字段，完整保留其现有财务字段（购入价、估值、状态等） */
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
    inmoodAssetUuid: asset.uuid,
    cachedAssetName: asset.name,
    cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
    cachedEstimatedValue: toFiniteNumber(asset.estimatedValue),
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
