import { useState } from "react";
import type { Drop, Item } from "../types";
import { useStore } from "../store";
import { applyItemPrice, dropValue, fmtCoin, fmtSignedCoin, fmtTime, fromSignedWan, fromWan, uid } from "../utils";
import { ItemIcon, ItemPicker, PriceUpdateModal } from "./items";
import { Modal, WanInput, useUi } from "./ui";

export const QUICK_WAN = [10, 50, 100, 500];

/** 录入梦幻币收支（支持填负值记录支出） */
export function CoinDropForm({ onAdd, defaultTime, autoFocus = false }: { onAdd: (d: Drop) => void; defaultTime?: () => number; autoFocus?: boolean }) {
  const { toast } = useUi();
  const [coin, setCoin] = useState("");
  const [note, setNote] = useState("");

  const addCoin = () => {
    const v = fromSignedWan(coin);
    if (v === null || v === 0) return toast("请输入非零梦幻币数量（支出填负值）", "err");
    onAdd({ id: uid(), time: defaultTime?.() ?? Date.now(), kind: "coin", coins: v, note: note.trim() || undefined });
    setCoin("");
    setNote("");
    toast(v < 0 ? `已记录支出 ${fmtCoin(Math.abs(v))} 梦幻币` : `已记录 ${fmtCoin(v)} 梦幻币`);
  };

  return (
    <div className="form drop-subform">
      <div className="row">
        <WanInput value={coin} onChange={setCoin} placeholder="多少万（支出填负值）" autoFocus={autoFocus} allowNegative onEnter={addCoin} />
        <button className="btn primary" onClick={addCoin}>
          记录
        </button>
      </div>
      <div className="quick">
        {QUICK_WAN.map((w) => (
          <button key={w} className="chip" onClick={() => setCoin(String((parseFloat(coin) || 0) + w))}>
            +{w}万
          </button>
        ))}
      </div>
      <input
        placeholder="备注（可选），如：抓鬼 / 点修 / 买装备"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && addCoin()}
      />
    </div>
  );
}

/** 录入物品收入 */
export function ItemDropForm({ onAdd, defaultTime }: { onAdd: (d: Drop) => void; defaultTime?: () => number }) {
  const { items, update } = useStore();
  const { toast } = useUi();
  const [itemId, setItemId] = useState<string | null>(null);
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<{ item: Item; qty: number; note?: string } | null>(null);
  const [price, setPrice] = useState("");
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);

  const time = () => defaultTime?.() ?? Date.now();

  const recordItem = (it: Item, n: number, unitValue: number, itemNote?: string) => {
    onAdd({
      id: uid(),
      time: time(),
      kind: "item",
      itemId: it.id,
      itemName: it.name,
      qty: n,
      unitValue,
      note: itemNote,
    });
    setQty("1");
    setNote("");
    toast(`已记录 ${it.name} ×${n}`);
  };

  const addItemById = (id: string, count: number) => {
    const it = items.find((x) => x.id === id && x.origin === "user");
    if (!it) return toast("请选择物品", "err");
    if (!Number.isFinite(count) || count <= 0) return toast("数量不正确", "err");
    const itemNote = note.trim() || undefined;
    if (it.value === 0) {
      setPrice("");
      setPending({ item: it, qty: count, note: itemNote });
      return;
    }
    recordItem(it, count, it.value, itemNote);
  };

  const addItem = () => {
    if (!itemId) return toast("请选择物品", "err");
    addItemById(itemId, parseInt(qty, 10));
  };

  const savePriceAndRecord = () => {
    if (!pending) return;
    const value = fromWan(price);
    if (value === null || value <= 0) return toast("请输入大于 0 的物品单价", "err");
    const current = items.find((item) => item.id === pending.item.id && item.origin === "user");
    if (!current) {
      setPending(null);
      return toast("物品不存在，请重新选择", "err");
    }
    update((d) => {
      const item = d.items.find((entry) => entry.id === current.id);
      if (item) applyItemPrice(d, item, value);
    });
    recordItem(current, pending.qty, value, pending.note);
    setPending(null);
  };

  const selected = items.find((x) => x.id === itemId);
  const editingPriceItem = editingPriceId ? items.find((x) => x.id === editingPriceId && x.origin === "user") : undefined;

  return (
    <div className="form drop-subform">
      <ItemPicker
        selectedId={itemId}
        onSelect={setItemId}
        onQuickAdd={(id) => addItemById(id, 1)}
        header={
          <div className="item-action-bar">
            <div className="selected-item">
              {selected ? (
                <>
                  <ItemIcon item={selected} size={24} />
                  <span className="selected-name" title={selected.name}>{selected.name}</span>
                  <span className="muted small nowrap">单价 {fmtCoin(selected.value)}</span>
                  <button type="button" className="link small nowrap" onClick={() => setEditingPriceId(selected.id)}>
                    改价
                  </button>
                </>
              ) : (
                <span className="muted small">点击选中，或双击直接记录 ×1</span>
              )}
            </div>
            <div className="item-action-controls">
              <div className="qty">
                <button className="icon-btn" onClick={() => setQty(String(Math.max(1, (parseInt(qty, 10) || 1) - 1)))}>
                  −
                </button>
                <input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addItem()} />
                <button className="icon-btn" onClick={() => setQty(String((parseInt(qty, 10) || 0) + 1))}>
                  ＋
                </button>
              </div>
              <button className="btn primary" onClick={addItem}>
                记录
              </button>
            </div>
          </div>
        }
      />
      <input placeholder="备注（可选），如：秘境 / 五宝" value={note} onChange={(e) => setNote(e.target.value)} />
      {pending && (
        <Modal title="填写物品价格" onClose={() => setPending(null)} width={400} footer={<>
          <button className="btn" onClick={() => setPending(null)}>取消</button>
          <button className="btn primary" onClick={savePriceAndRecord}>保存并记录</button>
        </>}>
          <p>「{pending.item.name}」还没有设置价格，请填写单价。</p>
          <div className="field">
            <label>物品单价</label>
            <WanInput value={price} onChange={setPrice} placeholder="请输入单价" autoFocus onEnter={savePriceAndRecord} />
          </div>
          <p className="muted small">价格会保存到物品库，供下次记账使用。</p>
        </Modal>
      )}
      {editingPriceItem && <PriceUpdateModal item={editingPriceItem} onClose={() => setEditingPriceId(null)} />}
    </div>
  );
}

