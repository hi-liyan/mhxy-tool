import rawCatalog from "./cbgCatalog.json";
import { isEquipmentBlank } from "./inmoodAssets";
import type { CharacterEquipment, EquipmentSlot } from "./types";

export interface CbgCatalogEntry {
  id: string;
  category: string;
  subCategory: string;
  slot: EquipmentSlot | null;
  level: number | null;
  name: string;
  variant: boolean | null;
  iconPath: string;
  source: string;
}

export interface EquipmentCatalogEntry {
  id: string;
  slot: EquipmentSlot;
  level: number;
  name: string;
}

const ALL_CATALOG = rawCatalog as CbgCatalogEntry[];
const CATALOG: EquipmentCatalogEntry[] = ALL_CATALOG.filter(
  (e): e is CbgCatalogEntry & { slot: EquipmentSlot; level: number } =>
    (e.category === "equipment" || e.category === "ling_shi") && e.slot !== null && e.level !== null,
).map((e) => ({
  id: e.id,
  slot: e.slot,
  level: e.level,
  name: e.name,
}));

const ICON_MODULES = import.meta.glob("./assets/cbg/equipments/*.{gif,png,jpg}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const BY_SLOT = new Map<EquipmentSlot, EquipmentCatalogEntry[]>();
for (const entry of CATALOG) {
  const list = BY_SLOT.get(entry.slot) ?? [];
  list.push(entry);
  BY_SLOT.set(entry.slot, list);
}

/** 常见同音/异形造型名别名映射（如玩家常把“明月珰”写成“明月珧”） */
const STYLE_ALIASES: Record<string, string[]> = {
  明月珰: ["明月珧"],
};

function iconUrlById(id: string): string | null {
  return (
    ICON_MODULES[`./assets/cbg/equipments/${id}.gif`] ??
    ICON_MODULES[`./assets/cbg/equipments/${id}.png`] ??
    ICON_MODULES[`./assets/cbg/equipments/${id}.jpg`] ??
    null
  );
}

function matchesEntryName(haystack: string, name: string): boolean {
  if (!haystack || !name) return false;
  if (haystack.includes(name)) return true;
  const aliases = STYLE_ALIASES[name];
  return aliases ? aliases.some((a) => haystack.includes(a)) : false;
}

/**
 * 根据本地装备信息与关联资产名/备注，模糊匹配并返回对应的装备图标 URL。
 * 未填写任何属性且未关联资产时返回 null。
 */
export function resolveEquipmentIcon(
  eq: Partial<CharacterEquipment> | undefined,
  slot: EquipmentSlot,
): { url: string; matchedName: string; matchedLevel: number } | null {
  if (!eq) return null;
  const hasBlankCheckTarget = {
    level: eq.level ?? 0,
    gemLevel: eq.gemLevel ?? 0,
    mainStats: eq.mainStats ?? "",
    subStats: eq.subStats,
    specialSkill: eq.specialSkill,
    specialEffect: eq.specialEffect,
    runes: eq.runes,
    setEffect: eq.setEffect,
  };
  const hasAsset = Boolean(eq.inmoodAssetUuid || eq.cachedAssetName || eq.styleName);
  if (isEquipmentBlank(hasBlankCheckTarget) && !hasAsset) {
    return null;
  }

  const candidates = BY_SLOT.get(slot);
  if (!candidates || candidates.length === 0) return null;

  const searchFields = [
    eq.styleName ?? "",
    eq.cachedAssetName ?? "",
    eq.mainStats ?? "",
    eq.subStats ?? "",
    eq.specialSkill ?? "",
    eq.specialEffect ?? "",
    eq.runes ?? "",
    eq.setEffect ?? "",
  ]
    .map((s) => s.trim())
    .filter(Boolean);

  const lv = eq.level ?? 0;

  // 1. 造型名模糊匹配（按名称长度降序，同级别优先）
  if (searchFields.length > 0) {
    const sortedByLen = [...candidates].sort((a, b) => {
      const aSameLv = lv > 0 && a.level === lv ? 1 : 0;
      const bSameLv = lv > 0 && b.level === lv ? 1 : 0;
      if (aSameLv !== bSameLv) return bSameLv - aSameLv;
      return b.name.length - a.name.length;
    });
    for (const field of searchFields) {
      for (const entry of sortedByLen) {
        if (matchesEntryName(field, entry.name)) {
          const url = iconUrlById(entry.id);
          if (url) return { url, matchedName: entry.name, matchedLevel: entry.level };
        }
      }
    }
  }

  // 2. 从资产名或本地文本中提取等级（当 eq.level 为 0 时兜底）
  let effectiveLv = lv;
  if (effectiveLv <= 0) {
    for (const field of searchFields) {
      const m = field.match(/(?:^|[^\d])(60|70|80|90|100|110|120|130|140|150|160)(?:级|[^\d]|$)/);
      if (m) {
        effectiveLv = Number(m[1]);
        break;
      }
    }
  }

  // 3. 按等级匹配同类装备默认图标（先精确，再向下取整10级，再最近等级）
  if (effectiveLv > 0) {
    const exact = candidates.find((c) => c.level === effectiveLv);
    if (exact) {
      const url = iconUrlById(exact.id);
      if (url) return { url, matchedName: exact.name, matchedLevel: exact.level };
    }
    const floored = Math.floor(effectiveLv / 10) * 10;
    const floorMatch = candidates.find((c) => c.level === floored);
    if (floorMatch) {
      const url = iconUrlById(floorMatch.id);
      if (url) return { url, matchedName: floorMatch.name, matchedLevel: floorMatch.level };
    }
    const nearest = [...candidates].sort((a, b) => Math.abs(a.level - effectiveLv) - Math.abs(b.level - effectiveLv))[0];
    if (nearest) {
      const url = iconUrlById(nearest.id);
      if (url) return { url, matchedName: nearest.name, matchedLevel: nearest.level };
    }
  }

  // 4. 已关联资产但未识别出等级/造型时，返回该部位默认图标（优先 80/100 级）
  const fallback = candidates.find((c) => c.level === 80) ?? candidates.find((c) => c.level === 100) ?? candidates[0];
  const url = fallback ? iconUrlById(fallback.id) : null;
  return url ? { url, matchedName: fallback.name, matchedLevel: fallback.level } : null;
}
