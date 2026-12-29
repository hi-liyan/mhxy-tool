/**
 * 抓鬼 V2 战斗统计与精确率优先防串台门控纯算法模块（无 DOM / Tauri 依赖，可直接用 Node 单测）。
 *
 * 设计准则：
 * - Precision-First + Selective Classification（拒识门控）：
 *   宁可「角色 A：成功 10 次 / 失败 5 次」，绝不允许「角色 A：成功 15 次（混入角色 B 的 5 次）」。
 * - 任何低置信度、间隔不足、重名、冲突或离群值均原样返回 RejectReason，供 zhuagui_events.jsonl 落盘。
 */

import type { Account, Pet } from "../types";
import type { CombatProfilesStore } from "./zhuaguiCombatProfile";

export type DamageType = "physical" | "magic" | "fixed" | "unknown";

export type CombatHitKindLiteral = "primary" | "splash" | "combo" | "unknown";

export type RejectReason =
  | "low_conf"
  | "ambiguous_margin"
  | "duplicate_name"
  | "occluded"
  | "conflict_type"
  | "outlier_dropped";

export interface UnitProfile {
  unitId: string;
  displayName: string;
  role: "char" | "pet";
  damageType: DamageType;
  aliases?: readonly string[];
}

export interface UnitCandidate {
  unitId: string;
  score: number;
}

export interface StrictAssignResult {
  accepted: boolean;
  unitId: string | null;
  reason: RejectReason | null;
  topScore: number;
  margin: number;
}

export const DEFAULT_ASSIGN_MIN_SCORE = 0.88;
export const DEFAULT_ASSIGN_MIN_MARGIN = 0.15;

/**
 * 4 道防串台硬防线（名称锚定 + 本场一对一 + 双门控 + 类型交叉校验）。
 */
export function assignUnitStrict(opts: {
  candidates: readonly UnitCandidate[];
  alreadyAssignedIds: ReadonlySet<string>;
  expectedDamageType?: DamageType;
  observedDamageType?: DamageType;
  occluded?: boolean;
  duplicateNameDetected?: boolean;
  minScore?: number;
  minMargin?: number;
}): StrictAssignResult {
  const minScore = opts.minScore ?? DEFAULT_ASSIGN_MIN_SCORE;
  const minMargin = opts.minMargin ?? DEFAULT_ASSIGN_MIN_MARGIN;

  if (opts.occluded) {
    return { accepted: false, unitId: null, reason: "occluded", topScore: 0, margin: 0 };
  }
  if (opts.duplicateNameDetected) {
    return { accepted: false, unitId: null, reason: "duplicate_name", topScore: 0, margin: 0 };
  }

  const sorted = [...opts.candidates]
    .filter((c) => !opts.alreadyAssignedIds.has(c.unitId))
    .sort((a, b) => b.score - a.score);

  if (sorted.length === 0) {
    return { accepted: false, unitId: null, reason: "low_conf", topScore: 0, margin: 0 };
  }

  const top = sorted[0];
  const second = sorted[1] ?? null;
  const margin = second ? top.score - second.score : 1;

  if (top.score < minScore) {
    return {
      accepted: false,
      unitId: null,
      reason: "low_conf",
      topScore: top.score,
      margin,
    };
  }
  if (second && margin < minMargin) {
    return {
      accepted: false,
      unitId: null,
      reason: "ambiguous_margin",
      topScore: top.score,
      margin,
    };
  }

  // 物理特征交叉校验：法宠档案出现物理飘字等明确冲突时拒识
  if (
    opts.expectedDamageType &&
    opts.observedDamageType &&
    opts.expectedDamageType !== "unknown" &&
    opts.observedDamageType !== "unknown" &&
    opts.expectedDamageType !== opts.observedDamageType
  ) {
    return {
      accepted: false,
      unitId: null,
      reason: "conflict_type",
      topScore: top.score,
      margin,
    };
  }

  return {
    accepted: true,
    unitId: top.unitId,
    reason: null,
    topScore: top.score,
    margin,
  };
}

export interface MainHpSample {
  round: number;
  hpPctBefore: number;
  hpPctAfter: number;
  dmgSum: number;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))));
  return s[idx];
}

/**
 * 基于血条百分比变化 ΔP 与回合伤害之和 D 估算主怪总血量（中位数收敛，自动剔除异常 ΔP）。
 */
