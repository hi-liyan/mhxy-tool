import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyPetPullSelection,
  commitPetAttrSync,
  createInMoodPetAsset,
  fetchInMoodBooks,
  fetchInMoodMhxyAssets,
  getInMoodAsset,
  mapInMoodAssetToPetEquip,
  mapInMoodAssetToPetProfile,
  preparePetAttrSync,
  preparePetPullPreview,
  toFiniteNumber,
  type InMoodAccountBook,
  type InMoodAsset,
  type PetAttrSyncPreview,
  type PetPullPreview,
} from "../inmoodAssets";
import { isPetEquipBlank } from "../petData";
import { useStore } from "../store";
import type { Pet } from "../types";
import { Field, Modal, NumberInput, useUi } from "./ui";

type BindStrategy = "link_only" | "push_profile" | "pull_profile";

function todayYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function statusLabel(status?: string): string {
  if (status === "sold") return "已卖出";
  if (status === "retired") return "已退役";
  return "在用";
}

function fmtYuan(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  return `¥${n.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
}

export function PetAssetCard({ pet }: { pet: Pet }) {
  const { db, auth, update, updateAuthSession } = useStore();
  const { confirm, toast } = useUi();

  const [busy, setBusy] = useState(false);
  const [books, setBooks] = useState<InMoodAccountBook[]>([]);
  const [selectedBookUuid, setSelectedBookUuid] = useState<string>(db.settings.inmoodBookUuid || "");

  // 关联已有资产弹窗
  const [bindOpen, setBindOpen] = useState(false);
  const [assets, setAssets] = useState<InMoodAsset[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [pickedUuid, setPickedUuid] = useState<string>("");
  const [bindStrategy, setBindStrategy] = useState<BindStrategy>("link_only");

  // 一键建档弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState<string>(() => todayYmd());
  const [purchasePrice, setPurchasePrice] = useState<number>(0);
  const [serverName, setServerName] = useState<string>("");

  // 双向同步差异预览弹窗
  const [pushPreview, setPushPreview] = useState<PetAttrSyncPreview | null>(null);
  const [pullPreview, setPullPreview] = useState<PetPullPreview | null>(null);
  const [pullSelected, setPullSelected] = useState<Set<string>>(new Set());
  const [costTipOpen, setCostTipOpen] = useState(false);

  const link = pet.assetLink;
  const fetchingEquipRef = useRef<Set<string>>(new Set());

  const linkedEquipSummary = useMemo(() => {
    const map = new Map<string, { price?: number }>();
    for (const eq of pet.profile.equipments) {
      if (!eq.inmoodAssetUuid) continue;
      if (!map.has(eq.inmoodAssetUuid)) {
        map.set(eq.inmoodAssetUuid, { price: eq.cachedPurchasePrice });
      }
    }
    return {
      count: map.size,
      uuids: [...map.keys()],
    };
  }, [pet.profile.equipments]);

  // 对历史已绑定但尚未缓存价格/名称的召唤兽装备静默拉取一次
  useEffect(() => {
    if (!auth) return;
    const missing = pet.profile.equipments
      .filter(
        (eq) =>
          eq.inmoodAssetUuid &&
          (eq.cachedPurchasePrice === undefined || !eq.cachedAssetName) &&
          !fetchingEquipRef.current.has(eq.inmoodAssetUuid),
      )
      .map((eq) => eq.inmoodAssetUuid!);
    const uniqueMissing = [...new Set(missing)];
    if (uniqueMissing.length === 0) return;

    for (const uuid of uniqueMissing) fetchingEquipRef.current.add(uuid);
    let cancelled = false;

    void (async () => {
      const results = await Promise.allSettled(
        uniqueMissing.map((uuid) => getInMoodAsset(auth, uuid, updateAuthSession).then((asset) => ({ uuid, asset }))),
      );
      if (cancelled) return;
      const resolved = new Map<string, InMoodAsset>();
      for (const r of results) {
        if (r.status === "fulfilled") resolved.set(r.value.uuid, r.value.asset);
      }
      if (resolved.size === 0) return;
      update((d) => {
        const target = d.pets.find((p) => p.id === pet.id);
        if (!target) return;
        for (let i = 0; i < target.profile.equipments.length; i++) {
          const eq = target.profile.equipments[i];
          if (!eq.inmoodAssetUuid) continue;
          const asset = resolved.get(eq.inmoodAssetUuid);
          if (!asset) continue;
          if (isPetEquipBlank(eq)) {
            target.profile.equipments[i] = mapInMoodAssetToPetEquip(asset, eq.slot, eq);
          } else {
            eq.cachedAssetName = asset.name;
            eq.cachedPurchasePrice = toFiniteNumber(asset.purchasePrice);
          }
        }
        target.updatedAt = Date.now();
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [auth, pet.id, pet.profile.equipments, update, updateAuthSession]);

  const boundByOtherMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of db.pets) {
      if (p.id !== pet.id && p.assetLink?.assetUuid) {
        map.set(p.assetLink.assetUuid, p.name);
      }
    }
    return map;
  }, [db.pets, pet.id]);

  const ensureBooksLoaded = async (): Promise<string | null> => {
    if (!auth) return null;
    const list = books.length > 0 ? books : await fetchInMoodBooks(auth, updateAuthSession);
    if (books.length === 0) setBooks(list);
    const preferred =
      (selectedBookUuid && list.some((b) => b.uuid === selectedBookUuid) ? selectedBookUuid : null) ??
      (db.settings.inmoodBookUuid && list.some((b) => b.uuid === db.settings.inmoodBookUuid)
        ? db.settings.inmoodBookUuid
        : null) ??
      list.find((b) => b.isDefault)?.uuid ??
      list[0]?.uuid ??
      null;
    if (preferred) setSelectedBookUuid(preferred);
    return preferred;
  };

  const loadAssetsForBook = async (bookUuid: string) => {
    if (!auth || !bookUuid) return;
    setLoadingAssets(true);
    try {
      const list = await fetchInMoodMhxyAssets(auth, bookUuid, "pet", updateAuthSession);
      setAssets(list);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingAssets(false);
    }
  };

  const openBindModal = async () => {
    if (!auth) return;
    setPickedUuid("");
    setBindStrategy("link_only");
    setBindOpen(true);
    try {
      const bookUuid = await ensureBooksLoaded();
      if (bookUuid) await loadAssetsForBook(bookUuid);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const openCreateModal = async () => {
    if (!auth) return;
    setPurchaseDate(todayYmd());
    setPurchasePrice(0);
    setServerName(
      pet.profile.basic.serverName ||
        (db.settings.cbgServer ? `${db.settings.cbgServer.areaName}-${db.settings.cbgServer.name}` : ""),
    );
    setCreateOpen(true);
    try {
      await ensureBooksLoaded();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const sortedAssets = useMemo(() => {
    const species = pet.profile.basic.species.trim().toLowerCase();
    const lv = pet.profile.basic.level;
    const score = (a: InMoodAsset) => {
      const attrs = a.domainAttributes ?? {};
      let s = 0;
      if (species && typeof attrs.species === "string" && attrs.species.toLowerCase() === species) s += 3;
      if (lv > 0 && toFiniteNumber(attrs.level as string | number) === lv) s += 1;
      return s;
    };
    return [...assets].sort((a, b) => score(b) - score(a));
  }, [assets, pet.profile.basic.level, pet.profile.basic.species]);

  const handleConfirmBind = async () => {
    if (!auth || !pickedUuid || !selectedBookUuid) return;
    const asset = assets.find((a) => a.uuid === pickedUuid);
    if (!asset) return;
    if (boundByOtherMap.has(asset.uuid)) {
      toast(`该资产已绑定到「${boundByOtherMap.get(asset.uuid)}」，请勿重复绑定`);
      return;
    }

    if (bindStrategy === "push_profile") {
      setBusy(true);
      try {
        const preview = await preparePetAttrSync(auth, asset.uuid, pet, updateAuthSession);
        const now = Date.now();
        update((d) => {
          d.settings.inmoodBookUuid = selectedBookUuid;
          const target = d.pets.find((p) => p.id === pet.id);
          if (!target) return;
          target.assetLink = {
            assetUuid: asset.uuid,
            accountBookUuid: asset.accountBookUuid || selectedBookUuid,
            bizId: asset.bizId ?? undefined,
            cachedName: asset.name,
            cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
            cachedStatus: asset.status,
            syncedAt: now,
          };
          target.updatedAt = now;
        });
        setBindOpen(false);
        setPushPreview(preview);
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (bindStrategy === "pull_profile") {
      setBusy(true);
      try {
        const preview = await preparePetPullPreview(auth, asset.uuid, pet.profile, updateAuthSession);
        const now = Date.now();
        update((d) => {
          d.settings.inmoodBookUuid = selectedBookUuid;
          const target = d.pets.find((p) => p.id === pet.id);
          if (!target) return;
          target.assetLink = {
            assetUuid: asset.uuid,
            accountBookUuid: asset.accountBookUuid || selectedBookUuid,
            bizId: asset.bizId ?? undefined,
            cachedName: asset.name,
            cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
            cachedStatus: asset.status,
            syncedAt: now,
          };
          target.updatedAt = now;
        });
        setBindOpen(false);
        setPullSelected(new Set(preview.diffs.map((d) => d.key)));
        setPullPreview(preview);
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
      return;
    }

    const now = Date.now();
    update((d) => {
      d.settings.inmoodBookUuid = selectedBookUuid;
      const target = d.pets.find((p) => p.id === pet.id);
      if (!target) return;
      target.assetLink = {
        assetUuid: asset.uuid,
        accountBookUuid: asset.accountBookUuid || selectedBookUuid,
        bizId: asset.bizId ?? undefined,
        cachedName: asset.name,
        cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
        cachedStatus: asset.status,
        syncedAt: now,
      };
      target.updatedAt = now;
    });
    setBindOpen(false);
    toast("已关联 InMood 召唤兽资产");
  };

  const handleConfirmCreate = async () => {
    if (!auth || !selectedBookUuid) return;
    setBusy(true);
    try {
      const created = await createInMoodPetAsset(
        auth,
        {
          accountBookUuid: selectedBookUuid,
          pet,
          purchaseDate,
          purchasePrice,
          serverName,
        },
        updateAuthSession,
      );
      const now = Date.now();
      update((d) => {
        d.settings.inmoodBookUuid = selectedBookUuid;
        const target = d.pets.find((p) => p.id === pet.id);
        if (!target) return;
        target.assetLink = {
          assetUuid: created.uuid,
          accountBookUuid: created.accountBookUuid || selectedBookUuid,
          bizId: created.bizId ?? undefined,
          cachedName: created.name,
          cachedPurchasePrice: toFiniteNumber(created.purchasePrice),
          cachedStatus: created.status,
          syncedAt: now,
        };
        target.updatedAt = now;
      });
      setCreateOpen(false);
      toast("已在 InMood 创建召唤兽资产并完成关联");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshAsset = async () => {
    if (!auth || (!link && linkedEquipSummary.count === 0)) return;
    setBusy(true);
    try {
      const [petResult, ...equipResults] = await Promise.allSettled([
        link ? getInMoodAsset(auth, link.assetUuid, updateAuthSession) : Promise.resolve(null),
        ...linkedEquipSummary.uuids.map((uuid) => getInMoodAsset(auth, uuid, updateAuthSession)),
      ]);
      const latestPet = petResult.status === "fulfilled" ? petResult.value : null;
      const equipMap = new Map<string, InMoodAsset>();
      for (const r of equipResults) {
        if (r.status === "fulfilled") equipMap.set(r.value.uuid, r.value);
      }
      if (!latestPet && equipMap.size === 0) {
        throw new Error("刷新资产失败，请稍后重试");
      }
      const now = Date.now();
      update((d) => {
        const target = d.pets.find((p) => p.id === pet.id);
        if (!target) return;
        if (target.assetLink && latestPet) {
          target.assetLink = {
            ...target.assetLink,
            bizId: latestPet.bizId ?? target.assetLink.bizId,
            cachedName: latestPet.name,
            cachedPurchasePrice: toFiniteNumber(latestPet.purchasePrice),
            cachedStatus: latestPet.status,
            syncedAt: now,
          };
        }
        if (equipMap.size > 0) {
          for (let i = 0; i < target.profile.equipments.length; i++) {
            const eq = target.profile.equipments[i];
            if (!eq.inmoodAssetUuid) continue;
            const asset = equipMap.get(eq.inmoodAssetUuid);
            if (!asset) continue;
            if (isPetEquipBlank(eq)) {
              target.profile.equipments[i] = mapInMoodAssetToPetEquip(asset, eq.slot, eq);
            } else {
              eq.cachedAssetName = asset.name;
              eq.cachedPurchasePrice = toFiniteNumber(asset.purchasePrice);
            }
          }
        }
        target.updatedAt = now;
      });
      toast("已刷新 InMood 资产成本与状态");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenPushConfirm = async () => {
    if (!auth || !link) return;
    setBusy(true);
    try {
      const preview = await preparePetAttrSync(auth, link.assetUuid, pet, updateAuthSession);
      setPushPreview(preview);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPushAttrs = async () => {
    if (!auth || !link || !pushPreview) return;
    setBusy(true);
    try {
      const updated = await commitPetAttrSync(auth, pushPreview, updateAuthSession);
      const now = Date.now();
      update((d) => {
        const target = d.pets.find((p) => p.id === pet.id);
        if (!target || !target.assetLink) return;
        target.assetLink = {
          ...target.assetLink,
          cachedName: updated.name,
          cachedPurchasePrice: toFiniteNumber(updated.purchasePrice),
          cachedStatus: updated.status,
          syncedAt: now,
        };
        target.updatedAt = now;
      });
      setPushPreview(null);
      toast("已将召唤兽属性同步到 InMood（财务字段保持不变）");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenPullConfirm = async () => {
    if (!auth || !link) return;
    setBusy(true);
    try {
      const preview = await preparePetPullPreview(auth, link.assetUuid, pet.profile, updateAuthSession);
      setPullSelected(new Set(preview.diffs.map((d) => d.key)));
      setPullPreview(preview);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPullAttrs = () => {
    if (!pullPreview) return;
    const now = Date.now();
    update((d) => {
      const target = d.pets.find((p) => p.id === pet.id);
      if (!target) return;
      target.profile = applyPetPullSelection(target.profile, pullPreview, pullSelected);
      if (target.assetLink) {
        target.assetLink = {
          ...target.assetLink,
          bizId: pullPreview.asset.bizId ?? target.assetLink.bizId,
          cachedName: pullPreview.asset.name,
          cachedPurchasePrice: toFiniteNumber(pullPreview.asset.purchasePrice),
          cachedStatus: pullPreview.asset.status,
          syncedAt: now,
        };
      }
      if (!target.name.trim() || target.name === "未命名召唤兽") {
        target.name = mapInMoodAssetToPetProfile(pullPreview.asset).basic.species || target.name;
      }
      target.updatedAt = now;
    });
    const count = pullSelected.size;
    setPullPreview(null);
    toast(`已从 InMood 更新 ${count} 项召唤兽属性到本地`);
  };

  const handleUnlink = async () => {
    const ok = await confirm({
      title: "解除召唤兽资产关联",
      message: `确定解除「${pet.name}」与 InMood 召唤兽资产的关联吗？（仅解除引用，不会删除 InMood 中的资产记录）`,
      okText: "解除",
      danger: true,
    });
    if (!ok) return;
    update((d) => {
      const target = d.pets.find((p) => p.id === pet.id);
      if (!target) return;
      delete target.assetLink;
      target.updatedAt = Date.now();
    });
    toast("已解除关联");
  };

  const costSummary = useMemo(() => {
    const bodyRow = {
      label: "召唤兽本体",
      count: link ? 1 : 0,
      amount: link?.cachedPurchasePrice !== undefined && Number.isFinite(link.cachedPurchasePrice) ? link.cachedPurchasePrice : 0,
      hasPrice: link?.cachedPurchasePrice !== undefined && Number.isFinite(link.cachedPurchasePrice),
    };
    const seen = new Set<string>();
    const equipRow = { label: "召唤兽装备", count: 0, amount: 0, hasPrice: false };
    for (const eq of pet.profile.equipments) {
      if (!eq.inmoodAssetUuid || seen.has(eq.inmoodAssetUuid)) continue;
      seen.add(eq.inmoodAssetUuid);
      equipRow.count += 1;
      if (eq.cachedPurchasePrice !== undefined && Number.isFinite(eq.cachedPurchasePrice)) {
        equipRow.amount += eq.cachedPurchasePrice;
        equipRow.hasPrice = true;
      }
    }
    const rows = [bodyRow, equipRow];
    const hasAnyPrice = rows.some((r) => r.hasPrice);
    const total = hasAnyPrice ? rows.reduce((s, r) => s + r.amount, 0) : undefined;
    return { rows, total };
  }, [link, pet.profile.equipments]);

  if (!auth) return null;

  const hasAnyAsset = Boolean(link) || linkedEquipSummary.count > 0;

  return (
    <div className="card" style={{ marginBottom: 14, padding: "10px 16px" }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div className="row" style={{ gap: 14, flexWrap: "wrap", alignItems: "center" }}>
          <b>InMood 召唤兽资产</b>
          {hasAnyAsset ? (
            <>
              {link && (
                <span className="muted small">
                  {link.bizId ? `${link.bizId} · ` : ""}
                  {link.cachedName || "梦幻西游召唤兽"}（{statusLabel(link.cachedStatus)}）
                </span>
              )}
              <span className="small cost-summary-inline">
                <span>
                  成本 <b>{fmtYuan(costSummary.total)}</b>
                </span>
                <span
                  className="cost-info-wrap"
                  onMouseEnter={() => setCostTipOpen(true)}
                  onMouseLeave={() => setCostTipOpen(false)}
                >
                  <button
                    type="button"
                    className="cost-info-btn"
                    aria-label="查看成本明细"
                    onFocus={() => setCostTipOpen(true)}
                    onBlur={() => setCostTipOpen(false)}
                  >
                    !
                  </button>
                  {costTipOpen && (
                    <div className="cost-breakdown-tip" role="tooltip">
                      <div className="cost-tip-title">资产成本明细</div>
                      {costSummary.rows.map((r) => (
                        <div className="cost-tip-row" key={r.label}>
                          <span className="cost-tip-label">
                            {r.label}
                            {r.count > 0 && <span className="muted">（{r.count}）</span>}
                          </span>
                          <b className="num">{r.hasPrice ? fmtYuan(r.amount) : "—"}</b>
                        </div>
                      ))}
                      <div className="cost-tip-foot">
                        <span>合计</span>
                        <b className="num">{fmtYuan(costSummary.total)}</b>
                      </div>
                    </div>
                  )}
                </span>
              </span>
            </>
          ) : (
            <span className="muted small">未关联</span>
          )}
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {link ? (
            <>
              <button type="button" className="btn small" onClick={handleRefreshAsset} disabled={busy}>
                刷新资产
              </button>
              <button type="button" className="btn small" onClick={handleOpenPullConfirm} disabled={busy}>
                从 InMood 拉取
              </button>
              <button type="button" className="btn small primary" onClick={handleOpenPushConfirm} disabled={busy}>
                同步到 InMood
              </button>
              <button type="button" className="btn small danger" onClick={handleUnlink} disabled={busy}>
                解绑
              </button>
            </>
          ) : (
            <>
              {linkedEquipSummary.count > 0 && (
                <button type="button" className="btn small" onClick={handleRefreshAsset} disabled={busy}>
                  刷新资产
                </button>
              )}
              <button type="button" className="btn small" onClick={openBindModal} disabled={busy}>
                关联已有资产
              </button>
              <button type="button" className="btn small primary" onClick={openCreateModal} disabled={busy}>
                一键建档
              </button>
            </>
          )}
        </div>
      </div>

      {bindOpen && (
        <Modal title={`关联 InMood 召唤兽资产 · ${pet.name}`} onClose={() => setBindOpen(false)}>
          <div className="stack" style={{ gap: 12 }}>
            <Field label="选择 InMood 账本">
              <select
                value={selectedBookUuid}
                onChange={(e) => {
                  const v = e.target.value;
                  setSelectedBookUuid(v);
                  setPickedUuid("");
                  void loadAssetsForBook(v);
                }}
              >
                {books.map((b) => (
                  <option key={b.uuid} value={b.uuid}>
                    {b.name}
                    {b.isDefault ? "（默认）" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <div className="muted small">请手动核对造型、等级与编号后点选确认：</div>
            {loadingAssets ? (
              <div className="muted">正在加载 InMood 召唤兽资产…</div>
            ) : sortedAssets.length === 0 ? (
              <div className="muted">该账本下暂无「梦幻西游 · 召唤兽」资产，可使用“一键建档”。</div>
            ) : (
              <div className="stack" style={{ gap: 8, maxHeight: 240, overflowY: "auto" }}>
                {sortedAssets.map((a) => {
                  const boundTo = boundByOtherMap.get(a.uuid);
                  const attrs = a.domainAttributes ?? {};
                  const selected = pickedUuid === a.uuid;
                  const meta = [
                    a.bizId,
                    typeof attrs.species === "string" ? attrs.species : "",
                    toFiniteNumber(attrs.level as string | number) ? `${attrs.level}级` : "",
                    `购入 ${fmtYuan(toFiniteNumber(a.purchasePrice))}`,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <button
                      key={a.uuid}
                      type="button"
                      className={`btn ${selected ? "primary" : ""}`}
                      style={{ textAlign: "left", justifyContent: "space-between", opacity: boundTo ? 0.55 : 1 }}
                      disabled={Boolean(boundTo)}
                      onClick={() => setPickedUuid(a.uuid)}
                    >
                      <div>
                        <div>
                          <b>{a.name}</b>
                          {boundTo ? `（已绑定：${boundTo}）` : ""}
                        </div>
                        <div className="muted small">{meta}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            <Field label="绑定后属性处理">
              <select value={bindStrategy} onChange={(e) => setBindStrategy(e.target.value as BindStrategy)}>
                <option value="link_only">仅建立关联（互不改写现有属性，推荐）</option>
                <option value="pull_profile">从 InMood 拉取属性到本地（下一步预览差异）</option>
                <option value="push_profile">以本地召唤兽属性同步到 InMood（下一步预览差异）</option>
              </select>
            </Field>
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={() => setBindOpen(false)}>
                取消
              </button>
              <button type="button" className="btn primary" disabled={!pickedUuid || busy} onClick={handleConfirmBind}>
                {busy ? "处理中…" : "确认关联"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {createOpen && (
        <Modal title={`一键建档到 InMood · ${pet.name}`} onClose={() => setCreateOpen(false)}>
          <div className="stack" style={{ gap: 12 }}>
            <Field label="目标 InMood 账本">
              <select value={selectedBookUuid} onChange={(e) => setSelectedBookUuid(e.target.value)}>
                {books.map((b) => (
                  <option key={b.uuid} value={b.uuid}>
                    {b.name}
                    {b.isDefault ? "（默认）" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="购入日期">
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />
            </Field>
            <Field label="购入价格（元 RMB）">
              <NumberInput min={0} value={purchasePrice} onChange={setPurchasePrice} />
            </Field>
            <Field label="所属区服（选填）">
              <input
                type="text"
                placeholder="如：北京2区-龙争虎斗"
                value={serverName}
                onChange={(e) => setServerName(e.target.value)}
              />
            </Field>
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
                取消
              </button>
              <button type="button" className="btn primary" disabled={busy || !selectedBookUuid} onClick={handleConfirmCreate}>
                {busy ? "创建中…" : "创建并关联"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {pushPreview && (
        <Modal title={`确认同步属性到 InMood · ${pet.name}`} onClose={() => !busy && setPushPreview(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <div className="muted small">
              以下为 InMood 服务端当前数据与本地召唤兽档案的差异对比。确认后仅更新这些游戏属性字段，购入价与资产状态等财务字段保持不变。
            </div>
            {pushPreview.diffs.length === 0 ? (
              <div className="muted" style={{ padding: "12px 0" }}>
                InMood 服务端属性与当前本地召唤兽档案完全一致，没有需要修改的字段。
              </div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>修改字段</th>
                      <th>InMood 当前值</th>
                      <th>本地同步值</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pushPreview.diffs.map((d) => (
                      <tr key={d.key}>
                        <td>{d.label}</td>
                        <td className="muted">{d.before}</td>
                        <td>
                          <b>{d.after}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" disabled={busy} onClick={() => setPushPreview(null)}>
                {pushPreview.diffs.length === 0 ? "关闭" : "取消"}
              </button>
              {pushPreview.diffs.length > 0 && (
                <button type="button" className="btn primary" disabled={busy} onClick={handleConfirmPushAttrs}>
                  {busy ? "同步中…" : `确认同步（${pushPreview.diffs.length} 项）`}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {pullPreview && (
        <Modal title={`确认从 InMood 拉取到本地 · ${pet.name}`} onClose={() => !busy && setPullPreview(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <div className="muted small">
              以下为本地召唤兽档案与 InMood 远端资产的属性差异预览，请勾选要覆盖到本地的字段：
            </div>
            {pullPreview.diffs.length === 0 ? (
              <div className="muted" style={{ padding: "12px 0" }}>
                远端资产与当前本地档案没有需要更新的差异字段。
              </div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 320, overflowY: "auto" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 32 }}>
                        <input
                          type="checkbox"
                          checked={pullSelected.size === pullPreview.diffs.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setPullSelected(new Set(pullPreview.diffs.map((d) => d.key)));
                            } else {
                              setPullSelected(new Set());
                            }
                          }}
                        />
                      </th>
                      <th>字段</th>
                      <th>本地当前值</th>
                      <th>InMood 远端值</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pullPreview.diffs.map((d) => (
                      <tr key={d.key}>
                        <td>
                          <input
                            type="checkbox"
                            checked={pullSelected.has(d.key)}
                            onChange={(e) => {
                              const next = new Set(pullSelected);
                              if (e.target.checked) next.add(d.key);
                              else next.delete(d.key);
                              setPullSelected(next);
                            }}
                          />
                        </td>
                        <td>
                          <span className="muted small">{d.group} · </span>
                          {d.label}
                        </td>
                        <td className="muted">{d.before}</td>
                        <td>
                          <b>{d.after}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" disabled={busy} onClick={() => setPullPreview(null)}>
                {pullPreview.diffs.length === 0 ? "关闭" : "取消"}
              </button>
              {pullPreview.diffs.length > 0 && (
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || pullSelected.size === 0}
                  onClick={handleConfirmPullAttrs}
                >
                  确认写入本地（{pullSelected.size} 项）
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
