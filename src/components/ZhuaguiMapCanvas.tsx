import { useEffect, useRef } from "react";
import { MAP_IMAGES } from "./cixinMaps";
import bjlzImg from "../assets/maps/bjlz.jpg";
import bydImg from "../assets/maps/byd.jpg";
import dm3Img from "../assets/maps/dm3.jpg";
import hd1Img from "../assets/maps/hd1.jpg";
import necImg from "../assets/maps/nec.jpg";
import nwsjImg from "../assets/maps/nwsj.jpg";
import qlsImg from "../assets/maps/qls.jpg";
import ptImg from "../assets/maps/pt.png";
import tgImg from "../assets/maps/tg.jpg";
import wzgImg from "../assets/maps/wzg.png";
import wzsImg from "../assets/maps/wzs.jpg";
import { computeSearchBox, type ZhuaguiMapDef, type ZhuaguiMapId } from "./zhuaguiData";

const ZHUAGUI_MAP_IMAGES: Record<ZhuaguiMapId, string> = {
  ...MAP_IMAGES,
  bjlz: bjlzImg,
  byd: bydImg,
  dm3: dm3Img,
  hd1: hd1Img,
  nec: necImg,
  nwsj: nwsjImg,
  qls: qlsImg,
  pt: ptImg,
  wzg: wzgImg,
  wzs: wzsImg,
  tg: tgImg,
};

const imgCache = new Map<string, HTMLImageElement>();

export interface ZhuaguiMapCanvasProps {
  map: ZhuaguiMapDef;
  x: number;
  y: number;
  /** range = 初始坐标（±50 裁边范围框）；pin = 更新后的精确点位 */
  mode: "range" | "pin";
  /** compact = 悬浮窗无边框极简模式，地图撑满可用宽度，不留外轴白边 */
  compact?: boolean;
  /** 可选最大高度（启用等比 contain 缩放，绝不拉伸或压扁底图） */
  maxHeight?: number;
}

const PALETTE = {
  bgReal: "#e9dec0",
  bgGrid: "#ece2c6",
  grid: "rgba(104, 78, 48, 0.16)",
  gridReal: "rgba(255, 250, 232, 0.22)",
  axis: "#7a5b3c",
  frame: "#b8873a",
  rangeFill: "rgba(184, 50, 42, 0.22)",
  rangeStroke: "#b8322a",
  pin: "#b8322a",
  pinDark: "#7d1d15",
  pinHalo: "rgba(184, 50, 42, 0.28)",
  exit: "#2e7d4b",
  flag: "#a8741f",
  moon: "#3d6b99",
  labelBg: "rgba(255, 252, 246, 0.88)",
  labelBorder: "rgba(125, 29, 21, 0.42)",
  watermarkBg: "rgba(255, 252, 246, 0.68)",
};

function pickStep(maxVal: number): number {
  if (maxVal <= 120) return 30;
  if (maxVal <= 220) return 50;
  if (maxVal <= 380) return 80;
  return 120;
}

/**
 * 抓鬼真实比例宣纸地图画布。
 * - 严格按底图真实宽高比（naturalHeight / naturalWidth）绘制，禁止任何拉伸或压缩。
 * - 提供 maxHeight 时采用 contain 等比缩放居中显示，绝不畸变。
 * - compact 模式下取消外围坐标轴留白，让地图占满悬浮窗可用宽度。
 */
