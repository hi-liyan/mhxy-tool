import type { ActiveXiangyaoTask } from "./xiangyaoData";
import type { ParsedXiangyaoResult } from "./xiangyaoOcr";

export const XIANGYAO_MANUAL_DISMISS_TTL_MS = 45 * 1000;
export const XIANGYAO_QIAOZHI_STAGE2_WINDOW_MS = 5 * 60 * 1000;
export const XIANGYAO_RELOCATE_WINDOW_MS = 3 * 60 * 1000;

const PANEL_CHAT_NOISE_RE = /世界频道|当前频道|队伍频道|帮派频道|系统消息|[【\[](?:当前|队伍|帮派|传闻|世界|好友|私聊)[】\]]/;
const PANEL_ANCHOR_RE =
  /任务追踪|当前任务|降妖伏魔|降妖|镇妖|鬼谷道士|巧智魔|迷幻妖|怯弱妖|梦魇魔|捉鬼|抓鬼|鬼王|钟馗|师门|副本|神器|秘境|日常|活动|可接任务|任务列表/;

export function isXiangyaoTaskComplete(t: ParsedXiangyaoResult | null): boolean {
  if (!t || !t.hasAnchor || !t.mapId || t.confidence < 0.7) return false;
  // 有完整坐标，或实际任务栏无坐标但已明确「地图 + 妖魔类型」（如「去朱紫国找迷幻妖。」）
  return (t.x !== null && t.y !== null) || t.monsterId !== "unknown";
}

export function xiangyaoTaskKey(t: Pick<ParsedXiangyaoResult, "monsterId" | "mapId" | "x" | "y">): string {
  return [t.monsterId, t.mapId ?? "", t.x ?? "", t.y ?? ""].join("|");
}

/**
 * 同一张图两次预处理结果只能算一次观察；
 * 若两次都解析完整但地点不一致，置信度清零并丢弃本帧。
 */
export function mergeXiangyaoPasses(
  first: ParsedXiangyaoResult | null,
  second: ParsedXiangyaoResult | null,
): ParsedXiangyaoResult | null {
  if (!first) return second;
  if (!second) return first;
  const firstOk = isXiangyaoTaskComplete(first);
  const secondOk = isXiangyaoTaskComplete(second);
  if (firstOk && secondOk) {
    const firstHasCoord = first.x !== null && first.y !== null;
    const secondHasCoord = second.x !== null && second.y !== null;
    if (first.mapId === second.mapId && firstHasCoord !== secondHasCoord) {
      return firstHasCoord ? first : second;
    }
    if (first.mapId !== second.mapId || first.x !== second.x || first.y !== second.y) {
      // 若两通均高置信度且地点冲突则丢弃；若仅有一通较高置信则保留，避免黄字增强噪点一票否决
      if (first.confidence >= 0.85 && second.confidence >= 0.85) {
        return { ...first, confidence: 0 };
      }
      if (Math.abs(first.confidence - second.confidence) >= 0.1) {
        return first.confidence > second.confidence ? first : second;
      }
      return { ...first, confidence: 0 };
    }
    return first.confidence >= second.confidence ? first : second;
  }
  if (firstOk) return first;
  if (secondOk) return second;
  return first.confidence >= second.confidence ? first : second;
}

export function isXiangyaoPanelVisible(opts: {
  highConfText: string;
  parsed: ParsedXiangyaoResult | null;
  hasPanelBounds: boolean;
}): boolean {
  const trimmed = opts.highConfText.trim();
  if (PANEL_CHAT_NOISE_RE.test(trimmed)) return false;
  if (isXiangyaoTaskComplete(opts.parsed)) return true;
  if (!opts.hasPanelBounds || !trimmed) return false;
  return PANEL_ANCHOR_RE.test(trimmed);
}

export function coordDistance(ax: number | null, ay: number | null, bx: number | null, by: number | null): number {
  if (ax === null || ay === null || bx === null || by === null) return Infinity;
  return Math.hypot(ax - bx, ay - by);
}

