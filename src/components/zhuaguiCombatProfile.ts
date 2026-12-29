/**
 * 战斗阵容先验档案与云 AI 冷启动沉淀（纯 TypeScript，无 DOM / Tauri 依赖，可 Node 单测）。
 *
 * 对应设计：
 * - 快线（本地 ONNX）仅依靠本档案做闭集匹配与换宠监测，绝不阻塞等待云 AI；
 * - 慢线（云 AI）分析战斗图后，将槽位坐标、角色/门派、宝宝造型/昵称、主力技能与别名沉淀至此。
 */

import type { Account, Pet } from "../types";
import type { DamageType } from "./zhuaguiCombat";
import { cosineSimilarity } from "./zhuaguiVision";

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CombatUnitSlot {
  slotKey: string; // e.g. "char:1" | "pet:1"
  role: "char" | "pet";
  slotIndex: 1 | 2 | 3 | 4 | 5;
  boundAccountId?: string;
  boundPetId?: string;
  displayName: string;
  sect?: string;
  species?: string;
  primarySkills: string[];
  damageType: DamageType;
  anchorRect?: NormalizedRect;
  embedding?: number[];
  confidence: number;
  source: "ai" | "manual" | "db";
  updatedAt: number;
}

export interface CombatProfilesStore {
  version: 1;
  slots: Record<string, CombatUnitSlot>;
  nameAliases: Record<string, string>;
  skillAliases: Record<string, string>;
  updatedAt: number;
}

export const EMPTY_COMBAT_PROFILES: CombatProfilesStore = {
  version: 1,
  slots: {},
  nameAliases: {},
  skillAliases: {},
  updatedAt: 0,
};

export interface AiParsedCombatUnit {
  role: "char" | "pet";
  slotIndex: 1 | 2 | 3 | 4 | 5;
  name: string;
  sect: string;
  species: string;
  primarySkill: string;
  damageType: DamageType;
  bbox?: NormalizedRect;
  confidence: number;
}

export interface AiParsedCombatParty {
  units: AiParsedCombatUnit[];
  nameAliases: Record<string, string>;
}

function validUnitBbox(raw: unknown): NormalizedRect | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map(Number);
  if (!nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return undefined;
  const [x1, y1, x2, y2] = nums;
  const w = x2 - x1;
  const h = y2 - y1;
  if (w < 0.03 || h < 0.04 || w > 0.45 || h > 0.45) return undefined;
  return { x: x1, y: y1, w, h };
}

function diceSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.includes(s2) || s2.includes(s1)) {
    return Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length);
  }
  const chars = new Set(s1);
  let common = 0;
  for (const ch of s2) {
    if (chars.has(ch)) common += 1;
  }
  return (2 * common) / (s1.length + s2.length);
}

export function normalizeCombatProfilesStore(raw: unknown): CombatProfilesStore {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_COMBAT_PROFILES, updatedAt: Date.now() };
  }
  const obj = raw as Partial<CombatProfilesStore>;
  const slots: Record<string, CombatUnitSlot> = {};
  if (obj.slots && typeof obj.slots === "object") {
    for (const [key, val] of Object.entries(obj.slots)) {
      if (!val || typeof val !== "object") continue;
      const v = val as Partial<CombatUnitSlot>;
      if (
        (v.role !== "char" && v.role !== "pet") ||
        typeof v.slotIndex !== "number" ||
        v.slotIndex < 1 ||
        v.slotIndex > 5 ||
        typeof v.displayName !== "string"
      ) {
        continue;
      }
      slots[key] = {
        slotKey: key,
        role: v.role,
        slotIndex: v.slotIndex as 1 | 2 | 3 | 4 | 5,
        ...(typeof v.boundAccountId === "string" ? { boundAccountId: v.boundAccountId } : {}),
        ...(typeof v.boundPetId === "string" ? { boundPetId: v.boundPetId } : {}),
        displayName: v.displayName.trim(),
        ...(typeof v.sect === "string" && v.sect.trim() ? { sect: v.sect.trim() } : {}),
        ...(typeof v.species === "string" && v.species.trim() ? { species: v.species.trim() } : {}),
        primarySkills: Array.isArray(v.primarySkills)
          ? v.primarySkills.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          : [],
        damageType:
          v.damageType === "physical" ||
          v.damageType === "magic" ||
          v.damageType === "fixed"
            ? v.damageType
            : "unknown",
        ...(v.anchorRect ? { anchorRect: v.anchorRect } : {}),
        ...(Array.isArray(v.embedding) && v.embedding.length >= 64 ? { embedding: v.embedding } : {}),
        confidence: typeof v.confidence === "number" && Number.isFinite(v.confidence) ? v.confidence : 0.8,
        source: v.source === "manual" || v.source === "db" ? v.source : "ai",
        updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : Date.now(),
      };
    }
  }
  const cleanAliases = (m: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!m || typeof m !== "object") return out;
    for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
      if (typeof v === "string" && k.trim() && v.trim()) {
        out[k.trim()] = v.trim();
      }
    }
    return out;
  };
  return {
    version: 1,
    slots,
    nameAliases: cleanAliases(obj.nameAliases),
    skillAliases: cleanAliases(obj.skillAliases),
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
  };
}

