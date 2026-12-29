/**
 * 抓鬼/战斗阶段伤害统计、分桶抗性分析、伤害集中分布计算与落盘数据结构（纯 TS，无 DOM/Tauri 依赖，可单测）。
 */

import type { DamageType, RejectReason } from "./zhuaguiCombat";
import { GHOST_ARCHETYPES, type ActiveGhostTask, type GhostArchetypeId, type GhostKind, type ZhuaguiMapId } from "./zhuaguiData";
import type { ZhuaguiLogEntry } from "./zhuaguiSync";

export type CombatHitKind = "primary" | "splash" | "combo" | "unknown";

export interface CombatDamageEvent {
  id: string;
  ts: number;
  battleId?: string;
  round: number;
  unitId: string;
  displayName: string;
  role: "char" | "pet";
  sectOrSpecies?: string;
  damageType: DamageType;
  skillName?: string;
  hitKind: CombatHitKind;
  targetKind: GhostKind;
  targetArchetype: GhostArchetypeId;
  targetTitle?: string;
  damage: number;
  isCrit: boolean;
  isMiss: boolean;
  simulated?: boolean;
}

export interface BattleRoundUnitHit {
  unitId: string;
  displayName: string;
  role: "char" | "pet";
  hits: number;
  damage: number;
  crits: number;
  misses: number;
}

export interface CombatRoundRecord {
  round: number;
  startedAt: number;
  lastSeenAt: number;
  durationSec: number;
  hudRemaining: number | null;
  hudText?: string;
  archetypeSnapshot: GhostArchetypeId;
  damageEventCount: number;
  totalDamage: number;
  critCount: number;
  missCount: number;
  unitHits: BattleRoundUnitHit[];
}

export type RoundBucket = "one_round" | "multi_round";

export interface CombatBattleRecord {
  battleId: string;
  sessionId: string;
  kind: GhostKind;
  taskKey?: string;
  taskRound: number | null;
  mapId?: ZhuaguiMapId;
  x?: number;
  y?: number;
  ghostTitle?: string;
  ghostName?: string;
  archetype: GhostArchetypeId;
  startedAt: number;
  endedAt: number | null;
  durationSec: number;
  totalRounds: number;
  roundBucket: RoundBucket;
  status: "in_progress" | "completed" | "aborted" | "unverified";
  /** 完成来源：settled=由抓鬼完成/替换结算关联；hud_exit=仅靠 HUD 消失推算退战 */
  completionSource?: "settled" | "hud_exit";
  /** 归属置信度：bound=唯一或锚定关联；ambiguous=大小鬼并存且未识别锚点，暂不猜归属 */
  bindingConfidence?: "bound" | "ambiguous";
  rounds: CombatRoundRecord[];
  simulated?: boolean;
}

export interface CombatRoundJournalEntry {
  ts: number;
  phase: "round_started" | "round_settled" | "battle_completed";
  sessionId: string;
  battleId: string;
  kind: GhostKind;
  taskKey?: string;
  taskRound: number | null;
  mapId?: ZhuaguiMapId;
  x?: number;
  y?: number;
  ghostTitle?: string;
  ghostName?: string;
  archetype: GhostArchetypeId;
  round: number;
  totalRounds: number;
  roundBucket: RoundBucket;
  durationSec: number;
  hudRemaining: number | null;
  hudText?: string;
  damageEventCount: number;
  totalDamage: number;
  critCount: number;
  missCount: number;
  unitHits: BattleRoundUnitHit[];
}

export interface CombatStatsSessionFile {
  version: 1;
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  status: "active" | "archived";
  ghostCount: number;
  rejectedCount: number;
  rejectReasons: Partial<Record<RejectReason, number>>;
  events: CombatDamageEvent[];
  battles: CombatBattleRecord[];
}

export interface CombatSessionListItem {
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  status: string;
  eventCount: number;
  unitCount: number;
  ghostCount: number;
  battleCount: number;
  oneRoundCount: number;
  fileName: string;
  bytes: number;
}

export interface DamageHistogramBin {
  from: number;
  to: number;
  label: string;
  normalCount: number;
  critCount: number;
  totalCount: number;
}

export interface ArchetypeDamageBreakdown {
  archetype: GhostArchetypeId;
  name: string;
  samples: number;
  missCount: number;
  avgPrimary: number | null;
  avgSplash: number | null;
  avgAll: number;
  critRatePct: number;
  missRatePct: number;
  resistanceFlag: "low" | "normal";
}

export interface DamageScatterPoint {
  idx: number;
  damage: number;
  isCrit: boolean;
  hitKind: CombatHitKind;
  targetArchetype: GhostArchetypeId;
  skillName?: string;
}

export interface OverlayUnitDamageSummary {
  unitId: string;
  displayName: string;
  role: "char" | "pet";
  sectOrSpecies?: string;
  damageType: DamageType;
  primaryAvg: number | null;
  primaryCount: number;
  primaryMin: number | null;
  primaryMax: number | null;
  splashAvg: number | null;
  splashCount: number;
  splashMin: number | null;
  splashMax: number | null;
  comboCount: number;
  critCount: number;
  totalHits: number;
  critRatePct: number;
  missCount: number;
  minDamage: number;
  maxDamage: number;
  p25: number;
  p50: number;
  p75: number;
  concentratedRange: string;
  histogram: DamageHistogramBin[];
  recentPoints: DamageScatterPoint[];
  byArchetype: ArchetypeDamageBreakdown[];
  lowResWarning?: string;
}

export interface ArchetypeRoundSummary {
  archetype: GhostArchetypeId;
  name: string;
  kind: GhostKind;
  battleCount: number;
  oneRoundCount: number;
  multiRoundCount: number;
  oneRoundRatePct: number;
  avgRounds: number;
  minRounds: number;
  maxRounds: number;
  avgDurationSec: number;
  classification: "one_round" | "mixed" | "multi_round";
}

export interface RoundStatsSummary {
  totalBattles: number;
  unverifiedBattles: number;
  abortedBattles: number;
  inProgressBattles: number;
  oneRoundBattles: number;
  multiRoundBattles: number;
  oneRoundRatePct: number;
  avgRounds: number;
  maxRounds: number;
  totalRoundsPlayed: number;
  avgRoundDurationSec: number;
  activeBattleRound: number | null;
  activeBattleArchetypeName: string | null;
  byArchetype: ArchetypeRoundSummary[];
  oneRoundMonsters: ArchetypeRoundSummary[];
  multiRoundMonsters: ArchetypeRoundSummary[];
}

export interface OverlayCombatStatsSummary {
  enabled: boolean;
  sessionId: string;
  startedAt: number;
  totalEvents: number;
  rejectedCount: number;
  units: OverlayUnitDamageSummary[];
  rounds: RoundStatsSummary;
}

export function createCombatSessionId(now = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 5);
  return `cs_${stamp}_${rand}`;
}

export function createEmptyCombatSession(now = Date.now()): CombatStatsSessionFile {
  return {
    version: 1,
    sessionId: createCombatSessionId(now),
    startedAt: now,
    endedAt: null,
    status: "active",
    ghostCount: 0,
    rejectedCount: 0,
    rejectReasons: {},
    events: [],
    battles: [],
  };
}

function normalizeUnitHits(raw: unknown): BattleRoundUnitHit[] {
  if (!Array.isArray(raw)) return [];
  const out: BattleRoundUnitHit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const u = item as Partial<BattleRoundUnitHit>;
    if (typeof u.unitId !== "string" || typeof u.displayName !== "string") continue;
    out.push({
      unitId: u.unitId,
      displayName: u.displayName,
      role: u.role === "pet" ? "pet" : "char",
      hits: typeof u.hits === "number" && Number.isFinite(u.hits) ? u.hits : 0,
      damage: typeof u.damage === "number" && Number.isFinite(u.damage) ? u.damage : 0,
      crits: typeof u.crits === "number" && Number.isFinite(u.crits) ? u.crits : 0,
      misses: typeof u.misses === "number" && Number.isFinite(u.misses) ? u.misses : 0,
    });
  }
  return out;
}