export function ZhuaguiMapCanvas({ map, x, y, mode, compact = false, maxHeight }: ZhuaguiMapCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const imgSrc = ZHUAGUI_MAP_IMAGES[map.id];
    let img = imgCache.get(imgSrc);
    if (!img) {
      img = new Image();
      img.src = imgSrc;
      imgCache.set(imgSrc, img);
    }

    const draw = () => {
      const availW = Math.max(120, Math.floor(wrap.clientWidth));
      const padL = compact ? 0 : 28;
      const padR = compact ? 0 : 8;
      const padT = compact ? 0 : 8;
      const padB = compact ? 0 : 20;

      const hasRealMap = img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
      const trueRatio = hasRealMap ? img.naturalHeight / img.naturalWidth : map.height / map.width;

      const maxInnerW = Math.max(80, availW - padL - padR);
      const maxInnerH = maxHeight !== undefined ? Math.max(60, maxHeight - padT - padB) : Infinity;

      // 浮窗模式下对极端长宽比地图（如大唐境外 640×120、碗子山 96×192）启用以点位为中心的等比局部视口裁剪
      const isElongatedWide = compact && trueRatio < 0.52;
      const isElongatedTall = compact && trueRatio > 1.75;
      const useViewportCrop = hasRealMap && (isElongatedWide || isElongatedTall);

      let cropMinX = 0;
      let cropMaxX = map.width;
      let cropMinY = 0;
      let cropMaxY = map.height;

      if (useViewportCrop) {
        // 目标视口保持接近 4:3（宽图）或 3:4（竖图），确保点位和周围地形清晰放大且比例严格不变
        const targetViewportRatio = isElongatedWide ? 0.62 : 1.15;
        let viewW = map.width;
        let viewH = map.height;
        if (isElongatedWide) {
          // 高度占满，按目标比例裁宽，但至少覆盖 ±55 以便看清周围地标和范围框
          viewH = map.height;
          const unitPerPixelY = viewH / img.naturalHeight;
          const unitPerPixelX = map.width / img.naturalWidth;
          const desiredPxW = Math.min(img.naturalWidth, Math.round(img.naturalHeight / targetViewportRatio));
          viewW = Math.max(Math.min(map.width, 130), Math.min(map.width, desiredPxW * unitPerPixelX));
          // 确保以 (x,y) 为中心，边缘自动贴边
          cropMinX = Math.max(0, Math.min(map.width - viewW, x - viewW / 2));
          cropMaxX = cropMinX + viewW;
          void unitPerPixelY;
        } else {
          // 竖图宽度占满，按目标比例裁高
          viewW = map.width;
          const unitPerPixelY = map.height / img.naturalHeight;
          const desiredPxH = Math.min(img.naturalHeight, Math.round(img.naturalWidth * targetViewportRatio));
          viewH = Math.max(Math.min(map.height, 130), Math.min(map.height, desiredPxH * unitPerPixelY));
          cropMinY = Math.max(0, Math.min(map.height - viewH, y - viewH / 2));
          cropMaxY = cropMinY + viewH;
        }
      }

      // 基于当前视口真实像素比例计算 innerW/innerH，严格等比绝不拉伸或压扁
      const srcFracW = (cropMaxX - cropMinX) / map.width;
      const srcFracH = (cropMaxY - cropMinY) / map.height;
      const viewRatio = hasRealMap
        ? (img.naturalHeight * srcFracH) / Math.max(1, img.naturalWidth * srcFracW)
        : (map.height * srcFracH) / Math.max(1, map.width * srcFracW);

      let innerW = maxInnerW;
      let innerH = innerW * viewRatio;
      if (innerH > maxInnerH) {
        innerH = maxInnerH;
        innerW = innerH / viewRatio;
      }
      innerW = Math.round(innerW);
      innerH = Math.round(innerH);

      const offsetX = compact ? 0 : padL + Math.floor((maxInnerW - innerW) / 2);
      const offsetY = padT;
      const cssW = compact ? innerW : availW;
      const cssH = innerH + padT + padB;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const spanX = Math.max(1, cropMaxX - cropMinX);
      const spanY = Math.max(1, cropMaxY - cropMinY);
      const toCanvas = (mx: number, my: number): [number, number] => {
        const cx = Math.max(0, Math.min(map.width, mx));
        const cy = Math.max(0, Math.min(map.height, my));
        return [
          offsetX + ((cx - cropMinX) / spanX) * innerW,
          offsetY + (1 - (cy - cropMinY) / spanY) * innerH,
        ];
      };

      ctx.fillStyle = hasRealMap ? PALETTE.bgReal : PALETTE.bgGrid;
      ctx.fillRect(offsetX, offsetY, innerW, innerH);

      ctx.save();
      ctx.beginPath();
      ctx.rect(offsetX, offsetY, innerW, innerH);
      ctx.clip();

      if (hasRealMap) {
        const sx = (cropMinX / map.width) * img.naturalWidth;
        const sy = ((map.height - cropMaxY) / map.height) * img.naturalHeight;
        const sw = srcFracW * img.naturalWidth;
        const sh = srcFracH * img.naturalHeight;
        ctx.drawImage(img, sx, sy, sw, sh, offsetX, offsetY, innerW, innerH);
      }

      // 网格线
      const stepX = pickStep(map.width);
      const stepY = pickStep(map.height);
      ctx.strokeStyle = hasRealMap ? PALETTE.gridReal : PALETTE.grid;
      ctx.lineWidth = 1;
      for (let gx = stepX; gx < map.width; gx += stepX) {
        const [px] = toCanvas(gx, 0);
        ctx.beginPath();
        ctx.moveTo(px, offsetY);
        ctx.lineTo(px, offsetY + innerH);
        ctx.stroke();
      }
      for (let gy = stepY; gy < map.height; gy += stepY) {
        const [, py] = toCanvas(0, gy);
        ctx.beginPath();
        ctx.moveTo(offsetX, py);
        ctx.lineTo(offsetX + innerW, py);
        ctx.stroke();
      }

      // 地标（主窗或无底图时绘制）
      if (!compact || !hasRealMap) {
        ctx.font = compact ? "9px sans-serif" : "10px sans-serif";
        ctx.textBaseline = "middle";
        for (const lm of map.landmarks) {
          const [lx, ly] = toCanvas(lm.x, lm.y);
          ctx.fillStyle = lm.kind === "moon" ? PALETTE.moon : lm.kind === "flag" ? PALETTE.flag : PALETTE.exit;
          ctx.beginPath();
          ctx.arc(lx, ly, compact ? 2.5 : 3.2, 0, Math.PI * 2);
          ctx.fill();
          if (!hasRealMap) {
            const tw = ctx.measureText(lm.name).width;
            const toRight = lx + 5 + tw < offsetX + innerW - 2;
            ctx.textAlign = toRight ? "left" : "right";
            ctx.fillStyle = "rgba(61, 37, 20, 0.85)";
            ctx.fillText(lm.name, toRight ? lx + 5 : lx - 5, ly);
          }
        }
      }

      // ±50 范围框 + 醒目中心坐标点标记
      const [px, py] = toCanvas(x, y);
      if (mode === "range") {
        const box = computeSearchBox(map, x, y);
        const [bx1, by1] = toCanvas(box.minX, box.maxY);
        const [bx2, by2] = toCanvas(box.maxX, box.minY);
        ctx.fillStyle = PALETTE.rangeFill;
        ctx.fillRect(bx1, by1, Math.max(2, bx2 - bx1), Math.max(2, by2 - by1));
        ctx.save();
        ctx.strokeStyle = PALETTE.rangeStroke;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bx1, by1, Math.max(2, bx2 - bx1), Math.max(2, by2 - by1));
        ctx.restore();

        // 中心坐标点光晕 + 红点 + 白描边 + 中心高亮点
        ctx.fillStyle = PALETTE.pinHalo;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 9 : 11, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = PALETTE.pin;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 4.8 : 5.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = PALETTE.labelBg;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = PALETTE.labelBg;
        ctx.beginPath();
        ctx.arc(px, py, 1.6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = PALETTE.pinHalo;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 11 : 13, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = PALETTE.pin;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 5.2 : 6.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = PALETTE.labelBg;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = PALETTE.labelBg;
        ctx.beginPath();
        ctx.arc(px, py, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      // 坐标气泡
      const label = mode === "pin" ? `(${x},${y})` : `(${x},${y})±50`;
      ctx.font = compact ? "bold 10px sans-serif" : "bold 11px sans-serif";
      const lw = ctx.measureText(label).width + 8;
      const lh = compact ? 15 : 18;
      let lx = px + 8;
      if (lx + lw > offsetX + innerW - 2) lx = px - 8 - lw;
      if (lx < offsetX + 2) lx = offsetX + 2;
      let ly = py - lh - 4;
      if (ly < offsetY + 2) ly = py + 8;
      if (ly + lh > offsetY + innerH - 2) ly = offsetY + innerH - lh - 2;

      ctx.fillStyle = PALETTE.labelBg;
      ctx.strokeStyle = PALETTE.labelBorder;
      ctx.lineWidth = 1;
      ctx.fillRect(lx, ly, lw, lh);
      ctx.strokeRect(lx, ly, lw, lh);
      ctx.fillStyle = PALETTE.pinDark;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx + 4, ly + lh / 2 + 0.5);

      // compact 模式下用画布内角微水印替代外围坐标轴，腾出 100% 宽度
      if (compact) {
        const sizeLabel = useViewportCrop ? `局部 · ${map.width}×${map.height}` : `${map.width}×${map.height}`;
        ctx.font = "9px sans-serif";
        const sw = ctx.measureText(sizeLabel).width + 6;
        ctx.fillStyle = PALETTE.watermarkBg;
        ctx.fillRect(offsetX + innerW - sw - 2, offsetY + innerH - 13, sw, 11);
        ctx.fillStyle = PALETTE.axis;
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";
        ctx.fillText(sizeLabel, offsetX + innerW - 5, offsetY + innerH - 3);
      }

      ctx.restore();

      // 细金边（仅主窗）
      if (!compact) {
        ctx.strokeStyle = PALETTE.frame;
        ctx.lineWidth = 1;
        ctx.strokeRect(offsetX, offsetY, innerW, innerH);
      }

      if (!compact) {
        ctx.fillStyle = PALETTE.axis;
        ctx.font = "10px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText("0", offsetX, offsetY + innerH + 3);
        ctx.fillText(String(map.width), offsetX + innerW - 8, offsetY + innerH + 3);
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText("0", offsetX - 4, offsetY + innerH);
        ctx.fillText(String(map.height), offsetX - 4, offsetY + 4);
      }
    };

    img.addEventListener("load", draw);
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => {
      img.removeEventListener("load", draw);
      ro.disconnect();
    };
  }, [map, x, y, mode, compact, maxHeight]);

  return (
    <div ref={wrapRef} className={`zhuagui-map-wrap ${compact ? "is-compact" : ""}`} data-tauri-drag-region="false">
      <canvas ref={canvasRef} />
    </div>
  );
}
