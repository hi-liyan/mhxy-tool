import { useEffect, useMemo, useState } from "react";
import { Stat, WanInput } from "./ui";
import { useStore } from "../store";
import { fmtCoin, fromWan, toWan } from "../utils";
import {
  DEFAULT_FEE_INDEX,
  GANG_SKILLS,
  MAX_FEE_INDEX,
  MIN_FEE_INDEX,
  calcGangSkill,
  type GangSkillKey,
} from "../gangSkill";

const LS_KEY = "mhxy-tools.gang-skill.v1";

interface Saved {
  skillKey: GangSkillKey;
  currentLevel: number;
  targetLevel: number;
  feeIndex: number;
  customGoldWan: string;
}

function load(): Saved {
  const fallback: Saved = {
    skillKey: "qiangshen",
    currentLevel: 0,
    targetLevel: 140,
    feeIndex: DEFAULT_FEE_INDEX,
    customGoldWan: "",
  };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return fallback;
    const r = raw as Record<string, unknown>;
    const meta = GANG_SKILLS.find((s) => s.key === r.skillKey) ?? GANG_SKILLS[0];
    const cur =
      typeof r.currentLevel === "number" && Number.isFinite(r.currentLevel)
        ? Math.max(0, Math.min(meta.maxLevel - 1, Math.floor(r.currentLevel)))
        : 0;
    const tgt =
      typeof r.targetLevel === "number" && Number.isFinite(r.targetLevel)
        ? Math.max(cur + 1, Math.min(meta.maxLevel, Math.floor(r.targetLevel)))
        : meta.maxLevel;
    const feeIndex =
      typeof r.feeIndex === "number" && Number.isFinite(r.feeIndex)
        ? Math.max(MIN_FEE_INDEX, Math.min(MAX_FEE_INDEX, Math.round(r.feeIndex)))
        : DEFAULT_FEE_INDEX;
    const customGoldWan = typeof r.customGoldWan === "string" ? r.customGoldWan : "";
    return { skillKey: meta.key, currentLevel: cur, targetLevel: tgt, feeIndex, customGoldWan };
  } catch {
    return fallback;
  }
}