export function estimateMainHpFromSamples(samples: readonly MainHpSample[]): number | null {
  const estimates: number[] = [];
  for (const s of samples) {
    const dp = s.hpPctBefore - s.hpPctAfter;
    if (!Number.isFinite(dp) || !Number.isFinite(s.dmgSum)) continue;
    if (dp < 0.05 || dp > 1.0 || s.dmgSum <= 0) continue;
    const est = s.dmgSum / dp;
    if (est >= 500 && est <= 1_000_000) {
      estimates.push(est);
    }
  }
  if (estimates.length === 0) return null;
  return Math.round(median(estimates));
}

export interface PetBucketRaw {
  normalHits: number[];
  critHits: number[];
  missCount: number;
  accepted: number;
  rejected: number;
  rejectReasons: Partial<Record<RejectReason, number>>;
}

export interface PetStatsRecord {
  petId: string;
  displayName: string;
  role: "char" | "pet";
  damageType: DamageType;
  buckets: Record<string, PetBucketRaw>;
  updatedAt: number;
}

export interface ZhuaguiPetStatsFile {
  version: 1;
  units: Record<string, PetStatsRecord>;
}

export const EMPTY_PET_STATS_FILE: ZhuaguiPetStatsFile = {
  version: 1,
  units: {},
};

export interface PetBucketSummary {
  samples: number;
  accepted: number;
  rejected: number;
  coveragePct: number;
  normalMin: number;
  normalP10: number;
  normalP50: number;
  normalP90: number;
  normalMax: number;
  critCount: number;
  critP50: number;
  critMax: number;
  critRatePct: number;
  missCount: number;
  missRatePct: number;
  cv: number;
  expectedPerRound: number;
  confidenceLabel: "偏少" | "可用" | "稳定";
}

function emptyBucket(): PetBucketRaw {
  return {
    normalHits: [],
    critHits: [],
    missCount: 0,
    accepted: 0,
    rejected: 0,
    rejectReasons: {},
  };
}

/**
 * 向长期档案录入一次已通过/被拒识的召唤兽出手样本。
 * 自动剔除超过 P50 × 4.5 的明显 OCR 离群噪点（仅计 rejected 并标 outlier_dropped，不污染上限）。
 */
export function recordPetHit(
  file: ZhuaguiPetStatsFile,
  opts: {
    petId: string;
    displayName: string;
    role?: "char" | "pet";
    damageType: DamageType;
    archetypeKey: string;
    damage?: number;
    isCrit?: boolean;
    isMiss?: boolean;
    rejectReason?: RejectReason;
  },
): { file: ZhuaguiPetStatsFile; droppedAsOutlier: boolean } {
  const prevUnit = file.units[opts.petId];
  const unit: PetStatsRecord = prevUnit
    ? { ...prevUnit, buckets: { ...prevUnit.buckets }, updatedAt: Date.now() }
    : {
        petId: opts.petId,
        displayName: opts.displayName,
        role: opts.role ?? "pet",
        damageType: opts.damageType,
        buckets: {},
        updatedAt: Date.now(),
      };
  const prevBucket = unit.buckets[opts.archetypeKey] ?? emptyBucket();
  const bucket: PetBucketRaw = {
    normalHits: [...prevBucket.normalHits],
    critHits: [...prevBucket.critHits],
    missCount: prevBucket.missCount,
    accepted: prevBucket.accepted,
    rejected: prevBucket.rejected,
    rejectReasons: { ...prevBucket.rejectReasons },
  };

  let droppedAsOutlier = false;
  if (opts.rejectReason) {
    bucket.rejected += 1;
    bucket.rejectReasons[opts.rejectReason] = (bucket.rejectReasons[opts.rejectReason] ?? 0) + 1;
  } else if (opts.isMiss) {
    bucket.missCount += 1;
    bucket.accepted += 1;
  } else if (typeof opts.damage === "number" && Number.isFinite(opts.damage) && opts.damage > 0) {
    const refPool = opts.isCrit ? bucket.critHits : bucket.normalHits;
    if (refPool.length >= 5) {
      const med = median(refPool);
      if (med > 0 && opts.damage > med * 4.5) {
        droppedAsOutlier = true;
        bucket.rejected += 1;
        bucket.rejectReasons.outlier_dropped = (bucket.rejectReasons.outlier_dropped ?? 0) + 1;
      }
    }
    if (!droppedAsOutlier) {
      const rounded = Math.round(opts.damage);
      if (opts.isCrit) bucket.critHits.push(rounded);
      else bucket.normalHits.push(rounded);
      bucket.accepted += 1;
      // 控制单桶样本窗口，保持文件轻量
      if (bucket.normalHits.length > 500) bucket.normalHits.shift();
      if (bucket.critHits.length > 300) bucket.critHits.shift();
    }
  } else {
    bucket.rejected += 1;
    bucket.rejectReasons.low_conf = (bucket.rejectReasons.low_conf ?? 0) + 1;
  }

  unit.buckets[opts.archetypeKey] = bucket;
  return {
    file: {
      version: 1,
      units: { ...file.units, [opts.petId]: unit },
    },
    droppedAsOutlier,
  };
}

