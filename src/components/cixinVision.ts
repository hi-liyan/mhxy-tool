import { MAP_DEFS, type MapId } from "./cixinData";
import { getLegalMoves, type BoardState, type CellOwner } from "./cixinEngine";
import { isValidBoardCropRect, type BoardCropRect } from "./cixinSync";

export interface BoardRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RecognizeBoardOptions {
  /** 归一化手动框选区域；传入后仅在该区域内定位棋盘，HUD 坐标仍从原图反推裁剪 */
  boardRect?: BoardCropRect | null;
  /** 可选传入已绘制好原图的 Canvas，避免重复 putImageData 拷贝 */
  sourceCanvas?: HTMLCanvasElement | null;
  /** 为 true 时跳过 3× HUD 裁剪 PNG 生成（调用方可在盘面变化后再按需调用 extractHudCropBase64） */
  skipHudCrop?: boolean;
}

export interface HudLocation {
  mapId: MapId;
  x?: number;
  y?: number;
}

export interface VisionResult {
  found: boolean;
  board: BoardState | null;
  rect: BoardRect | null;
  confidence: number;
  hudCropBase64?: string | null;
  reason?: string;
}

function isWarmBoardPixel(r: number, g: number, b: number): boolean {
  const diff = r - b;
  return r >= 115 && g >= 85 && b >= 40 && r > g && g > b && diff >= 26 && diff <= 140;
}

function isNeutralStonePixel(r: number, g: number, b: number): boolean {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  return maxC - minC < 38 && Math.abs(r - b) < 28;
}

interface CandidateBox {
  x: number;
  y: number;
  s: number;
  score: number;
}

/**
 * 在下采样图像上定位「暖沙黄 1:1 正方形棋盘」。
 * 优先匹配「右侧暖色棋盘 + 左侧深藏青说明面板」（抗全屏干扰最强）；
 * 若用户自定义裁剪只截了棋盘本身（无左侧面板），则由 allowWithoutLeftPanel 放行并交由 9×9 网格投影与中心4格校验兜底。
 */
