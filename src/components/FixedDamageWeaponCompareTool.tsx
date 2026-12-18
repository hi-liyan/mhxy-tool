import { useEffect, useMemo, useState } from "react";
import { NumberInput, Stat, useUi } from "./ui";
import { useStore } from "../store";
import {
  DEFAULT_INPUT,
  FIXED_DAMAGE_SOURCES,
  SKILLS,
  autoTargets,
  calcWeaponAlignmentRates,
  evaluateFixedDamageWeapon,
  skillMeta,
  type DamageInput,
  type Formation,
  type SkillKey,
  type WudidongSchool,
} from "../fixedDamage";

const LS_KEY = "mhxy-tools.weapon-compare.v1";
const CALC_LS_KEY = "mhxy-tools.fixed-damage.v1";

interface WeaponEntry {
  id: string;
  name: string;
  damage: number;
  agility: number;
}

interface SavedState {
  skill: SkillKey;
  base: DamageInput;
  weapons: WeaponEntry[];
}

const DEFAULT_BASE: DamageInput = {
  ...DEFAULT_INPUT,
  skill: 150,
  agility: 800,
  cultivation: 17,
  formation: "tian",
  meridian: true,
  wudidongSchool: "hunshou",
};

const DEFAULT_WEAPONS: WeaponEntry[] = [
  { id: "w-1", name: "武器 A（高伤白板）", damage: 500, agility: 0 },
  { id: "w-2", name: "武器 B（低伤高敏）", damage: 420, agility: 30 },
];

function sanitizeBase(raw: unknown): DamageInput {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof DamageInput, unknown>>;
  const out: DamageInput = { ...DEFAULT_BASE };
  for (const k of Object.keys(DEFAULT_BASE) as (keyof DamageInput)[]) {
    const val = o[k];
    if (typeof DEFAULT_BASE[k] === "number" && typeof val === "number" && Number.isFinite(val)) {
      (out[k] as number) = Math.max(0, val);
    }
  }
  if (o.formation === "none" || o.formation === "tian" || o.formation === "lei") out.formation = o.formation;
  if (typeof o.targets === "number" && Number.isFinite(o.targets)) out.targets = o.targets;
  else if (o.targets === null) out.targets = null;
  out.meridian = o.meridian !== false;
  out.night = o.night === true;
  if (o.wudidongSchool === "hunshou" || o.wudidongSchool === "jinlian" || o.wudidongSchool === "other") {
    out.wudidongSchool = o.wudidongSchool;
  }
  out.weapon = 0;
  return out;
}

function loadState(): SavedState {
  const fallback: SavedState = { skill: "putuo", base: DEFAULT_BASE, weapons: DEFAULT_WEAPONS };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return fallback;
    const r = raw as Record<string, unknown>;
    const skill = SKILLS.find((s) => s.key === r.skill)?.key ?? "putuo";
    const weapons = Array.isArray(r.weapons)
      ? r.weapons
          .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === "object"))
          .map((w, idx) => ({
            id: typeof w.id === "string" && w.id ? w.id : `w-${idx + 1}`,
            name: typeof w.name === "string" && w.name ? w.name : `武器 ${idx + 1}`,
            damage: typeof w.damage === "number" && Number.isFinite(w.damage) ? Math.max(0, w.damage) : 0,
            agility: typeof w.agility === "number" && Number.isFinite(w.agility) ? Math.max(0, w.agility) : 0,
          }))
      : DEFAULT_WEAPONS;
    return {
      skill,
      base: sanitizeBase(r.base),
      weapons: weapons.length > 0 ? weapons : DEFAULT_WEAPONS,
    };
  } catch {
    return fallback;
  }
}

const fmt1 = (v: number) => (Math.round(v * 10) / 10 || 0).toFixed(1).replace(/\.0$/, "");
const fmt2 = (v: number) => String(Math.round(v * 100) / 100 || 0);

function DeltaTag({ v }: { v: number }) {
  const rounded = Math.round(v * 10) / 10;
  if (rounded === 0) return <span className="muted small">持平</span>;
  return (
    <span className={rounded > 0 ? "gain small" : "loss small"}>
      {rounded > 0 ? `+${rounded}` : rounded}
    </span>
  );
}

