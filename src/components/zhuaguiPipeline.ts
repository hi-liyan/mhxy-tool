import type { OcrRegion } from "../storage";
import { isSameGhostInstance, ZHUAGUI_MAPS, type ActiveGhostTask, type GhostKind } from "./zhuaguiData";
import { signatureDiffRatio, type ParsedGhostResult } from "./zhuaguiOcr";

export const kinds = ["small", "big"] as const;

const DISMISSED_TTL_MS = 10 * 60 * 1000;

export function readRows(regions: OcrRegion[]) {
  const rows = new Map<number, OcrRegion[]>();
  for (const r of [...regions].sort((a, b) => a.row - b.row || a.bbox[0] - b.bbox[0])) {
    const row = rows.get(r.row) ?? [];
    row.push(r);
    rows.set(r.row, row);
  }
  return [...rows.values()]
    .map((row) =>
      row
        .map((r, i) => {
          const prev = row[i - 1];
          // 只在括号中的两组数字被独立检测且有明显间隔时补逗号。
          const split =
            prev &&
            /[（(]\d{1,3}$/.test(prev.text) &&
            /^\d{1,3}[）)]/.test(r.text) &&
            r.bbox[0] - prev.bbox[2] > (r.bbox[3] - r.bbox[1]) * 0.2;
          return (split ? "," : i ? " " : "") + r.text;
        })
        .join(""),
    )
    .join("\n");
}

export function complete(t: ParsedGhostResult) {
  return !!(
    t.kind &&
    t.mapId &&
    t.x !== null &&
    t.y !== null &&
    ZHUAGUI_MAPS[t.mapId].ghostKinds.includes(t.kind) &&
    t.confidence >= 0.72
  );
}

export function taskKey(t: Pick<ParsedGhostResult, "kind" | "mapId" | "x" | "y">) {
  return [t.kind, t.mapId, t.x, t.y].join("|");
}

// 同一截图的不同预处理结果只能作为一次观察，不能互相确认。
export function mergePasses(first: ParsedGhostResult[], second: ParsedGhostResult[]) {
  const result: ParsedGhostResult[] = [];
  for (const kind of kinds) {
    const a = first.find((t) => t.kind === kind);
    const b = second.find((t) => t.kind === kind);
    if (a && b && complete(a) && complete(b) && taskKey(a) !== taskKey(b)) {
      result.push({ ...a, confidence: 0 });
    } else {
      const best = a && complete(a) ? a : b ?? a;
      if (best) result.push(best);
    }
  }
  for (const t of [...first, ...second]) {
    if (!t.kind && !result.some((r) => r.mapId === t.mapId && r.x === t.x && r.y === t.y)) result.push(t);
  }
  return result;
}

export class TaskTracker {
  private pending = new Map<
    GhostKind,
    { key: string; nameKey: string; precision: "range" | "exact" | "unknown"; at: number }
  >();
  private stableSignature = "";
  private checkedAt = 0;
  private misses = 0;
  private lastScene = "";
  revision = 0;
  private attempts = 0;
  private resolved = false;
  /** 记录已抓任务的抑制时间戳与任务指纹，带 TTL 避免长期吞掉未来同坐标的新任务 */
  private dismissedMap = new Map<string, { at: number; round: number | null; ghostName: string }>();

  dismiss(key: string, now = Date.now(), meta?: { round?: number | null; ghostName?: string }) {
    this.dismissedMap.set(key, {
      at: now,
      round: meta?.round ?? null,
      ghostName: (meta?.ghostName ?? "").trim(),
    });
  }

  undismiss(key: string) {
    this.dismissedMap.delete(key);
  }

  isDismissed(
    key: string,
    now = Date.now(),
    incoming?: { round?: number | null; ghostName?: string },
  ) {
    const entry = this.dismissedMap.get(key);
    if (entry === undefined) return false;
    if (now - entry.at > DISMISSED_TTL_MS) {
      this.dismissedMap.delete(key);
      return false;
    }
    if (incoming) {
      const inRound = incoming.round ?? null;
      const inName = (incoming.ghostName ?? "").trim();
      if (entry.round !== null && inRound !== null && entry.round !== inRound) {
        this.dismissedMap.delete(key);
        return false;
      }
      if (entry.ghostName && inName && entry.ghostName !== inName) {
        this.dismissedMap.delete(key);
        return false;
      }
    }
    return true;
  }

