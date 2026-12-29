import { useCallback, useMemo } from "react";
import {
  MODEL_CATALOG,
  evaluateModelCompatibility,
  getPreferredGpu,
  type ModelCatalogEntry,
  type ModelSlot,
} from "../modelCatalog";
import { zhuagui } from "../storage";
import { useUi } from "./ui";
import { useZhuagui } from "./ZhuaguiProvider";

const SLOT_GROUPS: { slot: ModelSlot; title: string }[] = [
  { slot: "ocr", title: "文字与任务栏 OCR 模型" },
  { slot: "vision_embed", title: "外观视觉特征模型（主怪 / 角色 / 召唤兽）" },
  { slot: "combat_det", title: "战斗布局目标检测（M4 阶段）" },
  { slot: "combat_num", title: "梦幻飘字数字专精识别（M4 阶段）" },
];

export function VisionSettingsCard() {
  const { toast, confirm } = useUi();
  const zg = useZhuagui();

  const preferredGpu = useMemo(() => getPreferredGpu(zg.hardwareInfo), [zg.hardwareInfo]);

  const handleSelectModel = useCallback(
    async (entry: ModelCatalogEntry) => {
      if (entry.comingSoon) {
        toast("该模型将在战斗伤害检测（M4）阶段训练完成后开放下载");
        return;
      }
      const installed =
        entry.builtin || zg.installedModels.some((m) => m.modelId === entry.id && m.valid);
      if (!installed) {
        toast("请先下载并校验该模型", "err");
        return;
      }
      const compat = evaluateModelCompatibility(entry, zg.hardwareInfo);
      if (compat.level === "blocked") {
        const ok = await confirm({
          title: `硬件可能不满足 ${entry.name}`,
          message: `${compat.reason}。强行启用可能导致多开卡顿或识别延迟过高，是否仍要尝试？`,
          okText: "仍要试用",
        });
        if (!ok) return;
      } else if (compat.level === "warning") {
        toast(`${entry.name} 提示：${compat.reason}`);
      }
      if (entry.slot === "ocr") {
        zg.updatePrefs((p) => ({ ...p, ocrModelId: entry.id }));
      } else if (entry.slot === "vision_embed") {
        zg.updatePrefs((p) => ({ ...p, visionModelId: entry.id }));
      }
      toast(`已切换至 ${entry.name}`);
    },
    [confirm, toast, zg],
  );

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>视觉与模型</h2>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            作为应用公共基础设施，供抓鬼、慈心渡鬼及后续战斗伤害分析共用；停止共享/监听后自动卸载释放内存与显存。
          </p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {zhuagui.available && (
            <>
              <button type="button" className="btn sm" onClick={() => void zg.refreshHardwareAndModels()}>
                刷新硬件
              </button>
              <button
                type="button"
                className="btn sm"
                disabled={zg.benchmarkBusy}
                onClick={() => void zg.runVisionBenchmark()}
              >
                {zg.benchmarkBusy ? "测速中…" : "测速评估"}
              </button>
              <button type="button" className="btn sm" onClick={() => void zg.unloadModelsNow()}>
                立即释放模型
              </button>
            </>
          )}
        </div>
      </div>

      <div className="zg-diag-body" style={{ maxHeight: "none", overflow: "visible", paddingRight: 0 }}>
        <section className="zg-diag-sec">
          <h4>本机硬件与加速后端</h4>
          {zg.hardwareInfo ? (
            <div className="muted small">
              显卡：
              {preferredGpu
                ? `${preferredGpu.name}（${(preferredGpu.dedicatedVramMb / 1024).toFixed(1)} GB 显存${preferredGpu.isDiscrete ? " · 独显" : " · 核显"}）`
                : "未检测到显卡"}{" "}
              · 内存：可用 {(zg.hardwareInfo.availableRamMb / 1024).toFixed(1)} GB / 共{" "}
              {(zg.hardwareInfo.totalRamMb / 1024).toFixed(0)} GB · CPU：{zg.hardwareInfo.cpuThreads} 线程
              {zg.hardwareInfo.cpuAvx2 ? " (AVX2)" : ""} · DML：{zg.hardwareInfo.directmlRuntimeSource}
              {zg.hardwareInfo.ollamaAvailable ? ` · Ollama 在线（${zg.hardwareInfo.ollamaModels.length} 模型）` : ""}
            </div>
          ) : (
            <div className="muted small">
              {zhuagui.available
                ? "正在探测显卡、显存、可用内存与 DirectML 运行库…"
                : "硬件检测与本地 ONNX 推理仅桌面端可用，当前为浏览器预览模式。"}
            </div>
          )}

          <div className="zg-inline-controls">
            <label className="zg-check">
              <input
                type="checkbox"
                checked={zg.prefs.gpuEnabled}
                onChange={(e) => zg.updatePrefs((p) => ({ ...p, gpuEnabled: e.target.checked }))}
              />
              优先使用 DirectML 显卡加速（未装运行库自动回退 CPU）
            </label>
            {zg.hardwareInfo && zg.hardwareInfo.gpus.length > 0 && (
              <select
                value={zg.prefs.gpuAdapterIndex ?? ""}
                onChange={(e) =>
                  zg.updatePrefs((p) => ({
                    ...p,
                    gpuAdapterIndex: e.target.value === "" ? null : Number(e.target.value),
                  }))
                }
              >
                <option value="">自动选择最优独显</option>
                {zg.hardwareInfo.gpus.map((g) => (
                  <option key={g.adapterIndex} value={g.adapterIndex}>
                    #{g.adapterIndex} {g.name} ({(g.dedicatedVramMb / 1024).toFixed(1)} GB)
                  </option>
                ))}
              </select>
            )}
            {zhuagui.available && (
              <button type="button" className="btn sm" onClick={() => void zhuagui.openModelsDir()}>
                打开模型目录
              </button>
            )}
          </div>

          {zg.runtimeStatus && (
            <div className="muted small">
              运行态：OCR{" "}
              {zg.runtimeStatus.ocr.loaded
                ? `已加载 ${zg.runtimeStatus.ocr.modelId}（${zg.runtimeStatus.ocr.backend}）`
                : "未加载（不占资源）"}{" "}
              · 视觉特征{" "}
              {zg.runtimeStatus.vision.loaded
                ? `已加载 ${zg.runtimeStatus.vision.modelId}（${zg.runtimeStatus.vision.backend}）`
                : "未加载"}
              {zg.ocrP95Ms > 0 ? ` · 实战 P95 ${zg.ocrP95Ms} ms` : ""}
            </div>
          )}

          {zg.benchmarkResult && (
            <div className="muted small">
              测速结果：OCR {zg.benchmarkResult.ocrAvgMs} ms（{zg.benchmarkResult.ocrBackend}） · 视觉特征{" "}
              {zg.benchmarkResult.visionAvgMs} ms（{zg.benchmarkResult.visionBackend}）
            </div>
          )}
        </section>

        {SLOT_GROUPS.map((group) => {
          const items = MODEL_CATALOG.filter((m) => m.slot === group.slot);
          if (items.length === 0) return null;
          return (
            <section key={group.slot} className="zg-diag-sec">
              <h4>{group.title}</h4>
              <div className="zg-model-list">
                {items.map((entry) => {
                  const compat = evaluateModelCompatibility(entry, zg.hardwareInfo);
                  const inst = zg.installedModels.find((m) => m.modelId === entry.id);
                  const isInstalled = entry.builtin || Boolean(inst?.valid);
                  const isSelected =
                    (entry.slot === "ocr" && zg.prefs.ocrModelId === entry.id) ||
                    (entry.slot === "vision_embed" && zg.prefs.visionModelId === entry.id);
                  const isDownloading = zg.downloadingModelId === entry.id;
                  const pct =
                    isDownloading && zg.downloadProgress && zg.downloadProgress.totalBytes > 0
                      ? Math.round((zg.downloadProgress.downloadedBytes / zg.downloadProgress.totalBytes) * 100)
                      : 0;
                  return (
                    <div key={entry.id} className={`zg-model-row ${isSelected ? "is-active" : ""}`}>
                      <div className="zg-model-info">
                        <div className="zg-model-title">
                          <b>{entry.name}</b>
                          <span className="muted small">{entry.shortTag}</span>
                          <span className={`zg-tier-tag tier-${compat.level}`}>{compat.label}</span>
                          <span className="muted small">{entry.speedHint}</span>
                        </div>
                        <div className="muted small">
                          {entry.summary} · {compat.reason}
                        </div>
                      </div>
                      <div className="zg-task-btns">
                        {entry.comingSoon ? (
                          <span className="muted small">M4 上架</span>
                        ) : isDownloading ? (
                          <button type="button" className="btn sm" onClick={() => void zg.cancelDownloadModel(entry.id)}>
                            取消 ({pct}%)
                          </button>
                        ) : !isInstalled && entry.downloadable ? (
                          <button
                            type="button"
                            className="btn sm primary"
                            disabled={!zhuagui.available || Boolean(zg.downloadingModelId)}
                            onClick={() => void zg.downloadVisionModel(entry.id)}
                          >
                            下载模型
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={`btn sm ${isSelected ? "primary" : ""}`}
                              disabled={isSelected}
                              onClick={() => void handleSelectModel(entry)}
                            >
                              {isSelected ? "使用中" : "启用"}
                            </button>
                            {!entry.builtin && isInstalled && (
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() => void zg.removeVisionModel(entry.id)}
                              >
                                移除
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
