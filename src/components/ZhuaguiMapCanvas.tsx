import { useEffect, useRef } from "react";
import { MAP_IMAGES } from "./cixinMaps";
// 175LG 工具箱 https://cdn.175lg.com/map/ 下的 bj、d3、h1、ne、nw、qls、tg。
// 上游扩展名为 .png，按实际 JPEG 编码保存，未重新压缩。
import bjlzImg from "../assets/maps/bjlz.jpg";
import dm3Img from "../assets/maps/dm3.jpg";
import hd1Img from "../assets/maps/hd1.jpg";
import necImg from "../assets/maps/nec.jpg";
import nwsjImg from "../assets/maps/nwsj.jpg";
import qlsImg from "../assets/maps/qls.jpg";
import ptImg from "../assets/maps/pt.png";
import tgImg from "../assets/maps/tg.jpg";
import wzgImg from "../assets/maps/wzg.png";
import { computeSearchBox, type ZhuaguiMapId, type ZhuaguiMapDef } from "./zhuaguiData";

const ZHUAGUI_MAP_IMAGES: Record<ZhuaguiMapId, string> = {
  ...MAP_IMAGES,
  bjlz: bjlzImg,
  dm3: dm3Img,
  hd1: hd1Img,
  nec: necImg,
  nwsj: nwsjImg,
  qls: qlsImg,
  pt: ptImg,
  wzg: wzgImg,
  tg: tgImg,
};

const imgCache = new Map<string, HTMLImageElement>();

export interface ZhuaguiMapCanvasProps {
  map: ZhuaguiMapDef;
  x: number;
  y: number;
  /** range = 未开眼（±50 裁边范围框）；exact = 已开眼（精确图钉） */
  mode: "range" | "exact";
  compact?: boolean;
}

const PALETTE = {
  bgReal: "#e9dec0",
  bgGrid: "#ece2c6",
  grid: "rgba(104, 78, 48, 0.16)",
  gridReal: "rgba(255, 250, 232, 0.25)",
  axis: "#7a5b3c",
  frame: "#b8873a",
  rangeFill: "rgba(184, 50, 42, 0.20)",
  rangeStroke: "#b8322a",
  pin: "#b8322a",
  pinDark: "#7d1d15",
  pinHalo: "rgba(184, 50, 42, 0.28)",
  exit: "#2e7d4b",
  flag: "#a8741f",
  moon: "#3d6b99",
  labelBg: "rgba(252, 245, 227, 0.94)",
  labelBorder: "rgba(125, 29, 21, 0.5)",
};

function pickStep(maxVal: number): number {
  if (maxVal <= 120) return 30;
  if (maxVal <= 220) return 50;
  if (maxVal <= 380) return 80;
  return 120;
}

/**
 * 抓鬼专用宣纸地图画布。
 * 与慈心渡鬼共用 12 张底图，图片加载期间显示坐标网格。
 * 支持未开眼 ±50 裁边搜索框与已开眼精确图钉切换。
 */