export function computePetBucketSummary(bucket: PetBucketRaw): PetBucketSummary {
  const nLen = bucket.normalHits.length;
  const cLen = bucket.critHits.length;
  const hitTotal = nLen + cLen + bucket.missCount;
  const attemptTotal = bucket.accepted + bucket.rejected;
  const coveragePct = attemptTotal > 0 ? Math.round((bucket.accepted / attemptTotal) * 100) : 100;

  const normalP50 = Math.round(median(bucket.normalHits));
  const critP50 = Math.round(median(bucket.critHits));
  const critRate = hitTotal > 0 ? cLen / hitTotal : 0;
  const missRate = hitTotal > 0 ? bucket.missCount / hitTotal : 0;

  let cv = 0;
  if (nLen >= 2) {
    const mean = bucket.normalHits.reduce((a, b) => a + b, 0) / nLen;
    if (mean > 0) {
      const variance = bucket.normalHits.reduce((a, b) => a + (b - mean) ** 2, 0) / nLen;
      cv = Number((Math.sqrt(variance) / mean).toFixed(2));
    }
  }

  const expectedPerRound = Math.round(
    (1 - missRate) * ((1 - critRate) * normalP50 + critRate * (critP50 || normalP50)),
  );
  const confidenceLabel: "偏少" | "可用" | "稳定" =
    hitTotal >= 50 ? "稳定" : hitTotal >= 15 ? "可用" : "偏少";

  return {
    samples: hitTotal,
    accepted: bucket.accepted,
    rejected: bucket.rejected,
    coveragePct,
    normalMin: nLen > 0 ? Math.min(...bucket.normalHits) : 0,
    normalP10: Math.round(percentile(bucket.normalHits, 10)),
    normalP50,
    normalP90: Math.round(percentile(bucket.normalHits, 90)),
    normalMax: nLen > 0 ? Math.max(...bucket.normalHits) : 0,
    critCount: cLen,
    critP50,
    critMax: cLen > 0 ? Math.max(...bucket.critHits) : 0,
    critRatePct: Math.round(critRate * 100),
    missCount: bucket.missCount,
    missRatePct: Math.round(missRate * 100),
    cv,
    expectedPerRound,
    confidenceLabel,
  };
}

export interface ParsedCombatHit {
  unitId: string;
  displayName: string;
  role: "char" | "pet";
  damageType: DamageType;
  hitKind: CombatHitKindLiteral;
  damage?: number;
  isCrit: boolean;
  isMiss: boolean;
  score: number;
  rawLine: string;
}

export interface RejectedCombatHit {
  reason: RejectReason;
  rawLine: string;
  topScore: number;
  margin: number;
}

export interface CombatExtractResult {
  isCombatFrame: boolean;
  round: number | null;
  accepted: ParsedCombatHit[];
  rejected: RejectedCombatHit[];
}

const MAGIC_SECTS = new Set(["龙宫", "魔王寨", "神木林", "化生寺", "女魃墓"]);
const FIXED_SECTS = new Set(["普陀山", "阴曹地府", "无底洞", "女儿村", "盘丝洞"]);
const PHYSICAL_SECTS = new Set(["大唐官府", "狮驼岭", "凌波城", "花果山", "天宫", "五庄观"]);

function inferUnitDamageType(sectOrSpecies?: string, skills?: readonly string[]): DamageType {
  const s = (sectOrSpecies ?? "").trim();
  if (MAGIC_SECTS.has(s)) return "magic";
  if (FIXED_SECTS.has(s)) return "fixed";
  if (PHYSICAL_SECTS.has(s)) return "physical";
  const joined = (skills ?? []).join(" ");
  if (/须弥|泰山|奔雷|地狱烈火|水漫|龙卷|飞砂|落叶|秒/.test(joined)) return "magic";
  if (/连击|必杀|善恶|力劈|壁垒|横扫|浪涌|鹰击/.test(joined)) return "physical";
  if (/阎罗令|紧箍咒|日光华|夺魄令/.test(joined)) return "fixed";
  return "unknown";
}