/** 录入一条收入：梦幻币 或 物品（用于弹窗补录） */
export function DropForm({ onAdd, defaultTime }: { onAdd: (d: Drop) => void; defaultTime?: () => number }) {
  return (
    <div className="drop-form">
      <div className="drop-section">
        <div className="drop-section-head">
          <span className="drop-section-title">梦幻币</span>
        </div>
        <CoinDropForm onAdd={onAdd} defaultTime={defaultTime} autoFocus />
      </div>
      <div className="drop-section">
        <div className="drop-section-head">
          <span className="drop-section-title">物品</span>
          <span className="muted small">双击直接记录 ×1</span>
        </div>
        <ItemDropForm onAdd={onAdd} defaultTime={defaultTime} />
      </div>
    </div>
  );
}

/** 收支明细列表 */
export function DropList({ drops, onRemove }: { drops: Drop[]; onRemove?: (id: string) => void }) {
  const { items } = useStore();
  if (drops.length === 0) return <div className="empty">还没有收支记录</div>;
  const sorted = [...drops].sort((a, b) => b.time - a.time);
  return (
    <ul className="drop-list">
      {sorted.map((d) => {
        const item = d.kind === "item" ? items.find((x) => x.id === d.itemId) : undefined;
        const val = dropValue(d);
        const isOut = d.kind === "coin" && d.coins < 0;
        return (
          <li key={d.id}>
            <span className="time">{fmtTime(d.time)}</span>
            {d.kind === "coin" ? (
              <>
                <div className={`coin-icon ${isOut ? "out" : ""}`}>{isOut ? "支" : "币"}</div>
                <span className="title">{isOut ? "梦幻币支出" : "梦幻币"}</span>
              </>
            ) : (
              <>
                <ItemIcon item={item} name={d.itemName} size={28} />
                <span className="title">
                  {d.itemName} <b>×{d.qty}</b>
                  {d.qty > 1 && <span className="muted small"> @{fmtCoin(d.unitValue)}</span>}
                </span>
              </>
            )}
            {d.note && <span className="note">{d.note}</span>}
            <span className={`amount ${val < 0 ? "loss" : "gain"}`}>{fmtSignedCoin(val)}</span>
            {onRemove && (
              <button className="icon-btn del" onClick={() => onRemove(d.id)} title="删除">
                ✕
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