export type XiangyaoTrackOutcome =
  | { type: "noop"; reason: "panel_hidden" | "dismissed" | "awaiting_confirm" | "unchanged" | "low_conf" | "vanish_pending" }
  | { type: "activated"; task: ActiveXiangyaoTask }
  | { type: "stage2"; task: ActiveXiangyaoTask }
  | { type: "relocated"; task: ActiveXiangyaoTask }
  | { type: "replaced"; settled: ActiveXiangyaoTask; settledMode: "auto_replaced"; next: ActiveXiangyaoTask }
  | { type: "vanished"; settled: ActiveXiangyaoTask; settledMode: "auto_vanished" };

function buildActiveTask(parsed: ParsedXiangyaoResult, now: number, prev?: ActiveXiangyaoTask): ActiveXiangyaoTask {
  return {
    id: prev?.id ?? `xy-${now}-${Math.random().toString(36).slice(2, 7)}`,
    monsterId: parsed.monsterId,
    actionKind: parsed.actionKind,
    mapId: parsed.mapId,
    rawMapName: parsed.rawMapName,
    x: parsed.x,
    y: parsed.y,
    stage: parsed.stageHint ?? prev?.stage ?? 1,
    relocateCount: prev?.relocateCount ?? 0,
    rawText: parsed.rawText,
    confidence: parsed.confidence,
    acceptedAt: prev?.acceptedAt ?? now,
    updatedAt: now,
    source: "ocr",
  };
}

/**
 * 降妖伏魔全场景状态机：
 * - 进战斗/遮挡/黑屏：严格冻结，绝不误结算；
 * - 连续 2 帧一致才确认新任务或切换；
 * - 巧智魔阶段 1→2 晋升，绝不提前结算；
 * - 迷幻妖/怯弱妖同图坐标移位原地更新并累加 relocateCount；
 * - 手动完成后 45s TTL 防回弹。
 */
export class XiangyaoTracker {
  private pendingKey: string | null = null;
  private pendingCount = 0;
  private vanishCount = 0;
  private dismissed = new Map<string, number>();

  dismiss(key: string, now = Date.now(), ttlMs = XIANGYAO_MANUAL_DISMISS_TTL_MS) {
    this.dismissed.set(key, now + ttlMs);
    this.pendingKey = null;
    this.pendingCount = 0;
  }

  private isDismissed(key: string, now: number): boolean {
    const exp = this.dismissed.get(key);
    if (exp === undefined) return false;
    if (now > exp) {
      this.dismissed.delete(key);
      return false;
    }
    return true;
  }

  /** 存在待确认（第 1/2 帧）或待消失（第 1~2/3 帧）状态时，调用方必须跳过静态帧 diff 节流 */
  get hasPendingState(): boolean {
    return this.pendingCount > 0 || this.vanishCount > 0;
  }

  reset() {
    this.pendingKey = null;
    this.pendingCount = 0;
    this.vanishCount = 0;
  }

