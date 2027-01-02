import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && !specifier.endsWith(".mjs")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { createInitialBoard } = await import("../src/components/cixinEngine.ts");
const { recognizeBoardFromImageData } = await import("../src/components/cixinVision.ts");

function makeImage(w, h, fillRgba) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fillRgba(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width: w, height: h, data };
}

function drawRect(img, x0, y0, w, h, r, g, b) {
  const xStart = Math.max(0, Math.round(x0));
  const yStart = Math.max(0, Math.round(y0));
  const xEnd = Math.min(img.width, Math.round(x0 + w));
  const yEnd = Math.min(img.height, Math.round(y0 + h));
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const i = (y * img.width + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
}

function drawCircle(img, cx, cy, rad, r, g, b) {
  const xStart = Math.max(0, Math.floor(cx - rad));
  const xEnd = Math.min(img.width - 1, Math.ceil(cx + rad));
  const yStart = Math.max(0, Math.floor(cy - rad));
  const yEnd = Math.min(img.height - 1, Math.ceil(cy + rad));
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      if (Math.hypot(x - cx, y - cy) <= rad) {
        const i = (y * img.width + x) * 4;
        img.data[i] = r;
        img.data[i + 1] = g;
        img.data[i + 2] = b;
        img.data[i + 3] = 255;
      }
    }
  }
}

function renderSyntheticScene({
  imgW = 800,
  imgH = 600,
  boardX = 360,
  boardY = 120,
  boardSize = 320,
  board,
  withLeftPanel = true,
  withOverlays = false,
}) {
  // 模拟游戏地图底色（偏绿/灰）
  const img = makeImage(imgW, imgH, (x, y) => [70 + ((x + y) % 15), 110 + (y % 20), 65, 255]);

  if (withLeftPanel) {
    // 左侧深藏青说明面板
    drawRect(img, boardX - boardSize * 0.48, boardY - 12, boardSize * 0.42, boardSize + 24, 24, 42, 72);
  }
  // 木质外框
  drawRect(img, boardX - 10, boardY - 10, boardSize + 20, boardSize + 20, 128, 92, 52);
  // 暖沙黄棋盘底色
  drawRect(img, boardX, boardY, boardSize, boardSize, 196, 160, 102);

  const cell = boardSize / 8;
  if (withOverlays) {
    // 模拟可落子金光、宝箱、粉色图标干扰
    drawRect(img, boardX + cell * 2 + 4, boardY + cell * 3 + 4, cell - 8, cell - 8, 226, 194, 108);
    drawRect(img, boardX + cell * 1 + 8, boardY + cell * 1 + 8, cell - 16, cell - 16, 215, 115, 145);
  }

  // 9×9 深棕网格线
  for (let k = 0; k <= 8; k++) {
    const px = Math.round(boardX + k * cell);
    const py = Math.round(boardY + k * cell);
    drawRect(img, px - 1, boardY, 2, boardSize, 92, 64, 34);
    drawRect(img, boardX, py - 1, boardSize, 2, 92, 64, 34);
  }

  // 绘制棋子
  const stoneRad = cell * 0.36;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const owner = board[r * 8 + c];
      if (owner === 0) continue;
      const cx = boardX + (c + 0.5) * cell;
      const cy = boardY + (r + 0.5) * cell;
      if (owner === 1) {
        drawCircle(img, cx, cy, stoneRad, 238, 238, 236);
      } else {
        drawCircle(img, cx, cy, stoneRad, 38, 40, 44);
      }
    }
  }
  return img;
}

test("auto-detects initial board with left panel and overlay noise", () => {
  const board = createInitialBoard();
  const img = renderSyntheticScene({ board, withLeftPanel: true, withOverlays: true });
  const res = recognizeBoardFromImageData(img, { skipHudCrop: true });
  assert.equal(res.found, true);
  assert.deepEqual(res.board, board);
});

test("detects tight box-selected board and late-game dense board", () => {
  const board = createInitialBoard();
  // 构造一个 52 子的残局棋盘（全部与中心连通）
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 8; c++) {
      if (r === 6 && c >= 4) continue;
      board[r * 8 + c] = (r + c) % 2 === 0 ? 1 : 2;
    }
  }
  const img = renderSyntheticScene({
    boardX: 360,
    boardY: 120,
    boardSize: 320,
    board,
    withLeftPanel: false,
  });
  const res = recognizeBoardFromImageData(img, {
    skipHudCrop: true,
    boardRect: { x: 356 / 800, y: 116 / 600, w: 328 / 800, h: 328 / 600 },
  });
  assert.equal(res.found, true);
  assert.deepEqual(res.board, board);
});

test("rejects closed board: warm sand map + dark/white clutter inside lockedCrop", () => {
  // 模拟关闭棋盘后，框选区域内是朱紫国/长寿郊外暖沙地面 + 人物黑影/白衣，绝不能误判为棋盘
  const img = makeImage(800, 600, (x, y) => {
    const wave = ((x * 7 + y * 13) % 25) - 12;
    return [185 + wave, 148 + wave, 92 + Math.floor(wave / 2), 255];
  });
  // 在中心附近放一些黑色/白色杂块（模拟 NPC、角色衣服、石头、UI）
  drawCircle(img, 500, 260, 18, 240, 240, 240);
  drawCircle(img, 540, 260, 18, 30, 32, 35);
  drawCircle(img, 500, 300, 18, 30, 32, 35);
  drawCircle(img, 540, 300, 18, 240, 240, 240);
  // 再加个深蓝框在左边，模拟普通 NPC 对话框或技能栏
  drawRect(img, 200, 120, 130, 320, 24, 42, 72);

  // 1) 无框选自动识别
  const autoRes = recognizeBoardFromImageData(img, { skipHudCrop: true });
  assert.equal(autoRes.found, false);

  // 2) 锁定框选区域识别（之前最容易在关掉棋盘后乱跳的场景）
  const lockedRes = recognizeBoardFromImageData(img, {
    skipHudCrop: true,
    boardRect: { x: 360 / 800, y: 120 / 600, w: 320 / 800, h: 320 / 600 },
  });
  assert.equal(lockedRes.found, false);
});

test("rejects closed board: grass, water, battle UI and noisy textures", () => {
  const img = makeImage(800, 600, (x, y) => {
    if (y < 280) return [55 + (x % 30), 125 + (y % 20), 65, 255]; // 草地
    return [45, 85 + (x % 20), 145 + (y % 25), 255]; // 水面/战斗背景
  });
  // 中心放几个白黑块
  drawRect(img, 480, 240, 40, 40, 235, 235, 235);
  drawRect(img, 520, 240, 40, 40, 35, 35, 35);
  drawRect(img, 480, 280, 40, 40, 35, 35, 35);
  drawRect(img, 520, 280, 40, 40, 235, 235, 235);

  assert.equal(recognizeBoardFromImageData(img, { skipHudCrop: true }).found, false);
  assert.equal(
    recognizeBoardFromImageData(img, {
      skipHudCrop: true,
      boardRect: { x: 360 / 800, y: 120 / 600, w: 320 / 800, h: 320 / 600 },
    }).found,
    false,
  );
});

test("rejects board with disconnected outlier stones", () => {
  const board = createInitialBoard();
  // 在角落放孤立棋子，违反黑白棋连通性不变式
  board[0] = 1;
  board[63] = 2;
  const img = renderSyntheticScene({ board, withLeftPanel: true });
  const res = recognizeBoardFromImageData(img, { skipHudCrop: true });
  assert.equal(res.found, false);
});
