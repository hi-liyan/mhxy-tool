// 抓鬼任务区域预处理、结构化解析与本地纠错。识别调度见 zhuaguiPipeline.ts。
import { pinyin } from "pinyin-pro";
import {
  GHOST_ARCHETYPE_LIST,
  GHOST_LORE_CATALOG,
  ZHUAGUI_MAPS,
  ZHUAGUI_MAP_LIST,
  isGhostArchetypeId,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";

export type CalibrationState = "default" | "ai_candidate" | "verified" | "flagged";

export interface RuleMeta {
  state: CalibrationState;
  hits: number;
  fails: number;
  updatedAt: number;
}

export interface OcrPreprocessConfig {
  scale: 1 | 2 | 3;
  mode: "raw" | "contrast" | "yellow_text";
  threshold: number;
  contrast: number;
  state?: CalibrationState;
}

export type PanelOrigin = "auto" | "ai_ground" | "ai_verified" | "manual";

export interface PanelMemoryEntry {
  rect: { x: number; y: number; w: number; h: number };
  origin: PanelOrigin;
  hits: number;
  fails: number;
  updatedAt: number;
  preprocess?: Partial<OcrPreprocessConfig>;
}

export interface ZhuaguiOcrProfile {
  version: 1;
  mapAliases: Record<string, ZhuaguiMapId>;
  mapAliasMeta: Record<string, RuleMeta>;
  ghostAliases: Record<string, GhostArchetypeId>;
  charFixes: Record<string, string>;
  preprocess: OcrPreprocessConfig;
  panels: Record<string, PanelMemoryEntry>;
  learnedCount: number;
  verifiedCount: number;
  flaggedCount: number;
  updatedAt: number;
}

/** 从地图元数据拆出的常见 OCR 错字表（保持 zhuaguiData.ts 纯净） */
export const MAP_OCR_TYPOS: Record<string, ZhuaguiMapId> = {
  傲来圃: "al",
  长寿林: "cs",
  长寿交外: "csjw",
  建业城: "jy",
  大唐国竟: "gj",
  大唐竟外: "jw",
  宝橡国: "bx",
  朱子国: "zz",
  天官: "tg",
  北惧芦洲: "bjlz",
  北俱卢洲: "bjlz",
  女蛙神迹: "nwsj",
  女蜗神迹: "nwsj",
  女祸神迹: "nwsj",
  女娃神迹: "nwsj",
  女呙神迹: "nwsj",
  女娿神迹: "nwsj",
  女娲神逐: "nwsj",
  女娲神还: "nwsj",
  女娲神选: "nwsj",
  女娲神经: "nwsj",
  女娲神迷: "nwsj",
  女蜗神逐: "nwsj",
  女蛙神经: "nwsj",
  海底迷言一层: "hd1",
  海底迷宫一屋: "hd1",
  海底迷言一屋: "hd1",
  地狱迷言三层: "dm3",
  地狱迷宫三屋: "dm3",
  烷子山: "wzs",
  婉子山: "wzs",
  波月东: "byd",
  坡月洞: "byd",
};

/** 常见主怪名 OCR 混淆字映射 */
export const GHOST_OCR_TYPOS: Record<string, GhostArchetypeId> = {
  马而: "mamian",
  牛买: "niutou",
  儡尸: "jiangshi",
  缰尸: "jiangshi",
  僵户: "jiangshi",
  野魂: "yegui",
  骷楼: "kulou",
  枯楼: "kulou",
  骷髅性: "kulou",
  夜罗杀: "yeluosha",
  夜罗刹怪: "yeluosha",
  炎魔伸: "yanmoshen",
  吸盘鬼: "xixuegui",
};

export const DEFAULT_OCR_PROFILE: ZhuaguiOcrProfile = {
  version: 1,
  mapAliases: {},
  mapAliasMeta: {},
  ghostAliases: {},
  charFixes: {
    O: "0",
    o: "0",
    l: "1",
    I: "1",
    S: "5",
    s: "5",
    B: "8",
  },
  preprocess: {
    scale: 2,
    mode: "contrast",
    threshold: 165,
    contrast: 1.35,
    state: "default",
  },
  panels: {},
  learnedCount: 0,
  verifiedCount: 0,
  flaggedCount: 0,
  updatedAt: Date.now(),
};

export interface ParsedGhostResult {
  kind: GhostKind | null;
  mapId: ZhuaguiMapId | null;
  x: number | null;
  y: number | null;
  coordPrecision?: "range" | "exact" | "unknown";
  archetype: GhostArchetypeId;
  ghostTitle?: string;
  ghostName?: string;
  timePrefix?: string;
  round: number | null;
  confidence: number;
  rawText: string;
  rawMapToken?: string;
  rawGhostToken?: string;
}

export function normalizeOcrProfile(raw: unknown): ZhuaguiOcrProfile {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_OCR_PROFILE, updatedAt: Date.now() };
  const p = raw as Partial<ZhuaguiOcrProfile>;
  const mapAliases: Record<string, ZhuaguiMapId> = {};
  if (p.mapAliases && typeof p.mapAliases === "object") {
    for (const [k, v] of Object.entries(p.mapAliases)) {
      if (k && typeof v === "string" && v in ZHUAGUI_MAPS) {
        mapAliases[k] = v as ZhuaguiMapId;
      }
    }
  }
  const mapAliasMeta: Record<string, RuleMeta> = {};
  if (p.mapAliasMeta && typeof p.mapAliasMeta === "object") {
    for (const [k, v] of Object.entries(p.mapAliasMeta)) {
      if (k && v && typeof v === "object") {
        const st = v.state;
        const state: CalibrationState =
          st === "default" || st === "ai_candidate" || st === "verified" || st === "flagged" ? st : "ai_candidate";
        mapAliasMeta[k] = {
          state,
          hits: typeof v.hits === "number" ? v.hits : 0,
          fails: typeof v.fails === "number" ? v.fails : 0,
          updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : Date.now(),
        };
      }
    }
  }
  for (const key of Object.keys(mapAliases)) {
    if (!mapAliasMeta[key]) {
      mapAliasMeta[key] = { state: "ai_candidate", hits: 0, fails: 0, updatedAt: Date.now() };
    }
  }
  const ghostAliases: Record<string, GhostArchetypeId> = {};
  if (p.ghostAliases && typeof p.ghostAliases === "object") {
    for (const [k, v] of Object.entries(p.ghostAliases)) {
      if (k && typeof v === "string" && isGhostArchetypeId(v)) {
        ghostAliases[k] = v;
      }
    }
  }
  const charFixes =
    p.charFixes && typeof p.charFixes === "object"
      ? { ...DEFAULT_OCR_PROFILE.charFixes, ...p.charFixes }
      : { ...DEFAULT_OCR_PROFILE.charFixes };
  const pre = p.preprocess;
  const preprocess: OcrPreprocessConfig = {
    scale: pre?.scale === 1 || pre?.scale === 2 || pre?.scale === 3 ? pre.scale : DEFAULT_OCR_PROFILE.preprocess.scale,
    mode:
      pre?.mode === "raw" || pre?.mode === "contrast" || pre?.mode === "yellow_text"
        ? pre.mode
        : DEFAULT_OCR_PROFILE.preprocess.mode,
    threshold:
      typeof pre?.threshold === "number" && pre.threshold >= 60 && pre.threshold <= 245
        ? pre.threshold
        : DEFAULT_OCR_PROFILE.preprocess.threshold,
    contrast:
      typeof pre?.contrast === "number" && pre.contrast >= 1 && pre.contrast <= 2.5
        ? pre.contrast
        : DEFAULT_OCR_PROFILE.preprocess.contrast,
    state:
      pre?.state === "default" || pre?.state === "ai_candidate" || pre?.state === "verified" || pre?.state === "flagged"
        ? pre.state
        : "default",
  };
  const panels: Record<string, PanelMemoryEntry> = {};
  const now = Date.now();
  const PANEL_TTL_MS = 30 * 86400000;
  if (p.panels && typeof p.panels === "object") {
    for (const [k, v] of Object.entries(p.panels)) {
      if (!k || !v || typeof v !== "object") continue;
      const r = v.rect;
      if (
        !r ||
        ![r.x, r.y, r.w, r.h].every(Number.isFinite) ||
        r.x < 0 ||
        r.y < 0 ||
        r.w < 0.04 ||
        r.w > 0.65 ||
        r.h < 0.04 ||
        r.h > 0.85 ||
        r.x + r.w > 1.000001 ||
        r.y + r.h > 1.000001 ||
        r.w * r.h > 0.45
      ) {
        continue;
      }
      const updatedAt = typeof v.updatedAt === "number" && Number.isFinite(v.updatedAt) ? v.updatedAt : now;
      if (updatedAt > now || now - updatedAt >= PANEL_TTL_MS) continue;
      const origin: PanelOrigin =
        v.origin === "auto" || v.origin === "ai_ground" || v.origin === "ai_verified" || v.origin === "manual"
          ? v.origin
          : "auto";
      panels[k] = {
        rect: { x: r.x, y: r.y, w: r.w, h: r.h },
        origin,
        hits: typeof v.hits === "number" && Number.isFinite(v.hits) ? v.hits : 0,
        fails: typeof v.fails === "number" && Number.isFinite(v.fails) ? v.fails : 0,
        updatedAt,
        preprocess: v.preprocess && typeof v.preprocess === "object" ? v.preprocess : undefined,
      };
    }
  }
  return {
    version: 1,
    mapAliases,
    mapAliasMeta,
    ghostAliases,
    charFixes,
    preprocess,
    panels,
    learnedCount: typeof p.learnedCount === "number" ? p.learnedCount : 0,
    verifiedCount: typeof p.verifiedCount === "number" ? p.verifiedCount : 0,
    flaggedCount: typeof p.flaggedCount === "number" ? p.flaggedCount : 0,
    updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : Date.now(),
  };
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function fixCoordChars(token: string, charFixes: Record<string, string>): string {
  let out = "";
  for (const ch of token) {
    out += charFixes[ch] ?? ch;
  }
  return out;
}

/** 供任务栏自动定位复用：支持标准名与内置 OCR 错字表；strict=true 时排除泛化双字简称降低误报 */
export function matchMapNameInText(text: string, strict = false): ZhuaguiMapId | null {
  const candidates = [...ZHUAGUI_MAP_LIST].sort((a, b) => b.name.length - a.name.length);
  for (const m of candidates) {
    if (text.includes(m.name)) return m.id;
  }
  for (const [typo, id] of Object.entries(MAP_OCR_TYPOS)) {
    if (text.includes(typo)) return id;
  }
  if (!strict) {
    for (const m of candidates) {
      for (const alias of m.aliases) {
        if (text.includes(alias)) return m.id;
      }
    }
  }
  return null;
}

function toPinyinKey(text: string): string {
  try {
    return pinyin(text, { toneType: "none", type: "array" }).join("").toLowerCase();
  } catch {
    return "";
  }
}

const MAP_PINYIN_CACHE = new Map<ZhuaguiMapId, string>();
function getMapPinyin(mapId: ZhuaguiMapId, name: string): string {
  const cached = MAP_PINYIN_CACHE.get(mapId);
  if (cached !== undefined) return cached;
  const key = toPinyinKey(name);
  MAP_PINYIN_CACHE.set(mapId, key);
  return key;
}

function pickEarliestMatch(
  text: string,
  entries: readonly { token: string; mapId: ZhuaguiMapId }[],
): { mapId: ZhuaguiMapId; rawToken: string } | null {
  let best: { idx: number; mapId: ZhuaguiMapId; rawToken: string } | null = null;
  for (const { token, mapId } of entries) {
    if (!token) continue;
    const idx = text.indexOf(token);
    if (idx < 0) continue;
    if (!best || idx < best.idx || (idx === best.idx && token.length > best.rawToken.length)) {
      best = { idx, mapId, rawToken: token };
    }
  }
  return best ? { mapId: best.mapId, rawToken: best.rawToken } : null;
}

function detectMap(
  text: string,
  profile: ZhuaguiOcrProfile,
): { mapId: ZhuaguiMapId | null; rawToken?: string; score: number } {
  const candidates = [...ZHUAGUI_MAP_LIST].sort((a, b) => b.name.length - a.name.length);
  const exact = pickEarliestMatch(
    text,
    candidates.map((m) => ({ token: m.name, mapId: m.id })),
  );
  if (exact) return { ...exact, score: 1 };

  const learned = pickEarliestMatch(
    text,
    Object.entries(profile.mapAliases)
      .filter(([alias]) => Boolean(alias) && !["flagged", "ai_candidate"].includes(profile.mapAliasMeta[alias]?.state))
      .map(([alias, id]) => ({ token: alias, mapId: id })),
  );
  if (learned) return { ...learned, score: 1 };

  const typo = pickEarliestMatch(
    text,
    Object.entries(MAP_OCR_TYPOS).map(([token, id]) => ({ token, mapId: id })),
  );
  if (typo) return { ...typo, score: 0.92 };

  const alias = pickEarliestMatch(
    text,
    candidates.flatMap((m) => m.aliases.map((a) => ({ token: a, mapId: m.id }))),
  );
  if (alias) return { ...alias, score: 0.9 };

  const prefixMatch = text.match(/([\u4e00-\u9fa5]{2,6})\s*[(（[【,，]?\s*[0-9OoIlSsB]{1,3}\s*[,，.·]\s*[0-9OoIlSsB]{1,3}/);
  if (prefixMatch) {
    const token = prefixMatch[1];
    let bestId: ZhuaguiMapId | null = null;
    let bestDist = Infinity;
    for (const m of candidates) {
      const slice = token.slice(-m.name.length);
      const d = editDistance(slice, m.name);
      if (d <= 1 && d < bestDist) {
        bestDist = d;
        bestId = m.id;
      }
    }
    if (bestId) {
      return { mapId: bestId, rawToken: token, score: 0.72 };
    }
    // 拼音同音兜底（如“傲莱国” → “傲来国”），仅在紧邻坐标时启用且给出较低评分
    for (const m of candidates) {
      if (token.length < m.name.length) continue;
      const slice = token.slice(-m.name.length);
      const slicePy = toPinyinKey(slice);
      const targetPy = getMapPinyin(m.id, m.name);
      if (slicePy && targetPy && slicePy === targetPy) {
        return { mapId: m.id, rawToken: slice, score: 0.78 };
      }
    }
    // 4 字及以上地图允许最多 2 字编辑距离或拼音近似（如“女蜗神逐”→“女娲神迹”），须唯一最优
    const scoredLong: { mapId: ZhuaguiMapId; score: number }[] = [];
    for (const m of candidates) {
      if (m.name.length < 4 || token.length < m.name.length - 1) continue;
      const slice = token.slice(-m.name.length);
      const d = editDistance(slice, m.name);
      if (d <= 2) {
        const pyDist = editDistance(toPinyinKey(slice), getMapPinyin(m.id, m.name));
        const maxPy = Math.max(1, getMapPinyin(m.id, m.name).length);
        const pySim = 1 - pyDist / maxPy;
        if (d <= 1 || pySim >= 0.65) {
          scoredLong.push({ mapId: m.id, score: (1 - d / m.name.length) * 0.6 + pySim * 0.4 });
        }
      }
    }
    if (scoredLong.length > 0) {
      scoredLong.sort((a, b) => b.score - a.score);
      if (scoredLong.length === 1 || scoredLong[0].score - scoredLong[1].score >= 0.12) {
        return { mapId: scoredLong[0].mapId, rawToken: token, score: 0.72 };
      }
    }
    const cleanToken = token.replace(/^(?:黑无常|黑无党|抓鬼王|捉鬼王|鬼王任务|鬼王|鬼玉|鬼主|免王|大鬼|轮回司|千年厉鬼|钟馗|捉鬼|抓鬼|小鬼|任务|前往|去|在)+/, "");
    return { mapId: null, rawToken: cleanToken || token, score: 0 };
  }

  return { mapId: null, score: 0 };
}

function detectArchetype(text: string, profile: ZhuaguiOcrProfile, kind: GhostKind | null): GhostArchetypeId {
  // 1. 用户沉淀别名
  for (const [alias, arch] of Object.entries(profile.ghostAliases)) {
    if (alias && text.includes(alias)) return arch;
  }

  // 2. 变异鬼优先精确匹配（具体种与错字组合均优先于泛化 variant）
  const ordered = [...GHOST_ARCHETYPE_LIST].filter((g) => g.id !== "unknown");
  const variants = ordered.filter((g) => g.isVariant && g.id !== "variant");
  for (const item of variants) {
    if (item.keywords.some((kw) => text.includes(kw))) return item.id;
  }
  const hasVariant = text.includes("变异");
  if (hasVariant) {
    for (const [typo, arch] of Object.entries(GHOST_OCR_TYPOS)) {
      if (!text.includes(typo)) continue;
      if (arch === "mamian") return "variant_mamian";
      if (arch === "jiangshi") return "variant_jiangshi";
      if (arch === "kulou") return "variant_kulou";
    }
    return "variant";
  }

  // 3. 按任务类型优先精确匹配常规主怪
  const regulars = ordered.filter((g) => !g.isVariant);
  const preferred = kind ? regulars.filter((g) => g.kinds.includes(kind)) : regulars;
  for (const item of preferred) {
    if (item.keywords.some((kw) => kw.length >= 2 && text.includes(kw))) return item.id;
  }
  if (kind) {
    for (const item of regulars.filter((g) => !g.kinds.includes(kind))) {
      if (item.keywords.some((kw) => kw.length >= 2 && text.includes(kw))) return item.id;
    }
  }

  // 4. 内置常见 OCR 混淆字映射
  for (const [typo, arch] of Object.entries(GHOST_OCR_TYPOS)) {
    if (text.includes(typo)) return arch;
  }

  // 5. 3 字及以上主怪名编辑距离 ≤1 容错（避免 2 字普通词误匹配）
  const longTargets = preferred.filter((g) => g.name.length >= 3);
  const hanRuns = text.match(/[\u4e00-\u9fa5]{3,6}/g) ?? [];
  for (const run of hanRuns) {
    for (const item of longTargets) {
      const len = item.name.length;
      for (let i = 0; i <= run.length - len; i++) {
        const sub = run.slice(i, i + len);
        if (editDistance(sub, item.name) <= 1) return item.id;
      }
    }
  }

  return "unknown";
}

const BIG_GHOST_TITLE_RE = /黑无常|黑无党|抓鬼王|捉鬼王|鬼王任务|千年厉鬼|鬼王|鬼玉|鬼主|免王|大鬼|轮回司/;
const SMALL_GHOST_TITLE_RE = /钟馗|捉鬼|抓鬼|小鬼/;
const STRONG_SMALL_TITLE_RE = /钟馗|小鬼/;
const COORD_PAIR_RE = /(?<![0-9])[(（[【]?\s*([0-9OoIlSsB]{1,3})\s*[,，.·]\s*([0-9OoIlSsB]{1,3})(?![0-9])\s*[)）\]】]?/;

const BIG_LORE_NAMES = Object.values(GHOST_LORE_CATALOG)
  .filter((g) => g.kind === "big")
  .map((g) => g.name);
const SMALL_LORE_NAMES = Object.values(GHOST_LORE_CATALOG)
  .filter((g) => g.kind === "small")
  .map((g) => g.name);

/** 仅在标题与专属地图无法判定时，用完全互斥的规范名号精确匹配兜底（不做模糊猜测） */
function inferKindByExactLoreName(text: string): GhostKind | null {
  let hitBig = false;
  let hitSmall = false;
  for (const name of BIG_LORE_NAMES) {
    if (text.includes(name)) {
      hitBig = true;
      break;
    }
  }
  for (const name of SMALL_LORE_NAMES) {
    if (text.includes(name)) {
      hitSmall = true;
      break;
    }
  }
  if (hitBig && !hitSmall) return "big";
  if (hitSmall && !hitBig) return "small";
  return null;
}

function detectKind(text: string, mapId: ZhuaguiMapId | null): GhostKind | null {
  if (mapId) {
    const m = ZHUAGUI_MAPS[mapId];
    if (m.ghostKinds.length === 1) {
      const exclusive = m.ghostKinds[0];
      // 若地图专属大鬼且未出现明确小鬼NPC字样（如“抓鬼”可能是“抓鬼王”漏字），优先按专属地图归类为大鬼
      if (exclusive === "big" && !STRONG_SMALL_TITLE_RE.test(text)) return "big";
      // 若地图专属小鬼且文本包含明确小鬼标题（或未出现大鬼标题），归类为小鬼（避免同段混入的“毒鬼王”误覆盖）
      if (exclusive === "small" && (STRONG_SMALL_TITLE_RE.test(text) || !BIG_GHOST_TITLE_RE.test(text))) return "small";
    }
  }
  if (BIG_GHOST_TITLE_RE.test(text)) return "big";
  if (SMALL_GHOST_TITLE_RE.test(text)) {
    // 共享地图上若“抓鬼王”漏识成“抓鬼”，仅在不含强小鬼标题且精确命中大鬼王名号时纠偏为 big
    if (!STRONG_SMALL_TITLE_RE.test(text) && inferKindByExactLoreName(text) === "big") {
      return "big";
    }
    return "small";
  }
  if (mapId) {
    const m = ZHUAGUI_MAPS[mapId];
    if (m.ghostKinds.length === 1) return m.ghostKinds[0];
  }
  return inferKindByExactLoreName(text);
}

const INVALID_GHOST_NAMES = new Set(["捉鬼", "抓鬼", "抓鬼王", "捉鬼王", "鬼王任务", "小鬼", "大鬼", "鬼王", "千年厉鬼", "一对鬼"]);

const GHOST_NAME_PINYIN_CACHE = new Map<string, string>();
function getGhostNamePinyin(name: string): string {
  const cached = GHOST_NAME_PINYIN_CACHE.get(name);
  if (cached !== undefined) return cached;
  const key = toPinyinKey(name);
  GHOST_NAME_PINYIN_CACHE.set(name, key);
  return key;
}

function isOrderedSubsequence(sub: string, full: string): boolean {
  if (!sub || sub.length > full.length) return false;
  let i = 0;
  for (let j = 0; j < full.length && i < sub.length; j++) {
    if (sub[i] === full[j]) i++;
  }
  return i === sub.length;
}

/**
 * 与真实鬼名库做相似匹配（精确 -> 有序子序列防漏字 -> 编辑距离+拼音）。
 * 找不到唯一高相似匹配时返回 undefined，直接隐藏残缺鬼名。
 */
export function matchCanonicalGhostName(rawGhostName: string | undefined, kind: GhostKind | null = null): string | undefined {
  if (!rawGhostName) return undefined;
  const clean = rawGhostName.trim().replace(/[·.，,、\s]/g, "");
  if (clean.length < 2 || INVALID_GHOST_NAMES.has(clean)) return undefined;

  const catalog = Object.values(GHOST_LORE_CATALOG);
  const pool = kind ? catalog.filter((g) => g.kind === kind) : catalog;
  const searchPool = pool.length > 0 ? pool : catalog;

  // 1. 精确命中
  const exact = searchPool.find((g) => g.name === clean) ?? catalog.find((g) => g.name === clean);
  if (exact) return exact.name;

  // 2. 相似度评分：专治漏字（真子序列）与错字（编辑距离 + 拼音）
  const cleanPy = toPinyinKey(clean);
  const scored: { name: string; score: number }[] = [];
  for (const item of searchPool) {
    const target = item.name;
    const isSub = isOrderedSubsequence(clean, target);
    const coverage = isSub ? clean.length / target.length : 0;
    const dist = editDistance(clean, target);
    const maxLen = Math.max(clean.length, target.length);
    const charSim = 1 - dist / maxLen;
    const targetPy = getGhostNamePinyin(target);
    const pySim = cleanPy && targetPy ? 1 - editDistance(cleanPy, targetPy) / Math.max(cleanPy.length, targetPy.length) : 0;

    let score = 0;
    if (isSub && coverage >= 2 / 3) {
      // 漏字子序列高优先（例如：浇鬼 ⊆ 浇虚鬼、胎鬼王 ⊆ 胎卵鬼王）
      score = 0.78 + 0.2 * coverage;
    } else if (dist <= 1 && maxLen >= 3) {
      score = Math.max(charSim * 0.7 + pySim * 0.3, 0.75);
    } else if (dist <= 2 && maxLen >= 4 && pySim >= 0.65) {
      score = charSim * 0.55 + pySim * 0.45;
    } else if (pySim >= 0.85 && maxLen >= 3) {
      score = pySim * 0.9;
    }

    if (score >= 0.74) {
      scored.push({ name: item.name, score });
    }
  }

  if (scored.length === 0) return undefined;
  scored.sort((a, b) => b.score - a.score);
  // 必须唯一最优（领先次高分 >= 0.06），避免歧义乱猜
  if (scored.length >= 2 && scored[0].score - scored[1].score < 0.06) {
    return undefined;
  }
  return scored[0].name;
}

export function extractGhostTitle(text: string, kind: GhostKind | null = null): {
  ghostTitle?: string;
  ghostName?: string;
  timePrefix?: string;
} {
  const normalized = compactOcrText(text).replace(/[·.，,、]/g, "");
  // 1. 优先匹配带「子丑寅卯...时(一二三四刻)」锚点的完整名号（兼容「已/己」误识为「巳」）
  const timed = normalized.match(
    /(?:抓回?|捉回?|降服|打败)?([子丑寅卯辰巳已己午未申酉戌亥]时(?:[一二三四—]刻)?)([\u4e00-\u9fa5]{1,5}(?:鬼王|鬼|马面|牛头|僵尸|骷髅怪?|吸血鬼|夜罗刹|幽灵|鬼将|炎魔神))/,
  );
  if (timed) {
    const timePrefix = timed[1].replace(/^[已己]时/, "巳时").replace(/—刻$/, "一刻");
    const rawName = timed[2];
    const matchedName = matchCanonicalGhostName(rawName, kind);
    if (matchedName) {
      return { timePrefix, ghostName: matchedName, ghostTitle: `${timePrefix}${matchedName}` };
    }
    return {};
  }
  // 2. 无时辰前缀时，仅在「抓 / 捉 / 降服」动词后提取（剥离残余时辰前缀）
  const untimed = normalized.match(
    /(?:抓回?(?:一对)?|捉回?(?:一对)?|降服)([\u4e00-\u9fa5]{2,8}(?:鬼王|鬼|马面|牛头|僵尸|骷髅怪?|吸血鬼|夜罗刹|幽灵|鬼将|炎魔神))/,
  );
  if (untimed) {
    const rawName = untimed[1].replace(/^[子丑寅卯辰巳已己午未申酉戌亥]时(?:[一二三四—]刻)?/, "");
    const matchedName = matchCanonicalGhostName(rawName, kind);
    if (matchedName) {
      return { ghostName: matchedName, ghostTitle: matchedName };
    }
  }
  return {};
}

function compactOcrText(rawText: string): string {
  return rawText
    .normalize("NFKC")
    .replace(/\r/g, "")
    // 换行切分坐标（如“女娲神迹，87\n95”或“女娲神迹的7\n16”）时补回逗号，避免拼接成 8795/716
    .replace(/([,，的之]\s*[0-9OoIlSsB]{1,3})\s*\n\s*([0-9OoIlSsB]{1,3})(?![0-9])/g, "$1,$2")
    .replace(/\s+/g, " ")
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, "$1")
    .replace(/([\u4e00-\u9fa5])\s+(?=[0-9()（）【】[\],，.·:：])/g, "$1")
    .replace(/([0-9()（）【】[\],，.·:：])\s+(?=[\u4e00-\u9fa50-9,，.·)）\]】])/g, "$1")
    .trim();
}

