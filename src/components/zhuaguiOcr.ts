// 抓鬼任务区域预处理、结构化解析与本地纠错。识别调度见 zhuaguiPipeline.ts。
import {
  GHOST_ARCHETYPE_LIST,
  ZHUAGUI_MAPS,
  ZHUAGUI_MAP_LIST,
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
  /** 动态参数本身的校准状态：verified 后不再自动触发 AI 调参，flagged 时下次重校 */
  state?: CalibrationState;
}

export interface ZhuaguiOcrProfile {
  version: 1;
  /** 错字地名 → 标准地图 ID（例如 "傲来圃": "al"） */
  mapAliases: Record<string, ZhuaguiMapId>;
  /** 每条地名别名对应的校准状态与命中/纠错统计（用于“毕业停止AI / 标记不准重校”及后续代码优化） */
  mapAliasMeta: Record<string, RuleMeta>;
  /** 错字鬼名 → 标准鬼种 ID（例如 "儡尸": "jiangshi"） */
  ghostAliases: Record<string, GhostArchetypeId>;
  /** 数字/坐标区常见混淆字符替换 */
  charFixes: Record<string, string>;
  /** 最优图像预处理参数（动态从 JSON 读取，缺失时回退默认值） */
  preprocess: OcrPreprocessConfig;
  /** 累计本地学习次数 */
  learnedCount: number;
  /** 累计用户确认准确次数 */
  verifiedCount: number;
  /** 累计用户标记不准次数 */
  flaggedCount: number;
  updatedAt: number;
}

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
  usedEye: boolean;
  archetype: GhostArchetypeId;
  round: number | null;
  confidence: number;
  rawText: string;
  /** 匹配到的原始地名片段（用于手动纠错时沉淀 alias） */
  rawMapToken?: string;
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
      if (k && typeof v === "string") {
        ghostAliases[k] = v as GhostArchetypeId;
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

/** 计算简单编辑距离（用于 2~6 字地名容错） */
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

function detectMap(
  text: string,
  profile: ZhuaguiOcrProfile,
): { mapId: ZhuaguiMapId | null; rawToken?: string; score: number } {
  // 命中标准地图全名与内置别名（按长度降序，避免“长寿”抢占“长寿郊外”）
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
  for (const m of candidates) {
    for (const alias of m.aliases) {
      if (text.includes(alias)) {
        return { mapId: m.id, rawToken: alias, score: 0.9 };
      }
    }
  }

  // 轻量模糊匹配：提取坐标前的 2~6 个汉字（兼容无括号的“去江南野外102,40处”“去地狱迷宫三层,83,54”）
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

function detectArchetype(text: string, profile: ZhuaguiOcrProfile): GhostArchetypeId {
  for (const [alias, arch] of Object.entries(profile.ghostAliases)) {
    if (alias && text.includes(alias)) return arch;
  }
  // 变异优先匹配
  if (text.includes("变异")) return "variant";
  for (const item of GHOST_ARCHETYPE_LIST) {
    if (item.id === "unknown" || item.id === "variant") continue;
    if (item.keywords.some((kw) => kw.length >= 2 && text.includes(kw))) {
      return item.id;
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

/** 压缩 Windows OCR 在中文字符与标点之间插入的多余空格 */
function compactOcrText(rawText: string): string {
  return rawText.normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, "$1")
    .replace(/([\u4e00-\u9fa5])\s+(?=[0-9()（）【】[\],，.·:：])/g, "$1")
    .replace(/([0-9()（）【】[\],，.·:：])\s+(?=[\u4e00-\u9fa50-9,，.·])/g, "$1")
    .trim();
}

/** 解析单段任务栏 OCR 原文，返回结构化结果与置信度 */
export function parseGhostOcrText(rawText: string, profile: ZhuaguiOcrProfile): ParsedGhostResult {
  const cleaned = compactOcrText(rawText);
  if (!cleaned) {
    return {
      kind: null,
      mapId: null,
      x: null,
      y: null,
      usedEye: false,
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
  const archetype = detectArchetype(cleaned, profile);
  const roundMatch = cleaned.match(/第?\s*(\d{1,2})\s*[环/个]/);
  const round = roundMatch ? Math.max(1, Math.min(10, Number(roundMatch[1]))) : null;

  // 模糊词判断：带“附近/可能/一带”为未开眼；含“精确/准确/位于”且无模糊词视为已开眼
  const hasFuzzy = /附近|可能|一带|大约|左右/.test(cleaned);
  const hasExact = /精确|准确|正处于|就在/.test(cleaned);
  const usedEye = hasExact && !hasFuzzy;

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
    usedEye,
    archetype,
    round,
    confidence: Math.min(1, Number(confidence.toFixed(2))),
    rawText: cleaned,
    rawMapToken: mapRes.rawToken,
  };
}

/**
 * 双任务同框拆分解析：
 * 当任务追踪栏同时包含「钟馗/小鬼」和「黑无常/鬼王/大鬼」时，按关键词切分成多段分别解析，
 * 返回去重后的任务列表（每个 kind 最多保留置信度最高的一条）。
 */
export function parseGhostOcrTasks(rawText: string, profile: ZhuaguiOcrProfile): ParsedGhostResult[] {
  const cleaned = compactOcrText(rawText.replace(/\r/g, ""));
  if (!cleaned) return [];

  // 同一标题下重复出现的称呼仍属于同一任务。缺字段也保留，避免一条成功掩盖另一条失败。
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
    .map(block => parseGhostOcrText(block, profile))
    .filter(t => t.kind || t.mapId);
}

export interface AiCalibrationPayload {
  tasks: ParsedGhostResult[];
  suggestedMode?: OcrPreprocessConfig["mode"];
}

/**
 * 安全解析 AI 返回的 JSON 校准结果，校验地图与坐标边界，兼容包裹在 markdown 代码块中的文本。
 */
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
    if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y) ||
        x < 0 || y < 0 || x > matchedMap.width || y > matchedMap.height ||
        (kind !== "big" && kind !== "small") || !matchedMap.ghostKinds.includes(kind)) continue;
    const archRaw = typeof t.archetype === "string" ? t.archetype : "unknown";
    const archetype: GhostArchetypeId = GHOST_ARCHETYPE_LIST.some((g) => g.id === archRaw)
      ? (archRaw as GhostArchetypeId)
      : "unknown";
    const roundNum = Number(t.round);
    const round = Number.isFinite(roundNum) && roundNum >= 1 && roundNum <= 10 ? Math.round(roundNum) : null;
    tasks.push({
      kind,
      mapId: matchedMap.id,
      x,
      y,
      usedEye: t.usedEye === true,
      archetype,
      round,
      confidence: 0.9,
      rawText: "",
      rawMapToken: typeof t.rawMapToken === "string" ? t.rawMapToken.trim() : undefined,
    });
  }

  const mode = json.suggestedMode;
  const suggestedMode: OcrPreprocessConfig["mode"] | undefined =
    mode === "raw" || mode === "contrast" || mode === "yellow_text" ? mode : undefined;

  return { tasks, suggestedMode };
}

/**
 * 将 AI 校准结果沉淀进本地 profile（标记为 ai_candidate，用户确认准确后升级 verified 不再调 AI）。
 */
export function applyAiCalibrationToProfile(
  profile: ZhuaguiOcrProfile,
  payload: AiCalibrationPayload,
): ZhuaguiOcrProfile {
  let next = profile;
  for (const t of payload.tasks) {
    if (t.mapId && t.rawMapToken) {
      next = learnFromCorrection(next, {
        rawMapToken: t.rawMapToken,
        correctedMapId: t.mapId,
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

/**
 * 将用户的手动修正或 AI 校准结果沉淀到本地 profile（关掉 AI 永久生效）。
 */
export function learnFromCorrection(
  profile: ZhuaguiOcrProfile,
  opts: {
    rawMapToken?: string;
    correctedMapId: ZhuaguiMapId;
    rawText?: string;
    correctedArchetype?: GhostArchetypeId;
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

  if (changed) {
    next.learnedCount += 1;
    if (opts.source !== "ai") next.verifiedCount += 1;
  }
  return next;
}

/**
 * 用户确认某次识别准确：对应规则/参数“毕业”为 verified，后续不再自动调用 AI 校准。
 */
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

/**
 * 用户标记某次识别不准确：对应规则/参数标为 flagged，下一次允许再次通过 AI 辅助校准。
 */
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

/**
 * 判断本次 OCR 结果是否需要触发异步 AI 校准：
 * - 若命中已毕业（verified）且置信度达标 → 返回 false（零 AI 开销）；
 * - 若命中已标记不准（flagged）的规则、或参数待重校、或低置信度/缺失关键字段 → 返回 true。
 */
export function shouldInvokeAiCalibration(parsed: ParsedGhostResult, profile: ZhuaguiOcrProfile): boolean {
  if (!parsed.kind || !parsed.mapId || parsed.x === null || parsed.y === null || !ZHUAGUI_MAPS[parsed.mapId].ghostKinds.includes(parsed.kind)) return true;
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

/**
 * 对图片 DataURL / Base64 做区域裁剪与离线预处理，返回 PNG base64 与用于变化检测的轻量签名。
 */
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

  // 计算轻量亮度签名（32×16 采样并保留红/绿字通道，确保坐标微调也能触发变化检测）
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
        // 突出梦幻西游任务栏常见的亮黄/白/红/绿文字，压暗背景杂色为白底黑字
        const isBrightText = r > th * 0.72 && g > th * 0.70 && (r + g - b > 50 || b > th * 0.78);
        const isRedText = r > th * 0.72 && r - g > 35 && r - b > 35;
        const isGreenText = g > th * 0.70 && g - r > 30 && g - b > 30;
        const v = isBrightText || isRedText || isGreenText ? 20 : 245;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      } else {
        // 任务追踪栏含纯红地名/坐标与纯绿标题，取亮通道最大值避免红字丢失，并反转为白底黑字以提升 Windows OCR 识别率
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

/** 比较两帧签名差异比例（0~1），高于阈值才触发 OCR */
export function signatureDiffRatio(prev: string, curr: string): number {
  if (!prev || prev.length !== curr.length) return 1;
  let diff = 0;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== curr[i]) diff += 1;
  }
  return diff / prev.length;
}
