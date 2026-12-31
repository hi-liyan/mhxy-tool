import type { OcrRegion } from "../storage";
import { ZHUAGUI_MAPS } from "./zhuaguiData";
import { matchMapNameInText, parseAiCalibrationResponse, type ParsedGhostResult } from "./zhuaguiOcr";
import { complete, taskKey } from "./zhuaguiPipeline";

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PanelEvidence {
  preview: string;
  tasks: ParsedGhostResult[];
  rect: PanelRect;
  key: string;
}

const title = /黑无常|黑无党|抓鬼王|捉鬼王|鬼王任务|千年厉鬼|鬼王|鬼玉|鬼主|免王|轮回司|大鬼任务|小鬼任务|钟馗|捉鬼|抓鬼|小鬼|大鬼/;
const questClue = /任务追踪|当前任务|附近|一带|周围|降服|抓回?|捉回?|剩余|分钟|第?\d{1,2}[环个]/;
const channel = /世界|当前频道|队伍频道|系统消息|[【\[](?:当前|队伍|帮派|传闻|好友|私聊)[】\]]/;
const coords = /\d{1,3}\s*[,，.·]\s*\d{1,3}/;
const cacheKey = "xuanzhi-zhuagui-panel-v1";
const expiry = 30 * 86400000;

export const PANEL_SCAN_STRIPS: readonly PanelRect[] = [
  { x: 0.68, y: 0.06, w: 0.32, h: 0.72 },
  { x: 0.0, y: 0.06, w: 0.34, h: 0.72 },
];

export function mapStripRectToFull(strip: PanelRect, local: PanelRect): PanelRect | null {
  const mapped: PanelRect = {
    x: strip.x + local.x * strip.w,
    y: strip.y + local.y * strip.h,
    w: local.w * strip.w,
    h: local.h * strip.h,
  };
  return validPanel(mapped) ? mapped : null;
}

export function validPanel(r: PanelRect | undefined): r is PanelRect {
  return (
    !!r &&
    [r.x, r.y, r.w, r.h].every(Number.isFinite) &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.w >= 0.04 &&
    r.w <= 0.65 &&
    r.h >= 0.04 &&
    r.h <= 0.85 &&
    r.x + r.w <= 1.000001 &&
    r.y + r.h <= 1.000001 &&
    r.w * r.h <= 0.45
  );
}

function sameRect(a: PanelRect, b: PanelRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.w - b.w) < 1e-6 &&
    Math.abs(a.h - b.h) < 1e-6
  );
}