export function parseGhostOcrText(rawText: string, profile: ZhuaguiOcrProfile): ParsedGhostResult {
  const cleaned = compactOcrText(rawText);
  if (!cleaned) {
    return {
      kind: null,
      mapId: null,
      x: null,
      y: null,
      archetype: "unknown",
      round: null,
      confidence: 0,
      rawText: "",
    };
  }

  const mapRes = detectMap(cleaned, profile);
  const mapAt = mapRes.rawToken ? cleaned.indexOf(mapRes.rawToken) : -1;
  const nearMap = mapAt >= 0 ? cleaned.slice(mapAt + (mapRes.rawToken?.length ?? 0)) : cleaned;
  const coordMatch =
    nearMap.match(COORD_PAIR_RE) ??
    (mapRes.mapId
      ? nearMap.match(
          /^(?:[,，的之]|\s)*([0-9OoIlSsB]{1,3})\s*[,，.·\s]\s*([0-9OoIlSsB]{1,3})(?![0-9])(?=\s*(?:附近|一带|处|降服|抓|捉|的|$))/,
        )
      : null);
  let x: number | null = null;
  let y: number | null = null;
  let coordValid = false;
  // 统一默认按 ±50 范围处理，不自动判定精确点位
  const coordPrecision: "range" | "exact" | "unknown" = "range";

  if (coordMatch) {
    const px = Number(fixCoordChars(coordMatch[1], profile.charFixes));
    const py = Number(fixCoordChars(coordMatch[2], profile.charFixes));
    if (Number.isFinite(px) && Number.isFinite(py) && px >= 0 && py >= 0) {
      if (mapRes.mapId) {
        const m = ZHUAGUI_MAPS[mapRes.mapId];
        if (px <= m.width && py <= m.height) {
          x = px;
          y = py;
          coordValid = true;
        }
      } else if (px <= 650 && py <= 360) {
        x = px;
        y = py;
      }
    }
  }

  const kind = detectKind(cleaned, mapRes.mapId);
  const { ghostTitle, ghostName, timePrefix } = extractGhostTitle(cleaned, kind);
  const archetype = detectArchetype(cleaned, profile, kind);
  const roundMatch = cleaned.match(/第?\s*(\d{1,2})\s*[环/个]/);
  const round = roundMatch ? Math.max(1, Math.min(10, Number(roundMatch[1]))) : null;

  let confidence = 0;
  if (mapRes.mapId) confidence += 0.45 * mapRes.score;
  if (coordValid) confidence += 0.35;
  else if (x !== null && y !== null) confidence += 0.15;
  if (kind) confidence += 0.1;
  if (archetype !== "unknown") confidence += 0.1;

  return {
    kind,
    mapId: mapRes.mapId,
    x,
    y,
    coordPrecision,
    archetype,
    ghostTitle,
    ghostName,
    timePrefix,
    round,
    confidence: Math.min(1, Number(confidence.toFixed(2))),
    rawText: cleaned,
    rawMapToken: mapRes.rawToken,
  };
}

