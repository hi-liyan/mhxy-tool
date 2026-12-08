import { useMemo, useState, type ReactNode } from "react";
import type { Item } from "../types";
import { useStore } from "../store";
import { applyItemPrice, fmtCoin, fmtDate, fmtDateTime, fromWan, resizeImage, toWan, uid } from "../utils";
import { matchPinyin } from "../pinyin";
import { PriceTrendChart } from "./charts";
import { ClearableInput, Modal, WanInput, useUi } from "./ui";

export function ItemIcon({ item, name, size = 44 }: { item?: Pick<Item, "name" | "image">; name?: string; size?: number }) {
  const label = item?.name ?? name ?? "?";
  if (item?.image) {
    return <img className="item-icon" src={item.image} alt={label} style={{ width: size, height: size }} />;
  }
  // 没有图片时：统一的宣纸底 + 描金边 + 楷体首字
  return (
    <div className="item-icon placeholder" style={{ width: size, height: size, fontSize: size * 0.5 }}>
      {label.slice(0, 1)}
    </div>
  );
}

/** 新建 / 编辑物品 */
export function ItemEditor({
  item,
  template,
  initialName = "",
  onClose,
  onSaved,
}: {
  item?: Item;
  template?: Item;
  initialName?: string;
  onClose: () => void;
  onSaved?: (item: Item) => void;
}) {
  const { items: allItems, db, update } = useStore();
  const { confirm, toast } = useUi();
  const [name, setName] = useState(item?.name ?? template?.name ?? initialName);
  const [value, setValue] = useState(item ? toWan(item.value) : "");
  const [priceNote, setPriceNote] = useState("");
  const [image, setImage] = useState<string | undefined>(item?.image ?? template?.image);
  const [description, setDescription] = useState(item?.description ?? template?.description ?? "");
  const [saving, setSaving] = useState(false);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [iconQuery, setIconQuery] = useState("");

  const pickImage = async (file?: Blob | null) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      setImage(await resizeImage(file));
    } catch (e) {
      toast(String(e), "err");
    }
  };

  const save = async () => {
    if (saving) return;
    const n = name.trim();
    if (!n) return toast("请填写物品名称", "err");
    const v = value.trim() === "" ? 0 : fromWan(value);
    if (v === null) return toast("估值格式不正确", "err");
    if (db.items.some((x) => x.name === n && x.id !== item?.id)) return toast("已存在同名物品", "err");

    setSaving(true);
    let storedImage = image;
    try {
      if (storedImage && !storedImage.startsWith("data:")) {
        const response = await fetch(storedImage);
        if (!response.ok) throw new Error("无法读取模板图片");
        storedImage = await resizeImage(await response.blob());
      }
    } catch (e) {
      toast(`保存图片失败：${String(e)}`, "err");
      setSaving(false);
      return;
    }
    let id = item?.id;
    if (!id) {
      do { id = `user:${uid()}`; } while (db.items.some((entry) => entry.id === id));
    }
    const saved: Item = {
      id,
      name: n,
      value: item?.value ?? 0,
      image: storedImage,
      createdAt: item?.createdAt ?? Date.now(),
      description: description.trim() || undefined,
      templateId: item?.templateId ?? template?.id,
    };
    update((d) => {
      const i = d.items.findIndex((x) => x.id === saved.id);
      if (i >= 0) d.items[i] = saved;
      else d.items.push(saved);
      applyItemPrice(d, saved, v, priceNote);
    });
    toast(item ? "已保存" : "已添加物品");
    onSaved?.(saved);
    onClose();
  };

  const remove = async () => {
    if (!item) return;
    const ok = await confirm({
      title: "删除物品",
      message: `确定删除「${item.name}」？历史记录中已记录的掉落会保留名称和当时的估值。`,
      okText: "删除",
      danger: true,
    });
    if (!ok) return;
    update((d) => {
      d.items = d.items.filter((x) => x.id !== item.id);
    });
    onClose();
  };

  return (
    <Modal
      title={item ? "编辑物品" : "新建物品"}
      onClose={onClose}
      width={item ? 540 : 480}
      footer={
        <>
          {item && (
            <button className="btn danger ghost" style={{ marginRight: "auto" }} onClick={remove}>
              删除
            </button>
          )}
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save} disabled={saving}>
            {saving ? "保存中…" : "保存"}
          </button>
        </>
      }
    >
      <div className="item-editor" onPaste={(e) => pickImage(e.clipboardData.files[0])}>
        <label
          className="image-drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pickImage(e.dataTransfer.files[0]);
          }}
        >
          {image ? <img src={image} alt="" /> : <span>点击 / 拖入 / 粘贴图片</span>}
          <input type="file" accept="image/*" hidden onChange={(e) => pickImage(e.target.files?.[0])} />
        </label>
        <div className="form">
          <div className="field">
            <label>名称</label>
            <input value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
          </div>
            <div className="field"><label>描述（可选）</label><input value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          <div className="field">
            <label>大概价值</label>
            <WanInput value={value} onChange={setValue} placeholder="0" onEnter={save} />
          </div>
          {(item ? (fromWan(value.trim() || "0") ?? item.value) !== item.value : (fromWan(value.trim() || "0") ?? 0) > 0) && (
            <div className="field">
              <label>改价备注（可选）</label>
              <input
                value={priceNote}
                maxLength={500}
                onChange={(e) => setPriceNote(e.target.value)}
                placeholder="例如：周末比武需求涨价"
                onKeyDown={(e) => e.key === "Enter" && save()}
              />
            </div>
          )}
          <div className="row" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => { setIconQuery(""); setPickingIcon(true); }}>
              从系统模板选图
            </button>
            {image && (
              <button type="button" className="link" onClick={() => setImage(undefined)}>
                移除图片
              </button>
            )}
          </div>
          <p className="muted small">提示：截图游戏内物品图标后，在此窗口按 ⌘V / Ctrl+V 即可粘贴。</p>
        </div>
      </div>
      {item && <ItemPriceTrend item={item} />}
      {pickingIcon && (
        <Modal title="从系统模板选图" onClose={() => setPickingIcon(false)} width={600}>
          <div className="picker-filters">
            <ClearableInput className="search" placeholder="搜索系统物品…" value={iconQuery} onChange={setIconQuery} autoFocus />
          </div>
          <div className="picker-grid template-grid">
            {allItems
              .filter((x) => x.origin === "system" && Boolean(x.image) && matchPinyin(x.name, iconQuery))
              .map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="picker-cell"
                  title={tpl.name}
                  onClick={() => {
                    setImage(tpl.image);
                    setPickingIcon(false);
                  }}
                >
                  <ItemIcon item={tpl} size={36} />
                  <span className="name">{tpl.name}</span>
                </button>
              ))}
          </div>
        </Modal>
      )}
    </Modal>
  );
}