function locateBoardCandidates(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  allowWithoutLeftPanel: boolean,
): CandidateBox[] {
  const warmIntegral = new Int32Array((w + 1) * (h + 1));
  const neutralIntegral = new Int32Array((w + 1) * (h + 1));
  const lumIntegral = new Int32Array((w + 1) * (h + 1));
  const blueBiasIntegral = new Int32Array((w + 1) * (h + 1));
  const stride = w + 1;

  for (let y = 0; y < h; y++) {
    let rowWarm = 0;
    let rowNeutral = 0;
    let rowLum = 0;
    let rowBlue = 0;
    const rowOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (isWarmBoardPixel(r, g, b)) rowWarm++;
      else if (isNeutralStonePixel(r, g, b)) rowNeutral++;
      rowLum += Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      rowBlue += b - r;
      warmIntegral[rowOff + x + 1] = warmIntegral[prevOff + x + 1] + rowWarm;
      neutralIntegral[rowOff + x + 1] = neutralIntegral[prevOff + x + 1] + rowNeutral;
      lumIntegral[rowOff + x + 1] = lumIntegral[prevOff + x + 1] + rowLum;
      blueBiasIntegral[rowOff + x + 1] = blueBiasIntegral[prevOff + x + 1] + rowBlue;
    }
  }

  const rectSum = (arr: Int32Array, x0: number, y0: number, x1: number, y1: number) =>
    arr[y1 * stride + x1] - arr[y0 * stride + x1] - arr[y1 * stride + x0] + arr[y0 * stride + x0];

  const minDim = Math.min(w, h);
  const minS = Math.max(32, Math.round(minDim * 0.12));
  const maxS = Math.min(w - 16, h - 16, Math.round(minDim * 0.90));
  const sizeStep = Math.max(4, Math.round(minDim * 0.03));
  const candidates: CandidateBox[] = [];

  for (let s = minS; s <= maxS; s += sizeStep) {
    const posStep = Math.max(3, Math.round(s * 0.06));
    const leftW = Math.max(10, Math.round(s * 0.32));
    const leftGap = Math.round(s * 0.06);

    for (let y = 0; y + s <= h; y += posStep) {
      const startX = allowWithoutLeftPanel ? 0 : leftW + leftGap;
      for (let x = startX; x + s <= w; x += posStep) {
        const area = s * s;
        const warmRatio = rectSum(warmIntegral, x, y, x + s, y + s) / area;
        const neutralRatio = rectSum(neutralIntegral, x, y, x + s, y + s) / area;
        // 残局棋子占满大半棋盘时，暖底色占比约 0.16~0.40；结合中性棋子总占比需足够高
        if (warmRatio < 0.16 || warmRatio + neutralRatio < 0.52) continue;

        // 四象限与四条外边带暖底色校验：防止框偏到上方标题栏或左侧深蓝面板上
        const hs = Math.floor(s / 2);
        const qArea = hs * hs;
        const edgeT = Math.max(3, Math.round(s * 0.06));
        const edgeArea = s * edgeT;
        if (
          rectSum(warmIntegral, x, y, x + hs, y + hs) / qArea < 0.06 ||
          rectSum(warmIntegral, x + hs, y, x + s, y + hs) / qArea < 0.06 ||
          rectSum(warmIntegral, x, y + hs, x + hs, y + s) / qArea < 0.06 ||
          rectSum(warmIntegral, x + hs, y + hs, x + s, y + s) / qArea < 0.06 ||
          rectSum(warmIntegral, x, y, x + s, y + edgeT) / edgeArea < 0.20 ||
          rectSum(warmIntegral, x, y + s - edgeT, x + s, y + s) / edgeArea < 0.20 ||
          rectSum(warmIntegral, x, y, x + edgeT, y + s) / edgeArea < 0.20 ||
          rectSum(warmIntegral, x + s - edgeT, y, x + s, y + s) / edgeArea < 0.20
        ) {
          continue;
        }

        if (!allowWithoutLeftPanel) {
          // 左侧深藏青说明面板交叉验证：低亮度、冷色调、低暖色占比
          const lx0 = Math.max(0, x - leftGap - leftW);
          const lx1 = Math.max(lx0 + 1, x - leftGap);
          const lArea = (lx1 - lx0) * s;
          const leftWarm = rectSum(warmIntegral, lx0, y, lx1, y + s) / lArea;
          const leftLum = rectSum(lumIntegral, lx0, y, lx1, y + s) / lArea;
          const leftBlueBias = rectSum(blueBiasIntegral, lx0, y, lx1, y + s) / lArea;

          if (leftWarm > 0.16 || leftLum > 115 || leftBlueBias < -12) continue;
          // 尺寸加权：防止棋盘内部局部空块因 warmRatio 更高而压过完整 8×8 棋盘
          const score =
            (warmRatio * 1.6 + neutralRatio * 0.55) * s +
            (115 - leftLum) * 0.35 +
            Math.min(35, leftBlueBias + 12) * 0.4;
          candidates.push({ x, y, s, score });
        } else {
          // 贴边自定义裁剪兜底：同样按尺寸加权避免局部子块压过整盘
          candidates.push({ x, y, s, score: (warmRatio * 1.6 + neutralRatio * 0.55) * s });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // 非极大值抑制，保留最多 6 个不同尺度/位置的候选框
  const picked: CandidateBox[] = [];
  for (const c of candidates) {
    const overlaps = picked.some(
      (p) =>
        Math.abs(p.x - c.x) < Math.min(p.s, c.s) * 0.4 &&
        Math.abs(p.y - c.y) < Math.min(p.s, c.s) * 0.4 &&
        Math.abs(p.s - c.s) < Math.max(p.s, c.s) * 0.25,
    );
    if (!overlaps) {
      picked.push(c);
      if (picked.length >= 6) break;
    }
  }
  return picked;
}

function verifyGridAxisQuality(
  proj: Float32Array,
  start: number,
  span: number,
  sampleCount: number,
): boolean {
  if (sampleCount <= 0 || span < 48) return false;
  let lineSum = 0;
  let midSum = 0;
  const linePeaks: number[] = [];

  for (let k = 0; k <= 8; k++) {
    const p = Math.round(start + (k * span) / 8);
    const peak = Math.max(proj[p - 1] ?? 0, proj[p] ?? 0, proj[p + 1] ?? 0);
    linePeaks.push(peak);
    lineSum += peak;
  }

  for (let m = 0; m < 8; m++) {
    const mp = Math.round(start + ((m + 0.5) * span) / 8);
    // 格子中线处正常应接近 0，取 ±1px 均值作为背景噪声基线
    const mid = ((proj[mp - 1] ?? 0) + (proj[mp] ?? 0) + (proj[mp + 1] ?? 0)) / 3;
    midSum += mid;
  }

  const avgLine = lineSum / 9;
  const avgMid = midSum / 8;
  const minLineStrength = sampleCount * 2.2;
  if (avgLine < minLineStrength) return false;
  if (avgLine / Math.max(1, avgMid) < 1.45) return false;

  const lineThresh = Math.max(minLineStrength * 0.75, avgMid * 1.28);
  let activeLines = 0;
  for (const peak of linePeaks) {
    if (peak >= lineThresh) activeLines++;
  }
  return activeLines >= 6;
}

/**
 * 在原图分辨率下通过 9×9 网格线暗线投影精确定位 8×8 棋盘内框，并校验周期性网格线质量。
 */
function refineGridRect(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  cand: BoardRect,
  tightCrop = false,
): BoardRect | null {
  const pad = Math.round(cand.w * 0.08);
  const rx0 = Math.max(0, cand.x - pad);
  const ry0 = Math.max(0, cand.y - pad);
  const rx1 = Math.min(imgW, cand.x + cand.w + pad);
  const ry1 = Math.min(imgH, cand.y + cand.h + pad);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 80 || rh < 80) return null;

  const lum = (x: number, y: number) => {
    const i = (y * imgW + x) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };

  // 垂直网格线投影：像素比左右 2px 邻域更暗且偏暖棕
  const vert = new Float32Array(rw);
  const sampleYStart = Math.round(rh * 0.08);
  const sampleYEnd = Math.round(rh * 0.92);
  const vertSamples = Math.max(1, Math.ceil((sampleYEnd - sampleYStart) / 2));
  for (let x = 2; x < rw - 2; x++) {
    let sum = 0;
    for (let y = sampleYStart; y < sampleYEnd; y += 2) {
      const c = lum(rx0 + x, ry0 + y);
      const avgSide = (lum(rx0 + x - 2, ry0 + y) + lum(rx0 + x + 2, ry0 + y)) * 0.5;
      const diff = avgSide - c;
      if (diff > 4) sum += Math.min(40, diff);
    }
    vert[x] = sum;
  }

  // 水平网格线投影
  const horiz = new Float32Array(rh);
  const sampleXStart = Math.round(rw * 0.08);
  const sampleXEnd = Math.round(rw * 0.92);
  const horizSamples = Math.max(1, Math.ceil((sampleXEnd - sampleXStart) / 2));
  for (let y = 2; y < rh - 2; y++) {
    let sum = 0;
    for (let x = sampleXStart; x < sampleXEnd; x += 2) {
      const c = lum(rx0 + x, ry0 + y);
      const avgSide = (lum(rx0 + x, ry0 + y - 2) + lum(rx0 + x, ry0 + y + 2)) * 0.5;
      const diff = avgSide - c;
      if (diff > 4) sum += Math.min(40, diff);
    }
    horiz[y] = sum;
  }

  const findBest9Lines = (
    proj: Float32Array,
    len: number,
    minStart: number,
    maxStart: number,
    minSpan: number,
    maxSpan: number,
  ) => {
    let bestScore = -1;
    let bestStart = minStart;
    let bestSpan = minSpan;

    for (let span = minSpan; span <= maxSpan; span += 2) {
      const hiStart = Math.min(maxStart, len - span - 2);
      for (let start = minStart; start <= hiStart; start += 2) {
        let s = 0;
        for (let k = 0; k <= 8; k++) {
          const p = Math.round(start + (k * span) / 8);
          // 取 ±1px 最大值抗抗锯齿偏移
          s += Math.max(proj[p - 1] ?? 0, proj[p] ?? 0, proj[p + 1] ?? 0);
        }
        if (s > bestScore) {
          bestScore = s;
          bestStart = start;
          bestSpan = span;
        }
      }
    }
    return { start: bestStart, span: bestSpan, score: bestScore };
  };

  // tightCrop 时框选区域本身可能贴近内框（起点在 pad ≈ 0.08 * cand.w 附近），放宽到 [0.03, 0.18]
  const minStart = Math.max(2, Math.round(cand.w * (tightCrop ? 0.03 : 0.09)));
  const maxStart = Math.round(cand.w * (tightCrop ? 0.18 : 0.17));
  const minBw = Math.round(cand.w * (tightCrop ? 0.78 : 0.85));
  const maxBw = Math.min(rw - 4, Math.round(cand.w * (tightCrop ? 1.04 : 0.96)));
  const bestX = findBest9Lines(vert, rw, minStart, maxStart, minBw, maxBw);

  const minBh = Math.round(bestX.span * 0.95);
  const maxBh = Math.min(rh - 4, Math.round(bestX.span * 1.05));
  const bestY = findBest9Lines(horiz, rh, minStart, maxStart, minBh, maxBh);

  if (bestX.score <= 0 || bestY.score <= 0) return null;
  if (Math.abs(bestX.span - bestY.span) / Math.max(bestX.span, bestY.span) > 0.06) return null;
  if (!verifyGridAxisQuality(vert, bestX.start, bestX.span, vertSamples)) return null;
  if (!verifyGridAxisQuality(horiz, bestY.start, bestY.span, horizSamples)) return null;

  return {
    x: rx0 + bestX.start,
    y: ry0 + bestY.start,
    w: bestX.span,
    h: bestY.span,
  };
}

interface CellClassificationResult {
  board: BoardState;
  visuallyValid: boolean;
}

/**
 * 抗干扰 64 格分类：内核 + 中环低饱和度像素投票，过滤光亮可落子格、宝箱、粉色图标与「投票 1票」文字，
 * 并同步校验空格暖沙底色一致性与棋子纯度，防止关闭棋盘后在地图/战斗背景上误识别。
 */
function classify64Cells(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  rect: BoardRect,
): CellClassificationResult {
  const board: BoardState = new Array<CellOwner>(64).fill(0);
  const cellW = rect.w / 8;
  const cellH = rect.h / 8;
  const rad = Math.min(cellW, cellH) * 0.34;
  const innerRad = rad * 0.48;

  let emptyCount = 0;
  let warmEmptyCount = 0;
  let boardCoverageSum = 0;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const mx = rect.x + (col + 0.5) * cellW;
      const my = rect.y + (row + 0.5) * cellH;
      const xStart = Math.max(0, Math.floor(mx - rad));
      const xEnd = Math.min(imgW - 1, Math.ceil(mx + rad));
      const yStart = Math.max(0, Math.floor(my - rad));
      const yEnd = Math.min(imgH - 1, Math.ceil(my + rad));

      let totalPx = 0;
      let blackPx = 0;
      let whitePx = 0;
      let warmPx = 0;
      let midPx = 0;
      let midBlackPx = 0;
      let midWhitePx = 0;

      for (let py = yStart; py <= yEnd; py++) {
        const dy = py - my;
        for (let px = xStart; px <= xEnd; px++) {
          const dx = px - mx;
          const dist = Math.hypot(dx, dy);
          if (dist > rad) continue;

          const i = (py * imgW + px) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const chroma = maxC - minC;
          const sat = maxC > 0 ? chroma / maxC : 0;
          const warmDiff = r - b;

          totalPx++;
          const inMid = dist >= innerRad;
          if (inMid) midPx++;

          // 黑子像素：低亮度且中性无明显偏色
          const isBlack = l < 96 && chroma < 40 && Math.abs(warmDiff) < 30;
          // 白子像素：高亮度且中性无暖黄/红粉偏色（排除光亮可落子格、宝箱、粉色小人）
          const isWhite = l > 120 && sat < 0.20 && Math.abs(warmDiff) < 28;

          if (isBlack) {
            blackPx++;
            if (inMid) midBlackPx++;
          } else if (isWhite) {
            whitePx++;
            if (inMid) midWhitePx++;
          } else if (isWarmBoardPixel(r, g, b)) {
            warmPx++;
          }
        }
      }

      if (totalPx === 0 || midPx === 0) continue;
      const blackRatio = blackPx / totalPx;
      const whiteRatio = whitePx / totalPx;
      const warmRatio = warmPx / totalPx;
      const midBlackRatio = midBlackPx / midPx;
      const midWhiteRatio = midWhitePx / midPx;

      boardCoverageSum += blackRatio + whiteRatio + warmRatio;

      // 必须中环也有高比例且无反向杂色，防止文字、人物立绘或地图噪点误判为棋子
      if (blackRatio >= 0.38 && midBlackRatio >= 0.32 && whiteRatio < 0.14) {
        board[row * 8 + col] = 2;
      } else if (whiteRatio >= 0.38 && midWhiteRatio >= 0.32 && blackRatio < 0.14) {
        board[row * 8 + col] = 1;
      } else {
        emptyCount++;
        if (warmRatio >= 0.30) {
          warmEmptyCount++;
        }
      }
    }
  }

  const avgCoverage = boardCoverageSum / 64;
  const emptyWarmOk = emptyCount < 4 || warmEmptyCount / emptyCount >= 0.55;
  const visuallyValid = emptyWarmOk && avgCoverage >= 0.45;
  return { board, visuallyValid };
}