/**
 * 从 M4 战斗阵容档案与账号/召唤兽档案构建去重后的单位识别花名册。
 */
export function buildCombatUnitRoster(
  profiles: CombatProfilesStore,
  accounts: readonly Account[],
  pets: readonly Pet[],
): UnitProfile[] {
  const roster = new Map<string, UnitProfile>();
  const aliasesByTarget = new Map<string, string[]>();
  for (const [alias, canonical] of Object.entries(profiles.nameAliases)) {
    const c = canonical.trim();
    const a = alias.trim();
    if (!c || !a) continue;
    const list = aliasesByTarget.get(c) ?? [];
    list.push(a);
    aliasesByTarget.set(c, list);
  }

  for (const slot of Object.values(profiles.slots)) {
    const unitId = slot.boundAccountId ?? slot.boundPetId ?? slot.slotKey;
    // 仅保留名号别名，避免将全队共享的技能名作为独立高分归属依据
    const aliases = [...(aliasesByTarget.get(slot.displayName) ?? [])].filter(Boolean);
    roster.set(unitId, {
      unitId,
      displayName: slot.displayName,
      role: slot.role,
      damageType:
        slot.damageType !== "unknown"
          ? slot.damageType
          : inferUnitDamageType(slot.sect ?? slot.species, slot.primarySkills),
      ...(aliases.length > 0 ? { aliases } : {}),
    });
  }

  for (const a of accounts) {
    if (roster.has(a.id)) continue;
    const displayName = a.profile?.basic.nickname?.trim() || a.name.trim();
    if (!displayName) continue;
    const extraAlias = a.name.trim() !== displayName ? [a.name.trim()] : [];
    roster.set(a.id, {
      unitId: a.id,
      displayName,
      role: "char",
      damageType: inferUnitDamageType(a.profile?.basic.sect),
      ...(extraAlias.length > 0 ? { aliases: extraAlias } : {}),
    });
  }

  for (const p of pets) {
    if (roster.has(p.id)) continue;
    const displayName = p.name.trim();
    if (!displayName) continue;
    const skills = [...p.profile.skills.specialSkills, ...p.profile.skills.regularSkills];
    roster.set(p.id, {
      unitId: p.id,
      displayName,
      role: "pet",
      damageType: inferUnitDamageType(p.profile.basic.species, skills),
    });
  }

  return [...roster.values()];
}

function isIncomingOrNonDamageLine(line: string, units: readonly UnitProfile[]): boolean {
  if (/剩余回[合含]|^第?\s*\d{1,3}\s*回[合含]|任务追踪|气血|恢复|治疗|加血|回复|法力|魔法|经验|金钱|损失/.test(line)) {
    return true;
  }
  if (/受到|被击/.test(line)) return true;
  const vsMatch = line.match(/(.+?)(?:对|攻击)\s*([^\s造成]+)\s*(?:造成|打出|发动)?/);
  if (vsMatch) {
    const actorPart = vsMatch[1];
    const targetPart = vsMatch[2];
    const targetIsOurs = units.some((u) => targetPart.includes(u.displayName.trim()));
    const actorIsOurs = units.some((u) => actorPart.includes(u.displayName.trim()));
    if (targetIsOurs && !actorIsOurs) return true;
  }
  return false;
}

function detectHitKindFromLine(line: string): CombatHitKindLiteral {
  if (/连击|追击|二次/.test(line)) return "combo";
  if (/副秒|溅射|波及/.test(line)) return "splash";
  if (/点选|主目标/.test(line)) return "primary";
  return "unknown";
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) {
    return Math.min(a.length, b.length) / Math.max(a.length, b.length);
  }
  const setA = new Set(a);
  let common = 0;
  for (const ch of b) if (setA.has(ch)) common += 1;
  return (2 * common) / (a.length + b.length);
}

