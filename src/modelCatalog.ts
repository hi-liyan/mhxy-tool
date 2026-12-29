/**
 * 本地 OCR 与战斗视觉模型分级目录、硬件准入评估（纯 TypeScript，无 Tauri 依赖，可单测）。
 */

export interface GpuAdapterInfo {
  adapterIndex: number;
  name: string;
  vendorId: number;
  vendorName: string;
  dedicatedVramMb: number;
  sharedVramMb: number;
  isDiscrete: boolean;
}

export interface SystemHardwareInfo {
  os: string;
  cpuThreads: number;
  cpuAvx2: boolean;
  totalRamMb: number;
  availableRamMb: number;
  gpus: GpuAdapterInfo[];
  preferredGpuIndex: number | null;
  directmlRuntimeReady: boolean;
  directmlRuntimeSource: string;
  ollamaAvailable: boolean;
  ollamaModels: string[];
}

export interface InstalledModelStatus {
  modelId: string;
  installed: boolean;
  valid: boolean;
  totalBytes: number;
  dir: string;
}

export interface ModelDownloadProgress {
  modelId: string;
  fileName: string;
  fileIndex: number;
  fileCount: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: string;
}

export interface RuntimeModelsStatus {
  ocr: { loaded: boolean; modelId: string | null; backend: string };
  vision: { loaded: boolean; modelId: string | null; backend: string };
}

export interface VisionBenchmarkResult {
  ocrModelId: string;
  ocrBackend: string;
  ocrAvgMs: number;
  visionModelId: string;
  visionBackend: string;
  visionAvgMs: number;
}

export type ModelSlot = "ocr" | "vision_embed" | "combat_det" | "combat_num";

export type ModelTierLevel = "recommended" | "warning" | "blocked";

export interface ModelCatalogEntry {
  id: string;
  slot: ModelSlot;
  name: string;
  shortTag: string;
  builtin: boolean;
  downloadable: boolean;
  comingSoon?: boolean;
  diskMb: number;
  ramBudgetMb: number;
  vramBudgetMb: number;
  minCpuThreads: number;
  minRamMb: number;
  recommendedRamMb: number;
  minVramMb: number;
  recommendedVramMb: number;
  requiresDirectMl: boolean;
  speedHint: string;
  summary: string;
}