function isValidBoard(board: BoardState): boolean {
  // 中心 4 格（D4/E4/D5/E5）必须全部非空
  const centers = [3 * 8 + 3, 3 * 8 + 4, 4 * 8 + 3, 4 * 8 + 4];
  if (centers.some((idx) => board[idx] === 0)) return false;

  let white = 0;
  let black = 0;
  for (const v of board) {
    if (v === 1) white++;
    else if (v === 2) black++;
  }
  if (white < 1 || black < 1) return false;

  // 黑白棋连通性不变式：所有棋子必须从中心 4 格 8-连通可达（至多容忍 1 格因光标/图标遮挡断开）
  const visited = new Uint8Array(64);
  const queue: number[] = [...centers];
  for (const idx of centers) visited[idx] = 1;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const r = Math.floor(cur / 8);
    const c = cur % 8;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
        const nIdx = nr * 8 + nc;
        if (!visited[nIdx] && board[nIdx] !== 0) {
          visited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }
  }

  const totalStones = white + black;
  let disconnected = 0;
  for (let i = 0; i < 64; i++) {
    if (board[i] !== 0 && !visited[i]) disconnected++;
  }
  return totalStones <= 12 ? disconnected === 0 : disconnected <= 1;
}

const HUD_MAP_KEYWORDS: readonly [MapId, readonly string[]][] = [
  ["csjw", ["长寿郊外", "长寿郊", "寿郊", "郊外"]],
  ["cs", ["长寿村", "长寿"]],
  ["xl", ["西梁女国", "西梁", "女国"]],
  ["bx", ["宝象国", "宝象", "象国"]],
  ["zz", ["朱紫国", "朱紫", "紫国"]],
  ["al", ["傲来国", "傲来", "来国"]],
  ["hgs", ["花果山", "花果", "果山"]],
  ["dhw", ["东海湾", "东海", "海湾"]],
  ["gj", ["大唐国境", "唐国", "国境"]],
  ["jw", ["大唐境外", "唐境", "境外"]],
  ["jnyw", ["江南野外", "江南", "南野"]],
  ["jy", ["建邺城", "建邺", "邺城"]],
];

