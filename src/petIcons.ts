import rawCatalog from "./cbgCatalog.json";
import type { PetEquipSlot, PetKind } from "./types";

interface CbgCatalogRow {
  id: string;
  category: string;
  subCategory: string;
  slot: string | null;
  level: number | null;
  name: string;
  variant: boolean | null;
  iconPath: string;
}

const CATALOG = rawCatalog as CbgCatalogRow[];

const PET_MODULES = import.meta.glob("./assets/cbg/pets/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const PET_SKILL_MODULES = import.meta.glob("./assets/cbg/pet_skills/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const PET_EQUIP_MODULES = import.meta.glob("./assets/cbg/pet_equips/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const MATERIAL_MODULES = import.meta.glob("./assets/cbg/materials/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const PET_NORMAL_BY_NAME = new Map<string, string>();
const PET_VARIANT_BY_NAME = new Map<string, string>();
const PET_SKILL_BY_NAME = new Map<string, string>();
const PET_NEIDAN_BY_NAME = new Map<string, string>();
const PET_EQUIP_ENTRIES: { id: string; name: string; url: string }[] = [];

const HIGH_NEIDAN_SET = new Set([
  "神机步",
  "腾挪劲",
  "玄武躯",
  "龙胄铠",
  "玉砥柱",
  "碎甲刃",
  "阴阳护",
  "凛冽气",
  "舍身击",
  "电魂闪",
  "通灵法",
  "双星爆",
  "催心浪",
  "隐匿击",
  "血债偿",
  "生死决",
  "朱雀甲",
  "棱光镜",
  "燎原势",
  "破竹锋",
  "磐石壁",
]);

const speciesSet = new Set<string>();
const skillSet = new Set<string>();
const highNeidanSet = new Set<string>();
const lowNeidanSet = new Set<string>();

for (const row of CATALOG) {
  if (row.category === "pet") {
    const url = PET_MODULES[row.iconPath];
    if (url) {
      speciesSet.add(row.name);
      if (row.variant) {
        if (!PET_VARIANT_BY_NAME.has(row.name)) PET_VARIANT_BY_NAME.set(row.name, url);
      } else {
        if (!PET_NORMAL_BY_NAME.has(row.name)) PET_NORMAL_BY_NAME.set(row.name, url);
      }
    }
  } else if (row.category === "pet_skill") {
    const url = PET_SKILL_MODULES[row.iconPath];
    if (url) {
      skillSet.add(row.name);
      if (!PET_SKILL_BY_NAME.has(row.name)) PET_SKILL_BY_NAME.set(row.name, url);
    }
  } else if (row.category === "pet_equip") {
    const url = PET_EQUIP_MODULES[row.iconPath];
    if (url) {
      PET_EQUIP_ENTRIES.push({ id: row.id, name: row.name, url });
    }
  } else if (row.category === "material" && row.subCategory === "neidan") {
    const url = MATERIAL_MODULES[row.iconPath];
    if (url) {
      if (!PET_NEIDAN_BY_NAME.has(row.name)) PET_NEIDAN_BY_NAME.set(row.name, url);
      if (HIGH_NEIDAN_SET.has(row.name)) highNeidanSet.add(row.name);
      else lowNeidanSet.add(row.name);
    }
  }
}

export const PET_SPECIES_OPTIONS: string[] = Array.from(speciesSet).sort((a, b) => a.localeCompare(b, "zh-CN"));
export const PET_SKILL_OPTIONS: string[] = Array.from(skillSet).sort((a, b) => a.localeCompare(b, "zh-CN"));
export const PET_EQUIP_STYLE_OPTIONS: string[] = Array.from(new Set(PET_EQUIP_ENTRIES.map((e) => e.name)));
export const PET_HIGH_NEIDAN_OPTIONS: string[] = Array.from(highNeidanSet).sort((a, b) => a.localeCompare(b, "zh-CN"));
export const PET_LOW_NEIDAN_OPTIONS: string[] = Array.from(lowNeidanSet).sort((a, b) => a.localeCompare(b, "zh-CN"));

/** 解析召唤兽内丹图标 URL（支持高级内丹与低级内丹） */
export function resolvePetNeidanIcon(name: string): string | null {
  const key = name.trim();
  if (!key) return null;
  const exact = PET_NEIDAN_BY_NAME.get(key);
  if (exact) return exact;
  for (const [k, url] of PET_NEIDAN_BY_NAME.entries()) {
    if (key.includes(k) || k.includes(key)) return url;
  }
  return null;
}

/** 解析召唤兽造型头像 URL（变异类型优先匹配 variant=true 条目） */
export function resolvePetAvatar(species?: string, petType?: PetKind): string | null {
  const key = (species ?? "").trim();
  if (!key) return null;
  if (petType === "变异") {
    const v = PET_VARIANT_BY_NAME.get(key);
    if (v) return v;
  }
  const exact = PET_NORMAL_BY_NAME.get(key) ?? PET_VARIANT_BY_NAME.get(key);
  if (exact) return exact;
  for (const [name, url] of PET_NORMAL_BY_NAME.entries()) {
    if (key.includes(name) || name.includes(key)) return url;
  }
  return null;
}

/** 解析召唤兽技能图标 URL（支持常规/特殊/认证/赐福超级技能） */
export function resolvePetSkillIcon(skillName: string): string | null {
  const key = skillName.trim();
  if (!key) return null;
  const exact = PET_SKILL_BY_NAME.get(key);
  if (exact) return exact;
  if (key.startsWith("超级")) {
    const stripped = key.slice(2);
    const base = PET_SKILL_BY_NAME.get(stripped);
    if (base) return base;
  }
  for (const [name, url] of PET_SKILL_BY_NAME.entries()) {
    if (key.includes(name) || name.includes(key)) return url;
  }
  return null;
}

const SLOT_PREFIX: Record<PetEquipSlot, string> = {
  armor: "91",
  collar: "92",
  bracer: "93",
};

/** 解析召唤兽装备图标 URL（支持按造型名称、槽位编号前缀与等级档位匹配） */
export function resolvePetEquipIcon(
  styleName: string | undefined,
  slot: PetEquipSlot,
  level?: number,
): string | null {
  const prefix = SLOT_PREFIX[slot];
  const slotEntries = PET_EQUIP_ENTRIES.filter((e) => e.id.startsWith(prefix));
  const pool = slotEntries.length > 0 ? slotEntries : PET_EQUIP_ENTRIES;

  const style = (styleName ?? "").trim();
  if (style) {
    const exact = pool.find((e) => e.name === style) ?? PET_EQUIP_ENTRIES.find((e) => e.name === style);
    if (exact) return exact.url;
    const fuzzy =
      pool.find((e) => style.includes(e.name) || e.name.includes(style)) ??
      PET_EQUIP_ENTRIES.find((e) => style.includes(e.name) || e.name.includes(style));
    if (fuzzy) return fuzzy.url;
  }

  if (level && level > 0 && slotEntries.length > 0) {
    const tier = Math.min(16, Math.max(1, Math.round((level - 5) / 10) + 1));
    const targetId = `${prefix}${String(tier).padStart(2, "0")}`;
    const byTier = slotEntries.find((e) => e.id === targetId);
    if (byTier) return byTier.url;
  }

  return slotEntries.find((e) => e.id === `${prefix}12`)?.url ?? pool[0]?.url ?? null;
}
