import {
  EQUIPMENT_SLOTS,
  GROWTH_STAGES,
  createEmptyProfile,
  normalizeCharacterProfile,
} from "./characterData";
import type {
  CharacterEquipment,
  CharacterProfile,
  CharacterTreasure,
  EquipmentSlot,
  GrowthStage,
} from "./types";

export type ProfileSectionKey =
  | "basic"
  | "charCultivation"
  | "petCultivation"
  | "sectSkills"
  | "gangSkills"
  | "storySkills"
  | "meridian"
  | "treasures"
  | "equipments";

export const PROFILE_SECTION_LABELS: Record<ProfileSectionKey, string> = {
  basic: "基础与资产",
  charCultivation: "人物修炼",
  petCultivation: "召唤兽修炼",
  sectSkills: "师门技能",
  gangSkills: "帮派技能",
  storySkills: "剧情技能",
  meridian: "乾元丹与经脉",
  treasures: "法宝与灵宝",
  equipments: "装备与灵饰",
};

export type DraftFieldKind =
  | "number"
  | "coin"
  | "string"
  | "stage"
  | "meridian_nodes"
  | "sect_skill"
  | "treasure"
  | "equipment";

export interface ProfileDraftItem {
  id: string;
  section: ProfileSectionKey;
  sectionLabel: string;
  fieldKey: string;
  fieldLabel: string;
  kind: DraftFieldKind;
  selected: boolean;
  /** 用于纯数值 / 文本 / 阶段字段 */
  oldValue: unknown;
  newValue: unknown;
  /** 仅用于 UI 展示的只读旧值摘要 */
  oldDisplay: string;
  /** 复杂类型（法宝/装备）的子项变更摘要 */
  subChanges?: { label: string; oldText: string; newText: string }[];
  /** 数字上限提示 */
  max?: number;
}

const BASIC_FIELDS: { key: keyof CharacterProfile["basic"]; label: string; kind: DraftFieldKind; max?: number }[] = [
  { key: "nickname", label: "角色昵称", kind: "string" },
  { key: "role", label: "角色造型", kind: "string" },
  { key: "level", label: "等级", kind: "number", max: 175 },
  { key: "sect", label: "门派", kind: "string" },
  { key: "school", label: "流派", kind: "string" },
  { key: "stage", label: "成长阶段", kind: "stage" },
  { key: "sanJie", label: "三界功绩", kind: "number" },
  { key: "sanJieCap", label: "三界功绩上限", kind: "number" },
  { key: "reserveCoin", label: "储备金", kind: "coin" },
  { key: "cashCoin", label: "现金", kind: "coin" },
  { key: "gangContrib", label: "当前帮贡", kind: "number" },
  { key: "gangHistoryContrib", label: "历史帮贡", kind: "number" },
];

const CHAR_CULT_FIELDS: { key: keyof CharacterProfile["charCultivation"]; label: string }[] = [
  { key: "attack", label: "攻击修炼" },
  { key: "defense", label: "防御修炼" },
  { key: "magic", label: "法术修炼" },
  { key: "magicDefense", label: "抗法修炼" },
  { key: "hunting", label: "猎术修炼" },
];

const PET_CULT_FIELDS: { key: keyof CharacterProfile["petCultivation"]; label: string }[] = [
  { key: "attack", label: "攻击控制力" },
  { key: "defense", label: "防御控制力" },
  { key: "magic", label: "法术控制力" },
  { key: "magicDefense", label: "抗法控制力" },
];

const GANG_FIXED_FIELDS: { key: Exclude<keyof CharacterProfile["gangSkills"], "lifeSkills">; label: string }[] = [
  { key: "qiangShen", label: "强身术" },
  { key: "mingXiang", label: "冥想" },
  { key: "qiangZhuang", label: "强壮" },
  { key: "shenSu", label: "神速" },
  { key: "yangSheng", label: "养生之道" },
  { key: "jianShen", label: "健身术" },
];

