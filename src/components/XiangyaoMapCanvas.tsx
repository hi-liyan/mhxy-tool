import { useEffect, useRef } from "react";
import { MAP_IMAGES } from "./cixinMaps";
import { EXTRA_MAP_CATALOG } from "./mapCatalog";
import bjlzImg from "../assets/maps/bjlz.jpg";
import dm3Img from "../assets/maps/dm3.jpg";
import hd1Img from "../assets/maps/hd1.jpg";
import necImg from "../assets/maps/nec.jpg";
import nwsjImg from "../assets/maps/nwsj.jpg";
import ptImg from "../assets/maps/pt.png";
import qlsImg from "../assets/maps/qls.jpg";
import tgImg from "../assets/maps/tg.jpg";
import wzgImg from "../assets/maps/wzg.png";
import type { XiangyaoMapDef, XiangyaoMapId } from "./xiangyaoData";

const EXTRA_IMAGES: Record<string, string> = {};
for (const [id, meta] of Object.entries(EXTRA_MAP_CATALOG)) {
  EXTRA_IMAGES[id] = meta.image;
}

const XIANGYAO_MAP_IMAGES: Partial<Record<XiangyaoMapId, string>> = {
  ...MAP_IMAGES,
  ...EXTRA_IMAGES,
  bjlz: bjlzImg,
  dm3: dm3Img,
  hd1: hd1Img,
  nec: necImg,
  nwsj: nwsjImg,
  pt: ptImg,
  qls: qlsImg,
  tg: tgImg,
  wzg: wzgImg,
};

const imgCache = new Map<string, HTMLImageElement>();

export interface XiangyaoMapCanvasProps {
  map: XiangyaoMapDef;
  x: number | null;
  y: number | null;
  compact?: boolean;
  maxHeight?: number;
}

const PALETTE = {
  bg: "#e9dec0",
  frame: "#b8873a",
  pin: "#b8322a",
  pinDark: "#7d1d15",
  pinHalo: "rgba(184, 50, 42, 0.28)",
  npc: "#2e7d4b",
  labelBg: "rgba(255, 252, 246, 0.9)",
  labelBorder: "rgba(125, 29, 21, 0.45)",
  grid: "rgba(104, 78, 48, 0.16)",
};

/**
 * 降妖伏魔真实比例宣纸地图画布（复用全部 36 张官方小地图）。
 * 严格保持原始宽高比，绝不拉伸压扁；极端长宽比地图在悬浮窗下自动以目标点为中心做等比局部裁剪。
 */
