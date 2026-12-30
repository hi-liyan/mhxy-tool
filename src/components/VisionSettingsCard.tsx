import { useMemo } from "react";
import { getPreferredGpu } from "../modelCatalog";
import { zhuagui } from "../storage";
import { useZhuagui } from "./ZhuaguiProvider";

export function VisionSettingsCard() {
  const zg = useZhuagui();

  const preferredGpu = useMemo(() => getPreferredGpu(zg.hardwareInfo), [zg.hardwareInfo]);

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

        <section className="zg-diag-sec">
          <h4>内置识别模型</h4>
          <div className="muted small">
            为保证多开场景下的识别速度与资源占用稳定，当前统一使用随包内置的轻量模型，不再支持切换或下载更复杂的模型。
          </div>
          <div className="zg-model-list">
            <div className="zg-model-row is-active">
              <div className="zg-model-info">
                <div className="zg-model-title">
                  <b>PP-OCRv6 Small（内置默认）</b>
                  <span className="muted small">文字与任务栏 OCR</span>
                </div>
                <div className="muted small">随包自带，开箱即用；识别任务栏、坐标与消息栏文字。</div>
              </div>
              <div className="zg-task-btns">
                <span className="zg-tier-tag tier-recommended">内置使用中</span>
              </div>
            </div>
            <div className="zg-model-row is-active">
              <div className="zg-model-info">
                <div className="zg-model-title">
                  <b>MobileNetV3-Small（内置默认）</b>
                  <span className="muted small">外观视觉特征</span>
                </div>
                <div className="muted small">随包自带，用于主怪、角色与召唤兽外观特征匹配。</div>
              </div>
              <div className="zg-task-btns">
                <span className="zg-tier-tag tier-recommended">内置使用中</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
}
