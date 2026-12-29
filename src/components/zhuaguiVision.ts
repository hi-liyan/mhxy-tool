import type { OcrRegion } from "../storage";
import {
  GHOST_ARCHETYPES,
  isGhostArchetypeId,
  type GhostArchetypeId,
  type GhostKind,
} from "./zhuaguiData";
import { decodeFrame } from "./zhuaguiOcr";

export interface MonsterTemplateEntry {
  id: string;
  archetype: GhostArchetypeId;
  kind: GhostKind;
  embedding: number[];
  source: "ai" | "manual";
  hits: number;
  fails: number;
  createdAt: number;
  updatedAt: number;
}

export interface MonsterTemplateStore {
  version: 1;
  model: "mnv3s_feat_fp16";
  entries: MonsterTemplateEntry[];
  updatedAt: number;
}

export const EMPTY_MONSTER_TEMPLATES: MonsterTemplateStore = {
  version: 1,
  model: "mnv3s_feat_fp16",
  entries: [],
  updatedAt: 0,
};

const MAX_PER_ARCHETYPE = 12;
const MAX_TEMPLATE_FAILS = 3;
export const DEFAULT_VISION_MIN_SCORE = 0.84;
export const DEFAULT_VISION_MIN_MARGIN = 0.06;

export function normalizeTemplateStore(raw: unknown): MonsterTemplateStore {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_MONSTER_TEMPLATES, updatedAt: Date.now() };
  }
  const obj = raw as Partial<MonsterTemplateStore>;
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const entries: MonsterTemplateEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== "object") continue;
    const e = item as Partial<MonsterTemplateEntry>;
    if (
      typeof e.id !== "string" ||
      !e.id ||
      typeof e.archetype !== "string" ||
      !isGhostArchetypeId(e.archetype) ||
      e.archetype === "unknown" ||
      (e.kind !== "small" && e.kind !== "big") ||
      !Array.isArray(e.embedding) ||
      e.embedding.length < 64 ||
      !e.embedding.every((n) => typeof n === "number" && Number.isFinite(n))
    ) {
      continue;
    }
    const fails = typeof e.fails === "number" && Number.isFinite(e.fails) ? e.fails : 0;
    if (fails >= MAX_TEMPLATE_FAILS) continue;
    entries.push({
      id: e.id,
      archetype: e.archetype,
      kind: e.kind,
      embedding: e.embedding,
      source: e.source === "manual" ? "manual" : "ai",
      hits: typeof e.hits === "number" && Number.isFinite(e.hits) ? e.hits : 1,
      fails,
      createdAt: typeof e.createdAt === "number" ? e.createdAt : Date.now(),
      updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : Date.now(),
    });
  }
  return {
    version: 1,
    model: "mnv3s_feat_fp16",
    entries: entries.slice(0, 160),
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
  };
}

/** 固定左上角战斗指令栏采样区域（对应 `剩余回合 / 人物 / 召唤兽`） */
export const COMBAT_HUD_RECT = { x: 0, y: 0, w: 0.34, h: 0.16 };

/**
 * 依据左上角战斗 HUD OCR 文本判断是否处于战斗界面。
 */
export function isCombatHudText(rawText: string): boolean {
  const clean = rawText.normalize("NFKC").replace(/\s+/g, "");
  if (!clean) return false;
  if (/剩余回合/.test(clean)) return true;
  return /(人物|召唤兽)/.test(clean) && /(暂离|重置|取消|防御|物理攻击)/.test(clean);
}

/**
 * 在敌方半区利用任务名号（如 `浇虚鬼` / `胎卵鬼王`）定位主怪站位裁剪框；
 * 找不到脚标文字时兜底返回敌方中心主位框（`anchored: false`）。
 */
