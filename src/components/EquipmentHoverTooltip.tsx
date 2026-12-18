import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveEquipmentIcon } from "../equipmentIcons";
import { resolvePetEquipIcon } from "../petIcons";
import type { CharacterEquipment, PetEquipItem } from "../types";

export interface EquipmentTooltipState {
  equipment: CharacterEquipment;
  slotLabel: string;
  group: "gear" | "lingShi";
  anchorRect: DOMRect;
}

export interface PetEquipTooltipState {
  equipment: PetEquipItem;
  slotLabel: string;
  anchorRect: DOMRect;
}

function renderLineWithRefine(text: string) {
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

/** 将空格/顿号分隔的多条属性拆分为独立行，还原藏宝阁/InMood 逐行排版 */
function splitStatLines(raw: string): string[] {
  const text = raw.trim();
  if (!text) return [];
  // 先按换行或 · 拆分，再把同一行内的 "属性+数值[+精炼]" 拆成独立条目
  const chunks = text.split(/\n|·/).map((s) => s.trim()).filter(Boolean);
  const lines: string[] = [];
  for (const chunk of chunks) {
    if (chunk.startsWith("熔炼")) {
      lines.push(chunk);
      continue;
    }
    const matched = chunk.match(/[^\s+]+(?:\s*\+\s*[\d.%]+(?:\s*\[\+\d+\])?)/g);
    if (matched && matched.length > 1) {
      for (const m of matched) {
        lines.push(m.replace(/\s*\+\s*/, " +"));
      }
    } else {
      lines.push(chunk.replace(/([^\s+])\+(\d)/g, "$1 +$2"));
    }
  }
  return lines;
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
    const tipW = tipRect.width || 288;
    const tipH = tipRect.height || 220;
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
      left = anchorRect.left - gap - tipW;
    } else {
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
  const title = eq.styleName || iconInfo?.matchedName || eq.cachedAssetName || slotLabel;
  const typeTag = `梦幻西游 · ${group === "lingShi" ? "灵饰" : "装备"}（${slotLabel}）`;
  const mainLines = splitStatLines(eq.mainStats);
  const subLines = splitStatLines(eq.subStats ?? "");
  const durabilityText =
    eq.durability !== undefined
      ? `耐久度 ${eq.durability}${eq.failedCount && eq.failedCount > 0 ? ` 修理失败 ${eq.failedCount}次` : ""}`
      : "";
  const gemLine =
    eq.gemLevel > 0
      ? group === "lingShi"
        ? `精炼等级 ${eq.gemLevel}`
        : `锻炼等级 ${eq.gemLevel}${eq.gemType ? ` 镶嵌宝石 ${eq.gemType}` : ""}`
      : "";
  const priceText = fmtYuanShort(eq.cachedPurchasePrice);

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
          <span className="equip-tip-title" title={title}>
            {title}
          </span>
          <span className="equip-tip-badge">{typeTag}</span>
        </div>
      </div>

      <div className="equip-tip-meta">
        {eq.serverName && <div>【区服】{eq.serverName}</div>}
        <div>【类型】{slotLabel}</div>
        {eq.level > 0 && <div>【装备条件】等级 {eq.level}</div>}
        {eq.equipRole && <div>【装备角色】{eq.equipRole}</div>}
        {eq.isExclusive && <div className="equip-tip-exclusive">玩家专用</div>}
      </div>

      {(eq.level > 0 || mainLines.length > 0 || durabilityText || gemLine) && (
        <div className="equip-tip-base">
          {(eq.level > 0 || eq.element) && (
            <div>
              {eq.level > 0 ? `等级 ${eq.level}` : ""}
              {eq.element ? `${eq.level > 0 ? " " : ""}五行 ${eq.element}` : ""}
            </div>
          )}
          {mainLines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
          {durabilityText && <div>{durabilityText}</div>}
          {gemLine && <div>{gemLine}</div>}
        </div>
      )}

      {subLines.length > 0 && (
        <div className="equip-tip-sub">
          {subLines.map((line, idx) => (
            <div key={idx}>{renderLineWithRefine(line)}</div>
          ))}
        </div>
      )}

      {(eq.specialSkill || eq.specialEffect || eq.runes || eq.setEffect) && (
        <div className="equip-tip-extra">
          {eq.specialSkill && <div>特技：{eq.specialSkill}</div>}
          {eq.specialEffect && <div>特效：{eq.specialEffect}</div>}
          {eq.runes && <div>符石：{eq.runes}</div>}
          {eq.setEffect && <div>{group === "lingShi" ? "套装效果" : "套装"}：{eq.setEffect}</div>}
        </div>
      )}

      {eq.maker && <div className="equip-tip-maker">制造者：{eq.maker}</div>}

      {priceText && <div className="equip-tip-foot">关联资产：购入 {priceText}</div>}
    </div>,
    document.body,
  );
}

export function PetEquipHoverTooltip({ state }: { state: PetEquipTooltipState | null }) {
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
    const tipW = tipRect.width || 288;
    const tipH = tipRect.height || 200;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 10;
    const pad = 12;
    const topSafe = 44;

    let left = anchorRect.right + gap;
    let top = anchorRect.top;

    if (left + tipW <= vw - pad) {
      // 右侧足够
    } else if (anchorRect.left - gap - tipW >= pad) {
      left = anchorRect.left - gap - tipW;
    } else {
      left = Math.max(pad, Math.min(vw - tipW - pad, anchorRect.left));
      if (anchorRect.bottom + gap + tipH <= vh - pad) {
        top = anchorRect.bottom + gap;
      } else {
        top = Math.max(topSafe, anchorRect.top - gap - tipH);
      }
    }

    if (top + tipH > vh - pad) top = Math.max(topSafe, vh - tipH - pad);
    if (top < topSafe) top = topSafe;

    setPos({ left: Math.round(left), top: Math.round(top), ready: true });
  }, [state]);

  if (!state) return null;

  const { equipment: eq, slotLabel } = state;
  const iconUrl = resolvePetEquipIcon(eq.styleName, eq.slot, eq.level);
  const title = eq.styleName || eq.cachedAssetName || slotLabel;
  const mainLines = splitStatLines(eq.mainStats);
  const bonusLines = splitStatLines(eq.bonusAttrs ?? "");
  const durabilityText =
    eq.durability !== undefined
      ? `耐久度 ${eq.durability}${eq.failedCount && eq.failedCount > 0 ? ` 修理失败 ${eq.failedCount}次` : ""}`
      : "";
  const gemLine =
    eq.gemDesc?.trim() ||
    (eq.gemLevel > 0 ? `镶嵌等级 ${eq.gemLevel}${eq.gemAttr ? `（${eq.gemAttr}）` : ""}` : "");
  const priceText = fmtYuanShort(eq.cachedPurchasePrice);

  return createPortal(
    <div
      ref={tipRef}
      className={`equip-hover-tip ${pos.ready ? "ready" : ""}`}
      style={{ left: pos.left, top: pos.top }}
      role="tooltip"
    >
      <div className="equip-tip-head">
        {iconUrl && (
          <div className="equip-tip-icon">
            <img src={iconUrl} alt={title} />
          </div>
        )}
        <div className="equip-tip-head-main">
          <span className="equip-tip-title" title={title}>
            {title}
          </span>
          <span className="equip-tip-badge">梦幻西游 · 召唤兽装备（{slotLabel}）</span>
        </div>
      </div>

      <div className="equip-tip-meta">
        <div>【类型】{slotLabel}</div>
        <div>【装备对象】召唤兽</div>
        {eq.level > 0 && <div>【装备条件】等级 {eq.level}</div>}
      </div>

      {(eq.level > 0 || mainLines.length > 0 || durabilityText || gemLine) && (
        <div className="equip-tip-base">
          {eq.level > 0 && <div>等级 {eq.level}</div>}
          {mainLines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
          {durabilityText && <div>{durabilityText}</div>}
          {gemLine && <div>{gemLine}</div>}
        </div>
      )}

      {bonusLines.length > 0 && (
        <div className="equip-tip-sub">
          {bonusLines.map((line, idx) => (
            <div key={idx}>{renderLineWithRefine(line)}</div>
          ))}
        </div>
      )}

      {eq.setSkill && (
        <div className="equip-tip-extra">
          <div>套装效果：{eq.setSkill}</div>
        </div>
      )}

      {eq.maker && <div className="equip-tip-maker">制造者：{eq.maker}</div>}

      {priceText && <div className="equip-tip-foot">关联资产：购入 {priceText}</div>}
    </div>,
    document.body,
  );
}
