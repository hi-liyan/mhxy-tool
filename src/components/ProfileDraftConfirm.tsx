import { useEffect, useState } from "react";
import { GROWTH_STAGES, SECT_LIST } from "../characterData";
import { buildProfileDraft, type ProfileDraftItem } from "../profileDraft";
import type { Account, CharacterTreasure, GrowthStage } from "../types";
import { fmtCoin, fromWan, toWan, uid } from "../utils";
import { WanInput } from "./ui";

interface ProfileDraftConfirmProps {
  callId: string;
  argsJson: string;
  accounts: Account[];
  onConfirm: (items: ProfileDraftItem[], account: Account) => void;
  onCancel: (reason?: string) => void;
}

export function ProfileDraftConfirm({
  callId,
  argsJson,
  accounts,
  onConfirm,
  onCancel,
}: ProfileDraftConfirmProps) {
  const parsed = (() => {
    try {
      return JSON.parse(argsJson) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();

  const accId = typeof parsed.account_id === "string" ? parsed.account_id.trim() : "";
  const accName = typeof parsed.account_name === "string" ? parsed.account_name.trim() : "";
  const targetAccount = accounts.find((a) => (accId ? a.id === accId : a.name === accName));
  const patch =
    parsed.patch && typeof parsed.patch === "object" ? (parsed.patch as Record<string, unknown>) : {};

  const [draftItems, setDraftItems] = useState<ProfileDraftItem[]>(() =>
    targetAccount ? buildProfileDraft(targetAccount.profile, patch, uid) : [],
  );

  // 当同一位置切换到新的待确认 callId 时重建本地草稿
  useEffect(() => {
    setDraftItems(targetAccount ? buildProfileDraft(targetAccount.profile, patch, uid) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId]);

  if (!targetAccount) {
    return (
      <div className="ai-confirm-card">
        <div className="ai-confirm-title">待确认操作：更新角色档案（草稿）</div>
        <div className="ai-confirm-body">未找到匹配账号：{accName || accId || "未知账号"}</div>
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button type="button" className="btn small" onClick={() => onCancel(`未找到账号：${accName || accId}`)}>
            关闭
          </button>
        </div>
      </div>
    );
  }

  const selectedCount = draftItems.filter((it) => it.selected).length;
  const allSelected = draftItems.length > 0 && selectedCount === draftItems.length;

  const toggleAll = () => {
    const next = !allSelected;
    setDraftItems((prev) => prev.map((it) => ({ ...it, selected: next })));
  };

  const toggleItem = (id: string) => {
    setDraftItems((prev) => prev.map((it) => (it.id === id ? { ...it, selected: !it.selected } : it)));
  };

  const updateItemNewValue = (id: string, nextVal: unknown) => {
    setDraftItems((prev) => prev.map((it) => (it.id === id ? { ...it, newValue: nextVal } : it)));
  };

  return (
    <div className="ai-confirm-card ai-draft-card" data-tauri-drag-region="false">
      <div className="ai-draft-head">
        <div>
          <div className="ai-confirm-title">角色档案修改草稿 · {targetAccount.name}</div>
          <div className="muted small">以下变更将在本地写入，确认前可勾选或直接微调数值</div>
        </div>
        {draftItems.length > 1 && (
          <button type="button" className="btn small" onClick={toggleAll}>
            {allSelected ? "取消全选" : "全选"}（{selectedCount}/{draftItems.length}）
          </button>
        )}
      </div>

      {draftItems.length === 0 ? (
        <div className="ai-draft-empty">
          拟修改的属性与当前本地档案一致（或无可识别的变更字段），无需写入。
        </div>
      ) : (
        <div className="ai-draft-list">
          {draftItems.map((item) => (
            <div key={item.id} className={`ai-draft-row ${item.selected ? "" : "is-unselected"}`}>
              <label className="ai-draft-check">
                <input
                  type="checkbox"
                  checked={item.selected}
                  onChange={() => toggleItem(item.id)}
                />
                <span className="ai-draft-section">{item.sectionLabel}</span>
                <span className="ai-draft-field">{item.fieldLabel}</span>
              </label>

              <div className="ai-draft-diff">
                {item.subChanges && item.subChanges.length > 0 ? (
                  <div className="ai-draft-sublist">
                    {item.subChanges.map((sub, idx) => (
                      <div key={idx} className="ai-draft-subrow">
                        <span className="ai-draft-sublabel">{sub.label}：</span>
                        <span className="ai-draft-old">{sub.oldText}</span>
                        <span className="ai-draft-arrow">→</span>
                        <span className="ai-draft-new">{sub.newText}</span>
                      </div>
                    ))}
                    {item.kind === "treasure" && (
                      <div className="ai-draft-quickedit">
                        {(() => {
                          const tr = item.newValue as CharacterTreasure;
                          return (
                            <>
                              <label className="small muted">
                                层数：
                                <input
                                  type="number"
                                  min={0}
                                  className="ai-draft-input num"
                                  value={tr.level}
                                  onChange={(e) => {
                                    const n = Math.max(0, Math.trunc(Number(e.target.value) || 0));
                                    updateItemNewValue(item.id, { ...tr, level: n });
                                  }}
                                />
                              </label>
                              <label className="row small muted" style={{ gap: 4, cursor: "pointer" }}>
                                <input
                                  type="checkbox"
                                  checked={tr.equipped}
                                  onChange={(e) =>
                                    updateItemNewValue(item.id, { ...tr, equipped: e.target.checked })
                                  }
                                />
                                佩戴
                              </label>
                            </>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="ai-draft-values">
                    <span className="ai-draft-old" title="当前值">
                      {item.kind === "coin" ? fmtCoin(Number(item.oldValue ?? 0)) : item.oldDisplay}
                    </span>
                    <span className="ai-draft-arrow">→</span>
                    <div className="ai-draft-editor">
                      {item.kind === "number" && (
                        <input
                          type="number"
                          min={0}
                          max={item.max}
                          className="ai-draft-input num"
                          value={Number(item.newValue ?? 0)}
                          onChange={(e) => {
                            const raw = Math.max(0, Math.trunc(Number(e.target.value) || 0));
                            const val = item.max !== undefined ? Math.min(item.max, raw) : raw;
                            updateItemNewValue(item.id, val);
                          }}
                        />
                      )}
                      {item.kind === "sect_skill" && (
                        <input
                          type="number"
                          min={0}
                          max={item.max}
                          className="ai-draft-input num"
                          value={(item.newValue as { level: number }).level}
                          onChange={(e) => {
                            const raw = Math.max(0, Math.trunc(Number(e.target.value) || 0));
                            const val = item.max !== undefined ? Math.min(item.max, raw) : raw;
                            const cur = item.newValue as { name: string; level: number; isMain: boolean };
                            updateItemNewValue(item.id, { ...cur, level: val });
                          }}
                        />
                      )}
                      {item.kind === "coin" && (
                        <WanInput
                          value={toWan(Number(item.newValue ?? 0))}
                          onChange={(v) => {
                            const coins = fromWan(v) ?? 0;
                            updateItemNewValue(item.id, coins);
                          }}
                        />
                      )}
                      {item.kind === "string" && item.fieldKey === "sect" && (
                        <select
                          className="ai-draft-input"
                          value={String(item.newValue ?? "")}
                          onChange={(e) => updateItemNewValue(item.id, e.target.value)}
                        >
                          {!SECT_LIST.some((s) => s.name === String(item.newValue ?? "")) && (
                            <option value={String(item.newValue ?? "")}>{String(item.newValue ?? "")}</option>
                          )}
                          {SECT_LIST.map((s) => (
                            <option key={s.name} value={s.name}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      )}
                      {item.kind === "string" && item.fieldKey !== "sect" && (
                        <input
                          type="text"
                          className="ai-draft-input text"
                          value={String(item.newValue ?? "")}
                          onChange={(e) => updateItemNewValue(item.id, e.target.value)}
                        />
                      )}
                      {item.kind === "stage" && (
                        <select
                          className="ai-draft-input"
                          value={String(item.newValue ?? "normal")}
                          onChange={(e) => updateItemNewValue(item.id, e.target.value as GrowthStage)}
                        >
                          {GROWTH_STAGES.map((g) => (
                            <option key={g.value} value={g.value}>
                              {g.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {item.kind === "meridian_nodes" && (
                        <span className="ai-draft-new">
                          {(item.newValue as number[]).map((n, i) => `${i + 1}:${n || "-"}`).join(" ")}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        {draftItems.length > 0 && (
          <button
            type="button"
            className="btn primary small"
            disabled={selectedCount === 0}
            onClick={() => onConfirm(draftItems, targetAccount)}
          >
            确认写入档案（{selectedCount} 项）
          </button>
        )}
        <button
          type="button"
          className="btn small"
          onClick={() =>
            onCancel(draftItems.length === 0 ? "档案内容已一致，无需更新" : "用户取消了该操作")
          }
        >
          {draftItems.length === 0 ? "关闭" : "取消"}
        </button>
      </div>
    </div>
  );
}