export function locateCombatBossCropRect(
  regions: readonly OcrRegion[],
  imgWidth: number,
  imgHeight: number,
  ghostName?: string,
  restrictEnemyHalf = false,
): { rect: { x: number; y: number; w: number; h: number }; anchored: boolean } {
  const cleanName = ghostName?.trim();
  if (cleanName && cleanName.length >= 2 && imgWidth > 0 && imgHeight > 0) {
    const tail = cleanName.length >= 3 ? cleanName.slice(-2) : cleanName;
    const candidates = regions
      .filter((r) => r.confidence >= 0.4 && r.bbox.every(Number.isFinite))
      .map((r) => ({
        text: r.text.normalize("NFKC").replace(/\s+/g, ""),
        bbox: r.bbox,
      }))
      .filter((r) => !restrictEnemyHalf || (r.bbox[0] < imgWidth * 0.72 && r.bbox[1] < imgHeight * 0.78));

    const hit =
      candidates.find((c) => c.text.includes(cleanName)) ??
      (tail.length >= 2 ? candidates.find((c) => c.text.includes(tail)) : undefined);

    if (hit) {
      const [x1, y1, x2, y2] = hit.bbox;
      const lineH = Math.max(12, y2 - y1);
      const cx = (x1 + x2) / 2;
      const bw = Math.min(imgWidth * 0.25, Math.max(imgWidth * 0.13, lineH * 8.5));
      const bh = Math.min(imgHeight * 0.34, Math.max(imgHeight * 0.18, lineH * 9.5));
      const sx = Math.max(0, Math.min(imgWidth - bw, cx - bw / 2));
      const sy = Math.max(0, Math.min(imgHeight - bh, y1 - bh * 0.9));
      return {
        rect: {
          x: sx / imgWidth,
          y: sy / imgHeight,
          w: bw / imgWidth,
          h: bh / imgHeight,
        },
        anchored: true,
      };
    }
  }
  return {
    rect: { x: 0.2, y: 0.14, w: 0.24, h: 0.3 },
    anchored: false,
  };
}

/** 裁出指定区域为 PNG DataURL（用于 MobileNetV3 Embedding 或 AI 辨认战斗主怪） */
export async function cropRectToPngDataUrl(
  fullFrameSource: string | HTMLImageElement,
  rect: { x: number; y: number; w: number; h: number },
  targetSize = 256,
): Promise<string> {
  const img = typeof fullFrameSource === "string" ? await decodeFrame(fullFrameSource) : fullFrameSource;
  const sx = Math.max(0, Math.floor(img.naturalWidth * rect.x));
  const sy = Math.max(0, Math.floor(img.naturalHeight * rect.y));
  const sw = Math.max(32, Math.min(img.naturalWidth - sx, Math.floor(img.naturalWidth * rect.w)));
  const sh = Math.max(32, Math.min(img.naturalHeight - sy, Math.floor(img.naturalHeight * rect.h)));
  const scale = Math.min(2, targetSize / Math.max(sw, sh), 1);
  const dw = Math.max(64, Math.round(sw * Math.max(scale, targetSize / Math.max(sw, sh))));
  const dh = Math.max(64, Math.round(sh * Math.max(scale, targetSize / Math.max(sw, sh))));
  const canvas = document.createElement("canvas");
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建战斗主怪裁剪画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  return canvas.toDataURL("image/png");
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-8 ? dot / denom : 0;
}

export interface MonsterMatchResult {
  matched: boolean;
  archetype: GhostArchetypeId;
  score: number;
  margin: number;
  templateId?: string;
  reason: "ok" | "empty_store" | "low_conf" | "ambiguous_margin";
}

export function matchMonsterEmbedding(
  embedding: readonly number[],
  store: MonsterTemplateStore,
  kind: GhostKind,
  minScore = DEFAULT_VISION_MIN_SCORE,
  minMargin = DEFAULT_VISION_MIN_MARGIN,
): MonsterMatchResult {
  const pool = store.entries.filter(
    (e) =>
      e.kind === kind &&
      e.archetype !== "unknown" &&
      e.fails < MAX_TEMPLATE_FAILS &&
      GHOST_ARCHETYPES[e.archetype]?.kinds.includes(kind),
  );
  if (pool.length === 0) {
    return { matched: false, archetype: "unknown", score: 0, margin: 0, reason: "empty_store" };
  }

  const byArch = new Map<GhostArchetypeId, { id: string; score: number }[]>();
  for (const entry of pool) {
    const score = cosineSimilarity(embedding, entry.embedding);
    const list = byArch.get(entry.archetype) ?? [];
    list.push({ id: entry.id, score });
    byArch.set(entry.archetype, list);
  }

  const ranked = [...byArch.entries()]
    .map(([archetype, hits]) => {
      hits.sort((a, b) => b.score - a.score);
      // 同造型若有多张样本，取 Top-2 均值降低单张遮挡波动
      const score = hits.length >= 2 ? (hits[0].score + hits[1].score) / 2 : hits[0].score;
      return { archetype, score, topId: hits[0].id };
    })
    .sort((a, b) => b.score - a.score);

  const top = ranked[0];
  const second = ranked[1] ?? null;
  const margin = second ? top.score - second.score : 1;

  if (top.score < minScore) {
    return {
      matched: false,
      archetype: "unknown",
      score: Number(top.score.toFixed(3)),
      margin: Number(margin.toFixed(3)),
      reason: "low_conf",
    };
  }
  if (second && margin < minMargin) {
    return {
      matched: false,
      archetype: "unknown",
      score: Number(top.score.toFixed(3)),
      margin: Number(margin.toFixed(3)),
      reason: "ambiguous_margin",
    };
  }
  return {
    matched: true,
    archetype: top.archetype,
    score: Number(top.score.toFixed(3)),
    margin: Number(margin.toFixed(3)),
    templateId: top.topId,
    reason: "ok",
  };
}