function toNonNegInt(raw: unknown, max?: number): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  const i = Math.trunc(n);
  return max !== undefined ? Math.min(max, i) : i;
}

function toNonNegNum(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function stageLabel(s: GrowthStage): string {
  return GROWTH_STAGES.find((g) => g.value === s)?.label ?? s;
}

function treasureTierLabel(t: CharacterTreasure["tier"]): string {
  return t === "lingbao" ? "灵宝" : `${t}级法宝`;
}

function equipmentSlotLabel(slot: EquipmentSlot): string {
  return EQUIPMENT_SLOTS.find((s) => s.slot === slot)?.label ?? slot;
}

function formatCoinShort(coins: number): string {
  if (!Number.isFinite(coins) || coins === 0) return "0";
  const abs = Math.abs(coins);
  if (abs >= 100_000_000) {
    const s = (coins / 100_000_000).toFixed(2).replace(/\.?0+$/, "");
    return `${s}亿`;
  }
  if (abs >= 10_000) {
    const s = (coins / 10_000).toFixed(2).replace(/\.?0+$/, "");
    return `${s}万`;
  }
  return `${Math.round(coins)}两`;
}

function formatStr(s: unknown): string {
  const v = typeof s === "string" ? s.trim() : "";
  return v || "未设置";
}

function formatNodes(nodes: number[]): string {
  return nodes.map((n, i) => `${i + 1}:${n || "-"}`).join(" ");
}

/**
 * 基于本地当前角色档案与 AI 提交的 patch，生成可供用户逐项核对和本地微调的草稿列表。
 */
export function buildProfileDraft(
  existingProfile: CharacterProfile | undefined,
  patch: Record<string, unknown>,
  uidFn: () => string,
): ProfileDraftItem[] {
  const cur = existingProfile ? normalizeCharacterProfile(existingProfile) : createEmptyProfile();
  const items: ProfileDraftItem[] = [];

  // 1. 基础与资产
  if (patch.basic && typeof patch.basic === "object") {
    const b = patch.basic as Record<string, unknown>;
    for (const f of BASIC_FIELDS) {
      if (!(f.key in b) || b[f.key] === undefined) continue;
      const oldVal = cur.basic[f.key];
      if (f.kind === "string") {
        const nextVal = String(b[f.key] ?? "").trim();
        const curStr = String(oldVal ?? "").trim();
        if (nextVal === curStr) continue;
        items.push({
          id: `basic.${f.key}`,
          section: "basic",
          sectionLabel: PROFILE_SECTION_LABELS.basic,
          fieldKey: f.key,
          fieldLabel: f.label,
          kind: "string",
          selected: true,
          oldValue: curStr,
          newValue: nextVal,
          oldDisplay: formatStr(curStr),
        });
      } else if (f.kind === "stage") {
        const raw = b[f.key];
        const nextVal: GrowthStage =
          raw === "ascended" || raw === "tribulation" || raw === "saint" || raw === "normal"
            ? raw
            : cur.basic.stage;
        if (nextVal === cur.basic.stage) continue;
        items.push({
          id: `basic.${f.key}`,
          section: "basic",
          sectionLabel: PROFILE_SECTION_LABELS.basic,
          fieldKey: f.key,
          fieldLabel: f.label,
          kind: "stage",
          selected: true,
          oldValue: cur.basic.stage,
          newValue: nextVal,
          oldDisplay: stageLabel(cur.basic.stage),
        });
      } else if (f.kind === "coin") {
        const nextVal = toNonNegNum(b[f.key]);
        const curNum = Number(oldVal ?? 0);
        if (nextVal === null || nextVal === curNum) continue;
        items.push({
          id: `basic.${f.key}`,
          section: "basic",
          sectionLabel: PROFILE_SECTION_LABELS.basic,
          fieldKey: f.key,
          fieldLabel: f.label,
          kind: "coin",
          selected: true,
          oldValue: curNum,
          newValue: nextVal,
          oldDisplay: formatCoinShort(curNum),
        });
      } else {
        const nextVal = toNonNegInt(b[f.key], f.max);
        const curNum = Number(oldVal ?? 0);
        if (nextVal === null || nextVal === curNum) continue;
        items.push({
          id: `basic.${f.key}`,
          section: "basic",
          sectionLabel: PROFILE_SECTION_LABELS.basic,
          fieldKey: f.key,
          fieldLabel: f.label,
          kind: "number",
          selected: true,
          oldValue: curNum,
          newValue: nextVal,
          oldDisplay: String(curNum),
          max: f.max,
        });
      }
    }
  }

  // 2. 人物修炼
  if (patch.charCultivation && typeof patch.charCultivation === "object") {
    const cc = patch.charCultivation as Record<string, unknown>;
    for (const f of CHAR_CULT_FIELDS) {
      if (!(f.key in cc) || cc[f.key] === undefined) continue;
      const curNum = cur.charCultivation[f.key];
      const nextVal = toNonNegInt(cc[f.key], 25);
      if (nextVal === null || nextVal === curNum) continue;
      items.push({
        id: `charCultivation.${f.key}`,
        section: "charCultivation",
        sectionLabel: PROFILE_SECTION_LABELS.charCultivation,
        fieldKey: f.key,
        fieldLabel: f.label,
        kind: "number",
        selected: true,
        oldValue: curNum,
        newValue: nextVal,
        oldDisplay: `${curNum} 级`,
        max: 25,
      });
    }
  }

  // 3. 召唤兽修炼
  if (patch.petCultivation && typeof patch.petCultivation === "object") {
    const pc = patch.petCultivation as Record<string, unknown>;
    for (const f of PET_CULT_FIELDS) {
      if (!(f.key in pc) || pc[f.key] === undefined) continue;
      const curNum = cur.petCultivation[f.key];
      const nextVal = toNonNegInt(pc[f.key], 25);
      if (nextVal === null || nextVal === curNum) continue;
      items.push({
        id: `petCultivation.${f.key}`,
        section: "petCultivation",
        sectionLabel: PROFILE_SECTION_LABELS.petCultivation,
        fieldKey: f.key,
        fieldLabel: f.label,
        kind: "number",
        selected: true,
        oldValue: curNum,
        newValue: nextVal,
        oldDisplay: `${curNum} 级`,
        max: 25,
      });
    }
  }

  // 4. 师门技能
  if (Array.isArray(patch.sectSkills)) {
    const curMap = new Map(cur.sectSkills.map((s) => [s.name, s]));
    const seen = new Set<string>();
    for (const raw of patch.sectSkills) {
      if (!raw || typeof raw !== "object") continue;
      const sk = raw as Record<string, unknown>;
      const name = typeof sk.name === "string" ? sk.name.trim() : "";
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const prev = curMap.get(name);
      const oldLevel = prev?.level ?? 0;
      const oldMain = Boolean(prev?.isMain);
      const nextLevel = sk.level !== undefined ? (toNonNegInt(sk.level, 180) ?? oldLevel) : oldLevel;
      const nextMain = typeof sk.isMain === "boolean" ? sk.isMain : oldMain;
      if (prev && nextLevel === oldLevel && nextMain === oldMain) continue;
      items.push({
        id: `sectSkills.${name}`,
        section: "sectSkills",
        sectionLabel: PROFILE_SECTION_LABELS.sectSkills,
        fieldKey: name,
        fieldLabel: nextMain ? `${name}（主技能）` : name,
        kind: "sect_skill",
        selected: true,
        oldValue: { exists: Boolean(prev), level: oldLevel, isMain: oldMain },
        newValue: { name, level: nextLevel, isMain: nextMain },
        oldDisplay: prev ? `${oldLevel} 级` : "未录入",
        max: 180,
      });
    }
  }

  // 5. 帮派技能
  if (patch.gangSkills && typeof patch.gangSkills === "object") {
    const gs = patch.gangSkills as Record<string, unknown>;
    for (const f of GANG_FIXED_FIELDS) {
      if (!(f.key in gs) || gs[f.key] === undefined) continue;
      const curNum = cur.gangSkills[f.key];
      const nextVal = toNonNegInt(gs[f.key]);
      if (nextVal === null || nextVal === curNum) continue;
      items.push({
        id: `gangSkills.${f.key}`,
        section: "gangSkills",
        sectionLabel: PROFILE_SECTION_LABELS.gangSkills,
        fieldKey: f.key,
        fieldLabel: f.label,
        kind: "number",
        selected: true,
        oldValue: curNum,
        newValue: nextVal,
        oldDisplay: `${curNum} 级`,
      });
    }
    if (Array.isArray(gs.lifeSkills)) {
      const curMap = new Map(cur.gangSkills.lifeSkills.map((s) => [s.name, s.level]));
      const seen = new Set<string>();
      for (const raw of gs.lifeSkills) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as Record<string, unknown>;
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const oldLevel = curMap.get(name) ?? 0;
        const nextLevel = toNonNegInt(item.level);
        if (nextLevel === null || (curMap.has(name) && nextLevel === oldLevel)) continue;
        items.push({
          id: `gangSkills.lifeSkills.${name}`,
          section: "gangSkills",
          sectionLabel: PROFILE_SECTION_LABELS.gangSkills,
          fieldKey: `lifeSkills:${name}`,
          fieldLabel: `生活技能 · ${name}`,
          kind: "number",
          selected: true,
          oldValue: oldLevel,
          newValue: nextLevel,
          oldDisplay: curMap.has(name) ? `${oldLevel} 级` : "未录入",
        });
      }
    }
  }

  // 6. 剧情技能
  if (patch.storySkills && typeof patch.storySkills === "object") {
    const ss = patch.storySkills as Record<string, unknown>;
    if ("availablePoints" in ss && ss.availablePoints !== undefined) {
      const curNum = cur.storySkills.availablePoints;
      const nextVal = toNonNegInt(ss.availablePoints);
      if (nextVal !== null && nextVal !== curNum) {
        items.push({
          id: "storySkills.availablePoints",
          section: "storySkills",
          sectionLabel: PROFILE_SECTION_LABELS.storySkills,
          fieldKey: "availablePoints",
          fieldLabel: "可用剧情点",
          kind: "number",
          selected: true,
          oldValue: curNum,
          newValue: nextVal,
          oldDisplay: String(curNum),
        });
      }
    }
    if (Array.isArray(ss.learned)) {
      const curMap = new Map(cur.storySkills.learned.map((s) => [s.name, s.level]));
      const seen = new Set<string>();
      for (const raw of ss.learned) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as Record<string, unknown>;
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const oldLevel = curMap.get(name) ?? 0;
        const nextLevel = toNonNegInt(item.level);
        if (nextLevel === null || (curMap.has(name) && nextLevel === oldLevel)) continue;
        items.push({
          id: `storySkills.learned.${name}`,
          section: "storySkills",
          sectionLabel: PROFILE_SECTION_LABELS.storySkills,
          fieldKey: `learned:${name}`,
          fieldLabel: name,
          kind: "number",
          selected: true,
          oldValue: oldLevel,
          newValue: nextLevel,
          oldDisplay: curMap.has(name) ? `${oldLevel} 级` : "未录入",
        });
      }
    }
  }

  // 7. 乾元丹与经脉
  if (patch.meridian && typeof patch.meridian === "object") {
    const md = patch.meridian as Record<string, unknown>;
    if ("danCount" in md && md.danCount !== undefined) {
      const curNum = cur.meridian.danCount;
      const nextVal = toNonNegInt(md.danCount, 9);
      if (nextVal !== null && nextVal !== curNum) {
        items.push({
          id: "meridian.danCount",
          section: "meridian",
          sectionLabel: PROFILE_SECTION_LABELS.meridian,
          fieldKey: "danCount",
          fieldLabel: "乾元丹数量",
          kind: "number",
          selected: true,
          oldValue: curNum,
          newValue: nextVal,
          oldDisplay: `${curNum} 颗`,
          max: 9,
        });
      }
    }
    if ("activeSchool" in md && md.activeSchool !== undefined) {
      const nextVal = String(md.activeSchool ?? "").trim();
      if (nextVal !== cur.meridian.activeSchool) {
        items.push({
          id: "meridian.activeSchool",
          section: "meridian",
          sectionLabel: PROFILE_SECTION_LABELS.meridian,
          fieldKey: "activeSchool",
          fieldLabel: "当前经脉流派",
          kind: "string",
          selected: true,
          oldValue: cur.meridian.activeSchool,
          newValue: nextVal,
          oldDisplay: formatStr(cur.meridian.activeSchool),
        });
      }
    }
    if (Array.isArray(md.nodes)) {
      const rawNodes = md.nodes;
      const nextNodes = Array.from({ length: 7 }, (_, i) => toNonNegInt(rawNodes[i]) ?? 0);
      const changed = nextNodes.some((v, i) => v !== (cur.meridian.nodes[i] ?? 0));
      if (changed) {
        items.push({
          id: "meridian.nodes",
          section: "meridian",
          sectionLabel: PROFILE_SECTION_LABELS.meridian,
          fieldKey: "nodes",
          fieldLabel: "经脉点位",
          kind: "meridian_nodes",
          selected: true,
          oldValue: cur.meridian.nodes,
          newValue: nextNodes,
          oldDisplay: formatNodes(cur.meridian.nodes),
        });
      }
    }
  }

  // 8. 法宝与灵宝
  if (Array.isArray(patch.treasures)) {
    for (const raw of patch.treasures) {
      if (!raw || typeof raw !== "object") continue;
      const tr = raw as Record<string, unknown>;
      const name = typeof tr.name === "string" ? tr.name.trim() : "";
      if (!name) continue;
      const prev = cur.treasures.find((x) => (tr.id && x.id === tr.id) || x.name === name);
      const nextTreasure: CharacterTreasure = {
        id: prev?.id ?? (typeof tr.id === "string" && tr.id ? tr.id : uidFn()),
        name,
        tier:
          tr.tier === 1 || tr.tier === 2 || tr.tier === 3 || tr.tier === 4 || tr.tier === "lingbao"
            ? tr.tier
            : (prev?.tier ?? 1),
        level: tr.level !== undefined ? (toNonNegInt(tr.level) ?? prev?.level ?? 0) : (prev?.level ?? 0),
        element:
          tr.element === "金" || tr.element === "木" || tr.element === "水" || tr.element === "火" || tr.element === "土"
            ? tr.element
            : prev?.element,
        equipped: typeof tr.equipped === "boolean" ? tr.equipped : (prev?.equipped ?? false),
        note: typeof tr.note === "string" ? tr.note.trim() || undefined : prev?.note,
      };
      const subChanges: { label: string; oldText: string; newText: string }[] = [];
      if (!prev) {
        subChanges.push({
          label: "新增",
          oldText: "无",
          newText: `${treasureTierLabel(nextTreasure.tier)} · ${nextTreasure.level}层${nextTreasure.element ? ` · ${nextTreasure.element}` : ""}${nextTreasure.equipped ? " · 已佩戴" : ""}`,
        });
      } else {
        if (prev.tier !== nextTreasure.tier) {
          subChanges.push({ label: "阶位", oldText: treasureTierLabel(prev.tier), newText: treasureTierLabel(nextTreasure.tier) });
        }
        if (prev.level !== nextTreasure.level) {
          subChanges.push({ label: "层数", oldText: `${prev.level}层`, newText: `${nextTreasure.level}层` });
        }
        if ((prev.element ?? "") !== (nextTreasure.element ?? "")) {
          subChanges.push({ label: "五行", oldText: prev.element ?? "未设置", newText: nextTreasure.element ?? "未设置" });
        }
        if (prev.equipped !== nextTreasure.equipped) {
          subChanges.push({ label: "佩戴", oldText: prev.equipped ? "已佩戴" : "未佩戴", newText: nextTreasure.equipped ? "已佩戴" : "未佩戴" });
        }
        if ((prev.note ?? "") !== (nextTreasure.note ?? "")) {
          subChanges.push({ label: "备注", oldText: prev.note || "无", newText: nextTreasure.note || "无" });
        }
      }
      if (subChanges.length === 0) continue;
      items.push({
        id: `treasures.${nextTreasure.id}`,
        section: "treasures",
        sectionLabel: PROFILE_SECTION_LABELS.treasures,
        fieldKey: nextTreasure.id,
        fieldLabel: name,
        kind: "treasure",
        selected: true,
        oldValue: prev ?? null,
        newValue: nextTreasure,
        oldDisplay: prev ? `${treasureTierLabel(prev.tier)} ${prev.level}层` : "未拥有",
        subChanges,
      });
    }
  }

  // 9. 装备与灵饰
  if (Array.isArray(patch.equipments)) {
    for (const raw of patch.equipments) {
      if (!raw || typeof raw !== "object") continue;
      const eq = raw as Record<string, unknown>;
      const slot = EQUIPMENT_SLOTS.find((s) => s.slot === eq.slot)?.slot;
      if (!slot) continue;
      const prev = cur.equipments.find((e) => e.slot === slot);
      if (!prev) continue;
      const nextEq: CharacterEquipment = {
        ...prev,
        level: eq.level !== undefined ? (toNonNegInt(eq.level) ?? prev.level) : prev.level,
        gemType: typeof eq.gemType === "string" ? eq.gemType.trim() : prev.gemType,
        gemLevel: eq.gemLevel !== undefined ? (toNonNegInt(eq.gemLevel) ?? prev.gemLevel) : prev.gemLevel,
        mainStats: typeof eq.mainStats === "string" ? eq.mainStats.trim() : prev.mainStats,
        subStats: typeof eq.subStats === "string" ? eq.subStats.trim() : prev.subStats,
        specialSkill: typeof eq.specialSkill === "string" ? eq.specialSkill.trim() : prev.specialSkill,
        specialEffect: typeof eq.specialEffect === "string" ? eq.specialEffect.trim() : prev.specialEffect,
        runes: typeof eq.runes === "string" ? eq.runes.trim() : prev.runes,
        setEffect: typeof eq.setEffect === "string" ? eq.setEffect.trim() : prev.setEffect,
      };
      const subChanges: { label: string; oldText: string; newText: string }[] = [];
      const pushDiff = (label: string, o: string | number | undefined, n: string | number | undefined) => {
        const os = String(o ?? "").trim();
        const ns = String(n ?? "").trim();
        if (os !== ns) subChanges.push({ label, oldText: os || "无", newText: ns || "无" });
      };
      if (prev.level !== nextEq.level) pushDiff("等级", `${prev.level}级`, `${nextEq.level}级`);
      if ((prev.gemType ?? "") !== (nextEq.gemType ?? "") || prev.gemLevel !== nextEq.gemLevel) {
        const og = prev.gemType || prev.gemLevel ? `${prev.gemType || "宝石"} ${prev.gemLevel}段` : "无";
        const ng = nextEq.gemType || nextEq.gemLevel ? `${nextEq.gemType || "宝石"} ${nextEq.gemLevel}段` : "无";
        pushDiff("宝石", og, ng);
      }
      pushDiff("主属性", prev.mainStats, nextEq.mainStats);
      pushDiff("附加属性", prev.subStats, nextEq.subStats);
      pushDiff("特技", prev.specialSkill, nextEq.specialSkill);
      pushDiff("特效", prev.specialEffect, nextEq.specialEffect);
      pushDiff("符石", prev.runes, nextEq.runes);
      pushDiff("套装", prev.setEffect, nextEq.setEffect);

      if (subChanges.length === 0) continue;
      items.push({
        id: `equipments.${slot}`,
        section: "equipments",
        sectionLabel: PROFILE_SECTION_LABELS.equipments,
        fieldKey: slot,
        fieldLabel: equipmentSlotLabel(slot),
        kind: "equipment",
        selected: true,
        oldValue: prev,
        newValue: nextEq,
        oldDisplay: prev.level > 0 ? `${prev.level}级` : "未录入",
        subChanges,
      });
    }
  }

  return items;
}

