import { pinyin } from "pinyin-pro";
import {
  XIANGYAO_MAPS,
  XIANGYAO_MAP_LIST,
  XIANGYAO_MONSTERS,
  XIANGYAO_MONSTER_LIST,
  defaultActionForMonster,
  isCoordInMapBounds,
  type XiangyaoActionKind,
  type XiangyaoMapId,
  type XiangyaoMonsterId,
} from "./xiangyaoData";
import { MAP_OCR_TYPOS } from "./zhuaguiOcr";

export interface XiangyaoOcrProfile {
  version: 1;
  mapAliases: Record<string, XiangyaoMapId>;
  monsterAliases: Record<string, XiangyaoMonsterId>;
  panels: Record<string, { rect: { x: number; y: number; w: number; h: number }; updatedAt: number }>;
  updatedAt: number;
}

export const DEFAULT_XIANGYAO_OCR_PROFILE: XiangyaoOcrProfile = {
  version: 1,
  mapAliases: {},
  monsterAliases: {},
  panels: {},
  updatedAt: 0,
};

export function normalizeXiangyaoOcrProfile(raw: unknown): XiangyaoOcrProfile {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_XIANGYAO_OCR_PROFILE, updatedAt: Date.now() };
  const p = raw as Partial<XiangyaoOcrProfile>;
  const mapAliases: Record<string, XiangyaoMapId> = {};
  if (p.mapAliases && typeof p.mapAliases === "object") {
    for (const [k, v] of Object.entries(p.mapAliases)) {
      if (k && typeof v === "string" && v in XIANGYAO_MAPS) mapAliases[k] = v as XiangyaoMapId;
    }
  }
  const monsterAliases: Record<string, XiangyaoMonsterId> = {};
  if (p.monsterAliases && typeof p.monsterAliases === "object") {
    for (const [k, v] of Object.entries(p.monsterAliases)) {
      if (k && typeof v === "string" && v in XIANGYAO_MONSTERS) monsterAliases[k] = v as XiangyaoMonsterId;
    }
  }
  const panels: XiangyaoOcrProfile["panels"] = {};
  if (p.panels && typeof p.panels === "object") {
    for (const [k, v] of Object.entries(p.panels)) {
      if (!k || !v || typeof v !== "object") continue;
      const r = v.rect;
      if (
        r &&
        [r.x, r.y, r.w, r.h].every(Number.isFinite) &&
        r.x >= 0 &&
        r.y >= 0 &&
        r.w >= 0.04 &&
        r.w <= 0.65 &&
        r.h >= 0.04 &&
        r.h <= 0.85
      ) {
        panels[k] = { rect: { x: r.x, y: r.y, w: r.w, h: r.h }, updatedAt: Number(v.updatedAt) || Date.now() };
      }
    }
  }
  return {
    version: 1,
    mapAliases,
    monsterAliases,
    panels,
    updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : Date.now(),
  };
}

export interface ParsedXiangyaoResult {
  hasAnchor: boolean;
  monsterId: XiangyaoMonsterId;
  actionKind: XiangyaoActionKind;
  mapId: XiangyaoMapId | null;
  rawMapName: string;
  x: number | null;
  y: number | null;
  stageHint: 1 | 2 | null;
  confidence: number;
  rawText: string;
}

