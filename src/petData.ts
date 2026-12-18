import type {
  Pet,
  PetCategory,
  PetElement,
  PetEquipItem,
  PetEquipSlot,
  PetKind,
  PetLowNeidanItem,
  PetProfile,
} from "./types";

export const PET_CATEGORIES: PetCategory[] = ["攻宠", "法宠", "血/配速宠", "神兽", "个性/特殊宠", "胚子"];
export const PET_KINDS: PetKind[] = ["宝宝", "野生", "变异", "神兽", "泡泡灵仙"];
export const PET_ELEMENTS: PetElement[] = ["金", "木", "水", "火", "土"];

export const PET_EQUIP_SLOTS: { slot: PetEquipSlot; label: string }[] = [
  { slot: "collar", label: "项圈" },
  { slot: "armor", label: "铠甲" },
  { slot: "bracer", label: "护腕" },
];

export const PET_EQUIP_GEM_ATTRS = ["速度", "伤害", "灵力", "气血", "防御", "躲避", "命中率"];

export function createEmptyPetEquip(slot: PetEquipSlot): PetEquipItem {
  return {
    slot,
    level: 0,
    mainStats: "",
    bonusAttrs: "",
    gemAttr: "",
    gemLevel: 0,
    gemDesc: "",
    setSkill: "",
  };
}

export function createEmptyPetProfile(): PetProfile {
  return {
    basic: {
      species: "",
      level: 0,
      petType: "宝宝",
    },
    aptitude: {
      attackApt: 0,
      defenseApt: 0,
      hpApt: 0,
      manaApt: 0,
      speedApt: 0,
      dodgeApt: 0,
      growth: 0,
    },
    skills: {
      specialSkills: [],
      regularSkills: [],
      blessingSkills: [],
    },
    advance: {
      isAdvanced: false,
      lowNeidanItems: [],
    },
    stats: {},
    equipments: PET_EQUIP_SLOTS.map((s) => createEmptyPetEquip(s.slot)),
    updatedAt: 0,
  };
}

function intNum(v: unknown, min = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.trunc(n));
}