/**
 * 将用户本地确认（并可能微调/勾选）后的草稿项，确定性地合并写入本地 CharacterProfile。
 */
export function applyProfileDraft(
  existingProfile: CharacterProfile | undefined,
  draftItems: ProfileDraftItem[],
): { profile: CharacterProfile; applied: ProfileDraftItem[]; updatedSections: string[] } {
  const next = existingProfile ? normalizeCharacterProfile(existingProfile) : createEmptyProfile();
  const applied = draftItems.filter((item) => item.selected);
  const sections = new Set<string>();

  for (const item of applied) {
    sections.add(item.section);
    if (item.section === "basic") {
      (next.basic as Record<string, unknown>)[item.fieldKey] = item.newValue;
    } else if (item.section === "charCultivation") {
      (next.charCultivation as Record<string, unknown>)[item.fieldKey] = item.newValue;
    } else if (item.section === "petCultivation") {
      (next.petCultivation as Record<string, unknown>)[item.fieldKey] = item.newValue;
    } else if (item.section === "sectSkills") {
      const val = item.newValue as { name: string; level: number; isMain: boolean };
      const idx = next.sectSkills.findIndex((s) => s.name === val.name);
      if (idx >= 0) {
        next.sectSkills[idx] = { ...next.sectSkills[idx], level: val.level, isMain: val.isMain };
      } else {
        next.sectSkills.push({ name: val.name, level: val.level, isMain: val.isMain });
      }
    } else if (item.section === "gangSkills") {
      if (item.fieldKey.startsWith("lifeSkills:")) {
        const name = item.fieldKey.slice("lifeSkills:".length);
        const level = Number(item.newValue ?? 0);
        const idx = next.gangSkills.lifeSkills.findIndex((s) => s.name === name);
        if (idx >= 0) next.gangSkills.lifeSkills[idx] = { name, level };
        else next.gangSkills.lifeSkills.push({ name, level });
      } else {
        (next.gangSkills as Record<string, unknown>)[item.fieldKey] = item.newValue;
      }
    } else if (item.section === "storySkills") {
      if (item.fieldKey === "availablePoints") {
        next.storySkills.availablePoints = Number(item.newValue ?? 0);
      } else if (item.fieldKey.startsWith("learned:")) {
        const name = item.fieldKey.slice("learned:".length);
        const level = Number(item.newValue ?? 0);
        const idx = next.storySkills.learned.findIndex((s) => s.name === name);
        if (idx >= 0) next.storySkills.learned[idx] = { name, level };
        else next.storySkills.learned.push({ name, level });
      }
    } else if (item.section === "meridian") {
      if (item.fieldKey === "danCount") next.meridian.danCount = Number(item.newValue ?? 0);
      else if (item.fieldKey === "activeSchool") next.meridian.activeSchool = String(item.newValue ?? "");
      else if (item.fieldKey === "nodes" && Array.isArray(item.newValue)) {
        next.meridian.nodes = item.newValue.map((n) => Number(n ?? 0));
      }
    } else if (item.section === "treasures") {
      const tr = item.newValue as CharacterTreasure;
      const idx = next.treasures.findIndex((x) => x.id === tr.id || x.name === tr.name);
      if (idx >= 0) next.treasures[idx] = tr;
      else next.treasures.push(tr);
    } else if (item.section === "equipments") {
      const eq = item.newValue as CharacterEquipment;
      const idx = next.equipments.findIndex((x) => x.slot === eq.slot);
      if (idx >= 0) next.equipments[idx] = eq;
      else next.equipments.push(eq);
    }
  }

  next.updatedAt = Date.now();
  return {
    profile: normalizeCharacterProfile(next),
    applied,
    updatedSections: Array.from(sections),
  };
}