function findEarliestMapToken(
  text: string,
  profile: ZhuaguiOcrProfile,
): { index: number; token: string; mapId: ZhuaguiMapId } | null {
  let best: { index: number; token: string; mapId: ZhuaguiMapId } | null = null;
  const consider = (token: string, mapId: ZhuaguiMapId) => {
    if (!token) return;
    const idx = text.indexOf(token);
    if (idx < 0) return;
    if (!best || idx < best.index || (idx === best.index && token.length > best.token.length)) {
      best = { index: idx, token, mapId };
    }
  };
  for (const m of ZHUAGUI_MAP_LIST) {
    consider(m.name, m.id);
  }
  for (const [alias, id] of Object.entries(profile.mapAliases)) {
    if (alias && !["flagged", "ai_candidate"].includes(profile.mapAliasMeta[alias]?.state)) {
      consider(alias, id);
    }
  }
  for (const [typo, id] of Object.entries(MAP_OCR_TYPOS)) {
    consider(typo, id);
  }
  return best;
}

function splitSegmentByMissingHeaders(segment: string, profile: ZhuaguiOcrProfile, depth = 0): string[] {
  if (depth >= 2 || !segment.trim()) return segment.trim() ? [segment] : [];
  const first = parseGhostOcrText(segment, profile);
  if (!first.mapId || !first.rawMapToken || first.x === null || first.y === null) {
    return [segment];
  }
  const mapAt = segment.indexOf(first.rawMapToken);
  if (mapAt < 0) return [segment];
  const afterMapStart = mapAt + first.rawMapToken.length;
  const coordMatch = segment.slice(afterMapStart).match(COORD_PAIR_RE);
  if (!coordMatch || coordMatch.index === undefined) return [segment];
  const coordEnd = afterMapStart + coordMatch.index + coordMatch[0].length;
  const tail = segment.slice(coordEnd);
  const nextMap = findEarliestMapToken(tail, profile);
  if (!nextMap) return [segment];
  const firstKinds = ZHUAGUI_MAPS[first.mapId].ghostKinds;
  const nextKinds = ZHUAGUI_MAPS[nextMap.mapId].ghostKinds;
  const isDifferentExclusive =
    nextKinds.length === 1 &&
    (nextKinds[0] !== first.kind || (firstKinds.length === 1 && firstKinds[0] !== nextKinds[0]));
  const hasTailCoords = COORD_PAIR_RE.test(tail.slice(nextMap.index + nextMap.token.length));
  if (!hasTailCoords || (!isDifferentExclusive && first.kind !== null)) {
    return [segment];
  }
  const splitAt = coordEnd + nextMap.index;
  return [segment.slice(0, splitAt), ...splitSegmentByMissingHeaders(segment.slice(splitAt), profile, depth + 1)];
}

