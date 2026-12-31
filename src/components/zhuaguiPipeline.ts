import type { OcrRegion } from "../storage";
import { GHOST_OFFSET_RADIUS, isSameGhostInstance, ZHUAGUI_MAPS, type ActiveGhostTask, type GhostKind } from "./zhuaguiData";
import { signatureDiffRatio, type ParsedGhostResult } from "./zhuaguiOcr";

export const kinds = ["small", "big"] as const;

/** 仅用于手动「已抓 ✓」的短时防重现抑制（45 秒） */
export const MANUAL_DISMISSED_TTL_MS = 45 * 1000;

const PANEL_CHAT_NOISE_RE = /世界频道|当前频道|队伍频道|系统消息|[【\[](?:当前|队伍|帮派|传闻|世界|好友|私聊)[】\]]/;
const PANEL_POSITIVE_ANCHOR_RE =
  /任务追踪|当前任务|捉鬼|抓鬼|鬼王|钟馗|黑无常|师门|副本|神器|秘境|日常|活动|剧情|支线|主线|可接任务|任务列表|帮派任务|宝图|千年厉鬼|轮回司/;

/**
 * 严格判定任务追踪栏是否真正处于可见状态：
 * 必须无聊天噪点，且观测到至少一条完整抓鬼任务或任务追踪栏正面锚点文字。
 * 进战斗/空白/遮挡/黑屏一律返回 false，冻结当前任务绝不误结算。
 */
export function isTaskPanelVisible(opts: {
  usedLocalOcr: boolean;
  highConfText: string;
  parsedTasks: ParsedGhostResult[];
  hasPanelBounds: boolean;
}): boolean {
  if (!opts.usedLocalOcr) return false;
  const trimmed = opts.highConfText.trim();
  if (PANEL_CHAT_NOISE_RE.test(trimmed)) return false;
  if (opts.parsedTasks.some(complete)) return true;
  if (!opts.hasPanelBounds || !trimmed) return false;
  return PANEL_POSITIVE_ANCHOR_RE.test(trimmed);
}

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

function candidateRank(t: ParsedGhostResult | undefined): number {
  if (!t) return -1;
  if (complete(t)) return 100 + t.confidence;
  return (t.mapId ? 20 : 0) + (t.x !== null && t.y !== null ? 10 : 0) + t.confidence;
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
      const best = candidateRank(a) >= candidateRank(b) ? a : b;
      if (best) result.push(best);
    }
  }
  for (const t of [...first, ...second]) {
    if (!t.kind && !result.some((r) => r.mapId === t.mapId && r.x === t.x && r.y === t.y)) result.push(t);
  }
  return result;
}

export class TaskTracker {
  private pending = new Map<GhostKind, { key: string; round: number | null; at: number }>();
  private stableSignature = "";
  private checkedAt = 0;
  private misses = 0;
  private lastScene = "";
  revision = 0;
  private attempts = 0;
  private resolved = false;
  /** 记录手动已抓或短时消息冷却的时间戳与任务指纹，默认 45 秒 */
  private dismissedMap = new Map<string, { at: number; ttlMs: number; round: number | null; ghostName: string }>();