function extractDamageNumber(line: string, units: readonly UnitProfile[]): number | undefined {
  let cleaned = line.replace(/第?\s*\d{1,3}\s*回[合含]/g, " ");
  // 先剥离已知单位名称（含尾部带数字编号如 龙宫角色2026），防止名称里的数字抢先被当成伤害
  const allNames = units
    .flatMap((u) => [u.displayName, ...(u.aliases ?? [])])
    .map((s) => s.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const name of allNames) {
    if (cleaned.includes(name)) {
      cleaned = cleaned.split(name).join(" ");
    }
  }
  const keywordAfter = cleaned.match(
    /(?:造成|伤害|暴击|必杀|法爆|打出|点选|副秒|连击|追击)[^\d-]{0,6}(-?\d{2,6})/,
  );
  if (keywordAfter) return Math.abs(Number(keywordAfter[1]));
  const keywordBefore = cleaned.match(/(-?\d{2,6})\s*(?:点?伤害|暴击|必杀|法爆)/);
  if (keywordBefore) return Math.abs(Number(keywordBefore[1]));
  const fallback = cleaned.match(/(-?\d{2,6})/);
  return fallback ? Math.abs(Number(fallback[1])) : undefined;
}

/**
 * 从战斗画面 OCR 文本中按「精确率优先 + 4道防串台硬防线」提取单位伤害。
 * 宁可拒识记入 rejected（供 zhuagui_events.jsonl 落盘），绝不把 A 的伤害混给 B。
 * 同一单位在同一回合/帧内的多目标（点选+副秒）或多段连击均保留提取，不被一对一锁吞掉。
 */
export function extractCombatHitsFromOcrText(
  rawText: string,
  units: readonly UnitProfile[],
  _reservedAssignedIds?: Set<string>,
): CombatExtractResult {
  const cleaned = rawText.replace(/\r/g, "").trim();
  const roundMatch = cleaned.match(/第?\s*(\d{1,2})\s*回合/);
  const round = roundMatch ? Number(roundMatch[1]) : null;
  const isCombatFrame = Boolean(
    round !== null || /剩余回[合含]|暴击|必杀|法爆|闪避|躲避|Miss|伤害|造成/.test(cleaned),
  );

  if (!cleaned || units.length === 0 || !isCombatFrame) {
    return { isCombatFrame, round, accepted: [], rejected: [] };
  }

  // 检测配置库本身是否存在重名单位
  const nameCounts = new Map<string, number>();
  for (const u of units) {
    const k = u.displayName.trim();
    nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
  }

  const lines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);

  const accepted: ParsedCombatHit[] = [];
  const rejected: RejectedCombatHit[] = [];
  const emptyAssigned = new Set<string>();

  for (const line of lines) {
    if (isIncomingOrNonDamageLine(line, units)) continue;

    const isMiss = /闪避|躲避|Miss|未命中/i.test(line);
    const dmg = extractDamageNumber(line, units);
    if (!isMiss && (!dmg || dmg < 50 || dmg > 300_000)) continue;

    const isCrit = /暴击|必杀|法爆/.test(line);
    const hitKind = detectHitKindFromLine(line);
    const observedType: DamageType = /法术|法爆|群秒|须弥/.test(line)
      ? "magic"
      : /固伤|固定/.test(line)
        ? "fixed"
        : /物理|必杀|连击|横扫/.test(line)
          ? "physical"
          : "unknown";

    const candidates: UnitCandidate[] = [];
    for (const u of units) {
      const names = [u.displayName, ...(u.aliases ?? [])];
      let best = 0;
      for (const n of names) {
        const trimmed = n.trim();
        if (!trimmed) continue;
        if (line.includes(trimmed)) {
          best = Math.max(best, 0.96);
        } else {
          // 取前缀片段做相似度比对
          const tokens = line.split(/[\s:：,，()（）]+/);
          for (const tk of tokens) {
            if (tk.length >= 2) best = Math.max(best, diceSimilarity(tk, trimmed));
          }
        }
      }
      if (best > 0.35) candidates.push({ unitId: u.unitId, score: best });
    }

    const topUnit = candidates.length > 0 ? units.find((u) => u.unitId === [...candidates].sort((a, b) => b.score - a.score)[0].unitId) : undefined;
    const dupDetected = topUnit ? (nameCounts.get(topUnit.displayName.trim()) ?? 0) > 1 : false;

    const res = assignUnitStrict({
      candidates,
      alreadyAssignedIds: emptyAssigned,
      expectedDamageType: topUnit?.damageType,
      observedDamageType: observedType,
      duplicateNameDetected: dupDetected,
    });

    if (res.accepted && res.unitId) {
      const matched = units.find((u) => u.unitId === res.unitId);
      if (matched) {
        accepted.push({
          unitId: matched.unitId,
          displayName: matched.displayName,
          role: matched.role,
          damageType: matched.damageType,
          hitKind,
          damage: dmg,
          isCrit,
          isMiss,
          score: res.topScore,
          rawLine: line,
        });
      }
    } else if (res.reason) {
      rejected.push({
        reason: res.reason,
        rawLine: line,
        topScore: res.topScore,
        margin: res.margin,
      });
    }
  }

  return { isCombatFrame, round, accepted, rejected };
}