/** 选择系统模板或从空白创建；模板本身不会被修改。 */
export function ItemCreation({ initialName = "", onClose, onSaved }: {
  initialName?: string;
  onClose: () => void;
  onSaved?: (item: Item) => void;
}) {
  const { items } = useStore();
  const [query, setQuery] = useState(initialName);
  const [selected, setSelected] = useState<Item | "blank" | null>(null);
  const templates = items.filter((item) => item.origin === "system" && matchPinyin(item.name, query));

  if (selected) return <ItemEditor template={selected === "blank" ? undefined : selected} initialName={initialName} onClose={onClose} onSaved={onSaved} />;

  return (
    <Modal title="新建物品" onClose={onClose} width={680} footer={<>
      <button className="btn" onClick={onClose}>取消</button>
      <button className="btn primary" onClick={() => setSelected("blank")}>从空白创建</button>
    </>}>
      <p className="muted small template-hint">选择系统物品作为模板，创建后可修改名称和图片。</p>
      <div className="picker-filters">
        <ClearableInput className="search" placeholder="搜索系统模板…" value={query} onChange={setQuery} autoFocus />
      </div>
      <div className="picker-grid template-grid">
        {templates.map((template) => <button key={template.id} className="picker-cell" title={template.name} onClick={() => setSelected(template)}>
          <ItemIcon item={template} size={36} /><span className="name">{template.name}</span>
        </button>)}
      </div>
      {templates.length === 0 && <p className="muted small">没有找到模板，可以从空白创建。</p>}
    </Modal>
  );
}

/** 可搜索的物品选择网格，支持就地新建与双击快捷记录 */
export function ItemPicker({
  selectedId,
  onSelect,
  onQuickAdd,
  header,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
  onQuickAdd?: (id: string) => void;
  header?: ReactNode;
}) {
  const { db, items } = useStore();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState<string | null>(null);

  // 常用的排前面：按历史掉落次数排序
  const usage = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of db.sessions) for (const d of s.drops) if (d.kind === "item") m.set(d.itemId, (m.get(d.itemId) ?? 0) + 1);
    return m;
  }, [db.sessions]);

  const list = useMemo(() => {
    const kw = q.trim();
    return items
      .filter((x) => x.origin === "user" && matchPinyin(x.name, kw))
      .sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0) || a.name.localeCompare(b.name, "zh"));
  }, [items, q, usage]);

  const kw = q.trim();
  const exact = items.some((x) => x.origin === "user" && x.name === kw);

  return (
    <div className="picker">
      <div className="picker-filters">
        <ClearableInput className="search" placeholder="搜索物品 / 拼音首字母…" value={q} onChange={setQ} />
      </div>
      {header}
      <div className="picker-grid">
        {list.map((it) => (
          <button
            key={it.id}
            type="button"
            className={`picker-cell ${selectedId === it.id ? "active" : ""}`}
            onClick={() => onSelect(it.id)}
            onDoubleClick={() => onQuickAdd?.(it.id)}
            title={`${it.name}${onQuickAdd ? "（双击直接记录 ×1）" : ""}`}
          >
            <ItemIcon item={it} size={28} />
            <span className="name">{it.name}</span>
            <span className="val">{fmtCoin(it.value)}</span>
          </button>
        ))}
        <button className="picker-cell add" onClick={() => setCreating(exact ? "" : kw)}>
          <span className="plus">＋</span>
          <span className="name">{kw && !exact ? `新建「${kw}」` : "新建物品"}</span>
        </button>
      </div>
      {creating !== null && (
        <ItemCreation
          initialName={creating}
          onClose={() => setCreating(null)}
          onSaved={(it) => {
            setQ("");
            onSelect(it.id);
          }}
        />
      )}
    </div>
  );
}