export function parseGhostOcrTasks(rawText: string, profile: ZhuaguiOcrProfile): ParsedGhostResult[] {
  const cleaned = compactOcrText(rawText);
  if (!cleaned) return [];

  // 大鬼关键词必须排在小鬼关键词之前，防止“抓鬼王/捉鬼王”被“抓鬼/捉鬼”提前截胡
  const header = /黑无常|黑无党|抓鬼王|捉鬼王|鬼王任务|千年厉鬼|鬼王|鬼玉|鬼主|免王|大鬼|轮回司|钟馗|捉鬼|抓鬼|小鬼/g;
  const rawSegments: string[] = [];
  let start = 0;
  let kind: GhostKind | null = null;
  for (const match of cleaned.matchAll(header)) {
    const idx = match.index ?? 0;
    // “亥时二刻毒鬼王 / 降服胎卵鬼王”中的“鬼王”是主怪名号后缀，不是新任务标题
    if (
      match[0] === "鬼王" &&
      idx > 0 &&
      /(?:[子丑寅卯辰巳已己午未申酉戌亥]时(?:[一二三四]刻)?|降服|抓回?|捉回?|打败)[\u4e00-\u9fa5]{1,5}$/.test(
        cleaned.slice(Math.max(0, idx - 12), idx),
      )
    ) {
      continue;
    }
    const next = detectKind(match[0], null);
    if (!kind) {
      // 保留首标题前的内容（例如首条任务标题被裁剪掉但地图+坐标仍在）
      if (idx > 0) {
        const leading = cleaned.slice(0, idx).trim();
        if (leading) rawSegments.push(leading);
      }
      start = idx;
    } else if (next !== kind || COORD_PAIR_RE.test(cleaned.slice(start, idx))) {
      rawSegments.push(cleaned.slice(start, idx));
      start = idx;
    }
    kind = next;
  }
  if (kind) {
    rawSegments.push(cleaned.slice(start));
  } else if (rawSegments.length === 0) {
    rawSegments.push(cleaned);
  }

  const expandedSegments = rawSegments.flatMap((seg) => splitSegmentByMissingHeaders(seg, profile));
  const parsed = expandedSegments
    .map((block) => parseGhostOcrText(block, profile))
    .filter((t) => t.kind || t.mapId);

  // 同类型多条候选时优先保留完整或高分结果，同时保留缺失 kind 的独立部分候选
  const byKind = new Map<GhostKind, ParsedGhostResult>();
  const partials: ParsedGhostResult[] = [];
  for (const item of parsed) {
    if (!item.kind) {
      partials.push(item);
      continue;
    }
    const prev = byKind.get(item.kind);
    if (!prev || item.confidence > prev.confidence || (item.x !== null && prev.x === null)) {
      byKind.set(item.kind, item);
    }
  }
  return [...byKind.values(), ...partials];
}