/**
 * 解析 Windows OCR 返回的左上角 HUD 文本（如 `戌 时 11:25:19 长寿村[31,24]`），
 * 提取地图名与 [X, Y] 坐标（支持仅识别出部分地图关键字如「傲来」时补全完整地图名）。
 */
export function parseHudOcrText(rawText: string): HudLocation | null {
  const cleaned = rawText
    .replace(/\s+/g, "")
    .replace(/[，、]/g, ",")
    .replace(/[【〔]/g, "[")
    .replace(/[】〕]/g, "]");
  if (!cleaned) return null;

  for (const [mapId, keys] of HUD_MAP_KEYWORDS) {
    for (const kw of keys) {
      const idx = cleaned.indexOf(kw);
      if (idx === -1) continue;
      const tail = cleaned.slice(idx + kw.length);
      const m = tail.match(/\[?(\d{1,3}),(\d{1,3})\]?/);
      const mapDef = MAP_DEFS[mapId];
      const rawX = m ? Number(m[1]) : undefined;
      const rawY = m ? Number(m[2]) : undefined;
      const validX = rawX !== undefined && rawX >= 0 && rawX <= mapDef.width ? rawX : undefined;
      const validY = rawY !== undefined && rawY >= 0 && rawY <= mapDef.height ? rawY : undefined;
      return { mapId, x: validX, y: validY };
    }
  }
  return null;
}