const CHAT_NOISE_RE = /世界频道|当前频道|队伍频道|帮派频道|系统消息|[【\[](?:当前|队伍|帮派|传闻|世界|好友|私聊)[】\]]/;
const XIANGYAO_ANCHOR_RE = /降妖伏魔|降妖|镇妖|鬼谷道士|鬼谷道人|巧智魔|迷幻妖|怯弱妖|梦魇魔|招魂贴|招魂帖|逐妖蛊虫|蛊虫/;
const OTHER_TASK_HEADER_RE =
  /^(?:[【\[·•\-—\s]*(?:捉鬼|抓鬼|鬼王任务|钟馗|黑无常|师门|副本|神器|秘境|宝图|帮派任务|运镖|押镖|主线|支线|慈心渡鬼|皇宫飞贼|乌鸡国|水陆大会|石猴授徒|车迟斗法|齐天大圣|通天河|无底洞|红孩儿|签到答题|活动日历))/;
const STAGE2_HINT_RE = /再次|追击|逃往|第二场|遁逃/;
const ZHAOHUNTIE_RE = /招魂贴|招魂帖|招魂/;
const GUCHONG_RE = /逐妖蛊虫|蛊虫|逐妖/;
/** 仅匹配真正的坐标分隔符（逗号/顿号/点/括号内空格），排除 15:30 等时间冒号 */
const COORD_PAIR_RE = /(?<![0-9:])[(（[【]?\s*([0-9OoIlSsB]{1,3})\s*[,，.·]\s*([0-9OoIlSsB]{1,3})(?![0-9:])\s*[)）\]】]?/;
const COORD_BRACKET_SPACE_RE = /[(（[【]\s*([0-9OoIlSsB]{1,3})\s+([0-9OoIlSsB]{1,3})\s*[)）\]】]/;
const COORD_XY_RE = /[Xx]\s*[:=：]?\s*([0-9OoIlSsB]{1,3})\s*[,，\s]+\s*[Yy]\s*[:=：]?\s*([0-9OoIlSsB]{1,3})/;

const EXTRA_MAP_TYPOS: Record<string, XiangyaoMapId> = {
  西粱女国: "xl",
  西梁女圃: "xl",
  西娘女国: "xl",
  宝像国: "bx",
  宝象圃: "bx",
  花果汕: "hgs",
  化果山: "hgs",
  江南野处: "jnyw",
  江楠野外: "jnyw",
  长寿交外: "csjw",
  长寿村口: "cs",
  东海弯: "dhw",
  东海湾口: "dhw",
  大唐国竟: "gj",
  大唐竟外: "jw",
  朱子国: "zz",
  朱紫圃: "zz",
  傲来圃: "al",
  建业城: "jy",
};

const ALL_MAP_TYPOS: Record<string, XiangyaoMapId> = {
  ...MAP_OCR_TYPOS,
  ...EXTRA_MAP_TYPOS,
};

const CHAR_FIXES: Record<string, string> = {
  O: "0",
  o: "0",
  l: "1",
  I: "1",
  S: "5",
  s: "5",
  B: "8",
};

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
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

function fixCoordToken(raw: string): number | null {
  let out = "";
  for (const ch of raw) out += CHAR_FIXES[ch] ?? ch;
  if (!/^\d{1,3}$/.test(out)) return null;
  return Number(out);
}

const mapPinyinCache = new Map<string, string>();
function getPinyinKey(s: string): string {
  const cached = mapPinyinCache.get(s);
  if (cached !== undefined) return cached;
  try {
    const k = pinyin(s, { toneType: "none", type: "array" }).join("").toLowerCase();
    mapPinyinCache.set(s, k);
    return k;
  } catch {
    return "";
  }
}

/**
 * 将多行任务追踪栏按任务块切分，仅提取属于「降妖伏魔」的行块，避免和抓鬼/师门/副本串坐标。
 */
export function extractXiangyaoBlock(rawText: string): string | null {
  const normalized = rawText.normalize("NFKC").replace(/\r\n?/g, "\n");
  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !CHAT_NOISE_RE.test(l));
  if (lines.length === 0) return null;

  const anchorIdx = lines.findIndex((l) => XIANGYAO_ANCHOR_RE.test(l));
  if (anchorIdx === -1) return null;

  const collected: string[] = [lines[anchorIdx]];
  for (let i = anchorIdx + 1; i < lines.length && collected.length < 6; i++) {
    const line = lines[i];
    if (OTHER_TASK_HEADER_RE.test(line) && !XIANGYAO_ANCHOR_RE.test(line)) break;
    collected.push(line);
  }
  return collected.join("\n");
}

function detectMonster(text: string, profile: XiangyaoOcrProfile): { monsterId: XiangyaoMonsterId; score: number } {
  for (const [alias, id] of Object.entries(profile.monsterAliases)) {
    if (alias && text.includes(alias)) return { monsterId: id, score: 0.96 };
  }
  for (const meta of XIANGYAO_MONSTER_LIST) {
    if (text.includes(meta.name)) return { monsterId: meta.id, score: 0.98 };
  }
  for (const meta of XIANGYAO_MONSTER_LIST) {
    if (meta.typos.some((t) => text.includes(t))) return { monsterId: meta.id, score: 0.86 };
  }
  // 3字汉字编辑距离 <= 1 容错
  const runs = text.match(/[\u4e00-\u9fa5]{3,5}/g) ?? [];
  for (const run of runs) {
    for (const meta of XIANGYAO_MONSTER_LIST) {
      for (let i = 0; i <= run.length - meta.name.length; i++) {
        const sub = run.slice(i, i + meta.name.length);
        if (editDistance(sub, meta.name) <= 1) return { monsterId: meta.id, score: 0.78 };
      }
    }
  }
  // 道具反推怪型兜底
  if (ZHAOHUNTIE_RE.test(text)) return { monsterId: "mengyan", score: 0.84 };
  if (GUCHONG_RE.test(text)) return { monsterId: "mihuan", score: 0.84 };
  return { monsterId: "unknown", score: 0.45 };
}