export function XiangyaoMapCanvas({ map, x, y, compact = true, maxHeight }: XiangyaoMapCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const imgSrc = XIANGYAO_MAP_IMAGES[map.id];
    let img: HTMLImageElement | null = null;
    if (imgSrc) {
      img = imgCache.get(imgSrc) ?? null;
      if (!img) {
        img = new Image();
        img.src = imgSrc;
        imgCache.set(imgSrc, img);
      }
    }

    const draw = () => {
      const availW = Math.max(120, Math.floor(wrap.clientWidth));
      const pad = compact ? 0 : 6;
      const hasReal = Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
      const trueRatio = hasReal && img ? img.naturalHeight / img.naturalWidth : map.height / map.width;

      const maxInnerW = Math.max(80, availW - pad * 2);
      const maxInnerH = maxHeight !== undefined ? Math.max(60, maxHeight - pad * 2) : Infinity;

      const hasCoord = x !== null && y !== null;
      const isWide = compact && trueRatio < 0.52;
      const isTall = compact && trueRatio > 1.75;
      const useCrop = hasReal && hasCoord && (isWide || isTall);

      let minX = 0;
      let maxX = map.width;
      let minY = 0;
      let maxY = map.height;

      if (useCrop && hasCoord) {
        const targetRatio = isWide ? 0.65 : 1.1;
        if (isWide) {
          const viewW = Math.min(map.width, Math.max(110, map.height / targetRatio));
          minX = Math.max(0, Math.min(map.width - viewW, x - viewW / 2));
          maxX = minX + viewW;
        } else {
          const viewH = Math.min(map.height, Math.max(110, map.width * targetRatio));
          minY = Math.max(0, Math.min(map.height - viewH, y - viewH / 2));
          maxY = minY + viewH;
        }
      }

      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const renderRatio = useCrop && img
        ? ((spanY / map.height) * img.naturalHeight) / ((spanX / map.width) * img.naturalWidth)
        : trueRatio;

      let innerW = maxInnerW;
      let innerH = Math.round(innerW * renderRatio);
      if (innerH > maxInnerH) {
        innerH = Math.floor(maxInnerH);
        innerW = Math.max(60, Math.round(innerH / renderRatio));
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(innerW * dpr);
      canvas.height = Math.round(innerH * dpr);
      canvas.style.width = `${innerW}px`;
      canvas.style.height = `${innerH}px`;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, innerW, innerH);

      ctx.fillStyle = PALETTE.bg;
      ctx.fillRect(0, 0, innerW, innerH);

      if (hasReal && img) {
        const sx = (minX / map.width) * img.naturalWidth;
        const sy = ((map.height - maxY) / map.height) * img.naturalHeight;
        const sw = (spanX / map.width) * img.naturalWidth;
        const sh = (spanY / map.height) * img.naturalHeight;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, innerW, innerH);
      } else {
        ctx.strokeStyle = PALETTE.grid;
        ctx.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          ctx.beginPath();
          ctx.moveTo((innerW * i) / 4, 0);
          ctx.lineTo((innerW * i) / 4, innerH);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, (innerH * i) / 4);
          ctx.lineTo(innerW, (innerH * i) / 4);
          ctx.stroke();
        }
      }

      const toPx = (gx: number, gy: number) => ({
        px: ((gx - minX) / spanX) * innerW,
        py: ((maxY - gy) / spanY) * innerH,
      });

      // 绘制鬼谷道士 NPC 参考点（若本图有本体或分身）
      if (map.npc) {
        const np = toPx(map.npc.x, map.npc.y);
        if (np.px >= -6 && np.px <= innerW + 6 && np.py >= -6 && np.py <= innerH + 6) {
          ctx.beginPath();
          ctx.arc(np.px, np.py, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = PALETTE.npc;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "#fffcf6";
          ctx.stroke();

          ctx.font = "bold 10px sans-serif";
          const label = "鬼谷";
          const tw = ctx.measureText(label).width;
          const lx = Math.max(2, Math.min(innerW - tw - 8, np.px - tw / 2 - 4));
          const ly = np.py - 20 < 2 ? np.py + 8 : np.py - 20;
          ctx.fillStyle = PALETTE.labelBg;
          ctx.fillRect(lx, ly, tw + 6, 14);
          ctx.strokeStyle = PALETTE.npc;
          ctx.lineWidth = 0.8;
          ctx.strokeRect(lx, ly, tw + 6, 14);
          ctx.fillStyle = PALETTE.npc;
          ctx.fillText(label, lx + 3, ly + 10.5);
        }
      }

      // 绘制目标坐标点 + 脉冲光环（仅当任务包含具体坐标时）
      if (hasCoord) {
        const pt = toPx(x, y);
        const clampedX = Math.max(6, Math.min(innerW - 6, pt.px));
        const clampedY = Math.max(6, Math.min(innerH - 6, pt.py));

        ctx.beginPath();
        ctx.arc(clampedX, clampedY, 12, 0, Math.PI * 2);
        ctx.fillStyle = PALETTE.pinHalo;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(clampedX, clampedY, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = PALETTE.pin;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = "#fffcf6";
        ctx.stroke();

        // 坐标标签
        const coordLabel = `${Math.round(x)}, ${Math.round(y)}`;
        ctx.font = "bold 11px ui-monospace, monospace";
        const cw = ctx.measureText(coordLabel).width;
        const cx = Math.max(3, Math.min(innerW - cw - 11, clampedX - cw / 2 - 4));
        const cy = clampedY - 26 < 3 ? clampedY + 12 : clampedY - 26;
        ctx.fillStyle = PALETTE.labelBg;
        ctx.fillRect(cx, cy, cw + 8, 17);
        ctx.strokeStyle = PALETTE.labelBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(cx, cy, cw + 8, 17);
        ctx.fillStyle = PALETTE.pinDark;
        ctx.fillText(coordLabel, cx + 4, cy + 12.5);
      }

      ctx.strokeStyle = PALETTE.frame;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, innerW - 1, innerH - 1);
    };

    const onError = () => {
      if (imgSrc) imgCache.delete(imgSrc);
      draw();
    };
    if (img && !img.complete) {
      img.addEventListener("load", draw, { once: true });
      img.addEventListener("error", onError, { once: true });
    }
    draw();

    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => {
      ro.disconnect();
      if (img) {
        img.removeEventListener("load", draw);
        img.removeEventListener("error", onError);
      }
    };
  }, [map, x, y, compact, maxHeight]);

  return (
    <div ref={wrapRef} className={`zhuagui-map-wrap ${compact ? "is-compact" : ""}`} data-tauri-drag-region="false">
      <canvas ref={canvasRef} />
    </div>
  );
}