export interface GhostCompletionSignal {
  matched: boolean;
  kind: GhostKind | "generic" | null;
  matchedText?: string;
}

const COMPLETION_CHANNEL_RE =
  /[【\[](?:世界|当前|队伍|帮派|传闻|好友|私聊|门派|谣言|铃铛)[】\]]|世界频道|当前频道|队伍频道|帮派频道/;
const COMPLETION_NEGATION_RE =
  /未完成|没有完成|没完成|未能完成|未达成|尚未完成|没做完|任务失败|失败了?|已?超时|放弃了?|已?取消/;

/**
 * 解析左下角系统/当前消息栏中的抓鬼完成与奖励文案。
 * 逐行过滤玩家聊天频道与否定/失败语句，避免误判。
 */
export function parseGhostCompletionMessage(rawText: string): GhostCompletionSignal {
  if (!rawText) return { matched: false, kind: null };
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => compactOcrText(line))
    .filter((line) => line.length > 0 && !COMPLETION_CHANNEL_RE.test(line) && !COMPLETION_NEGATION_RE.test(line));
  if (lines.length === 0) return { matched: false, kind: null };

  for (const line of lines) {
    const bigMatch = line.match(
      /完成了?第?\d{0,2}个?(?:黑无常|抓鬼王|捉鬼王|鬼王|大鬼)|(?:鬼王|大鬼)任务.{0,12}(?:已完成|完成)/,
    );
    if (bigMatch) {
      return { matched: true, kind: "big", matchedText: line };
    }
  }

  for (const line of lines) {
    const smallMatch = line.match(
      /完成了?第?\d{0,2}个?(?:钟馗|捉鬼|抓鬼|小鬼)|(?:捉鬼|抓鬼|小鬼)任务.{0,12}(?:已完成|完成)/,
    );
    if (smallMatch) {
      return { matched: true, kind: "small", matchedText: line };
    }
  }

  for (const line of lines) {
    const rewardMatch = line.match(
      /获得了?\d+点?经验.{0,24}(?:银子|金钱|储备金)|获得.{0,18}(?:三界功绩|金钱|银子)/,
    );
    if (rewardMatch) {
      return { matched: true, kind: "generic", matchedText: line };
    }
  }

  return { matched: false, kind: null };
}

