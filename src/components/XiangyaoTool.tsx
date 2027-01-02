import { useCallback, useEffect, useRef, useState } from "react";
import { cixin, zhuagui, type CixinCaptureSource } from "../storage";
import {
  connectSharedObsClient,
  loadObsConfig,
  saveObsConfig,
  type ObsCaptureTarget,
  type ObsConfig,
} from "./obsClient";
import { Modal, SegmentedControl, Stat, useUi } from "./ui";
import {
  GUIGU_NPCS,
  XIANGYAO_ACTIONS,
  XIANGYAO_BOSS_TIPS,
  XIANGYAO_MAPS,
  XIANGYAO_MONSTERS,
  XIANGYAO_MONSTER_LIST,
  XIANGYAO_TIMED_MONSTERS,
  formatCountdown,
  getNextSpawnCountdown,
} from "./xiangyaoData";
import { XiangyaoMapCanvas } from "./XiangyaoMapCanvas";
import { useXiangyao } from "./XiangyaoProvider";
import { formatXiangyaoSec } from "./xiangyaoSync";
import { validPanel } from "./zhuaguiPanel";

type TabKey = "live" | "guide" | "log";

const SIM_SAMPLES = [
  { label: "巧智魔 1/2", text: "降妖伏魔\n在傲来国(120, 88)找到巧智魔并击败" },
  { label: "巧智魔 2/2", text: "降妖伏魔\n在傲来国(186, 114)追击巧智魔" },
  { label: "梦魇魔·招魂帖", text: "降妖伏魔\n前往朱紫国(57,63)使用招魂帖诱出梦魇魔" },
  { label: "迷幻妖·蛊虫", text: "降妖伏魔\n在长寿郊外(102, 44)使用逐妖蛊虫锁定迷幻妖" },
  { label: "怯弱妖·逃跑", text: "降妖伏魔\n在西梁女国(80, 50)击败怯弱妖" },
] as const;