  dismiss(
    key: string,
    now = Date.now(),
    meta?: { round?: number | null; ghostName?: string; ttlMs?: number },
  ) {
    this.dismissedMap.set(key, {
      at: now,
      ttlMs: meta?.ttlMs ?? MANUAL_DISMISSED_TTL_MS,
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
    if (now - entry.at > entry.ttlMs) {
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
      if (now - entry.at > entry.ttlMs) this.dismissedMap.delete(k);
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
      if (now - entry.at > entry.ttlMs) this.dismissedMap.delete(k);
    }

    const scene =
      tasks
        .map((t) => (complete(t) ? `${taskKey(t)}#${t.ghostName ?? ""}` : taskKey(t) + t.rawText))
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
      // 地图或坐标发生变化时立即解除同类型旧抑制
      for (const old of [...this.dismissedMap.keys()]) {
        if (old.startsWith(kind + "|") && old !== key) this.dismissedMap.delete(old);
      }
      if (live) this.pending.set(kind, { key, round: t.round, at: now });
      if (this.isDismissed(key, now, { round: t.round, ghostName: t.ghostName })) continue;
      // 允许环数缺失时补齐（null -> 3），但双帧均有环数且不一致（8 -> 9）时必须等待复核，防单帧环数误读误结算
      const roundConflict = prev?.round !== null && prev?.round !== undefined && t.round !== null && prev.round !== t.round;
      const sameKeyAndWindow = prev?.key === key && !roundConflict && now - prev.at < 6000;
      if (!live || sameKeyAndWindow) ready.push(t);
      else waiting = true;
    }
    const missing = !tasks.length || tasks.some((t) => !complete(t));
    this.misses = missing ? this.misses + 1 : 0;
    this.checkedAt = now;
    this.stableSignature = live && !missing && !waiting ? signature : "";
    this.delay = waiting ? 150 : missing ? [350, 700, 1400][this.misses - 1] ?? 3000 : 1500;
    return { ready, waiting, retryAi: !live || this.misses >= 2 || (!missing && !waiting) };
  }
}

export const AUTO_SETTLE_MIN_VANISH_ALIVE_MS = 8_000;
export const AUTO_SETTLE_MIN_REPLACE_ALIVE_MS = 10_000;
export const AUTO_SETTLE_VANISH_FRAMES = 3;
export const AUTO_SETTLE_VANISH_MS = 2_500;
export const AUTO_SETTLE_MAX_GAP_MS = 8_000;
export const AUTO_SETTLE_HIDE_CONFIRM_MIN_MS = 4_000;
export const AUTO_SETTLE_HIDE_CONFIRM_WINDOW_MS = 20_000;
export const AUTO_SETTLE_REWARD_WINDOW_MS = 15_000;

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

  const mapOrCoordChanged =
    prev.mapId !== incoming.mapId ||
    Math.abs(incoming.x - prev.initialX) > GHOST_OFFSET_RADIUS ||
    Math.abs(incoming.y - prev.initialY) > GHOST_OFFSET_RADIUS;

  if (prev.round !== null && incoming.round !== null) {
    const roundWrapped = prev.round === 10 && incoming.round === 1;
    const roundRegressed = incoming.round < prev.round && !roundWrapped;
    if (roundRegressed) return false;
    const roundAdvanced = incoming.round > prev.round || roundWrapped;
    return roundAdvanced || mapOrCoordChanged;
  }
  // 环数缺失时，必须地图或超出 ±50 范围的坐标发生明确变化才触发替换（避免同名号抖动误触发）
  return mapOrCoordChanged;
}

/**
 * 判断替身任务时是否具备“连续同源替换完成”的确认依据：
 * 必须处于连续实时采集、来源/epoch 与旧任务一致（防止切窗第 2 帧或重连把旧任务误判完成），
 * 且满足新地图/超出 ±50 新坐标且环数未倒退。
 */
export function isConfirmedAutoReplace(
  prev: ActiveGhostTask | null,
  incoming: Pick<ParsedGhostResult, "mapId" | "x" | "y" | "round" | "ghostTitle" | "ghostName">,
  now = Date.now(),
  capture?: { fromLive?: boolean; sourceChanged?: boolean; captureToken?: string },
): boolean {
  if (!shouldSettleOnReplace(prev, incoming, now)) return false;
  if (!capture?.fromLive || capture.sourceChanged) return false;
  // 若两边均存在 captureToken 且不一致，仍须防止切窗口/重开瞬间的误确认；仅一方缺失时放宽
  if (prev?.captureToken && capture.captureToken && prev.captureToken !== capture.captureToken) {
    return false;
  }
  return true;
}

export interface AutoSettleObservation {
  kind: GhostKind;
  confirmed: boolean;
}