export interface AiCalibrationPayload {
  tasks: ParsedGhostResult[];
  suggestedMode?: OcrPreprocessConfig["mode"];
}

export function parseAiCalibrationResponse(rawReply: string): AiCalibrationPayload | null {
  const stripped = rawReply
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let json: Record<string, unknown>;
  try {
    json = JSON.parse(stripped.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }

  const rawTasks = Array.isArray(json.tasks) ? json.tasks : [];
  const tasks: ParsedGhostResult[] = [];
  for (const item of rawTasks) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const mapName = typeof t.mapName === "string" ? t.mapName.trim() : "";
    const matchedMap = ZHUAGUI_MAP_LIST.find(
      (m) => m.name === mapName || m.aliases.includes(mapName),
    );
    if (!matchedMap) continue;
    const { x, y, kind } = t;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x > matchedMap.width ||
      y > matchedMap.height ||
      (kind !== "big" && kind !== "small") ||
      !matchedMap.ghostKinds.includes(kind)
    ) {
      continue;
    }
    const archRaw = typeof t.archetype === "string" ? t.archetype : "unknown";
    const archetype: GhostArchetypeId = isGhostArchetypeId(archRaw) ? archRaw : "unknown";
    const roundNum = Number(t.round);
    const round = Number.isFinite(roundNum) && roundNum >= 1 && roundNum <= 10 ? Math.round(roundNum) : null;
    const rawTitle = typeof t.ghostTitle === "string" ? t.ghostTitle.trim() : "";
    const parsedTitle = rawTitle ? extractGhostTitle(rawTitle) : {};
    // 统一默认按 ±50 范围处理，不自动判定精确点位
    const coordPrecision: ParsedGhostResult["coordPrecision"] = "range";
    tasks.push({
      kind,
      mapId: matchedMap.id,
      x,
      y,
      archetype,
      ghostTitle: parsedTitle.ghostTitle ?? (rawTitle || undefined),
      ghostName: parsedTitle.ghostName,
      timePrefix: parsedTitle.timePrefix,
      round,
      coordPrecision,
      confidence: 0.9,
      rawText: "",
      rawMapToken: typeof t.rawMapToken === "string" ? t.rawMapToken.trim() : undefined,
      rawGhostToken: typeof t.rawGhostToken === "string" ? t.rawGhostToken.trim() : undefined,
    });
  }

  const mode = json.suggestedMode;
  const suggestedMode: OcrPreprocessConfig["mode"] | undefined =
    mode === "raw" || mode === "contrast" || mode === "yellow_text" ? mode : undefined;

  return { tasks, suggestedMode };
}

export function applyAiCalibrationToProfile(
  profile: ZhuaguiOcrProfile,
  payload: AiCalibrationPayload,
): ZhuaguiOcrProfile {
  let next = profile;
  for (const t of payload.tasks) {
    if (t.mapId && (t.rawMapToken || (t.rawGhostToken && t.archetype !== "unknown"))) {
      next = learnFromCorrection(next, {
        rawMapToken: t.rawMapToken,
        correctedMapId: t.mapId,
        rawGhostToken: t.rawGhostToken,
        correctedArchetype: t.archetype !== "unknown" ? t.archetype : undefined,
        source: "ai",
      });
    }
  }
  if (payload.suggestedMode && payload.suggestedMode !== next.preprocess.mode) {
    next = {
      ...next,
      preprocess: {
        ...next.preprocess,
        mode: payload.suggestedMode,
        state: "ai_candidate",
      },
      updatedAt: Date.now(),
    };
  }
  return next;
}

