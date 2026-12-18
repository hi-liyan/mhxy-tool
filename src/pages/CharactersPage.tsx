import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  buildSectSkillTemplate,
  charXiulianCap,
  createEmptyProfile,
  ELEMENTS,
  EQUIPMENT_SLOTS,
  GROWTH_STAGES,
  LIFE_SKILL_PRESETS,
  petXiulianCap,
  qiangZhuangShenSuCap,
  qianyuanDanCap,
  SECT_LIST,
  sectSkillCap,
  STORY_SKILL_PRESETS,
} from "../characterData";
import { CharacterAssetCard } from "../components/CharacterAssetCard";
import { EquipmentHoverTooltip, type EquipmentTooltipState } from "../components/EquipmentHoverTooltip";
import { Field, Modal, NumberInput, SegmentedControl, TabBar, useCollapsibleHeader, useUi, WanInput } from "../components/ui";
import { ROLE_OPTIONS, resolveRoleAvatar, resolveRoleName, resolveRoleSkillIcon } from "../cbgIcons";
import { resolveEquipmentIcon } from "../equipmentIcons";
import { resolvePetAvatar } from "../petIcons";
import {
  fetchInMoodBooks,
  fetchInMoodMhxyAssets,
  isEquipmentBlank,
  mapInMoodAssetToEquipment,
  toFiniteNumber,
  type InMoodAsset,
} from "../inmoodAssets";
import { useStore } from "../store";
import type {
  Account,
  CharacterEquipment,
  CharacterProfile,
  CharacterTreasure,
  EquipmentSlot,
} from "../types";
import { fmtCoin, fromWan, toWan, uid } from "../utils";

type ViewMode = "overview" | "detail";
type DetailTab = "basic" | "skills" | "meridian" | "treasures" | "equipments" | "pets";

const DETAIL_TABS: { key: DetailTab; label: string }[] = [
  { key: "basic", label: "基础与修炼" },
  { key: "skills", label: "师门与帮派" },
  { key: "meridian", label: "剧情与经脉" },
  { key: "treasures", label: "法宝与灵宝" },
  { key: "equipments", label: "装备与灵饰" },
  { key: "pets", label: "召唤兽" },
];

const TIER_OPTIONS: { value: CharacterTreasure["tier"]; label: string }[] = [
  { value: 1, label: "1 级法宝" },
  { value: 2, label: "2 级法宝" },
  { value: 3, label: "3 级法宝" },
  { value: 4, label: "4 级法宝" },
  { value: "lingbao", label: "灵宝" },
];

function stageLabel(stage: CharacterProfile["basic"]["stage"]): string {
  return GROWTH_STAGES.find((s) => s.value === stage)?.label ?? "未飞升";
}

function slotLabel(slot: EquipmentSlot): string {
  return EQUIPMENT_SLOTS.find((s) => s.slot === slot)?.label ?? slot;
}

function shortSect(sect: string): string {
  return SECT_LIST.find((s) => s.name === sect)?.shortName ?? (sect || "—");
}

function SortableSectSkillRow({
  id,
  sk,
  onNameChange,
  onMainChange,
  onLevelChange,
  onDelete,
}: {
  id: string;
  sk: CharacterProfile["sectSkills"][number];
  onNameChange: (val: string) => void;
  onMainChange: (checked: boolean) => void;
  onLevelChange: (n: number) => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const icon = resolveRoleSkillIcon(sk.name);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`char-skill-row${isDragging ? " is-dragging" : ""}`}
      data-tauri-drag-region="false"
    >
      <button
        type="button"
        className="char-drag-handle"
        title="拖动调整技能顺序"
        {...attributes}
        {...listeners}
      >
        ⋮⋮
      </button>
      {icon ? <img className="char-skill-icon" src={icon} alt="" /> : null}
      <input type="text" value={sk.name} onChange={(e) => onNameChange(e.target.value)} />
      <label className="char-check">
        <input type="checkbox" checked={Boolean(sk.isMain)} onChange={(e) => onMainChange(e.target.checked)} />
        主技能
      </label>
      <NumberInput className="char-lv-input" min={0} max={180} value={sk.level} onChange={onLevelChange} />
      <button type="button" className="btn danger ghost" onClick={onDelete}>
        删
      </button>
    </div>
  );
}

