import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyInMoodAssetToProfile,
  commitCharacterAttrSync,
  createInMoodCharacterAsset,
  fetchInMoodBooks,
  fetchInMoodMhxyAssets,
  getInMoodAsset,
  getInMoodAssetDetail,
  isEquipmentBlank,
  mapInMoodAssetToEquipment,
  prepareCharacterAttrSync,
  syncCharacterAttrsToInMood,
  toFiniteNumber,
  type CharacterAttrSyncPreview,
  type InMoodAccountBook,
  type InMoodAsset,
  type InMoodAssetRelationItem,
} from "../inmoodAssets";
import { useStore } from "../store";
import type { Account, CharacterProfile } from "../types";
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

export function CharacterAssetCard({
  account,
  profile,
}: {
  account: Account;
  profile: CharacterProfile;
}) {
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
  const [estimatedValue, setEstimatedValue] = useState<number>(0);
  const [serverName, setServerName] = useState<string>("");
  const [syncPreview, setSyncPreview] = useState<CharacterAttrSyncPreview | null>(null);
  const [childRelations, setChildRelations] = useState<InMoodAssetRelationItem[]>([]);
  const [costTipOpen, setCostTipOpen] = useState(false);

  const link = account.assetLink;
  const fetchingEquipRef = useRef<Set<string>>(new Set());

  // 拉取关联角色资产的子资产关系（用于区分召唤兽、其他等成本明细）
  useEffect(() => {
    if (!auth || !link?.assetUuid) {
      setChildRelations([]);
      return;
    }
    let cancelled = false;
    void getInMoodAssetDetail(auth, link.assetUuid, updateAuthSession)
      .then((detail) => {
        if (!cancelled) setChildRelations(detail.childRelations);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [auth, link?.assetUuid, updateAuthSession]);

  // 按 uuid 去重汇总已绑定的装备/灵饰资产
  const linkedEquipSummary = useMemo(() => {
    const map = new Map<string, { price?: number; est?: number }>();
    for (const eq of profile.equipments) {
      if (!eq.inmoodAssetUuid) continue;
      if (!map.has(eq.inmoodAssetUuid)) {
        map.set(eq.inmoodAssetUuid, {
          price: eq.cachedPurchasePrice,
          est: eq.cachedEstimatedValue,
        });
      }
    }
    let priceSum = 0;
    let hasPrice = false;
    let estSum = 0;
    let hasEst = false;
    for (const item of map.values()) {
      if (item.price !== undefined && Number.isFinite(item.price)) {
        priceSum += item.price;
        hasPrice = true;
      }
      if (item.est !== undefined && Number.isFinite(item.est)) {
        estSum += item.est;
        hasEst = true;
      }
    }
    return {
      count: map.size,
      uuids: [...map.keys()],
      priceSum,
      hasPrice,
      estSum,
      hasEst,
    };
  }, [profile.equipments]);

  // 对历史已绑定但尚未缓存价格的装备/灵饰静默拉取一次价格与估值
  useEffect(() => {
    if (!auth) return;
    const missing = profile.equipments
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
        const acc = d.accounts.find((a) => a.id === account.id);
        if (!acc?.profile) return;
        for (let i = 0; i < acc.profile.equipments.length; i++) {
          const eq = acc.profile.equipments[i];
          if (!eq.inmoodAssetUuid) continue;
          const asset = resolved.get(eq.inmoodAssetUuid);
          if (!asset) continue;
          if (isEquipmentBlank(eq)) {
            acc.profile.equipments[i] = mapInMoodAssetToEquipment(asset, eq.slot, eq);
          } else {
            eq.cachedAssetName = asset.name;
            eq.cachedPurchasePrice = toFiniteNumber(asset.purchasePrice);
            eq.cachedEstimatedValue = toFiniteNumber(asset.estimatedValue);
          }
        }
        acc.updatedAt = Date.now();
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [auth, account.id, profile.equipments, update, updateAuthSession]);

  // 已被其他账号绑定的 assetUuid 集合，防止重复绑定
  const boundByOtherMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of db.accounts) {
      if (a.id !== account.id && a.assetLink?.assetUuid) {
        map.set(a.assetLink.assetUuid, a.name);
      }
    }
    return map;
  }, [account.id, db.accounts]);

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
      const list = await fetchInMoodMhxyAssets(auth, bookUuid, "character", updateAuthSession);
      setAssets(list);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingAssets(false);
    }
  };

  const openBindModal = async () => {
    if (!auth) {
      toast("请先在设置页登录 InMood 账号");
      return;
    }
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
    if (!auth) {
      toast("请先在设置页登录 InMood 账号");
      return;
    }
    setPurchaseDate(todayYmd());
    setPurchasePrice(0);
    setEstimatedValue(0);
    setServerName(db.settings.cbgServer ? `${db.settings.cbgServer.areaName}-${db.settings.cbgServer.name}` : "");
    setCreateOpen(true);
    try {
      await ensureBooksLoaded();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const sortedAssets = useMemo(() => {
    const nick = profile.basic.nickname?.trim().toLowerCase();
    const sect = profile.basic.sect.trim();
    const score = (a: InMoodAsset) => {
      const attrs = a.domainAttributes ?? {};
      let s = 0;
      if (nick && typeof attrs.roleName === "string" && attrs.roleName.toLowerCase() === nick) s += 3;
      if (sect && attrs.sect === sect) s += 2;
      if (profile.basic.level > 0 && toFiniteNumber(attrs.level as string | number) === profile.basic.level) s += 1;
      return s;
    };
    return [...assets].sort((a, b) => score(b) - score(a));
  }, [assets, profile.basic.level, profile.basic.nickname, profile.basic.sect]);

  const handleConfirmBind = async () => {
    if (!auth || !pickedUuid || !selectedBookUuid) return;
    const asset = assets.find((a) => a.uuid === pickedUuid);
    if (!asset) return;
    if (boundByOtherMap.has(asset.uuid)) {
      toast(`该资产已绑定到「${boundByOtherMap.get(asset.uuid)}」，请勿重复绑定`);
      return;
    }

    setBusy(true);
    try {
      let latest = asset;
      if (bindStrategy === "push_profile") {
        latest = await syncCharacterAttrsToInMood(auth, asset.uuid, account, profile, updateAuthSession);
      }

      const now = Date.now();
      update((d) => {
        d.settings.inmoodBookUuid = selectedBookUuid;
        const acc = d.accounts.find((a) => a.id === account.id);
        if (!acc) return;
        acc.assetLink = {
          assetUuid: latest.uuid,
          accountBookUuid: latest.accountBookUuid || selectedBookUuid,
          bizId: latest.bizId ?? undefined,
          cachedName: latest.name,
          cachedPurchasePrice: toFiniteNumber(latest.purchasePrice),
          cachedEstimatedValue: toFiniteNumber(latest.estimatedValue),
          cachedStatus: latest.status,
          syncedAt: now,
        };
        if (bindStrategy === "pull_profile") {
          acc.profile = applyInMoodAssetToProfile(latest, acc.profile);
        }
        acc.updatedAt = now;
      });
      setBindOpen(false);
      toast("已手动关联 InMood 角色资产");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCreate = async () => {
    if (!auth) return;
    if (!selectedBookUuid) {
      toast("请选择要写入的 InMood 账本");
      return;
    }
    setBusy(true);
    try {
      const created = await createInMoodCharacterAsset(
        auth,
        {
          accountBookUuid: selectedBookUuid,
          account,
          profile,
          purchaseDate,
          purchasePrice,
          estimatedValue: estimatedValue > 0 ? estimatedValue : undefined,
          serverName,
        },
        updateAuthSession,
      );
      const now = Date.now();
      update((d) => {
        d.settings.inmoodBookUuid = selectedBookUuid;
        const acc = d.accounts.find((a) => a.id === account.id);
        if (!acc) return;
        acc.assetLink = {
          assetUuid: created.uuid,
          accountBookUuid: created.accountBookUuid || selectedBookUuid,
          bizId: created.bizId ?? undefined,
          cachedName: created.name,
          cachedPurchasePrice: toFiniteNumber(created.purchasePrice),
          cachedEstimatedValue: toFiniteNumber(created.estimatedValue),
          cachedStatus: created.status,
          syncedAt: now,
        };
        acc.updatedAt = now;
      });
      setCreateOpen(false);
      toast("已在 InMood 创建角色资产并完成关联");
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
      const [charResult, ...equipResults] = await Promise.allSettled([
        link ? getInMoodAssetDetail(auth, link.assetUuid, updateAuthSession) : Promise.resolve(null),
        ...linkedEquipSummary.uuids.map((uuid) => getInMoodAsset(auth, uuid, updateAuthSession)),
      ]);
      const latestDetail = charResult.status === "fulfilled" ? charResult.value : null;
      const latestChar = latestDetail?.asset ?? null;
      if (latestDetail) setChildRelations(latestDetail.childRelations);
      const equipMap = new Map<string, InMoodAsset>();
      for (const r of equipResults) {
        if (r.status === "fulfilled") equipMap.set(r.value.uuid, r.value);
      }
      if (!latestChar && equipMap.size === 0) {
        throw new Error("刷新资产失败，请稍后重试");
      }
      const now = Date.now();
      update((d) => {
        const acc = d.accounts.find((a) => a.id === account.id);
        if (!acc) return;
        if (acc.assetLink && latestChar) {
          acc.assetLink = {
            ...acc.assetLink,
            bizId: latestChar.bizId ?? acc.assetLink.bizId,
            cachedName: latestChar.name,
            cachedPurchasePrice: toFiniteNumber(latestChar.purchasePrice),
            cachedEstimatedValue: toFiniteNumber(latestChar.estimatedValue),
            cachedStatus: latestChar.status,
            syncedAt: now,
          };
        }
        if (acc.profile && equipMap.size > 0) {
          for (let i = 0; i < acc.profile.equipments.length; i++) {
            const eq = acc.profile.equipments[i];
            if (!eq.inmoodAssetUuid) continue;
            const asset = equipMap.get(eq.inmoodAssetUuid);
            if (!asset) continue;
            if (isEquipmentBlank(eq)) {
              acc.profile.equipments[i] = mapInMoodAssetToEquipment(asset, eq.slot, eq);
            } else {
              eq.cachedAssetName = asset.name;
              eq.cachedPurchasePrice = toFiniteNumber(asset.purchasePrice);
              eq.cachedEstimatedValue = toFiniteNumber(asset.estimatedValue);
            }
          }
        }
        acc.updatedAt = now;
      });
      toast("已刷新 InMood 资产估值与状态");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSyncConfirm = async () => {
    if (!auth || !link) return;
    setBusy(true);
    try {
      const preview = await prepareCharacterAttrSync(auth, link.assetUuid, account, profile, updateAuthSession);
      setSyncPreview(preview);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPushAttrs = async () => {
    if (!auth || !link || !syncPreview) return;
    setBusy(true);
    try {
      const updated = await commitCharacterAttrSync(auth, syncPreview, updateAuthSession);
      const now = Date.now();
      update((d) => {
        const acc = d.accounts.find((a) => a.id === account.id);
        if (!acc || !acc.assetLink) return;
        acc.assetLink = {
          ...acc.assetLink,
          cachedName: updated.name,
          cachedPurchasePrice: toFiniteNumber(updated.purchasePrice),
          cachedEstimatedValue: toFiniteNumber(updated.estimatedValue),
          cachedStatus: updated.status,
          syncedAt: now,
        };
        acc.updatedAt = now;
      });
      setSyncPreview(null);
      toast("已将角色属性同步到 InMood（财务字段保持不变）");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    const ok = await confirm({
      title: "解除资产关联",
      message: `确定解除「${account.name}」与 InMood 资产的关联吗？（仅解除引用，不会删除 InMood 中的资产记录）`,
      okText: "解除",
      danger: true,
    });
    if (!ok) return;
    update((d) => {
      const acc = d.accounts.find((a) => a.id === account.id);
      if (!acc) return;
      delete acc.assetLink;
      acc.updatedAt = Date.now();
    });
    toast("已解除关联");
  };

  if (!auth) return null;

  const ARMOR_SLOTS = new Set(["helmet", "necklace", "armor", "belt", "boots"]);
  const LINGSHI_SLOTS = new Set(["ring", "earring", "bracelet", "pendant"]);

  const costSummary = useMemo(() => {
    type CatKey = "role" | "weapon" | "armor" | "lingShi" | "pet" | "other";
    const buckets: Record<CatKey, { label: string; amount: number; count: number; hasPrice: boolean }> = {
      role: { label: "角色成本", amount: 0, count: 0, hasPrice: false },
      weapon: { label: "武器成本", amount: 0, count: 0, hasPrice: false },
      armor: { label: "防具成本", amount: 0, count: 0, hasPrice: false },
      lingShi: { label: "灵饰成本", amount: 0, count: 0, hasPrice: false },
      pet: { label: "召唤兽成本", amount: 0, count: 0, hasPrice: false },
      other: { label: "其他", amount: 0, count: 0, hasPrice: false },
    };

    if (link) {
      buckets.role.count = 1;
      if (link.cachedPurchasePrice !== undefined && Number.isFinite(link.cachedPurchasePrice)) {
        buckets.role.amount = link.cachedPurchasePrice;
        buckets.role.hasPrice = true;
      }
    }

    const seenUuids = new Set<string>();
    let extraChildEst = 0;
    let hasExtraChildEst = false;

    for (const eq of profile.equipments) {
      if (!eq.inmoodAssetUuid || seenUuids.has(eq.inmoodAssetUuid)) continue;
      seenUuids.add(eq.inmoodAssetUuid);
      const cat: CatKey =
        eq.slot === "weapon" ? "weapon" : LINGSHI_SLOTS.has(eq.slot) ? "lingShi" : "armor";
      buckets[cat].count += 1;
      if (eq.cachedPurchasePrice !== undefined && Number.isFinite(eq.cachedPurchasePrice)) {
        buckets[cat].amount += eq.cachedPurchasePrice;
        buckets[cat].hasPrice = true;
      }
    }

    for (const rel of childRelations) {
      if (!rel.relatedAssetUuid || seenUuids.has(rel.relatedAssetUuid)) continue;
      seenUuids.add(rel.relatedAssetUuid);

      let cat: CatKey = "other";
      if (rel.slotKey === "weapon") cat = "weapon";
      else if (ARMOR_SLOTS.has(rel.slotKey)) cat = "armor";
      else if (LINGSHI_SLOTS.has(rel.slotKey) || rel.relatedDomainCategory === "ling_shi") cat = "lingShi";
      else if (rel.relatedDomainCategory === "equipment") cat = "armor";
      else if (rel.relationType === "pet" || rel.relatedDomainCategory === "pet") cat = "pet";

      buckets[cat].count += 1;
      const p = toFiniteNumber(rel.relatedPurchasePrice);
      if (p !== undefined) {
        buckets[cat].amount += p;
        buckets[cat].hasPrice = true;
      }
      const est = toFiniteNumber(rel.relatedEstimatedValue ?? undefined);
      if (est !== undefined) {
        extraChildEst += est;
        hasExtraChildEst = true;
      }
    }

    const rows = [
      buckets.role,
      buckets.weapon,
      buckets.armor,
      buckets.lingShi,
      buckets.pet,
      buckets.other,
    ];
    const hasAnyPrice = rows.some((r) => r.hasPrice);
    const total = hasAnyPrice ? rows.reduce((s, r) => s + r.amount, 0) : undefined;
    const totalChildCount = seenUuids.size;
    return { rows, total, totalChildCount, extraChildEst, hasExtraChildEst };
  }, [link, profile.equipments, childRelations]);

  const hasCharEst = link?.cachedEstimatedValue !== undefined && Number.isFinite(link.cachedEstimatedValue);
  const totalEstimatedValue =
    hasCharEst || linkedEquipSummary.hasEst || costSummary.hasExtraChildEst
      ? (hasCharEst ? link!.cachedEstimatedValue! : 0) +
        linkedEquipSummary.estSum +
        costSummary.extraChildEst
      : undefined;

  const hasAnyAsset = Boolean(link) || costSummary.totalChildCount > 0;

  return (
    <div className="card" style={{ marginBottom: 14, padding: "10px 16px" }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div className="row" style={{ gap: 16, flexWrap: "wrap", alignItems: "center" }}>
          <b>InMood 资产</b>
          {hasAnyAsset ? (
            <>
              {link && (
                <span className="muted small">
                  {link.bizId ? `${link.bizId} · ` : ""}
                  {link.cachedName || "梦幻西游角色"}（{statusLabel(link.cachedStatus)}）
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
              <span className="small">
                估值 <b>{fmtYuan(totalEstimatedValue)}</b>
              </span>
            </>
          ) : (
            <span className="muted small">未关联</span>
          )}
        </div>
        <div className="row" style={{ gap: 8 }}>
          {link ? (
            <>
              <button type="button" className="btn small" onClick={handleRefreshAsset} disabled={busy}>
                刷新估值
              </button>
              <button type="button" className="btn small" onClick={handleOpenSyncConfirm} disabled={busy}>
                同步属性
              </button>
              <button type="button" className="btn small danger" onClick={handleUnlink} disabled={busy}>
                解绑
              </button>
            </>
          ) : (
            <>
              {linkedEquipSummary.count > 0 && (
                <button type="button" className="btn small" onClick={handleRefreshAsset} disabled={busy}>
                  刷新估值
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
        <Modal title={`关联 InMood 角色资产 · ${account.name}`} onClose={() => setBindOpen(false)}>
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

            <div className="muted small">
              请手动核对编号、门派与等级后点选确认（系统不会自动绑定）：
            </div>

            {loadingAssets ? (
              <div className="muted">正在加载 InMood 梦幻角色资产…</div>
            ) : sortedAssets.length === 0 ? (
              <div className="muted">该账本下暂无「梦幻西游 · 角色」资产，可使用“一键建档到 InMood”。</div>
            ) : (
              <div className="stack" style={{ gap: 8, maxHeight: 240, overflowY: "auto" }}>
                {sortedAssets.map((a) => {
                  const boundTo = boundByOtherMap.get(a.uuid);
                  const attrs = a.domainAttributes ?? {};
                  const selected = pickedUuid === a.uuid;
                  const meta = [
                    a.bizId,
                    typeof attrs.serverName === "string" ? attrs.serverName : "",
                    typeof attrs.sect === "string" ? attrs.sect : "",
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
                <option value="push_profile">以当前客户端档案更新 InMood 游戏属性（保留财务字段）</option>
                <option value="pull_profile">从 InMood 资产补全昵称/门派/等级到客户端</option>
              </select>
            </Field>

            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={() => setBindOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={!pickedUuid || busy}
                onClick={handleConfirmBind}
              >
                {busy ? "绑定中…" : "确认关联"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {createOpen && (
        <Modal title={`一键建档到 InMood · ${account.name}`} onClose={() => setCreateOpen(false)}>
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
            <Field label="当前估值（元 RMB，0 表示暂不填）">
              <NumberInput min={0} value={estimatedValue} onChange={setEstimatedValue} />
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

      {syncPreview && (
        <Modal title={`确认同步属性到 InMood · ${account.name}`} onClose={() => !busy && setSyncPreview(null)}>
          <div className="stack" style={{ gap: 12 }}>
            <div className="muted small">
              以下为 InMood 服务端当前数据与本地角色档案的差异对比。确认后仅更新这些游戏属性字段，购入价、估值与资产状态等财务字段保持不变。
            </div>
            {syncPreview.diffs.length === 0 ? (
              <div className="muted" style={{ padding: "12px 0" }}>
                InMood 服务端属性与当前本地档案完全一致，没有需要修改的字段。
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
                    {syncPreview.diffs.map((d) => (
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
              <button type="button" className="btn" disabled={busy} onClick={() => setSyncPreview(null)}>
                {syncPreview.diffs.length === 0 ? "关闭" : "取消"}
              </button>
              {syncPreview.diffs.length > 0 && (
                <button type="button" className="btn primary" disabled={busy} onClick={handleConfirmPushAttrs}>
                  {busy ? "同步中…" : `确认同步（${syncPreview.diffs.length} 项）`}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