/** 构造脱敏后的本地账号/宝宝闭集摘要，提供给云 AI 教师做精准对齐 */
export function buildRosterContextForAi(
  accounts: readonly Account[],
  pets: readonly Pet[],
): string {
  const accLines = accounts.slice(0, 10).map((a, idx) => {
    const nick = a.profile?.basic.nickname?.trim() || a.name;
    const sect = a.profile?.basic.sect?.trim() || "未知门派";
    const role = a.profile?.basic.role?.trim() || "";
    return `角色${idx + 1}: ${nick}（${sect}${role ? `·${role}` : ""}）`;
  });
  const petLines = pets.slice(0, 20).map((p, idx) => {
    const sp = p.profile.basic.species?.trim() || "未知造型";
    const cat = p.profile.basic.category?.trim() || "";
    const skills = [...p.profile.skills.specialSkills, ...p.profile.skills.regularSkills]
      .slice(0, 4)
      .join("/");
    return `宝宝${idx + 1}: ${p.name}（${sp}${cat ? `·${cat}` : ""}${skills ? `·技能:${skills}` : ""}）`;
  });
  return [...accLines, ...petLines].join("\n");
}

export function parseAiCombatPartyResponse(raw: string): AiParsedCombatParty | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as {
      units?: unknown[];
      nameAliases?: Record<string, unknown>;
    };
    if (!Array.isArray(parsed.units)) return null;
    const units: AiParsedCombatUnit[] = [];
    for (const item of parsed.units) {
      if (!item || typeof item !== "object") continue;
      const u = item as Record<string, unknown>;
      const role = u.role === "char" || u.role === "pet" ? u.role : null;
      const slotIndex =
        typeof u.slotIndex === "number" && u.slotIndex >= 1 && u.slotIndex <= 5
          ? (Math.trunc(u.slotIndex) as 1 | 2 | 3 | 4 | 5)
          : null;
      if (!role || !slotIndex) continue;
      const dmg =
        u.damageType === "physical" || u.damageType === "magic" || u.damageType === "fixed"
          ? u.damageType
          : "unknown";
      units.push({
        role,
        slotIndex,
        name: typeof u.name === "string" ? u.name.trim() : "",
        sect: typeof u.sect === "string" ? u.sect.trim() : "",
        species: typeof u.species === "string" ? u.species.trim() : "",
        primarySkill: typeof u.primarySkill === "string" ? u.primarySkill.trim() : "",
        damageType: dmg,
        bbox: validUnitBbox(u.bbox),
        confidence:
          typeof u.confidence === "number" && Number.isFinite(u.confidence)
            ? Math.max(0, Math.min(1, u.confidence))
            : 0.75,
      });
    }
    const nameAliases: Record<string, string> = {};
    if (parsed.nameAliases && typeof parsed.nameAliases === "object") {
      for (const [k, v] of Object.entries(parsed.nameAliases)) {
        if (typeof v === "string" && k.trim() && v.trim()) {
          nameAliases[k.trim()] = v.trim();
        }
      }
    }
    return { units, nameAliases };
  } catch {
    return null;
  }
}

export function matchClosedSetAccount(
  observedName: string,
  accounts: readonly Account[],
): Account | null {
  const clean = observedName.trim();
  if (!clean || accounts.length === 0) return null;
  let best: { acc: Account; score: number } | null = null;
  for (const acc of accounts) {
    const candidates = [acc.name, acc.profile?.basic.nickname ?? ""].filter(Boolean);
    for (const c of candidates) {
      const score = diceSimilarity(clean, c);
      if (score >= 0.65 && (!best || score > best.score)) {
        best = { acc, score };
      }
    }
  }
  return best?.acc ?? null;
}