/** 仅响应横向滚动的滚轮容器，阻止垂直滚轮事件冒泡触发页面上下滚动 */
function HorizontalWheelRow({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        e.preventDefault();
        e.stopPropagation();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  return (
    <div ref={ref} className={className} data-tauri-drag-region="false">
      {children}
    </div>
  );
}

export default function CharactersPage({
  onGoAccounts,
  onOpenPet,
}: {
  onGoAccounts: () => void;
  onOpenPet?: (petId: string) => void;
}) {
  const { db, auth, update, updateAuthSession } = useStore();
  const { confirm, toast } = useUi();

  const [mode, setMode] = useState<ViewMode>("overview");
  const [selectedId, setSelectedId] = useState<string>(() => db.accounts[0]?.id ?? "");
  const [tab, setTab] = useState<DetailTab>("basic");
  const headerScroll = useCollapsibleHeader(`${mode}:${selectedId}`);

  // 弹窗状态：装备编辑、复制模板
  const [editingSlot, setEditingSlot] = useState<EquipmentSlot | null>(null);
  const [equipDraft, setEquipDraft] = useState<CharacterEquipment | null>(null);
  const [equipAssets, setEquipAssets] = useState<InMoodAsset[]>([]);
  const [copyOpen, setCopyOpen] = useState(false);
  const [bindPetOpen, setBindPetOpen] = useState(false);
  const [tplPreviewOpen, setTplPreviewOpen] = useState(false);
  const [tplKeepLevels, setTplKeepLevels] = useState(true);

  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  // 快捷新增输入
  const [newLifeName, setNewLifeName] = useState("");
  const [newStoryName, setNewStoryName] = useState("");
  const [newTreasureName, setNewTreasureName] = useState("");
  const [newTreasureTier, setNewTreasureTier] = useState<CharacterTreasure["tier"]>(1);

  // 装备悬浮属性浮层（带 180ms 防抖）
  const [hoverEquipTip, setHoverEquipTip] = useState<EquipmentTooltipState | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const clearEquipHover = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverEquipTip(null);
  };

  const scheduleEquipHover = (
    el: HTMLElement,
    eq: CharacterEquipment | undefined,
    label: string,
    group: "gear" | "lingShi",
  ) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (!eq || (isEquipmentBlank(eq) && !eq.inmoodAssetUuid && !eq.cachedAssetName)) {
      setHoverEquipTip(null);
      return;
    }
    const anchorRect = el.getBoundingClientRect();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoverEquipTip({ equipment: eq, slotLabel: label, group, anchorRect });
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

  const currentAccount: Account | undefined = useMemo(
    () => db.accounts.find((a) => a.id === selectedId) ?? db.accounts[0],
    [db.accounts, selectedId],
  );

  const profile: CharacterProfile = useMemo(
    () => currentAccount?.profile ?? createEmptyProfile(),
    [currentAccount],
  );

  const updateProfile = (mutator: (p: CharacterProfile) => void) => {
    if (!currentAccount) return;
    update((d) => {
      const acc = d.accounts.find((a) => a.id === currentAccount.id);
      if (!acc) return;
      if (!acc.profile) acc.profile = createEmptyProfile();
      mutator(acc.profile);
      const now = Date.now();
      acc.profile.updatedAt = now;
      acc.updatedAt = now;
    });
  };

  const handleSelectSect = (sectName: string) => {
    const meta = SECT_LIST.find((s) => s.name === sectName);
    updateProfile((p) => {
      p.basic.sect = sectName;
      if (meta) {
        if (!meta.schools.includes(p.basic.school ?? "")) {
          p.basic.school = meta.schools[0] ?? "";
        }
        if (p.sectSkills.length === 0) {
          p.sectSkills = buildSectSkillTemplate(sectName, db.settings.sectSkillTemplates);
        }
      }
    });
  };

  const openUseSectTemplate = () => {
    if (!profile.basic.sect) {
      toast("请先选择门派");
      return;
    }
    setTplKeepLevels(true);
    setTplPreviewOpen(true);
  };

  const applySectTemplate = () => {
    if (!profile.basic.sect) return;
    const tpl = buildSectSkillTemplate(profile.basic.sect, db.settings.sectSkillTemplates);
    updateProfile((p) => {
      const levelByName = new Map(p.sectSkills.map((s) => [s.name.trim(), s.level]));
      p.sectSkills = tpl.map((item) => ({
        ...item,
        level: tplKeepLevels ? (levelByName.get(item.name.trim()) ?? 0) : 0,
      }));
    });
    setTplPreviewOpen(false);
    toast("已套用门派技能模板");
  };

  const handleSaveAsSectTemplate = async () => {
    const sect = profile.basic.sect.trim();
    if (!sect) {
      toast("请先选择门派");
      return;
    }
    if (profile.sectSkills.length === 0) {
      toast("当前没有可保存的师门技能");
      return;
    }
    const ok = await confirm({
      title: "设为门派模板",
      message: `确定将当前师门技能顺序与主技能配置设为「${sect}」的默认模板吗？`,
      okText: "保存模板",
    });
    if (!ok) return;
    const templateItems = profile.sectSkills.map((s) => ({
      name: s.name.trim() || "未命名技能",
      isMain: Boolean(s.isMain),
    }));
    update((d) => {
      d.settings.sectSkillTemplates = {
        ...(d.settings.sectSkillTemplates ?? {}),
        [sect]: templateItems,
      };
    });
    toast(`已将当前配置设为「${sect}」门派模板`);
  };

  const handleSectSkillDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const fromIdx = Number(String(active.id).replace("sect-skill-", ""));
    const toIdx = Number(String(over.id).replace("sect-skill-", ""));
    if (!Number.isInteger(fromIdx) || !Number.isInteger(toIdx) || fromIdx === toIdx) return;
    updateProfile((p) => {
      if (fromIdx < 0 || fromIdx >= p.sectSkills.length || toIdx < 0 || toIdx >= p.sectSkills.length) return;
      p.sectSkills = arrayMove(p.sectSkills, fromIdx, toIdx);
    });
  };

  const openEquipModal = (slot: EquipmentSlot) => {
    clearEquipHover();
    const found = profile.equipments.find((e) => e.slot === slot) ?? {
      slot,
      level: 0,
      gemType: "",
      gemLevel: 0,
      mainStats: "",
      subStats: "",
      specialSkill: "",
      specialEffect: "",
      runes: "",
      setEffect: "",
    };
    setEquipDraft({ ...found });
    setEditingSlot(slot);
    if (auth && equipAssets.length === 0) {
      void (async () => {
        try {
          let bookUuid = db.settings.inmoodBookUuid || currentAccount?.assetLink?.accountBookUuid || "";
          if (!bookUuid) {
            const books = await fetchInMoodBooks(auth, updateAuthSession);
            bookUuid = books.find((b) => b.isDefault)?.uuid ?? books[0]?.uuid ?? "";
          }
          if (bookUuid) {
            const list = await fetchInMoodMhxyAssets(auth, bookUuid, "equipment,ling_shi", updateAuthSession);
            setEquipAssets(list);
          }
        } catch {
          // 离线或拉取失败时不阻塞装备编辑
        }
      })();
    }
  };

  const saveEquipModal = () => {
    if (!equipDraft) return;
    updateProfile((p) => {
      const idx = p.equipments.findIndex((e) => e.slot === equipDraft.slot);
      if (idx >= 0) p.equipments[idx] = equipDraft;
      else p.equipments.push(equipDraft);
    });
    setEditingSlot(null);
    setEquipDraft(null);
    toast(`已更新${slotLabel(equipDraft.slot)}`);
  };

  const handleCopyFrom = async (sourceId: string) => {
    const src = db.accounts.find((a) => a.id === sourceId);
    if (!src?.profile || !currentAccount) return;
    const ok = await confirm({
      title: "复制角色档案",
      message: `确定将「${src.name}」的角色档案复制到「${currentAccount.name}」吗？这将覆盖当前号的档案内容。`,
      danger: true,
    });
    if (!ok) return;
    const cloned = JSON.parse(JSON.stringify(src.profile)) as CharacterProfile;
    cloned.updatedAt = Date.now();
    update((d) => {
      const acc = d.accounts.find((a) => a.id === currentAccount.id);
      if (acc) acc.profile = cloned;
    });
    setCopyOpen(false);
    toast(`已从「${src.name}」复制档案`);
  };

  const cCap = charXiulianCap(profile.basic.level, profile.basic.stage);
  const pCap = petXiulianCap(profile.basic.level, profile.basic.stage);
  const sCap = sectSkillCap(profile.basic.level, profile.basic.stage);
  const qsCap = qiangZhuangShenSuCap(profile.basic.level, profile.basic.stage);
  const danCap = qianyuanDanCap(profile.basic.level);
  const historyXiulianLimit = Math.floor(profile.basic.gangHistoryContrib / 150);
  const equippedTreasureCount = profile.treasures.filter((t) => t.equipped).length;
  const currentSectMeta = SECT_LIST.find((s) => s.name === profile.basic.sect);

  if (db.accounts.length === 0) {
    return (
      <div className="page">
        <div className="page-head">
          <h1>角色档案</h1>
          <button className="btn primary" onClick={onGoAccounts}>
            前往账号管理
          </button>
        </div>
        <div className="card">
          <div className="muted">当前还没有多开账号，请先在「设置 → 账号管理」中添加账号。</div>
        </div>
      </div>
    );
  }

  return (
    <div className="char-page" data-tauri-drag-region="false">
      <div className="char-fixed-top">
        <div className="page-head">
          <div className="char-head-left">
            <h1>角色档案</h1>
            <SegmentedControl
              layoutId="char-view-seg"
              value={mode}
              onChange={setMode}
              options={[
                { key: "overview", label: "五开总览" },
                { key: "detail", label: "单号详情" },
              ]}
            />
          </div>
          <div className="actions">
            <button type="button" className="btn" onClick={onGoAccounts}>
              管理多开账号
            </button>
          </div>
        </div>

        {mode === "detail" && (
          <div className="card char-account-bar">
            <SegmentedControl
              layoutId="char-acc-seg"
              value={currentAccount?.id ?? ""}
              onChange={setSelectedId}
              options={db.accounts.map((acc) => {
                const nick = acc.profile?.basic.nickname ? `(${acc.profile.basic.nickname})` : "";
                const sectText = acc.profile?.basic.sect ? `·${shortSect(acc.profile.basic.sect)}` : "";
                const lvText = acc.profile?.basic.level ? ` ${acc.profile.basic.level}` : "";
                const avatar = resolveRoleAvatar(acc.profile, "small");
                return {
                  key: acc.id,
                  label: (
                    <span className="char-seg-acc">
                      {avatar && <img className="char-avatar-xs" src={avatar} alt="" />}
                      <span>{`${acc.name}${nick}${sectText}${lvText}`}</span>
                    </span>
                  ),
                };
              })}
            />
            <div className="actions">
              <button type="button" className="btn" onClick={() => setCopyOpen(true)} disabled={db.accounts.length < 2}>
                从其他号复制
              </button>
            </div>
          </div>
        )}
      </div>

      <div
        className="char-scroll-body"
        ref={mode === "detail" ? headerScroll.scrollRef : undefined}
        onScroll={mode === "detail" ? headerScroll.onScroll : undefined}
        onWheel={mode === "detail" ? headerScroll.onWheel : undefined}
      >
        <div className="char-scroll-inner">
      {mode === "overview" ? (
        <div className="card">
          <div className="card-head">
            <h2>五开账号组总览（共 {db.accounts.length} 个角色）</h2>
            <span className="muted small">点击任意角色行即可进入详情编辑</span>
          </div>
          <div className="table-wrap">
            <table className="table char-overview-table">
              <thead>
                <tr>
                  <th>账号 / 昵称</th>
                  <th>等级</th>
                  <th>门派</th>
                  <th>阶段</th>
                  <th title="攻击 / 法术 / 防御 / 抗法修炼">人物四修</th>
                  <th title="攻击 / 法术 / 防御 / 抗法修炼">宠修</th>
                  <th>强身/强壮/神速</th>
                  <th>乾元丹</th>
                  <th>三界功绩</th>
                  <th>储备金</th>
                </tr>
              </thead>
              <tbody>
                {db.accounts.map((acc) => {
                  const p = acc.profile;
                  const lowSanJie = p ? p.basic.sanJie < 500 : false;
                  const cap = p ? charXiulianCap(p.basic.level, p.basic.stage) : 20;
                  const avatar = resolveRoleAvatar(p, "small");
                  return (
                    <tr
                      key={acc.id}
                      className="char-overview-row"
                      onClick={() => {
                        setSelectedId(acc.id);
                        setMode("detail");
                      }}
                    >
                      <td>
                        <div className="char-overview-name">
                          {avatar && <img className="char-avatar-sm" src={avatar} alt="" />}
                          <span>
                            <b>{acc.name}</b>
                            {p?.basic.nickname && <span className="muted small"> · {p.basic.nickname}</span>}
                            {acc.defaultSelected && <span className="char-mini-tag">默认</span>}
                          </span>
                        </div>
                      </td>
                      <td>{p && p.basic.level > 0 ? `${p.basic.level} 级` : <span className="muted">未填</span>}</td>
                      <td>{p?.basic.sect ? shortSect(p.basic.sect) : <span className="muted">—</span>}</td>
                      <td>{p ? stageLabel(p.basic.stage) : <span className="muted">—</span>}</td>
                      <td className="mono">
                        {p ? (
                          <span>
                            {p.charCultivation.attack}/{p.charCultivation.magic}/{p.charCultivation.defense}/
                            {p.charCultivation.magicDefense}
                            <span className="muted small"> (限{cap})</span>
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="mono">
                        {p
                          ? `${p.petCultivation.attack}/${p.petCultivation.magic}/${p.petCultivation.defense}/${p.petCultivation.magicDefense}`
                          : "—"}
                      </td>
                      <td className="mono">
                        {p ? `${p.gangSkills.qiangShen}/${p.gangSkills.qiangZhuang}/${p.gangSkills.shenSu}` : "—"}
                      </td>
                      <td>
                        {p ? `${p.meridian.danCount}/${qianyuanDanCap(p.basic.level)}` : "—"}
                      </td>
                      <td>
                        {p ? (
                          <span className={lowSanJie ? "loss" : ""}>
                            {p.basic.sanJie} / {p.basic.sanJieCap}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{p ? fmtCoin(p.basic.reserveCoin) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          <div className={`char-meta-collapse${headerScroll.collapsed ? " is-collapsed" : ""}`}>
            <div className="char-meta-collapse-inner">
              {/* 角色摘要条（与总览列表保持一致的关键指标） */}
              <div className="card" style={{ padding: "8px 14px" }}>
            <div className="table-wrap">
              <table className="table char-overview-table">
                <thead>
                  <tr>
                    <th>等级</th>
                    <th>门派</th>
                    <th>阶段</th>
                    <th title="攻击 / 法术 / 防御 / 抗法修炼">人物四修</th>
                    <th title="攻击 / 法术 / 防御 / 抗法修炼">宠修</th>
                    <th>强身/强壮/神速</th>
                    <th>乾元丹</th>
                    <th>三界功绩</th>
                    <th>储备金</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{profile.basic.level > 0 ? `${profile.basic.level} 级` : <span className="muted">未填</span>}</td>
                    <td>{profile.basic.sect ? shortSect(profile.basic.sect) : <span className="muted">—</span>}</td>
                    <td>{stageLabel(profile.basic.stage)}</td>
                    <td className="mono">
                      {profile.charCultivation.attack}/{profile.charCultivation.magic}/{profile.charCultivation.defense}/
                      {profile.charCultivation.magicDefense}
                      <span className="muted small"> (限{cCap})</span>
                    </td>
                    <td className="mono">
                      {profile.petCultivation.attack}/{profile.petCultivation.magic}/{profile.petCultivation.defense}/
                      {profile.petCultivation.magicDefense}
                    </td>
                    <td className="mono">
                      {profile.gangSkills.qiangShen}/{profile.gangSkills.qiangZhuang}/{profile.gangSkills.shenSu}
                    </td>
                    <td>
                      {profile.meridian.danCount}/{danCap}
                    </td>
                    <td>
                      <span className={profile.basic.sanJie < 500 ? "loss" : ""}>
                        {profile.basic.sanJie} / {profile.basic.sanJieCap}
                      </span>
                    </td>
                    <td>{fmtCoin(profile.basic.reserveCoin)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

              {/* InMood 资产关联 */}
              <CharacterAssetCard account={currentAccount} profile={profile} />
            </div>
          </div>

          {/* 模块选项卡（吸顶） */}
          <div className={`char-sticky-tabs${headerScroll.collapsed ? " is-stuck" : ""}`}>
            <TabBar tabs={DETAIL_TABS} value={tab} onChange={setTab} />
            {headerScroll.collapsed && (
              <button type="button" className="char-expand-meta-btn" onClick={headerScroll.expand}>
                展开概览 ▾
              </button>
            )}
          </div>

          <div className="char-tab-body">

          {tab === "basic" && (
            <div className="grid-2">
              <div className="card">
                <div className="card-head">
                  <div className="row" style={{ gap: 10, alignItems: "center" }}>
                    {(() => {
                      const bigAvatar = resolveRoleAvatar(profile, "big");
                      const rName = resolveRoleName(profile);
                      return bigAvatar ? (
                        <img className="char-avatar-lg" src={bigAvatar} alt={rName ?? ""} title={rName ?? undefined} />
                      ) : null;
                    })()}
                    <h2>基础信息与资产</h2>
                  </div>
                </div>
                <div className="char-form-grid">
                  <Field label="角色昵称">
                    <input
                      type="text"
                      placeholder="游戏内角色名称（选填）"
                      value={profile.basic.nickname ?? ""}
                      onChange={(e) =>
                        updateProfile((p) => {
                          p.basic.nickname = e.target.value;
                        })
                      }
                    />
                  </Field>
                  <Field label="角色造型">
                    <select
                      value={profile.basic.role ?? ""}
                      onChange={(e) =>
                        updateProfile((p) => {
                          p.basic.role = e.target.value;
                        })
                      }
                    >
                      <option value="">
                        {resolveRoleName(profile) ? `自动匹配（${resolveRoleName(profile)}）` : "自动（按门派匹配）"}
                      </option>
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r.id} value={r.name}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="等级 (0~175)">
                    <NumberInput
                      min={0}
                      max={175}
                      value={profile.basic.level}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.basic.level = n;
                        })
                      }
                    />
                  </Field>
                  <Field label="门派">
                    <select value={profile.basic.sect} onChange={(e) => handleSelectSect(e.target.value)}>
                      <option value="">请选择门派</option>
                      {SECT_LIST.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="流派">
                    {currentSectMeta ? (
                      <select
                        value={profile.basic.school ?? ""}
                        onChange={(e) =>
                          updateProfile((p) => {
                            p.basic.school = e.target.value;
                          })
                        }
                      >
                        <option value="">请选择流派</option>
                        {currentSectMeta.schools.map((sc) => (
                          <option key={sc} value={sc}>
                            {sc}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        placeholder="如：勾魂阎罗"
                        value={profile.basic.school ?? ""}
                        onChange={(e) =>
                          updateProfile((p) => {
                            p.basic.school = e.target.value;
                          })
                        }
                      />
                    )}
                  </Field>
                  <Field label="成长阶段">
                    <select
                      value={profile.basic.stage}
                      onChange={(e) =>
                        updateProfile((p) => {
                          p.basic.stage = e.target.value as CharacterProfile["basic"]["stage"];
                        })
                      }
                    >
                      {GROWTH_STAGES.map((st) => (
                        <option key={st.value} value={st.value}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="当前三界功绩">
                    <NumberInput
                      min={0}
                      max={profile.basic.sanJieCap}
                      value={profile.basic.sanJie}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.basic.sanJie = Math.min(n, p.basic.sanJieCap);
                        })
                      }
                    />
                  </Field>
                  <Field label="三界功绩上限">
                    <NumberInput
                      min={1000}
                      max={9999}
                      value={profile.basic.sanJieCap}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.basic.sanJieCap = n;
                        })
                      }
                    />
                  </Field>
                  <Field label="储备金（万）">
                    <WanInput
                      value={toWan(profile.basic.reserveCoin)}
                      onChange={(val) => {
                        const c = fromWan(val);
                        if (c !== null) {
                          updateProfile((p) => {
                            p.basic.reserveCoin = c;
                          });
                        }
                      }}
                    />
                  </Field>
                  <Field label="现金（万）">
                    <WanInput
                      value={toWan(profile.basic.cashCoin)}
                      onChange={(val) => {
                        const c = fromWan(val);
                        if (c !== null) {
                          updateProfile((p) => {
                            p.basic.cashCoin = c;
                          });
                        }
                      }}
                    />
                  </Field>
                  <Field label="当前可用帮贡">
                    <NumberInput
                      min={0}
                      max={999999}
                      value={profile.basic.gangContrib}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.basic.gangContrib = n;
                        })
                      }
                    />
                  </Field>
                  <Field label="历史帮贡" hint={`限修 ${historyXiulianLimit} 级`}>
                    <NumberInput
                      min={0}
                      max={999999}
                      value={profile.basic.gangHistoryContrib}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.basic.gangHistoryContrib = n;
                        })
                      }
                    />
                  </Field>
                </div>
              </div>

              <div className="char-col-stack">
                <div className="card">
                  <div className="card-head">
                    <h2>人物修炼</h2>
                    <span className="muted small">当前阶段上限：{cCap} 级</span>
                  </div>
                  <div className="char-form-grid">
                    {(
                      [
                        ["attack", "攻击修炼"],
                        ["magic", "法术修炼"],
                        ["defense", "防御修炼"],
                        ["magicDefense", "抗法修炼"],
                        ["hunting", "猎术修炼"],
                      ] as const
                    ).map(([key, label]) => (
                      <Field label={label} key={key}>
                        <NumberInput
                          min={0}
                          max={25}
                          value={profile.charCultivation[key]}
                          onChange={(n) =>
                            updateProfile((p) => {
                              p.charCultivation[key] = n;
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                </div>

                <div className="card">
                  <div className="card-head">
                    <h2>召唤兽修炼</h2>
                    <span className="muted small">当前阶段上限：{pCap} 级</span>
                  </div>
                  <div className="char-form-grid">
                    {(
                      [
                        ["attack", "攻击控制力"],
                        ["magic", "法术控制力"],
                        ["defense", "防御控制力"],
                        ["magicDefense", "抗法控制力"],
                      ] as const
                    ).map(([key, label]) => (
                      <Field label={label} key={key}>
                        <NumberInput
                          min={0}
                          max={25}
                          value={profile.petCultivation[key]}
                          onChange={(n) =>
                            updateProfile((p) => {
                              p.petCultivation[key] = n;
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "skills" && (
            <div className="grid-2">
              <div className="card">
                <div className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
                  <h2 style={{ whiteSpace: "nowrap" }}>师门技能（上限 {sCap} 级）</h2>
                  <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className="btn small"
                      style={{ whiteSpace: "nowrap" }}
                      onClick={handleSaveAsSectTemplate}
                    >
                      设为门派模板
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      style={{ whiteSpace: "nowrap" }}
                      onClick={openUseSectTemplate}
                    >
                      使用门派模板
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      style={{ whiteSpace: "nowrap" }}
                      onClick={() =>
                        updateProfile((p) => {
                          p.sectSkills.push({ name: `技能${p.sectSkills.length + 1}`, isMain: false, level: 0 });
                        })
                      }
                    >
                      + 添加
                    </button>
                  </div>
                </div>
                {profile.sectSkills.length === 0 ? (
                  <div className="muted small">
                    尚未添加师门技能。请先选择门派，或点击右上角「使用门派模板」。
                  </div>
                ) : (
                  <DndContext
                    sensors={dndSensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleSectSkillDragEnd}
                  >
                    <SortableContext
                      items={profile.sectSkills.map((_, idx) => `sect-skill-${idx}`)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="char-skill-list" data-tauri-drag-region="false">
                        {profile.sectSkills.map((sk, idx) => (
                          <SortableSectSkillRow
                            key={`sect-skill-${idx}`}
                            id={`sect-skill-${idx}`}
                            sk={sk}
                            onNameChange={(val) =>
                              updateProfile((p) => {
                                p.sectSkills[idx].name = val;
                              })
                            }
                            onMainChange={(checked) =>
                              updateProfile((p) => {
                                p.sectSkills[idx].isMain = checked;
                              })
                            }
                            onLevelChange={(n) =>
                              updateProfile((p) => {
                                p.sectSkills[idx].level = n;
                              })
                            }
                            onDelete={() =>
                              updateProfile((p) => {
                                p.sectSkills.splice(idx, 1);
                              })
                            }
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </div>

              <div className="card">
                <div className="card-head" style={{ gap: 10, flexWrap: "wrap" }}>
                  <h2 style={{ whiteSpace: "nowrap" }}>帮派辅助与生活技能</h2>
                  <div className="char-head-add">
                    <input
                      type="text"
                      placeholder="自定义帮派技能名称"
                      value={newLifeName}
                      onChange={(e) => setNewLifeName(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        const name = newLifeName.trim();
                        if (!name) return;
                        updateProfile((p) => {
                          if (!p.gangSkills.lifeSkills.some((x) => x.name === name)) {
                            p.gangSkills.lifeSkills.push({ name, level: 0 });
                          }
                        });
                        setNewLifeName("");
                      }}
                    >
                      添加
                    </button>
                  </div>
                </div>
                {(() => {
                  const availPresets = LIFE_SKILL_PRESETS.filter(
                    (n) => !profile.gangSkills.lifeSkills.some((x) => x.name === n),
                  );
                  if (availPresets.length === 0) return null;
                  return (
                    <HorizontalWheelRow className="char-preset-chips-scroll">
                      {availPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className="char-chip"
                          onClick={() =>
                            updateProfile((p) => {
                              p.gangSkills.lifeSkills.push({ name: preset, level: 0 });
                            })
                          }
                        >
                          + {preset}
                        </button>
                      ))}
                    </HorizontalWheelRow>
                  );
                })()}
                <div className="char-form-grid">
                  {(
                    [
                      { key: "qiangShen", label: "强身术", iconName: "强身术", max: 160 },
                      { key: "mingXiang", label: "冥想", iconName: "冥想", max: 160 },
                      { key: "qiangZhuang", label: `强壮（限 ${qsCap} 级）`, iconName: "强壮", max: 60 },
                      { key: "shenSu", label: `神速（限 ${qsCap} 级）`, iconName: "神速", max: 60 },
                      { key: "yangSheng", label: "养生之道", iconName: "养生之道", max: 160 },
                      { key: "jianShen", label: "健身术", iconName: "健身术", max: 160 },
                    ] as const
                  ).map((item) => {
                    const icon = resolveRoleSkillIcon(item.iconName);
                    return (
                      <label className="field" key={item.key}>
                        <span className="char-skill-label">
                          {icon && <img className="char-skill-icon-sm" src={icon} alt="" />}
                          <span>{item.label}</span>
                        </span>
                        <NumberInput
                          min={0}
                          max={item.max}
                          value={profile.gangSkills[item.key]}
                          onChange={(n) =>
                            updateProfile((p) => {
                              p.gangSkills[item.key] = n;
                            })
                          }
                        />
                      </label>
                    );
                  })}
                  {profile.gangSkills.lifeSkills.map((sk, idx) => {
                    const icon = resolveRoleSkillIcon(sk.name);
                    return (
                    <label className="field" key={`${sk.name}-${idx}`}>
                      <span className="field-label">
                        <span className="char-skill-label">
                          {icon && <img className="char-skill-icon-sm" src={icon} alt="" />}
                          <span>{sk.name}</span>
                        </span>
                        <button
                          type="button"
                          className="char-field-del"
                          title={`删除 ${sk.name}`}
                          onClick={() =>
                            updateProfile((p) => {
                              p.gangSkills.lifeSkills.splice(idx, 1);
                            })
                          }
                        >
                          删除
                        </button>
                      </span>
                      <NumberInput
                        min={0}
                        max={160}
                        value={sk.level}
                        onChange={(n) =>
                          updateProfile((p) => {
                            p.gangSkills.lifeSkills[idx].level = n;
                          })
                        }
                      />
                    </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === "meridian" && (
            <div className="grid-2">
              <div className="card">
                <div className="card-head">
                  <h2>剧情技能</h2>
                  <label className="row small">
                    <span>剩余剧情点</span>
                    <NumberInput
                      className="char-lv-input"
                      min={0}
                      max={100}
                      value={profile.storySkills.availablePoints}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.storySkills.availablePoints = n;
                        })
                      }
                    />
                  </label>
                </div>
                <div className="char-preset-chips" style={{ marginBottom: 10 }}>
                  {STORY_SKILL_PRESETS.filter((n) => !profile.storySkills.learned.some((x) => x.name === n)).map(
                    (preset) => (
                      <button
                        key={preset}
                        className="char-chip"
                        onClick={() =>
                          updateProfile((p) => {
                            p.storySkills.learned.push({ name: preset, level: 1 });
                          })
                        }
                      >
                        + {preset}
                      </button>
                    ),
                  )}
                </div>
                <div className="inline-add-row">
                  <input
                    type="text"
                    placeholder="自定义剧情技能名称"
                    value={newStoryName}
                    onChange={(e) => setNewStoryName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const name = newStoryName.trim();
                      if (!name) return;
                      updateProfile((p) => {
                        if (!p.storySkills.learned.some((x) => x.name === name)) {
                          p.storySkills.learned.push({ name, level: 1 });
                        }
                      });
                      setNewStoryName("");
                    }}
                  >
                    添加
                  </button>
                </div>
                <div className="char-skill-list">
                  {profile.storySkills.learned.map((sk, idx) => {
                    const icon = resolveRoleSkillIcon(sk.name);
                    return (
                    <div className="char-skill-row" key={`${sk.name}-${idx}`}>
                      <span className="char-skill-label">
                        {icon && <img className="char-skill-icon-sm" src={icon} alt="" />}
                        <span>{sk.name}</span>
                      </span>
                      <NumberInput
                        className="char-lv-input"
                        min={0}
                        max={20}
                        value={sk.level}
                        onChange={(n) =>
                          updateProfile((p) => {
                            p.storySkills.learned[idx].level = n;
                          })
                        }
                      />
                      <button
                        className="btn danger ghost"
                        onClick={() =>
                          updateProfile((p) => {
                            p.storySkills.learned.splice(idx, 1);
                          })
                        }
                      >
                        删
                      </button>
                    </div>
                    );
                  })}
                </div>
              </div>

              <div className="card">
                <div className="card-head">
                  <h2>乾元丹与奇经八脉</h2>
                  <span className="muted small">当前等级上限：{danCap} 颗</span>
                </div>
                <div className="char-form-grid">
                  <label className="field">
                    <span>已炼化乾元丹 (0~9)</span>
                    <NumberInput
                      min={0}
                      max={9}
                      value={profile.meridian.danCount}
                      onChange={(n) =>
                        updateProfile((p) => {
                          p.meridian.danCount = n;
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>当前启用经脉流派</span>
                    <input
                      type="text"
                      placeholder="如：妙谛金莲"
                      value={profile.meridian.activeSchool}
                      onChange={(e) =>
                        updateProfile((p) => {
                          p.meridian.activeSchool = e.target.value;
                        })
                      }
                    />
                  </label>
                </div>
                <div className="char-subhead">
                  <h3>7 层经脉点法（0 表示未点，1/2/3 表示第几列）</h3>
                </div>
                <div className="char-meridian-row">
                  {Array.from({ length: 7 }, (_, i) => (
                    <label className="field" key={i}>
                      <span>第 {i + 1} 层</span>
                      <NumberInput
                        min={0}
                        max={3}
                        value={profile.meridian.nodes[i] ?? 0}
                        onChange={(n) =>
                          updateProfile((p) => {
                            const next = [...p.meridian.nodes];
                            next[i] = n;
                            p.meridian.nodes = next;
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === "treasures" && (
            <div className="card">
              <div className="card-head">
                <h2>法宝与灵宝（已佩戴 {equippedTreasureCount} / 3）</h2>
              </div>
              <div className="inline-add-row">
                <input
                  type="text"
                  placeholder="法宝/灵宝名称（如：试剑石、风袋、九黎战鼓）"
                  value={newTreasureName}
                  onChange={(e) => setNewTreasureName(e.target.value)}
                />
                <select
                  value={String(newTreasureTier)}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNewTreasureTier(v === "lingbao" ? "lingbao" : (Number(v) as 1 | 2 | 3 | 4));
                  }}
                >
                  {TIER_OPTIONS.map((opt) => (
                    <option key={String(opt.value)} value={String(opt.value)}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    const name = newTreasureName.trim();
                    if (!name) return;
                    updateProfile((p) => {
                      p.treasures.push({
                        id: uid(),
                        name,
                        tier: newTreasureTier,
                        level: 0,
                        equipped: false,
                      });
                    });
                    setNewTreasureName("");
                  }}
                >
                  + 添加法宝
                </button>
              </div>
              {profile.treasures.length === 0 ? (
                <div className="muted small">暂无记录，请在上方添加常用法宝或灵宝。</div>
              ) : (
                <div className="char-skill-list">
                  {profile.treasures.map((tr, idx) => (
                    <div className="char-treasure-row" key={tr.id}>
                      <label className="char-check">
                        <input
                          type="checkbox"
                          checked={tr.equipped}
                          onChange={(e) =>
                            updateProfile((p) => {
                              p.treasures[idx].equipped = e.target.checked;
                            })
                          }
                        />
                        佩戴
                      </label>
                      <input
                        type="text"
                        value={tr.name}
                        onChange={(e) =>
                          updateProfile((p) => {
                            p.treasures[idx].name = e.target.value;
                          })
                        }
                      />
                      <select
                        value={String(tr.tier)}
                        onChange={(e) => {
                          const v = e.target.value;
                          updateProfile((p) => {
                            p.treasures[idx].tier =
                              v === "lingbao" ? "lingbao" : (Number(v) as 1 | 2 | 3 | 4);
                          });
                        }}
                      >
                        {TIER_OPTIONS.map((opt) => (
                          <option key={String(opt.value)} value={String(opt.value)}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={tr.element ?? ""}
                        onChange={(e) => {
                          const v = e.target.value as CharacterTreasure["element"] | "";
                          updateProfile((p) => {
                            p.treasures[idx].element = v || undefined;
                          });
                        }}
                      >
                        <option value="">五行</option>
                        {ELEMENTS.map((el) => (
                          <option key={el} value={el}>
                            {el}
                          </option>
                        ))}
                      </select>
                      <NumberInput
                        className="char-lv-input"
                        min={0}
                        max={20}
                        title="层数"
                        value={tr.level}
                        onChange={(n) =>
                          updateProfile((p) => {
                            p.treasures[idx].level = n;
                          })
                        }
                      />
                      <input
                        type="text"
                        placeholder="备注（境界/灵气）"
                        value={tr.note ?? ""}
                        onChange={(e) =>
                          updateProfile((p) => {
                            p.treasures[idx].note = e.target.value;
                          })
                        }
                      />
                      <button
                        className="btn danger ghost"
                        onClick={() =>
                          updateProfile((p) => {
                            p.treasures.splice(idx, 1);
                          })
                        }
                      >
                        删
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "equipments" && (
            <div className="grid-2">
              <div className="card">
                <div className="card-head">
                  <h2>装备（6 部位）</h2>
                </div>
                <div className="char-equip-grid">
                  {EQUIPMENT_SLOTS.filter((s) => s.group === "gear").map(({ slot, label }) => {
                    const eq = profile.equipments.find((e) => e.slot === slot);
                    const iconInfo = resolveEquipmentIcon(eq, slot);
                    return (
                      <button
                        key={slot}
                        className="char-equip-card"
                        onClick={() => openEquipModal(slot)}
                        onMouseEnter={(e) => scheduleEquipHover(e.currentTarget, eq, label, "gear")}
                        onMouseLeave={clearEquipHover}
                      >
                        <div className={`char-equip-slot-box ${iconInfo ? "equipped" : ""}`}>
                          {iconInfo ? (
                            <>
                              <img src={iconInfo.url} alt={iconInfo.matchedName} />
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
                              {eq && eq.gemLevel > 0 ? ` · ${eq.gemType || "宝石"}${eq.gemLevel}段` : ""}
                              {eq?.inmoodAssetUuid ? " · 已关联资产" : ""}
                            </span>
                          </div>
                          <div className="char-equip-body small">
                            {eq?.mainStats || eq?.cachedAssetName || (
                              <span className="muted">点击填写属性、特技、符石</span>
                            )}
                          </div>
                          {(eq?.specialSkill || eq?.specialEffect || eq?.setEffect) && (
                            <div className="char-equip-tags small">
                              {[eq.specialSkill, eq.specialEffect, eq.setEffect].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="card">
                <div className="card-head">
                  <h2>灵饰（4 部位）</h2>
                </div>
                <div className="char-equip-grid">
                  {EQUIPMENT_SLOTS.filter((s) => s.group === "lingShi").map(({ slot, label }) => {
                    const eq = profile.equipments.find((e) => e.slot === slot);
                    const iconInfo = resolveEquipmentIcon(eq, slot);
                    return (
                      <button
                        key={slot}
                        className="char-equip-card"
                        onClick={() => openEquipModal(slot)}
                        onMouseEnter={(e) => scheduleEquipHover(e.currentTarget, eq, label, "lingShi")}
                        onMouseLeave={clearEquipHover}
                      >
                        <div className={`char-equip-slot-box ${iconInfo ? "equipped" : ""}`}>
                          {iconInfo ? (
                            <>
                              <img src={iconInfo.url} alt={iconInfo.matchedName} />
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
                              {eq && eq.gemLevel > 0 ? ` · 星辉${eq.gemLevel}段` : ""}
                              {eq?.inmoodAssetUuid ? " · 已关联资产" : ""}
                            </span>
                          </div>
                          <div className="char-equip-body small">
                            {eq?.mainStats || eq?.cachedAssetName || (
                              <span className="muted">点击填写主属性、下排属性</span>
                            )}
                          </div>
                          {(eq?.subStats || eq?.specialEffect || eq?.setEffect) && (
                            <div className="char-equip-tags small">
                              {[eq.subStats, eq.specialEffect, eq.setEffect].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === "pets" && (() => {
            const linkedIds = profile.petIds ?? [];
            const linkedPets = linkedIds
              .map((id) => db.pets.find((p) => p.id === id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p));
            return (
              <div className="card">
                <div className="card-head">
                  <h2>携带召唤兽（{linkedPets.length} 只）</h2>
                  <button
                    type="button"
                    className="btn small primary"
                    onClick={() => setBindPetOpen(true)}
                  >
                    + 关联召唤兽
                  </button>
                </div>
                {linkedPets.length === 0 ? (
                  <div className="muted small">
                    当前角色尚未关联召唤兽。可点击右上角「+ 关联召唤兽」从召唤兽档案中选取，或前往「召唤兽档案」页面新建。
                  </div>
                ) : (
                  <div className="pet-card-grid">
                    {linkedPets.map((pet) => {
                      const avatar = resolvePetAvatar(pet.profile.basic.species, pet.profile.basic.petType);
                      const otherCarriers = db.accounts
                        .filter((a) => a.id !== currentAccount?.id && a.profile?.petIds?.includes(pet.id))
                        .map((a) => a.name);
                      const totalSkills =
                        pet.profile.skills.skillCount ??
                        new Set([
                          ...(pet.profile.skills.certifiedSkill ? [pet.profile.skills.certifiedSkill] : []),
                          ...pet.profile.skills.specialSkills,
                          ...pet.profile.skills.regularSkills,
                        ]).size;
                      return (
                        <div key={pet.id} className="card pet-overview-card" style={{ cursor: "default" }}>
                          <div className="pet-overview-head">
                            <div className="pet-avatar-box">
                              {avatar ? (
                                <img src={avatar} alt={pet.profile.basic.species} />
                              ) : (
                                <span className="muted small">{pet.profile.basic.species.slice(0, 2) || "宠"}</span>
                              )}
                            </div>
                            <div className="pet-overview-meta">
                              <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                                <b>{pet.name}</b>
                                {pet.profile.basic.category && (
                                  <span className="char-mini-tag">{pet.profile.basic.category}</span>
                                )}
                              </div>
                              <div className="muted small">
                                {[
                                  pet.profile.basic.species || "未填造型",
                                  pet.profile.basic.level > 0 ? `${pet.profile.basic.level}级` : "",
                                  pet.profile.basic.petType,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                              <div className="muted small">
                                {pet.profile.aptitude.growth > 0 ? `成长 ${pet.profile.aptitude.growth}` : "成长未填"}
                                {` · ${totalSkills} 技能`}
                                {otherCarriers.length > 0 ? ` · 共享：${otherCarriers.join("、")}` : ""}
                              </div>
                            </div>
                          </div>
                          <div className="pet-overview-foot">
                            {auth && pet.assetLink?.cachedPurchasePrice !== undefined ? (
                              <span className="small">
                                购入 ¥{pet.assetLink.cachedPurchasePrice.toLocaleString("zh-CN")}
                              </span>
                            ) : (
                              <span className="muted small">
                                {auth && pet.assetLink ? "已关联 InMood" : "本地档案"}
                              </span>
                            )}
                            <div className="row" style={{ gap: 6 }}>
                              {onOpenPet && (
                                <button
                                  type="button"
                                  className="btn small"
                                  onClick={() => onOpenPet(pet.id)}
                                >
                                  详情
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn small danger ghost"
                                onClick={() =>
                                  updateProfile((p) => {
                                    p.petIds = (p.petIds ?? []).filter((id) => id !== pet.id);
                                  })
                                }
                              >
                                解绑
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
          </div>
        </>
      )}
        </div>
      </div>

      {editingSlot && equipDraft && (
        <Modal title={`编辑${slotLabel(editingSlot)}`} onClose={() => setEditingSlot(null)}>
          <div className="char-form-grid">
            <label className="field">
              <span>装备等级</span>
              <NumberInput
                min={0}
                max={160}
                value={equipDraft.level}
                onChange={(n) => setEquipDraft({ ...equipDraft, level: n })}
              />
            </label>
            <label className="field">
              <span>宝石/星辉石类型</span>
              <input
                type="text"
                placeholder="如：太阳石 / 星辉石"
                value={equipDraft.gemType ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, gemType: e.target.value })}
              />
            </label>
            <label className="field">
              <span>锻造段数</span>
              <NumberInput
                min={0}
                max={20}
                value={equipDraft.gemLevel}
                onChange={(n) => setEquipDraft({ ...equipDraft, gemLevel: n })}
              />
            </label>
            <label className="field">
              <span>套装 / 钟灵石</span>
              <input
                type="text"
                placeholder="如：动物套敏捷 / 健步如飞"
                value={equipDraft.setEffect ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, setEffect: e.target.value })}
              />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              <span>主属性 / 基础属性</span>
              <input
                type="text"
                placeholder="如：伤害+480 命中+550 / 主属性：伤害+28"
                value={equipDraft.mainStats}
                onChange={(e) => setEquipDraft({ ...equipDraft, mainStats: e.target.value })}
              />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              <span>附加 / 双加 / 下排属性</span>
              <input
                type="text"
                placeholder="如：敏+22 体+18 / 双固伤+14 一伤害+12"
                value={equipDraft.subStats ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, subStats: e.target.value })}
              />
            </label>
            <label className="field">
              <span>特技</span>
              <input
                type="text"
                placeholder="如：晶清诀 / 水清诀"
                value={equipDraft.specialSkill ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, specialSkill: e.target.value })}
              />
            </label>
            <label className="field">
              <span>特效</span>
              <input
                type="text"
                placeholder="如：永不磨损 / 愤怒 / 简易"
                value={equipDraft.specialEffect ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, specialEffect: e.target.value })}
              />
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              <span>开孔与符石组合</span>
              <input
                type="text"
                placeholder="如：4孔 聚伤 / 门派符石组合"
                value={equipDraft.runes ?? ""}
                onChange={(e) => setEquipDraft({ ...equipDraft, runes: e.target.value })}
              />
            </label>
            {auth && (
              <div className="field" style={{ gridColumn: "1 / -1" }}>
                <span>关联 InMood 装备/灵饰资产（手动绑定，同步后写入 asset_relations）</span>
                <select
                  value={equipDraft.inmoodAssetUuid ?? ""}
                  onChange={(e) => {
                    const uuid = e.target.value || undefined;
                    const picked = uuid ? equipAssets.find((a) => a.uuid === uuid) : undefined;
                    if (!picked) {
                      setEquipDraft({
                        ...equipDraft,
                        inmoodAssetUuid: undefined,
                        cachedAssetName: undefined,
                        cachedPurchasePrice: undefined,
                      });
                      return;
                    }
                    if (isEquipmentBlank(equipDraft)) {
                      setEquipDraft(mapInMoodAssetToEquipment(picked, equipDraft.slot, equipDraft));
                      toast("已自动带入关联资产属性");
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
                  {equipAssets.map((a) => (
                    <option key={a.uuid} value={a.uuid}>
                      {[
                        a.bizId,
                        a.name,
                        a.domainSubCategory,
                        toFiniteNumber(a.purchasePrice) !== undefined ? `¥${toFiniteNumber(a.purchasePrice)}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </option>
                  ))}
                </select>
                {equipDraft.inmoodAssetUuid && (() => {
                  const picked = equipAssets.find((a) => a.uuid === equipDraft.inmoodAssetUuid);
                  if (!picked) return null;
                  return (
                    <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                      <span className="muted small">已关联：{picked.name}</span>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          setEquipDraft(mapInMoodAssetToEquipment(picked, equipDraft.slot, equipDraft));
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
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
            <button className="btn" onClick={() => setEditingSlot(null)}>
              取消
            </button>
            <button className="btn primary" onClick={saveEquipModal}>
              保存
            </button>
          </div>
        </Modal>
      )}

      {tplPreviewOpen && profile.basic.sect && (
        <Modal title={`使用门派模板 · ${profile.basic.sect}`} onClose={() => setTplPreviewOpen(false)}>
          {(() => {
            const isCustom = Boolean(db.settings.sectSkillTemplates?.[profile.basic.sect]?.length);
            const tpl = buildSectSkillTemplate(profile.basic.sect, db.settings.sectSkillTemplates);
            return (
              <div className="stack" style={{ gap: 12 }}>
                <div className="muted small">
                  当前来源：<b>{isCustom ? "自定义门派模板" : "系统默认模板"}</b>
                  。套用后会按以下顺序与主技能配置覆盖当前技能列表。
                </div>
                <div className="char-skill-list" style={{ maxHeight: 260, overflowY: "auto" }}>
                  {tpl.map((sk, idx) => (
                    <div className="char-skill-row" key={`${sk.name}-${idx}`}>
                      <span>
                        {idx + 1}. <b>{sk.name}</b>
                        {sk.isMain && <span className="char-mini-tag">主技能</span>}
                      </span>
                    </div>
                  ))}
                </div>
                {profile.sectSkills.length > 0 && (
                  <label className="char-check">
                    <input
                      type="checkbox"
                      checked={tplKeepLevels}
                      onChange={(e) => setTplKeepLevels(e.target.checked)}
                    />
                    保留当前同名技能已填等级（取消勾选则全部重置为 0）
                  </label>
                )}
                <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
                  <button type="button" className="btn" onClick={() => setTplPreviewOpen(false)}>
                    取消
                  </button>
                  <button type="button" className="btn primary" onClick={applySectTemplate}>
                    套用模板
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {copyOpen && currentAccount && (
        <Modal title={`复制其他账号档案到「${currentAccount.name}」`} onClose={() => setCopyOpen(false)}>
          <div className="char-skill-list">
            {db.accounts
              .filter((a) => a.id !== currentAccount.id)
              .map((a) => (
                <div className="char-skill-row" key={a.id}>
                  <span>
                    <b>{a.name}</b>{" "}
                    <span className="muted small">
                      {a.profile?.basic.level ? `${a.profile.basic.level}级` : "未填"}{" "}
                      {a.profile?.basic.sect || ""}
                    </span>
                  </span>
                  <button className="btn primary" disabled={!a.profile} onClick={() => handleCopyFrom(a.id)}>
                    复制此档案
                  </button>
                </div>
              ))}
          </div>
        </Modal>
      )}

      {bindPetOpen && currentAccount && (
        <Modal title={`关联召唤兽 · ${currentAccount.name}`} onClose={() => setBindPetOpen(false)}>
          {(() => {
            const linkedSet = new Set(profile.petIds ?? []);
            const available = db.pets.filter((p) => !linkedSet.has(p.id));
            if (db.pets.length === 0) {
              return <div className="muted">暂无召唤兽档案，请先前往「召唤兽档案」页面创建。</div>;
            }
            if (available.length === 0) {
              return <div className="muted">全部召唤兽均已关联到当前角色。</div>;
            }
            return (
              <div className="stack" style={{ gap: 8, maxHeight: 320, overflowY: "auto" }}>
                {available.map((pet) => {
                  const avatar = resolvePetAvatar(pet.profile.basic.species, pet.profile.basic.petType);
                  const otherCarriers = db.accounts
                    .filter((a) => a.id !== currentAccount.id && a.profile?.petIds?.includes(pet.id))
                    .map((a) => a.name);
                  return (
                    <div
                      key={pet.id}
                      className="row"
                      style={{
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 10px",
                        border: "var(--border-soft)",
                        borderRadius: "var(--radius-sm)",
                      }}
                    >
                      <div className="row" style={{ gap: 10, alignItems: "center" }}>
                        {avatar && <img className="char-avatar-sm" src={avatar} alt="" />}
                        <div>
                          <b>{pet.name}</b>
                          <div className="muted small">
                            {[
                              pet.profile.basic.species || "未填造型",
                              pet.profile.basic.level > 0 ? `${pet.profile.basic.level}级` : "",
                              pet.profile.basic.category ?? "",
                              otherCarriers.length > 0 ? `已被 ${otherCarriers.join("、")} 携带` : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn small primary"
                        onClick={() => {
                          updateProfile((p) => {
                            const next = new Set(p.petIds ?? []);
                            next.add(pet.id);
                            p.petIds = [...next];
                          });
                          toast(`已关联「${pet.name}」`);
                        }}
                      >
                        关联
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </Modal>
      )}

      <EquipmentHoverTooltip state={hoverEquipTip} />
    </div>
  );
}