/**
 * 裁剪截图左上角游戏 HUD 区域（`地图名[X, Y]`），放大 3 倍输出 PNG Base64 供 OCR 识别。
 * @param useFrameTopLeft 为 true 时（单游戏窗口 / OBS 采集源）直接裁剪画面绝对左上角，避免玩家拖动棋盘弹窗导致偏移。
 */
export function extractHudCropBase64(
  srcCanvas: HTMLCanvasElement,
  imgW: number,
  imgH: number,
  boardRect: BoardRect,
  useFrameTopLeft = false,
): string | null {
  const estLeft = useFrameTopLeft
    ? 0
    : Math.max(0, Math.round(boardRect.x - boardRect.w * 0.92));
  const estTop = useFrameTopLeft
    ? 0
    : Math.max(0, Math.round(boardRect.y - boardRect.h * 0.36));
  const estWinW = useFrameTopLeft ? imgW : boardRect.w / 0.46;
  const estWinH = useFrameTopLeft ? imgH : boardRect.h / 0.62;

  const cropW = Math.min(imgW - estLeft, Math.max(160, Math.round(estWinW * 0.30)));
  const cropH = Math.min(imgH - estTop, Math.max(70, Math.round(estWinH * 0.16)));
  if (cropW < 90 || cropH < 40) return null;

  const scale = 3;
  const outCanvas = document.createElement("canvas");
  outCanvas.width = cropW * scale;
  outCanvas.height = cropH * scale;
  const ctx = outCanvas.getContext("2d");
  if (!ctx || typeof outCanvas.toDataURL !== "function") return null;

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(srcCanvas, estLeft, estTop, cropW, cropH, 0, 0, outCanvas.width, outCanvas.height);
  const dataUrl = outCanvas.toDataURL("image/png");
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : null;
}

