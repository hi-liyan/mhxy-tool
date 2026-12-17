import { useEffect, useMemo, useState } from "react";
import { Stat, WanInput } from "./ui";
import { useStore } from "../store";
import { fmtCoin, fromWan, toWan } from "../utils";
import {
  MAX_FRUITS_PER_DAY,
  MAX_XIULIAN_LEVEL,
  PET_XIULIAN_TYPES,
  calcPetXiulian,
  type PetXiulianType,
} from "../xiulian";

const LS_KEY = "mhxy-tools.pet-xiulian.v1";

interface Saved {
  type: PetXiulianType;
  currentLevel: number;
  targetLevel: number;
  fruitPriceWan: string;
  customGoldWan: string;
}

function load(): Saved {
  const fallback: Saved = {
    type: "attack",
    currentLevel: 0,
    targetLevel: 20,
    fruitPriceWan: "75",
    customGoldWan: "",
  };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return fallback;
    const r = raw as Record<string, unknown>;
    const type = PET_XIULIAN_TYPES.find((t) => t.key === r.type)?.key ?? "attack";
    const cur =
      typeof r.currentLevel === "number" && Number.isFinite(r.currentLevel)
        ? Math.max(0, Math.min(MAX_XIULIAN_LEVEL - 1, Math.floor(r.currentLevel)))
        : 0;
    const tgt =
      typeof r.targetLevel === "number" && Number.isFinite(r.targetLevel)
        ? Math.max(cur + 1, Math.min(MAX_XIULIAN_LEVEL, Math.floor(r.targetLevel)))
        : Math.max(cur + 1, 20);
    const fruitPriceWan = typeof r.fruitPriceWan === "string" ? r.fruitPriceWan : "75";
    const customGoldWan = typeof r.customGoldWan === "string" ? r.customGoldWan : "";
    return { type, currentLevel: cur, targetLevel: tgt, fruitPriceWan, customGoldWan };
  } catch {
    return fallback;
  }
}

export function PetXiulianTool() {
  const { db } = useStore();
  const [saved, setSaved] = useState(load);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(saved));
    } catch {
      // 忽略本地草稿写入失败
    }
  }, [saved]);

  const fruitPriceCoin = fromWan(saved.fruitPriceWan) ?? 0;
  const customGold = fromWan(saved.customGoldWan);
  const effectiveGoldPrice = customGold && customGold > 0 ? customGold : db.settings.goldPrice;

  const result = useMemo(
    () => calcPetXiulian(saved.type, saved.currentLevel, saved.targetLevel, fruitPriceCoin, effectiveGoldPrice),
    [saved.type, saved.currentLevel, saved.targetLevel, fruitPriceCoin, effectiveGoldPrice],
  );

  const meta = PET_XIULIAN_TYPES.find((t) => t.key === saved.type) ?? PET_XIULIAN_TYPES[0];

  const handleCurrentChange = (nextCur: number) => {
    const cur = Math.max(0, Math.min(MAX_XIULIAN_LEVEL - 1, nextCur));
    setSaved((s) => ({
      ...s,
      currentLevel: cur,
      targetLevel: s.targetLevel <= cur ? Math.min(MAX_XIULIAN_LEVEL, cur + 1) : s.targetLevel,
    }));
  };

  const handleTargetChange = (nextTgt: number) => {
    const tgt = Math.max(saved.currentLevel + 1, Math.min(MAX_XIULIAN_LEVEL, nextTgt));
    setSaved((s) => ({ ...s, targetLevel: tgt }));
  };

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>召唤兽修炼参数</h2>
          <span className="muted small">{meta.effect}</span>
        </div>

        <div className="seg fd-skills">
          {PET_XIULIAN_TYPES.map((t) => (
            <button
              key={t.key}
              className={t.key === saved.type ? "active" : ""}
              onClick={() => setSaved((s) => ({ ...s, type: t.key }))}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid-3">
          <div className="field">
            <label>当前修炼等级</label>
            <select value={saved.currentLevel} onChange={(e) => handleCurrentChange(Number(e.target.value))}>
              {Array.from({ length: MAX_XIULIAN_LEVEL }, (_, i) => i).map((lv) => (
                <option key={lv} value={lv}>
                  {lv} 级
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>目标修炼等级</label>
            <select value={saved.targetLevel} onChange={(e) => handleTargetChange(Number(e.target.value))}>
              {Array.from({ length: MAX_XIULIAN_LEVEL - saved.currentLevel }, (_, i) => saved.currentLevel + 1 + i).map(
                (lv) => (
                  <option key={lv} value={lv}>
                    {lv} 级
                  </option>
                ),
              )}
            </select>
          </div>
          <div className="field">
            <label>修炼果单价</label>
            <WanInput
              value={saved.fruitPriceWan}
              onChange={(v) => setSaved((s) => ({ ...s, fruitPriceWan: v }))}
              placeholder="例如 75"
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
            逐级明细（{result.typeLabel} {result.currentLevel} → {result.targetLevel} 级）
          </h2>
          <span className="muted small">余数经验自动顺延至下一级</span>
        </div>

        <div className="viz-table-wrap" style={{ maxHeight: 420 }}>
          <table className="table viz-table">
            <thead>
              <tr>
                <th>等级区间</th>
                <th>所需修炼经验</th>
                <th>角色等级要求</th>
                <th>需吃修炼果</th>
                <th>本级余出经验</th>
                <th>折算梦幻币</th>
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
                  <td>{row.playerLevelText}</td>
                  <td>{row.fruits.toLocaleString()} 个</td>
                  <td className={row.carryOutExp === 0 ? "is-zero" : ""}>+{row.carryOutExp}</td>
                  <td>{fruitPriceCoin > 0 ? fmtCoin(row.costCoin) : "—"}</td>
                  <td>{row.costRmb !== null ? `¥${row.costRmb.toFixed(2)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>总计</td>
                <td>{result.total.exp.toLocaleString()}</td>
                <td>{result.total.playerLevelText}</td>
                <td>{result.total.fruits.toLocaleString()} 个</td>
                <td>+{result.total.carryOutExp}</td>
                <td>{fruitPriceCoin > 0 ? fmtCoin(result.total.costCoin) : "—"}</td>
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
          <Stat
            label="总需修炼经验"
            value={result.total.exp.toLocaleString()}
            sub={`结转余出 ${result.total.carryOutExp} 经验`}
          />
          <Stat label="角色等级要求" value={result.total.playerLevelText} sub="吃修炼果需 ≥65 级" />
          <Stat
            label="共需修炼果"
            value={`${result.total.fruits.toLocaleString()} 个`}
            sub={`每日最多 ${MAX_FRUITS_PER_DAY} 个 · 至少 ${result.total.minDays} 天`}
          />
          <Stat
            label="折算梦幻币"
            value={fruitPriceCoin > 0 ? fmtCoin(result.total.costCoin) : "未填单价"}
            sub={fruitPriceCoin > 0 ? `单价 ${fmtCoin(fruitPriceCoin)} / 个` : "请输入修炼果单价"}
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
