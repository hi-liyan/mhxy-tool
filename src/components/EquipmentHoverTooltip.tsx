import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveEquipmentIcon } from "../equipmentIcons";
import type { CharacterEquipment } from "../types";

export interface EquipmentTooltipState {
  equipment: CharacterEquipment;
  slotLabel: string;
  group: "gear" | "lingShi";
  anchorRect: DOMRect;
}

function renderSubStatsWithRefine(text: string) {
  const parts = text.split(/(\[\+\d+\])/g);
  return parts.map((part, idx) =>
    /^\[\+\d+\]$/.test(part) ? (
      <span key={idx} className="equip-tip-refine">
        {part}
      </span>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  );
}

function fmtYuanShort(val?: number): string | null {
  if (val === undefined || !Number.isFinite(val)) return null;
  return `¥${val.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
}

export function EquipmentHoverTooltip({ state }: { state: EquipmentTooltipState | null }) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: -9999,
    top: -9999,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!state || !tipRef.current) {
      setPos({ left: -9999, top: -9999, ready: false });
      return;
    }
    const { anchorRect } = state;
    const tipRect = tipRef.current.getBoundingClientRect();
    const tipW = tipRect.width || 276;
    const tipH = tipRect.height || 200;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 10;
    const pad = 12;
    const topSafe = 44;

    let left = anchorRect.right + gap;
    let top = anchorRect.top;

    if (left + tipW <= vw - pad) {
      // 优先放在右侧
    } else if (anchorRect.left - gap - tipW >= pad) {
      // 右侧放不下时翻转到左侧
      left = anchorRect.left - gap - tipW;
    } else {
      // 极窄窗口回退到卡片下方或上方并水平钳制
      left = Math.max(pad, Math.min(vw - tipW - pad, anchorRect.left));
      if (anchorRect.bottom + gap + tipH <= vh - pad) {
        top = anchorRect.bottom + gap;
      } else {
        top = Math.max(topSafe, anchorRect.top - gap - tipH);
      }
    }

    if (top + tipH > vh - pad) {
      top = Math.max(topSafe, vh - tipH - pad);
    }
    if (top < topSafe) {
      top = topSafe;
    }

    setPos({ left: Math.round(left), top: Math.round(top), ready: true });
  }, [state]);

  if (!state) return null;

  const { equipment: eq, slotLabel, group } = state;
  const iconInfo = resolveEquipmentIcon(eq, eq.slot);
  const title = eq.cachedAssetName || eq.styleName || iconInfo?.matchedName || slotLabel;
  const typeTag = `${group === "lingShi" ? "灵饰" : "装备"} · ${slotLabel}`;
  const gemText =
    eq.gemLevel > 0 ? `${eq.gemType || (group === "lingShi" ? "星辉石" : "宝石")} ${eq.gemLevel}段` : "";
  const priceText = fmtYuanShort(eq.cachedPurchasePrice);
  const estText = fmtYuanShort(eq.cachedEstimatedValue);

  return createPortal(
    <div
      ref={tipRef}
      className={`equip-hover-tip ${pos.ready ? "ready" : ""}`}
      style={{ left: pos.left, top: pos.top }}
      role="tooltip"
    >
      <div className="equip-tip-head">
        {iconInfo && (
          <div className="equip-tip-icon">
            <img src={iconInfo.url} alt={iconInfo.matchedName} />
          </div>
        )}
        <div className="equip-tip-head-main">
          <span className="equip-tip-title">{title}</span>
          <span className="equip-tip-badge">{typeTag}</span>
        </div>
      </div>

      <div className="equip-tip-meta">
        <div>【类型】{slotLabel}</div>
        {eq.level > 0 && <div>【装备条件】等级 {eq.level}</div>}
      </div>

      {(eq.level > 0 || eq.mainStats || gemText) && (
        <div className="equip-tip-base">
          {eq.level > 0 && <div>等级 {eq.level}</div>}
          {eq.mainStats && <div>{eq.mainStats}</div>}
          {gemText && <div>{gemText}</div>}
        </div>
      )}

      {eq.subStats && (
        <div className="equip-tip-sub">{renderSubStatsWithRefine(eq.subStats)}</div>
      )}

      {(eq.specialSkill || eq.specialEffect || eq.runes || eq.setEffect) && (
        <div className="equip-tip-extra">
          {eq.specialSkill && <div>特技：{eq.specialSkill}</div>}
          {eq.specialEffect && <div>特效：{eq.specialEffect}</div>}
          {eq.runes && <div>符石：{eq.runes}</div>}
          {eq.setEffect && <div>{group === "lingShi" ? "钟灵石" : "套装"}：{eq.setEffect}</div>}
        </div>
      )}

      {(priceText || estText) && (
        <div className="equip-tip-foot">
          关联资产：
          {priceText ? `购入 ${priceText}` : ""}
          {priceText && estText ? " · " : ""}
          {estText ? `估值 ${estText}` : ""}
        </div>
      )}
    </div>,
    document.body,
  );
}
