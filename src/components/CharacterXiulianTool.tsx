import { useEffect, useMemo, useState } from "react";
import { Stat, WanInput } from "./ui";
import { useStore } from "../store";
import { fmtCoin, fromWan, toWan } from "../utils";
import {
  CHARACTER_XIULIAN_TYPES,
  MAX_XIULIAN_LEVEL,
  calcCharacterXiulian,
  type CharacterXiulianType,
} from "../xiulian";

const LS_KEY = "mhxy-tools.character-xiulian.v1";

interface Saved {
  type: CharacterXiulianType;
  currentLevel: number;
  targetLevel: number;
  customGoldWan: string;
}

function load(): Saved {
  const fallback: Saved = { type: "attack", currentLevel: 0, targetLevel: 20, customGoldWan: "" };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return fallback;
    const r = raw as Record<string, unknown>;
    const type = CHARACTER_XIULIAN_TYPES.find((t) => t.key === r.type)?.key ?? "attack";
    const cur =
      typeof r.currentLevel === "number" && Number.isFinite(r.currentLevel)
        ? Math.max(0, Math.min(MAX_XIULIAN_LEVEL - 1, Math.floor(r.currentLevel)))
        : 0;
    const tgt =
      typeof r.targetLevel === "number" && Number.isFinite(r.targetLevel)
        ? Math.max(cur + 1, Math.min(MAX_XIULIAN_LEVEL, Math.floor(r.targetLevel)))
        : Math.max(cur + 1, 20);
    const customGoldWan = typeof r.customGoldWan === "string" ? r.customGoldWan : "";
    return { type, currentLevel: cur, targetLevel: tgt, customGoldWan };
  } catch {
    return fallback;
  }
}

export function CharacterXiulianTool() {
  const { db } = useStore();
  const [saved, setSaved] = useState(load);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(saved));
    } catch {
      // 忽略本地草稿写入失败
    }
  }, [saved]);

  const customGold = fromWan(saved.customGoldWan);
  const effectiveGoldPrice = customGold && customGold > 0 ? customGold : db.settings.goldPrice;

  const result = useMemo(
    () => calcCharacterXiulian(saved.type, saved.currentLevel, saved.targetLevel, effectiveGoldPrice),
    [saved.type, saved.currentLevel, saved.targetLevel, effectiveGoldPrice],
  );

  const meta = CHARACTER_XIULIAN_TYPES.find((t) => t.key === saved.type) ?? CHARACTER_XIULIAN_TYPES[0];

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
          <h2>人物修炼参数</h2>
          <span className="muted small">{meta.effect}</span>
        </div>

        <div className="seg fd-skills">
          {CHARACTER_XIULIAN_TYPES.map((t) => (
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
            <label>单次点修消耗</label>
            <input type="text" readOnly value={`${fmtCoin(meta.costPerClick)} 两 + 5 资材（+10 经验）`} />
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
          <span className="muted small">共 {result.levels.length} 级</span>
        </div>

        <div className="viz-table-wrap" style={{ maxHeight: 420 }}>
          <table className="table viz-table">
            <thead>
              <tr>
                <th>等级区间</th>
                <th>所需修炼经验</th>
                <th>点修次数</th>
                <th>角色等级要求</th>
                <th>需要达到帮贡</th>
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
                  <td>{row.clicks.toLocaleString()} 次</td>
                  <td>≥ {row.playerLevel} 级{row.toLevel > 20 ? "（需飞升/化圣）" : ""}</td>
                  <td>{row.banggongRequired.toLocaleString()}</td>
                  <td>{row.zicai.toLocaleString()}</td>
                  <td>{fmtCoin(row.costCoin)}</td>
                  <td>{row.costRmb !== null ? `¥${row.costRmb.toFixed(2)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>总计</td>
                <td>{result.total.exp.toLocaleString()}</td>
                <td>{result.total.clicks.toLocaleString()} 次</td>
                <td>≥ {result.total.playerLevel} 级</td>
                <td>{result.total.banggongRequired.toLocaleString()}</td>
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
          <Stat label="总需修炼经验" value={result.total.exp.toLocaleString()} sub={`共点修 ${result.total.clicks.toLocaleString()} 次`} />
          <Stat label="目标角色等级" value={`≥ ${result.total.playerLevel} 级`} sub={result.total.playerLevel > 120 ? "21~25级需突破上限" : "常规帮派点修要求"} />
          <Stat label="需要达到帮贡" value={result.total.banggongRequired.toLocaleString()} sub="历史总帮贡门槛（不扣除）" />
          <Stat label="总消耗资材" value={result.total.zicai.toLocaleString()} sub="每次点修消耗 5 点" />
          <Stat label="总消耗金钱" value={fmtCoin(result.total.costCoin)} sub={`${result.total.costCoin.toLocaleString()} 两`} tone="gold" />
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
