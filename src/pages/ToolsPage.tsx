import { useEffect, useState } from "react";
import { FixedDamageTool } from "../components/FixedDamageTool";
import { FixedDamageWeaponCompareTool } from "../components/FixedDamageWeaponCompareTool";
import { FixedDamageGuide } from "../components/FixedDamageGuide";
import { SectRushGuide } from "../components/SectRushGuide";
import { CixinTool } from "../components/CixinTool";
import { getCixinBackgroundState, subscribeCixinBackgroundState } from "../components/cixinSync";
import { ZhuaguiTool } from "../components/ZhuaguiTool";
import { useZhuagui } from "../components/ZhuaguiProvider";
import { XiangyaoTool } from "../components/XiangyaoTool";
import { useXiangyao } from "../components/XiangyaoProvider";
import { CharacterXiulianTool } from "../components/CharacterXiulianTool";
import { PetXiulianTool } from "../components/PetXiulianTool";
import { GangSkillTool } from "../components/GangSkillTool";
import { useUi } from "../components/ui";
import {
  PINNED_CHANGED_EV,
  TOOLS,
  loadPinnedTools,
  savePinnedTools,
  type ToolKey,
} from "../toolsRegistry";

export default function ToolsPage({
  focusTool,
  onFocusToolHandled,
  onActiveToolChange,
}: {
  focusTool?: ToolKey | null;
  onFocusToolHandled?: () => void;
  onActiveToolChange?: (tool: ToolKey | null) => void;
}) {
  const { toast } = useUi();
  const { backgroundActive: zhuaguiRunning } = useZhuagui();
  const { backgroundActive: xiangyaoRunning } = useXiangyao();
  const [cixinBg, setCixinBg] = useState(() => getCixinBackgroundState());
  const [tool, setTool] = useState<ToolKey | null>(null);
  const [cixinMounted, setCixinMounted] = useState(false);
  const [pinned, setPinned] = useState<ToolKey[]>(() => loadPinnedTools());

  useEffect(() => {
    return subscribeCixinBackgroundState(setCixinBg);
  }, []);

  useEffect(() => {
    const sync = () => setPinned(loadPinnedTools());
    window.addEventListener(PINNED_CHANGED_EV, sync);
    return () => window.removeEventListener(PINNED_CHANGED_EV, sync);
  }, []);

  useEffect(() => {
    if (tool === "cixin") setCixinMounted(true);
    onActiveToolChange?.(tool);
  }, [tool, onActiveToolChange]);

  useEffect(() => {
    if (!focusTool) return;
    setTool(focusTool);
    onFocusToolHandled?.();
  }, [focusTool, onFocusToolHandled]);

  const togglePin = (key: ToolKey, title: string) => {
    const exists = pinned.includes(key);
    const next = exists ? pinned.filter((k) => k !== key) : [...pinned, key];
    setPinned(next);
    savePinnedTools(next);
    toast(exists ? `已取消固定「${title}」` : `已固定「${title}」到总览首页`);
  };

  const current = TOOLS.find((t) => t.key === tool);
  const cixinActive = current?.key === "cixin";
  const keepCixinMounted = cixinMounted || cixinBg.active;

  return (
    <>
      {keepCixinMounted && (
        <div
          className="page sect-page"
          hidden={!cixinActive}
          style={cixinActive ? undefined : { display: "none" }}
        >
          <div className="page-head">
            <h1>慈心渡鬼</h1>
            <button className="btn" onClick={() => setTool(null)}>
              ← 返回工具箱
            </button>
          </div>
          <CixinTool />
        </div>
      )}

      {!cixinActive && current && (
        current.key === "sectRush" ? (
          <div className="page sect-page">
            <div className="page-head">
              <h1>{current.title}</h1>
              <button className="btn" onClick={() => setTool(null)}>
                ← 返回工具箱
              </button>
            </div>
            <SectRushGuide />
          </div>
        ) : (
          <div className="tool-detail-page">
            <div className="tool-fixed-top">
              <div className="page-head">
                <h1>{current.title}</h1>
                <button className="btn" onClick={() => setTool(null)}>
                  ← 返回工具箱
                </button>
              </div>
            </div>
            <div className="tool-scroll-body">
              <div className="tool-scroll-inner">
                {current.key === "damage" && <FixedDamageTool />}
                {current.key === "weaponCompare" && <FixedDamageWeaponCompareTool />}
                {current.key === "characterXiulian" && <CharacterXiulianTool />}
                {current.key === "petXiulian" && <PetXiulianTool />}
                {current.key === "gangSkill" && <GangSkillTool />}
                {current.key === "zhuagui" && <ZhuaguiTool />}
                {current.key === "xiangyao" && <XiangyaoTool />}
                {current.key === "guide" && <FixedDamageGuide onOpenCalculator={() => setTool("damage")} />}
              </div>
            </div>
          </div>
        )
      )}

      {!current && (
        <div className="page">
          <h1>工具箱</h1>
          <div className="tool-grid">
            {TOOLS.map((t) => {
              const isPinned = pinned.includes(t.key);
              const isBgRunning =
                (t.key === "zhuagui" && zhuaguiRunning) ||
                (t.key === "xiangyao" && xiangyaoRunning) ||
                (t.key === "cixin" && cixinBg.active);
              return (
                <div
                  key={t.key}
                  className={`tool-card ${!t.ready ? "disabled" : ""}`}
                  role="button"
                  tabIndex={t.ready ? 0 : -1}
                  aria-disabled={!t.ready}
                  onClick={() => t.ready && setTool(t.key)}
                  onKeyDown={(e) => {
                    if (!t.ready) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setTool(t.key);
                    }
                  }}
                >
                  <span className="tool-card-tags">
                    <span className={t.ready ? "tool-tag" : "tool-tag off"}>
                      {isBgRunning ? "后台识别中" : t.tag}
                    </span>
                    {t.ready && (
                      <button
                        type="button"
                        className={`tool-pin-btn ${isPinned ? "on" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePin(t.key, t.title);
                        }}
                        title={isPinned ? "取消固定到总览首页" : "固定到总览首页"}
                      >
                        {isPinned ? "已固定" : "固定"}
                      </button>
                    )}
                  </span>
                  <b>{t.title}</b>
                  <span className="muted small">{t.desc}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