function detectMap(
  compactText: string,
  profile: XiangyaoOcrProfile,
): { mapId: XiangyaoMapId | null; rawMapName: string; score: number } {
  // 1. 用户沉淀别名
  for (const [alias, id] of Object.entries(profile.mapAliases)) {
    if (alias && compactText.includes(alias)) return { mapId: id, rawMapName: alias, score: 0.96 };
  }

  const byLen = [...XIANGYAO_MAP_LIST].sort((a, b) => b.name.length - a.name.length);
  // 2. 精确标准名：按在文本中最早出现的位置优先，同位置取更长名称（避免块尾混入其他任务长地图名）
  let bestExact: { mapId: XiangyaoMapId; rawMapName: string; idx: number; len: number } | null = null;
  for (const m of byLen) {
    const idx = compactText.indexOf(m.name);
    if (idx === -1) continue;
    if (!bestExact || idx < bestExact.idx || (idx === bestExact.idx && m.name.length > bestExact.len)) {
      bestExact = { mapId: m.id, rawMapName: m.name, idx, len: m.name.length };
    }
  }
  if (bestExact) return { mapId: bestExact.mapId, rawMapName: bestExact.rawMapName, score: 0.98 };
  // 3. 内置错字表
  const typos = Object.entries(ALL_MAP_TYPOS).sort((a, b) => b[0].length - a[0].length);
  for (const [typo, id] of typos) {
    if (compactText.includes(typo)) return { mapId: id, rawMapName: typo, score: 0.88 };
  }
  // 4. 紧邻坐标前的 2~6 字汉字编辑距离 / 同音拼音（排除 15:30 冒号时间）
  const prefixMatch = compactText.match(
    /([\u4e00-\u9fa5]{2,6})\s*[(（[【,，]?\s*[0-9OoIlSsB]{1,3}\s*[,，.·]\s*[0-9OoIlSsB]{1,3}/,
  );
  if (prefixMatch) {
    const token = prefixMatch[1];
    let bestId: XiangyaoMapId | null = null;
    let bestDist = Infinity;
    for (const m of byLen) {
      if (token.length < m.name.length) continue;
      const slice = token.slice(-m.name.length);
      const d = editDistance(slice, m.name);
      if (d <= 1 && d < bestDist) {
        bestDist = d;
        bestId = m.id;
      }
    }
    if (bestId) return { mapId: bestId, rawMapName: token, score: 0.78 };

    for (const m of byLen) {
      if (token.length < m.name.length) continue;
      const slice = token.slice(-m.name.length);
      if (getPinyinKey(slice) && getPinyinKey(slice) === getPinyinKey(m.name)) {
        return { mapId: m.id, rawMapName: slice, score: 0.76 };
      }
    }
    const clean = token.replace(/^(?:前往|请前往|去|在|降妖伏魔|降妖|镇妖|寻找|找到|击败|打败)+/, "");
    return { mapId: null, rawMapName: clean || token, score: 0 };
  }
  // 5. 规范简称（仅在长度 >=2 且无更长冲突时使用）
  for (const m of byLen) {
    for (const alias of m.aliases) {
      if (alias.length >= 2 && compactText.includes(alias)) {
        return { mapId: m.id, rawMapName: alias, score: 0.76 };
      }
    }
  }
  return { mapId: null, rawMapName: "", score: 0 };
}

export function matchXiangyaoMapInText(text: string): XiangyaoMapId | null {
  const compact = text.normalize("NFKC").replace(/\s+/g, "");
  const res = detectMap(compact, DEFAULT_XIANGYAO_OCR_PROFILE);
  return res.score >= 0.85 ? res.mapId : null;
}

/**
 * 解析降妖伏魔任务栏 OCR 文本。
 * 严格遵循：只消费降妖伏魔任务块、过滤聊天噪点、越界坐标丢弃。
 */
export function parseXiangyaoOcrText(
  rawText: string,
  profile: XiangyaoOcrProfile = DEFAULT_XIANGYAO_OCR_PROFILE,
): ParsedXiangyaoResult | null {
  const block = extractXiangyaoBlock(rawText);
  if (!block) return null;

  const compact = block.replace(/\s+/g, "");
  const { monsterId, score: monsterScore } = detectMonster(compact, profile);
  const { mapId, rawMapName, score: mapScore } = detectMap(compact, profile);

  let x: number | null = null;
  let y: number | null = null;
  let coordScore = 0;

  const matchCoordPair = (s: string): { x: number; y: number } | null => {
    const cm = s.match(COORD_PAIR_RE) ?? s.match(COORD_BRACKET_SPACE_RE) ?? s.match(COORD_XY_RE);
    if (!cm) return null;
    const px = fixCoordToken(cm[1]);
    const py = fixCoordToken(cm[2]);
    if (px === null || py === null) return null;
    if (mapId && !isCoordInMapBounds(mapId, px, py)) return null;
    return { x: px, y: py };
  };

  // 优先取匹配到的地图名附近的坐标，避免误抓任务文本中的其他数字
  const mapSearchStart = rawMapName ? Math.max(0, compact.indexOf(rawMapName)) : 0;
  const foundCoord = matchCoordPair(compact.slice(mapSearchStart)) ?? matchCoordPair(compact);
  if (foundCoord) {
    x = foundCoord.x;
    y = foundCoord.y;
    coordScore = 0.96;
  } else if (mapId) {
    // 鼠标悬停怪名弹出的坐标浮层会盖住「降妖伏魔」标题，通常出现在任务行上方 1~5 行（如：
    //   在长寿村(99,49)处
    //   建议路线：西梁女国→丝绸
    //   之路→长寿郊外→长寿村
    //   去长寿村找巧智魔。
    // ），优先匹配含当前地图名的悬停坐标行，再兜底纯坐标行，并严格校验地图边界。
    const normLines = rawText
      .normalize("NFKC")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !CHAT_NOISE_RE.test(l));
    const anchorIdx = normLines.findIndex((l) => XIANGYAO_ANCHOR_RE.test(l));
    if (anchorIdx > 0) {
      const start = Math.max(0, anchorIdx - 6);
      const mapName = XIANGYAO_MAPS[mapId]?.name ?? "";
      // 第一轮：优先找明确写着「<当前地图名> ... (x,y)」的悬停提示行
      let matched = false;
      if (mapName) {
        for (let i = anchorIdx - 1; i >= start; i--) {
          const lineCompact = normLines[i].replace(/\s+/g, " ");
          if (!lineCompact.includes(mapName)) continue;
          const hoverCoord = matchCoordPair(lineCompact);
          if (hoverCoord) {
            x = hoverCoord.x;
            y = hoverCoord.y;
            coordScore = 0.96;
            matched = true;
            break;
          }
        }
      }
      // 第二轮：兜底紧邻上方的纯坐标行
      if (!matched) {
        for (let i = anchorIdx - 1; i >= start; i--) {
          const hoverCoord = matchCoordPair(normLines[i].replace(/\s+/g, " "));
          if (hoverCoord) {
            x = hoverCoord.x;
            y = hoverCoord.y;
            coordScore = 0.92;
            break;
          }
        }
      }
    }
  }

  let actionKind: XiangyaoActionKind;
  if (ZHAOHUNTIE_RE.test(compact)) {
    actionKind = "use_zhaohuntie";
  } else if (GUCHONG_RE.test(compact)) {
    actionKind = "use_guchong";
  } else {
    actionKind = defaultActionForMonster(monsterId, STAGE2_HINT_RE.test(compact) ? 2 : 1);
  }

  const stageHint: 1 | 2 | null = monsterId === "qiaozhi" && STAGE2_HINT_RE.test(compact) ? 2 : null;

  // 综合置信度：
  // - 有地图 + 有效坐标：最高置信
  // - 降妖伏魔实际任务栏经常无坐标（例如「去朱紫国找迷幻妖。」），只要地图+怪型明确同样算高置信有效任务
  const hasFullLoc = Boolean(mapId && x !== null && y !== null);
  const hasMapAndMonster = Boolean(mapId && monsterId !== "unknown");
  const confidence = hasFullLoc
    ? Math.min(0.99, Number((monsterScore * 0.3 + mapScore * 0.4 + coordScore * 0.3).toFixed(2)))
    : hasMapAndMonster
      ? Math.min(0.9, Number((monsterScore * 0.45 + mapScore * 0.55).toFixed(2)))
      : Number((monsterScore * 0.25 + mapScore * 0.25 + coordScore * 0.15).toFixed(2));

  return {
    hasAnchor: true,
    monsterId,
    actionKind,
    mapId,
    rawMapName,
    x,
    y,
    stageHint,
    confidence,
    rawText: block,
  };
}
