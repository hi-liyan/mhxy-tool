import { useEffect, useRef, type MouseEvent } from "react";
import type { MapDef } from "./cixinData";
import { MAP_IMAGES } from "./cixinMaps";

const imageCache = new Map<string, HTMLImageElement>();

export interface MapMarker {
  boardLabel: string;
  idx: number;
  x: number;
  y: number;
  taskLabel: string;
}

export interface EntryMarker {
  x: number;
  y: number;
  label?: string;
}

interface CixinMapCanvasProps {
  map: MapDef;
  active: MapMarker;
  siblings: MapMarker[];
  entryMarker?: EntryMarker | null;
  onSelectMarker?: (idx: number) => void;
}

// Canvas 2D 绘制专用的宣纸古风地图配色（与 src/styles.css 主题协调）
const MAP_PALETTE = {
  bg: {
    grass: "#dce5c4",
    town: "#e9dec0",
    coast: "#dfdfb9",
    desert: "#ead3a3",
    mountain: "#dad6be",
    water: "#c5dfe3",
  },
  poly: {
    water: "rgba(91, 159, 179, 0.58)",
    beach: "rgba(232, 206, 148, 0.85)",
    forest: "rgba(92, 138, 86, 0.36)",
    mountain: "rgba(130, 110, 86, 0.34)",
    plaza: "rgba(246, 236, 208, 0.92)",
    wall: "rgba(120, 92, 62, 0.42)",
    desert: "rgba(229, 198, 135, 0.72)",
    building: "rgba(168, 116, 62, 0.44)",
  },
  polyStroke: {
    water: "rgba(63, 121, 140, 0.5)",
    beach: "rgba(184, 148, 86, 0.45)",
    forest: "rgba(68, 108, 64, 0.42)",
    mountain: "rgba(96, 78, 58, 0.45)",
    plaza: "rgba(168, 132, 74, 0.55)",
    wall: "rgba(98, 68, 42, 0.65)",
    desert: "rgba(176, 140, 80, 0.3)",
    building: "rgba(125, 68, 32, 0.72)",
  },
  line: {
    road: "rgba(186, 156, 102, 0.78)",
    river: "rgba(82, 148, 168, 0.75)",
    bridge: "rgba(146, 98, 52, 0.92)",
    wall: "rgba(112, 76, 44, 0.78)",
  },
  grid: "rgba(104, 78, 48, 0.14)",
  axisText: "#7a5b3c",
  landmarkExit: "#2e7d4b",
  landmarkNpc: "#8c6a47",
  landmarkFlag: "#a8741f",
  siblingFill: "#a8741f",
  siblingStroke: "#fcf5e3",
  pin: "#b8322a",
  pinDark: "#7d1d15",
  pinHalo: "rgba(184, 50, 42, 0.24)",
  routeLine: "rgba(46, 125, 75, 0.88)",
  routeDot: "#2e7d4b",
  labelBg: "rgba(252, 245, 227, 0.92)",
  labelBorder: "rgba(125, 29, 21, 0.45)",
  frame: "#b8873a",
};

interface CanvasRect {
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  innerW: number;
  innerH: number;
  cssW: number;
  cssH: number;
}

function getLayout(map: MapDef, cssW: number): CanvasRect {
  const padL = 30;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const innerW = Math.max(120, cssW - padL - padR);
  // 保持地图真实比例，仅对超宽图（如大唐境外 640×120）设最小高度确保可读性
  const rawRatio = map.height / map.width;
  const clampedRatio = Math.max(0.24, Math.min(1.35, rawRatio));
  const innerH = Math.round(Math.max(96, Math.min(340, innerW * clampedRatio)));
  return {
    padL,
    padR,
    padT,
    padB,
    innerW,
    innerH,
    cssW,
    cssH: innerH + padT + padB,
  };
}

function toCanvas(x: number, y: number, map: MapDef, rect: CanvasRect): [number, number] {
  const cx = Math.max(0, Math.min(map.width, x));
  const cy = Math.max(0, Math.min(map.height, y));
  const px = rect.padL + (cx / map.width) * rect.innerW;
  // 梦幻西游坐标 Y 轴从下向上递增
  const py = rect.padT + (1 - cy / map.height) * rect.innerH;
  return [px, py];
}

function pickStep(maxVal: number): number {
  if (maxVal <= 140) return 30;
  if (maxVal <= 240) return 50;
  if (maxVal <= 400) return 80;
  return 120;
}