  /** 兼容测试与调用方检查（自动过滤已过期 TTL 键） */
  get dismissed(): Set<string> {
    const now = Date.now();
    for (const [k, entry] of this.dismissedMap) {
      if (now - entry.at > DISMISSED_TTL_MS) this.dismissedMap.delete(k);
    }
    return new Set(this.dismissedMap.keys());
  }

  requestAi() {
    if (this.resolved || this.attempts >= 2) return false;
    this.attempts++;
    return true;
  }

  resolveAi() {
    this.resolved = true;
  }

  clearPending() {
    this.pending.clear();
    this.stableSignature = "";
    this.misses = 0;
  }

  delay = 1500;

  skip(signature: string, now: number) {
    return now - this.checkedAt < 3000 && signatureDiffRatio(this.stableSignature, signature) < 0.006;
  }

  observe(tasks: ParsedGhostResult[], signature: string, live: boolean, now: number) {
    // 清理过期抑制记录
    for (const [k, entry] of this.dismissedMap) {
      if (now - entry.at > DISMISSED_TTL_MS) this.dismissedMap.delete(k);
    }

    const scene =
      tasks
        .map((t) => (complete(t) ? `${taskKey(t)}#${t.ghostName ?? ""}#${t.coordPrecision ?? "unknown"}` : taskKey(t) + t.rawText))
        .join("/") || signature;
    if (scene !== this.lastScene) {
      this.lastScene = scene;
      this.revision++;
      this.attempts = 0;
      this.resolved = false;
    }
    let waiting = false;
    const ready: ParsedGhostResult[] = [];
    for (const kind of kinds) {
      const t = tasks.find((item) => item.kind === kind);
      const prev = this.pending.get(kind);
      this.pending.delete(kind);
      if (!t || !complete(t)) continue;
      const key = taskKey(t);
      const nameKey = (t.ghostName ?? "").trim();
      const precision = t.coordPrecision ?? "unknown";
      for (const old of [...this.dismissedMap.keys()]) {
        if (old.startsWith(kind + "|") && old !== key && prev?.key === key) this.dismissedMap.delete(old);
      }
      if (live) this.pending.set(kind, { key, nameKey, precision, at: now });
      if (this.isDismissed(key, now, { round: t.round, ghostName: t.ghostName })) continue;
      const sameKeyAndWindow = prev?.key === key && now - prev.at < 6000;
      const nameConfirmed = prev ? prev.nameKey === nameKey : false;
      const precisionConfirmed = prev ? prev.precision === precision : false;
      if (!live || (sameKeyAndWindow && nameConfirmed && precisionConfirmed)) ready.push(t);
      else waiting = true;
    }
    const missing = !tasks.length || tasks.some((t) => !complete(t));
    this.misses = missing ? this.misses + 1 : 0;
    this.checkedAt = now;
    this.stableSignature = live && !missing && !waiting ? signature : "";
    this.delay = waiting ? 350 : missing ? [350, 700, 1400][this.misses - 1] ?? 3000 : 1500;
    return { ready, waiting, retryAi: !live || this.misses >= 2 || (!missing && !waiting) };
  }
}

export const AUTO_SETTLE_MIN_VANISH_ALIVE_MS = 10_000;
export const AUTO_SETTLE_MIN_REPLACE_ALIVE_MS = 15_000;
export const AUTO_SETTLE_VANISH_FRAMES = 3;
export const AUTO_SETTLE_VANISH_MS = 3_500;
export const AUTO_SETTLE_MAX_GAP_MS = 8_000;

