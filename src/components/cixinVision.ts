import { MAP_DEFS, type MapId } from "./cixinData";
import { getLegalMoves, type BoardState, type CellOwner } from "./cixinEngine";

export interface BoardRect {
  x: number;
  y: number;
  w: number;
  h: number;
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
  hudLocation?: HudLocation | null;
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
  const minS = Math.max(40, Math.round(minDim * 0.18));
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
        // 残局棋子占满大半棋盘时，暖底色占比可降至 ~0.18，结合中性棋子总占比需足够高
        if (warmRatio < 0.15 || warmRatio + neutralRatio < 0.52) continue;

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
            (warmRatio * 1.15 + neutralRatio * 0.85) * s +
            (115 - leftLum) * 0.35 +
            Math.min(35, leftBlueBias + 12) * 0.4;
          candidates.push({ x, y, s, score });
        } else {
          // 贴边自定义裁剪兜底：同样按尺寸加权避免局部子块压过整盘
          candidates.push({ x, y, s, score: (warmRatio * 1.15 + neutralRatio * 0.85) * s });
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

/**
 * 在原图分辨率下通过 9×9 网格线暗线投影精确定位 8×8 棋盘内框。
 */
function refineGridRect(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  cand: BoardRect,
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

  const findBest9Lines = (proj: Float32Array, len: number, minSpan: number, maxSpan: number) => {
    let bestScore = -1;
    let bestStart = 0;
    let bestSpan = minSpan;

    for (let span = minSpan; span <= maxSpan; span += 2) {
      const maxStart = len - span - 1;
      for (let start = 2; start <= maxStart; start += 2) {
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

  const minBw = Math.round(cand.w * 0.78);
  const maxBw = Math.min(rw - 4, Math.round(cand.w * 1.06));
  const bestX = findBest9Lines(vert, rw, minBw, maxBw);

  const minBh = Math.round(bestX.span * 0.94);
  const maxBh = Math.min(rh - 4, Math.round(bestX.span * 1.06));
  const bestY = findBest9Lines(horiz, rh, minBh, maxBh);

  if (bestX.score <= 0 || bestY.score <= 0) return null;

  return {
    x: rx0 + bestX.start,
    y: ry0 + bestY.start,
    w: bestX.span,
    h: bestY.span,
  };
}

/**
 * 抗干扰 64 格分类：内核 + 中环低饱和度像素投票，过滤光亮可落子格、宝箱、粉色图标与「投票 1票」文字。
 */
function classify64Cells(
  data: Uint8ClampedArray,
  imgW: number,
  rect: BoardRect,
): BoardState {
  const board: BoardState = new Array<CellOwner>(64).fill(0);
  const cellW = rect.w / 8;
  const cellH = rect.h / 8;
  const rad = Math.min(cellW, cellH) * 0.34;
  const innerRad = rad * 0.48;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const mx = rect.x + (col + 0.5) * cellW;
      const my = rect.y + (row + 0.5) * cellH;
      const xStart = Math.max(0, Math.floor(mx - rad));
      const xEnd = Math.min(imgW - 1, Math.ceil(mx + rad));
      const yStart = Math.max(0, Math.floor(my - rad));
      const yEnd = Math.ceil(my + rad);

      let totalPx = 0;
      let blackPx = 0;
      let whitePx = 0;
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
          }
        }
      }

      if (totalPx === 0 || midPx === 0) continue;
      const blackRatio = blackPx / totalPx;
      const whiteRatio = whitePx / totalPx;
      const midBlackRatio = midBlackPx / midPx;
      const midWhiteRatio = midWhitePx / midPx;

      // 必须中环也有高比例，防止中心「投票 1票」黑色小字误判为黑子
      if (blackRatio >= 0.38 && midBlackRatio >= 0.32) {
        board[row * 8 + col] = 2;
      } else if (whiteRatio >= 0.38 && midWhiteRatio >= 0.32) {
        board[row * 8 + col] = 1;
      }
    }
  }
  return board;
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
  return white >= 1 && black >= 1;
}