export function CixinMapCanvas({ map, active, siblings, entryMarker, onSelectMarker }: CixinMapCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rectRef = useRef<CanvasRect | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const draw = () => {
      const cssW = Math.max(240, Math.floor(wrap.clientWidth));
      const rect = getLayout(map, cssW);
      rectRef.current = rect;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.cssW * dpr);
      canvas.height = Math.round(rect.cssH * dpr);
      canvas.style.width = `${rect.cssW}px`;
      canvas.style.height = `${rect.cssH}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.cssW, rect.cssH);

      // 1. 地图底色
      ctx.fillStyle = MAP_PALETTE.bg[map.bg];
      ctx.fillRect(rect.padL, rect.padT, rect.innerW, rect.innerH);

      // 裁剪地貌到地图矩形内
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.padL, rect.padT, rect.innerW, rect.innerH);
      ctx.clip();

      const imgSrc = MAP_IMAGES[map.id];
      const cachedImg = imageCache.get(imgSrc);
      const hasRealMap = Boolean(cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0);

      if (hasRealMap && cachedImg) {
        ctx.drawImage(cachedImg, rect.padL, rect.padT, rect.innerW, rect.innerH);
      } else {
        // 2. 地形多边形（兜底示意）
        for (const p of map.polys) {
          if (p.points.length < 3) continue;
          ctx.beginPath();
          p.points.forEach(([px, py], i) => {
            const [cx, cy] = toCanvas(px, py, map, rect);
            if (i === 0) ctx.moveTo(cx, cy);
            else ctx.lineTo(cx, cy);
          });
          ctx.closePath();
          ctx.fillStyle = MAP_PALETTE.poly[p.fill];
          ctx.fill();
          if (p.stroke) {
            ctx.strokeStyle = MAP_PALETTE.polyStroke[p.fill];
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        // 3. 道路 / 河流 / 桥梁 / 城墙
        for (const l of map.lines) {
          if (l.points.length < 2) continue;
          ctx.beginPath();
          l.points.forEach(([px, py], i) => {
            const [cx, cy] = toCanvas(px, py, map, rect);
            if (i === 0) ctx.moveTo(cx, cy);
            else ctx.lineTo(cx, cy);
          });
          ctx.strokeStyle = MAP_PALETTE.line[l.kind];
          ctx.lineWidth = l.width ?? 3;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.stroke();
        }
      }

      // 4. 坐标网格线
      const stepX = pickStep(map.width);
      const stepY = pickStep(map.height);
      ctx.strokeStyle = hasRealMap ? "rgba(255, 250, 232, 0.24)" : MAP_PALETTE.grid;
      ctx.lineWidth = 1;
      for (let gx = stepX; gx < map.width; gx += stepX) {
        const [cx] = toCanvas(gx, 0, map, rect);
        ctx.beginPath();
        ctx.moveTo(cx, rect.padT);
        ctx.lineTo(cx, rect.padT + rect.innerH);
        ctx.stroke();
      }
      for (let gy = stepY; gy < map.height; gy += stepY) {
        const [, cy] = toCanvas(0, gy, map, rect);
        ctx.beginPath();
        ctx.moveTo(rect.padL, cy);
        ctx.lineTo(rect.padL + rect.innerW, cy);
        ctx.stroke();
      }

      // 5. 地图主要地标（仅在无真实底图时绘制，避免与 Tab 原图文字重叠）
      if (!hasRealMap) {
        ctx.font = "10px sans-serif";
        ctx.textBaseline = "middle";
        for (const lm of map.landmarks) {
          const [lx, ly] = toCanvas(lm.x, lm.y, map, rect);
          const color =
            lm.kind === "exit"
              ? MAP_PALETTE.landmarkExit
              : lm.kind === "flag"
                ? MAP_PALETTE.landmarkFlag
                : MAP_PALETTE.landmarkNpc;
          ctx.fillStyle = color;
          ctx.beginPath();
          if (lm.kind === "exit") {
            ctx.rect(lx - 3, ly - 3, 6, 6);
          } else {
            ctx.arc(lx, ly, 3, 0, Math.PI * 2);
          }
          ctx.fill();

          const tw = ctx.measureText(lm.name).width;
          const textRight = lx + 5 + tw < rect.padL + rect.innerW - 2;
          ctx.textAlign = textRight ? "left" : "right";
          ctx.fillStyle = "rgba(61, 37, 20, 0.78)";
          ctx.fillText(lm.name, textRight ? lx + 5 : lx - 5, ly);
        }
      }

      // 6. 同地图其他棋格点
      for (const s of siblings) {
        if (s.idx === active.idx) continue;
        const [sx, sy] = toCanvas(s.x, s.y, map, rect);
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fillStyle = MAP_PALETTE.siblingFill;
        ctx.fill();
        ctx.strokeStyle = MAP_PALETTE.siblingStroke;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // 6.5 推荐入口 → 目标坐标 虚线指引
      if (entryMarker && Math.hypot(entryMarker.x - active.x, entryMarker.y - active.y) >= 12) {
        const [ex, ey] = toCanvas(entryMarker.x, entryMarker.y, map, rect);
        const [tx0, ty0] = toCanvas(active.x, active.y, map, rect);
        ctx.save();
        ctx.strokeStyle = MAP_PALETTE.routeLine;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(tx0, ty0);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(ex, ey, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = MAP_PALETTE.routeDot;
        ctx.fill();
        ctx.strokeStyle = MAP_PALETTE.siblingStroke;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        const angle = Math.atan2(ty0 - ey, tx0 - ex);
        const headLen = 7;
        const axEnd = tx0 - Math.cos(angle) * 8;
        const ayEnd = ty0 - Math.sin(angle) * 8;
        ctx.fillStyle = MAP_PALETTE.routeDot;
        ctx.beginPath();
        ctx.moveTo(axEnd, ayEnd);
        ctx.lineTo(axEnd - headLen * Math.cos(angle - Math.PI / 6), ayEnd - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(axEnd - headLen * Math.cos(angle + Math.PI / 6), ayEnd - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 7. 当前选中格位置（朱红定位针 + 坐标标签）
      const [ax, ay] = toCanvas(active.x, active.y, map, rect);
      ctx.beginPath();
      ctx.arc(ax, ay, 11, 0, Math.PI * 2);
      ctx.fillStyle = MAP_PALETTE.pinHalo;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(ax, ay, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = MAP_PALETTE.pin;
      ctx.fill();
      ctx.strokeStyle = MAP_PALETTE.siblingStroke;
      ctx.lineWidth = 2;
      ctx.stroke();

      const tag = `${active.boardLabel} (${active.x},${active.y})`;
      ctx.font = "bold 11px sans-serif";
      const tagW = ctx.measureText(tag).width + 10;
      const tagH = 18;
      let tx = ax + 10;
      if (tx + tagW > rect.padL + rect.innerW - 2) tx = ax - tagW - 10;
      let ty = ay - tagH / 2;
      if (ty < rect.padT + 2) ty = rect.padT + 2;
      if (ty + tagH > rect.padT + rect.innerH - 2) ty = rect.padT + rect.innerH - tagH - 2;

      ctx.fillStyle = MAP_PALETTE.labelBg;
      ctx.strokeStyle = MAP_PALETTE.labelBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tagW, tagH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = MAP_PALETTE.pinDark;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, tx + 5, ty + tagH / 2 + 0.5);

      ctx.restore();

      // 8. 外框与坐标轴刻度
      ctx.strokeStyle = MAP_PALETTE.frame;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(rect.padL, rect.padT, rect.innerW, rect.innerH);

      ctx.fillStyle = MAP_PALETTE.axisText;
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("0", rect.padL, rect.padT + rect.innerH + 4);
      for (let gx = stepX; gx < map.width; gx += stepX) {
        const [cx] = toCanvas(gx, 0, map, rect);
        ctx.fillText(String(gx), cx, rect.padT + rect.innerH + 4);
      }
      ctx.fillText(String(map.width), rect.padL + rect.innerW, rect.padT + rect.innerH + 4);

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText("0", rect.padL - 4, rect.padT + rect.innerH);
      for (let gy = stepY; gy < map.height; gy += stepY) {
        const [, cy] = toCanvas(0, gy, map, rect);
        ctx.fillText(String(gy), rect.padL - 4, cy);
      }
      ctx.fillText(String(map.height), rect.padL - 4, rect.padT);
    };

    const imgSrc = MAP_IMAGES[map.id];
    if (!imageCache.has(imgSrc)) {
      const img = new Image();
      img.onload = () => draw();
      img.src = imgSrc;
      imageCache.set(imgSrc, img);
    }
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [map, active, siblings, entryMarker]);

  function handleClick(e: MouseEvent<HTMLCanvasElement>) {
    if (!onSelectMarker || !rectRef.current || !canvasRef.current) return;
    const box = canvasRef.current.getBoundingClientRect();
    const mx = e.clientX - box.left;
    const my = e.clientY - box.top;
    let bestIdx: number | null = null;
    let bestDist = 14;
    for (const s of siblings) {
      const [sx, sy] = toCanvas(s.x, s.y, map, rectRef.current);
      const d = Math.hypot(mx - sx, my - sy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = s.idx;
      }
    }
    if (bestIdx !== null) onSelectMarker(bestIdx);
  }

  return (
    <div ref={wrapRef} className="cixin-map-wrap" data-tauri-drag-region="false">
      <canvas
        ref={canvasRef}
        className="cixin-map-canvas"
        onClick={handleClick}
        role="img"
        aria-label={`${map.name} 示意地图，标记 ${active.boardLabel} (${active.x}, ${active.y})`}
      />
      <div className="cixin-map-foot muted small">
        <span>● 红点：当前格子</span>
        <span>● 金点：同图其他格子（可点）</span>
        <span>{entryMarker ? "●→ 绿线：推荐跑图方向" : "■ 绿点：传送出口"}</span>
      </div>
    </div>
  );
}