export class AutoSettleTracker {
  private missing = new Map<GhostKind, { key: string; streak: number; firstAt: number; lastAt: number }>();
  private hiddenSinceAt: number | null = null;
  private sawCombatDuringHide = false;
  private recentHideRecoveredAt: number | null = null;

  reset(kind?: GhostKind) {
    if (kind) {
      this.missing.delete(kind);
    } else {
      this.missing.clear();
      this.hiddenSinceAt = null;
      this.sawCombatDuringHide = false;
      this.recentHideRecoveredAt = null;
    }
  }

  observeDetailed(opts: {
    activeSmall: ActiveGhostTask | null;
    activeBig: ActiveGhostTask | null;
    parsedTasks: ParsedGhostResult[];
    panelVisible: boolean;
    manualLocked?: boolean;
    fromLive: boolean;
    now: number;
    pendingRewardAt?: number | null;
    sawCombat?: boolean;
    hadCombatRecently?: boolean;
  }): AutoSettleObservation[] {
    if (!opts.fromLive) return [];
    const hadPendingReward =
      opts.pendingRewardAt !== undefined &&
      opts.pendingRewardAt !== null &&
      opts.now - opts.pendingRewardAt <= AUTO_SETTLE_REWARD_WINDOW_MS;
    const hasPostCombatOrRewardEvidence =
      !opts.sawCombat &&
      (hadPendingReward ||
        Boolean(opts.hadCombatRecently) ||
        (this.hiddenSinceAt !== null &&
          this.sawCombatDuringHide &&
          opts.now - this.hiddenSinceAt >= AUTO_SETTLE_HIDE_CONFIRM_MIN_MS));
    // 手动锁定区域下，仅在非战斗且刚经历战斗隐藏或命中奖励提示时，才将读空视为任务栏已清空
    const effectiveVisible =
      opts.panelVisible || Boolean(opts.manualLocked && hasPostCombatOrRewardEvidence);
    if (!effectiveVisible) {
      if (this.hiddenSinceAt === null && (opts.activeSmall || opts.activeBig)) {
        this.hiddenSinceAt = opts.now;
        this.sawCombatDuringHide = Boolean(opts.sawCombat);
      } else if (opts.sawCombat) {
        this.sawCombatDuringHide = true;
      }
      this.missing.clear();
      return [];
    }
    if (this.hiddenSinceAt !== null) {
      const hideLongEnough = opts.now - this.hiddenSinceAt >= AUTO_SETTLE_HIDE_CONFIRM_MIN_MS;
      const combatConfirmed = this.sawCombatDuringHide || Boolean(opts.sawCombat || opts.hadCombatRecently);
      if (hideLongEnough && combatConfirmed) {
        this.recentHideRecoveredAt = opts.now;
      }
      this.hiddenSinceAt = null;
      this.sawCombatDuringHide = false;
    }
    const activeByKind: Record<GhostKind, ActiveGhostTask | null> = {
      small: opts.activeSmall,
      big: opts.activeBig,
    };
    const settled: AutoSettleObservation[] = [];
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
        const hadHideCycle =
          this.recentHideRecoveredAt !== null &&
          opts.now - this.recentHideRecoveredAt <= AUTO_SETTLE_HIDE_CONFIRM_WINDOW_MS;
        settled.push({
          kind,
          confirmed: hadHideCycle || hadPendingReward || Boolean(opts.manualLocked && opts.hadCombatRecently),
        });
      }
    }
    return settled;
  }

  observe(opts: {
    activeSmall: ActiveGhostTask | null;
    activeBig: ActiveGhostTask | null;
    parsedTasks: ParsedGhostResult[];
    panelVisible: boolean;
    fromLive: boolean;
    now: number;
    pendingRewardAt?: number | null;
    sawCombat?: boolean;
    hadCombatRecently?: boolean;
  }): GhostKind[] {
    return this.observeDetailed(opts).map((item) => item.kind);
  }
}