export function XiangyaoTool() {
  const { confirm, toast } = useUi();
  const xy = useXiangyao();
  const {
    prefs,
    updatePrefs,
    activeTask,
    logEntries,
    stats,
    sharing,
    overlayOpen,
    statusText,
    captureSourceLabel,
    stopCapture,
    toggleOverlay,
    markCurrentDone,
    clearActiveTask,
    simulateText,
    deleteLogEntry,
    clearLog,
  } = xy;

  const [tab, setTab] = useState<TabKey>("live");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [simInput, setSimInput] = useState<string>(SIM_SAMPLES[0].text);
  const [simResult, setSimResult] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mediumInstalled, setMediumInstalled] = useState(false);

  useEffect(() => {
    if (!zhuagui.available) return;
    let cancelled = false;
    void zhuagui
      .listInstalledModels()
      .then((list) => {
        if (cancelled) return;
        const m = list.find((item) => item.modelId === "ocr-medium");
        setMediumInstalled(Boolean(m?.installed && m?.valid));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 共享源选择器（与抓鬼对齐：游戏窗口 / OBS 直连）
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<"window" | "obs">("window");
  const [pickerSources, setPickerSources] = useState<CixinCaptureSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [obsConfig, setObsConfig] = useState<ObsConfig>(() => loadObsConfig());
  const [obsTargets, setObsTargets] = useState<ObsCaptureTarget[]>([]);
  const [obsConnecting, setObsConnecting] = useState(false);

  // 可视化拖拽框选任务栏弹窗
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

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // 监听 Ctrl+V 粘贴游戏截图，可直接用于识别或可视化框选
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
              void xy.runOcrOnDataUrl(reader.result, "粘贴截图");
            }
          };
          reader.readAsDataURL(blob);
          break;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [xy.runOcrOnDataUrl]);

  const handleOpenSharePicker = useCallback(async () => {
    if (sharing) {
      stopCapture();
      return;
    }
    setPickerOpen(true);
    setPickerTab(cixin.available ? "window" : "obs");
    if (!cixin.available) return;
    setLoadingSources(true);
    try {
      const list = await cixin.listCaptureSources();
      setPickerSources(list);
    } catch (e) {
      toast(`获取窗口列表失败：${String(e)}`, "err");
    } finally {
      setLoadingSources(false);
    }
  }, [sharing, stopCapture, toast]);

  async function handleConnectObs() {
    if (obsConnecting) return;
    setObsConnecting(true);
    try {
      const client = await connectSharedObsClient(obsConfig.url, obsConfig.password);
      xy.obsClientRef.current = client;
      saveObsConfig(obsConfig);
      xy.setObsConnected(true);
      const targets = await client.listCaptureTargetsWithThumbs();
      setObsTargets(targets);
      const inputCount = targets.filter((t) => t.kind === "input").length;
      const sceneCount = targets.filter((t) => t.kind === "scene").length;
      toast(`已连接 OBS（发现 ${inputCount} 个采集源，${sceneCount} 个场景）`);
    } catch (e) {
      xy.setObsConnected(false);
      toast(e instanceof Error ? e.message : `连接 OBS 失败：${String(e)}`, "err");
    } finally {
      setObsConnecting(false);
    }
  }

  const openBoxSelector = useCallback(() => {
    const snap = xy.getLastFullFrame();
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
  }, [toast, xy]);

  // 拖拽结束实时生成裁剪预览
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

  const countdown = prefs.showSpawnCountdown ? getNextSpawnCountdown(new Date(nowMs)) : null;
  const activeMapDef = activeTask?.mapId ? XIANGYAO_MAPS[activeTask.mapId] : null;
  const activeMonster = activeTask ? XIANGYAO_MONSTERS[activeTask.monsterId] : null;
  const activeAction = activeTask ? XIANGYAO_ACTIONS[activeTask.actionKind] : null;

  const ocrBadgeText = !zhuagui.available
    ? "OCR · 浏览器"
    : prefs.ocrModelId === "ocr-medium" && mediumInstalled
      ? "Medium"
      : "Small";

  return (
    <div className="zg-root" data-tauri-drag-region="false">
      {/* 与抓鬼工具对齐的顶部单行主工具栏 */}
      <div className="zg-toolbar">
        <SegmentedControl
          layoutId="xiangyao-tool-tabs"
          value={tab}
          onChange={setTab}
          options={[
            { key: "live", label: "实时降妖" },
            { key: "guide", label: "速查攻略" },
            { key: "log", label: `环数日志 (${logEntries.length})` },
          ]}
        />
        <button
          type="button"
          className={`btn ${overlayOpen ? "primary" : ""}`}
          onClick={() => void toggleOverlay()}
        >
          {overlayOpen ? "关闭悬浮窗" : "开启悬浮窗"}
        </button>
        <button
          type="button"
          className={`btn ${sharing ? "primary" : ""}`}
          onClick={() => void handleOpenSharePicker()}
        >
          {sharing ? "停止实时共享" : "实时共享"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={openBoxSelector}
          title={
            xy.hasLastFullFrame
              ? "拖拽框选降妖伏魔任务追踪栏（保存后严格锁定该区域）"
              : "请先开启实时共享或 Ctrl+V 粘贴一帧游戏画面后再框选"
          }
        >
          框选区域{xy.panelLocked ? " · 已锁定" : ""}
        </button>
        <button type="button" className="btn" onClick={() => setSettingsOpen(true)}>
          识别设置
        </button>
        <span className="zg-badge" title="当前使用的本地离线 OCR 模型" role="status">
          {ocrBadgeText}
        </span>
        {countdown && (
          <span className="xy-countdown-chip">
            {countdown.label} · {formatCountdown(countdown.secLeft)}
          </span>
        )}
        <span className="zg-status-line">{statusText}</span>
      </div>

      {tab === "live" && (
        <div className="xy-live-grid">
          <section className="card xy-card">
            <div className="xy-row" style={{ justifyContent: "space-between" }}>
              <h3 className="xy-section-title">当前任务</h3>
              <div className="xy-row">
                {captureSourceLabel && (
                  <span className="muted small">源：{captureSourceLabel}</span>
                )}
                {activeTask && (
                  <>
                    <button type="button" className="btn sm primary" onClick={markCurrentDone}>
                      标记完成 ✓
                    </button>
                    <button type="button" className="btn sm" onClick={clearActiveTask}>
                      清空
                    </button>
                  </>
                )}
              </div>
            </div>
            {activeTask && activeMonster && activeAction ? (
              <div className="xy-preview">
                <div className="xy-preview-head">
                  <strong>
                    {activeMonster.name}
                    {activeTask.monsterId === "qiaozhi" ? `（阶段 ${activeTask.stage}/2）` : ""}
                  </strong>
                  <span className={`xy-badge tone-${activeAction.tone}`}>{activeAction.badge}</span>
                </div>
                <p className="muted" style={{ margin: "4px 0 8px", fontSize: 13 }}>
                  {activeAction.tip}
                </p>
                <div className="xy-preview-loc">
                  {activeMapDef?.name ?? (activeTask.rawMapName || "未知地图")}
                  {activeTask.x !== null && activeTask.y !== null
                    ? ` (${activeTask.x}, ${activeTask.y})`
                    : " · 场景内寻找（无坐标）"}
                  {activeTask.relocateCount > 0 && ` · 已移位 ${activeTask.relocateCount} 次`}
                </div>
                {activeMapDef && (
                  <div style={{ marginTop: 8, maxWidth: 420 }}>
                    <XiangyaoMapCanvas map={activeMapDef} x={activeTask.x} y={activeTask.y} compact={false} maxHeight={280} />
                  </div>
                )}
              </div>
            ) : (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                等待识别任务栏中的「降妖伏魔」任务。点击顶部「实时共享」选择游戏窗口或 OBS 直连，也可按 <b>Ctrl+V</b> 粘贴截图后框选区域。
              </p>
            )}
          </section>

          <section className="card xy-card">
            <h3 className="xy-section-title">本场概览</h3>
            <div className="stats-row" style={{ marginBottom: 0 }}>
              <Stat label="近 3 小时环数" value={`${stats.sessionCount}`} />
              <Stat label="今日总环数" value={`${stats.todayCount}`} />
              <Stat
                label="平均单环耗时"
                value={stats.avgDurationSec > 0 ? formatXiangyaoSec(stats.avgDurationSec) : "—"}
              />
            </div>
            <div className="xy-divider" />
            <h3 className="xy-section-title">解析模拟与校准</h3>
            <div className="xy-row" style={{ flexWrap: "wrap" }}>
              {SIM_SAMPLES.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    setSimInput(s.text);
                    const msg = simulateText(s.text);
                    setSimResult(msg);
                    toast(msg);
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <textarea
              className="xy-sim-textarea"
              rows={3}
              value={simInput}
              onChange={(e) => setSimInput(e.target.value)}
              placeholder="粘贴任务栏文本进行解析测试…"
            />
            <div className="xy-row">
              <button
                type="button"
                className="btn primary"
                onClick={() => setSimResult(simulateText(simInput))}
              >
                运行解析
              </button>
              {simResult && <span className="muted" style={{ fontSize: 12 }}>{simResult}</span>}
            </div>
          </section>
        </div>
      )}

      {tab === "guide" && (
        <div className="xy-guide-grid">
          <section className="card xy-card">
            <h3 className="xy-section-title">鬼谷道士（接取与摇铃铛）</h3>
            <div className="xy-list">
              {GUIGU_NPCS.map((npc) => (
                <div key={`${npc.mapId}-${npc.x}`} className="xy-list-item">
                  <strong>
                    {npc.mapName} ({npc.x}, {npc.y})
                  </strong>
                  <span className="muted">{npc.role}</span>
                </div>
              ))}
            </div>
            <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
              铃铛炼化建议：<strong>镇妖拘魂铃攒够 5 个一起摇</strong>，高价值物品池更集中且省时。
            </p>
          </section>

          <section className="card xy-card">
            <h3 className="xy-section-title">四大环怪与技巧</h3>
            <div className="xy-list">
              {XIANGYAO_MONSTER_LIST.map((m) => (
                <div key={m.id} className="xy-list-item">
                  <div className="xy-list-head">
                    <strong>{m.name}</strong>
                    <span className={`xy-badge tone-${m.tone}`}>{m.trait}</span>
                  </div>
                  <span className="muted" style={{ fontSize: 13 }}>{m.strategy}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="card xy-card">
            <h3 className="xy-section-title">整点小怪（15:00–16:20 每 10 分钟）</h3>
            <div className="xy-list">
              {XIANGYAO_TIMED_MONSTERS.map((item) => (
                <div key={item.name} className="xy-list-item">
                  <strong>{item.name}</strong>
                  <span className="muted" style={{ fontSize: 13 }}>{item.tip}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="card xy-card">
            <h3 className="xy-section-title">整点 / 半点 BOSS：{XIANGYAO_BOSS_TIPS.name}</h3>
            <p style={{ margin: "0 0 6px", fontSize: 13 }}>
              <strong>刷新时间：</strong>{XIANGYAO_BOSS_TIPS.times.join(" / ")}
            </p>
            <p style={{ margin: "0 0 6px", fontSize: 13 }}>
              <strong>刷新地图：</strong>{XIANGYAO_BOSS_TIPS.maps.join("、")}
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>{XIANGYAO_BOSS_TIPS.tip}</p>
          </section>
        </div>
      )}

      {tab === "log" && (
        <section className="card xy-card">
          <div className="xy-row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <h3 className="xy-section-title" style={{ margin: 0 }}>独立日志（xiangyao_log.json）</h3>
            {logEntries.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const ok = await confirm({
                    title: "清空日志",
                    message: "确定清空全部降妖伏魔环数日志吗？此操作不影响主记账数据。",
                    danger: true,
                  });
                  if (ok) {
                    clearLog();
                    toast("已清空降妖伏魔日志");
                  }
                }}
              >
                清空日志
              </button>
            )}
          </div>
          {logEntries.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>暂无记录。</p>
          ) : (
            <div className="xy-log-list">
              {logEntries.slice(0, 80).map((e) => {
                const m = XIANGYAO_MONSTERS[e.monsterId];
                const mapName = (e.mapId && XIANGYAO_MAPS[e.mapId]?.name) || e.rawMapName || "未知场景";
                return (
                  <div key={e.id} className="xy-log-row">
                    <span className="muted">{new Date(e.ts).toLocaleTimeString()}</span>
                    <strong>{m.name}</strong>
                    <span>
                      {mapName} ({e.x ?? "?"}, {e.y ?? "?"})
                    </span>
                    <span className="muted">
                      {e.durationSec ? formatXiangyaoSec(e.durationSec) : "—"}
                    </span>
                    <span className="muted">{e.outcome === "unverified" ? "待核" : "已确认"}</span>
                    <button type="button" className="btn" onClick={() => deleteLogEntry(e.id)}>
                      删除
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 识别设置与排错弹窗（与抓鬼对齐：模型/加速/最近 OCR 画面与原文预览） */}
      {settingsOpen && (
        <Modal title="识别设置与排错" onClose={() => setSettingsOpen(false)}>
          <div className="zg-diag-body">
            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>OCR 模型与偏好</h4>
                <span className="muted small" role="status">
                  {ocrBadgeText}
                </span>
              </div>
              <div className="xy-row" style={{ marginBottom: 8 }}>
                <span className="muted small" style={{ minWidth: 64 }}>识别模型</span>
                <select
                  style={{ flex: 1 }}
                  value={prefs.ocrModelId === "ocr-medium" && mediumInstalled ? "ocr-medium" : "ocr-small"}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    updatePrefs({ ocrModelId: nextId });
                    toast(nextId === "ocr-medium" ? "已切换至 PP-OCRv6 Medium" : "已切换至 PP-OCRv6 Small");
                  }}
                >
                  <option value="ocr-small">PP-OCRv6 Small（内置默认）</option>
                  <option value="ocr-medium" disabled={!mediumInstalled}>
                    PP-OCRv6 Medium{mediumInstalled ? "（已安装）" : "（未安装 · 可在抓鬼设置下载）"}
                  </option>
                </select>
              </div>
              <div className="xy-switches">
                <label className="xy-check">
                  <input
                    type="checkbox"
                    checked={prefs.gpuEnabled}
                    onChange={(e) => updatePrefs({ gpuEnabled: e.target.checked })}
                  />
                  <span>优先使用显卡加速（不可用自动回退 CPU）</span>
                </label>
                <label className="xy-check">
                  <input
                    type="checkbox"
                    checked={prefs.autoSettle}
                    onChange={(e) => updatePrefs({ autoSettle: e.target.checked })}
                  />
                  <span>切换新环时自动结算上一环</span>
                </label>
                <label className="xy-check">
                  <input
                    type="checkbox"
                    checked={prefs.showSpawnCountdown}
                    onChange={(e) => updatePrefs({ showSpawnCountdown: e.target.checked })}
                  />
                  <span>周六 14:55–17:00 显示整点刷怪倒计时</span>
                </label>
              </div>
              <div className="muted small" style={{ marginTop: 6 }}>
                当前区域：{xy.panelLocked ? "已通过框选锁定" : "默认右侧任务栏区域"}（可通过顶部「框选区域」调整）
              </div>
            </section>

            <section className="zg-diag-sec">
              <div className="zg-panel-head">
                <h4>最近 OCR 预览</h4>
                {xy.ocrDebug && (
                  <span className="muted small">
                    {xy.ocrDebug.engine} · {xy.ocrDebug.ms} ms · 评分 {Math.round(xy.ocrDebug.conf * 100)}%
                  </span>
                )}
              </div>
              {!xy.ocrDebug ? (
                <div className="muted small">暂无识别记录。共享画面或粘贴截图后将在此显示裁剪图与原文。</div>
              ) : (
                <>
                  <img src={xy.ocrDebug.preview} alt="任务栏裁剪预览" className="zg-debug-img" />
                  <pre className="zg-debug-text">{xy.ocrDebug.raw || "未读到文字"}</pre>
                </>
              )}
            </section>
          </div>
        </Modal>
      )}

      {/* 拖拽框选任务栏弹窗（与抓鬼对齐：虚线回显 + 裁剪预览 + 试识） */}
      {boxSelectOpen && boxSnapshot && (() => {
        const savedRect = xy.panelLocked ? prefs.cropRect : null;
        return (
          <Modal
            title="拖拽框选降妖伏魔任务栏（保存后自动锁定复用）"
            onClose={() => {
              setBoxSelectOpen(false);
              setBoxSnapshot(null);
            }}
          >
            <div className="zg-diag-body">
              <div className="muted small">
                在下方游戏画面上按住鼠标左键拖出包含「降妖伏魔、妖魔名、地图与坐标」的矩形；点击「保存任务栏位置」后生效。
              </div>
              <div
                data-tauri-drag-region="false"
                style={{
                  position: "relative",
                  flexShrink: 0,
                  userSelect: "none",
                  cursor: "crosshair",
                  width: "100%",
                  maxWidth: "100%",
                  overflow: "hidden",
                }}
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
                          void xy.previewCropOcr(dragRect).then((res) => {
                            setBoxTestResult({ busy: false, text: res.rawText, summary: res.summary, error: res.error });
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
                    xy.saveManualPanelRect(dragRect);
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

      {/* 桌面端原生共享 / OBS 直连选择器（与抓鬼对齐） */}
      {pickerOpen && (
        <Modal title="选择共享源（窗口 / OBS 直连）" onClose={() => setPickerOpen(false)}>
          <div className="zg-chip-group zg-picker-tabs">
            <button
              type="button"
              className={`zg-chip ${pickerTab === "window" ? "on" : ""}`}
              onClick={() => setPickerTab("window")}
            >
              游戏窗口
            </button>
            <button
              type="button"
              className={`zg-chip ${pickerTab === "obs" ? "on" : ""}`}
              onClick={() => setPickerTab("obs")}
            >
              OBS 直连
            </button>
          </div>

          {pickerTab === "window" ? (
            !cixin.available ? (
              <div className="muted">浏览器预览模式不支持枚举系统窗口，可切换至「OBS 直连」或使用 Ctrl+V 粘贴截图。</div>
            ) : loadingSources ? (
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
                      xy.startNativeCapture(src);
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
                <button
                  type="button"
                  className="btn primary"
                  disabled={obsConnecting}
                  onClick={() => void handleConnectObs()}
                >
                  {obsConnecting ? "连接中…" : xy.obsConnected ? "刷新采集源" : "连接 OBS"}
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
                                xy.startObsCapture(item.name);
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
                                xy.startObsCapture(sc.name);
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
