import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MODEL_CATALOG, getPreferredGpu } from "../modelCatalog";
import { cixin, zhuagui, type CixinCaptureSource } from "../storage";
import {
  ObsWsClient,
  loadObsConfig,
  saveObsConfig,
  type ObsConfig,
  type ObsSceneItem,
} from "./obsClient";
import { Modal, Stat, useUi } from "./ui";
import {
  BIG_GHOST_MAPS,
  GHOST_ARCHETYPES,
  SMALL_GHOST_MAPS,
  ZHUAGUI_MAPS,
  ZHUAGUI_MAP_LIST,
  computeNameArchetypeTendency,
  getArchetypesForKind,
  getCoordAdvice,
  getGhostLore,
  getQuickPickArchetypes,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";
import { ZhuaguiMapCanvas } from "./ZhuaguiMapCanvas";
import { ZhuaguiDamageChart } from "./ZhuaguiDamageChart";
import { summarizeSessionUnits } from "./zhuaguiCombatSession";
import type { OcrPreprocessConfig } from "./zhuaguiOcr";
import { validPanel } from "./zhuaguiPanel";
import { formatDuration } from "./zhuaguiSync";
import { useZhuagui } from "./ZhuaguiProvider";

const MOON_OPTIONS: ZhuaguiMapId[] = ["dm3", "tg", "jw", "nwsj", "bjlz", "hd1", "qls", "hgs"];

export function ZhuaguiTool({ onOpenVisionSettings }: { onOpenVisionSettings?: () => void }) {
  const { toast } = useUi();
  const zg = useZhuagui();

  const [moonOpen, setMoonOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [combatOpen, setCombatOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [boxSelectOpen, setBoxSelectOpen] = useState(false);
  const [boxSnapshot, setBoxSnapshot] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragRect, setDragRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const boxImgRef = useRef<HTMLImageElement | null>(null);
  const [logFilter, setLogFilter] = useState<"all" | "small" | "big">("all");

  // 共享源选择器
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSources, setPickerSources] = useState<CixinCaptureSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [pickerTab, setPickerTab] = useState<"window" | "obs">("window");
  const [obsConfig, setObsConfig] = useState<ObsConfig>(() => loadObsConfig());
  const [obsScenes, setObsScenes] = useState<ObsSceneItem[]>([]);
  const [obsConnecting, setObsConnecting] = useState(false);

  // 手动录入表单（不提供“开眼”选项）
  const [formKind, setFormKind] = useState<GhostKind>("small");
  const [formMapId, setFormMapId] = useState<ZhuaguiMapId>("al");
  const [formX, setFormX] = useState("38");
  const [formY, setFormY] = useState("122");
  const [formRound, setFormRound] = useState("1");
  const [formArch, setFormArch] = useState<GhostArchetypeId>("unknown");

  // 仅在抓鬼页挂载时监听 Ctrl+V 粘贴图片，避免误拦截笔记/AI 粘贴
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") {
              void zg.runOcrOnDataUrl(reader.result, false, "粘贴截图");
            }
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [zg.runOcrOnDataUrl]);

  const handleOpenSharePicker = useCallback(async () => {
    if (zg.sharing) {
      zg.stopShare();
      return;
    }
    if (!cixin.available) {
      await zg.startBrowserCapture();
      return;
    }
    setPickerOpen(true);
    setPickerTab("window");
    setLoadingSources(true);
    try {
      const list = await cixin.listCaptureSources();
      setPickerSources(list);
    } catch (e) {
      toast(`获取窗口列表失败：${String(e)}`, "err");
    } finally {
      setLoadingSources(false);
    }
  }, [toast, zg]);

  async function handleConnectObs() {
    setObsConnecting(true);
    try {
      zg.obsClientRef.current?.close();
      const client = await ObsWsClient.connect(obsConfig.url, obsConfig.password);
      zg.obsClientRef.current = client;
      saveObsConfig(obsConfig);
      zg.setObsConnected(true);
      const scenes = await client.listScenesWithThumbs();
      setObsScenes(scenes);
      toast(`已连接 OBS（发现 ${scenes.length} 个场景）`);
    } catch (e) {
      zg.setObsConnected(false);
      toast(e instanceof Error ? e.message : `连接 OBS 失败：${String(e)}`, "err");
    } finally {
      setObsConnecting(false);
    }
  }

  function handleApplyManual() {
    zg.applyManualTask({
      kind: formKind,
      mapId: formMapId,
      x: Number(formX) || 0,
      y: Number(formY) || 0,
      round: Number(formRound) || 1,
      archetype: formArch,
    });
  }

  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return zg.logEntries;
    return zg.logEntries.filter((e) => e.kind === logFilter);
  }, [zg.logEntries, logFilter]);

  const preferredGpu = useMemo(() => getPreferredGpu(zg.hardwareInfo), [zg.hardwareInfo]);
  const currentOcrModel = useMemo(
    () => MODEL_CATALOG.find((m) => m.id === zg.prefs.ocrModelId)?.name ?? zg.prefs.ocrModelId,
    [zg.prefs.ocrModelId],
  );
  const currentVisionModel = useMemo(
    () => MODEL_CATALOG.find((m) => m.id === zg.prefs.visionModelId)?.name ?? zg.prefs.visionModelId,
    [zg.prefs.visionModelId],
  );
  const combatSlotList = useMemo(
    () =>
      Object.values(zg.combatProfiles.slots).sort((a, b) =>
        a.role === b.role ? a.slotIndex - b.slotIndex : a.role === "char" ? -1 : 1,
      ),
    [zg.combatProfiles.slots],
  );
  const viewedCombatSession = zg.inspectedSession ?? zg.combatSession;
  const viewedCombatUnits = useMemo(
    () => summarizeSessionUnits(viewedCombatSession),
    [viewedCombatSession],
  );

  const formMapOptions = formKind === "small" ? SMALL_GHOST_MAPS : BIG_GHOST_MAPS;
  const formArchOptions = useMemo(() => getArchetypesForKind(formKind, true), [formKind]);

  return (
    <div className="zg-root" data-tauri-drag-region="false">
      {/* 精简顶部主工具栏 */}
      <div className="zg-toolbar">
        <button type="button" className={`btn ${zg.overlayOpen ? "primary" : ""}`} onClick={() => void zg.toggleOverlay()}>
          {zg.overlayOpen ? "关闭悬浮窗" : "开启悬浮窗"}
        </button>
        <button type="button" className={`btn ${zg.sharing ? "primary" : ""}`} onClick={() => void handleOpenSharePicker()}>
          {zg.sharing ? "停止实时共享" : "实时共享"}
        </button>
        <button type="button" className={`btn ${zg.watching ? "primary" : ""}`} onClick={() => void zg.toggleWatchDirs()}>
          {zg.watching ? "停止目录监听" : "目录监听"}
        </button>
        <button type="button" className="btn" onClick={() => setMoonOpen(true)}>
          月光定点
        </button>
        <button
          type="button"
          className={`btn ${zg.prefs.combatStatsEnabled ? "primary" : ""}`}
          onClick={() => void zg.toggleCombatStats()}
          title="开启后悬浮窗底部出现粘连伤害统计面板并按阶段落盘"
        >
          {zg.prefs.combatStatsEnabled ? "伤害统计：开" : "伤害统计"}
        </button>
        <button type="button" className="btn" onClick={() => setCombatOpen(true)}>
          伤害追溯
        </button>
        <button type="button" className="btn" onClick={() => setDiagOpen(true)}>
          识别诊断
        </button>
        <span className="zg-status-line">{zg.statusText}</span>
      </div>

      {/* 运行时耗时保护告警条 */}
      {zg.perfWarning && (
        <div className="card zg-panel">
          <div className="zg-panel-head">
            <span className="small">{zg.perfWarning}</span>
            <button
              type="button"
              className="btn sm primary"
              onClick={() => {
                zg.updatePrefs((p) => ({ ...p, ocrModelId: "ocr-small" }));
                toast("已切回内置 PP-OCRv6 Small");
              }}
            >
              切回轻量 Small
            </button>
          </div>
        </div>
      )}

      {/* 自动结算 8 秒可撤销提示条 */}
      {zg.lastAutoSettled && (
        <div className="card zg-panel">
          <div className="zg-panel-head">
            <span className="small">
              已自动结算：{ZHUAGUI_MAPS[zg.lastAutoSettled.entry.mapId]?.name ?? zg.lastAutoSettled.entry.mapId}
              {zg.lastAutoSettled.entry.ghostTitle ? ` · ${zg.lastAutoSettled.entry.ghostTitle}` : ""}（
              {formatDuration(zg.lastAutoSettled.entry.durationSec)}）
            </span>
            <button type="button" className="btn sm" onClick={zg.undoAutoSettle}>
              撤销本次结算
            </button>
          </div>
        </div>
      )}

      {/* AI 候选纠错规则轻量确认条 */}
      {zg.pendingAliases.length > 0 && (
        <div className="card zg-panel">
          <div className="zg-panel-head">
            <span className="small">
              AI 发现待确认地图纠错：{zg.pendingAliases[0].token} →{" "}
              <b>{ZHUAGUI_MAPS[zg.pendingAliases[0].mapId].name}</b>（出现 {zg.pendingAliases[0].hits} 次）
            </span>
            <div className="zg-task-btns">
              <button type="button" className="btn sm primary" onClick={() => zg.confirmAlias(zg.pendingAliases[0].token)}>
                确认固化
              </button>
              <button type="button" className="btn sm" onClick={() => zg.dismissAlias(zg.pendingAliases[0].token)}>
                忽略
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 主体两栏 */}
      <div className="zg-grid">
        {/* 左栏：当前任务地图 + 可折叠手动录入 */}
        <div className="zg-col">
          <div className="card zg-panel">
            <div className="zg-panel-head">
              <h3>当前任务</h3>
              {zg.ranked.length === 2 && (
                <span className="zg-rec-inline">
                  推荐先抓：{zg.ranked[0].task.kind === "small" ? "小鬼" : "大鬼"}（{zg.ranked[0].reason}）
                </span>
              )}
            </div>

            {zg.ranked.length === 0 ? (
              <div className="zg-empty">
                暂无进行中的抓鬼任务。可开启实时共享、Ctrl+V 粘贴截图，或在下方手动录入。
              </div>
            ) : (
              <div className="zg-task-stack">
                {zg.ranked.map(({ task, rank, reason }) => {
                  const map = ZHUAGUI_MAPS[task.mapId];
                  const arch = GHOST_ARCHETYPES[task.archetype];
                  const lore = getGhostLore(task.ghostName, task.kind);
                  const tendency =
                    task.archetype === "unknown" ? computeNameArchetypeTendency(zg.logEntries, task.ghostName) : null;
                  return (
                    <div key={task.kind} className={`zg-task-card ${rank === 1 ? "is-top" : ""}`}>
                      <div className="zg-task-head">
                        <span>
                          <b>
                            {rank === 1 ? "① 推荐先抓" : "② 其次前往"} · {task.kind === "small" ? "小鬼" : "大鬼"}
                            {task.round !== null ? ` · 第${task.round}环` : ""}
                          </b>{" "}
                          {map.name} ({task.x}, {task.y})
                          {task.ghostTitle && <span className="zg-ghost-title-pill">{task.ghostTitle}</span>}
                        </span>
                        <span className={`zg-badge ${task.coordRefined ? "exact" : "range"}`}>
                          {task.coordRefined ? "点位" : "±50 范围"}
                        </span>
                      </div>

                      <ZhuaguiMapCanvas
                        map={map}
                        x={task.x}
                        y={task.y}
                        mode={task.coordRefined ? "pin" : "range"}
                        maxHeight={340}
                      />

                      {/* 快捷主怪点选：覆盖小鬼/变异/大鬼 */}
                      <div className="zg-chip-group">
                        {getQuickPickArchetypes(task.kind).map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            className={`zg-chip ${task.archetype === g.id ? "on" : ""}`}
                            onClick={() => zg.setGhostArchetype(task.kind, g.id)}
                          >
                            {g.name}
                          </button>
                        ))}
                      </div>

                      <div className="zg-task-meta">
                        <span className={`zg-arch-tag tone-${arch.tone}`}>{arch.short}</span>
                        <span>
                          {task.archetype !== "unknown"
                            ? arch.strategy
                            : lore
                              ? `${lore.origin}：${lore.summary}`
                              : arch.strategy}
                        </span>
                      </div>
                      {lore && task.archetype !== "unknown" && (
                        <div className="muted small">
                          目标名号：<b className="zg-ghost-title-inline">{task.ghostTitle ?? lore.name}</b>（{lore.origin}）
                        </div>
                      )}
                      {tendency && (
                        <div className="muted small">
                          历史经验倾向：「{task.ghostName}」近 {tendency.samples} 次中 {tendency.pct}% 为{" "}
                          <b>{GHOST_ARCHETYPES[tendency.archetype].name}</b>
                        </div>
                      )}

                      <div className="zg-task-foot">
                        <span className="muted">
                          {getCoordAdvice(task)} · {reason}
                        </span>
                        <div className="zg-task-btns">
                          {zhuagui.available && (
                            <button
                              type="button"
                              className="btn sm"
                              disabled={zg.combatBusy || !zg.hasLastFullFrame}
                              onClick={() => void zg.recognizeCombatBossManual()}
                              title="从当前战斗画面辨认主怪造型（本地 ONNX + AI 学习）"
                            >
                              {zg.combatBusy ? "识怪中…" : "识主怪"}
                            </button>
                          )}
                          <button type="button" className="btn sm primary" onClick={() => zg.markDone(task.kind)}>
                            ✓ 已抓
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card zg-panel">
            <div className="zg-panel-head">
              <h3>手动录入 / 修正</h3>
              <button type="button" className="btn sm" onClick={() => setManualOpen((v) => !v)}>
                {manualOpen ? "收起" : "展开"}
              </button>
            </div>
            {manualOpen && (
              <>
                <div className="zg-form">
                  <label>
                    类型
                    <select
                      value={formKind}
                      onChange={(e) => {
                        const nextKind = e.target.value as GhostKind;
                        setFormKind(nextKind);
                        const opts = nextKind === "small" ? SMALL_GHOST_MAPS : BIG_GHOST_MAPS;
                        if (!opts.some((m) => m.id === formMapId)) setFormMapId(opts[0].id);
                        setFormArch("unknown");
                      }}
                    >
                      <option value="small">小鬼（钟馗）</option>
                      <option value="big">大鬼（黑无常）</option>
                    </select>
                  </label>
                  <label>
                    地图
                    <select value={formMapId} onChange={(e) => setFormMapId(e.target.value as ZhuaguiMapId)}>
                      {formMapOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                      {ZHUAGUI_MAP_LIST.filter((m) => !formMapOptions.some((o) => o.id === m.id)).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    X
                    <input type="number" min={0} max={640} value={formX} onChange={(e) => setFormX(e.target.value)} />
                  </label>
                  <label>
                    Y
                    <input type="number" min={0} max={360} value={formY} onChange={(e) => setFormY(e.target.value)} />
                  </label>
                  <label>
                    环数
                    <input type="number" min={1} max={10} value={formRound} onChange={(e) => setFormRound(e.target.value)} />
                  </label>
                  <label>
                    主怪
                    <select value={formArch} onChange={(e) => setFormArch(e.target.value as GhostArchetypeId)}>
                      {formArchOptions.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}（{g.trait}）
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="zg-form-actions">
                  <span className="muted small">同图同环且新坐标落在 ±50 内时自动切换为精确点位。</span>
                  <button type="button" className="btn primary" onClick={handleApplyManual}>
                    更新任务
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 右栏：简洁统计 + 效率建议 + 分布 */}
        <div className="zg-col">
          <div className="zg-stats-row">
            <Stat label="累计抓鬼" value={`${zg.stats.total}`} sub={`小 ${zg.stats.smallCount} / 大 ${zg.stats.bigCount}`} />
            <Stat label="近 1 小时" value={`${zg.stats.hourCount}`} sub="完成只数" />
            <Stat label="平均耗时" value={formatDuration(zg.stats.avgDurationSec)} sub="单只均值" />
          </div>

          <div className="card zg-panel">
            <h3>效率建议</h3>
            <ul className="zg-tip-list">
              {zg.tips.map((t, idx) => (
                <li key={idx}>{t}</li>
              ))}
            </ul>
          </div>

          <div className="card zg-panel">
            <h3>主怪分布</h3>
            {zg.stats.archetypeCounts.length === 0 ? (
              <div className="muted">暂无数据</div>
            ) : (
              <div className="zg-bar-list">
                {zg.stats.archetypeCounts.map((item) => (
                  <div key={item.id} className="zg-bar-row">
                    <span className="zg-bar-name">{item.name}</span>
                    <div className="zg-bar-track">
                      <div className="zg-bar-fill" style={{ width: `${Math.max(4, item.pct)}%` }} />
                    </div>
                    <span className="zg-bar-val">
                      {item.count} ({item.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card zg-panel">
            <h3>高频地图分布</h3>
            {zg.stats.mapCounts.length === 0 ? (
              <div className="muted">暂无数据</div>
            ) : (
              <div className="zg-bar-list">
                {zg.stats.mapCounts.slice(0, 8).map((m) => {
                  const pct = zg.stats.total > 0 ? Math.round((m.count / zg.stats.total) * 100) : 0;
                  return (
                    <div key={m.mapId} className="zg-bar-row">
                      <span className="zg-bar-name">{m.name}</span>
                      <div className="zg-bar-track">
                        <div className="zg-bar-fill map" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                      <span className="zg-bar-val">
                        {m.count}次 · {formatDuration(m.avgSec)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 精简日志明细 */}
      <div className="card zg-panel zg-log-panel">
        <div className="zg-panel-head">
          <h3>抓鬼日志</h3>
          <div className="zg-log-actions">
            <select value={logFilter} onChange={(e) => setLogFilter(e.target.value as "all" | "small" | "big")}>
              <option value="all">全部类型</option>
              <option value="small">仅小鬼</option>
              <option value="big">仅大鬼</option>
            </select>
            <button type="button" className="btn sm" onClick={zg.exportCsv}>
              导出 CSV
            </button>
            <button type="button" className="btn sm" onClick={() => void zg.clearLogs()}>
              清空
            </button>
          </div>
        </div>
        {filteredLogs.length === 0 ? (
          <div className="muted">暂无日志记录。点击任务卡「✓ 已抓」即可自动记入。</div>
        ) : (
          <div className="zg-table-wrap">
            <table className="zg-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>类型</th>
                  <th>环</th>
                  <th>地图</th>
                  <th>坐标</th>
                  <th>名号</th>
                  <th>主怪</th>
                  <th>耗时</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.slice(0, 50).map((e) => (
                  <tr key={e.id}>
                    <td>{new Date(e.ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</td>
                    <td>{e.kind === "small" ? "小鬼" : "大鬼"}</td>
                    <td>{e.round}</td>
                    <td>{ZHUAGUI_MAPS[e.mapId]?.name ?? e.mapId}</td>
                    <td>
                      {e.x}, {e.y}
                    </td>
                    <td>{e.ghostTitle ?? e.ghostName ?? "-"}</td>
                    <td>{GHOST_ARCHETYPES[e.archetype]?.name ?? "未识别"}</td>
                    <td>{formatDuration(e.durationSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 轻量设置弹窗：月光宝匣定点 */}
      {moonOpen && (
        <Modal title="月光宝匣定点设置" onClose={() => setMoonOpen(false)}>
          <div className="zg-settings">
            <div className="muted small">勾选已绑定月光宝匣的地图后，双任务排序会优先考虑月光直达收益。</div>
            <div className="zg-chip-group">
              {MOON_OPTIONS.map((id) => {
                const on = zg.prefs.moonMaps.includes(id);
                return (
                  <button key={id} type="button" className={`zg-chip ${on ? "on" : ""}`} onClick={() => zg.toggleMoonMap(id)}>
                    {ZHUAGUI_MAPS[id].name}
                  </button>
                );
              })}
            </div>
          </div>
        </Modal>
      )}

      {/* 战斗伤害阶段落盘追溯与怪物抗性分析 */}
      {combatOpen && (
        <Modal title="战斗伤害统计与阶段落盘追溯" onClose={() => setCombatOpen(false)}>
          <div className="zg-diag-body">
            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>阶段档案管理（独立落盘于 zhuagui_combat_sessions/）</h4>
                <div className="zg-task-btns">
                  <button type="button" className="btn sm" onClick={() => void zg.appendDemoCombatEvents()}>
                    生成模拟样本
                  </button>
                  <button type="button" className="btn sm" onClick={() => void zg.startNewCombatSession(true)}>
                    归档并开启新阶段
                  </button>
                  {zhuagui.available && (
                    <button type="button" className="btn sm" onClick={() => void zhuagui.openCombatSessionsDir()}>
                      打开落盘目录
                    </button>
                  )}
                </div>
              </div>
              <div className="zg-inline-controls">
                <select
                  value={zg.inspectedSession?.sessionId ?? ""}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) zg.clearInspectedSession();
                    else void zg.loadHistoricalCombatSession(id);
                  }}
                >
                  <option value="">
                    当前进行中阶段（{zg.combatSession.events.length} 条 · {zg.combatSession.sessionId}）
                  </option>
                  {zg.combatSessionList.map((s) => (
                    <option key={s.sessionId} value={s.sessionId}>
                      {new Date(s.startedAt).toLocaleString("zh-CN")} · {s.eventCount}跳 · {s.unitCount}单位 ({s.fileName})
                    </option>
                  ))}
                </select>
                {zg.inspectedSession && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => void zg.deleteHistoricalCombatSession(zg.inspectedSession!.sessionId)}
                  >
                    删除此历史文件
                  </button>
                )}
              </div>
              <div className="muted small">
                阶段 ID：{viewedCombatSession.sessionId} · 状态：{viewedCombatSession.status === "archived" ? "已归档" : "进行中"} ·
                有效样本：{viewedCombatSession.events.length} 条 · 防串台拒识：{viewedCombatSession.rejectedCount} 次
              </div>
            </section>

            {viewedCombatUnits.length === 0 ? (
              <div className="muted small">
                当前阶段暂无伤害数据。可开启顶部「伤害统计」在悬浮窗实时查看，或点击「生成模拟样本」预览各怪物抗性对比与分布图。
              </div>
            ) : (
              viewedCombatUnits.map((u) => (
                <section key={u.unitId} className="zg-diag-sec">
                  <div className="zg-panel-head">
                    <h4>
                      {u.role === "char" ? "角色" : "召唤兽"} · {u.displayName}
                      {u.sectOrSpecies ? `（${u.sectOrSpecies}）` : ""}
                    </h4>
                    <span className="muted small">
                      点选均 {u.primaryAvg ?? "-"}（{u.primaryMin ?? "-"}~{u.primaryMax ?? "-"}） ·
                      副秒均 {u.splashAvg ?? "-"}（{u.splashMin ?? "-"}~{u.splashMax ?? "-"}） ·
                      暴击 {u.critCount}/{u.totalHits}（{u.critRatePct}%）
                    </span>
                  </div>
                  {u.lowResWarning && (
                    <div className="small" style={{ color: "var(--red-dark)" }}>
                      ⚠ 抗性异常提示：{u.lowResWarning}
                    </div>
                  )}
                  <ZhuaguiDamageChart unit={u} theme="light" height={96} />
                  {u.byArchetype.length > 0 && (
                    <div className="zg-table-wrap">
                      <table className="zg-table">
                        <thead>
                          <tr>
                            <th>目标怪物</th>
                            <th>命中/闪避</th>
                            <th>点选均伤</th>
                            <th>副秒均伤</th>
                            <th>暴击率</th>
                            <th>抗性评估</th>
                          </tr>
                        </thead>
                        <tbody>
                          {u.byArchetype.map((a) => (
                            <tr key={a.archetype}>
                              <td>{a.name}</td>
                              <td>
                                {a.samples} / {a.missCount}
                              </td>
                              <td>{a.avgPrimary ?? "-"}</td>
                              <td>{a.avgSplash ?? "-"}</td>
                              <td>{a.critRatePct}%</td>
                              <td>{a.resistanceFlag === "low" ? "偏低（高抗性）" : "正常"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              ))
            )}
          </div>
        </Modal>
      )}

      {/* 次一级入口：识别诊断与高级参数 */}
      {diagOpen && (
        <Modal title="识别诊断与高级设置" onClose={() => setDiagOpen(false)}>
          <div className="zg-diag-body">
            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>任务栏自动定位</h4>
                <span className="muted small" role="status">
                  {zg.panelStatus}
                </span>
              </div>
              <div className="zg-inline-controls">
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.autoLocate}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, autoLocate: e.target.checked }))}
                  />
                  自动定位任务栏
                </label>
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.verifyPanelWithAi}
                    disabled={!zg.prefs.autoLocate}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, verifyPanelWithAi: e.target.checked }))}
                  />
                  自动发送裁剪图给 AI 复核
                </label>
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.locatePanelWithAi}
                    disabled={!zg.prefs.autoLocate}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, locatePanelWithAi: e.target.checked }))}
                  />
                  本地找不到时允许发送低分辨率全图给 AI 定位
                </label>
              </div>
              <div className="zg-chip-group">
                <button
                  type="button"
                  className="btn sm"
                  disabled={!zg.prefs.autoLocate || (!zg.sharing && !zg.watching)}
                  onClick={zg.requestRelocate}
                >
                  重新定位
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={!zg.hasLastFullFrame}
                  onClick={() => {
                    const snap = zg.getLastFullFrame();
                    if (!snap) return;
                    setBoxSnapshot(snap);
                    setDragRect(null);
                    setDragStart(null);
                    setBoxSelectOpen(true);
                  }}
                >
                  在当前画面框选
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={zg.aiBusy || !zg.prefs.autoLocate || !zg.hasLastFullFrame}
                  onClick={() => void zg.locateCurrentPanelWithAi(true)}
                >
                  AI 全图定位
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={zg.aiBusy || !zg.prefs.autoLocate || !zg.hasPanelEvidence}
                  onClick={() => void zg.reviewCurrentPanel(true)}
                >
                  AI 校准位置
                </button>
                <button type="button" className="btn sm" disabled={!zg.hasSavedPanel} onClick={zg.forgetPanelLocation}>
                  忘记此位置
                </button>
              </div>
            </section>

            <section className="zg-diag-sec">
              <h4>手动备用裁剪框</h4>
              <div className="zg-chip-group">
                <button
                  type="button"
                  className="zg-chip"
                  onClick={() => zg.updatePrefs((p) => ({ ...p, cropRect: { x: 0.72, y: 0.16, w: 0.27, h: 0.34 } }))}
                >
                  右上默认
                </button>
                <button
                  type="button"
                  className="zg-chip"
                  onClick={() => zg.updatePrefs((p) => ({ ...p, cropRect: { x: 0.01, y: 0.16, w: 0.27, h: 0.38 } }))}
                >
                  左侧任务栏
                </button>
                <button
                  type="button"
                  className="zg-chip"
                  onClick={() => zg.updatePrefs((p) => ({ ...p, cropRect: { x: 0.55, y: 0.12, w: 0.44, h: 0.5 } }))}
                >
                  右半屏宽框
                </button>
              </div>
              <div className="zg-sliders">
                <label className="zg-slider-item">
                  <span>左 X {Math.round(zg.prefs.cropRect.x * 100)}%</span>
                  <input
                    type="range"
                    min={0}
                    max={0.9}
                    step={0.01}
                    value={zg.prefs.cropRect.x}
                    onChange={(e) => {
                      const x = Number(e.target.value);
                      zg.updatePrefs((p) => ({ ...p, cropRect: { ...p.cropRect, x, w: Math.min(p.cropRect.w, 1 - x) } }));
                    }}
                  />
                </label>
                <label className="zg-slider-item">
                  <span>上 Y {Math.round(zg.prefs.cropRect.y * 100)}%</span>
                  <input
                    type="range"
                    min={0}
                    max={0.9}
                    step={0.01}
                    value={zg.prefs.cropRect.y}
                    onChange={(e) => {
                      const y = Number(e.target.value);
                      zg.updatePrefs((p) => ({ ...p, cropRect: { ...p.cropRect, y, h: Math.min(p.cropRect.h, 1 - y) } }));
                    }}
                  />
                </label>
                <label className="zg-slider-item">
                  <span>宽 W {Math.round(zg.prefs.cropRect.w * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1 - zg.prefs.cropRect.x}
                    step={0.01}
                    value={zg.prefs.cropRect.w}
                    onChange={(e) =>
                      zg.updatePrefs((p) => ({ ...p, cropRect: { ...p.cropRect, w: Number(e.target.value) } }))
                    }
                  />
                </label>
                <label className="zg-slider-item">
                  <span>高 H {Math.round(zg.prefs.cropRect.h * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1 - zg.prefs.cropRect.y}
                    step={0.01}
                    value={zg.prefs.cropRect.h}
                    onChange={(e) =>
                      zg.updatePrefs((p) => ({ ...p, cropRect: { ...p.cropRect, h: Number(e.target.value) } }))
                    }
                  />
                </label>
              </div>
            </section>

            <section className="zg-diag-sec">
              <h4>OCR 增强与 AI 校准</h4>
              <div className="zg-inline-controls">
                <select
                  value={zg.ocrProfile.preprocess.mode}
                  onChange={(e) => zg.updatePreprocess({ mode: e.target.value as OcrPreprocessConfig["mode"] })}
                >
                  <option value="contrast">对比度增强</option>
                  <option value="yellow_text">任务栏亮黄字提取</option>
                  <option value="raw">原图直识</option>
                </select>
                <select
                  value={zg.ocrProfile.preprocess.scale}
                  onChange={(e) => zg.updatePreprocess({ scale: Number(e.target.value) as 1 | 2 | 3 })}
                >
                  <option value={1}>1× 缩放</option>
                  <option value={2}>2× 放大</option>
                  <option value={3}>3× 放大</option>
                </select>
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.aiAssistEnabled}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, aiAssistEnabled: e.target.checked }))}
                  />
                  本地识别不完整时自动 AI 校准
                </label>
              </div>
              <div className="zg-sliders">
                <label className="zg-slider-item">
                  <span>阈值 {zg.ocrProfile.preprocess.threshold}</span>
                  <input
                    type="range"
                    min={60}
                    max={245}
                    step={5}
                    value={zg.ocrProfile.preprocess.threshold}
                    onChange={(e) => zg.updatePreprocess({ threshold: Number(e.target.value) })}
                  />
                </label>
                <label className="zg-slider-item">
                  <span>对比度 {zg.ocrProfile.preprocess.contrast.toFixed(2)}</span>
                  <input
                    type="range"
                    min={1}
                    max={2.5}
                    step={0.05}
                    value={zg.ocrProfile.preprocess.contrast}
                    onChange={(e) => zg.updatePreprocess({ contrast: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="muted small">
                已沉淀规则 {zg.ocrProfile.learnedCount} · 确认准确 {zg.ocrProfile.verifiedCount} · 待重校 {zg.ocrProfile.flaggedCount}
              </div>
            </section>

            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>最近 OCR 预览</h4>
                {zg.ocrDebug && (
                  <span className="muted small">
                    {zg.ocrDebug.engine} · {zg.ocrDebug.ms} ms · 评分 {Math.round(zg.ocrDebug.conf * 100)}%
                    {zg.ocrDebug.needAi ? " · 需复核" : " · 已解析"}
                  </span>
                )}
              </div>
              {!zg.ocrDebug ? (
                <div className="muted small">暂无识别记录。共享画面或粘贴截图后将在此显示裁剪图与原文。</div>
              ) : (
                <>
                  <img src={zg.ocrDebug.preview} alt="任务栏裁剪预览" className="zg-debug-img" />
                  {zg.ocrDebug.preview !== zg.ocrDebug.processed && (
                    <details>
                      <summary className="small muted">查看增强图</summary>
                      <img src={zg.ocrDebug.processed} alt="任务栏增强图" className="zg-debug-img" />
                    </details>
                  )}
                  <pre className="zg-debug-text">{zg.ocrDebug.raw || "未读到文字"}</pre>
                  <div className="zg-task-btns">
                    <button type="button" className="btn sm" onClick={zg.verifyCurrentOcr}>
                      ✓ 识别准确
                    </button>
                    <button type="button" className="btn sm" onClick={zg.flagCurrentOcr}>
                      ✗ 不准确，待重校
                    </button>
                    <button
                      type="button"
                      className="btn sm primary"
                      disabled={zg.aiBusy}
                      onClick={() => zg.ocrDebug && void zg.runAiCalibration(zg.ocrDebug.preview, zg.ocrDebug.raw, true)}
                    >
                      {zg.aiBusy ? "AI 校准中…" : "立即 AI 校准"}
                    </button>
                  </div>
                </>
              )}
            </section>

            <section className="zg-diag-sec">
              <h4>自动结算与战斗识怪（MobileNetV3 ONNX）</h4>
              <div className="zg-inline-controls">
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.autoSettle}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, autoSettle: e.target.checked }))}
                  />
                  任务完成或接新鬼时自动结算
                </label>
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.combatAutoRecognize}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, combatAutoRecognize: e.target.checked }))}
                  />
                  进战斗后自动识别主怪造型
                </label>
              </div>
              <div className="zg-inline-controls">
                <span className="muted small">已沉淀战斗主怪 ONNX 模板：{zg.templateCount} 条</span>
                {zhuagui.available && (
                  <>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={zg.combatBusy || !zg.hasLastFullFrame}
                      onClick={() => void zg.recognizeCombatBossManual()}
                    >
                      {zg.combatBusy ? "识怪中…" : "测试识别当前战斗主怪"}
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={zg.templateCount === 0}
                      onClick={() => void zg.clearTemplates()}
                    >
                      清空视觉模板库
                    </button>
                  </>
                )}
              </div>
            </section>

            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>视觉与模型引擎（全局基础设施）</h4>
                <div className="zg-task-btns">
                  {onOpenVisionSettings && (
                    <button
                      type="button"
                      className="btn sm primary"
                      onClick={() => {
                        setDiagOpen(false);
                        onOpenVisionSettings();
                      }}
                    >
                      前往设置 → 视觉与模型
                    </button>
                  )}
                  {zhuagui.available && (
                    <button type="button" className="btn sm" onClick={() => void zg.unloadModelsNow()}>
                      立即释放模型
                    </button>
                  )}
                </div>
              </div>
              <div className="muted small">
                当前选用：OCR {currentOcrModel} · 视觉特征 {currentVisionModel} ·{" "}
                {zg.prefs.gpuEnabled ? "优先 DirectML GPU 加速" : "仅 CPU"}
                {preferredGpu ? `（${preferredGpu.name}）` : ""}
              </div>
              {zg.runtimeStatus && (
                <div className="muted small">
                  运行态：OCR{" "}
                  {zg.runtimeStatus.ocr.loaded
                    ? `已加载（${zg.runtimeStatus.ocr.backend}）`
                    : "未加载（不占资源）"}{" "}
                  · 视觉特征 {zg.runtimeStatus.vision.loaded ? `已加载（${zg.runtimeStatus.vision.backend}）` : "未加载"}
                  {zg.ocrP95Ms > 0 ? ` · 实战 P95 ${zg.ocrP95Ms} ms` : ""}
                </div>
              )}
            </section>

            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>快慢双线 · 战斗阵容先验沉淀（角色 / 门派 / 召唤兽 / 技能）</h4>
                <span className="muted small">已沉淀 {combatSlotList.length}/10 槽位</span>
              </div>
              <div className="zg-inline-controls">
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.combatAutoProfile}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, combatAutoProfile: e.target.checked }))}
                  />
                  战斗时允许云 AI 异步冷启动建档（仅空槽位触发）
                </label>
                {zhuagui.available && (
                  <>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={zg.aiBusy || zg.partyProfileBusy || !zg.hasLastFullFrame}
                      onClick={() => void zg.profileCombatPartyManual()}
                    >
                      {zg.partyProfileBusy ? "建档中…" : "云 AI 分析当前战斗帧建档"}
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={combatSlotList.length === 0}
                      onClick={() => void zg.clearCombatProfiles()}
                    >
                      清空阵容先验
                    </button>
                  </>
                )}
              </div>
              {combatSlotList.length > 0 && (
                <div className="zg-slot-grid">
                  {combatSlotList.map((s) => (
                    <div key={s.slotKey} className="zg-slot-chip">
                      <span>
                        <b>{s.role === "char" ? `角色${s.slotIndex}` : `宝宝${s.slotIndex}`}</b> · {s.displayName}
                      </span>
                      <span className="muted">
                        {[s.sect, s.species, s.primarySkills.join("/")].filter(Boolean).join(" · ") || "待补充属性"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="zg-diag-sec">
              <h4>本地样本库</h4>
              <div className="zg-inline-controls">
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.autoSaveSamples}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, autoSaveSamples: e.target.checked }))}
                  />
                  低置信度 / 标记不准时保存裁剪图
                </label>
                <span className="muted small">
                  {zg.samplesStats.count} 张（{(zg.samplesStats.totalBytes / 1024 / 1024).toFixed(1)} MB / 100 MB）
                </span>
                {zhuagui.available && (
                  <>
                    <button type="button" className="btn sm" onClick={() => void zhuagui.openSamplesDir()}>
                      打开样本目录
                    </button>
                    <button type="button" className="btn sm" onClick={() => void zg.clearSamples()}>
                      清空样本
                    </button>
                  </>
                )}
              </div>
            </section>
          </div>
        </Modal>
      )}

      {/* 一次性拖拽框选任务栏弹窗 */}
      {boxSelectOpen && boxSnapshot && (
        <Modal
          title="拖拽框选抓鬼任务栏（保存后自动复用）"
          onClose={() => {
            setBoxSelectOpen(false);
            setBoxSnapshot(null);
          }}
        >
          <div className="zg-diag-body">
            <div className="muted small">在下方游戏画面上按住鼠标左键拖出包含「任务标题、地图和坐标」的矩形。</div>
            <div
              data-tauri-drag-region="false"
              style={{ position: "relative", userSelect: "none", cursor: "crosshair", maxWidth: "100%", overflow: "hidden" }}
              onMouseDown={(e) => {
                const el = boxImgRef.current;
                if (!el) return;
                const r = el.getBoundingClientRect();
                const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                setDragStart({ x, y });
                setDragRect({ x, y, w: 0, h: 0 });
              }}
              onMouseMove={(e) => {
                if (!dragStart) return;
                const el = boxImgRef.current;
                if (!el) return;
                const r = el.getBoundingClientRect();
                const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                setDragRect({
                  x: Math.min(dragStart.x, cx),
                  y: Math.min(dragStart.y, cy),
                  w: Math.abs(cx - dragStart.x),
                  h: Math.abs(cy - dragStart.y),
                });
              }}
              onMouseUp={() => setDragStart(null)}
              onMouseLeave={() => setDragStart(null)}
            >
              <img
                ref={boxImgRef}
                src={boxSnapshot}
                alt="游戏全图"
                draggable={false}
                style={{ display: "block", width: "100%", height: "auto" }}
              />
              {dragRect && dragRect.w > 0.01 && dragRect.h > 0.01 && (
                <div
                  style={{
                    position: "absolute",
                    left: `${dragRect.x * 100}%`,
                    top: `${dragRect.y * 100}%`,
                    width: `${dragRect.w * 100}%`,
                    height: `${dragRect.h * 100}%`,
                    border: "2px solid var(--red)",
                    background: "color-mix(in srgb, var(--red) 15%, transparent)",
                    pointerEvents: "none",
                  }}
                />
              )}
            </div>
            <div className="zg-form-actions">
              <span className="muted small">
                {(() => {
                  if (!dragRect) return "尚未框选";
                  const r = dragRect;
                  if (validPanel(r)) {
                    return `X ${Math.round(r.x * 100)}% · Y ${Math.round(r.y * 100)}% · 宽 ${Math.round(r.w * 100)}% · 高 ${Math.round(r.h * 100)}%`;
                  }
                  return `范围超出限制（面积 ${Math.round(dragRect.w * dragRect.h * 100)}%，需 ≤ 28% 且宽高均在合理范围内）`;
                })()}
              </span>
              <button
                type="button"
                className="btn primary"
                disabled={!dragRect || !validPanel(dragRect)}
                onClick={() => {
                  if (!dragRect || !validPanel(dragRect)) return;
                  zg.saveManualPanelRect(dragRect);
                  setBoxSelectOpen(false);
                  setBoxSnapshot(null);
                }}
              >
                保存为当前来源位置
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* 桌面端原生共享 / OBS 直连选择器 */}
      {pickerOpen && (
        <Modal title="选择共享源（窗口 / OBS 直连）" onClose={() => setPickerOpen(false)}>
          <div className="zg-chip-group zg-picker-tabs">
            <button type="button" className={`zg-chip ${pickerTab === "window" ? "on" : ""}`} onClick={() => setPickerTab("window")}>
              游戏窗口
            </button>
            <button type="button" className={`zg-chip ${pickerTab === "obs" ? "on" : ""}`} onClick={() => setPickerTab("obs")}>
              OBS 直连
            </button>
          </div>

          {pickerTab === "window" ? (
            loadingSources ? (
              <div className="muted">正在枚举窗口…</div>
            ) : pickerSources.length === 0 ? (
              <div className="muted">未找到可用窗口。</div>
            ) : (
              <div className="zg-picker-grid">
                {pickerSources.map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    className="zg-picker-item"
                    onClick={() => {
                      zg.startNativeCapture(src);
                      setPickerOpen(false);
                    }}
                  >
                    <img src={`data:image/jpeg;base64,${src.thumbBase64}`} alt={src.title} />
                    <span>{src.title}</span>
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="zg-obs-box">
              <div className="zg-obs-row">
                <input
                  type="text"
                  placeholder="ws://127.0.0.1:4455"
                  value={obsConfig.url}
                  onChange={(e) => setObsConfig((c) => ({ ...c, url: e.target.value }))}
                />
                <input
                  type="password"
                  placeholder="WebSocket 密码（未设可留空）"
                  value={obsConfig.password}
                  onChange={(e) => setObsConfig((c) => ({ ...c, password: e.target.value }))}
                />
                <button type="button" className="btn primary" disabled={obsConnecting} onClick={() => void handleConnectObs()}>
                  {obsConnecting ? "连接中…" : zg.obsConnected ? "刷新场景" : "连接 OBS"}
                </button>
              </div>
              {obsScenes.length === 0 ? (
                <div className="muted">请在 OBS 开启「工具 → WebSocket 服务器设置」，然后点击连接。</div>
              ) : (
                <div className="zg-picker-grid">
                  {obsScenes.map((sc) => (
                    <button
                      key={sc.name}
                      type="button"
                      className="zg-picker-item"
                      onClick={() => {
                        zg.startObsCapture(sc.name);
                        setPickerOpen(false);
                      }}
                    >
                      {sc.thumbDataUrl ? <img src={sc.thumbDataUrl} alt={sc.name} /> : <div className="zg-obs-empty-thumb">无预览</div>}
                      <span>
                        {sc.isCurrent ? "● " : ""}
                        {sc.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
