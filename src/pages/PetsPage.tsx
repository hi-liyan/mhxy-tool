import { useEffect, useMemo, useRef, useState } from "react";
import { PetEquipHoverTooltip, type PetEquipTooltipState } from "../components/EquipmentHoverTooltip";
import { PetAssetCard } from "../components/PetAssetCard";
import { ComboInput, Field, Modal, NumberInput, SegmentedControl, TabBar, useCollapsibleHeader, useUi } from "../components/ui";
import {
  fetchInMoodBooks,
  fetchInMoodMhxyAssets,
  mapInMoodAssetToPetEquip,
  mapInMoodAssetToPetProfile,
  toFiniteNumber,
  type InMoodAccountBook,
  type InMoodAsset,
} from "../inmoodAssets";
import {
  PET_CATEGORIES,
  PET_ELEMENTS,
  PET_EQUIP_GEM_ATTRS,
  PET_EQUIP_SLOTS,
  PET_KINDS,
  createEmptyPetEquip,
  createEmptyPetProfile,
  isPetEquipBlank,
} from "../petData";
import {
  PET_EQUIP_STYLE_OPTIONS,
  PET_HIGH_NEIDAN_OPTIONS,
  PET_LOW_NEIDAN_OPTIONS,
  PET_SKILL_OPTIONS,
  PET_SPECIES_OPTIONS,
  resolvePetAvatar,
  resolvePetEquipIcon,
  resolvePetNeidanIcon,
  resolvePetSkillIcon,
} from "../petIcons";
import { useStore } from "../store";
import type { Pet, PetCategory, PetElement, PetEquipItem, PetEquipSlot, PetKind, PetProfile } from "../types";
import { uid } from "../utils";

type ViewMode = "overview" | "detail";
type DetailTab = "basic" | "equips" | "skills" | "stats" | "advance";

const DETAIL_TABS: { key: DetailTab; label: string }[] = [
  { key: "basic", label: "基础信息" },
  { key: "equips", label: "装备与饰品" },
  { key: "skills", label: "技能与赐福" },
  { key: "stats", label: "属性与资质" },
  { key: "advance", label: "内丹与特性" },
];