const HUD_MAP_IDS: readonly MapId[] = [
  "cs",
  "csjw",
  "xl",
  "bx",
  "zz",
  "al",
  "hgs",
  "dhw",
  "gj",
  "jw",
  "jnyw",
  "jy",
];

interface TextTemplate {
  key: string;
  w: number;
  h: number;
  bits: Uint8Array;
}

const templateCache = new Map<string, TextTemplate>();

function renderTextTemplate(text: string, fontSize: number): TextTemplate {
  const cacheKey = `${fontSize}:${text}`;
  const cached = templateCache.get(cacheKey);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  const w = Math.max(16, Math.ceil(text.length * fontSize * 1.2) + 8);
  const h = Math.ceil(fontSize * 1.6) + 4;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#ffffff";
  ctx.font = `${fontSize}px SimSun, "NSimSun", "Songti SC", serif`;
  ctx.textBaseline = "top";
  ctx.fillText(text, 2, 2);

  const img = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (img[(y * w + x) * 4] >= 90) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    const empty: TextTemplate = { key: text, w: 1, h: 1, bits: new Uint8Array(1) };
    templateCache.set(cacheKey, empty);
    return empty;
  }

  const tw = maxX - minX + 1;
  const th = maxY - minY + 1;
  const bits = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      bits[y * tw + x] = img[((minY + y) * w + (minX + x)) * 4] >= 90 ? 1 : 0;
    }
  }
  const tpl: TextTemplate = { key: text, w: tw, h: th, bits };
  templateCache.set(cacheKey, tpl);
  return tpl;
}

function matchTemplateIoU(
  bin: Uint8Array,
  bw: number,
  bh: number,
  ox: number,
  oy: number,
  tpl: TextTemplate,
): number {
  if (ox < 0 || oy < 0 || ox + tpl.w > bw || oy + tpl.h > bh) return 0;
  let inter = 0;
  let uni = 0;
  for (let y = 0; y < tpl.h; y++) {
    const bRow = (oy + y) * bw + ox;
    const tRow = y * tpl.w;
    for (let x = 0; x < tpl.w; x++) {
      const a = bin[bRow + x];
      const b = tpl.bits[tRow + x];
      if (a | b) {
        uni++;
        if (a & b) inter++;
      }
    }
  }
  return uni > 0 ? inter / uni : 0;
}

function parseDigitsFromBinary(
  bin: Uint8Array,
  bw: number,
  bh: number,
  startX: number,
  rowY0: number,
  rowY1: number,
  fontSize: number,
): { x?: number; y?: number } {
  const digitTpls = Array.from({ length: 10 }, (_, d) => renderTextTemplate(String(d), fontSize));
  const rowH = rowY1 - rowY0 + 1;
  if (rowH <= 4 || startX >= bw) return {};

  // 垂直投影切分字符连通块
  const colHasPx = new Uint8Array(bw);
  for (let x = startX; x < bw; x++) {
    for (let y = rowY0; y <= rowY1; y++) {
      if (bin[y * bw + x]) {
        colHasPx[x] = 1;
        break;
      }
    }
  }

  const chars: { x0: number; x1: number; y0: number; y1: number; text: string }[] = [];
  let x = startX;
  while (x < bw) {
    if (!colHasPx[x]) {
      x++;
      continue;
    }
    const x0 = x;
    while (x < bw && colHasPx[x]) x++;
    const x1 = x - 1;
    const cw = x1 - x0 + 1;
    if (cw > fontSize * 1.1) continue;

    let cy0 = rowY1;
    let cy1 = rowY0;
    for (let py = rowY0; py <= rowY1; py++) {
      for (let px = x0; px <= x1; px++) {
        if (bin[py * bw + px]) {
          if (py < cy0) cy0 = py;
          if (py > cy1) cy1 = py;
        }
      }
    }
    const ch = cy1 - cy0 + 1;
    if (ch < Math.max(5, fontSize * 0.45)) {
      chars.push({ x0, x1, y0: cy0, y1: cy1, text: "," });
      continue;
    }

    let bestDigit = "";
    let bestScore = 0.36;
    for (const tpl of digitTpls) {
      if (Math.abs(tpl.h - ch) > 3 || Math.abs(tpl.w - cw) > 3) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const sc = matchTemplateIoU(bin, bw, bh, x0 + dx, cy0 + dy, tpl);
          if (sc > bestScore) {
            bestScore = sc;
            bestDigit = tpl.key;
          }
        }
      }
    }
    if (bestDigit) {
      chars.push({ x0, x1, y0: cy0, y1: cy1, text: bestDigit });
    } else if (cw <= 4 && ch >= fontSize * 0.7) {
      chars.push({ x0, x1, y0: cy0, y1: cy1, text: "|" });
    }
  }

  const joined = chars.map((c) => c.text).join("");
  const m = joined.match(/(\d{1,3})[,|]+(\d{1,3})/);
  if (!m) return {};
  return { x: Number(m[1]), y: Number(m[2]) };
}