export function ZhuaguiMapCanvas({ map, x, y, mode, compact = false }: ZhuaguiMapCanvasProps) {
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
      const cssW = Math.max(200, Math.floor(wrap.clientWidth));
      const padL = compact ? 24 : 28;
      const padR = 10;
      const padT = 10;
      const padB = compact ? 18 : 22;
      const innerW = Math.max(120, cssW - padL - padR);
      const rawRatio = map.height / map.width;
      const clampedRatio = Math.max(0.28, Math.min(compact ? 0.62 : 0.95, rawRatio));
      const maxH = compact ? 128 : 240;
      const minH = compact ? 78 : 112;
      const innerH = Math.round(Math.max(minH, Math.min(maxH, innerW * clampedRatio)));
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

      const toCanvas = (mx: number, my: number): [number, number] => {
        const cx = Math.max(0, Math.min(map.width, mx));
        const cy = Math.max(0, Math.min(map.height, my));
        return [
          padL + (cx / map.width) * innerW,
          padT + (1 - cy / map.height) * innerH,
        ];
      };

      const hasRealMap = img.complete && img.naturalWidth > 0;

      ctx.fillStyle = hasRealMap ? PALETTE.bgReal : PALETTE.bgGrid;
      ctx.fillRect(padL, padT, innerW, innerH);

      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, innerW, innerH);
      ctx.clip();

      if (hasRealMap) {
        ctx.drawImage(img, padL, padT, innerW, innerH);
      }

      // 网格线
      const stepX = pickStep(map.width);
      const stepY = pickStep(map.height);
      ctx.strokeStyle = hasRealMap ? PALETTE.gridReal : PALETTE.grid;
      ctx.lineWidth = 1;
      for (let gx = stepX; gx < map.width; gx += stepX) {
        const [px] = toCanvas(gx, 0);
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + innerH);
        ctx.stroke();
      }
      for (let gy = stepY; gy < map.height; gy += stepY) {
        const [, py] = toCanvas(0, gy);
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + innerW, py);
        ctx.stroke();
      }

      // 地标（缺底图或标注传送/月光点）
      if (!compact || !hasRealMap) {
        ctx.font = compact ? "9px sans-serif" : "10px sans-serif";
        ctx.textBaseline = "middle";
        for (const lm of map.landmarks) {
          const [lx, ly] = toCanvas(lm.x, lm.y);
          ctx.fillStyle =
            lm.kind === "moon" ? PALETTE.moon : lm.kind === "flag" ? PALETTE.flag : PALETTE.exit;
          ctx.beginPath();
          ctx.arc(lx, ly, compact ? 2.5 : 3.2, 0, Math.PI * 2);
          ctx.fill();
          if (!hasRealMap) {
            const tw = ctx.measureText(lm.name).width;
            const toRight = lx + 5 + tw < padL + innerW - 2;
            ctx.textAlign = toRight ? "left" : "right";
            ctx.fillStyle = "rgba(61, 37, 20, 0.85)";
            ctx.fillText(lm.name, toRight ? lx + 5 : lx - 5, ly);
          }
        }
      }

      // ±50 搜索范围框 或 精确图钉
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

        // 提示中心点
        ctx.fillStyle = PALETTE.pin;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 3.5 : 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = PALETTE.labelBg;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        // 精确模式：朱红描金图钉 + 光晕
        ctx.fillStyle = PALETTE.pinHalo;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 10 : 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = PALETTE.pin;
        ctx.beginPath();
        ctx.arc(px, py, compact ? 5 : 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = PALETTE.labelBg;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = PALETTE.labelBg;
        ctx.beginPath();
        ctx.arc(px, py, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      // 坐标气泡标签
      const label = mode === "exact" ? `精确(${x},${y})` : `(${x},${y})±50`;
      ctx.font = compact ? "bold 10px sans-serif" : "bold 11px sans-serif";
      const lw = ctx.measureText(label).width + 8;
      const lh = compact ? 16 : 18;
      let lx = px + 8;
      if (lx + lw > padL + innerW - 2) lx = px - 8 - lw;
      if (lx < padL + 2) lx = padL + 2;
      let ly = py - lh - 4;
      if (ly < padT + 2) ly = py + 8;
      if (ly + lh > padT + innerH - 2) ly = padT + innerH - lh - 2;

      ctx.fillStyle = PALETTE.labelBg;
      ctx.strokeStyle = PALETTE.labelBorder;
      ctx.lineWidth = 1;
      ctx.fillRect(lx, ly, lw, lh);
      ctx.strokeRect(lx, ly, lw, lh);
      ctx.fillStyle = PALETTE.pinDark;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx + 4, ly + lh / 2 + 0.5);

      ctx.restore();

      // 外框
      ctx.strokeStyle = PALETTE.frame;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(padL, padT, innerW, innerH);

      // 坐标轴刻度
      ctx.fillStyle = PALETTE.axis;
      ctx.font = compact ? "9px sans-serif" : "10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("0", padL, padT + innerH + 3);
      ctx.fillText(String(map.width), padL + innerW - 6, padT + innerH + 3);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText("0", padL - 4, padT + innerH);
      ctx.fillText(String(map.height), padL - 4, padT + 4);
    };

    img.addEventListener("load", draw);

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => {
      img.removeEventListener("load", draw);
      ro.disconnect();
    };
  }, [map, x, y, mode, compact]);

  return (
    <div ref={wrapRef} className="zhuagui-map-wrap" data-tauri-drag-region="false">
      <canvas ref={canvasRef} />
    </div>
  );
}