export function matchClosedSetPet(
  observedName: string,
  observedSpecies: string,
  pets: readonly Pet[],
): Pet | null {
  const cleanName = observedName.trim();
  const cleanSpecies = observedSpecies.trim();
  if ((!cleanName && !cleanSpecies) || pets.length === 0) return null;
  let best: { pet: Pet; score: number } | null = null;
  for (const pet of pets) {
    let score = cleanName ? diceSimilarity(cleanName, pet.name) : 0;
    if (cleanSpecies && pet.profile.basic.species) {
      const spScore = diceSimilarity(cleanSpecies, pet.profile.basic.species);
      if (spScore >= 0.8) score = Math.min(1, score + 0.15);
      else if (score >= 0.65 && spScore < 0.4) score -= 0.15;
    }
    if (score >= 0.62 && (!best || score > best.score)) {
      best = { pet, score };
    }
  }
  return best?.pet ?? null;
}

export function mergeCombatPartyFromAi(
  store: CombatProfilesStore,
  parsed: AiParsedCombatParty,
  accounts: readonly Account[],
  pets: readonly Pet[],
  embeddingsBySlotKey: Readonly<Record<string, number[]>> = {},
): CombatProfilesStore {
  const now = Date.now();
  const nextSlots = { ...store.slots };
  for (const u of parsed.units) {
    if (u.confidence < 0.45) continue;
    const slotKey = `${u.role}:${u.slotIndex}`;
    const prev = nextSlots[slotKey];
    const matchedAcc = u.role === "char" ? matchClosedSetAccount(u.name, accounts) : null;
    const matchedPet = u.role === "pet" ? matchClosedSetPet(u.name, u.species, pets) : null;

    const displayName =
      matchedAcc?.profile?.basic.nickname?.trim() ||
      matchedAcc?.name ||
      matchedPet?.name ||
      u.name ||
      prev?.displayName ||
      `${u.role === "char" ? "角色" : "召唤兽"}${u.slotIndex}`;

    const sect = matchedAcc?.profile?.basic.sect?.trim() || u.sect || prev?.sect;
    const species = matchedPet?.profile.basic.species?.trim() || u.species || prev?.species;

    const skillSet = new Set(prev?.primarySkills ?? []);
    if (u.primarySkill) skillSet.add(u.primarySkill);

    nextSlots[slotKey] = {
      slotKey,
      role: u.role,
      slotIndex: u.slotIndex,
      ...(matchedAcc ? { boundAccountId: matchedAcc.id } : prev?.boundAccountId ? { boundAccountId: prev.boundAccountId } : {}),
      ...(matchedPet ? { boundPetId: matchedPet.id } : prev?.boundPetId ? { boundPetId: prev.boundPetId } : {}),
      displayName,
      ...(sect ? { sect } : {}),
      ...(species ? { species } : {}),
      primarySkills: [...skillSet].slice(0, 6),
      damageType: u.damageType !== "unknown" ? u.damageType : prev?.damageType ?? "unknown",
      anchorRect: u.bbox ?? prev?.anchorRect,
      embedding: embeddingsBySlotKey[slotKey] ?? prev?.embedding,
      confidence: u.confidence,
      source: "ai",
      updatedAt: now,
    };
  }

  return {
    version: 1,
    slots: nextSlots,
    nameAliases: { ...store.nameAliases, ...parsed.nameAliases },
    skillAliases: { ...store.skillAliases },
    updatedAt: now,
  };
}

/** 监测战斗中召唤兽槽位是否换宠：本地向量相似度低于阈值则触发换宠提醒 */
export function detectPetSlotSwitch(
  slot: CombatUnitSlot | undefined,
  currentEmbedding: readonly number[],
  minScore = 0.8,
): { switched: boolean; similarity: number } {
  if (!slot?.embedding || slot.embedding.length < 64 || currentEmbedding.length < 64) {
    return { switched: false, similarity: 0 };
  }
  const similarity = cosineSimilarity(slot.embedding, currentEmbedding);
  return {
    switched: similarity < minScore,
    similarity: Number(similarity.toFixed(3)),
  };
}