/**
 * 尝试从截图左上角游戏 HUD（`地图名[X, Y]`）识别当前所在地图与坐标。
 * 仅在匹配度高于阈值时返回，未截到左上角或分辨率过糊时返回 null，交由棋盘差值反推兜底。
 */
function recognizeTopLeftHudLocation(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  boardRect: BoardRect,
): HudLocation | null {
  // 根据棋盘尺寸推算游戏窗口左上角大概位置（兼容竖屏黑边截图与常规窗口截图）
  const estWinW = boardRect.w / 0.46;
  const estWinH = boardRect.h / 0.62;
  const estLeft = Math.max(0, Math.round(boardRect.x - boardRect.w * 0.92));
  const estTop = Math.max(0, Math.round(boardRect.y - boardRect.h * 0.28));

  const cropW = Math.min(imgW - estLeft, Math.max(160, Math.round(estWinW * 0.30)));
  const cropH = Math.min(imgH - estTop, Math.max(70, Math.round(estWinH * 0.16)));
  if (cropW < 90 || cropH < 40) return null;

  // 提取高对比度浅色文字像素（深色 HUD 底板上的白色宋体字）
  const bin = new Uint8Array(cropW * cropH);
  for (let y = 0; y < cropH; y++) {
    for (let x = 0; x < cropW; x++) {
      const i = ((estTop + y) * imgW + (estLeft + x)) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (l > 160 && maxC - minC < 65) {
        bin[y * cropW + x] = 1;
      }
    }
  }

  // 水平投影找出第 2 行文字带（第 1 行为时辰/时间，第 2 行为 地图名[X,Y]）
  const rowCounts = new Int32Array(cropH);
  for (let y = 0; y < cropH; y++) {
    let c = 0;
    for (let x = 0; x < cropW; x++) c += bin[y * cropW + x];
    rowCounts[y] = c;
  }

  const bands: { y0: number; y1: number }[] = [];
  let y = 0;
  while (y < cropH) {
    if (rowCounts[y] < 6) {
      y++;
      continue;
    }
    const y0 = y;
    while (y < cropH && rowCounts[y] >= 4) y++;
    const y1 = y - 1;
    if (y1 - y0 + 1 >= 7 && y1 - y0 + 1 <= 24) {
      bands.push({ y0, y1 });
    }
  }
  if (bands.length === 0) return null;

  // 优先扫描第 2 行及第 1~3 行
  const candidateBands = bands.slice(0, 3);
  const fontSizes = [11, 12, 13, 14];

  let bestHit: { mapId: MapId; score: number; endX: number; band: { y0: number; y1: number }; fontSize: number } | null =
    null;

  for (const band of candidateBands) {
    const bandH = band.y1 - band.y0 + 1;
    for (const fs of fontSizes) {
      if (Math.abs(fs - bandH) > 4) continue;
      for (const mapId of HUD_MAP_IDS) {
        const name = MAP_DEFS[mapId].name;
        const tpl = renderTextTemplate(name, fs);
        const searchMaxX = Math.min(cropW - tpl.w, Math.round(cropW * 0.45));
        const searchMaxY = Math.min(cropH - tpl.h, band.y1);
        for (let oy = Math.max(0, band.y0 - 2); oy <= searchMaxY; oy++) {
          for (let ox = 2; ox <= searchMaxX; ox++) {
            const sc = matchTemplateIoU(bin, cropW, cropH, ox, oy, tpl);
            if (sc >= 0.48 && (!bestHit || sc > bestHit.score)) {
              bestHit = { mapId, score: sc, endX: ox + tpl.w, band, fontSize: fs };
            }
          }
        }
      }
    }
  }

  if (!bestHit) return null;

  const coords = parseDigitsFromBinary(
    bin,
    cropW,
    cropH,
    bestHit.endX,
    Math.max(0, bestHit.band.y0 - 1),
    Math.min(cropH - 1, bestHit.band.y1 + 1),
    bestHit.fontSize,
  );
  const mapDef = MAP_DEFS[bestHit.mapId];
  const validX = coords.x !== undefined && coords.x >= 0 && coords.x <= mapDef.width ? coords.x : undefined;
  const validY = coords.y !== undefined && coords.y >= 0 && coords.y <= mapDef.height ? coords.y : undefined;

  return {
    mapId: bestHit.mapId,
    x: validX,
    y: validY,
  };
}

