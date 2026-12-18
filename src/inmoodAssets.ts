import { SECT_LIST, createEmptyProfile } from "./characterData";
import { authedFetch, type AuthSession } from "./cloudSync";
import type { Account, CharacterProfile, GrowthStage } from "./types";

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
  estimatedValue?: string | number | null;
  valuedAt?: string | null;
  retiredDate?: string | null;
  soldDate?: string | null;
  soldPrice?: string | number | null;
  editVersion: number;
  tags?: string[];
  notes?: string | null;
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

export async function getInMoodAsset(
  session: AuthSession,
  uuid: string,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  return authedFetch<InMoodAsset>(
    session,
    `/api/assets/${encodeURIComponent(uuid)}`,
    { method: "GET" },
    onSessionUpdated,
  );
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

/** 仅更新 InMood 资产的梦幻西游属性字段，完整保留其现有财务字段（购入价、估值、状态等） */
export async function syncCharacterAttrsToInMood(
  session: AuthSession,
  assetUuid: string,
  account: Account,
  profile: CharacterProfile,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<InMoodAsset> {
  const current = await getInMoodAsset(session, assetUuid, onSessionUpdated);
  const { domainSubCategory, domainAttributes } = buildCharacterDomainPayload(account, profile, {
    existingAttrs: current.domainAttributes,
  });

  return authedFetch<InMoodAsset>(
    session,
    `/api/assets/${encodeURIComponent(assetUuid)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        name: current.name,
        emoji: current.emoji ?? null,
        itemType: current.itemType,
        purchaseDate: current.purchaseDate,
        purchasePrice: current.purchasePrice,
        status: current.status,
        retiredDate: current.retiredDate ?? null,
        soldDate: current.soldDate ?? null,
        soldPrice: current.soldPrice ?? null,
        editVersion: current.editVersion,
        tagNames: current.tags ?? [],
        notes: current.notes ?? null,
        domainCode: current.domainCode ?? "mhxy",
        domainCategory: current.domainCategory ?? "character",
        domainSubCategory: domainSubCategory ?? current.domainSubCategory ?? null,
        domainAttributes,
      }),
    },
    onSessionUpdated,
  );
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