function optInt(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

function floatNum(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 1000) / 1000;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function strArr(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") continue;
    const t = item.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export function normalizePetProfile(raw: unknown): PetProfile {
  const base = createEmptyPetProfile();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;

  if (r.basic && typeof r.basic === "object") {
    const b = r.basic as Record<string, unknown>;
    const cat = PET_CATEGORIES.includes(b.category as PetCategory) ? (b.category as PetCategory) : undefined;
    const kind = PET_KINDS.includes(b.petType as PetKind) ? (b.petType as PetKind) : "宝宝";
    const elem = PET_ELEMENTS.includes(b.element as PetElement) ? (b.element as PetElement) : undefined;
    base.basic = {
      species: str(b.species),
      ...(cat ? { category: cat } : {}),
      ...(str(b.serverName) ? { serverName: str(b.serverName) } : {}),
      level: intNum(b.level),
      ...(optInt(b.carryLevel) !== undefined ? { carryLevel: optInt(b.carryLevel) } : {}),
      petType: kind,
      ...(elem ? { element: elem } : {}),
      ...(str(b.lifespan) ? { lifespan: str(b.lifespan) } : {}),
      ...(str(b.lockStatus) ? { lockStatus: str(b.lockStatus) } : {}),
      ...(typeof b.hasOrnament === "boolean" ? { hasOrnament: b.hasOrnament } : {}),
      ...(typeof b.isDyed === "boolean" ? { isDyed: b.isDyed } : {}),
      ...(str(b.addPointMode) ? { addPointMode: str(b.addPointMode) } : {}),
      ...(str(b.equipSetSkill) ? { equipSetSkill: str(b.equipSetSkill) } : {}),
    };
  }

  if (r.aptitude && typeof r.aptitude === "object") {
    const a = r.aptitude as Record<string, unknown>;
    base.aptitude = {
      attackApt: intNum(a.attackApt),
      defenseApt: intNum(a.defenseApt),
      hpApt: intNum(a.hpApt),
      manaApt: intNum(a.manaApt),
      speedApt: intNum(a.speedApt),
      dodgeApt: intNum(a.dodgeApt),
      growth: floatNum(a.growth),
      ...(optInt(a.yuanxiaoCount) !== undefined ? { yuanxiaoCount: optInt(a.yuanxiaoCount) } : {}),
      ...(optInt(a.qianjinluCount) !== undefined ? { qianjinluCount: optInt(a.qianjinluCount) } : {}),
      ...(optInt(a.lianshouCount) !== undefined ? { lianshouCount: optInt(a.lianshouCount) } : {}),
      ...(optInt(a.qinglingCount) !== undefined ? { qinglingCount: optInt(a.qinglingCount) } : {}),
      ...(typeof a.huanseDan === "boolean" ? { huanseDan: a.huanseDan } : {}),
    };
  }

  if (r.skills && typeof r.skills === "object") {
    const s = r.skills as Record<string, unknown>;
    base.skills = {
      ...(optInt(s.skillCount) !== undefined ? { skillCount: optInt(s.skillCount) } : {}),
      ...(str(s.certifiedSkill) ? { certifiedSkill: str(s.certifiedSkill) } : {}),
      specialSkills: strArr(s.specialSkills),
      regularSkills: strArr(s.regularSkills),
      blessingSkills: strArr(s.blessingSkills),
    };
  }

  if (r.advance && typeof r.advance === "object") {
    const adv = r.advance as Record<string, unknown>;
    const lowNeidanItems: PetLowNeidanItem[] = Array.isArray(adv.lowNeidanItems)
      ? adv.lowNeidanItems
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
          .map((x) => ({
            name: str(x.name),
            layer: optInt(x.layer) ?? null,
          }))
          .filter((x) => x.name.length > 0)
      : [];

    base.advance = {
      isAdvanced: Boolean(adv.isAdvanced),
      ...(optInt(adv.lingxing) !== undefined ? { lingxing: optInt(adv.lingxing) } : {}),
      ...(optInt(adv.historyLingxing) !== undefined ? { historyLingxing: optInt(adv.historyLingxing) } : {}),
      ...(optInt(adv.extraPotentialPoints) !== undefined
        ? { extraPotentialPoints: optInt(adv.extraPotentialPoints) }
        : {}),
      ...(str(adv.trait) ? { trait: str(adv.trait) } : {}),
      ...(typeof adv.traitEnabled === "boolean" ? { traitEnabled: adv.traitEnabled } : {}),
      ...(str(adv.traitDesc) ? { traitDesc: str(adv.traitDesc) } : {}),
      ...(str(adv.highNeidan) ? { highNeidan: str(adv.highNeidan) } : {}),
      ...(optInt(adv.highNeidanLayer) !== undefined ? { highNeidanLayer: optInt(adv.highNeidanLayer) } : {}),
      lowNeidanItems,
    };
  }

  if (r.stats && typeof r.stats === "object") {
    const st = r.stats as Record<string, unknown>;
    const keys = [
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
    for (const k of keys) {
      const val = optInt(st[k]);
      if (val !== undefined) base.stats[k] = val;
    }
  }

  if (Array.isArray(r.equipments)) {
    const bySlot = new Map<PetEquipSlot, PetEquipItem>();
    for (const item of r.equipments) {
      if (!item || typeof item !== "object") continue;
      const e = item as Record<string, unknown>;
      const slot = PET_EQUIP_SLOTS.find((s) => s.slot === e.slot)?.slot;
      if (!slot) continue;
      const price =
        typeof e.cachedPurchasePrice === "number" && Number.isFinite(e.cachedPurchasePrice)
          ? e.cachedPurchasePrice
          : undefined;
      bySlot.set(slot, {
        slot,
        ...(str(e.styleName) ? { styleName: str(e.styleName) } : {}),
        level: intNum(e.level),
        ...(optInt(e.durability) !== undefined ? { durability: optInt(e.durability) } : {}),
        ...(optInt(e.failedCount) !== undefined ? { failedCount: optInt(e.failedCount) } : {}),
        mainStats: str(e.mainStats),
        bonusAttrs: str(e.bonusAttrs),
        gemAttr: str(e.gemAttr),
        gemLevel: intNum(e.gemLevel),
        gemDesc: str(e.gemDesc),
        setSkill: str(e.setSkill),
        ...(str(e.maker) ? { maker: str(e.maker) } : {}),
        ...(str(e.inmoodAssetUuid) ? { inmoodAssetUuid: str(e.inmoodAssetUuid) } : {}),
        ...(str(e.cachedAssetName) ? { cachedAssetName: str(e.cachedAssetName) } : {}),
        ...(price !== undefined ? { cachedPurchasePrice: price } : {}),
      });
    }
    base.equipments = base.equipments.map((def) => bySlot.get(def.slot) ?? def);
  }

  if (str(r.note)) base.note = str(r.note);
  base.updatedAt = intNum(r.updatedAt);
  return base;
}

export function normalizePet(raw: unknown): Pet | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id) return null;
  const profile = normalizePetProfile(r.profile);
  const name = str(r.name) || profile.basic.species || "未命名召唤兽";
  let assetLink: Pet["assetLink"] | undefined;
  if (r.assetLink && typeof r.assetLink === "object") {
    const al = r.assetLink as Record<string, unknown>;
    const assetUuid = str(al.assetUuid);
    const accountBookUuid = str(al.accountBookUuid);
    if (assetUuid && accountBookUuid) {
      const price =
        typeof al.cachedPurchasePrice === "number" && Number.isFinite(al.cachedPurchasePrice)
          ? al.cachedPurchasePrice
          : undefined;
      const status =
        al.cachedStatus === "active" || al.cachedStatus === "retired" || al.cachedStatus === "sold"
          ? al.cachedStatus
          : undefined;
      assetLink = {
        assetUuid,
        accountBookUuid,
        ...(str(al.bizId) ? { bizId: str(al.bizId) } : {}),
        ...(str(al.cachedName) ? { cachedName: str(al.cachedName) } : {}),
        ...(price !== undefined ? { cachedPurchasePrice: price } : {}),
        ...(status ? { cachedStatus: status } : {}),
        ...(optInt(al.syncedAt) !== undefined ? { syncedAt: optInt(al.syncedAt) } : {}),
      };
    }
  }
  return {
    id,
    name,
    profile,
    ...(assetLink ? { assetLink } : {}),
    updatedAt: intNum(r.updatedAt) || profile.updatedAt || Date.now(),
  };
}

export function isPetEquipBlank(eq: PetEquipItem): boolean {
  return (
    eq.level <= 0 &&
    eq.gemLevel <= 0 &&
    !eq.mainStats.trim() &&
    !(eq.bonusAttrs ?? "").trim() &&
    !(eq.setSkill ?? "").trim() &&
    !(eq.styleName ?? "").trim()
  );
}