// 全画面只在本机处理。围绕任务标题或跨行合并的专属地图+坐标寻找同列区域，避免把聊天区合并进来。
export function locatePanel(regions: OcrRegion[], width: number, height: number): PanelRect | null {
  const boxes = regions
    .filter((r) => r.confidence >= 0.5 && r.bbox.every(Number.isFinite))
    .map((r) => ({
      text: r.text.normalize("NFKC").replace(/\s/g, ""),
      left: r.bbox[0],
      top: r.bbox[1],
      right: r.bbox[2],
      bottom: r.bbox[3],
    }))
    .sort((a, b) => a.top - b.top || a.left - b.left);

  // 预计算跨两行合并文本（解决窄任务栏把“地狱迷\n宫三层”、“海底迷\n宫一层”拆断的问题）
  const pairedNext = new Map<number, { idx: number; mergedText: string }>();
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    const lineA = Math.max(10, a.bottom - a.top);
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      if (b.top - a.bottom > lineA * 1.2) break;
      if (b.top < a.top - lineA * 0.3) continue;
      const horizClose =
        Math.abs(b.left - a.left) <= Math.max(lineA * 4, (a.right - a.left) * 0.9) &&
        b.left < a.right + lineA * 3;
      if (horizClose) {
        pairedNext.set(i, { idx: j, mergedText: a.text + b.text });
        break;
      }
    }
  }

  const getMapMatchAt = (idx: number) => {
    const selfId = matchMapNameInText(boxes[idx].text, true);
    if (selfId) return { mapId: selfId, partnerIdx: -1, text: boxes[idx].text };
    const next = pairedNext.get(idx);
    if (next) {
      const mergedId = matchMapNameInText(next.mergedText, true);
      if (mergedId) return { mapId: mergedId, partnerIdx: next.idx, text: next.mergedText };
    }
    return null;
  };

  let best: PanelRect | null = null;
  let score = 0;

  for (let i = 0; i < boxes.length; i++) {
    const anchor = boxes[i];
    if (channel.test(anchor.text)) continue;
    const isTitleAnchor = title.test(anchor.text);
    const mapAnchor = !isTitleAnchor ? getMapMatchAt(i) : null;
    if (!isTitleAnchor && !mapAnchor) continue;

    const line = Math.max(10, anchor.bottom - anchor.top);
    const span = Math.min(width * 0.39, line * 19);
    const nearIndices: number[] = [];
    for (let j = 0; j < boxes.length; j++) {
      const b = boxes[j];
      if (
        b.left >= anchor.left - 3 * line &&
        b.left < anchor.left + span &&
        b.top >= anchor.top - line * 6 &&
        b.top <= anchor.top + line * 20
      ) {
        nearIndices.push(j);
      }
    }
    if (nearIndices.some((idx) => channel.test(boxes[idx].text))) continue;

    const relevantSet = new Set<number>();
    let hasMap = false;
    let hasPair = false;
    let titleCount = 0;
    let hasQuestClue = false;

    for (const idx of nearIndices) {
      const b = boxes[idx];
      const isTitle = title.test(b.text);
      const isCoord = coords.test(b.text);
      const mInfo = getMapMatchAt(idx);
      const isClue = questClue.test(b.text);
      if (isTitle) titleCount += 1;
      if (isCoord) hasPair = true;
      if (isClue) hasQuestClue = true;
      if (mInfo) {
        hasMap = true;
        relevantSet.add(idx);
        if (mInfo.partnerIdx >= 0) {
          relevantSet.add(mInfo.partnerIdx);
          if (coords.test(mInfo.text)) hasPair = true;
          if (questClue.test(mInfo.text)) hasQuestClue = true;
        }
      } else if (isTitle || isCoord || isClue) {
        relevantSet.add(idx);
      }
    }

    if (isTitleAnchor) {
      if (!hasMap && !hasPair) continue;
    } else if (mapAnchor) {
      const exclusiveKinds = ZHUAGUI_MAPS[mapAnchor.mapId].ghostKinds;
      const inMinimapCorner = anchor.left < width * 0.25 && anchor.top < height * 0.14;
      // 缺标题兜底：仅支持专属地图 + 坐标，且需带任务上下文或为非左上角小地图区域的专属大鬼图
      if (exclusiveKinds.length !== 1 || !hasPair) continue;
      if (!hasQuestClue && (exclusiveKinds[0] !== "big" || inMinimapCorner)) continue;
    }

    const relevant = [...relevantSet].map((idx) => boxes[idx]);
    if (relevant.length === 0) continue;

    const rank =
      (isTitleAnchor ? 4 : 0) +
      Number(hasMap) * 3 +
      Number(hasPair) * 2 +
      titleCount +
      Number(hasQuestClue);
    if (rank <= score) continue;
    const left = Math.max(0, Math.min(anchor.left, ...relevant.map((b) => b.left)) - line * 2);
    const top = Math.max(0, Math.min(anchor.top, ...relevant.map((b) => b.top)) - line * 2);
    const right = Math.min(width, Math.max(anchor.left + span, ...relevant.map((b) => b.right + line * 1.5)));
    const bottom = Math.min(height, Math.max(anchor.top + line * 10, ...relevant.map((b) => b.bottom + line * 3.5)));
    const rect = { x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height };
    if (validPanel(rect)) {
      score = rank;
      best = rect;
    }
  }
  return best;
}

async function scanStrip(
  img: HTMLImageElement,
  strip: PanelRect,
  maxW: number,
  maxH: number,
  recognize: (imgBase64: string) => Promise<OcrRegion[]>,
): Promise<PanelRect | null> {
  const sx = Math.max(0, Math.floor(img.naturalWidth * strip.x));
  const sy = Math.max(0, Math.floor(img.naturalHeight * strip.y));
  const sw = Math.max(32, Math.min(img.naturalWidth - sx, Math.floor(img.naturalWidth * strip.w)));
  const sh = Math.max(32, Math.min(img.naturalHeight - sy, Math.floor(img.naturalHeight * strip.h)));
  const scale = Math.min(1, maxW / sw, maxH / sh);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建任务栏定位画布");
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const boxes = await recognize(canvas.toDataURL("image/png").split(",")[1]);
  const local = locatePanel(boxes, canvas.width, canvas.height);
  if (!local) return null;
  const actualStrip: PanelRect = {
    x: sx / img.naturalWidth,
    y: sy / img.naturalHeight,
    w: sw / img.naturalWidth,
    h: sh / img.naturalHeight,
  };
  return mapStripRectToFull(actualStrip, local);
}

export async function scanPanel(img: HTMLImageElement, recognize: (imgBase64: string) => Promise<OcrRegion[]>) {
  // 1. 优先按 1:1 原分辨率扫描右侧常见任务追踪栏带，再扫左侧带，保留 12px 宋体清晰度
  for (const strip of PANEL_SCAN_STRIPS) {
    const found = await scanStrip(img, strip, img.naturalWidth, img.naturalHeight, recognize);
    if (found) return found;
  }
  // 2. 兜底全图扫描
  return scanStrip(img, { x: 0, y: 0, w: 1, h: 1 }, 1600, 1200, recognize);
}

