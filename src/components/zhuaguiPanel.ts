import type { OcrRegion } from "../storage";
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

const title = /钟馗|捉鬼|抓鬼|黑无常|鬼王|轮回司|小鬼任务|大鬼任务|小鬼|大鬼/;
const channel = /世界|当前频道|队伍频道|系统消息|[【\[](?:当前|队伍|帮派|传闻|好友|私聊)[】\]]/;
const coords = /\d{1,3}\s*[,，.·]\s*\d{1,3}/;
const cacheKey = "xuanzhi-zhuagui-panel-v1";
const expiry = 30 * 86400000;

export function validPanel(r: PanelRect | undefined): r is PanelRect {
  return (
    !!r &&
    [r.x, r.y, r.w, r.h].every(Number.isFinite) &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.w >= 0.08 &&
    r.w <= 0.65 &&
    r.h >= 0.08 &&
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

// 全画面只在本机处理。围绕任务标题寻找同列地图和坐标，避免把聊天区合并进来。
export function locatePanel(regions: OcrRegion[], width: number, height: number): PanelRect | null {
  const boxes = regions
    .filter((r) => r.confidence >= 0.5 && r.bbox.every(Number.isFinite))
    .map((r) => ({
      text: r.text.normalize("NFKC").replace(/\s/g, ""),
      left: r.bbox[0],
      top: r.bbox[1],
      right: r.bbox[2],
      bottom: r.bbox[3],
    }));
  let best: PanelRect | null = null;
  let score = 0;
  for (const anchor of boxes) {
    if (!title.test(anchor.text) || channel.test(anchor.text)) continue;
    const line = Math.max(10, anchor.bottom - anchor.top);
    const span = Math.min(width * 0.39, line * 19);
    const near = boxes.filter(
      (b) =>
        b.left >= anchor.left - 3 * line &&
        b.left < anchor.left + span &&
        b.top >= anchor.top - line * 6 &&
        b.top <= anchor.top + line * 20,
    );
    const relevant = near.filter(
      (b) => title.test(b.text) || coords.test(b.text) || matchMapNameInText(b.text, true) !== null,
    );
    const map = relevant.some((b) => matchMapNameInText(b.text, true) !== null);
    const pair = relevant.some((b) => coords.test(b.text));
    if (!map && !pair) continue;
    const rank = Number(map) * 3 + Number(pair) * 2 + relevant.filter((b) => title.test(b.text)).length;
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

export async function scanPanel(img: HTMLImageElement, recognize: (imgBase64: string) => Promise<OcrRegion[]>) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1600 / img.naturalWidth, 1200 / img.naturalHeight);
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建任务栏定位画布");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const boxes = await recognize(canvas.toDataURL("image/png").split(",")[1]);
  return locatePanel(boxes, canvas.width, canvas.height);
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