function normalizeRoundRecord(raw: unknown): CombatRoundRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<CombatRoundRecord>;
  if (typeof r.round !== "number" || !Number.isFinite(r.round) || r.round < 1) return null;
  const startedAt = typeof r.startedAt === "number" && Number.isFinite(r.startedAt) ? r.startedAt : Date.now();
  const lastSeenAt = typeof r.lastSeenAt === "number" && Number.isFinite(r.lastSeenAt) ? r.lastSeenAt : startedAt;
  return {
    round: Math.round(r.round),
    startedAt,
    lastSeenAt,
    durationSec:
      typeof r.durationSec === "number" && Number.isFinite(r.durationSec)
        ? Math.max(1, Math.round(r.durationSec))
        : Math.max(1, Math.round((lastSeenAt - startedAt) / 1000)),
    hudRemaining: typeof r.hudRemaining === "number" && Number.isFinite(r.hudRemaining) ? r.hudRemaining : null,
    ...(typeof r.hudText === "string" && r.hudText ? { hudText: r.hudText } : {}),
    archetypeSnapshot:
      typeof r.archetypeSnapshot === "string" && r.archetypeSnapshot in GHOST_ARCHETYPES
        ? r.archetypeSnapshot
        : "unknown",
    damageEventCount: typeof r.damageEventCount === "number" && Number.isFinite(r.damageEventCount) ? r.damageEventCount : 0,
    totalDamage: typeof r.totalDamage === "number" && Number.isFinite(r.totalDamage) ? r.totalDamage : 0,
    critCount: typeof r.critCount === "number" && Number.isFinite(r.critCount) ? r.critCount : 0,
    missCount: typeof r.missCount === "number" && Number.isFinite(r.missCount) ? r.missCount : 0,
    unitHits: normalizeUnitHits(r.unitHits),
  };
}

export function normalizeCombatSessionFile(raw: unknown): CombatStatsSessionFile {
  if (!raw || typeof raw !== "object") {
    return createEmptyCombatSession();
  }
  const obj = raw as Partial<CombatStatsSessionFile>;
  const events: CombatDamageEvent[] = [];
  if (Array.isArray(obj.events)) {
    for (const item of obj.events) {
      if (!item || typeof item !== "object") continue;
      const e = item as Partial<CombatDamageEvent>;
      if (
        typeof e.id !== "string" ||
        typeof e.unitId !== "string" ||
        typeof e.displayName !== "string" ||
        (e.role !== "char" && e.role !== "pet") ||
        typeof e.damage !== "number" ||
        !Number.isFinite(e.damage)
      ) {
        continue;
      }
      events.push({
        id: e.id,
        ts: typeof e.ts === "number" && Number.isFinite(e.ts) ? e.ts : Date.now(),
        ...(typeof e.battleId === "string" && e.battleId ? { battleId: e.battleId } : {}),
        round: typeof e.round === "number" && Number.isFinite(e.round) ? e.round : 1,
        unitId: e.unitId,
        displayName: e.displayName,
        role: e.role,
        ...(typeof e.sectOrSpecies === "string" && e.sectOrSpecies ? { sectOrSpecies: e.sectOrSpecies } : {}),
        damageType:
          e.damageType === "physical" || e.damageType === "magic" || e.damageType === "fixed"
            ? e.damageType
            : "unknown",
        ...(typeof e.skillName === "string" && e.skillName ? { skillName: e.skillName } : {}),
        hitKind:
          e.hitKind === "primary" || e.hitKind === "splash" || e.hitKind === "combo"
            ? e.hitKind
            : "unknown",
        targetKind: e.targetKind === "big" ? "big" : "small",
        targetArchetype:
          typeof e.targetArchetype === "string" && e.targetArchetype in GHOST_ARCHETYPES
            ? e.targetArchetype
            : "unknown",
        ...(typeof e.targetTitle === "string" && e.targetTitle ? { targetTitle: e.targetTitle } : {}),
        damage: Math.max(0, Math.round(e.damage)),
        isCrit: Boolean(e.isCrit),
        isMiss: Boolean(e.isMiss),
        ...(e.simulated ? { simulated: true } : {}),
      });
    }
  }
  const battles: CombatBattleRecord[] = [];
  if (Array.isArray(obj.battles)) {
    for (const item of obj.battles) {
      if (!item || typeof item !== "object") continue;
      const b = item as Partial<CombatBattleRecord>;
      if (typeof b.battleId !== "string" || !b.battleId) continue;
      const rounds = Array.isArray(b.rounds)
        ? b.rounds.map(normalizeRoundRecord).filter((r): r is CombatRoundRecord => r !== null)
        : [];
      const totalRounds =
        typeof b.totalRounds === "number" && Number.isFinite(b.totalRounds) && b.totalRounds >= 1
          ? Math.round(b.totalRounds)
          : Math.max(1, rounds.length);
      const startedAt = typeof b.startedAt === "number" && Number.isFinite(b.startedAt) ? b.startedAt : Date.now();
      const endedAt = typeof b.endedAt === "number" && Number.isFinite(b.endedAt) ? b.endedAt : null;
      battles.push({
        battleId: b.battleId,
        sessionId: typeof b.sessionId === "string" && b.sessionId ? b.sessionId : (obj.sessionId ?? ""),
        kind: b.kind === "big" ? "big" : "small",
        ...(typeof b.taskKey === "string" && b.taskKey ? { taskKey: b.taskKey } : {}),
        taskRound: typeof b.taskRound === "number" && Number.isFinite(b.taskRound) ? b.taskRound : null,
        ...(typeof b.mapId === "string" && b.mapId ? { mapId: b.mapId } : {}),
        ...(typeof b.x === "number" && Number.isFinite(b.x) ? { x: b.x } : {}),
        ...(typeof b.y === "number" && Number.isFinite(b.y) ? { y: b.y } : {}),
        ...(typeof b.ghostTitle === "string" && b.ghostTitle ? { ghostTitle: b.ghostTitle } : {}),
        ...(typeof b.ghostName === "string" && b.ghostName ? { ghostName: b.ghostName } : {}),
        archetype:
          typeof b.archetype === "string" && b.archetype in GHOST_ARCHETYPES
            ? b.archetype
            : "unknown",
        startedAt,
        endedAt,
        durationSec:
          typeof b.durationSec === "number" && Number.isFinite(b.durationSec)
            ? Math.max(1, Math.round(b.durationSec))
            : endedAt
              ? Math.max(1, Math.round((endedAt - startedAt) / 1000))
              : 1,
        totalRounds,
        roundBucket: totalRounds <= 1 ? "one_round" : "multi_round",
        status:
          b.status === "completed" || b.status === "aborted" || b.status === "unverified" ? b.status : "in_progress",
        ...(b.completionSource === "settled" || b.completionSource === "hud_exit"
          ? { completionSource: b.completionSource }
          : {}),
        ...(b.bindingConfidence === "bound" || b.bindingConfidence === "ambiguous"
          ? { bindingConfidence: b.bindingConfidence }
          : {}),
        rounds,
        ...(b.simulated ? { simulated: true } : {}),
      });
    }
  }
  return {
    version: 1,
    sessionId: typeof obj.sessionId === "string" && obj.sessionId ? obj.sessionId : createCombatSessionId(),
    startedAt: typeof obj.startedAt === "number" && Number.isFinite(obj.startedAt) ? obj.startedAt : Date.now(),
    endedAt: typeof obj.endedAt === "number" && Number.isFinite(obj.endedAt) ? obj.endedAt : null,
    status: obj.status === "archived" ? "archived" : "active",
    ghostCount: typeof obj.ghostCount === "number" && Number.isFinite(obj.ghostCount) ? obj.ghostCount : 0,
    rejectedCount: typeof obj.rejectedCount === "number" && Number.isFinite(obj.rejectedCount) ? obj.rejectedCount : 0,
    rejectReasons: obj.rejectReasons && typeof obj.rejectReasons === "object" ? { ...obj.rejectReasons } : {},
    events,
    battles,
  };
}