export default function PetsPage({
  focusPetId,
  onFocusHandled,
}: {
  focusPetId?: string | null;
  onFocusHandled?: () => void;
}) {
  const { db, auth, update, updateAuthSession } = useStore();
  const { confirm, toast } = useUi();

  const [mode, setMode] = useState<ViewMode>("overview");
  const [selectedId, setSelectedId] = useState<string>(() => db.pets[0]?.id ?? "");
  const [tab, setTab] = useState<DetailTab>("basic");
  const headerScroll = useCollapsibleHeader(`${mode}:${selectedId}`);
  const [keyword, setKeyword] = useState("");
  const [catFilter, setCatFilter] = useState<string>("all");

  // 技能输入
  const [newSpecialSkill, setNewSpecialSkill] = useState("");
  const [newRegularSkill, setNewRegularSkill] = useState("");
  const [newBlessingSkill, setNewBlessingSkill] = useState("");
  const [newHighNeidanName, setNewHighNeidanName] = useState("");
  const [newHighNeidanLayer, setNewHighNeidanLayer] = useState<number>(5);
  const [newLowNeidanName, setNewLowNeidanName] = useState("");
  const [newLowNeidanLayer, setNewLowNeidanLayer] = useState<number>(5);

  // 召唤兽装备编辑弹窗
  const [editingSlot, setEditingSlot] = useState<PetEquipSlot | null>(null);
  const [equipDraft, setEquipDraft] = useState<PetEquipItem | null>(null);
  const [petEquipAssets, setPetEquipAssets] = useState<InMoodAsset[]>([]);

  // 召唤兽装备悬浮浮层（180ms 防抖）
  const [hoverEquipTip, setHoverEquipTip] = useState<PetEquipTooltipState | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const clearEquipHover = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverEquipTip(null);
  };

  const scheduleEquipHover = (el: HTMLElement, eq: PetEquipItem | undefined, label: string) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (!eq || (isPetEquipBlank(eq) && !eq.inmoodAssetUuid && !eq.cachedAssetName)) {
      setHoverEquipTip(null);
      return;
    }
    const anchorRect = el.getBoundingClientRect();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoverEquipTip({ equipment: eq, slotLabel: label, anchorRect });
    }, 180);
  };

  useEffect(() => {
    const hide = () => clearEquipHover();
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  useEffect(() => {
    clearEquipHover();
  }, [tab, selectedId, mode]);

  // 从 InMood 导入新建弹窗
  const [importOpen, setImportOpen] = useState(false);
  const [books, setBooks] = useState<InMoodAccountBook[]>([]);
  const [importBookUuid, setImportBookUuid] = useState<string>(db.settings.inmoodBookUuid || "");
  const [remotePets, setRemotePets] = useState<InMoodAsset[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);

  useEffect(() => {
    if (focusPetId && db.pets.some((p) => p.id === focusPetId)) {
      setSelectedId(focusPetId);
      setMode("detail");
      onFocusHandled?.();
    }
  }, [focusPetId, db.pets, onFocusHandled]);

  const currentPet: Pet | undefined = useMemo(
    () => db.pets.find((p) => p.id === selectedId) ?? db.pets[0],
    [db.pets, selectedId],
  );

  // 每只召唤兽被哪些角色携带
  const carriedByMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const acc of db.accounts) {
      for (const pid of acc.profile?.petIds ?? []) {
        const list = map.get(pid) ?? [];
        list.push(acc.name);
        map.set(pid, list);
      }
    }
    return map;
  }, [db.accounts]);

  const filteredPets = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return db.pets.filter((p) => {
      if (catFilter !== "all" && p.profile.basic.category !== catFilter) return false;
      if (!kw) return true;
      const carriers = (carriedByMap.get(p.id) ?? []).join(" ").toLowerCase();
      return (
        p.name.toLowerCase().includes(kw) ||
        p.profile.basic.species.toLowerCase().includes(kw) ||
        (p.profile.basic.category ?? "").toLowerCase().includes(kw) ||
        carriers.includes(kw)
      );
    });
  }, [db.pets, catFilter, keyword, carriedByMap]);

  const updatePet = (mutator: (p: Pet) => void) => {
    if (!currentPet) return;
    update((d) => {
      const target = d.pets.find((p) => p.id === currentPet.id);
      if (!target) return;
      mutator(target);
      const now = Date.now();
      target.profile.updatedAt = now;
      target.updatedAt = now;
    });
  };

  const updateProfile = (mutator: (prof: PetProfile) => void) => {
    updatePet((p) => mutator(p.profile));
  };

  const handleCreateLocalPet = () => {
    const id = uid();
    const now = Date.now();
    const next: Pet = {
      id,
      name: `召唤兽${db.pets.length + 1}`,
      profile: { ...createEmptyPetProfile(), updatedAt: now },
      updatedAt: now,
    };
    update((d) => {
      d.pets.push(next);
    });
    setSelectedId(id);
    setMode("detail");
    setTab("basic");
  };

  const handleDeletePet = async (pet: Pet) => {
    const ok = await confirm({
      title: "删除召唤兽档案",
      message: `确定删除「${pet.name}」吗？关联该召唤兽的角色引用也会一并移除（不会删除 InMood 中的资产）。`,
      okText: "删除",
      danger: true,
    });
    if (!ok) return;
    update((d) => {
      d.pets = d.pets.filter((p) => p.id !== pet.id);
      for (const acc of d.accounts) {
        if (acc.profile?.petIds?.includes(pet.id)) {
          acc.profile.petIds = acc.profile.petIds.filter((x) => x !== pet.id);
          acc.profile.updatedAt = Date.now();
          acc.updatedAt = Date.now();
        }
      }
    });
    if (selectedId === pet.id) {
      const rest = db.pets.filter((p) => p.id !== pet.id);
      setSelectedId(rest[0]?.id ?? "");
      if (rest.length === 0) setMode("overview");
    }
    toast("已删除召唤兽档案");
  };

  const openImportFromInMood = async () => {
    if (!auth) return;
    setImportOpen(true);
    setLoadingRemote(true);
    try {
      const list = books.length > 0 ? books : await fetchInMoodBooks(auth, updateAuthSession);
      if (books.length === 0) setBooks(list);
      const bookUuid =
        (importBookUuid && list.some((b) => b.uuid === importBookUuid) ? importBookUuid : null) ??
        (db.settings.inmoodBookUuid && list.some((b) => b.uuid === db.settings.inmoodBookUuid)
          ? db.settings.inmoodBookUuid
          : null) ??
        list.find((b) => b.isDefault)?.uuid ??
        list[0]?.uuid ??
        "";
      setImportBookUuid(bookUuid);
      if (bookUuid) {
        const assets = await fetchInMoodMhxyAssets(auth, bookUuid, "pet", updateAuthSession);
        setRemotePets(assets);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingRemote(false);
    }
  };

  const handleImportSinglePet = async (asset: InMoodAsset) => {
    const bound = db.pets.find((p) => p.assetLink?.assetUuid === asset.uuid);
    if (bound) {
      toast(`该资产已关联到本地「${bound.name}」`);
      return;
    }
    const ok = await confirm({
      title: "从 InMood 导入召唤兽",
      message: `确定将「${asset.name}」的属性导入为本地新召唤兽档案并建立关联吗？`,
      okText: "确认导入",
    });
    if (!ok) return;
    const now = Date.now();
    const prof = mapInMoodAssetToPetProfile(asset);
    const id = uid();
    const newPet: Pet = {
      id,
      name: asset.name || prof.basic.species || "召唤兽",
      profile: { ...prof, updatedAt: now },
      assetLink: {
        assetUuid: asset.uuid,
        accountBookUuid: asset.accountBookUuid || importBookUuid,
        bizId: asset.bizId ?? undefined,
        cachedName: asset.name,
        cachedPurchasePrice: toFiniteNumber(asset.purchasePrice),
        cachedStatus: asset.status,
        syncedAt: now,
      },
      updatedAt: now,
    };
    update((d) => {
      if (importBookUuid) d.settings.inmoodBookUuid = importBookUuid;
      d.pets.push(newPet);
    });
    setImportOpen(false);
    setSelectedId(id);
    setMode("detail");
    toast(`已导入「${newPet.name}」`);
  };

  const openEquipModal = (slot: PetEquipSlot) => {
    clearEquipHover();
    if (!currentPet) return;
    const existing = currentPet.profile.equipments.find((e) => e.slot === slot) ?? createEmptyPetEquip(slot);
    setEquipDraft({ ...existing });
    setEditingSlot(slot);
    if (auth && petEquipAssets.length === 0) {
      void (async () => {
        try {
          let bookUuid = db.settings.inmoodBookUuid || currentPet.assetLink?.accountBookUuid || "";
          if (!bookUuid) {
            const list = await fetchInMoodBooks(auth, updateAuthSession);
            bookUuid = list.find((b) => b.isDefault)?.uuid ?? list[0]?.uuid ?? "";
          }
          if (bookUuid) {
            const list = await fetchInMoodMhxyAssets(auth, bookUuid, "pet_equipment", updateAuthSession);
            setPetEquipAssets(list);
          }
        } catch {
          // 忽略静默拉取失败
        }
      })();
    }
  };

  const saveEquipModal = () => {
    if (!editingSlot || !equipDraft) return;
    updateProfile((p) => {
      const idx = p.equipments.findIndex((e) => e.slot === editingSlot);
      if (idx >= 0) p.equipments[idx] = equipDraft;
      else p.equipments.push(equipDraft);
    });
    setEditingSlot(null);
    setEquipDraft(null);
  };

  const renderSkillMatrix = (pet: Pet) => {
    const sk = pet.profile.skills;
    const all: { name: string; tag?: string }[] = [];
    if (sk.certifiedSkill) all.push({ name: sk.certifiedSkill, tag: "认证" });
    for (const s of sk.specialSkills) {
      if (s !== sk.certifiedSkill) all.push({ name: s, tag: "特殊" });
    }
    for (const s of sk.regularSkills) {
      if (s !== sk.certifiedSkill && !sk.specialSkills.includes(s)) all.push({ name: s });
    }
    return (
      <div className="pet-skill-grid">
        {all.map((item, idx) => {
          const icon = resolvePetSkillIcon(item.name);
          const isBless = sk.blessingSkills.includes(item.name) || sk.blessingSkills.includes(`超级${item.name}`);
          return (
            <div className="pet-skill-cell" key={`${item.name}-${idx}`} title={item.name}>
              <div className="pet-skill-box">
                {icon ? <img src={icon} alt={item.name} /> : <span>{item.name.slice(0, 2)}</span>}
                {item.tag && <span className={`pet-skill-tag ${item.tag === "特殊" ? "special" : ""}`}>{item.tag}</span>}
                {isBless && <span className="pet-skill-tag bless">赐福</span>}
              </div>
              <span className="pet-skill-name">{item.name}</span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="page char-page">
      <div className="char-fixed-top">
        <div className="page-head">
          <div className="char-head-left">
            <h1>召唤兽档案</h1>
            <SegmentedControl
              layoutId="pet-view-seg"
              value={mode}
              onChange={(v) => setMode(v as ViewMode)}
              options={[
                { key: "overview", label: "总览" },
                { key: "detail", label: "档案详情" },
              ]}
            />
          </div>
          <div className="row" style={{ gap: 8 }}>
            {auth && (
              <button type="button" className="btn" onClick={openImportFromInMood}>
                从 InMood 导入
              </button>
            )}
            <button type="button" className="btn primary" onClick={handleCreateLocalPet}>
              + 新增召唤兽
            </button>
          </div>
        </div>

        {mode === "detail" && db.pets.length > 0 && currentPet && (
          <>
            <div className="card char-account-bar">
              <SegmentedControl
                layoutId="pet-acc-seg"
                value={currentPet.id}
                onChange={setSelectedId}
                options={db.pets.map((p) => {
                  const avatar = resolvePetAvatar(p.profile.basic.species, p.profile.basic.petType);
                  const lvText = p.profile.basic.level > 0 ? ` ${p.profile.basic.level}级` : "";
                  return {
                    key: p.id,
                    label: (
                      <span className="char-seg-acc">
                        {avatar && <img className="char-avatar-xs" src={avatar} alt="" />}
                        <span>{`${p.name}${lvText}`}</span>
                      </span>
                    ),
                  };
                })}
              />
              <div className="actions">
                <button type="button" className="btn danger ghost" onClick={() => handleDeletePet(currentPet)}>
                  删除此召唤兽
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <div
        className="char-scroll-body"
        ref={mode === "detail" ? headerScroll.scrollRef : undefined}
        onScroll={mode === "detail" ? headerScroll.onScroll : undefined}
        onWheel={mode === "detail" ? headerScroll.onWheel : undefined}
      >
        <div className="char-scroll-inner">
          {mode === "overview" && (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  type="text"
                  placeholder="搜索名称、造型或携带角色…"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  style={{ maxWidth: 260 }}
                />
                <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} style={{ width: "auto" }}>
                  <option value="all">全部用途</option>
                  {PET_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <span className="muted small">共 {filteredPets.length} 只召唤兽</span>
              </div>

              {filteredPets.length === 0 ? (
                <div className="card">
                  <div className="muted">
                    {db.pets.length === 0
                      ? "暂无召唤兽档案，点击右上角「+ 新增召唤兽」" + (auth ? "或「从 InMood 导入」" : "") + "开始建立。"
                      : "没有匹配的召唤兽记录。"}
                  </div>
                </div>
              ) : (
                <div className="pet-card-grid">
                  {filteredPets.map((p) => {
                    const prof = p.profile;
                    const avatar = resolvePetAvatar(prof.basic.species, prof.basic.petType);
                    const carriers = carriedByMap.get(p.id) ?? [];
                    const totalSkills =
                      prof.skills.skillCount ??
                      new Set([
                        ...(prof.skills.certifiedSkill ? [prof.skills.certifiedSkill] : []),
                        ...prof.skills.specialSkills,
                        ...prof.skills.regularSkills,
                      ]).size;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="card pet-overview-card"
                        data-tauri-drag-region="false"
                        onClick={() => {
                          setSelectedId(p.id);
                          setMode("detail");
                        }}
                      >
                        <div className="pet-overview-head">
                          <div className="pet-avatar-box">
                            {avatar ? (
                              <img src={avatar} alt={prof.basic.species} />
                            ) : (
                              <span className="muted small">{prof.basic.species.slice(0, 2) || "宠"}</span>
                            )}
                          </div>
                          <div className="pet-overview-meta">
                            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                              <b>{p.name}</b>
                              {prof.basic.category && <span className="char-mini-tag">{prof.basic.category}</span>}
                            </div>
                            <div className="muted small">
                              {[
                                prof.basic.species || "未填造型",
                                prof.basic.level > 0 ? `${prof.basic.level}级` : "",
                                prof.basic.petType,
                                prof.advance.isAdvanced ? "已进阶" : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                            <div className="muted small">
                              {prof.aptitude.growth > 0 ? `成长 ${prof.aptitude.growth}` : "成长未填"}
                              {` · ${totalSkills} 技能`}
                              {prof.basic.equipSetSkill ? ` · ${prof.basic.equipSetSkill}套` : ""}
                            </div>
                          </div>
                        </div>
                        <div className="pet-overview-foot">
                          <span className="muted small">
                            {carriers.length > 0 ? `携带：${carriers.join("、")}` : "暂未关联角色"}
                          </span>
                          {auth && p.assetLink && (
                            <span className="small">
                              {p.assetLink.cachedPurchasePrice !== undefined
                                ? `购入 ¥${p.assetLink.cachedPurchasePrice.toLocaleString("zh-CN")}`
                                : "已关联 InMood"}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {mode === "detail" && !currentPet && (
            <div className="card">
              <div className="muted">暂无召唤兽，请点击右上角「+ 新增召唤兽」。</div>
            </div>
          )}

          {mode === "detail" && currentPet && (
            <>
              <div className={`char-meta-collapse${headerScroll.collapsed ? " is-collapsed" : ""}`}>
                <div className="char-meta-collapse-inner">
                  <PetAssetCard pet={currentPet} />
                </div>
              </div>

              <div className={`char-sticky-tabs${headerScroll.collapsed ? " is-stuck" : ""}`}>
                <TabBar
                  tabs={DETAIL_TABS}
                  value={tab}
                  onChange={(k) => setTab(k as DetailTab)}
                />
                {headerScroll.collapsed && (
                  <button type="button" className="char-expand-meta-btn" onClick={headerScroll.expand}>
                    展开资产 ▾
                  </button>
                )}
              </div>

              <div className="char-tab-body">

              {tab === "basic" && (
                <div className="grid-2">
                  <div className="card">
                    <div className="card-head">
                      <h2>基础信息</h2>
                      {(() => {
                        const avatar = resolvePetAvatar(
                          currentPet.profile.basic.species,
                          currentPet.profile.basic.petType,
                        );
                        return avatar ? (
                          <img className="char-avatar-lg" src={avatar} alt={currentPet.profile.basic.species} />
                        ) : null;
                      })()}
                    </div>
                    <div className="char-form-grid">
                      <Field label="显示名称">
                        <input
                          type="text"
                          value={currentPet.name}
                          onChange={(e) => updatePet((p) => (p.name = e.target.value))}
                        />
                      </Field>
                      <Field label="召唤兽造型">
                        <ComboInput
                          placeholder="如：毗舍童子 / 画魂"
                          value={currentPet.profile.basic.species}
                          options={PET_SPECIES_OPTIONS}
                          onChange={(v) =>
                            updateProfile((p) => {
                              p.basic.species = v;
                            })
                          }
                        />
                      </Field>
                      <Field label="用途分类">
                        <select
                          value={currentPet.profile.basic.category ?? ""}
                          onChange={(e) =>
                            updateProfile((p) => {
                              p.basic.category = (e.target.value || undefined) as PetCategory | undefined;
                            })
                          }
                        >
                          <option value="">未选择</option>
                          {PET_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="宠物类型">
                        <select
                          value={currentPet.profile.basic.petType}
                          onChange={(e) =>
                            updateProfile((p) => {
                              p.basic.petType = e.target.value as PetKind;
                            })
                          }
                        >
                          {PET_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {k}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="当前等级">
                        <NumberInput
                          min={0}
                          max={180}
                          value={currentPet.profile.basic.level}
                          onChange={(n) => updateProfile((p) => (p.basic.level = n))}
                        />
                      </Field>
                      <Field label="参战等级">
                        <NumberInput
                          min={0}
                          max={175}
                          value={currentPet.profile.basic.carryLevel ?? 0}
                          onChange={(n) => updateProfile((p) => (p.basic.carryLevel = n > 0 ? n : undefined))}
                        />
                      </Field>
                      <Field label="五行">
                        <select
                          value={currentPet.profile.basic.element ?? ""}
                          onChange={(e) =>
                            updateProfile((p) => {
                              p.basic.element = (e.target.value || undefined) as PetElement | undefined;
                            })
                          }
                        >
                          <option value="">未填</option>
                          {PET_ELEMENTS.map((el) => (
                            <option key={el} value={el}>
                              {el}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="寿命">
                        <input
                          type="text"
                          placeholder="如：8500 或 永生"
                          value={currentPet.profile.basic.lifespan ?? ""}
                          onChange={(e) => updateProfile((p) => (p.basic.lifespan = e.target.value))}
                        />
                      </Field>
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-head">
                      <h2>培养与归属</h2>
                    </div>
                    <div className="char-form-grid">
                      <Field label="加点方向">
                        <input
                          type="text"
                          placeholder="如：全力 / 全魔 / 血耐"
                          value={currentPet.profile.basic.addPointMode ?? ""}
                          onChange={(e) => updateProfile((p) => (p.basic.addPointMode = e.target.value))}
                        />
                      </Field>
                      <Field label="所属区服">
                        <input
                          type="text"
                          placeholder="如：北京2区-龙争虎斗"
                          value={currentPet.profile.basic.serverName ?? ""}
                          onChange={(e) => updateProfile((p) => (p.basic.serverName = e.target.value))}
                        />
                      </Field>
                      <Field label="锁期状态">
                        <input
                          type="text"
                          placeholder="如：公示期剩3天 / 无"
                          value={currentPet.profile.basic.lockStatus ?? ""}
                          onChange={(e) => updateProfile((p) => (p.basic.lockStatus = e.target.value))}
                        />
                      </Field>
                    </div>
                    <div className="row" style={{ gap: 16, marginTop: 12 }}>
                      <label className="char-check">
                        <input
                          type="checkbox"
                          checked={Boolean(currentPet.profile.basic.isDyed)}
                          onChange={(e) => updateProfile((p) => (p.basic.isDyed = e.target.checked))}
                        />
                        已染色
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {tab === "equips" && (
                <div className="grid-2">
                  <div className="card">
                    <div className="card-head">
                      <h2>召唤兽装备（3 部位）</h2>
                    </div>
                    <div className="stack" style={{ gap: 10 }}>
                      {PET_EQUIP_SLOTS.map(({ slot, label }) => {
                        const eq = currentPet.profile.equipments.find((e) => e.slot === slot);
                        const hasContent = Boolean(
                          eq && (!isPetEquipBlank(eq) || eq.inmoodAssetUuid || eq.cachedAssetName),
                        );
                        const iconUrl = hasContent ? resolvePetEquipIcon(eq?.styleName, slot, eq?.level) : null;
                        return (
                          <button
                            key={slot}
                            type="button"
                            className="char-equip-card"
                            onClick={() => openEquipModal(slot)}
                            onMouseEnter={(e) => scheduleEquipHover(e.currentTarget, eq, label)}
                            onMouseLeave={clearEquipHover}
                          >
                            <div className={`char-equip-slot-box ${iconUrl ? "equipped" : ""}`}>
                              {iconUrl ? (
                                <>
                                  <img src={iconUrl} alt={label} />
                                  {eq && eq.level > 0 && <span className="char-equip-lv">{eq.level}</span>}
                                </>
                              ) : (
                                <span className="char-equip-slot-empty">{label.slice(0, 1)}</span>
                              )}
                            </div>
                            <div className="char-equip-info">
                              <div className="char-equip-title">
                                <b>{label}</b>
                                <span className="muted small">
                                  {eq && eq.level > 0 ? `${eq.level}级` : "未填"}
                                  {eq && eq.gemLevel > 0 ? ` · ${eq.gemAttr || "灵石"}${eq.gemLevel}段` : ""}
                                  {auth && eq?.inmoodAssetUuid ? " · 已关联资产" : ""}
                                </span>
                              </div>
                              <div className="char-equip-body small">
                                {eq?.mainStats || eq?.bonusAttrs || <span className="muted">点击填写属性、灵石与套装</span>}
                              </div>
                              {eq?.setSkill && <div className="char-equip-tags small">{eq.setSkill}</div>}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-head">
                      <h2>饰品与套装效果</h2>
                    </div>
                    <div className="char-form-grid">
                      <Field label="套装效果">
                        <input
                          type="text"
                          placeholder="如：高级法术暴击 / 善恶有报"
                          value={currentPet.profile.basic.equipSetSkill ?? ""}
                          onChange={(e) => updateProfile((p) => (p.basic.equipSetSkill = e.target.value))}
                        />
                      </Field>
                    </div>
                    <div className="row" style={{ gap: 16, marginTop: 12 }}>
                      <label className="char-check">
                        <input
                          type="checkbox"
                          checked={Boolean(currentPet.profile.basic.hasOrnament)}
                          onChange={(e) => updateProfile((p) => (p.basic.hasOrnament = e.target.checked))}
                        />
                        佩戴饰品
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {tab === "skills" && (
                <div className="grid-2">
                  <div className="card">
                    <div className="card-head">
                      <h2>技能预览（本地图标）</h2>
                      <span className="muted small">认证 / 特殊 / 赐福自动角标</span>
                    </div>
                    {renderSkillMatrix(currentPet)}
                    <div className="char-form-grid" style={{ marginTop: 14 }}>
                      <Field label="技能总数（可选覆盖）">
                        <NumberInput
                          min={0}
                          max={24}
                          value={currentPet.profile.skills.skillCount ?? 0}
                          onChange={(n) => updateProfile((p) => (p.skills.skillCount = n > 0 ? n : undefined))}
                        />
                      </Field>
                      <Field label="认证技能">
                        <input
                          type="text"
                          list="pet-skill-options"
                          placeholder="如：泰山压顶"
                          value={currentPet.profile.skills.certifiedSkill ?? ""}
                          onChange={(e) => updateProfile((p) => (p.skills.certifiedSkill = e.target.value))}
                        />
                      </Field>
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-head">
                      <h2>技能列表编辑</h2>
                    </div>

                    {(
                      [
                        {
                          title: "特殊技能",
                          key: "specialSkills" as const,
                          val: newSpecialSkill,
                          setVal: setNewSpecialSkill,
                          placeholder: "如：须弥真言 / 善恶有报",
                        },
                        {
                          title: "常规技能",
                          key: "regularSkills" as const,
                          val: newRegularSkill,
                          setVal: setNewRegularSkill,
                          placeholder: "如：高级必杀 / 高级法术暴击",
                        },
                        {
                          title: "赐福超级技能",
                          key: "blessingSkills" as const,
                          val: newBlessingSkill,
                          setVal: setNewBlessingSkill,
                          placeholder: "如：超级魔之心",
                        },
                      ] as const
                    ).map((sec) => {
                      const addSkill = () => {
                        const name = sec.val.trim();
                        if (!name) return;
                        updateProfile((p) => {
                          if (!p.skills[sec.key].includes(name)) p.skills[sec.key].push(name);
                        });
                        sec.setVal("");
                      };
                      return (
                      <div key={sec.key} style={{ marginBottom: 14 }}>
                        <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>
                          {sec.title}
                        </div>
                        <div className="inline-add-row" style={{ marginBottom: 6 }}>
                          <ComboInput
                            placeholder={sec.placeholder}
                            value={sec.val}
                            options={PET_SKILL_OPTIONS}
                            onChange={sec.setVal}
                            onEnter={addSkill}
                          />
                          <button type="button" className="btn" onClick={addSkill}>
                            添加
                          </button>
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                          {currentPet.profile.skills[sec.key].map((s, idx) => (
                            <span key={`${s}-${idx}`} className="char-chip">
                              {s}
                              <button
                                type="button"
                                style={{ background: "none", border: "none", marginLeft: 4, cursor: "pointer" }}
                                onClick={() =>
                                  updateProfile((p) => {
                                    p.skills[sec.key].splice(idx, 1);
                                  })
                                }
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {tab === "advance" && (
                <div className="grid-2">
                  <div className="card">
                    <div className="card-head">
                      <h2>进阶与特性</h2>
                      <label className="char-check">
                        <input
                          type="checkbox"
                          checked={currentPet.profile.advance.isAdvanced}
                          onChange={(e) => updateProfile((p) => (p.advance.isAdvanced = e.target.checked))}
                        />
                        已进阶
                      </label>
                    </div>
                    <div className="char-form-grid">
                      <Field label="当前灵性（0~110）">
                        <NumberInput
                          min={0}
                          max={110}
                          value={currentPet.profile.advance.lingxing ?? 0}
                          onChange={(n) => updateProfile((p) => (p.advance.lingxing = n))}
                        />
                      </Field>
                      <Field label="历史最高灵性">
                        <NumberInput
                          min={0}
                          max={110}
                          value={currentPet.profile.advance.historyLingxing ?? 0}
                          onChange={(n) => updateProfile((p) => (p.advance.historyLingxing = n))}
                        />
                      </Field>
                      <Field label="额外属性点">
                        <NumberInput
                          min={0}
                          max={220}
                          value={currentPet.profile.advance.extraPotentialPoints ?? 0}
                          onChange={(n) => updateProfile((p) => (p.advance.extraPotentialPoints = n))}
                        />
                      </Field>
                      <Field label="特性名称">
                        <input
                          type="text"
                          placeholder="如：瞬击 / 瞬法 / 顺势"
                          value={currentPet.profile.advance.trait ?? ""}
                          onChange={(e) => updateProfile((p) => (p.advance.trait = e.target.value))}
                        />
                      </Field>
                      <Field label="特性效果描述" spanFull>
                        <input
                          type="text"
                          value={currentPet.profile.advance.traitDesc ?? ""}
                          onChange={(e) => updateProfile((p) => (p.advance.traitDesc = e.target.value))}
                        />
                      </Field>
                    </div>
                    <div style={{ marginTop: 10 }}>
                      <label className="char-check">
                        <input
                          type="checkbox"
                          checked={Boolean(currentPet.profile.advance.traitEnabled)}
                          onChange={(e) => updateProfile((p) => (p.advance.traitEnabled = e.target.checked))}
                        />
                        特性已开启
                      </label>
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-head">
                      <h2>内丹配置</h2>
                    </div>
                    <div className="char-subhead" style={{ marginTop: 4 }}>
                      <h3>高级内丹</h3>
                    </div>
                    <div className="inline-add-row">
                      <ComboInput
                        placeholder="高内丹名称（如：催心浪 / 生死决 / 舍身击）"
                        value={newHighNeidanName}
                        options={PET_HIGH_NEIDAN_OPTIONS}
                        onChange={setNewHighNeidanName}
                      />
                      <NumberInput
                        className="char-lv-input"
                        min={1}
                        max={5}
                        value={newHighNeidanLayer}
                        onChange={setNewHighNeidanLayer}
                      />
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          const name = newHighNeidanName.trim();
                          if (!name) return;
                          updateProfile((p) => {
                            p.advance.highNeidan = name;
                            p.advance.highNeidanLayer = newHighNeidanLayer;
                          });
                          setNewHighNeidanName("");
                        }}
                      >
                        {currentPet.profile.advance.highNeidan ? "替换" : "添加"}
                      </button>
                    </div>
                    {currentPet.profile.advance.highNeidan && (
                      <div className="char-skill-list">
                        {(() => {
                          const icon = resolvePetNeidanIcon(currentPet.profile.advance.highNeidan);
                          return (
                            <div className="char-skill-row">
                              <span className="char-skill-label">
                                {icon && <img className="char-skill-icon-sm" src={icon} alt="" />}
                                <span>{currentPet.profile.advance.highNeidan}</span>
                              </span>
                              <NumberInput
                                className="char-lv-input"
                                min={1}
                                max={5}
                                value={currentPet.profile.advance.highNeidanLayer ?? 5}
                                onChange={(n) => updateProfile((p) => (p.advance.highNeidanLayer = n))}
                              />
                              <button
                                type="button"
                                className="btn danger ghost"
                                onClick={() =>
                                  updateProfile((p) => {
                                    p.advance.highNeidan = undefined;
                                    p.advance.highNeidanLayer = undefined;
                                  })
                                }
                              >
                                删
                              </button>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                    <div className="char-subhead" style={{ marginTop: 14 }}>
                      <h3>低级内丹</h3>
                    </div>
                    <div className="inline-add-row">
                      <ComboInput
                        placeholder="内丹名称（如：静岳 / 灵身 / 矫健）"
                        value={newLowNeidanName}
                        options={PET_LOW_NEIDAN_OPTIONS}
                        onChange={setNewLowNeidanName}
                      />
                      <NumberInput
                        className="char-lv-input"
                        min={1}
                        max={5}
                        value={newLowNeidanLayer}
                        onChange={setNewLowNeidanLayer}
                      />
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          const name = newLowNeidanName.trim();
                          if (!name) return;
                          updateProfile((p) => {
                            p.advance.lowNeidanItems.push({ name, layer: newLowNeidanLayer });
                          });
                          setNewLowNeidanName("");
                        }}
                      >
                        添加
                      </button>
                    </div>
                    <div className="char-skill-list">
                      {currentPet.profile.advance.lowNeidanItems.map((nd, idx) => {
                        const icon = resolvePetNeidanIcon(nd.name);
                        return (
                          <div className="char-skill-row" key={`${nd.name}-${idx}`}>
                            <span className="char-skill-label">
                              {icon && <img className="char-skill-icon-sm" src={icon} alt="" />}
                              <span>{nd.name}</span>
                            </span>
                            <NumberInput
                              className="char-lv-input"
                              min={1}
                              max={5}
                              value={nd.layer ?? 5}
                              onChange={(n) => updateProfile((p) => (p.advance.lowNeidanItems[idx].layer = n))}
                            />
                            <button
                              type="button"
                              className="btn danger ghost"
                              onClick={() => updateProfile((p) => p.advance.lowNeidanItems.splice(idx, 1))}
                            >
                              删
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {tab === "stats" && (
                <div className="grid-2">
                  <div className="card">
                    <div className="card-head">
                      <h2>面板属性</h2>
                    </div>
                    <div className="char-form-grid">
                      {(
                        [
                          ["hp", "气血"],
                          ["mana", "魔法"],
                          ["attack", "攻击"],
                          ["defense", "防御"],
                          ["speed", "速度"],
                          ["magicPower", "法伤/灵力"],
                          ["magicDefense", "法防"],
                          ["constitution", "体质"],
                          ["magicStat", "魔力"],
                          ["strength", "力量"],
                          ["endurance", "耐力"],
                          ["agilityStat", "敏捷"],
                          ["potential", "潜能"],
                        ] as const
                      ).map(([key, label]) => (
                        <Field label={label} key={key}>
                          <NumberInput
                            min={0}
                            max={999999}
                            value={currentPet.profile.stats[key] ?? 0}
                            onChange={(n) => updateProfile((p) => (p.stats[key] = n > 0 ? n : undefined))}
                          />
                        </Field>
                      ))}
                    </div>
                  </div>

                  <div className="card">
                    <div className="card-head">
                      <h2>资质与成长</h2>
                    </div>
                    <div className="char-form-grid">
                      {(
                        [
                          ["attackApt", "攻击资质"],
                          ["defenseApt", "防御资质"],
                          ["hpApt", "体力资质"],
                          ["manaApt", "法力资质"],
                          ["speedApt", "速度资质"],
                          ["dodgeApt", "躲避资质"],
                        ] as const
                      ).map(([key, label]) => (
                        <Field label={label} key={key}>
                          <NumberInput
                            min={0}
                            max={3000}
                            value={currentPet.profile.aptitude[key]}
                            onChange={(n) => updateProfile((p) => (p.aptitude[key] = n))}
                          />
                        </Field>
                      ))}
                      <Field label="成长率">
                        <input
                          type="number"
                          step="0.001"
                          min={0}
                          max={2}
                          value={currentPet.profile.aptitude.growth || ""}
                          placeholder="如 1.297"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateProfile((p) => {
                              p.aptitude.growth = Number.isFinite(val) && val >= 0 ? val : 0;
                            });
                          }}
                        />
                      </Field>
                      <Field label="已用元宵">
                        <NumberInput
                          min={0}
                          max={200}
                          value={currentPet.profile.aptitude.yuanxiaoCount ?? 0}
                          onChange={(n) => updateProfile((p) => (p.aptitude.yuanxiaoCount = n))}
                        />
                      </Field>
                      <Field label="已用炼兽珍经">
                        <NumberInput
                          min={0}
                          max={100}
                          value={currentPet.profile.aptitude.lianshouCount ?? 0}
                          onChange={(n) => updateProfile((p) => (p.aptitude.lianshouCount = n))}
                        />
                      </Field>
                      <Field label="已用千金露">
                        <NumberInput
                          min={0}
                          max={100}
                          value={currentPet.profile.aptitude.qianjinluCount ?? 0}
                          onChange={(n) => updateProfile((p) => (p.aptitude.qianjinluCount = n))}
                        />
                      </Field>
                      <Field label="已用清灵仙露">
                        <NumberInput
                          min={0}
                          max={100}
                          value={currentPet.profile.aptitude.qinglingCount ?? 0}
                          onChange={(n) => updateProfile((p) => (p.aptitude.qinglingCount = n))}
                        />
                      </Field>
                    </div>
                    <div style={{ marginTop: 10 }}>
                      <label className="char-check">
                        <input
                          type="checkbox"
                          checked={Boolean(currentPet.profile.aptitude.huanseDan)}
                          onChange={(e) => updateProfile((p) => (p.aptitude.huanseDan = e.target.checked))}
                        />
                        已用幻色丹
                      </label>
                    </div>
                  </div>
                </div>
              )}
              </div>
            </>
          )}
        </div>
      </div>

      {editingSlot && equipDraft && (
        <Modal
          title={`编辑召唤兽${PET_EQUIP_SLOTS.find((s) => s.slot === editingSlot)?.label ?? ""}`}
          onClose={() => setEditingSlot(null)}
        >
          <div className="char-form-grid">
            <Field label="造型名称">
              <ComboInput
                placeholder="如：七星宝腕 / 九曜项圈"
                value={equipDraft.styleName ?? ""}
                options={PET_EQUIP_STYLE_OPTIONS}
                onChange={(v) => setEquipDraft({ ...equipDraft, styleName: v })}
              />
            </Field>
            <Field label="装备等级">
              <NumberInput min={0} max={145} value={equipDraft.level} onChange={(n) => setEquipDraft({ ...equipDraft, level: n })} />
            </Field>
            <Field label="耐久度">
              <NumberInput
                min={0}
                max={999}
                value={equipDraft.durability ?? 0}
                onChange={(n) => setEquipDraft({ ...equipDraft, durability: n > 0 ? n : undefined })}
              />
            </Field>
            <Field label="修理失败次数">
              <NumberInput
                min={0}
                max={5}
                value={equipDraft.failedCount ?? 0}
                onChange={(n) => setEquipDraft({ ...equipDraft, failedCount: n > 0 ? n : undefined })}
              />
            </Field>
            <Field label="主属性">
              <input
                type="text"
                placeholder="如：速度+45 / 防御+110 / 命中率+14%"
                value={equipDraft.mainStats}
                onChange={(e) => setEquipDraft({ ...equipDraft, mainStats: e.target.value })}
              />
            </Field>
            <Field label="绿字附加属性">
              <input
                type="text"
                placeholder="如：伤害+62 力量+22"
                value={equipDraft.bonusAttrs ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, bonusAttrs: e.target.value })}
              />
            </Field>
            <Field label="灵石属性">
              <select value={equipDraft.gemAttr ?? ""} onChange={(e) => setEquipDraft({ ...equipDraft, gemAttr: e.target.value })}>
                <option value="">无</option>
                {PET_EQUIP_GEM_ATTRS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="灵石镶嵌等级">
              <NumberInput
                min={0}
                max={10}
                value={equipDraft.gemLevel}
                onChange={(n) => setEquipDraft({ ...equipDraft, gemLevel: n })}
              />
            </Field>
            <Field label="套装效果" spanFull>
              <input
                type="text"
                placeholder="如：附加状态高级法术连击 / 善恶有报"
                value={equipDraft.setSkill ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, setSkill: e.target.value })}
              />
            </Field>
            <Field label="制造者" spanFull>
              <input
                type="text"
                value={equipDraft.maker ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, maker: e.target.value })}
              />
            </Field>
            {auth && (
              <div className="field" style={{ gridColumn: "1 / -1" }}>
                <span>关联 InMood 召唤兽装备资产（同步后写入 asset_relations）</span>
                <select
                  value={equipDraft.inmoodAssetUuid ?? ""}
                  onChange={(e) => {
                    const uuid = e.target.value || undefined;
                    const picked = uuid ? petEquipAssets.find((a) => a.uuid === uuid) : undefined;
                    if (!picked) {
                      setEquipDraft({
                        ...equipDraft,
                        inmoodAssetUuid: undefined,
                        cachedAssetName: undefined,
                        cachedPurchasePrice: undefined,
                      });
                      return;
                    }
                    if (isPetEquipBlank(equipDraft)) {
                      setEquipDraft(mapInMoodAssetToPetEquip(picked, equipDraft.slot, equipDraft));
                      toast("已自动带入关联召唤兽装备属性");
                    } else {
                      setEquipDraft({
                        ...equipDraft,
                        inmoodAssetUuid: uuid,
                        cachedAssetName: picked.name,
                        cachedPurchasePrice: toFiniteNumber(picked.purchasePrice),
                      });
                    }
                  }}
                >
                  <option value="">不关联</option>
                  {petEquipAssets.map((a) => (
                    <option key={a.uuid} value={a.uuid}>
                      {[a.bizId, a.name, a.domainSubCategory].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                </select>
                {equipDraft.inmoodAssetUuid && (() => {
                  const picked = petEquipAssets.find((a) => a.uuid === equipDraft.inmoodAssetUuid);
                  if (!picked) return null;
                  return (
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                      <span className="muted small">已关联：{picked.name}</span>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          setEquipDraft(mapInMoodAssetToPetEquip(picked, equipDraft.slot, equipDraft));
                          toast("已从关联资产导入属性");
                        }}
                      >
                        从资产导入属性（覆盖表单）
                      </button>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 14, gap: 8 }}>
            <button type="button" className="btn" onClick={() => setEditingSlot(null)}>
              取消
            </button>
            <button type="button" className="btn primary" onClick={saveEquipModal}>
              保存
            </button>
          </div>
        </Modal>
      )}

      {importOpen && auth && (
        <Modal title="从 InMood 导入召唤兽资产" onClose={() => setImportOpen(false)}>
          <div className="stack" style={{ gap: 12 }}>
            <Field label="选择 InMood 账本">
              <select
                value={importBookUuid}
                onChange={(e) => {
                  const v = e.target.value;
                  setImportBookUuid(v);
                  setLoadingRemote(true);
                  void fetchInMoodMhxyAssets(auth, v, "pet", updateAuthSession)
                    .then(setRemotePets)
                    .catch((err) => toast(err instanceof Error ? err.message : String(err)))
                    .finally(() => setLoadingRemote(false));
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
            {loadingRemote ? (
              <div className="muted">正在加载 InMood 召唤兽资产…</div>
            ) : remotePets.length === 0 ? (
              <div className="muted">该账本下暂无「梦幻西游 · 召唤兽」资产。</div>
            ) : (
              <div className="stack" style={{ gap: 8, maxHeight: 300, overflowY: "auto" }}>
                {remotePets.map((a) => {
                  const boundPet = db.pets.find((p) => p.assetLink?.assetUuid === a.uuid);
                  const attrs = a.domainAttributes ?? {};
                  return (
                    <div
                      key={a.uuid}
                      className="row"
                      style={{
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        border: "var(--border-soft)",
                        borderRadius: "var(--radius-sm)",
                      }}
                    >
                      <div>
                        <b>{a.name}</b>
                        <div className="muted small">
                          {[
                            a.bizId,
                            typeof attrs.species === "string" ? attrs.species : "",
                            toFiniteNumber(attrs.level as string | number) ? `${attrs.level}级` : "",
                            toFiniteNumber(a.purchasePrice) !== undefined ? `购入 ¥${toFiniteNumber(a.purchasePrice)}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn small primary"
                        disabled={Boolean(boundPet)}
                        onClick={() => handleImportSinglePet(a)}
                      >
                        {boundPet ? `已导入（${boundPet.name}）` : "导入到本地"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Modal>
      )}

      <PetEquipHoverTooltip state={hoverEquipTip} />
    </div>
  );
}
