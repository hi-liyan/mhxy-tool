import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cixin, zhuagui, type CixinCaptureSource } from "../storage";
import {
  connectSharedObsClient,
  loadObsConfig,
  saveObsConfig,
  type ObsCaptureTarget,
  type ObsConfig,
} from "./obsClient";
import { Modal, SegmentedControl, Stat, useUi, type SegOption } from "./ui";
import {
  BIG_GHOST_MAPS,
  GHOST_ARCHETYPES,
  SMALL_GHOST_MAPS,
  ZHUAGUI_MAPS,
  ZHUAGUI_MAP_LIST,
  getCoordAdvice,
  type GhostArchetypeId,
  type GhostKind,
  type ZhuaguiMapId,
} from "./zhuaguiData";
import { ZhuaguiMapCanvas } from "./ZhuaguiMapCanvas";
import { ZhuaguiDamageChart } from "./ZhuaguiDamageChart";
import { summarizeBattleRounds, summarizeSessionUnits } from "./zhuaguiCombatSession";
import type { OcrPreprocessConfig } from "./zhuaguiOcr";
import { validPanel } from "./zhuaguiPanel";
import { formatDuration, isLogEntryUnverified } from "./zhuaguiSync";
import { useZhuagui } from "./ZhuaguiProvider";

type ZhuaguiViewTab = "live" | "analytics";
const VIEW_TAB_OPTIONS: SegOption<ZhuaguiViewTab>[] = [
  { key: "live", label: "实时抓鬼" },
  { key: "analytics", label: "数据分析" },
];