export function learnFromCorrection(
  profile: ZhuaguiOcrProfile,
  opts: {
    rawMapToken?: string;
    correctedMapId: ZhuaguiMapId;
    rawGhostToken?: string;
    correctedArchetype?: GhostArchetypeId;
    rawText?: string;
    source?: "manual" | "ai";
  },
): ZhuaguiOcrProfile {
  const next: ZhuaguiOcrProfile = {
    ...profile,
    mapAliases: { ...profile.mapAliases },
    mapAliasMeta: { ...profile.mapAliasMeta },
    ghostAliases: { ...profile.ghostAliases },
    charFixes: { ...profile.charFixes },
    updatedAt: Date.now(),
  };
  let changed = false;

  const targetMap = ZHUAGUI_MAPS[opts.correctedMapId];
  const token = opts.rawMapToken?.trim();
  if (token && opts.source === "ai" && next.mapAliasMeta[token]?.state === "verified") return profile;
  if (token && token.length >= 2 && token.length <= 6 && token !== targetMap.name && !targetMap.aliases.includes(token)) {
    const nextState: CalibrationState = opts.source === "ai" ? "ai_candidate" : "verified";
    const prevMeta = next.mapAliasMeta[token];
    if (next.mapAliases[token] !== opts.correctedMapId || prevMeta?.state === "flagged") {
      next.mapAliases[token] = opts.correctedMapId;
      next.mapAliasMeta[token] = {
        state: nextState,
        hits: 1,
        fails: prevMeta?.fails ?? 0,
        updatedAt: Date.now(),
      };
      changed = true;
    } else if (opts.source === "ai" && prevMeta?.state === "ai_candidate") {
      next.mapAliasMeta[token] = {
        ...prevMeta,
        hits: prevMeta.hits + 1,
        updatedAt: Date.now(),
      };
      changed = true;
    } else if (opts.source !== "ai" && prevMeta?.state === "ai_candidate") {
      next.mapAliasMeta[token] = {
        ...prevMeta,
        state: "verified",
        hits: prevMeta.hits + 1,
        updatedAt: Date.now(),
      };
      changed = true;
    }
  }

  // 接通主怪错字别名学习（修复原死代码）
  const ghostToken = opts.rawGhostToken?.trim();
  const targetArch = opts.correctedArchetype;
  if (
    ghostToken &&
    targetArch &&
    targetArch !== "unknown" &&
    ghostToken.length >= 2 &&
    ghostToken.length <= 6 &&
    !GHOST_ARCHETYPE_LIST.some((g) => g.name === ghostToken || g.keywords.includes(ghostToken))
  ) {
    if (next.ghostAliases[ghostToken] !== targetArch) {
      next.ghostAliases[ghostToken] = targetArch;
      changed = true;
    }
  }

  if (changed) {
    next.learnedCount += 1;
    if (opts.source !== "ai") next.verifiedCount += 1;
  }
  return next;
}

export function markRuleVerified(profile: ZhuaguiOcrProfile, rawMapToken?: string): ZhuaguiOcrProfile {
  const next: ZhuaguiOcrProfile = {
    ...profile,
    mapAliasMeta: { ...profile.mapAliasMeta },
    preprocess: { ...profile.preprocess, state: "verified" },
    verifiedCount: profile.verifiedCount + 1,
    updatedAt: Date.now(),
  };
  const token = rawMapToken?.trim();
  if (token && next.mapAliases[token]) {
    const prev = next.mapAliasMeta[token];
    next.mapAliasMeta[token] = {
      state: "verified",
      hits: (prev?.hits ?? 0) + 1,
      fails: prev?.fails ?? 0,
      updatedAt: Date.now(),
    };
  }
  return next;
}

export function markRuleFlagged(profile: ZhuaguiOcrProfile, rawMapToken?: string): ZhuaguiOcrProfile {
  const next: ZhuaguiOcrProfile = {
    ...profile,
    mapAliasMeta: { ...profile.mapAliasMeta },
    preprocess: { ...profile.preprocess, state: "flagged" },
    flaggedCount: profile.flaggedCount + 1,
    updatedAt: Date.now(),
  };
  const token = rawMapToken?.trim();
  if (token && next.mapAliases[token]) {
    const prev = next.mapAliasMeta[token];
    next.mapAliasMeta[token] = {
      state: "flagged",
      hits: prev?.hits ?? 0,
      fails: (prev?.fails ?? 0) + 1,
      updatedAt: Date.now(),
    };
  }
  return next;
}

export function shouldInvokeAiCalibration(parsed: ParsedGhostResult, profile: ZhuaguiOcrProfile): boolean {
  if (!parsed.kind || !parsed.mapId || parsed.x === null || parsed.y === null || !ZHUAGUI_MAPS[parsed.mapId].ghostKinds.includes(parsed.kind)) {
    return true;
  }
  if (parsed.rawMapToken && profile.mapAliasMeta[parsed.rawMapToken]?.state === "flagged") {
    return true;
  }
  if (profile.preprocess.state === "flagged") {
    return true;
  }
  if (
    parsed.rawMapToken &&
    profile.mapAliasMeta[parsed.rawMapToken]?.state === "verified" &&
    parsed.confidence >= 0.75
  ) {
    return false;
  }
  return parsed.confidence < 0.72 || !parsed.mapId || parsed.x === null || parsed.y === null;
}

export function decodeFrame(dataUrl: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片解码失败"));
    el.src = dataUrl;
  });
}

export function preprocessCropForOcr(
  img: HTMLImageElement,
  crop: { x: number; y: number; w: number; h: number },
  cfg: OcrPreprocessConfig,
): { signature: string; getOriginal: () => string; buildEnhancedPreview: () => string } {
  const sx = Math.max(0, Math.floor(img.naturalWidth * crop.x));
  const sy = Math.max(0, Math.floor(img.naturalHeight * crop.y));
  const sw = Math.max(24, Math.min(img.naturalWidth - sx, Math.floor(img.naturalWidth * crop.w)));
  const sh = Math.max(24, Math.min(img.naturalHeight - sy, Math.floor(img.naturalHeight * crop.h)));

  const scale = Math.min(cfg.scale, 1800 / sw, 1400 / sh);
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建离屏画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

  const imageData = ctx.getImageData(0, 0, dw, dh);
  const d = imageData.data;

  let sig = "";
  const stepX = Math.max(1, Math.floor(dw / 32));
  const stepY = Math.max(1, Math.floor(dh / 16));
  for (let py = 0; py < dh; py += stepY) {
    for (let px = 0; px < dw; px += stepX) {
      const i = (py * dw + px) * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const lum = Math.max((r * 299 + g * 587 + b * 114) / 1000, r * 0.88, g * 0.85);
      sig += Math.min(15, Math.round(lum / 17)).toString(16);
    }
  }

  let cachedOriginal: string | null = null;
  const getOriginal = () => {
    if (cachedOriginal === null) {
      cachedOriginal = canvas.toDataURL("image/png");
    }
    return cachedOriginal;
  };

  let cachedPreview: string | null = null;
  const buildEnhancedPreview = () => {
    if (cfg.mode === "raw") return getOriginal();
    if (cachedPreview !== null) return cachedPreview;
    const c = cfg.contrast;
    const th = cfg.threshold;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if (cfg.mode === "yellow_text") {
        const isBrightText = r > th * 0.72 && g > th * 0.7 && (r + g - b > 50 || b > th * 0.78);
        const isRedText = r > th * 0.62 && r - g > 30 && r - b > 30;
        const isGreenText = g > th * 0.7 && g - r > 30 && g - b > 30;
        const v = isBrightText || isRedText || isGreenText ? 20 : 245;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      } else {
        const recLum = r * 0.299 + g * 0.587 + b * 0.114;
        const lum = Math.max(recLum, r * 0.88, g * 0.85);
        const boosted = Math.max(0, Math.min(255, Math.round((lum - 128) * c + 128)));
        const inv = 255 - boosted;
        const v = inv > 255 - th * 0.62 ? 250 : inv;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      }
    }
    ctx.putImageData(imageData, 0, 0);
    cachedPreview = canvas.toDataURL("image/png");
    return cachedPreview;
  };

  return { signature: sig, getOriginal, buildEnhancedPreview };
}