function downsampleRoi(
  data: Uint8ClampedArray,
  imgW: number,
  roiX: number,
  roiY: number,
  roiW: number,
  roiH: number,
  targetW: number,
  targetH: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(targetW * targetH * 4);
  const scaleX = roiW / targetW;
  const scaleY = roiH / targetH;
  for (let ty = 0; ty < targetH; ty++) {
    const sy = Math.min(roiY + roiH - 1, roiY + Math.floor((ty + 0.5) * scaleY));
    for (let tx = 0; tx < targetW; tx++) {
      const sx = Math.min(roiX + roiW - 1, roiX + Math.floor((tx + 0.5) * scaleX));
      const srcIdx = (sy * imgW + sx) * 4;
      const dstIdx = (ty * targetW + tx) * 4;
      out[dstIdx] = data[srcIdx];
      out[dstIdx + 1] = data[srcIdx + 1];
      out[dstIdx + 2] = data[srcIdx + 2];
      out[dstIdx + 3] = data[srcIdx + 3];
    }
  }
  return out;
}

/**
 * 从完整 ImageData 中识别善恶棋盘 64 格状态。
 * 若传入有效的 boardRect（手动框选区域），则仅在框选区域内定位与分类，并从完整原图反推左上角 HUD 坐标区域。
 */