export function upsertMonsterTemplate(
  store: MonsterTemplateStore,
  opts: {
    embedding: number[];
    archetype: GhostArchetypeId;
    kind: GhostKind;
    source: "ai" | "manual";
  },
): MonsterTemplateStore {
  if (
    opts.archetype === "unknown" ||
    !GHOST_ARCHETYPES[opts.archetype]?.kinds.includes(opts.kind) ||
    opts.embedding.length < 64
  ) {
    return store;
  }
  const now = Date.now();
  // 若已有几乎相同的特征向量则仅累加命中次数
  const near = store.entries.find(
    (e) =>
      e.kind === opts.kind &&
      e.archetype === opts.archetype &&
      cosineSimilarity(e.embedding, opts.embedding) >= 0.985,
  );
  if (near) {
    return {
      ...store,
      entries: store.entries.map((e) =>
        e.id === near.id ? { ...e, hits: e.hits + 1, updatedAt: now } : e,
      ),
      updatedAt: now,
    };
  }

  const created: MonsterTemplateEntry = {
    id: `tpl-${now}-${Math.random().toString(36).slice(2, 6)}`,
    archetype: opts.archetype,
    kind: opts.kind,
    embedding: opts.embedding,
    source: opts.source,
    hits: 1,
    fails: 0,
    createdAt: now,
    updatedAt: now,
  };

  const existing = store.entries
    .filter((e) => e.archetype === opts.archetype && e.kind === opts.kind)
    .sort((a, b) => b.hits - a.hits || b.updatedAt - a.updatedAt)
    .slice(0, MAX_PER_ARCHETYPE - 1);
  const sameArch = [created, ...existing];
  const others = store.entries.filter((e) => !(e.archetype === opts.archetype && e.kind === opts.kind));
  return {
    ...store,
    entries: [...sameArch, ...others],
    updatedAt: now,
  };
}

export function recordTemplateFeedback(
  store: MonsterTemplateStore,
  templateId: string,
  positive: boolean,
): MonsterTemplateStore {
  const now = Date.now();
  const nextEntries: MonsterTemplateEntry[] = [];
  for (const e of store.entries) {
    if (e.id !== templateId) {
      nextEntries.push(e);
      continue;
    }
    const fails = positive ? e.fails : e.fails + 1;
    if (fails >= MAX_TEMPLATE_FAILS) continue;
    nextEntries.push({
      ...e,
      hits: positive ? e.hits + 1 : e.hits,
      fails,
      updatedAt: now,
    });
  }
  return { ...store, entries: nextEntries, updatedAt: now };
}

export function parseCombatBossAiResponse(
  rawReply: string,
): { archetype: GhostArchetypeId; confidence: number; reason?: string } | null {
  try {
    const stripped = rawReply
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const json = JSON.parse(stripped.slice(start, end + 1)) as {
      archetype?: unknown;
      confidence?: unknown;
      reason?: unknown;
    };
    const archRaw = typeof json.archetype === "string" ? json.archetype.trim() : "";
    if (!isGhostArchetypeId(archRaw) || archRaw === "unknown") return null;
    const conf = typeof json.confidence === "number" && Number.isFinite(json.confidence) ? json.confidence : 0.85;
    if (conf < 0.55) return null;
    return {
      archetype: archRaw,
      confidence: Math.min(1, Math.max(0, conf)),
      reason: typeof json.reason === "string" ? json.reason.trim() : undefined,
    };
  } catch {
    return null;
  }
}