export function ZhuaguiTool() {
  const { toast } = useUi();
  const zg = useZhuagui();

  const [viewTab, setViewTab] = useState<ZhuaguiViewTab>("live");
  const [diagOpen, setDiagOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [boxSelectOpen, setBoxSelectOpen] = useState(false);
  const [boxSnapshot, setBoxSnapshot] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragRect, setDragRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [boxCropPreview, setBoxCropPreview] = useState<string | null>(null);
  const [boxTestResult, setBoxTestResult] = useState<{
    busy: boolean;
    text?: string;
    summary?: string;
    error?: string;
  } | null>(null);
  const boxImgRef = useRef<HTMLImageElement | null>(null);
  const [logFilter, setLogFilter] = useState<"all" | "small" | "big">("all");

  // 共享源选择器
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSources, setPickerSources] = useState<CixinCaptureSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [pickerTab, setPickerTab] = useState<"window" | "obs">("window");
  const [obsConfig, setObsConfig] = useState<ObsConfig>(() => loadObsConfig());
  const [obsTargets, setObsTargets] = useState<ObsCaptureTarget[]>([]);
  const [obsConnecting, setObsConnecting] = useState(false);

  // 手动录入表单
  const [formKind, setFormKind] = useState<GhostKind>("small");
  const [formMapId, setFormMapId] = useState<ZhuaguiMapId>("al");
  const [formX, setFormX] = useState("38");
  const [formY, setFormY] = useState("122");
  const [formRound, setFormRound] = useState("1");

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

  const openBoxSelector = useCallback(() => {
    const snap = zg.getLastFullFrame();
    if (!snap) {
      toast("请先开启实时共享或 Ctrl+V 粘贴一帧游戏画面，再框选区域", "err");
      return;
    }
    setBoxSnapshot(snap);
    setDragRect(null);
    setDragStart(null);
    setBoxCropPreview(null);
    setBoxTestResult(null);
    setBoxSelectOpen(true);
  }, [toast, zg]);

  // 松开鼠标拖拽后实时生成裁剪小图预览，方便确认是否框得精确
  useEffect(() => {
    if (!boxSelectOpen || !boxSnapshot || dragStart || !dragRect || dragRect.w < 0.02 || dragRect.h < 0.02) {
      if (!dragStart && !dragRect) setBoxCropPreview(null);
      return;
    }
    const img = boxImgRef.current;
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const sx = Math.max(0, Math.floor(img.naturalWidth * dragRect.x));
    const sy = Math.max(0, Math.floor(img.naturalHeight * dragRect.y));
    const sw = Math.max(12, Math.min(img.naturalWidth - sx, Math.floor(img.naturalWidth * dragRect.w)));
    const sh = Math.max(12, Math.min(img.naturalHeight - sy, Math.floor(img.naturalHeight * dragRect.h)));
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    setBoxCropPreview(canvas.toDataURL("image/png"));
    setBoxTestResult(null);
  }, [boxSelectOpen, boxSnapshot, dragRect, dragStart]);

  async function handleConnectObs() {
    if (obsConnecting) return;
    setObsConnecting(true);
    try {
      const client = await connectSharedObsClient(obsConfig.url, obsConfig.password);
      zg.obsClientRef.current = client;
      saveObsConfig(obsConfig);
      zg.setObsConnected(true);
      const targets = await client.listCaptureTargetsWithThumbs();
      setObsTargets(targets);
      const inputCount = targets.filter((t) => t.kind === "input").length;
      const sceneCount = targets.filter((t) => t.kind === "scene").length;
      toast(`已连接 OBS（发现 ${inputCount} 个采集源，${sceneCount} 个场景）`);
    } catch (e) {
      zg.setObsConnected(false);
      toast(e instanceof Error ? e.message : `连接 OBS 失败：${String(e)}`, "err");
    } finally {
      setObsConnecting(false);
    }
  }

  function handleApplyManual() {
    const map = ZHUAGUI_MAPS[formMapId];
    const parsedX = Number(formX);
    const parsedY = Number(formY);
    const parsedRound = Number(formRound);
    if (!Number.isFinite(parsedX) || !Number.isFinite(parsedY) || formX.trim() === "" || formY.trim() === "") {
      toast("请输入有效的整数坐标", "err");
      return;
    }
    zg.applyManualTask({
      kind: formKind,
      mapId: formMapId,
      x: Math.max(0, Math.min(map.width, Math.round(parsedX))),
      y: Math.max(0, Math.min(map.height, Math.round(parsedY))),
      round: Number.isFinite(parsedRound) ? Math.max(1, Math.min(10, Math.round(parsedRound))) : 1,
      archetype: "unknown" as GhostArchetypeId,
    });
  }

  const filteredLogs = useMemo(() => {
    if (logFilter === "all") return zg.logEntries;
    return zg.logEntries.filter((e) => e.kind === logFilter);
  }, [zg.logEntries, logFilter]);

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
  const viewedRoundStats = useMemo(
    () => summarizeBattleRounds(viewedCombatSession),
    [viewedCombatSession],
  );

  const formMapOptions = formKind === "small" ? SMALL_GHOST_MAPS : BIG_GHOST_MAPS;

  const formatOcrModelLabel = (id?: string | null) =>
    id === "ocr-medium" ? "PP-OCRv6 Medium" : id === "ocr-small" ? "PP-OCRv6 Small" : id || "未加载";

  const formatOcrModelShort = (id?: string | null) =>
    id === "ocr-medium" ? "Medium" : id === "ocr-small" ? "Small" : id || "未知";

  const ocrRt = zg.runtimeStatus?.ocr;
  const ocrIsLoaded = Boolean(ocrRt?.loaded);
  const ocrBackendRaw = ocrRt?.backend ?? "";
  const ocrIsGpu = ocrIsLoaded && (ocrBackendRaw.includes("CUDA") || ocrBackendRaw.includes("DirectML"));
  const ocrBadgeText = !zhuagui.available
    ? "OCR · 浏览器"
    : ocrIsLoaded
      ? `${formatOcrModelShort(ocrRt?.modelId)} · ${ocrIsGpu ? "GPU" : "CPU"}`
      : `已选 ${formatOcrModelShort(zg.prefs.ocrModelId)} · 待加载`;
  const ocrBadgeTitle = !zhuagui.available
    ? "浏览器预览模式不支持本地 OCR"
    : ocrIsLoaded
      ? `实际加载模型：${formatOcrModelLabel(ocrRt?.modelId)}\n实际运行后端：${ocrBackendRaw}`
      : `当前引擎尚未加载（首次识别后将按后端实际返回值显示 CPU 或 GPU）\n目标配置：${formatOcrModelLabel(zg.prefs.ocrModelId)} · ${zg.prefs.gpuEnabled ? "优先 GPU" : "仅 CPU"}`;

  const mediumStatus = zg.installedModels.find((m) => m.modelId === "ocr-medium");
  const mediumReady = Boolean(mediumStatus?.installed && mediumStatus?.valid);
  const mediumDownloading = zg.downloadingModelId === "ocr-medium";
  const mediumPct =
    mediumDownloading && zg.downloadProgress && zg.downloadProgress.totalBytes > 0
      ? Math.min(100, Math.round((zg.downloadProgress.downloadedBytes / zg.downloadProgress.totalBytes) * 100))
      : 0;

  const cudaRtStatus = zg.installedModels.find((m) => m.modelId === "gpu-cuda13-runtime");
  const cudaRtReady = Boolean(cudaRtStatus?.installed && cudaRtStatus?.valid);
  const cudaRtDownloading = zg.downloadingModelId === "gpu-cuda13-runtime";
  const cudaRtPct =
    cudaRtDownloading && zg.downloadProgress && zg.downloadProgress.totalBytes > 0
      ? Math.min(100, Math.round((zg.downloadProgress.downloadedBytes / zg.downloadProgress.totalBytes) * 100))
      : 0;
  const cudaRtStageLabel =
    cudaRtDownloading && zg.downloadProgress?.stage === "extracting"
      ? `解压中 ${cudaRtPct}%`
      : `下载中 ${cudaRtPct}%`;

  return (
    <div className="zg-root" data-tauri-drag-region="false">
      {/* 精简顶部主工具栏：模式切换 + 核心实时动作 */}
      <div className="zg-toolbar">
        <SegmentedControl
          value={viewTab}
          onChange={setViewTab}
          options={VIEW_TAB_OPTIONS}
          layoutId="zhuagui-view-tab"
        />
        <button type="button" className={`btn ${zg.overlayOpen ? "primary" : ""}`} onClick={() => void zg.toggleOverlay()}>
          {zg.overlayOpen ? "关闭悬浮窗" : "开启悬浮窗"}
        </button>
        <button type="button" className={`btn ${zg.sharing ? "primary" : ""}`} onClick={() => void handleOpenSharePicker()}>
          {zg.sharing ? "停止实时共享" : "实时共享"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={openBoxSelector}
          title={
            zg.hasLastFullFrame
              ? "框选抓鬼任务追踪栏（保存后严格锁定该区域）"
              : "请先开启实时共享或粘贴截图后再框选"
          }
        >
          框选区域{zg.panelLocked ? " · 已锁定" : ""}
        </button>
        <button type="button" className="btn" onClick={() => setDiagOpen(true)}>
          识别设置
        </button>
        {zhuagui.available && (
          <button
            type="button"
            className="btn"
            onClick={() => void zg.captureDiagnosticSnapshot()}
            title="把当前原图帧、裁剪框、OCR原始文字与分段耗时保存到 samples/ 供离线排查"
          >
            抓拍现场
          </button>
        )}
        <span className="zg-badge" title={ocrBadgeTitle} role="status">
          {ocrBadgeText}
        </span>
        <span className="zg-status-line">{zg.statusText}</span>
      </div>

      {/* 日志保存失败提示与重试条 */}
      {zg.logSaveError && (
        <div className="card zg-panel">
          <div className="zg-panel-head">
            <span className="small" style={{ color: "var(--red-dark)" }}>
              ⚠ 抓鬼日志尚未写入磁盘（仅保存在当前内存）：{zg.logSaveError}
            </span>
            <button type="button" className="btn sm primary" onClick={() => void zg.retrySaveLog()}>
              重试保存
            </button>
          </div>
        </div>
      )}

      {/* 阶段档案保存失败提示与重试条 */}
      {zg.combatSaveError && (
        <div className="card zg-panel">
          <div className="zg-panel-head">
            <span className="small" style={{ color: "var(--red-dark)" }}>
              ⚠ 战斗阶段档案尚未写入磁盘：{zg.combatSaveError}
            </span>
            <button type="button" className="btn sm primary" onClick={() => void zg.retrySaveCombatSession()}>
              重试保存
            </button>
          </div>
        </div>
      )}

      {/* 回合流水写入失败提示条（独立于阶段档案状态，保留待补写重试队列） */}
      {zg.roundJournalError && (
        <div className="card zg-panel">
          <div className="zg-panel-head">
            <span className="small" style={{ color: "var(--red-dark)" }}>
              ⚠ {zg.roundJournalError}
            </span>
            <div className="zg-inline-controls">
              <button type="button" className="btn sm primary" onClick={() => void zg.retrySaveRoundJournal()}>
                重试补写
              </button>
              <button type="button" className="btn sm" onClick={zg.clearRoundJournalError}>
                忽略
              </button>
            </div>
          </div>
        </div>
      )}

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

      {viewTab === "live" ? (
        /* ================= Tab 1: 实时抓鬼（仅保留日常抓鬼核心操作） ================= */
        <div className="zg-grid">
          <div className="zg-col">
            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>当前任务</h3>
              </div>

              {zg.tasks.length === 0 ? (
                <div className="zg-empty">
                  暂无进行中的抓鬼任务。可开启实时共享、Ctrl+V 粘贴截图，或在下方手动录入。
                </div>
              ) : (
                <div className="zg-task-stack">
                  {zg.tasks.map((task) => {
                    const map = ZHUAGUI_MAPS[task.mapId];
                    return (
                      <div key={task.kind} className="zg-task-card">
                        <div className="zg-task-head">
                          <span>
                            <b>
                              {task.kind === "small" ? "小鬼" : "大鬼"}
                              {task.round !== null ? ` · 第${task.round}环` : ""}
                            </b>{" "}
                            {map.name} ({task.x}, {task.y})
                            {task.ghostTitle && (
                              <span className="zg-ghost-title-pill">{task.ghostTitle}</span>
                            )}
                          </span>
                          <span className="zg-badge range">±50 范围</span>
                        </div>

                        <ZhuaguiMapCanvas
                          map={map}
                          x={task.x}
                          y={task.y}
                          mode="range"
                          maxHeight={340}
                        />

                        <div className="zg-task-foot">
                          <span className="muted">{getCoordAdvice(task)}</span>
                          <div className="zg-task-btns">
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
                      <input
                        type="number"
                        min={0}
                        max={ZHUAGUI_MAPS[formMapId].width}
                        value={formX}
                        onChange={(e) => setFormX(e.target.value)}
                      />
                    </label>
                    <label>
                      Y
                      <input
                        type="number"
                        min={0}
                        max={ZHUAGUI_MAPS[formMapId].height}
                        value={formY}
                        onChange={(e) => setFormY(e.target.value)}
                      />
                    </label>
                    <label>
                      环数
                      <input type="number" min={1} max={10} value={formRound} onChange={(e) => setFormRound(e.target.value)} />
                    </label>
                  </div>
                  <div className="zg-form-actions">
                    <button type="button" className="btn primary" onClick={handleApplyManual}>
                      写入当前任务
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="zg-col">
            <div className="zg-stats-row">
              <Stat
                label="近 1 小时"
                value={`${zg.stats.hourRingCount} 环`}
                sub={`${zg.stats.hourCount} 只已确认${zg.stats.unverifiedHourCount > 0 ? ` · 待核 ${zg.stats.unverifiedHourCount}` : ""}`}
              />
              <Stat
                label="一回合率"
                value={zg.roundStats.totalBattles > 0 ? `${zg.roundStats.oneRoundRatePct}%` : "-"}
                sub={
                  zg.roundStats.totalBattles > 0
                    ? `${zg.roundStats.oneRoundBattles}/${zg.roundStats.totalBattles} 场`
                    : "进战自动统计"
                }
              />
              <Stat
                label="均环耗时"
                value={formatDuration(zg.stats.avgRingSec)}
                sub={zg.stats.lastRingSec > 0 ? `上环 ${formatDuration(zg.stats.lastRingSec)}` : "接同类任务闭环"}
              />
              <Stat
                label="累计抓鬼"
                value={`${zg.stats.confirmedCount}`}
                sub={`小 ${zg.stats.smallCount} / 大 ${zg.stats.bigCount}${
                  zg.stats.unverifiedCount > 0 ? ` · 待核 ${zg.stats.unverifiedCount}` : ""
                }`}
              />
            </div>

            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>本阶段回合简报</h3>
                <button type="button" className="btn sm" onClick={() => setViewTab("analytics")}>
                  查看数据分析 →
                </button>
              </div>
              {zg.roundStats.activeBattleRound !== null && (
                <div className="small">
                  正在战斗：第 <b>{zg.roundStats.activeBattleRound}</b> 回合
                  {zg.roundStats.activeBattleArchetypeName ? ` · ${zg.roundStats.activeBattleArchetypeName}` : ""}
                </div>
              )}
              {zg.roundStats.totalBattles === 0 ? (
                <div className="muted small">开启「实时共享」进入战斗后，每回合自动落盘并在次栏归纳一回合/多回合怪物。</div>
              ) : (
                <div className="zg-round-compare">
                  <div className="zg-round-group">
                    <span className="zg-round-group-label is-one">一回合速通</span>
                    <div className="zg-chip-group">
                      {zg.roundStats.oneRoundMonsters.length === 0 ? (
                        <span className="muted small">暂无</span>
                      ) : (
                        zg.roundStats.oneRoundMonsters.map((m) => (
                          <span key={`live-1-${m.kind}-${m.archetype}`} className="zg-round-tag is-one">
                            {m.name} ({m.oneRoundCount}/{m.battleCount})
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="zg-round-group">
                    <span className="zg-round-group-label is-multi">需多回合</span>
                    <div className="zg-chip-group">
                      {zg.roundStats.multiRoundMonsters.length === 0 ? (
                        <span className="muted small">暂无（全一回合）</span>
                      ) : (
                        zg.roundStats.multiRoundMonsters.map((m) => (
                          <span key={`live-m-${m.kind}-${m.archetype}`} className="zg-round-tag is-multi">
                            {m.name} · 均{m.avgRounds}回
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>最近完成</h3>
                <button type="button" className="btn sm" onClick={() => setViewTab("analytics")}>
                  全部日志 →
                </button>
              </div>
              {zg.logEntries.length === 0 ? (
                <div className="muted small">暂无记录，点击「✓ 已抓」或开启自动结算后显示。</div>
              ) : (
                <div className="zg-recent-list">
                  {zg.logEntries.slice(0, 6).map((e) => (
                    <div key={e.id} className="zg-recent-row">
                      <span>
                        <b>{ZHUAGUI_MAPS[e.mapId]?.name ?? e.mapId}</b> ·{" "}
                        {e.ghostTitle ?? GHOST_ARCHETYPES[e.archetype]?.name ?? "未识别"}
                      </span>
                      <span className="muted small">
                        {e.battleRounds ? `${e.battleRounds}回合 · ` : ""}
                        {formatDuration(e.durationSec)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ================= Tab 2: 数据分析（回合统计 + 阶段落盘追溯 + 分布 + 全量日志） ================= */
        <div className="zg-analytics-stack">
          {/* 阶段档案管理与悬浮窗统计联动 */}
          <div className="card zg-panel">
            <div className="zg-panel-head">
              <div>
                <h3>统计阶段档案（落盘追溯）</h3>
                <div className="muted small">
                  阶段 ID：{viewedCombatSession.sessionId} · 状态：
                  {viewedCombatSession.status === "archived" ? "已归档" : "进行中"} · 战斗{" "}
                  {viewedCombatSession.battles.length} 场（共 {viewedRoundStats.totalRoundsPlayed} 回合）
                  {viewedCombatSession.events.length > 0
                    ? ` · 伤害 ${viewedCombatSession.events.length} 跳（拒 ${viewedCombatSession.rejectedCount}）`
                    : ""}
                </div>
              </div>
              <div className="zg-task-btns">
                <label className="zg-check" title="开启后在悬浮窗底部显示当前回合与统计面板">
                  <input
                    type="checkbox"
                    checked={zg.prefs.combatStatsEnabled}
                    onChange={() => void zg.toggleCombatStats()}
                  />
                  悬浮窗展示战斗统计
                </label>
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
                  当前进行中阶段（{zg.combatSession.battles.length} 场 · {zg.combatSession.sessionId}）
                </option>
                {zg.combatSessionList.map((s) => (
                  <option key={s.sessionId} value={s.sessionId}>
                    {new Date(s.startedAt).toLocaleString("zh-CN")} · {s.battleCount}场(1回{s.oneRoundCount}) ({s.fileName})
                  </option>
                ))}
              </select>
              {zg.inspectedSession && zg.inspectedSession.sessionId.startsWith("cs_demo_") && (
                <button type="button" className="btn sm primary" onClick={zg.clearInspectedSession}>
                  返回真实进行中阶段
                </button>
              )}
              {zg.inspectedSession && !zg.inspectedSession.sessionId.startsWith("cs_demo_") && (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => void zg.deleteHistoricalCombatSession(zg.inspectedSession!.sessionId)}
                >
                  删除此历史文件
                </button>
              )}
            </div>

            <details className="zg-dev-details">
              <summary className="small muted">演示沙盒预览（独立于真实落盘阶段）</summary>
              <div className="zg-inline-controls" style={{ marginTop: 8 }}>
                <button type="button" className="btn sm" onClick={zg.previewDemoCombatSession}>
                  加载演示沙盒（1/多回合与抗性图表）
                </button>
                <span className="muted small">仅在界面查看模拟效果，不会写入真实阶段文件。</span>
              </div>
            </details>
          </div>

          {/* 全局效率核心指标 */}
          <div className="zg-stats-row">
            <Stat
              label="累计抓鬼"
              value={`${zg.stats.total}`}
              sub={`小 ${zg.stats.smallCount} / 大 ${zg.stats.bigCount}${
                zg.stats.unverifiedCount > 0 ? ` · 待核 ${zg.stats.unverifiedCount}` : ""
              }`}
            />
            <Stat label="近 1 小时" value={`${zg.stats.hourCount}`} sub="完成只数" />
            <Stat
              label="平均耗时"
              value={formatDuration(zg.stats.avgDurationSec)}
              sub={
                zg.stats.validDurationCount > 0
                  ? `有效 ${zg.stats.validDurationCount} 只（含切号跑图${
                      zg.stats.excludedLongDurationCount > 0 ? `，剔除≥1h ${zg.stats.excludedLongDurationCount} 只` : ""
                    }）`
                  : "暂无有效样本"
              }
            />
            <Stat
              label="本阶段一回合率"
              value={viewedRoundStats.totalBattles > 0 ? `${viewedRoundStats.oneRoundRatePct}%` : "-"}
              sub={
                viewedRoundStats.totalBattles > 0
                  ? `${viewedRoundStats.oneRoundBattles}/${viewedRoundStats.totalBattles} 已完成${
                      viewedRoundStats.unverifiedBattles > 0 ? ` · 待核 ${viewedRoundStats.unverifiedBattles}` : ""
                    }${
                      viewedRoundStats.abortedBattles > 0 ? ` · 中断 ${viewedRoundStats.abortedBattles}` : ""
                    }`
                  : viewedRoundStats.unverifiedBattles > 0 ||
                      viewedRoundStats.inProgressBattles > 0 ||
                      viewedRoundStats.abortedBattles > 0
                    ? `待核 ${viewedRoundStats.unverifiedBattles} · 进行中 ${viewedRoundStats.inProgressBattles} · 中断 ${viewedRoundStats.abortedBattles}`
                    : "暂无已确认完成场次"
              }
            />
          </div>

          {/* 回合统计：哪些怪一回合，哪些怪需要多回合 */}
          <div className="card zg-panel">
            <div className="zg-panel-head">
              <h3>回合统计：一回合 vs 多回合</h3>
              <span className="muted small">
                已确认 {viewedRoundStats.totalBattles} 场 · 一回合 {viewedRoundStats.oneRoundBattles} 场（
                {viewedRoundStats.oneRoundRatePct}%）· 多回合 {viewedRoundStats.multiRoundBattles} 场 · 均{" "}
                {viewedRoundStats.avgRounds} 回合
                {viewedRoundStats.unverifiedBattles > 0
                  ? ` · 待核 ${viewedRoundStats.unverifiedBattles} 场未计入`
                  : ""}
                {viewedRoundStats.abortedBattles > 0 ? ` · 中断 ${viewedRoundStats.abortedBattles} 场未计入` : ""}
                {viewedRoundStats.inProgressBattles > 0 ? ` · 进行中 ${viewedRoundStats.inProgressBattles} 场` : ""}
              </span>
            </div>
            {viewedRoundStats.totalBattles === 0 ? (
              <div className="muted small">
                {viewedRoundStats.unverifiedBattles > 0 ||
                viewedRoundStats.inProgressBattles > 0 ||
                viewedRoundStats.abortedBattles > 0
                  ? `当前仅有待核（${viewedRoundStats.unverifiedBattles}）、进行中（${viewedRoundStats.inProgressBattles}）或中断（${viewedRoundStats.abortedBattles}）场次，待关联任务确认完成后计算一回合率。`
                  : "暂无已完成战斗记录。开启「实时共享」完成战斗后会自动逐回合落盘统计。"}
              </div>
            ) : (
              <>
                <div className="zg-round-compare">
                  <div className="zg-round-group">
                    <span className="zg-round-group-label is-one">一回合速通怪物</span>
                    <div className="zg-chip-group">
                      {viewedRoundStats.oneRoundMonsters.length === 0 ? (
                        <span className="muted small">暂无</span>
                      ) : (
                        viewedRoundStats.oneRoundMonsters.map((m) => (
                          <span key={`a1-${m.kind}-${m.archetype}`} className="zg-round-tag is-one">
                            {m.name}（{m.oneRoundCount}/{m.battleCount} 场一回合）
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="zg-round-group">
                    <span className="zg-round-group-label is-multi">需多回合怪物</span>
                    <div className="zg-chip-group">
                      {viewedRoundStats.multiRoundMonsters.length === 0 ? (
                        <span className="muted small">暂无</span>
                      ) : (
                        viewedRoundStats.multiRoundMonsters.map((m) => (
                          <span key={`am-${m.kind}-${m.archetype}`} className="zg-round-tag is-multi">
                            {m.name}（均 {m.avgRounds} 回合 · 多回合 {m.multiRoundCount}/{m.battleCount}）
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                </div>
                <div className="zg-table-wrap">
                  <table className="zg-table">
                    <thead>
                      <tr>
                        <th>主怪造型</th>
                        <th>场次</th>
                        <th>一回合</th>
                        <th>多回合</th>
                        <th>均回合</th>
                        <th>最少/最多</th>
                        <th>均耗时</th>
                        <th>判定</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewedRoundStats.byArchetype.map((a) => (
                        <tr key={`${a.kind}:${a.archetype}`}>
                          <td>
                            {a.name}（{a.kind === "small" ? "小" : "大"}）
                          </td>
                          <td>{a.battleCount}</td>
                          <td>
                            {a.oneRoundCount}（{a.oneRoundRatePct}%）
                          </td>
                          <td>{a.multiRoundCount}</td>
                          <td>{a.avgRounds}</td>
                          <td>
                            {a.minRounds}~{a.maxRounds}
                          </td>
                          <td>{formatDuration(a.avgDurationSec)}</td>
                          <td>
                            {a.classification === "one_round"
                              ? "一回合稳过"
                              : a.classification === "multi_round"
                                ? "常需多回合"
                                : "偶发多回合"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* 每回合逐场落盘明细 */}
          {viewedCombatSession.battles.length > 0 && (
            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>每回合逐场记录（共 {viewedCombatSession.battles.length} 场）</h3>
                <button type="button" className="btn sm" onClick={() => void zg.refreshCombatRoundJournal()}>
                  刷新回合流水
                </button>
              </div>
              <div className="zg-battle-list">
                {[...viewedCombatSession.battles]
                  .reverse()
                  .slice(0, 20)
                  .map((b) => (
                    <div key={b.battleId} className="zg-battle-card">
                      <div className="zg-battle-head">
                        <span>
                          <b>{GHOST_ARCHETYPES[b.archetype]?.name ?? "未识别"}</b>
                          {b.ghostTitle ? `（${b.ghostTitle}）` : ""} · {b.kind === "small" ? "小鬼" : "大鬼"}
                          {b.mapId ? ` · ${ZHUAGUI_MAPS[b.mapId]?.name ?? b.mapId}` : ""}
                          {b.status === "aborted" ? " · 中断" : b.status === "in_progress" ? " · 进行中" : ""}
                          {b.simulated ? " · 沙盒演示" : ""}
                        </span>
                        <span className={`zg-round-tag ${b.totalRounds <= 1 ? "is-one" : "is-multi"}`}>
                          {b.totalRounds} 回合 · {formatDuration(b.durationSec)}
                        </span>
                      </div>
                      <div className="zg-round-pills">
                        {b.rounds.map((r) => (
                          <span key={r.round} className="zg-round-pill">
                            第{r.round}回合 · {formatDuration(r.durationSec)}
                            {r.hudRemaining !== null ? ` · 剩${r.hudRemaining}` : ""}
                            {r.totalDamage > 0 ? ` · 伤${r.totalDamage}` : ""}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
              {zg.combatRoundJournal.length > 0 && (
                <div className="muted small">
                  实时回合流水（zhuagui_combat_rounds.jsonl）已持久化最近 {zg.combatRoundJournal.length} 条回合事件。
                </div>
              )}
            </div>
          )}

          {/* 单位伤害与怪物抗性分析（仅在阶段存在伤害数值事件时展开） */}
          {viewedCombatUnits.length > 0 && (
            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>单位伤害统计与怪物抗性分析</h3>
                <span className="muted small">
                  {viewedCombatSession.events.some((e) => e.simulated) ? "沙盒预览 · " : "实时采集 · "}
                  已采 {viewedCombatSession.events.length} 跳
                  {viewedCombatSession.rejectedCount > 0
                    ? ` · 拒识 ${viewedCombatSession.rejectedCount} 次（已解析占比 ${Math.round(
                        (viewedCombatSession.events.length /
                          (viewedCombatSession.events.length + viewedCombatSession.rejectedCount)) *
                          100,
                      )}%，不含漏检）`
                    : ""}
                </span>
              </div>
              <div className="muted small" style={{ marginBottom: 8 }}>
                抗性提示仅基于当前样本均伤差异作统计推断，受技能、点选/副秒、暴击与样本量影响，不代表已测得的怪物精确抗性。
              </div>
              <div className="zg-diag-body" style={{ maxHeight: "none", overflow: "visible" }}>
                {viewedCombatUnits.map((u) => (
                  <section key={u.unitId} className="zg-diag-sec">
                    <div className="zg-panel-head">
                      <h4>
                        {u.role === "char" ? "角色" : "召唤兽"} · {u.displayName}
                        {u.sectOrSpecies ? `（${u.sectOrSpecies}）` : ""}
                      </h4>
                      <span className="muted small">
                        点选均 {u.primaryAvg ?? "-"}（{u.primaryMin ?? "-"}~{u.primaryMax ?? "-"}） · 副秒均{" "}
                        {u.splashAvg ?? "-"}（{u.splashMin ?? "-"}~{u.splashMax ?? "-"}） · 暴击 {u.critCount}/
                        {u.totalHits}（{u.critRatePct}%）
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
                ))}
              </div>
            </div>
          )}

          {/* 主怪与地图分布 */}
          <div className="zg-grid zg-grid-equal">
            <div className="card zg-panel">
              <div className="zg-panel-head">
                <h3>主怪分布</h3>
                {(() => {
                  const unk = zg.stats.archetypeCounts.find((a) => a.id === "unknown");
                  return unk ? (
                    <span className="muted small">
                      未识别 {unk.count} 只（{unk.pct}%）
                    </span>
                  ) : null;
                })()}
              </div>
              {zg.stats.archetypeCounts.length === 0 ? (
                <div className="muted small">暂无数据</div>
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
                <div className="muted small">暂无数据</div>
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

          {/* 完整抓鬼日志 */}
          <div className="card zg-panel zg-log-panel">
            <div className="zg-panel-head">
              <h3>抓鬼日志（{filteredLogs.length}）</h3>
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
              <div className="muted small">暂无日志记录。点击任务卡「✓ 已抓」或开启自动结算后自动记入。</div>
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
                      <th>回合</th>
                      <th>耗时</th>
                      <th>状态/操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLogs.slice(0, 100).map((e) => (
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
                        <td>{e.battleRounds ? `${e.battleRounds}回合` : "-"}</td>
                        <td>{formatDuration(e.durationSec)}</td>
                        <td>
                          <div className="zg-task-btns">
                            {isLogEntryUnverified(e) ? (
                              <>
                                <span className="muted small" title="任务在追踪栏消失触发自动结算，尚未核对奖励或击杀">
                                  待核
                                </span>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() => zg.confirmLogEntry(e.id)}
                                  title="确认为已完成"
                                >
                                  确认
                                </button>
                              </>
                            ) : (
                              <span className="muted small">
                                {e.settleMode === "auto_message"
                                  ? "消息结算"
                                  : e.settleMode === "auto_replaced"
                                    ? "替换"
                                    : "已确认"}
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => zg.deleteLogEntry(e.id)}
                              title="删除误记/取消或死亡未完成的记录"
                            >
                              删
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {filteredLogs.length > 0 && (
              <div className="muted small" style={{ marginTop: 6 }}>
                {filteredLogs.length > 100
                  ? `页面仅展示筛选后最近 100 条（共 ${filteredLogs.length} 条）；`
                  : ""}
                本地最多保留最近 2000 条抓鬼日志（阶段档案最多 100 份），导出 CSV 包含全部 {zg.logEntries.length} 条持久化记录。
              </div>
            )}
          </div>
        </div>
      )}

      {/* 精简版识别设置与排错弹窗（日常开关前置，极客参数与样本库折叠收纳） */}
      {diagOpen && (
        <Modal title="识别设置与排错" onClose={() => setDiagOpen(false)}>
          <div className="zg-diag-body">
            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>OCR 模型与加速</h4>
                <span className="muted small" role="status" title={ocrBadgeTitle}>
                  {ocrBadgeText}
                </span>
              </div>
              <div className="small muted" style={{ marginBottom: 8 }}>
                {ocrIsLoaded ? (
                  <>
                    当前实际运行：<b>{formatOcrModelLabel(ocrRt?.modelId)}</b> · <b>{ocrBackendRaw}</b>
                  </>
                ) : (
                  <>
                    引擎状态：<b>待加载</b>（首次识别后读取后端真实设备，不提前推测 CPU/GPU）
                  </>
                )}
              </div>
              {zhuagui.available && (
                <>
                  <div className="zg-inline-controls" style={{ marginBottom: 8 }}>
                    <label className="zg-check">
                      <input
                        type="checkbox"
                        checked={zg.prefs.gpuEnabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          zg.updatePrefs((p) => ({ ...p, gpuEnabled: checked }));
                          void zg.unloadModelsNow();
                        }}
                      />
                      优先启用 GPU 加速（CUDA / DirectML）
                    </label>
                  </div>
                  <div className="small muted" style={{ marginBottom: 8 }}>
                    GPU 运行库：
                    {zg.hardwareInfo?.directmlRuntimeReady ? (
                      <b>已就绪（{zg.hardwareInfo.directmlRuntimeSource}）</b>
                    ) : (
                      <span>
                        未就绪（{zg.hardwareInfo?.directmlRuntimeSource ?? "当前仅内置 CPU 版 onnxruntime.dll"}）
                      </span>
                    )}
                  </div>
                  <div className="zg-chip-group" style={{ alignItems: "center", marginBottom: 10 }}>
                    {cudaRtReady ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => void zg.removeVisionModel("gpu-cuda13-runtime")}
                      >
                        卸载 CUDA 13 加速包
                      </button>
                    ) : cudaRtDownloading ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => void zg.cancelDownloadModel("gpu-cuda13-runtime")}
                      >
                        {cudaRtStageLabel} · 取消
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={Boolean(zg.downloadingModelId)}
                        onClick={() => void zg.downloadVisionModel("gpu-cuda13-runtime")}
                      >
                        下载 NVIDIA GPU 加速包（CUDA 13 · 约 1.05 GB）
                      </button>
                    )}
                    {cudaRtReady && !ocrIsGpu && (
                      <span className="muted small">已就绪，重启应用后自动启用 CUDA</span>
                    )}
                  </div>
                  <div className="zg-chip-group" style={{ alignItems: "center" }}>
                    <button
                      type="button"
                      className={`btn sm ${zg.prefs.ocrModelId === "ocr-small" ? "primary" : ""}`}
                      onClick={() => {
                        zg.updatePrefs((p) => ({ ...p, ocrModelId: "ocr-small" }));
                        void zg.unloadModelsNow();
                        toast("已切换为 PP-OCRv6 Small（下次识别生效）");
                      }}
                    >
                      PP-OCRv6 Small（内置默认）
                    </button>
                    {mediumReady ? (
                      <>
                        <button
                          type="button"
                          className={`btn sm ${zg.prefs.ocrModelId === "ocr-medium" ? "primary" : ""}`}
                          onClick={() => {
                            zg.updatePrefs((p) => ({ ...p, ocrModelId: "ocr-medium" }));
                            void zg.unloadModelsNow();
                            toast("已切换为 PP-OCRv6 Medium（下次识别生效）");
                          }}
                        >
                          PP-OCRv6 Medium（132 MB）
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => void zg.removeVisionModel("ocr-medium")}
                        >
                          卸载 Medium
                        </button>
                      </>
                    ) : mediumDownloading ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => void zg.cancelDownloadModel("ocr-medium")}
                      >
                        下载中 {mediumPct}% · 取消
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => void zg.downloadVisionModel("ocr-medium")}
                      >
                        下载 PP-OCRv6 Medium（132 MB）
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>

            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>任务栏定位与 AI 辅助</h4>
                <span className="muted small" role="status">
                  {zg.panelStatus}
                </span>
              </div>
              <div className="zg-inline-controls">
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={!zg.panelLocked && zg.prefs.autoLocate}
                    onChange={(e) => zg.unlockPanelAutoLocate(e.target.checked)}
                  />
                  自动定位任务栏
                </label>
                <label className="zg-check">
                  <input
                    type="checkbox"
                    checked={zg.prefs.aiAssistEnabled}
                    onChange={(e) => zg.updatePrefs((p) => ({ ...p, aiAssistEnabled: e.target.checked }))}
                  />
                  本地识别不全时允许 AI 校准
                </label>
              </div>
              <div className="zg-chip-group">
                <button
                  type="button"
                  className="btn sm"
                  disabled={!zg.hasLastFullFrame}
                  onClick={openBoxSelector}
                >
                  框选任务追踪栏
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={!zg.prefs.autoLocate || !zg.sharing}
                  onClick={zg.requestRelocate}
                >
                  重新定位
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={zg.aiBusy || !zg.prefs.autoLocate || !zg.hasLastFullFrame}
                  onClick={() => void zg.locateCurrentPanelWithAi(true)}
                >
                  AI 全图定位
                </button>
                <button type="button" className="btn sm" disabled={!zg.hasSavedPanel} onClick={zg.forgetPanelLocation}>
                  忘记此位置
                </button>
              </div>
            </section>

            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>最近 OCR 预览</h4>
                {zg.ocrDebug && (
                  <span className="muted small">
                    {zg.ocrDebug.engine} · {zg.ocrDebug.ms} ms · 评分 {Math.round(zg.ocrDebug.conf * 100)}%
                  </span>
                )}
              </div>
              {!zg.ocrDebug ? (
                <div className="muted small">暂无识别记录。共享画面或粘贴截图后将在此显示裁剪图与原文。</div>
              ) : (
                <>
                  <img src={zg.ocrDebug.preview} alt="任务栏裁剪预览" className="zg-debug-img" />
                  <pre className="zg-debug-text">{zg.ocrDebug.raw || "未读到文字"}</pre>
                  <div className="zg-task-btns">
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

            {/* 开发者高级调试与未来 M4 基础设施 */}
            <details className="zg-dev-details">
              <summary className="small muted">高级调试参数（自动结算 / 预处理微调 / 样本库 / M4 阵容建档）</summary>
              <div className="zg-diag-body" style={{ marginTop: 10, maxHeight: "none", overflow: "visible" }}>
                <div className="zg-diag-sec">
                  <h4>结算与定位调试</h4>
                  <div className="zg-inline-controls" style={{ marginBottom: 6 }}>
                    <label className="zg-check">
                      <input
                        type="checkbox"
                        checked={zg.prefs.autoSettle}
                        onChange={(e) => zg.updatePrefs((p) => ({ ...p, autoSettle: e.target.checked }))}
                      />
                      任务完成或接新鬼时自动结算（默认开启，仅排错时关闭）
                    </label>
                  </div>
                </div>
                <div className="zg-diag-sec">
                  <h4>AI 自动定位扩展与预处理微调</h4>
                  <div className="zg-inline-controls">
                    <label className="zg-check">
                      <input
                        type="checkbox"
                        checked={zg.prefs.verifyPanelWithAi}
                        disabled={!zg.prefs.autoLocate}
                        onChange={(e) => zg.updatePrefs((p) => ({ ...p, verifyPanelWithAi: e.target.checked }))}
                      />
                      自动发送裁剪图给 AI 复核位置
                    </label>
                    <label className="zg-check">
                      <input
                        type="checkbox"
                        checked={zg.prefs.locatePanelWithAi}
                        disabled={!zg.prefs.autoLocate}
                        onChange={(e) => zg.updatePrefs((p) => ({ ...p, locatePanelWithAi: e.target.checked }))}
                      />
                      本地找不到时发送低分辨率全图给 AI 定位
                    </label>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={zg.aiBusy || !zg.prefs.autoLocate || !zg.hasPanelEvidence}
                      onClick={() => void zg.reviewCurrentPanel(true)}
                    >
                      AI 校准当前位置
                    </button>
                  </div>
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
                </div>

                <div className="zg-diag-sec">
                  <h4>M4 战斗阵容先验沉淀（供后续飘字识别使用 · {combatSlotList.length}/10）</h4>
                  <div className="zg-inline-controls">
                    <label className="zg-check">
                      <input
                        type="checkbox"
                        checked={zg.prefs.combatAutoProfile}
                        onChange={(e) => zg.updatePrefs((p) => ({ ...p, combatAutoProfile: e.target.checked }))}
                      />
                      进战时异步建档空槽位
                    </label>
                    {zhuagui.available && (
                      <>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={zg.aiBusy || zg.partyProfileBusy || !zg.hasLastFullFrame}
                          onClick={() => void zg.profileCombatPartyManual()}
                        >
                          {zg.partyProfileBusy ? "建档中…" : "分析当前战斗帧"}
                        </button>
                        <button
                          type="button"
                          className="btn sm"
                          disabled={combatSlotList.length === 0}
                          onClick={() => void zg.clearCombatProfiles()}
                        >
                          清空先验
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="zg-diag-sec">
                  <h4>本地样本库</h4>
                  <div className="zg-inline-controls">
                    <label className="zg-check">
                      <input
                        type="checkbox"
                        checked={zg.prefs.autoSaveSamples}
                        onChange={(e) => zg.updatePrefs((p) => ({ ...p, autoSaveSamples: e.target.checked }))}
                      />
                      保存低置信裁剪样本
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
                </div>
              </div>
            </details>
          </div>
        </Modal>
      )}

      {/* 拖拽框选抓鬼任务栏弹窗（虚线回显上次区域，重新拖拽即替换，点保存才生效） */}
      {boxSelectOpen && boxSnapshot && (() => {
        const savedRect = zg.activePanelRect ?? (zg.panelLocked ? zg.prefs.cropRect : null);
        return (
          <Modal
            title="拖拽框选抓鬼任务栏（保存后自动锁定复用）"
            onClose={() => {
              setBoxSelectOpen(false);
              setBoxSnapshot(null);
            }}
          >
            <div className="zg-diag-body">
              <div className="muted small">
                在下方游戏画面上按住鼠标左键拖出包含「任务标题、地图和坐标」的矩形；点击「保存任务栏位置」后生效，关闭弹窗不会覆盖原框选。
              </div>
              <div
                data-tauri-drag-region="false"
                style={{ position: "relative", flexShrink: 0, userSelect: "none", cursor: "crosshair", width: "100%", maxWidth: "100%", overflow: "hidden" }}
                onMouseDown={(e) => {
                  const el = boxImgRef.current;
                  if (!el) return;
                  const r = el.getBoundingClientRect();
                  const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                  const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                  setDragStart({ x, y });
                  setDragRect({ x, y, w: 0, h: 0 });
                  setBoxCropPreview(null);
                  setBoxTestResult(null);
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
                {savedRect && !dragRect && (
                  <div
                    style={{
                      position: "absolute",
                      left: `${savedRect.x * 100}%`,
                      top: `${savedRect.y * 100}%`,
                      width: `${savedRect.w * 100}%`,
                      height: `${savedRect.h * 100}%`,
                      border: "2px dashed var(--gold)",
                      background: "color-mix(in srgb, var(--gold) 14%, transparent)",
                      pointerEvents: "none",
                    }}
                  />
                )}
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
              {boxCropPreview && (
                <div className="card zg-panel" style={{ padding: 10 }}>
                  <div className="zg-panel-head" style={{ marginBottom: 6 }}>
                    <span className="small">
                      <b>裁剪预览</b>（保存后将严格锁定只在此区域内识别）
                    </span>
                    {zhuagui.available && dragRect && validPanel(dragRect) && (
                      <button
                        type="button"
                        className="btn sm"
                        disabled={boxTestResult?.busy}
                        onClick={() => {
                          setBoxTestResult({ busy: true });
                          void zg.previewCropOcr(dragRect).then((res) => {
                            if (res.error) {
                              setBoxTestResult({ busy: false, error: res.error });
                            } else {
                              const summary = res.mapName
                                ? `${res.kind === "big" ? "大鬼" : res.kind === "small" ? "小鬼" : "待定"} · ${res.mapName}(${res.x ?? "?"},${res.y ?? "?"})${res.ghostTitle ? ` · ${res.ghostTitle}` : ""}`
                                : "未解析出有效抓鬼任务";
                              setBoxTestResult({ busy: false, text: res.rawText, summary });
                            }
                          });
                        }}
                      >
                        {boxTestResult?.busy ? "试识中…" : "试识此区域"}
                      </button>
                    )}
                  </div>
                  <img
                    src={boxCropPreview}
                    alt="裁剪预览"
                    style={{ display: "block", maxWidth: "100%", maxHeight: 160, border: "1px solid var(--line)" }}
                  />
                  {boxTestResult && !boxTestResult.busy && (
                    <div className="small" style={{ marginTop: 6 }}>
                      {boxTestResult.error ? (
                        <span style={{ color: "var(--red-dark)" }}>试识失败：{boxTestResult.error}</span>
                      ) : (
                        <>
                          <div>
                            解析结果：<b>{boxTestResult.summary}</b>
                          </div>
                          {boxTestResult.text && (
                            <div className="muted" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                              原文：{boxTestResult.text}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div className="zg-form-actions">
                <span className="muted small">
                  {(() => {
                    if (!dragRect) {
                      return savedRect ? "已用虚线标出上次框选区域，拖拽可重新框选" : "尚未框选";
                    }
                    const { x, y, w, h } = dragRect;
                    if (validPanel(dragRect)) {
                      return `X ${Math.round(x * 100)}% · Y ${Math.round(y * 100)}% · 宽 ${Math.round(w * 100)}% · 高 ${Math.round(h * 100)}%`;
                    }
                    return `范围超出限制（面积 ${Math.round(w * h * 100)}%，需 ≤ 45% 且宽高均 ≥ 4%）`;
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
                  保存任务栏位置
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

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
                    <img src={`data:image/bmp;base64,${src.thumbBase64}`} alt={src.title} />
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
                  {obsConnecting ? "连接中…" : zg.obsConnected ? "刷新采集源" : "连接 OBS"}
                </button>
              </div>
              {obsTargets.length === 0 ? (
                <div className="muted">请在 OBS 开启「工具 → WebSocket 服务器设置」，然后点击连接。</div>
              ) : (
                <>
                  {obsTargets.some((t) => t.kind === "input") && (
                    <>
                      <div className="zg-picker-section-title">采集源（推荐，无黑边更快）</div>
                      <div className="zg-picker-grid">
                        {obsTargets
                          .filter((t) => t.kind === "input")
                          .map((item) => (
                            <button
                              key={`input:${item.name}`}
                              type="button"
                              className="zg-picker-item"
                              onClick={() => {
                                zg.startObsCapture(item.name);
                                setPickerOpen(false);
                              }}
                            >
                              {item.thumbDataUrl ? (
                                <img src={item.thumbDataUrl} alt={item.name} />
                              ) : (
                                <div className="zg-obs-empty-thumb">无预览</div>
                              )}
                              <span>
                                {item.inCurrentScene ? "● " : ""}
                                {item.name}
                                {item.inputKindLabel ? ` · ${item.inputKindLabel}` : ""}
                              </span>
                            </button>
                          ))}
                      </div>
                    </>
                  )}
                  {obsTargets.some((t) => t.kind === "scene") && (
                    <>
                      <div className="zg-picker-section-title">场景</div>
                      <div className="zg-picker-grid">
                        {obsTargets
                          .filter((t) => t.kind === "scene")
                          .map((sc) => (
                            <button
                              key={`scene:${sc.name}`}
                              type="button"
                              className="zg-picker-item"
                              onClick={() => {
                                zg.startObsCapture(sc.name);
                                setPickerOpen(false);
                              }}
                            >
                              {sc.thumbDataUrl ? (
                                <img src={sc.thumbDataUrl} alt={sc.name} />
                              ) : (
                                <div className="zg-obs-empty-thumb">无预览</div>
                              )}
                              <span>
                                {sc.isCurrent ? "● 当前 · " : ""}
                                {sc.name}
                              </span>
                            </button>
                          ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