function avg(nums: readonly number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function formatShortDamage(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function chooseBinStep(span: number): number {
  const raw = Math.max(100, span / 8);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return Math.max(100, Math.round(step * mag));
}

export function buildDamageHistogram(
  hits: readonly { damage: number; isCrit: boolean }[],
): { bins: DamageHistogramBin[]; concentratedRange: string } {
  if (hits.length === 0) return { bins: [], concentratedRange: "-" };
  let min = hits[0].damage;
  let max = hits[0].damage;
  for (const h of hits) {
    if (h.damage < min) min = h.damage;
    if (h.damage > max) max = h.damage;
  }
  const step = chooseBinStep(Math.max(200, max - min));
  const start = Math.floor(min / step) * step;
  const end = Math.max(start + step, Math.ceil((max + 1) / step) * step);
  const binMap = new Map<number, DamageHistogramBin>();
  for (let v = start; v < end; v += step) {
    binMap.set(v, {
      from: v,
      to: v + step,
      label: `${formatShortDamage(v)}-${formatShortDamage(v + step)}`,
      normalCount: 0,
      critCount: 0,
      totalCount: 0,
    });
  }
  for (const h of hits) {
    const key = Math.floor(h.damage / step) * step;
    const bin = binMap.get(key);
    if (!bin) continue;
    if (h.isCrit) bin.critCount += 1;
    else bin.normalCount += 1;
    bin.totalCount += 1;
  }
  const bins = [...binMap.values()].filter((b) => b.totalCount > 0 || hits.length <= 3 ? true : b.from >= start && b.to <= end);
  // 找非暴击优先或总命中最高的桶作为集中区间
  let peak: DamageHistogramBin | null = null;
  for (const b of bins) {
    if (!peak || b.totalCount > peak.totalCount) peak = b;
  }
  const concentratedRange = peak ? `${peak.from}~${peak.to}` : "-";
  return { bins, concentratedRange };
}

export function summarizeSessionUnits(session: CombatStatsSessionFile): OverlayUnitDamageSummary[] {
  const grouped = new Map<string, CombatDamageEvent[]>();
  for (const e of session.events) {
    const list = grouped.get(e.unitId) ?? [];
    list.push(e);
    grouped.set(e.unitId, list);
  }

  const summaries: OverlayUnitDamageSummary[] = [];
  for (const [unitId, events] of grouped) {
    const first = events[0];
    const primaryHits: number[] = [];
    const splashHits: number[] = [];
    const allMainHits: { damage: number; isCrit: boolean }[] = [];
    const allDmgNums: number[] = [];
    const recentPoints: DamageScatterPoint[] = [];
    let comboCount = 0;
    let critCount = 0;
    let missCount = 0;

    const archMap = new Map<
      GhostArchetypeId,
      { primary: number[]; splash: number[]; all: number[]; crits: number; misses: number }
    >();

    for (const e of events) {
      const aBucket = archMap.get(e.targetArchetype) ?? {
        primary: [],
        splash: [],
        all: [],
        crits: 0,
        misses: 0,
      };
      if (e.isMiss) {
        missCount += 1;
        aBucket.misses += 1;
        archMap.set(e.targetArchetype, aBucket);
        continue;
      }
      if (e.damage <= 0) continue;

      if (e.hitKind === "combo") {
        comboCount += 1;
      } else {
        if (e.isCrit) {
          critCount += 1;
          aBucket.crits += 1;
        }
        allMainHits.push({ damage: e.damage, isCrit: e.isCrit });
        allDmgNums.push(e.damage);
        aBucket.all.push(e.damage);
        if (e.hitKind === "primary") {
          primaryHits.push(e.damage);
          aBucket.primary.push(e.damage);
        } else if (e.hitKind === "splash") {
          splashHits.push(e.damage);
          aBucket.splash.push(e.damage);
        }
        recentPoints.push({
          idx: recentPoints.length + 1,
          damage: e.damage,
          isCrit: e.isCrit,
          hitKind: e.hitKind,
          targetArchetype: e.targetArchetype,
          skillName: e.skillName,
        });
      }
      archMap.set(e.targetArchetype, aBucket);
    }

    const totalHits = allMainHits.length;
    const sorted = [...allDmgNums].sort((a, b) => a - b);
    const { bins, concentratedRange } = buildDamageHistogram(allMainHits);

    // 按怪物造型统计，识别高抗性导致伤害异常偏低的目标
    const rawArchs = [...archMap.entries()].map(([archetype, b]) => {
      const samples = b.all.length;
      const attempts = samples + b.misses;
      const avgP = avg(b.primary);
      const avgS = avg(b.splash);
      const avgA = avg(b.all) ?? 0;
      return {
        archetype,
        name: GHOST_ARCHETYPES[archetype]?.name ?? "未知",
        samples,
        missCount: b.misses,
        avgPrimary: avgP,
        avgSplash: avgS,
        avgAll: avgA,
        critRatePct: samples > 0 ? Math.round((b.crits / samples) * 100) : 0,
        missRatePct: attempts > 0 ? Math.round((b.misses / attempts) * 100) : 0,
      };
    });

    const refCandidates = rawArchs
      .filter((a) => a.samples >= 2 && a.avgAll > 0)
      .map((a) => a.avgPrimary ?? a.avgAll);
    const refMax = refCandidates.length > 0 ? Math.max(...refCandidates) : 0;

    let lowResWarning: string | undefined;
    const byArchetype: ArchetypeDamageBreakdown[] = rawArchs
      .map((a) => {
        const cmpVal = a.avgPrimary ?? a.avgAll;
        const isLow =
          refMax > 0 &&
          a.samples >= 2 &&
          cmpVal > 0 &&
          (cmpVal <= refMax * 0.62 ||
            (first.damageType === "magic" && a.archetype === "mamian" && cmpVal <= refMax * 0.78) ||
            (first.damageType === "physical" && a.archetype === "niutou" && cmpVal <= refMax * 0.78) ||
            (a.archetype === "yegui" && cmpVal <= refMax * 0.78));
        if (isLow && !lowResWarning) {
          const dropPct = Math.round((1 - cmpVal / refMax) * 100);
          lowResWarning = `基于 ${a.samples} 次样本：打${a.name}均伤 ${cmpVal}（较最高均伤 ${refMax} 低 ${dropPct}%，疑高抗·受技能/点选/暴击影响）`;
        } else if (!lowResWarning && a.archetype === "kulou" && a.missRatePct >= 30 && a.missCount >= 2) {
          const attempts = a.samples + a.missCount;
          lowResWarning = `基于 ${attempts} 次出手样本：打${a.name}闪避 ${a.missRatePct}%（${a.missCount}/${attempts}）`;
        }
        return {
          ...a,
          resistanceFlag: (isLow ? "low" : "normal") as "low" | "normal",
        };
      })
      .sort((a, b) => b.samples - a.samples);

    summaries.push({
      unitId,
      displayName: first.displayName,
      role: first.role,
      sectOrSpecies: first.sectOrSpecies,
      damageType: first.damageType,
      primaryAvg: avg(primaryHits),
      primaryCount: primaryHits.length,
      primaryMin: primaryHits.length > 0 ? Math.min(...primaryHits) : null,
      primaryMax: primaryHits.length > 0 ? Math.max(...primaryHits) : null,
      splashAvg: avg(splashHits),
      splashCount: splashHits.length,
      splashMin: splashHits.length > 0 ? Math.min(...splashHits) : null,
      splashMax: splashHits.length > 0 ? Math.max(...splashHits) : null,
      comboCount,
      critCount,
      totalHits,
      critRatePct: totalHits > 0 ? Math.round((critCount / totalHits) * 100) : 0,
      missCount,
      minDamage: sorted.length > 0 ? sorted[0] : 0,
      maxDamage: sorted.length > 0 ? sorted[sorted.length - 1] : 0,
      p25: percentile(sorted, 25),
      p50: percentile(sorted, 50),
      p75: percentile(sorted, 75),
      concentratedRange,
      histogram: bins,
      recentPoints: recentPoints.slice(-60),
      byArchetype,
      lowResWarning,
    });
  }

  // 排序：角色在前、召唤兽在后，内部按主段均伤降序
  return summaries.sort((a, b) => {
    if (a.role !== b.role) return a.role === "char" ? -1 : 1;
    const va = a.primaryAvg ?? a.splashAvg ?? a.p50;
    const vb = b.primaryAvg ?? b.splashAvg ?? b.p50;
    return vb - va;
  });
}

export interface ParsedCombatHudSnapshot {
  inCombat: boolean;
  remainingRounds: number | null;
  explicitRound: number | null;
  hasCommandMenu: boolean;
  cleanText: string;
}

export function parseCombatHudSnapshot(rawText: string): ParsedCombatHudSnapshot {
  const cleanText = rawText.normalize("NFKC").replace(/\s+/g, "");
  if (!cleanText) {
    return { inCombat: false, remainingRounds: null, explicitRound: null, hasCommandMenu: false, cleanText: "" };
  }
  const remMatch = cleanText.match(/剩余回[合含][:：]?(\d{1,3})/);
  const rawRem = remMatch ? Number(remMatch[1]) : null;
  const remainingRounds = rawRem !== null && rawRem >= 1 && rawRem <= 200 ? rawRem : null;

  const expMatch = cleanText.match(/第(\d{1,3})回[合含]/);
  const rawExp = expMatch ? Number(expMatch[1]) : null;
  const explicitRound = rawExp !== null && rawExp >= 1 && rawExp <= 150 ? rawExp : null;

  const hasCommandMenu =
    /(人物|召唤兽)/.test(cleanText) && /(暂离|重置|取消|防御|物理攻击|法术|自动)/.test(cleanText);
  const inCombat = Boolean(/剩余回[合含]/.test(cleanText) || explicitRound !== null || hasCommandMenu);
  return { inCombat, remainingRounds, explicitRound, hasCommandMenu, cleanText };
}

export interface RoundObserveOutcome {
  inCombat: boolean;
  battleChanged: boolean;
  activeBattle: CombatBattleRecord | null;
  settledBattle: CombatBattleRecord | null;
  journalEntries: CombatRoundJournalEntry[];
}

function makeRoundTaskKey(t: ActiveGhostTask): string {
  return [t.kind, t.mapId, t.x, t.y].join("|");
}

function cloneBattle(b: CombatBattleRecord): CombatBattleRecord {
  return {
    ...b,
    rounds: b.rounds.map((r) => ({
      ...r,
      unitHits: r.unitHits.map((u) => ({ ...u })),
    })),
  };
}

function makeJournalEntry(
  phase: CombatRoundJournalEntry["phase"],
  b: CombatBattleRecord,
  r: CombatRoundRecord,
  ts: number,
): CombatRoundJournalEntry {
  return {
    ts,
    phase,
    sessionId: b.sessionId,
    battleId: b.battleId,
    kind: b.kind,
    ...(b.taskKey ? { taskKey: b.taskKey } : {}),
    taskRound: b.taskRound,
    ...(b.mapId ? { mapId: b.mapId } : {}),
    ...(typeof b.x === "number" ? { x: b.x } : {}),
    ...(typeof b.y === "number" ? { y: b.y } : {}),
    ...(b.ghostTitle ? { ghostTitle: b.ghostTitle } : {}),
    ...(b.ghostName ? { ghostName: b.ghostName } : {}),
    archetype: b.archetype,
    round: r.round,
    totalRounds: b.totalRounds,
    roundBucket: b.totalRounds <= 1 ? "one_round" : "multi_round",
    durationSec: r.durationSec,
    hudRemaining: r.hudRemaining,
    ...(r.hudText ? { hudText: r.hudText } : {}),
    damageEventCount: r.damageEventCount,
    totalDamage: r.totalDamage,
    critCount: r.critCount,
    missCount: r.missCount,
    unitHits: r.unitHits.map((u) => ({ ...u })),
  };
}

/**
 * 战斗回合跟踪器：
 * - 依据左上角战斗 HUD（剩余回合 / 第X回合 / 人物召唤兽指令栏）推进当前场次的回合状态；
 * - 防 OCR 单帧数字抖动（步长 1 且当前回合已持续 >=2.5s 或连续两帧确认才跳回合）；
 * - 每回合切换与战斗结束都会生成可立即落盘的 `CombatRoundJournalEntry`。
 */
export class CombatRoundTracker {
  private sessionId: string;
  private active: CombatBattleRecord | null = null;
  private lastConfirmedRemaining: number | null = null;
  private sawExplicitRound = false;
  private pendingRemaining: { value: number; hits: number } | null = null;
  private nonCombatStreak = 0;
  private lastCombatSeenAt = 0;
  private commandPhase: "command" | "animation" = "command";
  private animationSinceAt = 0;
  private completedByTaskKey = new Map<string, CombatBattleRecord>();
  private completedByKind = new Map<GhostKind, CombatBattleRecord>();

  constructor(sessionId = "") {
    this.sessionId = sessionId;
  }

  setSessionId(sessionId: string): void {
    this.sessionId = sessionId;
  }

  getActiveBattle(): CombatBattleRecord | null {
    return this.active ? cloneBattle(this.active) : null;
  }

  private pickBindingTask(tasks: readonly ActiveGhostTask[], preferredKind?: GhostKind | null): ActiveGhostTask | null {
    if (tasks.length === 0) return null;
    if (preferredKind) {
      return tasks.find((t) => t.kind === preferredKind) ?? null;
    }
    if (this.active?.taskKey) {
      const exact = tasks.find((t) => makeRoundTaskKey(t) === this.active!.taskKey);
      if (exact) return exact;
    }
    // 仅存在单一活动任务时可直接绑定；大小鬼并存且未锚定时返回 null，不默认猜小鬼
    return tasks.length === 1 ? tasks[0] : null;
  }

  syncTask(task: ActiveGhostTask, options?: { force?: boolean }): CombatBattleRecord | null {
    if (!this.active) return null;
    const key = makeRoundTaskKey(task);
    if (this.active.taskKey && this.active.taskKey !== key && !options?.force) {
      return null;
    }
    this.active.kind = task.kind;
    this.active.taskKey = key;
    this.active.bindingConfidence = "bound";
    this.active.taskRound = task.round;
    this.active.mapId = task.mapId;
    this.active.x = task.x;
    this.active.y = task.y;
    if (task.ghostTitle) this.active.ghostTitle = task.ghostTitle;
    if (task.ghostName) this.active.ghostName = task.ghostName;
    if (task.archetype !== "unknown") {
      this.active.archetype = task.archetype;
      const cur = this.active.rounds[this.active.rounds.length - 1];
      if (cur) cur.archetypeSnapshot = task.archetype;
    }
    return cloneBattle(this.active);
  }

  attachDamageEvent(ev: CombatDamageEvent): CombatBattleRecord | null {
    if (!this.active) return null;
    const targetRound = this.active.rounds.find((r) => r.round === ev.round) ?? this.active.rounds[this.active.rounds.length - 1];
    if (!targetRound) return null;
    targetRound.damageEventCount += 1;
    if (ev.isMiss) {
      targetRound.missCount += 1;
    } else if (ev.damage > 0) {
      targetRound.totalDamage += ev.damage;
      if (ev.isCrit) targetRound.critCount += 1;
    }
    let unit = targetRound.unitHits.find((u) => u.unitId === ev.unitId);
    if (!unit) {
      unit = {
        unitId: ev.unitId,
        displayName: ev.displayName,
        role: ev.role,
        hits: 0,
        damage: 0,
        crits: 0,
        misses: 0,
      };
      targetRound.unitHits.push(unit);
    }
    if (ev.isMiss) {
      unit.misses += 1;
    } else {
      unit.hits += 1;
      unit.damage += ev.damage;
      if (ev.isCrit) unit.crits += 1;
    }
    return cloneBattle(this.active);
  }

  consumeCompletedBattleForTask(task: Pick<ActiveGhostTask, "kind" | "mapId" | "x" | "y" | "acceptedAt">, now = Date.now()): CombatBattleRecord | null {
    const key = makeRoundTaskKey(task as ActiveGhostTask);
    const byKey = this.completedByTaskKey.get(key);
    if (byKey && now - (byKey.endedAt ?? byKey.startedAt) <= 180_000) {
      this.completedByTaskKey.delete(key);
      if (this.completedByKind.get(task.kind)?.battleId === byKey.battleId) {
        this.completedByKind.delete(task.kind);
      }
      return byKey;
    }
    const byKind = this.completedByKind.get(task.kind);
    if (
      byKind &&
      byKind.bindingConfidence !== "ambiguous" &&
      (!byKind.taskKey || byKind.taskKey === key) &&
      now - (byKind.endedAt ?? byKind.startedAt) <= 180_000 &&
      byKind.endedAt !== null &&
      byKind.endedAt >= task.acceptedAt
    ) {
      this.completedByKind.delete(task.kind);
      if (byKind.taskKey) this.completedByTaskKey.delete(byKind.taskKey);
      return byKind;
    }
    return null;
  }

  restoreCompletedBattle(battle: CombatBattleRecord): void {
    const copy = cloneBattle(battle);
    if (copy.taskKey) this.completedByTaskKey.set(copy.taskKey, copy);
    this.completedByKind.set(copy.kind, copy);
  }

  private createRoundRecord(round: number, now: number, snap: ParsedCombatHudSnapshot, archetype: GhostArchetypeId): CombatRoundRecord {
    return {
      round,
      startedAt: now,
      lastSeenAt: now,
      durationSec: 1,
      hudRemaining: snap.remainingRounds,
      ...(snap.cleanText ? { hudText: snap.cleanText.slice(0, 80) } : {}),
      archetypeSnapshot: archetype,
      damageEventCount: 0,
      totalDamage: 0,
      critCount: 0,
      missCount: 0,
      unitHits: [],
    };
  }

  private closeCurrentRound(now: number, journal: CombatRoundJournalEntry[]): void {
    if (!this.active) return;
    const cur = this.active.rounds[this.active.rounds.length - 1];
    if (!cur) return;
    cur.lastSeenAt = now;
    cur.durationSec = Math.max(1, Math.round((now - cur.startedAt) / 1000));
    cur.archetypeSnapshot = this.active.archetype;
    journal.push(makeJournalEntry("round_settled", this.active, cur, now));
  }

  private finalizeActive(
    status: "completed" | "aborted" | "unverified",
    now: number,
    completionSource?: "settled" | "hud_exit",
  ): { settled: CombatBattleRecord; journal: CombatRoundJournalEntry[] } | null {
    if (!this.active) return null;
    const journal: CombatRoundJournalEntry[] = [];
    const endAt = Math.max(this.active.startedAt, Math.min(now, this.lastCombatSeenAt || now));
    this.closeCurrentRound(endAt, journal);
    this.active.endedAt = endAt;
    this.active.durationSec = Math.max(1, Math.round((endAt - this.active.startedAt) / 1000));
    const maxR = this.active.rounds[this.active.rounds.length - 1]?.round ?? this.active.totalRounds;
    this.active.totalRounds = Math.max(1, maxR);
    this.active.roundBucket = this.active.totalRounds <= 1 ? "one_round" : "multi_round";
    this.active.status = status;
    if (completionSource) {
      this.active.completionSource = completionSource;
    } else if (status === "unverified") {
      delete this.active.completionSource;
    }
    const finalRound = this.active.rounds[this.active.rounds.length - 1];
    if (finalRound) {
      journal.push(makeJournalEntry("battle_completed", this.active, finalRound, endAt));
    }
    const settled = cloneBattle(this.active);
    if (settled.taskKey) this.completedByTaskKey.set(settled.taskKey, settled);
    this.completedByKind.set(settled.kind, settled);
    this.active = null;
    this.lastConfirmedRemaining = null;
    this.sawExplicitRound = false;
    this.pendingRemaining = null;
    this.nonCombatStreak = 0;
    this.lastCombatSeenAt = 0;
    this.commandPhase = "command";
    this.animationSinceAt = 0;
    return { settled, journal };
  }

  finalizeNow(
    reason: "task_settled" | "task_unverified" | "stopped" | "new_session",
    now = Date.now(),
  ): RoundObserveOutcome {
    const status =
      reason === "task_settled" ? "completed" : reason === "task_unverified" ? "unverified" : "aborted";
    const res = this.finalizeActive(status, now, status === "completed" ? "settled" : undefined);
    if (!res) {
      return { inCombat: false, battleChanged: false, activeBattle: null, settledBattle: null, journalEntries: [] };
    }
    return {
      inCombat: false,
      battleChanged: true,
      activeBattle: null,
      settledBattle: res.settled,
      journalEntries: res.journal,
    };
  }

  observeHud(input: {
    hudText: string;
    activeTasks: readonly ActiveGhostTask[];
    preferredKind?: GhostKind | null;
    now?: number;
  }): RoundObserveOutcome {
    const now = input.now ?? Date.now();
    const snap = parseCombatHudSnapshot(input.hudText);
    const journal: CombatRoundJournalEntry[] = [];

    if (!snap.inCombat) {
      if (!this.active) {
        return { inCombat: false, battleChanged: false, activeBattle: null, settledBattle: null, journalEntries: [] };
      }
      this.nonCombatStreak += 1;
      if (this.nonCombatStreak >= 2 && now - this.lastCombatSeenAt >= 1800) {
        // 仅凭战斗 HUD 消失时先记为待核，避免撤退、死亡或切窗直接污染已完成一回合率；关联任务结算时再转正
        const res = this.finalizeActive("unverified", now, "hud_exit");
        if (res) {
          return {
            inCombat: false,
            battleChanged: true,
            activeBattle: null,
            settledBattle: res.settled,
            journalEntries: res.journal,
          };
        }
      }
      return {
        inCombat: true,
        battleChanged: false,
        activeBattle: cloneBattle(this.active),
        settledBattle: null,
        journalEntries: [],
      };
    }

    this.nonCombatStreak = 0;
    this.lastCombatSeenAt = now;
    const bound = this.pickBindingTask(input.activeTasks, input.preferredKind);

    if (!this.active) {
      const initRound = snap.explicitRound !== null && snap.explicitRound <= 10 ? snap.explicitRound : 1;
      if (snap.explicitRound !== null) this.sawExplicitRound = true;
      this.lastConfirmedRemaining = snap.remainingRounds;
      this.pendingRemaining = null;
      this.commandPhase = snap.hasCommandMenu ? "command" : "animation";
      this.animationSinceAt = snap.hasCommandMenu ? 0 : now;

      const archetype: GhostArchetypeId = bound?.archetype ?? "unknown";
      const firstRoundRec = this.createRoundRecord(initRound, now, snap, archetype);
      this.active = {
        battleId: `bt_${now}_${Math.random().toString(36).slice(2, 6)}`,
        sessionId: this.sessionId,
        kind: bound?.kind ?? "small",
        ...(bound ? { taskKey: makeRoundTaskKey(bound) } : {}),
        taskRound: bound?.round ?? null,
        ...(bound ? { mapId: bound.mapId, x: bound.x, y: bound.y } : {}),
        ...(bound?.ghostTitle ? { ghostTitle: bound.ghostTitle } : {}),
        ...(bound?.ghostName ? { ghostName: bound.ghostName } : {}),
        archetype,
        startedAt: now,
        endedAt: null,
        durationSec: 1,
        totalRounds: initRound,
        roundBucket: initRound <= 1 ? "one_round" : "multi_round",
        status: "in_progress",
        bindingConfidence: bound ? "bound" : "ambiguous",
        rounds: [firstRoundRec],
      };
      journal.push(makeJournalEntry("round_started", this.active, firstRoundRec, now));
      return {
        inCombat: true,
        battleChanged: true,
        activeBattle: cloneBattle(this.active),
        settledBattle: null,
        journalEntries: journal,
      };
    }

    // 同步任务名号与主怪造型（若通过战斗名号识别修正了目标类型则切换绑定）
    if (bound) {
      const boundKey = makeRoundTaskKey(bound);
      if (!this.active.taskKey || (input.preferredKind && this.active.kind !== bound.kind)) {
        this.active.kind = bound.kind;
        this.active.taskKey = boundKey;
        this.active.bindingConfidence = "bound";
        this.active.taskRound = bound.round;
        this.active.mapId = bound.mapId;
        this.active.x = bound.x;
        this.active.y = bound.y;
        this.active.ghostTitle = bound.ghostTitle;
        this.active.ghostName = bound.ghostName;
        if (bound.archetype !== "unknown") this.active.archetype = bound.archetype;
      } else if (this.active.taskKey === boundKey) {
        if (bound.ghostTitle) this.active.ghostTitle = bound.ghostTitle;
        if (bound.ghostName) this.active.ghostName = bound.ghostName;
        if (bound.archetype !== "unknown") this.active.archetype = bound.archetype;
      }
    }

    const curRoundRec = this.active.rounds[this.active.rounds.length - 1];
    const curRound = curRoundRec.round;
    let nextRound: number | null = null;

    if (snap.explicitRound !== null) {
      this.sawExplicitRound = true;
      if (snap.explicitRound > curRound && snap.explicitRound - curRound <= 3) {
        nextRound = snap.explicitRound;
      }
    } else if (snap.remainingRounds !== null) {
      if (this.lastConfirmedRemaining === null) {
        this.lastConfirmedRemaining = snap.remainingRounds;
        curRoundRec.hudRemaining = snap.remainingRounds;
      } else {
        const delta = this.lastConfirmedRemaining - snap.remainingRounds;
        if (delta === 0) {
          this.pendingRemaining = null;
        } else if (delta >= 1 && delta <= 8) {
          const roundElapsed = now - curRoundRec.startedAt;
          const samePending = this.pendingRemaining?.value === snap.remainingRounds;
          const hits = samePending ? this.pendingRemaining!.hits + 1 : 1;
          if ((delta === 1 && roundElapsed >= 2500) || hits >= 2) {
            nextRound = curRound + delta;
            this.lastConfirmedRemaining = snap.remainingRounds;
            this.pendingRemaining = null;
          } else {
            this.pendingRemaining = { value: snap.remainingRounds, hits };
          }
        } else {
          this.pendingRemaining = null;
        }
      }
    } else if (this.lastConfirmedRemaining === null && !this.sawExplicitRound) {
      if (!snap.hasCommandMenu) {
        if (this.commandPhase === "command") {
          this.commandPhase = "animation";
          this.animationSinceAt = now;
        }
      } else if (this.commandPhase === "animation") {
        const animDur = now - this.animationSinceAt;
        const roundElapsed = now - curRoundRec.startedAt;
        this.commandPhase = "command";
        this.animationSinceAt = 0;
        if (animDur >= 3500 && roundElapsed >= 5000) {
          nextRound = curRound + 1;
        }
      }
    }

    let battleChanged = false;
    if (nextRound !== null && nextRound > curRound) {
      this.closeCurrentRound(now, journal);
      const newRec = this.createRoundRecord(nextRound, now, snap, this.active.archetype);
      this.active.rounds.push(newRec);
      this.active.totalRounds = nextRound;
      this.active.roundBucket = nextRound <= 1 ? "one_round" : "multi_round";
      this.active.durationSec = Math.max(1, Math.round((now - this.active.startedAt) / 1000));
      journal.push(makeJournalEntry("round_started", this.active, newRec, now));
      battleChanged = true;
    } else {
      curRoundRec.lastSeenAt = now;
      curRoundRec.durationSec = Math.max(1, Math.round((now - curRoundRec.startedAt) / 1000));
      curRoundRec.archetypeSnapshot = this.active.archetype;
      if (snap.cleanText && !curRoundRec.hudText) curRoundRec.hudText = snap.cleanText.slice(0, 80);
      this.active.durationSec = Math.max(1, Math.round((now - this.active.startedAt) / 1000));
    }

    return {
      inCombat: true,
      battleChanged,
      activeBattle: cloneBattle(this.active),
      settledBattle: null,
      journalEntries: journal,
    };
  }
}

export function recordRejectedCombatHits(
  session: CombatStatsSessionFile,
  reasons: readonly RejectReason[],
): CombatStatsSessionFile {
  if (reasons.length === 0) return session;
  const nextReasons: Partial<Record<RejectReason, number>> = { ...session.rejectReasons };
  for (const r of reasons) {
    nextReasons[r] = (nextReasons[r] ?? 0) + 1;
  }
  return {
    ...session,
    rejectedCount: session.rejectedCount + reasons.length,
    rejectReasons: nextReasons,
  };
}

export function recoverInterruptedCombatSession(
  session: CombatStatsSessionFile,
  now = Date.now(),
): CombatStatsSessionFile {
  let changed = false;
  const battles = session.battles.map((b) => {
    if (b.status !== "in_progress") return b;
    changed = true;
    const endedAt = b.endedAt ?? (b.rounds[b.rounds.length - 1]?.lastSeenAt || now);
    return {
      ...b,
      endedAt,
      durationSec: Math.max(1, Math.round((endedAt - b.startedAt) / 1000)),
      status: "aborted" as const,
    };
  });
  return changed ? { ...session, battles } : session;
}

function isConfirmedCompletedBattle(b: CombatBattleRecord): boolean {
  return b.status === "completed" && b.completionSource !== "hud_exit";
}

function isUnverifiedBattle(b: CombatBattleRecord): boolean {
  return b.status === "unverified" || (b.status === "completed" && b.completionSource === "hud_exit");
}

export function upsertBattleInSession(
  session: CombatStatsSessionFile,
  battle: CombatBattleRecord,
): CombatStatsSessionFile {
  const idx = session.battles.findIndex((b) => b.battleId === battle.battleId);
  const nextBattles =
    idx >= 0
      ? session.battles.map((b, i) => (i === idx ? battle : b))
      : [...session.battles, battle];
  const ghostCount =
    nextBattles.length > 0 ? nextBattles.filter(isConfirmedCompletedBattle).length : session.ghostCount;
  return {
    ...session,
    ghostCount,
    battles: nextBattles,
  };
}

/**
 * 将日志确认/撤销/删除操作同步回关联的战斗场次，防止战斗统计与抓鬼日志出现状态割裂。
 */
export function reconcileBattleInSession(
  session: CombatStatsSessionFile,
  battleId: string,
  action: "confirm" | "unverified" | "abort",
): CombatStatsSessionFile {
  const existing = session.battles.find((b) => b.battleId === battleId);
  if (!existing) return session;
  let updated: CombatBattleRecord;
  if (action === "confirm") {
    updated = {
      ...existing,
      status: "completed",
      completionSource: "settled",
    };
  } else if (action === "unverified") {
    updated = {
      ...existing,
      status: "unverified",
      ...(existing.completionSource === "settled" ? { completionSource: undefined } : {}),
    };
  } else {
    updated = {
      ...existing,
      status: "aborted",
    };
  }
  return upsertBattleInSession(session, updated);
}

/**
 * 启动恢复/跨文件对齐：依据权威日志的已确认/待核状态，自愈修复尚未同步的战斗场次状态。
 */
export function reconcileSessionWithLogs(
  session: CombatStatsSessionFile,
  logs: readonly Pick<ZhuaguiLogEntry, "battleId" | "outcome" | "settleMode">[],
): CombatStatsSessionFile {
  if (logs.length === 0 || session.battles.length === 0) return session;
  let next = session;
  for (const entry of logs) {
    if (!entry.battleId) continue;
    const battle = next.battles.find((b) => b.battleId === entry.battleId);
    if (!battle) continue;
    const unverified =
      entry.outcome === "unverified" || (entry.outcome === undefined && entry.settleMode === "auto_vanished");
    if (unverified && battle.status === "completed") {
      next = reconcileBattleInSession(next, entry.battleId, "unverified");
    } else if (
      !unverified &&
      (battle.status === "unverified" || (battle.status === "completed" && battle.completionSource === "hud_exit"))
    ) {
      next = reconcileBattleInSession(next, entry.battleId, "confirm");
    }
  }
  return next;
}

export function summarizeBattleRounds(session: CombatStatsSessionFile): RoundStatsSummary {
  const counted = session.battles.filter((b) => b.rounds.length > 0 || b.totalRounds >= 1);
  const active = [...counted].reverse().find((b) => b.status === "in_progress") ?? null;
  // 统计口径：仅已关联确认完成的场次（排除仅 HUD 退战与待核/中断）纳入一回合率与均回合基线
  const settled = counted.filter(isConfirmedCompletedBattle);
  const unverifiedBattles = counted.filter(isUnverifiedBattle).length;
  const abortedBattles = counted.filter((b) => b.status === "aborted").length;
  const inProgressBattles = counted.filter((b) => b.status === "in_progress").length;
  const base = settled;

  let oneRoundBattles = 0;
  let multiRoundBattles = 0;
  let totalRoundsPlayed = 0;
  let maxRounds = 0;
  let roundDurSum = 0;
  let roundDurCnt = 0;

  const archMap = new Map<
    string,
    { archetype: GhostArchetypeId; kind: GhostKind; rounds: number[]; durations: number[] }
  >();

  for (const b of base) {
    const r = Math.max(1, b.totalRounds);
    totalRoundsPlayed += r;
    if (r > maxRounds) maxRounds = r;
    if (r === 1) oneRoundBattles += 1;
    else multiRoundBattles += 1;

    for (const rr of b.rounds) {
      if (rr.durationSec > 0) {
        roundDurSum += rr.durationSec;
        roundDurCnt += 1;
      }
    }

    const bucketKey = `${b.kind}:${b.archetype}`;
    const bucket = archMap.get(bucketKey) ?? {
      archetype: b.archetype,
      kind: b.kind,
      rounds: [],
      durations: [],
    };
    bucket.rounds.push(r);
    bucket.durations.push(Math.max(1, b.durationSec));
    archMap.set(bucketKey, bucket);
  }

  const totalBattles = base.length;
  const byArchetype: ArchetypeRoundSummary[] = [...archMap.values()]
    .map((item) => {
      const battleCount = item.rounds.length;
      const oneRoundCount = item.rounds.filter((x) => x === 1).length;
      const multiRoundCount = battleCount - oneRoundCount;
      const oneRoundRatePct = battleCount > 0 ? Math.round((oneRoundCount / battleCount) * 100) : 0;
      const avgRounds =
        battleCount > 0 ? Math.round((item.rounds.reduce((a, b) => a + b, 0) / battleCount) * 10) / 10 : 0;
      const classification: ArchetypeRoundSummary["classification"] =
        oneRoundRatePct >= 80 && avgRounds <= 1.2
          ? "one_round"
          : multiRoundCount > oneRoundCount || avgRounds >= 1.6
            ? "multi_round"
            : "mixed";
      return {
        archetype: item.archetype,
        name: GHOST_ARCHETYPES[item.archetype]?.name ?? "未识别",
        kind: item.kind,
        battleCount,
        oneRoundCount,
        multiRoundCount,
        oneRoundRatePct,
        avgRounds,
        minRounds: Math.min(...item.rounds),
        maxRounds: Math.max(...item.rounds),
        avgDurationSec: Math.round(item.durations.reduce((a, b) => a + b, 0) / battleCount),
        classification,
      };
    })
    .sort((a, b) => b.avgRounds - a.avgRounds || b.battleCount - a.battleCount);

  return {
    totalBattles,
    unverifiedBattles,
    abortedBattles,
    inProgressBattles,
    oneRoundBattles,
    multiRoundBattles,
    oneRoundRatePct: totalBattles > 0 ? Math.round((oneRoundBattles / totalBattles) * 100) : 0,
    avgRounds: totalBattles > 0 ? Math.round((totalRoundsPlayed / totalBattles) * 10) / 10 : 0,
    maxRounds,
    totalRoundsPlayed,
    avgRoundDurationSec: roundDurCnt > 0 ? Math.round(roundDurSum / roundDurCnt) : 0,
    activeBattleRound: active ? active.totalRounds : null,
    activeBattleArchetypeName: active ? (GHOST_ARCHETYPES[active.archetype]?.name ?? "未识别") : null,
    byArchetype,
    oneRoundMonsters: byArchetype.filter((a) => a.classification === "one_round"),
    multiRoundMonsters: byArchetype.filter((a) => a.multiRoundCount > 0),
  };
}

export function buildOverlayCombatStatsSummary(
  session: CombatStatsSessionFile,
  enabled: boolean,
): OverlayCombatStatsSummary {
  return {
    enabled,
    sessionId: session.sessionId,
    startedAt: session.startedAt,
    totalEvents: session.events.length,
    rejectedCount: session.rejectedCount,
    units: summarizeSessionUnits(session),
    rounds: summarizeBattleRounds(session),
  };
}

/** 生成一段包含抗性差异（牛头/马面/野鬼）与暴击/副秒的模拟阶段样本，便于预览分布图与悬浮窗联动 */
export function generateDemoCombatEvents(
  accounts: readonly { id: string; name: string; sect?: string }[],
  pets: readonly { id: string; name: string; species?: string }[],
): CombatDamageEvent[] {
  const now = Date.now();
  const charA = accounts[0] ?? { id: "demo-char-1", name: "龙宫主力", sect: "龙宫" };
  const charB = accounts[1] ?? { id: "demo-char-2", name: "凌波输出", sect: "凌波城" };
  const petA = pets[0] ?? { id: "demo-pet-1", name: "须弥画魂", species: "画魂" };
  const petB = pets[1] ?? { id: "demo-pet-2", name: "全力童子", species: "毗舍童子" };

  const out: CombatDamageEvent[] = [];
  let seq = 0;
  const push = (
    item: Omit<CombatDamageEvent, "id" | "ts" | "simulated">,
    offsetMs: number,
  ) => {
    seq += 1;
    out.push({
      ...item,
      id: `sim-${now}-${seq}`,
      ts: now - offsetMs,
      simulated: true,
    });
  };

  const ghosts: { arch: GhostArchetypeId; kind: GhostKind; magMul: number; phyMul: number }[] = [
    { arch: "niutou", kind: "small", magMul: 1.15, phyMul: 0.45 },
    { arch: "mamian", kind: "small", magMul: 0.42, phyMul: 1.15 },
    { arch: "jiangshi", kind: "small", magMul: 1.0, phyMul: 1.0 },
    { arch: "yegui", kind: "small", magMul: 0.52, phyMul: 0.5 },
    { arch: "xixuegui", kind: "big", magMul: 0.95, phyMul: 0.95 },
  ];

  for (let i = 0; i < 24; i++) {
    const g = ghosts[i % ghosts.length];
    const r = (i % 3) + 1;
    const t = (24 - i) * 3200;

    // 龙宫：点选 + 副秒
    const lgCrit = i % 5 === 0;
    const lgPri = Math.round((3400 + (i % 7) * 90) * g.magMul * (lgCrit ? 1.95 : 1));
    push(
      {
        round: r,
        unitId: charA.id,
        displayName: charA.name,
        role: "char",
        sectOrSpecies: charA.sect ?? "龙宫",
        damageType: "magic",
        skillName: "龙卷雨击",
        hitKind: "primary",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: lgPri,
        isCrit: lgCrit,
        isMiss: false,
      },
      t,
    );
    push(
      {
        round: r,
        unitId: charA.id,
        displayName: charA.name,
        role: "char",
        sectOrSpecies: charA.sect ?? "龙宫",
        damageType: "magic",
        skillName: "龙卷雨击",
        hitKind: "splash",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: Math.round((2750 + (i % 5) * 80) * g.magMul * (i % 6 === 0 ? 1.9 : 1)),
        isCrit: i % 6 === 0,
        isMiss: false,
      },
      t - 10,
    );

    // 凌波物理：点选 + 翻江副秒
    const lbCrit = i % 4 === 0;
    push(
      {
        round: r,
        unitId: charB.id,
        displayName: charB.name,
        role: "char",
        sectOrSpecies: charB.sect ?? "凌波城",
        damageType: "physical",
        skillName: "浪涌",
        hitKind: "primary",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: Math.round((4100 + (i % 6) * 110) * g.phyMul * (lbCrit ? 2.0 : 1)),
        isCrit: lbCrit,
        isMiss: false,
      },
      t - 500,
    );
    push(
      {
        round: r,
        unitId: charB.id,
        displayName: charB.name,
        role: "char",
        sectOrSpecies: charB.sect ?? "凌波城",
        damageType: "physical",
        skillName: "翻江搅海",
        hitKind: "splash",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: Math.round((2900 + (i % 5) * 90) * g.phyMul),
        isCrit: false,
        isMiss: false,
      },
      t - 520,
    );

    // 须弥法宠：主目标 + 副秒
    const pmCrit = i % 4 === 1;
    push(
      {
        round: r,
        unitId: petA.id,
        displayName: petA.name,
        role: "pet",
        sectOrSpecies: petA.species ?? "画魂",
        damageType: "magic",
        skillName: "泰山压顶",
        hitKind: "primary",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: Math.round((3100 + (i % 5) * 85) * g.magMul * (pmCrit ? 1.95 : 1)),
        isCrit: pmCrit,
        isMiss: false,
      },
      t - 900,
    );
    push(
      {
        round: r,
        unitId: petA.id,
        displayName: petA.name,
        role: "pet",
        sectOrSpecies: petA.species ?? "画魂",
        damageType: "magic",
        skillName: "泰山压顶",
        hitKind: "splash",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: Math.round((2550 + (i % 4) * 75) * g.magMul),
        isCrit: false,
        isMiss: false,
      },
      t - 910,
    );

    // 全力攻宠：纯点选，无副秒
    const ppCrit = i % 3 === 0;
    push(
      {
        round: r,
        unitId: petB.id,
        displayName: petB.name,
        role: "pet",
        sectOrSpecies: petB.species ?? "毗舍童子",
        damageType: "physical",
        skillName: "普通攻击",
        hitKind: "primary",
        targetKind: g.kind,
        targetArchetype: g.arch,
        damage: Math.round((4600 + (i % 6) * 120) * g.phyMul * (ppCrit ? 2.0 : 1)),
        isCrit: ppCrit,
        isMiss: false,
      },
      t - 1300,
    );
  }

  return out;
}

/** 生成一组一回合与多回合对照的模拟战斗回合记录，供「一回合 vs 多回合」视图与阶段落盘预览 */
export function generateDemoCombatBattles(sessionId: string): CombatBattleRecord[] {
  const now = Date.now();
  const specs: {
    arch: GhostArchetypeId;
    kind: GhostKind;
    mapId: ZhuaguiMapId;
    rounds: number;
    secPerRound: number;
  }[] = [
    { arch: "niutou", kind: "small", mapId: "zz", rounds: 1, secPerRound: 9 },
    { arch: "mamian", kind: "small", mapId: "al", rounds: 1, secPerRound: 10 },
    { arch: "yegui", kind: "small", mapId: "jw", rounds: 1, secPerRound: 8 },
    { arch: "jiangshi", kind: "small", mapId: "csjw", rounds: 2, secPerRound: 10 },
    { arch: "jiangshi", kind: "small", mapId: "pt", rounds: 3, secPerRound: 11 },
    { arch: "niutou", kind: "small", mapId: "jy", rounds: 1, secPerRound: 9 },
    { arch: "mamian", kind: "small", mapId: "qls", rounds: 2, secPerRound: 10 },
    { arch: "xixuegui", kind: "big", mapId: "dm3", rounds: 2, secPerRound: 11 },
    { arch: "xixuegui", kind: "big", mapId: "tg", rounds: 3, secPerRound: 11 },
    { arch: "yanmoshen", kind: "big", mapId: "bjlz", rounds: 2, secPerRound: 10 },
  ];

  return specs.map((s, idx) => {
    const end = now - (specs.length - idx) * 45_000;
    const start = end - s.rounds * s.secPerRound * 1000;
    const rounds: CombatRoundRecord[] = [];
    for (let r = 1; r <= s.rounds; r += 1) {
      const rStart = start + (r - 1) * s.secPerRound * 1000;
      const rEnd = rStart + s.secPerRound * 1000;
      rounds.push({
        round: r,
        startedAt: rStart,
        lastSeenAt: rEnd,
        durationSec: s.secPerRound,
        hudRemaining: 100 - r,
        hudText: `剩余回合:${100 - r} 人物 召唤兽`,
        archetypeSnapshot: s.arch,
        damageEventCount: 5,
        totalDamage: 14500 + ((idx + r) % 4) * 1800,
        critCount: (idx + r) % 3,
        missCount: s.arch === "kulou" ? 1 : 0,
        unitHits: [],
      });
    }
    return {
      battleId: `sim_bt_${now}_${idx + 1}`,
      sessionId,
      kind: s.kind,
      taskRound: (idx % 10) + 1,
      mapId: s.mapId,
      x: 40 + idx * 11,
      y: 35 + idx * 7,
      archetype: s.arch,
      startedAt: start,
      endedAt: end,
      durationSec: s.rounds * s.secPerRound,
      totalRounds: s.rounds,
      roundBucket: s.rounds <= 1 ? "one_round" : "multi_round",
      status: "completed",
      rounds,
      simulated: true,
    };
  });
}
