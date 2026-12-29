/**
 * 抓鬼/战斗阶段伤害统计、分桶抗性分析、伤害集中分布计算与落盘数据结构（纯 TS，无 DOM/Tauri 依赖，可单测）。
 */

import type { DamageType, RejectReason } from "./zhuaguiCombat";
import { GHOST_ARCHETYPES, type GhostArchetypeId, type GhostKind } from "./zhuaguiData";

export type CombatHitKind = "primary" | "splash" | "combo" | "unknown";

export interface CombatDamageEvent {
  id: string;
  ts: number;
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
}

export interface CombatSessionListItem {
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  status: string;
  eventCount: number;
  unitCount: number;
  ghostCount: number;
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

export interface OverlayCombatStatsSummary {
  enabled: boolean;
  sessionId: string;
  startedAt: number;
  totalEvents: number;
  rejectedCount: number;
  units: OverlayUnitDamageSummary[];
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
          lowResWarning = `打${a.name}均伤 ${cmpVal}（低 ${dropPct}%，疑高抗性）`;
        } else if (!lowResWarning && a.archetype === "kulou" && a.missRatePct >= 30 && a.missCount >= 2) {
          lowResWarning = `打${a.name}闪避 ${a.missRatePct}%（高物闪）`;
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