export function shouldSettleOnReplace(
  prev: ActiveGhostTask | null,
  incoming: Pick<ParsedGhostResult, "mapId" | "x" | "y" | "round" | "ghostTitle" | "ghostName">,
  now = Date.now(),
): boolean {
  if (!prev || !incoming.mapId || incoming.x === null || incoming.y === null) return false;
  if (
    isSameGhostInstance(prev, {
      mapId: incoming.mapId,
      x: incoming.x,
      y: incoming.y,
      round: incoming.round,
      ghostTitle: incoming.ghostTitle,
      ghostName: incoming.ghostName,
    })
  ) {
    return false;
  }
  if (now - prev.acceptedAt < AUTO_SETTLE_MIN_REPLACE_ALIVE_MS) return false;
  if (prev.round !== null && incoming.round !== null) {
    return incoming.round === prev.round + 1 || (prev.round === 10 && incoming.round === 1);
  }
  if (prev.round !== null && incoming.round === null) {
    return false;
  }
  return true;
}

/**
 * 判断替身任务时是否具备“连续同源递增完成”的确认依据：
 * 必须处于连续实时采集、来源/epoch 与旧任务完全一致（防止切窗第 2 帧或重连把旧任务误判完成），且环数顺延。
 */
export function isConfirmedAutoReplace(
  prev: ActiveGhostTask | null,
  incoming: Pick<ParsedGhostResult, "mapId" | "x" | "y" | "round" | "ghostTitle" | "ghostName">,
  now = Date.now(),
  capture?: { fromLive?: boolean; sourceChanged?: boolean; captureToken?: string },
): boolean {
  if (!shouldSettleOnReplace(prev, incoming, now)) return false;
  if (!capture?.fromLive || capture.sourceChanged || !capture.captureToken) return false;
  if (!prev?.captureToken || prev.captureToken !== capture.captureToken) return false;
  if (prev.round === null || incoming.round === null) return false;
  return incoming.round === prev.round + 1 || (prev.round === 10 && incoming.round === 1);
}

export class AutoSettleTracker {
  private missing = new Map<GhostKind, { key: string; streak: number; firstAt: number; lastAt: number }>();

  reset(kind?: GhostKind) {
    if (kind) this.missing.delete(kind);
    else this.missing.clear();
  }

  observe(opts: {
    activeSmall: ActiveGhostTask | null;
    activeBig: ActiveGhostTask | null;
    parsedTasks: ParsedGhostResult[];
    panelVisible: boolean;
    fromLive: boolean;
    now: number;
  }): GhostKind[] {
    if (!opts.fromLive) return [];
    // 任务栏被遮挡或无法确认时重置缺失计数，避免遮挡前后的漏读拼凑触发误结算
    if (!opts.panelVisible) {
      this.missing.clear();
      return [];
    }
    const activeByKind: Record<GhostKind, ActiveGhostTask | null> = {
      small: opts.activeSmall,
      big: opts.activeBig,
    };
    const settled: GhostKind[] = [];
    for (const kind of kinds) {
      const active = activeByKind[kind];
      if (!active) {
        this.missing.delete(kind);
        continue;
      }
      const stillPresent = opts.parsedTasks.some((t) => t.kind === kind);
      if (stillPresent) {
        this.missing.delete(kind);
        continue;
      }
      if (opts.now - active.acceptedAt < AUTO_SETTLE_MIN_VANISH_ALIVE_MS) {
        this.missing.delete(kind);
        continue;
      }

      const instanceKey = `${active.kind}|${active.mapId}|${active.x}|${active.y}|${active.acceptedAt}`;
      const cur = this.missing.get(kind);
      const gapExceeded = cur ? opts.now - cur.lastAt > AUTO_SETTLE_MAX_GAP_MS : false;
      const resetStreak = !cur || cur.key !== instanceKey || gapExceeded;
      const streak = resetStreak ? 1 : cur.streak + 1;
      const firstAt = resetStreak ? opts.now : cur.firstAt;
      this.missing.set(kind, { key: instanceKey, streak, firstAt, lastAt: opts.now });
      if (streak >= AUTO_SETTLE_VANISH_FRAMES && opts.now - firstAt >= AUTO_SETTLE_VANISH_MS) {
        this.missing.delete(kind);
        settled.push(kind);
      }
    }
    return settled;
  }
}