/** 物品价格变化趋势与历史记录 */
export function ItemPriceTrend({ item }: { item: Item }) {
  const { db } = useStore();
  const records = useMemo(
    () => db.itemPriceHistory.filter((r) => r.itemId === item.id).sort((a, b) => a.changedAt - b.changedAt),
    [db.itemPriceHistory, item.id],
  );

  const delta = useMemo(() => {
    if (records.length === 0) return null;
    const last = records[records.length - 1];
    const prevPrice = last.oldValue ?? (records.length >= 2 ? records[records.length - 2].newValue : null);
    if (prevPrice == null || prevPrice <= 0) return null;
    return last.newValue - prevPrice;
  }, [records]);

  const chartPoints = useMemo(() => {
    if (records.length === 0) {
      return item.value > 0
        ? [{ price: item.value, label: fmtDate(item.createdAt || Date.now()), fullLabel: fmtDateTime(item.createdAt || Date.now()) }]
        : [];
    }
    const pts: { price: number; label: string; fullLabel: string }[] = [];
    const firstOld = records[0].oldValue;
    if (firstOld != null && firstOld > 0) {
      pts.push({ price: firstOld, label: "调价前", fullLabel: "调价前估值" });
    }
    for (const r of records) {
      pts.push({
        price: r.newValue,
        label: fmtDate(r.changedAt),
        fullLabel: fmtDateTime(r.changedAt),
      });
    }
    return pts;
  }, [records, item.value, item.createdAt]);

  const reversed = useMemo(() => [...records].reverse(), [records]);

  return (
    <div className="price-trend">
      <div className="price-trend-head">
        <span className="price-trend-title">价格变化趋势</span>
        {delta !== null && delta !== 0 && (
          <span className={`small ${delta > 0 ? "gain" : "loss"}`}>
            较上次 {delta > 0 ? `+${fmtCoin(delta)}` : fmtCoin(delta)}
          </span>
        )}
      </div>
      {records.length === 0 ? (
        item.value > 0 ? (
          <p className="muted small">
            当前估值：{fmtCoin(item.value)}（修改单价后可查看变化趋势）
          </p>
        ) : (
          <p className="muted small">暂无价格记录，填写单价保存后开始记录。</p>
        )
      ) : (
        <>
          {chartPoints.length >= 2 && <PriceTrendChart points={chartPoints} fmt={fmtCoin} />}
          <div className="price-history-list">
            {reversed.map((r, i) => {
              const prev = r.oldValue ?? reversed[i + 1]?.newValue ?? null;
              const diff = prev != null && prev > 0 ? r.newValue - prev : null;
              return (
                <div key={r.id} className="price-history-item">
                  <div className="price-history-row">
                    <span className="muted small">{fmtDateTime(r.changedAt)}</span>
                    <span className="gold">{fmtCoin(r.newValue)}</span>
                    <span className={`small ${diff !== null && diff > 0 ? "gain" : diff !== null && diff < 0 ? "loss" : "muted"}`}>
                      {diff === null ? "初始" : diff === 0 ? "未调价" : diff > 0 ? `+${fmtCoin(diff)}` : fmtCoin(diff)}
                    </span>
                  </div>
                  {r.note && <div className="price-history-note muted small">{r.note}</div>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** 快速更新物品单价（含价格趋势） */
export function PriceUpdateModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const { update } = useStore();
  const { toast } = useUi();
  const [price, setPrice] = useState(toWan(item.value));
  const [note, setNote] = useState("");

  const save = () => {
    const v = price.trim() === "" ? 0 : fromWan(price);
    if (v === null) return toast("单价格式不正确", "err");
    update((d) => {
      const entry = d.items.find((x) => x.id === item.id);
      if (entry) applyItemPrice(d, entry, v, note);
    });
    toast(`已更新「${item.name}」单价为 ${fmtCoin(v)}`);
    onClose();
  };

  return (
    <Modal
      title={`更新单价 · ${item.name}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={save}>
            保存单价
          </button>
        </>
      }
    >
      <div className="field">
        <label>新单价</label>
        <WanInput value={price} onChange={setPrice} placeholder="0" autoFocus onEnter={save} />
      </div>
      <div className="field">
        <label>改价备注（可选）</label>
        <input
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          placeholder="例如：周末比武需求涨价"
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
      </div>
      <ItemPriceTrend item={item} />
    </Modal>
  );
}