export function recognizeBoardFromImageData(
  imgData: ImageData,
  opts?: RecognizeBoardOptions,
): VisionResult {
  const { width: imgW, height: imgH, data } = imgData;
  if (imgW < 200 || imgH < 200) {
    return { found: false, board: null, rect: null, confidence: 0, reason: "图片尺寸过小" };
  }

  let srcCanvas = opts?.sourceCanvas ?? null;
  if (!opts?.skipHudCrop && typeof document !== "undefined" && (!srcCanvas || srcCanvas.width !== imgW || srcCanvas.height !== imgH)) {
    srcCanvas = document.createElement("canvas");
    srcCanvas.width = imgW;
    srcCanvas.height = imgH;
    const srcCtx = srcCanvas.getContext("2d");
    if (srcCtx) {
      srcCtx.putImageData(imgData, 0, 0);
    } else {
      srcCanvas = null;
    }
  }

  const lockedCrop = isValidBoardCropRect(opts?.boardRect) ? opts.boardRect : null;
  const roiX = lockedCrop ? Math.max(0, Math.floor(imgW * lockedCrop.x)) : 0;
  const roiY = lockedCrop ? Math.max(0, Math.floor(imgH * lockedCrop.y)) : 0;
  const roiW = lockedCrop ? Math.max(80, Math.min(imgW - roiX, Math.round(imgW * lockedCrop.w))) : imgW;
  const roiH = lockedCrop ? Math.max(80, Math.min(imgH - roiY, Math.round(imgH * lockedCrop.h))) : imgH;

  const buildResult = (usedRect: BoardRect, board: BoardState, confidence: number): VisionResult => {
    const legal = getLegalMoves(board, 1);
    const hasEmpty = board.some((c) => c === 0);
    const hudCropBase64 =
      opts?.skipHudCrop || !srcCanvas ? null : extractHudCropBase64(srcCanvas, imgW, imgH, usedRect);
    return {
      found: true,
      board,
      rect: usedRect,
      confidence,
      hudCropBase64,
      reason: hasEmpty && legal.length === 0 ? "当前白子暂无合法落点（可能轮到黑子或局部被遮挡，可点击棋盘修正）" : undefined,
    };
  };

  if (lockedCrop) {
    // 1) 紧框优先：直接在框选矩形居中正方形内精定位 9×9 网格线，必须通过网格质量与视觉底色双重校验
    const side = Math.min(roiW, roiH);
    const directRect: BoardRect = {
      x: roiX + Math.round((roiW - side) / 2),
      y: roiY + Math.round((roiH - side) / 2),
      w: side,
      h: side,
    };
    const refinedDirect = refineGridRect(data, imgW, imgH, directRect, true);
    if (refinedDirect) {
      const classified = classify64Cells(data, imgW, imgH, refinedDirect);
      if (classified.visuallyValid && isValidBoard(classified.board)) {
        return buildResult(refinedDirect, classified.board, 0.92);
      }
    }
  }

  // 下采样到宽约 480px 做快速粗定位（仅处理 ROI）
  const targetW = Math.min(roiW, 480);
  const scale = roiW / targetW;
  const targetH = Math.max(80, Math.round(roiH / scale));
  const downData = downsampleRoi(data, imgW, roiX, roiY, roiW, roiH, targetW, targetH);

  const tryMatch = (candidates: CandidateBox[], isLocked: boolean): VisionResult | null => {
    for (const cand of candidates) {
      const roughRect: BoardRect = {
        x: roiX + Math.round(cand.x * scale),
        y: roiY + Math.round(cand.y * scale),
        w: Math.round(cand.s * scale),
        h: Math.round(cand.s * scale),
      };
      const refined = refineGridRect(data, imgW, imgH, roughRect, false);
      if (!refined) continue;
      const classified = classify64Cells(data, imgW, imgH, refined);
      if (!classified.visuallyValid || !isValidBoard(classified.board)) continue;
      // 锁定框选区时已通过用户约束，避免小窗口无左面板打分偏低被实时过滤误丢
      const conf = isLocked ? Math.max(0.8, Math.min(1, cand.score / 120)) : Math.min(1, cand.score / 120);
      return buildResult(refined, classified.board, conf);
    }
    return null;
  };

  if (lockedCrop) {
    const roiCandidates = locateBoardCandidates(downData, targetW, targetH, true);
    const hitRoi = tryMatch(roiCandidates, true);
    if (hitRoi) return hitRoi;
    return {
      found: false,
      board: null,
      rect: null,
      confidence: 0,
      reason: "在框选区域内未检测到合法的 8×8 善恶棋盘",
    };
  }

  // 未锁定时：第一优先带左侧深藏青面板约束；若未命中，启用无左面板兜底
  const primary = locateBoardCandidates(downData, targetW, targetH, false);
  const hitPrimary = tryMatch(primary, false);
  if (hitPrimary) return hitPrimary;

  const fallback = locateBoardCandidates(downData, targetW, targetH, true);
  const hitFallback = tryMatch(fallback, false);
  if (hitFallback) return hitFallback;

  return {
    found: false,
    board: null,
    rect: null,
    confidence: 0,
    reason: "未检测到善恶棋盘",
  };
}

/**
 * 从图片 Blob / DataURL / ObjectURL 解码并识别善恶棋盘。
 */
export async function recognizeBoardFromSource(
  source: Blob | string,
  opts?: RecognizeBoardOptions,
): Promise<VisionResult> {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { found: false, board: null, rect: null, confidence: 0, reason: "Canvas 初始化失败" };
    ctx.drawImage(img, 0, 0);
    return recognizeBoardFromImageData(ctx.getImageData(0, 0, canvas.width, canvas.height), opts);
  } finally {
    if (typeof source !== "string") URL.revokeObjectURL(url);
  }
}