/**
 * 从完整 ImageData 中识别善恶棋盘 64 格状态。
 */
export function recognizeBoardFromImageData(imgData: ImageData): VisionResult {
  const { width: imgW, height: imgH, data } = imgData;
  if (imgW < 200 || imgH < 200) {
    return { found: false, board: null, rect: null, confidence: 0, reason: "图片尺寸过小" };
  }

  // 下采样到宽约 480px 做快速粗定位
  const targetW = Math.min(imgW, 480);
  const scale = imgW / targetW;
  const targetH = Math.max(100, Math.round(imgH / scale));
  const downCanvas = document.createElement("canvas");
  downCanvas.width = targetW;
  downCanvas.height = targetH;
  const downCtx = downCanvas.getContext("2d");
  if (!downCtx) {
    return { found: false, board: null, rect: null, confidence: 0, reason: "Canvas 初始化失败" };
  }

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = imgW;
  srcCanvas.height = imgH;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) {
    return { found: false, board: null, rect: null, confidence: 0, reason: "Canvas 初始化失败" };
  }
  srcCtx.putImageData(imgData, 0, 0);
  downCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);
  const downData = downCtx.getImageData(0, 0, targetW, targetH).data;

  // 第一优先：带左侧深藏青面板约束；若未命中（如仅裁剪棋盘本体），启用无左面板兜底
  const primary = locateBoardCandidates(downData, targetW, targetH, false);
  const tryMatch = (candidates: CandidateBox[]): VisionResult | null => {
    for (const cand of candidates) {
      const roughRect: BoardRect = {
        x: Math.round(cand.x * scale),
        y: Math.round(cand.y * scale),
        w: Math.round(cand.s * scale),
        h: Math.round(cand.s * scale),
      };
      const refined = refineGridRect(data, imgW, imgH, roughRect) ?? roughRect;
      const board = classify64Cells(data, imgW, refined);
      if (!isValidBoard(board)) continue;

      const legal = getLegalMoves(board, 1);
      const hasEmpty = board.some((c) => c === 0);
      const hudLocation = recognizeTopLeftHudLocation(data, imgW, imgH, refined);
      return {
        found: true,
        board,
        rect: refined,
        confidence: Math.min(1, cand.score / 120),
        hudLocation,
        reason: hasEmpty && legal.length === 0 ? "当前白子暂无合法落点（可能轮到黑子或局部被遮挡，可点击棋盘修正）" : undefined,
      };
    }
    return null;
  };

  const hitPrimary = tryMatch(primary);
  if (hitPrimary) return hitPrimary;

  const fallback = locateBoardCandidates(downData, targetW, targetH, true);
  const hitFallback = tryMatch(fallback);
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
export async function recognizeBoardFromSource(source: Blob | string): Promise<VisionResult> {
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
    return recognizeBoardFromImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
  } finally {
    if (typeof source !== "string") URL.revokeObjectURL(url);
  }
}