export function FixedDamageWeaponCompareTool() {
  const { db } = useStore();
  const { toast } = useUi();
  const [state, setState] = useState<SavedState>(loadState);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch {
      // 忽略本地存储写入失败
    }
  }, [state]);

  const meta = skillMeta(state.skill);
  const maxTargets = autoTargets(state.skill, state.base.skill);
  const currentTargets = state.base.targets === null ? maxTargets : Math.min(maxTargets, Math.max(1, state.base.targets));
  const isNver = state.skill === "nverYuluo" || state.skill === "nverAnqi";

  const setBase = (patch: Partial<DamageInput>) =>
    setState((s) => ({ ...s, base: { ...s.base, ...patch } }));

  const updateWeapon = (id: string, patch: Partial<WeaponEntry>) =>
    setState((s) => ({
      ...s,
      weapons: s.weapons.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));

  const addWeapon = () =>
    setState((s) => ({
      ...s,
      weapons: [
        ...s.weapons,
        {
          id: `w-${Date.now().toString(36)}`,
          name: `武器 ${String.fromCharCode(65 + (s.weapons.length % 26))}`,
          damage: 450,
          agility: 20,
        },
      ],
    }));

  const removeWeapon = (id: string) =>
    setState((s) => {
      if (s.weapons.length <= 1) return s;
      return { ...s, weapons: s.weapons.filter((w) => w.id !== id) };
    });

  const importFromCalculator = () => {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(CALC_LS_KEY) ?? "null");
      if (!raw || typeof raw !== "object") {
        toast("固伤计算器暂无已保存的参数");
        return;
      }
      const r = raw as { skill?: SkillKey; inputs?: Partial<Record<SkillKey, DamageInput>> };
      const targetSkill = r.inputs?.[state.skill] ? state.skill : r.skill;
      const inp = targetSkill ? r.inputs?.[targetSkill] : undefined;
      if (!inp) {
        toast("固伤计算器当前门派暂无已保存的参数");
        return;
      }
      setState((s) => ({
        ...s,
        skill: targetSkill ?? s.skill,
        base: sanitizeBase(inp),
      }));
      toast("已同步固伤计算器中的角色底子参数");
    } catch {
      toast("读取固伤计算器参数失败");
    }
  };

  const importFromAccount = (accountId: string) => {
    const acc = db.accounts.find((a) => a.id === accountId);
    const p = acc?.profile;
    if (!p) return;
    const sect = p.basic.sect;
    let nextSkill: SkillKey = state.skill;
    if (sect.includes("地府")) nextSkill = "difu";
    else if (sect.includes("普陀")) nextSkill = "putuo";
    else if (sect.includes("无底洞")) nextSkill = "wudidong";
    else if (sect.includes("女儿")) nextSkill = "nverYuluo";

    const mainSectSkill =
      p.sectSkills.find((s) => s.isMain)?.level ??
      p.sectSkills.reduce((mx, s) => Math.max(mx, s.level), 0);

    const anqi = p.gangSkills.lifeSkills.find((l) => l.name.includes("暗器"))?.level;
    let nextWddSchool = state.base.wudidongSchool;
    if (sect.includes("无底洞")) {
      if (p.basic.school?.includes("金莲")) nextWddSchool = "jinlian";
      else if (p.basic.school?.includes("鬼煞") || p.basic.school?.includes("巫煞")) nextWddSchool = "hunshou";
      else if (p.basic.school) nextWddSchool = "other";
    }

    setState((s) => ({
      ...s,
      skill: nextSkill,
      base: {
        ...s.base,
        skill: mainSectSkill > 0 ? mainSectSkill : s.base.skill,
        cultivation: p.charCultivation.magic,
        wudidongSchool: nextWddSchool,
        anqiSkill: anqi !== undefined && anqi > 0 ? anqi : s.base.anqiSkill,
        meridian: p.meridian.danCount > 0 || p.meridian.nodes.length > 0 ? true : s.base.meridian,
      },
    }));
    toast(`已导入「${acc.name}」的门派/技能/法修，请核对不含武器敏捷与灵饰等底子`);
  };

  const rates = useMemo(() => calcWeaponAlignmentRates(state.skill, state.base), [state.skill, state.base]);

  const rows = useMemo(
    () =>
      state.weapons.map((w) => ({
        weapon: w,
        res: evaluateFixedDamageWeapon(state.skill, state.base, w.damage, w.agility),
      })),
    [state.skill, state.base, state.weapons],
  );

  const baseRow = rows[0];
  const bestSecondary = Math.max(...rows.map((r) => r.res.deltaSecondary));
  const bestPrimary = Math.max(...rows.map((r) => r.res.deltaPrimary));

  return (
    <div className="fd-wrap">
      {/* 门派切换与快捷导入 */}
      <div className="card">
        <div className="card-head" style={{ flexWrap: "wrap", gap: 10 }}>
          <h2>门派技能与快捷导入</h2>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {db.accounts.some((a) => a.profile) && (
              <select
                value=""
                style={{ width: "auto", minWidth: 168 }}
                onChange={(e) => {
                  if (e.target.value) importFromAccount(e.target.value);
                }}
              >
                <option value="">从角色档案导入…</option>
                {db.accounts
                  .filter((a) => a.profile)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.profile?.basic.sect ? `（${a.profile.basic.sect}）` : ""}
                    </option>
                  ))}
              </select>
            )}
            <button type="button" className="btn" style={{ whiteSpace: "nowrap" }} onClick={importFromCalculator}>
              同步固伤计算器底子
            </button>
          </div>
        </div>

        <div className="seg" role="tablist" style={{ flexWrap: "wrap" }}>
          {SKILLS.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={s.key === state.skill}
              className={s.key === state.skill ? "active" : ""}
              style={{ whiteSpace: "nowrap" }}
              onClick={() => setState((st) => ({ ...st, skill: s.key }))}
            >
              {s.label}
            </button>
          ))}
        </div>

        {/* 当前门派对齐系数摘要 */}
        <div className="stats" style={{ marginTop: 12 }}>
          <Stat
            label="副秒对齐：1 敏捷 ≈"
            value={rates.agiToWeaponSecondary !== null ? `${fmt2(rates.agiToWeaponSecondary)} 伤` : "不转副秒"}
            sub={
              rates.agiToWeaponSecondary !== null
                ? "1 敏对副秒的等效武器伤害"
                : "当前技能/经脉下武器伤害不转副秒"
            }
          />
          <Stat
            label="点选对齐：1 敏捷 ≈"
            value={rates.agiToWeaponPrimary !== null ? `${fmt2(rates.agiToWeaponPrimary)} 伤` : "—"}
            sub="点选含 50% 武器伤直加，伤害权重更高"
          />
          <Stat
            label="每 +100 武器伤害"
            value={`+${fmt1(rates.dmgPerWeaponPrimary * 100)} 点选`}
            sub={currentTargets > 1 ? `每个副秒 +${fmt1(rates.dmgPerWeaponSecondary * 100)}` : "单秒无副秒"}
          />
          <Stat
            label="每 +10 敏捷"
            value={`+${fmt1(rates.dmgPerAgiPrimary * 10)} 点选`}
            sub={currentTargets > 1 ? `每个副秒 +${fmt1(rates.dmgPerAgiSecondary * 10)}` : "单秒无副秒"}
          />
        </div>
      </div>

      {/* 待对比武器输入 + 结果对比表 */}
      <div className="card">
        <div className="card-head">
          <h2>武器输入与结果对比（第 1 把为对比基准）</h2>
          <div className="row">
            <button type="button" className="btn" onClick={addWeapon}>
              + 添加对比武器
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ minWidth: 168, whiteSpace: "nowrap" }}>武器名称</th>
                <th style={{ width: 96, whiteSpace: "nowrap" }}>武器伤害</th>
                <th style={{ width: 88, whiteSpace: "nowrap" }}>附加敏捷</th>
                <th style={{ whiteSpace: "nowrap" }}>副秒等效</th>
                <th style={{ whiteSpace: "nowrap" }}>点选等效</th>
                <th style={{ whiteSpace: "nowrap" }}>武器贡献 (点/副)</th>
                <th style={{ whiteSpace: "nowrap" }}>最终伤害 (点/副)</th>
                <th style={{ whiteSpace: "nowrap" }}>总伤 (比基准)</th>
                <th style={{ width: 54, whiteSpace: "nowrap" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ weapon, res }, idx) => {
                const isBestSec = rows.length > 1 && res.deltaSecondary === bestSecondary && bestSecondary > 0;
                const isBestPri = rows.length > 1 && res.deltaPrimary === bestPrimary && bestPrimary > 0;
                const deltaFromFirst = idx === 0 ? 0 : res.deltaTotal - baseRow.res.deltaTotal;
                return (
                  <tr key={weapon.id}>
                    <td>
                      <input
                        type="text"
                        style={{ minWidth: 150 }}
                        value={weapon.name}
                        onChange={(e) => updateWeapon(weapon.id, { name: e.target.value })}
                      />
                    </td>
                    <td>
                      <NumberInput
                        min={0}
                        max={2000}
                        value={weapon.damage}
                        onChange={(n) => updateWeapon(weapon.id, { damage: n })}
                      />
                    </td>
                    <td>
                      <NumberInput
                        min={0}
                        max={200}
                        value={weapon.agility}
                        onChange={(n) => updateWeapon(weapon.id, { agility: n })}
                      />
                    </td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      {res.alignedSecondaryDmg !== null ? (
                        <>
                          <b>{fmt1(res.alignedSecondaryDmg)}</b>
                          {isBestSec && <span className="char-mini-tag">副秒最优</span>}
                        </>
                      ) : (
                        <span className="muted">仅看敏捷 ({weapon.agility})</span>
                      )}
                    </td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      {res.alignedPrimaryDmg !== null ? (
                        <>
                          <b>{fmt1(res.alignedPrimaryDmg)}</b>
                          {isBestPri && <span className="char-mini-tag">点选最优</span>}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      +{fmt1(res.deltaPrimary)}
                      {currentTargets > 1 ? ` / +${fmt1(res.deltaSecondary)}` : ""}
                    </td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      <b>{res.finalPrimary}</b>
                      {currentTargets > 1 ? ` / ${res.finalSecondary}` : ""}
                    </td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      <b>{res.finalTotal}</b>{" "}
                      {idx === 0 ? <span className="muted small">(基准)</span> : <DeltaTag v={deltaFromFirst} />}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn danger ghost"
                        disabled={state.weapons.length <= 1}
                        onClick={() => removeWeapon(weapon.id)}
                      >
                        删
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 角色底子参数（用于计算最终点选和副秒结果） */}
      <div className="card">
        <div className="card-head">
          <h2>角色基础条件（用于计算最终点选与副秒结果）</h2>
          <span className="muted small">当前按秒 {currentTargets} 计算</span>
        </div>

        <div className="grid-3">
          <div className="field">
            <label>{meta.skillName}等级</label>
            <NumberInput min={0} max={180} value={state.base.skill} onChange={(n) => setBase({ skill: n })} />
          </div>
          <div className="field">
            <label>不含武器敏捷</label>
            <NumberInput min={0} max={2500} value={state.base.agility} onChange={(n) => setBase({ agility: n })} />
          </div>
          <div className="field">
            <label>法术修炼</label>
            <NumberInput min={0} max={25} value={state.base.cultivation} onChange={(n) => setBase({ cultivation: n })} />
          </div>
          <div className="field">
            <label>阵法</label>
            <select
              value={state.base.formation}
              onChange={(e) => setBase({ formation: e.target.value as Formation })}
            >
              <option value="none">无阵</option>
              <option value="tian">天覆阵（固伤 +{Math.round((meta.formation.tian - 1) * 100)}%）</option>
              <option value="lei">雷绝阵（固伤 +{Math.round((meta.formation.lei - 1) * 100)}%）</option>
            </select>
          </div>
          <div className="field">
            <label>秒几</label>
            <select
              value={state.base.targets === null ? "auto" : String(currentTargets)}
              onChange={(e) => setBase({ targets: e.target.value === "auto" ? null : Number(e.target.value) })}
            >
              <option value="auto">按技能自动（秒 {maxTargets}）</option>
              {Array.from({ length: maxTargets }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  秒 {n}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>目标抗性修炼</label>
            <NumberInput min={0} max={25} value={state.base.resist} onChange={(n) => setBase({ resist: n })} />
          </div>
        </div>

        <div className="fd-toggles" style={{ marginTop: 12 }}>
          {meta.meridianName && (
            <label className="fd-check">
              <input
                type="checkbox"
                checked={state.base.meridian}
                onChange={(e) => setBase({ meridian: e.target.checked })}
              />
              已点【{meta.meridianName}】经脉（武器伤害转固伤）
            </label>
          )}
          {state.skill === "difu" && (
            <label className="fd-check">
              <input
                type="checkbox"
                checked={state.base.night}
                onChange={(e) => setBase({ night: e.target.checked })}
              />
              夜晚（阎罗令技能项 ×1.3）
            </label>
          )}
          {state.skill === "wudidong" && (
            <label className="fd-check">
              <span>流派：</span>
              <select
                value={state.base.wudidongSchool}
                onChange={(e) => setBase({ wudidongSchool: e.target.value as WudidongSchool })}
              >
                <option value="hunshou">幽冥巫煞（魂守，武器伤权重翻倍）</option>
                <option value="jinlian">妙谛金莲（伤害 ×0.7）</option>
                <option value="other">其他 / 未点魂守</option>
              </select>
            </label>
          )}
        </div>

        <details style={{ marginTop: 12 }}>
          <summary className="muted small" style={{ cursor: "pointer" }}>
            展开其他装备底子（灵饰固伤 / 头盔符石伤害 / 符石组合 / 龙附 / 神木符等）
          </summary>
          <div className="grid-3" style={{ marginTop: 10 }}>
            <div className="field">
              <label>灵饰固伤（含锐不可当）</label>
              <NumberInput min={0} max={500} value={state.base.lingshiFixed} onChange={(n) => setBase({ lingshiFixed: n })} />
            </div>
            <div className="field">
              <label>头盔+灵饰+符石+试剑石伤害</label>
              <NumberInput
                min={0}
                max={1000}
                value={state.base.helmet}
                onChange={(n) => setBase({ helmet: n, lingshiDmg: 0, runeDmg: 0, sword: 0 })}
              />
            </div>
            <div className="field">
              <label>龙附临时伤害</label>
              <NumberInput min={0} max={300} value={state.base.dragon} onChange={(n) => setBase({ dragon: n })} />
            </div>
            <div className="field">
              <label>符石固伤词条之和</label>
              <NumberInput min={0} max={200} value={state.base.runeFixed} onChange={(n) => setBase({ runeFixed: n })} />
            </div>
            <div className="field">
              <label>{meta.comboName}（门派符石组合）</label>
              <NumberInput min={0} max={200} value={state.base.combo} onChange={(n) => setBase({ combo: n })} />
            </div>
            <div className="field">
              <label>神木符</label>
              <NumberInput min={0} max={100} value={state.base.shenmu} onChange={(n) => setBase({ shenmu: n })} />
            </div>
            {state.skill === "putuo" && (
              <div className="field">
                <label>金刚杵（法宝）</label>
                <NumberInput min={0} max={200} value={state.base.jingangchu} onChange={(n) => setBase({ jingangchu: n })} />
              </div>
            )}
            {isNver && (
              <div className="field">
                <label>暗器技巧等级</label>
                <NumberInput min={0} max={180} value={state.base.anqiSkill} onChange={(n) => setBase({ anqiSkill: n })} />
              </div>
            )}
          </div>
        </details>
      </div>

      {/* 算法说明 */}
      <div className="card">
        <div className="card-head">
          <h2>算法与换算规则说明</h2>
        </div>
        <ul className="muted small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li>
            <b>副秒对齐公式</b>：等效武器伤害 = 武器伤害 + 武器敏捷 ×（1 点敏捷副秒增益 ÷ 1 点武器伤害副秒增益）。各门派常见比例：普陀（借灵）1 敏 ≈ 2.92 伤、无底洞（魂守）1 敏 = 2.80 伤、女儿村·雨落寒沙（暗伤）1 敏 ≈ 2.78 伤、地府（阎罗）1 敏 ≈ 2.33 伤。
          </li>
          <li>
            <b>点选对齐公式</b>：除经脉转换外，点选目标会额外获得 <b>武器伤害 ÷ 2</b> 的直接加成（不受阵法/分灵/修炼缩放，无底洞妙谛金莲除外），因此点选时武器伤害的权重明显高于副秒。
          </li>
          <li>
            <b>与游戏实际误差</b>：公式沿用本应用固伤计算器的社区实测规则（见 NGA / 叶子猪 / 233 乐园整理，共 {FIXED_DAMAGE_SOURCES.length} 份参考资料），游戏内每步向下取整而此处仅在最终结果取整，可能存在几点误差。
          </li>
        </ul>
      </div>
    </div>
  );
}