export interface PendingAliasCandidate {
  token: string;
  mapId: ZhuaguiMapId;
  hits: number;
  updatedAt: number;
}

export function getPendingAliasCandidates(profile: ZhuaguiOcrProfile): PendingAliasCandidate[] {
  return Object.entries(profile.mapAliases)
    .filter(([token]) => profile.mapAliasMeta[token]?.state === "ai_candidate")
    .map(([token, mapId]) => ({
      token,
      mapId,
      hits: profile.mapAliasMeta[token]?.hits ?? 1,
      updatedAt: profile.mapAliasMeta[token]?.updatedAt ?? 0,
    }))
    .sort((a, b) => b.hits - a.hits || b.updatedAt - a.updatedAt);
}

export function confirmAliasCandidate(profile: ZhuaguiOcrProfile, token: string): ZhuaguiOcrProfile {
  const clean = token.trim();
  const prev = profile.mapAliasMeta[clean];
  if (!clean || !profile.mapAliases[clean] || !prev) return profile;
  return {
    ...profile,
    mapAliasMeta: {
      ...profile.mapAliasMeta,
      [clean]: { ...prev, state: "verified", hits: Math.max(1, prev.hits), updatedAt: Date.now() },
    },
    verifiedCount: profile.verifiedCount + 1,
    updatedAt: Date.now(),
  };
}

export function dismissAliasCandidate(profile: ZhuaguiOcrProfile, token: string): ZhuaguiOcrProfile {
  const clean = token.trim();
  if (!clean || !(clean in profile.mapAliases)) return profile;
  const mapAliases = { ...profile.mapAliases };
  const mapAliasMeta = { ...profile.mapAliasMeta };
  delete mapAliases[clean];
  delete mapAliasMeta[clean];
  return { ...profile, mapAliases, mapAliasMeta, updatedAt: Date.now() };
}

const PANEL_MEMORY_MAX = 16;
const PANEL_MEMORY_TTL_MS = 30 * 86400000;

export function getPanelMemory(profile: ZhuaguiOcrProfile, key: string): PanelMemoryEntry | undefined {
  const entry = profile.panels[key];
  if (!entry) return undefined;
  const now = Date.now();
  if (entry.updatedAt > now || now - entry.updatedAt >= PANEL_MEMORY_TTL_MS) return undefined;
  return entry;
}

export function upsertPanelMemory(
  profile: ZhuaguiOcrProfile,
  key: string,
  rect: { x: number; y: number; w: number; h: number },
  origin: PanelOrigin,
  preprocess?: Partial<OcrPreprocessConfig>,
): ZhuaguiOcrProfile {
  const now = Date.now();
  const prev = profile.panels[key];
  const entries = Object.entries({
    ...profile.panels,
    [key]: {
      rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      origin,
      hits: prev ? prev.hits + 1 : 1,
      fails: 0,
      updatedAt: now,
      preprocess: preprocess ?? prev?.preprocess,
    },
  })
    .filter(([, v]) => now - v.updatedAt < PANEL_MEMORY_TTL_MS)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, PANEL_MEMORY_MAX);
  return {
    ...profile,
    panels: Object.fromEntries(entries),
    updatedAt: now,
  };
}

export function removePanelMemory(profile: ZhuaguiOcrProfile, key: string): ZhuaguiOcrProfile {
  if (!(key in profile.panels)) return profile;
  const panels = { ...profile.panels };
  delete panels[key];
  return { ...profile, panels, updatedAt: Date.now() };
}

export function recordPanelHealth(profile: ZhuaguiOcrProfile, key: string, ok: boolean): ZhuaguiOcrProfile {
  const prev = profile.panels[key];
  if (!prev) return profile;
  return {
    ...profile,
    panels: {
      ...profile.panels,
      [key]: {
        ...prev,
        hits: ok ? prev.hits + 1 : prev.hits,
        fails: ok ? 0 : prev.fails + 1,
        updatedAt: ok ? Date.now() : prev.updatedAt,
      },
    },
    updatedAt: Date.now(),
  };
}

export function checkFrameHealth(img: HTMLImageElement): { ok: boolean; reason?: string } {
  const w = 16;
  const h = 16;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { ok: true };
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  let sum = 0;
  const lums = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const lum = d[o] * 0.299 + d[o + 1] * 0.587 + d[o + 2] * 0.114;
    lums[i] = lum;
    sum += lum;
  }
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = lums[i] - mean;
    varSum += diff * diff;
  }
  const variance = varSum / n;
  if (mean < 6) return { ok: false, reason: "画面黑屏（可能已最小化或场景未渲染）" };
  if (mean > 249 && variance < 4) return { ok: false, reason: "画面纯白，等待游戏画面恢复" };
  if (variance < 2) return { ok: false, reason: "画面为纯色，等待游戏画面恢复" };
  return { ok: true };
}

/**
 * 将已定位但缺失/粘连坐标的地图行右侧局部放大 3x 并做亮字提取，供二次精读。
 * bbox 为 `preprocessCropForOcr` 输出图像（`original`）内的像素坐标。
 */
export function cropCoordSubImage(
  cropSource: string | HTMLImageElement,
  bbox: [number, number, number, number],
  imgWidth: number,
  imgHeight: number,
): Promise<string> {
  const readyImg = typeof cropSource === "string" ? decodeFrame(cropSource) : Promise.resolve(cropSource);
  return readyImg.then((img) => {
    const lineH = Math.max(12, bbox[3] - bbox[1]);
    const sx = Math.max(0, Math.floor(bbox[0] - lineH * 0.3));
    const sy = Math.max(0, Math.floor(bbox[1] - lineH * 0.45));
    const sw = Math.max(48, Math.min(imgWidth - sx, Math.floor(imgWidth - sx)));
    const sh = Math.max(24, Math.min(imgHeight - sy, Math.floor(lineH * 2.1)));
    const scale = Math.min(3, 1200 / sw, 360 / sh);
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement("canvas");
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("无法创建局部放大画布");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

    const imageData = ctx.getImageData(0, 0, dw, dh);
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const isBrightText = r > 120 && g > 115 && (r + g - b > 45 || b > 130);
      const isRedText = r > 120 && r - g > 30 && r - b > 30;
      const isGreenText = g > 115 && g - r > 28 && g - b > 28;
      const v = isBrightText || isRedText || isGreenText ? 18 : 246;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL("image/png");
  });
}

export function signatureDiffRatio(prev: string, curr: string): number {
  if (!prev || prev.length !== curr.length) return 1;
  let diff = 0;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== curr[i]) diff += 1;
  }
  return diff / prev.length;
}