export function comparable(tasks: ParsedGhostResult[]) {
  return tasks.length > 0 && tasks.every((t) => complete(t) && title.test(t.rawText) && !channel.test(t.rawText));
}

export function agrees(reply: string, local: ParsedGhostResult[]) {
  if (!comparable(local)) return false;
  try {
    const json = JSON.parse(reply.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    if (json.panelComplete !== true || !Array.isArray(json.tasks) || json.tasks.length !== local.length) return false;
    const tasks = parseAiCalibrationResponse(reply)?.tasks ?? [];
    return tasks.length === local.length && local.every((t) => tasks.some((a) => taskKey(a) === taskKey(t)));
  } catch {
    return false;
  }
}

type Entry = { key: string; rect: PanelRect; at: number };
function entries(): Entry[] {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey) ?? "[]");
    return Array.isArray(data)
      ? data.filter(
          (e) =>
            e &&
            typeof e.key === "string" &&
            validPanel(e.rect) &&
            Number.isFinite(e.at) &&
            e.at <= Date.now() &&
            Date.now() - e.at < expiry,
        )
      : [];
  } catch {
    return [];
  }
}

export function expandPanel(rect: PanelRect, padX = 0.08, padY = 0.11): PanelRect {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  let w = Math.min(0.65, rect.w + padX * 2);
  let h = Math.min(0.85, rect.h + padY * 2);
  // 面积超限时按原框中心等比缩放，避免裁掉右下角
  if (w * h > 0.45) {
    const k = Math.sqrt(0.44 / (w * h));
    w = Math.max(0.08, w * k);
    h = Math.max(0.08, h * k);
  }
  const candidate: PanelRect = {
    x: Math.max(0, Math.min(cx - w / 2, 1 - w)),
    y: Math.max(0, Math.min(cy - h / 2, 1 - h)),
    w,
    h,
  };
  return validPanel(candidate) ? candidate : rect;
}

export function parseAiLocateResponse(reply: string): PanelRect | null {
  try {
    const stripped = reply
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const json = JSON.parse(stripped.slice(start, end + 1)) as {
      found?: unknown;
      bbox?: unknown;
    };
    if (json.found !== true || !Array.isArray(json.bbox) || json.bbox.length !== 4) return null;
    const [x1, y1, x2, y2] = json.bbox.map(Number);
    if (![x1, y1, x2, y2].every(Number.isFinite) || x2 <= x1 || y2 <= y1) return null;
    const rect: PanelRect = {
      x: Math.max(0, x1),
      y: Math.max(0, y1),
      w: Math.min(1 - Math.max(0, x1), x2 - Math.max(0, x1)),
      h: Math.min(1 - Math.max(0, y1), y2 - Math.max(0, y1)),
    };
    return validPanel(rect) ? rect : null;
  } catch {
    return null;
  }
}

export function readPanelEntries(): { key: string; rect: PanelRect; at: number }[] {
  return entries();
}

export function readPanel(key: string) {
  return entries().find((e) => e.key === key)?.rect;
}

export function writePanel(key: string, rect?: PanelRect) {
  if (rect && !validPanel(rect)) return false;
  try {
    const rest = entries().filter((e) => e.key !== key);
    if (rect) rest.unshift({ key, rect, at: Date.now() });
    localStorage.setItem(cacheKey, JSON.stringify(rest.slice(0, 12)));
    return true;
  } catch {
    return false;
  }
}

export async function panelKey(source: string, img: HTMLImageElement) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const id = Array.from(new Uint8Array(bytes).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
  return id + ":" + img.naturalWidth + "x" + img.naturalHeight;
}

export class PanelSession {
  key = "";
  rect?: PanelRect;
  verified = false;
  /** 用户手动框选锁定的区域：禁用自动扩框与全图重扫 */
  locked = false;
  misses = 0;
  nextScan = 0;
  nextReview = 0;
  rescan = false;
  evidence?: PanelEvidence;
  generation = 0;

  begin(key: string, useCache: boolean) {
    this.generation++;
    this.key = key;
    this.rect = useCache ? readPanel(key) : undefined;
    this.verified = !!this.rect;
    this.locked = false;
    this.evidence = undefined;
    this.nextScan = 0;
    this.rescan = false;
    this.misses = 0;
  }

  observe(evidence: PanelEvidence, live: boolean) {
    const prev = this.evidence;
    this.evidence = evidence;
    const ok = comparable(evidence.tasks);
    this.misses = ok ? 0 : this.misses + 1;
    const same =
      prev &&
      prev.key === evidence.key &&
      sameRect(prev.rect, evidence.rect) &&
      prev.tasks.length === evidence.tasks.length &&
      evidence.tasks.every((t, i) => taskKey(t) === taskKey(prev.tasks[i]));
    if (!same || !ok) this.generation++;
    return ok && (!live || !!(same && comparable(prev.tasks)));
  }
}