export const MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  // ===== 类别 A：文字与任务栏 OCR =====
  {
    id: "ocr-tiny",
    slot: "ocr",
    name: "PP-OCRv6 Tiny（极速省电）",
    shortTag: "6 MB",
    builtin: false,
    downloadable: true,
    diskMb: 6.0,
    ramBudgetMb: 180,
    vramBudgetMb: 0,
    minCpuThreads: 2,
    minRamMb: 4096,
    recommendedRamMb: 8192,
    minVramMb: 0,
    recommendedVramMb: 0,
    requiresDirectMl: false,
    speedHint: "CPU < 60ms",
    summary: "极低配与老旧轻薄本省电兜底，仅识别清晰标准字。",
  },
  {
    id: "ocr-small",
    slot: "ocr",
    name: "PP-OCRv6 Small（内置默认）",
    shortTag: "内置 · 30 MB",
    builtin: true,
    downloadable: false,
    diskMb: 29.7,
    ramBudgetMb: 260,
    vramBudgetMb: 220,
    minCpuThreads: 4,
    minRamMb: 8192,
    recommendedRamMb: 8192,
    minVramMb: 0,
    recommendedVramMb: 0,
    requiresDirectMl: false,
    speedHint: "CPU 60~140ms / GPU < 35ms",
    summary: "随包自带，开箱即用；CPU 下五开负载低，日常抓鬼首选基线。",
  },
  {
    id: "ocr-medium",
    slot: "ocr",
    name: "PP-OCRv6 Medium（均衡高精）",
    shortTag: "132 MB",
    builtin: false,
    downloadable: true,
    diskMb: 132.2,
    ramBudgetMb: 420,
    vramBudgetMb: 520,
    minCpuThreads: 6,
    minRamMb: 12288,
    recommendedRamMb: 16384,
    minVramMb: 2048,
    recommendedVramMb: 4096,
    requiresDirectMl: true,
    speedHint: "RTX 5060 DML < 50ms",
    summary: "适合 RTX 5060 等独显笔记本，显著提升半透明字体、小字号与全图定位准确率。",
  },
  {
    id: "ocr-server",
    slot: "ocr",
    name: "PP-OCRv5 Server（重型精读）",
    shortTag: "165 MB",
    builtin: false,
    downloadable: true,
    diskMb: 164.7,
    ramBudgetMb: 680,
    vramBudgetMb: 900,
    minCpuThreads: 8,
    minRamMb: 16384,
    recommendedRamMb: 32768,
    minVramMb: 4096,
    recommendedVramMb: 8192,
    requiresDirectMl: true,
    speedHint: "RTX 5060 DML ~60~95ms",
    summary: "服务端级高精度模型；16GB 内存五开建议关注内存余量，推荐 ≥ 6GB 独显。",
  },

  // ===== 类别 B：外观特征提取 =====
  {
    id: "embed-mnv3s",
    slot: "vision_embed",
    name: "MobileNetV3-Small（内置默认）",
    shortTag: "内置 · 3 MB",
    builtin: true,
    downloadable: false,
    diskMb: 2.9,
    ramBudgetMb: 120,
    vramBudgetMb: 120,
    minCpuThreads: 2,
    minRamMb: 4096,
    recommendedRamMb: 8192,
    minVramMb: 0,
    recommendedVramMb: 0,
    requiresDirectMl: false,
    speedHint: "CPU 10~25ms / GPU < 5ms",
    summary: "随包自带，足够区分抓鬼主怪造型，停止共享即刻卸载。",
  },
  {
    id: "embed-convnext-tiny",
    slot: "vision_embed",
    name: "ConvNeXt-Tiny（宝宝染色/进阶高区分）",
    shortTag: "待上架 · ~40 MB",
    builtin: false,
    downloadable: false,
    comingSoon: true,
    diskMb: 40,
    ramBudgetMb: 220,
    vramBudgetMb: 320,
    minCpuThreads: 4,
    minRamMb: 12288,
    recommendedRamMb: 16384,
    minVramMb: 2048,
    recommendedVramMb: 4096,
    requiresDirectMl: true,
    speedHint: "RTX 5060 DML ~6~10ms",
    summary: "M4 阶段上架：强局部纹理特征，区分进阶/染色召唤兽及角色锦衣。",
  },
  {
    id: "embed-dinov2-s",
    slot: "vision_embed",
    name: "DINOv2-Small（抗特效遮挡高精）",
    shortTag: "待上架 · ~55 MB",
    builtin: false,
    downloadable: false,
    comingSoon: true,
    diskMb: 55,
    ramBudgetMb: 280,
    vramBudgetMb: 480,
    minCpuThreads: 6,
    minRamMb: 16384,
    recommendedRamMb: 16384,
    minVramMb: 4096,
    recommendedVramMb: 6144,
    requiresDirectMl: true,
    speedHint: "RTX 5060 DML ~12~20ms",
    summary: "M4 阶段上架：自监督空间表征，对技能粒子半遮挡极鲁棒。",
  },

  // ===== 类别 C：战斗布局检测 & 飘字数字（M4 阶段启用） =====
  {
    id: "det-yolo11n",
    slot: "combat_det",
    name: "YOLO11n 战斗布局检测（5 FPS 实时）",
    shortTag: "待训练上架 · ~6 MB",
    builtin: false,
    downloadable: false,
    comingSoon: true,
    diskMb: 6,
    ramBudgetMb: 180,
    vramBudgetMb: 260,
    minCpuThreads: 4,
    minRamMb: 12288,
    recommendedRamMb: 16384,
    minVramMb: 2048,
    recommendedVramMb: 4096,
    requiresDirectMl: true,
    speedHint: "RTX 5060 DML ~8~14ms",
    summary: "M4 阶段上架：单帧检出 10 单位站位、飘字框、暴击星标与头顶血条。",
  },
  {
    id: "num-svtr-tiny",
    slot: "combat_num",
    name: "SVTR-Tiny 梦幻飘字数字专精",
    shortTag: "待训练上架 · ~4 MB",
    builtin: false,
    downloadable: false,
    comingSoon: true,
    diskMb: 4,
    ramBudgetMb: 120,
    vramBudgetMb: 140,
    minCpuThreads: 2,
    minRamMb: 8192,
    recommendedRamMb: 16384,
    minVramMb: 0,
    recommendedVramMb: 2048,
    requiresDirectMl: false,
    speedHint: "Batch < 5ms",
    summary: "M4 阶段上架：专攻梦幻艺术飘字数字与暴击/MISS 识别，避免通用 OCR 混淆。",
  },
];