export function GangSkillTool() {
  const { db } = useStore();
  const [saved, setSaved] = useState(load);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(saved));
    } catch {
      // 忽略本地草稿写入失败
    }
  }, [saved]);

  const meta = GANG_SKILLS.find((s) => s.key === saved.skillKey) ?? GANG_SKILLS[0];
  const customGold = fromWan(saved.customGoldWan);
  const effectiveGoldPrice = customGold && customGold > 0 ? customGold : db.settings.goldPrice;

  const result = useMemo(
    () =>
      calcGangSkill(
        saved.skillKey,
        saved.currentLevel,
        saved.targetLevel,
        saved.feeIndex,
        effectiveGoldPrice,
      ),
    [saved.skillKey, saved.currentLevel, saved.targetLevel, saved.feeIndex, effectiveGoldPrice],
  );

  const handleSkillChange = (nextKey: GangSkillKey) => {
    const nextMeta = GANG_SKILLS.find((s) => s.key === nextKey) ?? GANG_SKILLS[0];
    setSaved((s) => {
      const cur = Math.min(s.currentLevel, nextMeta.maxLevel - 1);
      const tgt = Math.max(cur + 1, Math.min(s.targetLevel, nextMeta.maxLevel));
      return { ...s, skillKey: nextKey, currentLevel: cur, targetLevel: tgt };
    });
  };

  const handleCurrentChange = (nextCur: number) => {
    const cur = Math.max(0, Math.min(meta.maxLevel - 1, Math.floor(nextCur) || 0));
    setSaved((s) => ({
      ...s,
      currentLevel: cur,
      targetLevel: s.targetLevel <= cur ? Math.min(meta.maxLevel, cur + 1) : s.targetLevel,
    }));
  };

  const handleTargetChange = (nextTgt: number) => {
    const tgt = Math.max(saved.currentLevel + 1, Math.min(meta.maxLevel, Math.floor(nextTgt) || 1));
    setSaved((s) => ({ ...s, targetLevel: tgt }));
  };

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>帮派技能参数</h2>
          <span className="muted small">
            {meta.effect}（最高 {meta.maxLevel} 级）
          </span>
        </div>

        <div className="seg fd-skills" style={{ flexWrap: "wrap" }}>
          {GANG_SKILLS.map((s) => (
            <button
              key={s.key}
              className={s.key === saved.skillKey ? "active" : ""}
              onClick={() => handleSkillChange(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="grid-3">
          <div className="field">
            <label>当前等级（0～{meta.maxLevel - 1}）</label>
            <input
              type="number"
              min={0}
              max={meta.maxLevel - 1}
              value={saved.currentLevel}
              onChange={(e) => handleCurrentChange(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>目标等级（1～{meta.maxLevel}）</label>
            <input
              type="number"
              min={saved.currentLevel + 1}
              max={meta.maxLevel}
              value={saved.targetLevel}
              onChange={(e) => handleTargetChange(Number(e.target.value))}
            />
          </div>
          <div className="field">
            <label>帮派学费指数（5～20，默认 10）</label>
            <input
              type="number"
              min={MIN_FEE_INDEX}
              max={MAX_FEE_INDEX}
              value={saved.feeIndex}
              onChange={(e) => {
                const v = Math.max(MIN_FEE_INDEX, Math.min(MAX_FEE_INDEX, Math.round(Number(e.target.value) || DEFAULT_FEE_INDEX)));
                setSaved((s) => ({ ...s, feeIndex: v }));
              }}
            />
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 12 }}>
          <div className="field">
            <label>金价参考（1 元 = 多少梦幻币，留空则用账本设置：{toWan(db.settings.goldPrice)} 万）</label>
            <WanInput
              value={saved.customGoldWan}
              onChange={(v) => setSaved((s) => ({ ...s, customGoldWan: v }))}
              placeholder={`默认 ${toWan(db.settings.goldPrice)}`}
            />
          </div>
          <div className="field">
            <label>当前换算比例</label>
            <input
              type="text"
              readOnly
              value={
                effectiveGoldPrice > 0
                  ? `1 元 = ${fmtCoin(effectiveGoldPrice)}（1 万 ≈ ${(10_000 / effectiveGoldPrice).toFixed(4)} 元）`
                  : "未设置金价"
              }
            />
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>
            逐级明细（{result.skillLabel} {result.currentLevel} → {result.targetLevel} 级）
          </h2>
          <span className="muted small">共 {result.levels.length} 级 · 学费指数 {result.feeIndex}</span>
        </div>

        <div className="viz-table-wrap" style={{ maxHeight: 420 }}>
          <table className="table viz-table">
            <thead>
              <tr>
                <th>等级区间</th>
                <th>消耗经验</th>
                <th>消耗帮贡</th>
                <th>帮贡门槛</th>
                <th>角色等级要求</th>
                <th>消耗资材</th>
                <th>消耗金钱</th>
                <th>折算人民币</th>
              </tr>
            </thead>
            <tbody>
              {result.levels.map((row) => (
                <tr key={row.toLevel}>
                  <td>
                    <b>
                      {row.fromLevel} → {row.toLevel} 级
                    </b>
                  </td>
                  <td>{row.exp.toLocaleString()}</td>
                  <td>{row.banggongCost.toLocaleString()}</td>
                  <td>≥ {row.banggongRequired.toLocaleString()}</td>
                  <td>{row.playerLevel > 0 ? `≥ ${row.playerLevel} 级` : "无限制"}</td>
                  <td>{row.zicai}</td>
                  <td>{fmtCoin(row.costCoin)}</td>
                  <td>{row.costRmb !== null ? `¥${row.costRmb.toFixed(2)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>总计</td>
                <td>{result.total.exp.toLocaleString()}</td>
                <td>{result.total.banggongCost.toLocaleString()}</td>
                <td>≥ {result.total.banggongRequired.toLocaleString()}</td>
                <td>{result.total.playerLevel > 0 ? `≥ ${result.total.playerLevel} 级` : "无限制"}</td>
                <td>{result.total.zicai.toLocaleString()}</td>
                <td>{fmtCoin(result.total.costCoin)}</td>
                <td>{result.total.costRmb !== null ? `¥${result.total.costRmb.toFixed(2)}` : "—"}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>总计汇总</h2>
        </div>
        <div className="stats">
          <Stat label="总消耗经验" value={fmtCoin(result.total.exp)} sub={`${result.total.exp.toLocaleString()} 经验`} />
          <Stat
            label="总消耗帮贡"
            value={result.total.banggongCost.toLocaleString()}
            sub={`需帮贡门槛 ≥ ${result.total.banggongRequired.toLocaleString()}`}
          />
          <Stat
            label="总消耗资材"
            value={result.total.zicai.toLocaleString()}
            sub={result.total.playerLevel > 0 ? `目标需人物 ≥ ${result.total.playerLevel} 级` : "无角色等级限制"}
          />
          <Stat
            label="总消耗金钱"
            value={fmtCoin(result.total.costCoin)}
            sub={`学费指数 ${result.feeIndex}（优先扣储备金）`}
            tone="gold"
          />
          <Stat
            label="折算人民币"
            value={result.total.costRmb !== null ? `¥${result.total.costRmb.toFixed(2)}` : "—"}
            sub={effectiveGoldPrice > 0 ? `按 1元=${fmtCoin(effectiveGoldPrice)} 折算` : "请设置金价"}
            tone="gain"
          />
        </div>
        <ul className="fd-notes muted small">
          {result.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
