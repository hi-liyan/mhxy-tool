import { useState } from "react";
import { FixedDamageTool } from "../components/FixedDamageTool";
import { FixedDamageWeaponCompareTool } from "../components/FixedDamageWeaponCompareTool";
import { FixedDamageGuide } from "../components/FixedDamageGuide";
import { SectRushGuide } from "../components/SectRushGuide";
import { CixinTool } from "../components/CixinTool";
import { CharacterXiulianTool } from "../components/CharacterXiulianTool";
import { PetXiulianTool } from "../components/PetXiulianTool";
import { GangSkillTool } from "../components/GangSkillTool";

type ToolKey = "damage" | "weaponCompare" | "characterXiulian" | "petXiulian" | "gangSkill" | "guide" | "sectRush" | "cixin" | "price";

const TOOLS: { key: ToolKey; title: string; desc: string; tag: string; ready: boolean }[] = [
  {
    key: "damage",
    title: "固伤计算器",
    desc: "地府、普陀、无底洞、女儿村对 NPC 的固伤；装备对比、提升收益排序。",
    tag: "计算",
    ready: true,
  },
  {
    key: "weaponCompare",
    title: "固伤武器对比",
    desc: "输入多把武器的伤害与敏捷，按社区实测公式对齐折算，对比点选与副秒固伤结果。",
    tag: "计算",
    ready: true,
  },
  {
    key: "characterXiulian",
    title: "人物修炼计算",
    desc: "计算攻击、法术、防御、抗法、猎术修炼的逐级与总计经验、角色等级、帮贡、资材与金钱。",
    tag: "计算",
    ready: true,
  },
  {
    key: "petXiulian",
    title: "召唤兽修炼计算",
    desc: "计算攻、防、法、抗法控制力升级所需经验、角色等级要求、修炼果数量，并折算梦幻币与人民币。",
    tag: "计算",
    ready: true,
  },
  {
    key: "gangSkill",
    title: "帮派技能计算",
    desc: "计算强身、冥想、强壮、神速、烹饪、炼药、打造等高频帮派技能的帮贡、经验、资材、金钱与人民币折算。",
    tag: "计算",
    ready: true,
  },
  {
    key: "guide",
    title: "固伤提升攻略",
    desc: "221 常用的无底洞、女儿村、地府：提升顺序、经脉、装备细节、玩家心得和自查清单。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "sectRush",
    title: "十九门派闯关攻略",
    desc: "周天活动十九门派护法坐标、快速前往路线、导标旗与月光宝盒定位建议。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "cixin",
    title: "慈心渡鬼攻略",
    desc: "周六活动 8×8 善恶棋盘位置图（颜色区分与图例）、四象限怪物规律、任务应对与效率秘籍。",
    tag: "攻略",
    ready: true,
  },
  {
    key: "price",
    title: "装备价格查询",
    desc: "从藏宝阁查询同类装备的在售价格和走势。",
    tag: "规划中",
    ready: false,
  },
];

export default function ToolsPage() {
  const [tool, setTool] = useState<ToolKey | null>(null);
  const current = TOOLS.find((t) => t.key === tool);

  if (current) {
    const fixedLayout = current.key === "sectRush" || current.key === "cixin";
    if (fixedLayout) {
      return (
        <div className="page sect-page">
          <div className="page-head">
            <h1>{current.title}</h1>
            <button className="btn" onClick={() => setTool(null)}>
              ← 返回工具箱
            </button>
          </div>
          {current.key === "sectRush" && <SectRushGuide />}
          {current.key === "cixin" && <CixinTool />}
        </div>
      );
    }
    return (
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
            {current.key === "guide" && <FixedDamageGuide onOpenCalculator={() => setTool("damage")} />}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <h1>工具箱</h1>
      <div className="tool-grid">
        {TOOLS.map((t) => (
          <button key={t.key} className="tool-card" disabled={!t.ready} onClick={() => setTool(t.key)}>
            <span className="tool-card-tags">
              <span className={t.ready ? "tool-tag" : "tool-tag off"}>{t.tag}</span>
            </span>
            <b>{t.title}</b>
            <span className="muted small">{t.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