export interface ModelCompatibility {
  level: ModelTierLevel;
  label: string;
  reason: string;
}

export function getPreferredGpu(hw: SystemHardwareInfo | null): GpuAdapterInfo | null {
  if (!hw || hw.gpus.length === 0) return null;
  if (hw.preferredGpuIndex !== null) {
    const hit = hw.gpus.find((g) => g.adapterIndex === hw.preferredGpuIndex);
    if (hit) return hit;
  }
  return [...hw.gpus].sort((a, b) => b.dedicatedVramMb - a.dedicatedVramMb)[0] ?? null;
}

export function evaluateModelCompatibility(
  entry: ModelCatalogEntry,
  hw: SystemHardwareInfo | null,
): ModelCompatibility {
  if (!hw) {
    return entry.builtin
      ? { level: "recommended", label: "默认内置", reason: "未检测硬件，使用随包默认配置" }
      : { level: "warning", label: "待检测", reason: "请先检测本机硬件配置" };
  }

  const gpu = getPreferredGpu(hw);
  const vram = gpu?.isDiscrete ? gpu.dedicatedVramMb : 0;

  if (hw.totalRamMb > 0 && hw.totalRamMb < entry.minRamMb) {
    return {
      level: "blocked",
      label: "内存不足",
      reason: `要求系统内存 ≥ ${(entry.minRamMb / 1024).toFixed(0)} GB（当前 ${(hw.totalRamMb / 1024).toFixed(0)} GB）`,
    };
  }

  if (entry.requiresDirectMl && vram < entry.minVramMb) {
    return {
      level: "blocked",
      label: "独显不足",
      reason: `需 ≥ ${(entry.minVramMb / 1024).toFixed(0)} GB 独立显存才能保证不卡顿`,
    };
  }

  if (entry.minCpuThreads > hw.cpuThreads) {
    return {
      level: "warning",
      label: "CPU 偏弱",
      reason: `建议 ≥ ${entry.minCpuThreads} 线程（当前 ${hw.cpuThreads} 线程），可能影响帧率`,
    };
  }

  // 16 GB 笔记本五开内存余量保护提醒
  if (hw.availableRamMb > 0 && hw.availableRamMb < entry.ramBudgetMb + 1200) {
    return {
      level: "warning",
      label: "可用内存偏紧",
      reason: `当前可用内存约 ${(hw.availableRamMb / 1024).toFixed(1)} GB，五开下建议保留轻量模型或先释放后台`,
    };
  }

  if (entry.requiresDirectMl && !hw.directmlRuntimeReady) {
    return {
      level: "warning",
      label: "GPU 满足（未装 DML 运行库）",
      reason: `已检测到 ${gpu?.name ?? "独显"}，但当前为 CPU 运行库，直接切换将回退 CPU 变慢`,
    };
  }

  if (
    vram >= entry.recommendedVramMb &&
    (hw.totalRamMb === 0 || hw.totalRamMb >= entry.recommendedRamMb)
  ) {
    if (entry.requiresDirectMl && gpu) {
      return {
        level: "recommended",
        label: "硬件推荐",
        reason: `${gpu.name}（${(vram / 1024).toFixed(0)} GB 显存）可 DirectML 流畅加速`,
      };
    }
    return {
      level: "recommended",
      label: entry.builtin ? "内置推荐" : "硬件满足",
      reason: "资源占用低，适合多开常驻",
    };
  }

  return {
    level: "warning",
    label: "勉强可用",
    reason:
      hw.totalRamMb > 0 && hw.totalRamMb < entry.recommendedRamMb
        ? `建议 ${(entry.recommendedRamMb / 1024).toFixed(0)} GB 内存以防五开换页`
        : "可用但非最优档位，切换后建议先跑测速",
  };
}

export function recommendOcrModelId(
  hw: SystemHardwareInfo | null,
  installed: readonly InstalledModelStatus[],
): string {
  if (!hw) return "ocr-small";
  const gpu = getPreferredGpu(hw);
  const vram = gpu?.isDiscrete ? gpu.dedicatedVramMb : 0;
  const medInstalled = installed.some((m) => m.modelId === "ocr-medium" && m.valid);
  if (vram >= 4096 && hw.directmlRuntimeReady && hw.totalRamMb >= 15000 && medInstalled) {
    return "ocr-medium";
  }
  return "ocr-small";
}
