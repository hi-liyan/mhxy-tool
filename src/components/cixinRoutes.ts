import { BOARD_CELL_DATA, type MapId } from "./cixinData";

export type RouteKind = "flag" | "fly" | "same_map" | "portal";

export interface RoutePrefsLike {
  hasWestFlags: boolean;
}

export interface RouteLocationLike {
  mapId: MapId;
  x?: number;
  y?: number;
}

export interface MapRouteDef {
  id: string;
  label: string;
  shortLabel: string;
  kind: Exclude<RouteKind, "same_map">;
  /** 进入目标地图后的落点坐标（导标旗直达可留空） */
  entryX?: number;
  entryY?: number;
  /** 传送/过图基准耗时（秒） */
  baseSec: number;
  /** 仅在勾选「有西梁/宝象旗」时启用 */
  requiresWestFlag?: boolean;
  /** 仅在未勾选「有西梁/宝象旗」时启用 */
  onlyWithoutWestFlag?: boolean;
}

export interface ResolvedRoute {
  label: string;
  shortLabel: string;
  kind: RouteKind;
  entryX?: number;
  entryY?: number;
  dist: number;
  estSeconds: number;
}

const WALK_SEC_PER_UNIT = 0.085;

/**
 * 12 张相关地图的真实到达路线表（按游戏常见效率走法整理）。
 * 坐标系与 cixinData.ts 保持一致：左下角为 (0, 0)。
 */
export const MAP_ROUTES: Record<MapId, readonly MapRouteDef[]> = {
  zz: [
    { id: "zz-flag", label: "朱紫国导标旗直达", shortLabel: "朱紫旗直达", kind: "flag", baseSec: 2.5 },
  ],
  al: [
    { id: "al-flag", label: "傲来国导标旗直达", shortLabel: "傲来旗直达", kind: "flag", baseSec: 3.0 },
  ],
  cs: [
    { id: "cs-flag", label: "长寿村导标旗直达", shortLabel: "长寿旗直达", kind: "flag", baseSec: 3.0 },
  ],
  xl: [
    {
      id: "xl-flag",
      label: "西梁女国导标旗直达",
      shortLabel: "西梁旗直达",
      kind: "flag",
      baseSec: 3.5,
      requiresWestFlag: true,
    },
    {
      id: "xl-from-zz",
      label: "朱紫旗 → 境外 → 西梁入口",
      shortLabel: "朱紫→境外→西梁",
      kind: "portal",
      entryX: 148,
      entryY: 66,
      baseSec: 10.0,
      onlyWithoutWestFlag: true,
    },
  ],
  bx: [
    {
      id: "bx-flag",
      label: "宝象国导标旗直达",
      shortLabel: "宝象旗直达",
      kind: "flag",
      baseSec: 3.5,
      requiresWestFlag: true,
    },
    {
      id: "bx-from-portal",
      label: "朱紫/碗子山 → 宝象东门",
      shortLabel: "碗子山→宝象",
      kind: "portal",
      entryX: 146,
      entryY: 54,
      baseSec: 10.0,
      onlyWithoutWestFlag: true,
    },
  ],
  jy: [
    {
      id: "jy-fly",
      label: "建邺飞行符 (63,115)",
      shortLabel: "建邺飞行符",
      kind: "fly",
      entryX: 63,
      entryY: 115,
      baseSec: 3.0,
    },
    {
      id: "jy-from-al",
      label: "傲来旗 → 东海湾 → 建邺东门",
      shortLabel: "傲来→东海→建邺东",
      kind: "portal",
      entryX: 274,
      entryY: 54,
      baseSec: 8.0,
    },
    {
      id: "jy-from-ca",
      label: "长安东门 → 江南野外 → 建邺",
      shortLabel: "长安→野外→建邺",
      kind: "portal",
      entryX: 18,
      entryY: 128,
      baseSec: 10.0,
    },
  ],
  jnyw: [
    {
      id: "jnyw-from-ca",
      label: "长安东门 → 江南野外",
      shortLabel: "长安东门",
      kind: "portal",
      entryX: 18,
      entryY: 108,
      baseSec: 5.0,
    },
    {
      id: "jnyw-from-jy",
      label: "建邺符 → 江南野外东",
      shortLabel: "建邺→野外东",
      kind: "portal",
      entryX: 146,
      entryY: 16,
      baseSec: 7.0,
    },
  ],
  gj: [
    {
      id: "gj-yz",
      label: "长安驿站传送 (218,188)",
      shortLabel: "长安驿站",
      kind: "portal",
      entryX: 218,
      entryY: 188,
      baseSec: 6.0,
    },
    {
      id: "gj-west",
      label: "长安西门 → 大唐国境",
      shortLabel: "长安西门",
      kind: "portal",
      entryX: 326,
      entryY: 292,
      baseSec: 7.0,
    },
    {
      id: "gj-from-jw",
      label: "朱紫旗 → 境外 → 国境西南",
      shortLabel: "朱紫→境外→国境",
      kind: "portal",
      entryX: 24,
      entryY: 40,
      baseSec: 9.0,
    },
  ],
  jw: [
    {
      id: "jw-from-zz",
      label: "朱紫旗 → 境外西口",
      shortLabel: "朱紫→境外西",
      kind: "portal",
      entryX: 18,
      entryY: 14,
      baseSec: 5.0,
    },
    {
      id: "jw-from-gj",
      label: "长安驿站 → 国境 → 境外东口",
      shortLabel: "驿站→国境→境外东",
      kind: "portal",
      entryX: 620,
      entryY: 40,
      baseSec: 10.0,
    },
  ],
  dhw: [
    {
      id: "dhw-from-al",
      label: "傲来旗 → 东海湾北",
      shortLabel: "傲来→东海北",
      kind: "portal",
      entryX: 64,
      entryY: 112,
      baseSec: 5.0,
    },
    {
      id: "dhw-from-jy",
      label: "建邺符 → 东海湾西",
      shortLabel: "建邺→东海西",
      kind: "portal",
      entryX: 10,
      entryY: 58,
      baseSec: 7.0,
    },
  ],
  csjw: [
    {
      id: "csjw-from-cs",
      label: "长寿旗 → 长寿郊外上",
      shortLabel: "长寿→郊外上",
      kind: "portal",
      entryX: 146,
      entryY: 158,
      baseSec: 5.0,
    },
    {
      id: "csjw-from-jw",
      label: "境外 → 长寿郊外下",
      shortLabel: "境外→郊外下",
      kind: "portal",
      entryX: 16,
      entryY: 18,
      baseSec: 9.0,
    },
  ],
  hgs: [
    {
      id: "hgs-from-al",
      label: "傲来旗 → 花果山西南",
      shortLabel: "傲来→花果山",
      kind: "portal",
      entryX: 16,
      entryY: 12,
      baseSec: 5.0,
    },
  ],
};