/**
 * 跨帧战斗飘字去重器：
 * 单次攻击跨多帧驻留画面时只计一次，同帧内的多目标/多段相同数值通过出现序号保留。
 */
export class CombatHitDeduplicator {
  private seenHits = new Map<string, number>();
  private seenRejects = new Map<string, number>();
  private lastBattleId = "";
  private readonly ttlMs: number;

  constructor(ttlMs = 4_000) {
    this.ttlMs = ttlMs;
  }

  reset() {
    this.seenHits.clear();
    this.seenRejects.clear();
    this.lastBattleId = "";
  }

  private prune(now: number, battleId: string) {
    if (battleId !== this.lastBattleId) {
      this.seenHits.clear();
      this.seenRejects.clear();
      this.lastBattleId = battleId;
      return;
    }
    for (const [k, lastAt] of this.seenHits) {
      if (now - lastAt > this.ttlMs) this.seenHits.delete(k);
    }
    for (const [k, lastAt] of this.seenRejects) {
      if (now - lastAt > this.ttlMs) this.seenRejects.delete(k);
    }
  }

  filterAccepted(
    battleId: string,
    round: number,
    hits: readonly ParsedCombatHit[],
    now = Date.now(),
  ): ParsedCombatHit[] {
    this.prune(now, battleId);
    const frameOcc = new Map<string, number>();
    const fresh: ParsedCombatHit[] = [];
    for (const h of hits) {
      const base = `${battleId}|${round}|${h.unitId}|${h.isMiss ? "miss" : h.damage ?? 0}|${h.isCrit ? 1 : 0}`;
      const occ = frameOcc.get(base) ?? 0;
      frameOcc.set(base, occ + 1);
      const key = `${base}#${occ}`;
      const prevAt = this.seenHits.get(key);
      if (prevAt !== undefined && now - prevAt <= this.ttlMs) {
        this.seenHits.set(key, now);
        continue;
      }
      this.seenHits.set(key, now);
      fresh.push(h);
    }
    return fresh;
  }

  filterRejected(
    battleId: string,
    round: number,
    rejected: readonly RejectedCombatHit[],
    now = Date.now(),
  ): RejectedCombatHit[] {
    this.prune(now, battleId);
    const frameOcc = new Map<string, number>();
    const fresh: RejectedCombatHit[] = [];
    for (const r of rejected) {
      const base = `${battleId}|${round}|${r.reason}|${r.rawLine}`;
      const occ = frameOcc.get(base) ?? 0;
      frameOcc.set(base, occ + 1);
      const key = `${base}#${occ}`;
      const prevAt = this.seenRejects.get(key);
      if (prevAt !== undefined && now - prevAt <= this.ttlMs) {
        this.seenRejects.set(key, now);
        continue;
      }
      this.seenRejects.set(key, now);
      fresh.push(r);
    }
    return fresh;
  }
}

/**
 * 导出脱敏 AI 离线分析包：将真实单位名替换为代号，保留全部统计分布、拒识率与 OCR 经验状态。
 */
export function buildAnonymizedAiBundle(opts: {
  logCount: number;
  recentLogs: readonly Record<string, unknown>[];
  ocrProfile: Record<string, unknown>;
  petStats: ZhuaguiPetStatsFile;
}): Record<string, unknown> {
  const unitList = Object.values(opts.petStats.units).map((u, idx) => {
    const bucketSummaries: Record<string, PetBucketSummary & { rejectReasons: Partial<Record<RejectReason, number>> }> = {};
    for (const [k, b] of Object.entries(u.buckets)) {
      bucketSummaries[k] = {
        ...computePetBucketSummary(b),
        rejectReasons: b.rejectReasons,
      };
    }
    return {
      codeName: `${u.role === "pet" ? "召唤兽" : "角色"}-${idx + 1}`,
      damageType: u.damageType,
      buckets: bucketSummaries,
    };
  });

  return {
    exportedAt: new Date().toISOString(),
    schemaVersion: 2,
    note: "脱敏分析包：已隐去真实角色名与召唤兽昵称，供 AI 离线分析特性、抗性与 OCR 优化方向。",
    logCount: opts.logCount,
    recentLogs: opts.recentLogs.slice(0, 120),
    ocrProfile: opts.ocrProfile,
    units: unitList,
  };
}