  observe(opts: {
    current: ActiveXiangyaoTask | null;
    parsed: ParsedXiangyaoResult | null;
    panelVisible: boolean;
    now?: number;
  }): XiangyaoTrackOutcome {
    const now = opts.now ?? Date.now();
    const { current, parsed, panelVisible } = opts;

    // 1. 任务栏不可见（进战斗、切图、遮挡、黑屏）→ 严格冻结
    if (!panelVisible) {
      this.pendingKey = null;
      this.pendingCount = 0;
      this.vanishCount = 0;
      return { type: "noop", reason: "panel_hidden" };
    }

    // 2. 任务栏可见，但未识别到降妖任务 → 连续 3 次确认消失才结算
    if (!parsed || !parsed.hasAnchor) {
      this.pendingKey = null;
      this.pendingCount = 0;
      if (!current) return { type: "noop", reason: "unchanged" };
      this.vanishCount += 1;
      if (this.vanishCount < 3) return { type: "noop", reason: "vanish_pending" };
      this.vanishCount = 0;
      return { type: "vanished", settled: current, settledMode: "auto_vanished" };
    }

    // 有锚点，重置消失计数
    this.vanishCount = 0;

    if (!isXiangyaoTaskComplete(parsed)) {
      this.pendingKey = null;
      this.pendingCount = 0;
      return { type: "noop", reason: "low_conf" };
    }

    const key = xiangyaoTaskKey(parsed);
    if (this.isDismissed(key, now)) {
      return { type: "noop", reason: "dismissed" };
    }

    // 3. 与当前任务完全一致 → 无需变更（允许动作徽章/怪型或坐标从缺失补全）
    if (current && current.mapId === parsed.mapId && current.x === parsed.x && current.y === parsed.y) {
      this.pendingKey = null;
      this.pendingCount = 0;
      if (
        (current.monsterId === "unknown" && parsed.monsterId !== "unknown") ||
        (current.actionKind === "direct_battle" && parsed.actionKind !== "direct_battle")
      ) {
        return {
          type: "relocated",
          task: {
            ...current,
            monsterId: parsed.monsterId !== "unknown" ? parsed.monsterId : current.monsterId,
            actionKind:
              parsed.actionKind !== "direct_battle" && current.stage !== 2 ? parsed.actionKind : current.actionKind,
            updatedAt: now,
            rawText: parsed.rawText,
            confidence: parsed.confidence,
          },
        };
      }
      return { type: "noop", reason: "unchanged" };
    }

    // 同图同怪从「无坐标」补充到「有坐标」时原地更新，不误结算为新环
    if (
      current &&
      current.mapId === parsed.mapId &&
      current.monsterId === parsed.monsterId &&
      current.monsterId !== "unknown" &&
      (current.x === null || current.y === null) &&
      parsed.x !== null &&
      parsed.y !== null
    ) {
      this.pendingKey = null;
      this.pendingCount = 0;
      return {
        type: "relocated",
        task: {
          ...current,
          x: parsed.x,
          y: parsed.y,
          actionKind: parsed.actionKind !== "direct_battle" ? parsed.actionKind : current.actionKind,
          updatedAt: now,
          rawText: parsed.rawText,
          confidence: parsed.confidence,
        },
      };
    }

    // 鼠标移开悬停提示后，若 OCR 退回「同图同怪无坐标」，保留已捕获到的悬停坐标不丢失红点
    if (
      current &&
      current.mapId === parsed.mapId &&
      current.monsterId === parsed.monsterId &&
      current.monsterId !== "unknown" &&
      current.x !== null &&
      current.y !== null &&
      (parsed.x === null || parsed.y === null)
    ) {
      this.pendingKey = null;
      this.pendingCount = 0;
      return { type: "noop", reason: "unchanged" };
    }

    // 4. 新候选连续 2 帧确认防抖
    if (this.pendingKey === key) {
      this.pendingCount += 1;
    } else {
      this.pendingKey = key;
      this.pendingCount = 1;
    }
    if (this.pendingCount < 2) {
      return { type: "noop", reason: "awaiting_confirm" };
    }
    this.pendingKey = null;
    this.pendingCount = 0;

    // 5. 当前无任务 → 激活
    if (!current) {
      return { type: "activated", task: buildActiveTask(parsed, now) };
    }

    const dist = current.mapId === parsed.mapId ? coordDistance(current.x, current.y, parsed.x, parsed.y) : Infinity;

    // 6. 巧智魔阶段 1 → 阶段 2（5 分钟内同为巧智魔且坐标变化/跨图）
    if (
      current.monsterId === "qiaozhi" &&
      parsed.monsterId === "qiaozhi" &&
      current.stage === 1 &&
      now - current.acceptedAt <= XIANGYAO_QIAOZHI_STAGE2_WINDOW_MS &&
      (current.mapId !== parsed.mapId || dist > 15)
    ) {
      const next: ActiveXiangyaoTask = {
        ...buildActiveTask(parsed, now, current),
        stage: 2,
        actionKind: "qiaozhi_stage2",
        relocateCount: current.relocateCount + 1,
      };
      return { type: "stage2", task: next };
    }

    // 7. 迷幻妖/怯弱妖逃跑或传送导致的同图移位（3 分钟内）
    if (
      (current.monsterId === "mihuan" || current.monsterId === "qieruo") &&
      current.monsterId === parsed.monsterId &&
      current.mapId === parsed.mapId &&
      now - current.acceptedAt <= XIANGYAO_RELOCATE_WINDOW_MS &&
      dist > 3
    ) {
      const next: ActiveXiangyaoTask = {
        ...buildActiveTask(parsed, now, current),
        relocateCount: current.relocateCount + 1,
      };
      return { type: "relocated", task: next };
    }

    // 8. 切换到了新环 → 自动结算上一环并激活新环
    return {
      type: "replaced",
      settled: current,
      settledMode: "auto_replaced",
      next: buildActiveTask(parsed, now),
    };
  }
}