function cellLabelLocal(idx: number): string {
  const r = Math.floor(idx / 8);
  const c = idx % 8;
  return `${String.fromCharCode(65 + c)}${r + 1}`;
}

/**
 * 为指定棋格计算当前最快到达路线（包含动态「同图直跑」与多入口择近）。
 */
export function resolveBestRoute(
  idx: number,
  prefs: RoutePrefsLike,
  currentLocation: RouteLocationLike | null = null,
): ResolvedRoute | null {
  const data = BOARD_CELL_DATA[cellLabelLocal(idx)];
  if (!data) return null;

  const candidates = (MAP_ROUTES[data.mapId] ?? []).filter((r) => {
    if (r.requiresWestFlag && !prefs.hasWestFlags) return false;
    if (r.onlyWithoutWestFlag && prefs.hasWestFlags) return false;
    return true;
  });

  let best: ResolvedRoute | null = null;
  for (const r of candidates) {
    const dist =
      r.entryX !== undefined && r.entryY !== undefined
        ? Math.hypot(data.x - r.entryX, data.y - r.entryY)
        : 0;
    const estSeconds = +(r.baseSec + dist * WALK_SEC_PER_UNIT).toFixed(1);
    if (!best || estSeconds < best.estSeconds) {
      best = {
        label: r.label,
        shortLabel: r.shortLabel,
        kind: r.kind,
        entryX: r.entryX,
        entryY: r.entryY,
        dist: Math.round(dist),
        estSeconds,
      };
    }
  }

  // 同图且有坐标时，如果直接跑过去比重新飞旗/过图更快，优先推荐同图直跑
  if (
    currentLocation &&
    currentLocation.mapId === data.mapId &&
    currentLocation.x !== undefined &&
    currentLocation.y !== undefined
  ) {
    const walkDist = Math.hypot(data.x - currentLocation.x, data.y - currentLocation.y);
    const walkSec = +(1.0 + walkDist * WALK_SEC_PER_UNIT).toFixed(1);
    if (!best || walkSec <= best.estSeconds) {
      const dRound = Math.round(walkDist);
      return {
        label: `同图直跑（距 ${dRound}）`,
        shortLabel: `同图直跑(${dRound})`,
        kind: "same_map",
        entryX: currentLocation.x,
        entryY: currentLocation.y,
        dist: dRound,
        estSeconds: walkSec,
      };
    }
  }

  return best;
}
