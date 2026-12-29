// 抓鬼任务区域预处理、结构化解析与本地纠错。识别调度见 zhuaguiPipeline.ts。
import {
  GHOST_ARCHETYPE_LIST,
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

export interface ZhuaguiOcrProfile {
  version: 1;
  mapAliases: Record<string, ZhuaguiMapId>;
  mapAliasMeta: Record<string, RuleMeta>;
  ghostAliases: Record<string, GhostArchetypeId>;
  charFixes: Record<string, string>;
  preprocess: OcrPreprocessConfig;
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
  地狱迷言三层: "dm3",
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
  archetype: GhostArchetypeId;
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
  return {
    version: 1,
    mapAliases,
    mapAliasMeta,
    ghostAliases,
    charFixes,
    preprocess,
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

function detectMap(
  text: string,
  profile: ZhuaguiOcrProfile,
): { mapId: ZhuaguiMapId | null; rawToken?: string; score: number } {
  const candidates = [...ZHUAGUI_MAP_LIST].sort((a, b) => b.name.length - a.name.length);
  for (const m of candidates) {
    if (text.includes(m.name)) {
      return { mapId: m.id, rawToken: m.name, score: 1 };
    }
  }
  for (const [alias, id] of Object.entries(profile.mapAliases)) {
    if (alias && text.includes(alias) && !["flagged", "ai_candidate"].includes(profile.mapAliasMeta[alias]?.state)) {
      return { mapId: id, rawToken: alias, score: 1 };
    }
  }
  for (const [typo, id] of Object.entries(MAP_OCR_TYPOS)) {
    if (text.includes(typo)) {
      return { mapId: id, rawToken: typo, score: 0.92 };
    }
  }
  for (const m of candidates) {
    for (const alias of m.aliases) {
      if (text.includes(alias)) {
        return { mapId: m.id, rawToken: alias, score: 0.9 };
      }
    }
  }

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

function detectKind(text: string, mapId: ZhuaguiMapId | null): GhostKind | null {
  if (/黑无常|鬼王|大鬼|轮回司/.test(text)) return "big";
  if (/钟馗|捉鬼|抓鬼|小鬼/.test(text)) return "small";
  if (mapId) {
    const m = ZHUAGUI_MAPS[mapId];
    if (m.ghostKinds.length === 1) return m.ghostKinds[0];
  }
  return null;
}

function compactOcrText(rawText: string): string {
  return rawText
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, "$1")
    .replace(/([\u4e00-\u9fa5])\s+(?=[0-9()（）【】[\],，.·:：])/g, "$1")
    .replace(/([0-9()（）【】[\],，.·:：])\s+(?=[\u4e00-\u9fa50-9,，.·])/g, "$1")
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
  const coordMatch = nearMap.match(/(?<![0-9])[(（[【]?\s*([0-9OoIlSsB]{1,3})\s*[,，.·]\s*([0-9OoIlSsB]{1,3})(?![0-9])\s*[)）\]】]?/);
  let x: number | null = null;
  let y: number | null = null;
  let coordValid = false;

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
    archetype,
    round,
    confidence: Math.min(1, Number(confidence.toFixed(2))),
    rawText: cleaned,
    rawMapToken: mapRes.rawToken,
  };
}

export function parseGhostOcrTasks(rawText: string, profile: ZhuaguiOcrProfile): ParsedGhostResult[] {
  const cleaned = compactOcrText(rawText.replace(/\r/g, ""));
  if (!cleaned) return [];

  const blocks = new Map<GhostKind, string>();
  const header = /钟馗|捉鬼|抓鬼|小鬼|黑无常|鬼王|大鬼|轮回司/g;
  let start = 0;
  let kind: GhostKind | null = null;
  for (const match of cleaned.matchAll(header)) {
    const next = detectKind(match[0], null);
    if (kind && next !== kind) {
      blocks.set(kind, cleaned.slice(start, match.index));
      start = match.index;
    } else if (!kind) {
      start = match.index;
    }
    kind = next;
  }
  if (kind) blocks.set(kind, cleaned.slice(start));
  return [...(blocks.size ? blocks.values() : [cleaned])]
    .map((block) => parseGhostOcrText(block, profile))
    .filter((t) => t.kind || t.mapId);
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
    tasks.push({
      kind,
      mapId: matchedMap.id,
      x,
      y,
      archetype,
      round,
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
    if (next.mapAliases[token] !== opts.correctedMapId || next.mapAliasMeta[token]?.state === "flagged") {
      next.mapAliases[token] = opts.correctedMapId;
      const prevMeta = next.mapAliasMeta[token];
      next.mapAliasMeta[token] = {
        state: nextState,
        hits: prevMeta?.hits ?? 0,
        fails: prevMeta?.fails ?? 0,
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
): { original: string; signature: string; previewDataUrl: string } {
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

  const original = canvas.toDataURL("image/png");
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

  if (cfg.mode !== "raw") {
    const c = cfg.contrast;
    const th = cfg.threshold;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if (cfg.mode === "yellow_text") {
        const isBrightText = r > th * 0.72 && g > th * 0.7 && (r + g - b > 50 || b > th * 0.78);
        const isRedText = r > th * 0.72 && r - g > 35 && r - b > 35;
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
  }

  const previewDataUrl = cfg.mode === "raw" ? original : canvas.toDataURL("image/png");
  return { original, signature: sig, previewDataUrl };
}

export function signatureDiffRatio(prev: string, curr: string): number {
  if (!prev || prev.length !== curr.length) return 1;
  let diff = 0;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== curr[i]) diff += 1;
  }
  return diff / prev.length;
}
