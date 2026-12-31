/**
 * 战报海报：汇总场次数据并用 Canvas 绘制成高信息密度、去卡片化的 PNG。
 * Logo 与品牌头尾为固定模板，其余数据模块支持按需勾选显示。
 */
import type { Account, Item, Session } from "./types";
import { formatAccountTag } from "./characterData";
import { itemStats, perHour } from "./analysis";
import { accountHours } from "./sessionTime";
import { VIZ } from "./components/charts";
import { fmtCoin, fmtDateTime, fmtDuration, fmtPoints, sessionStats, sumStats } from "./utils";
import mhxyLogo from "./assets/mhxy-logo.png";

export interface ReportOptions {
  /** 人民币折算（按当前金价） */
  showYuan: boolean;
  /** 时均净收益 */
  showHourly: boolean;
  /** 基础数据：时长 / 场次 / 号·小时 */
  showBasic: boolean;
  /** 收支明细：点卡 / 梦幻币 / 物品估值 */
  showFinance: boolean;
  /** 收入构成比例条 */
  showBreakdown: boolean;
  /** 参与角色（单场/多场去重汇总） */
  showAccounts: boolean;
  /** 出货明细（多列高密度网格） */
  showItems: boolean;
  /** 页脚金价快照 */
  showGoldPrice: boolean;
  /** 页眉区服名（若已绑定藏宝阁区服） */
  showServer: boolean;
}

export const DEFAULT_REPORT_OPTIONS: ReportOptions = {
  showYuan: true,
  showHourly: true,
  showBasic: true,
  showFinance: true,
  showBreakdown: true,
  showAccounts: true,
  showItems: true,
  showGoldPrice: true,
  showServer: true,
};

export interface ReportItem {
  name: string;
  qty: number;
  value: number;
  image?: string;
  windfall: boolean;
}

export interface ReportData {
  title: string;
  rangeText: string;
  serverName: string | null;
  goldPrice: number;
  profit: number;
  hourly: number | null;
  duration: number;
  count: number;
  accountHours: number;
  cost: number;
  coinIncome: number;
  regularIncome: number;
  windfallIncome: number;
  itemIncome: number;
  accounts: string[];
  items: ReportItem[];
  totalItemKinds: number;
  moreItems: number;
  moreItemsValue: number;
  opts: ReportOptions;
}

const MAX_ITEMS = 18;

export function buildReport(
  {
    title,
    rangeText,
    sessions,
    accounts = [],
    serverName = null,
    goldPrice = 0,
  }: {
    title: string;
    rangeText: string;
    sessions: Session[];
    accounts?: Account[];
    single: boolean;
    serverName?: string | null;
    goldPrice?: number;
  },
  items: Item[],
  threshold: number,
  opts: ReportOptions,
): ReportData {
  const total = sumStats(sessions.map((s) => sessionStats(s)));
  const allStats = itemStats(sessions, threshold);

  let regularIncome = 0;
  let windfallIncome = 0;
  for (const it of allStats) {
    if (it.windfall) windfallIncome += it.value;
    else regularIncome += it.value;
  }

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const accSet = new Set<string>();
  for (const s of sessions) {
    for (const a of s.accounts) {
      const label = formatAccountTag(accountMap.get(a.id), a.name.trim());
      if (label) accSet.add(label);
    }
  }

  const shownStats = opts.showItems ? allStats.slice(0, MAX_ITEMS) : [];
  const restStats = opts.showItems ? allStats.slice(MAX_ITEMS) : [];

  return {
    title,
    rangeText,
    serverName,
    goldPrice,
    profit: total.profit,
    hourly: perHour(total.profit, total.duration),
    duration: total.duration,
    count: sessions.length,
    accountHours: sessions.reduce((sum, s) => sum + accountHours(s), 0),
    cost: total.cost,
    coinIncome: total.coinIncome,
    regularIncome,
    windfallIncome,
    itemIncome: total.itemIncome,
    accounts: Array.from(accSet),
    items: shownStats.map((it) => ({
      name: it.name,
      qty: it.qty,
      value: it.value,
      image: items.find((x) => x.id === it.itemId)?.image,
      windfall: it.windfall,
    })),
    totalItemKinds: allStats.length,
    moreItems: restStats.length,
    moreItemsValue: restStats.reduce((sum, it) => sum + it.value, 0),
    opts,
  };
}

// ---------- 绘制 ----------

const W = 750;
const INNER_PAD = 28;
const CONTENT_W = W - INNER_PAD * 2 - 28; // 左右留出外边框间距
const CONTENT_X = (W - CONTENT_W) / 2;
const SCALE = 2;

function palette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    bg: v("--bg"),
    panel: v("--panel"),
    panel2: v("--panel-2"),
    line: v("--line"),
    lineStrong: v("--line-strong"),
    gold: v("--gold"),
    goldLight: v("--gold-light"),
    goldPale: v("--gold-pale"),
    red: v("--red"),
    redDark: v("--red-dark"),
    redDeep: v("--red-deep"),
    text: v("--text"),
    muted: v("--muted"),
    gain: v("--gain"),
    loss: v("--loss"),
    kai: v("--font-kai"),
    sans: css.fontFamily,
  };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function ellipsis(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + "…").width > max) s = s.slice(0, -1);
  return s + "…";
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const signed = (n: number) => (n > 0 ? "+" : "") + fmtCoin(n);

function fmtYuan(coins: number, goldPrice: number): string | null {
  if (!goldPrice || goldPrice <= 0 || !Number.isFinite(coins)) return null;
  const yuan = coins / goldPrice;
  const sign = yuan > 0 ? "+" : yuan < 0 ? "-" : "";
  return `${sign}¥${Math.abs(yuan).toFixed(2)}`;
}

function drawDivider(ctx: CanvasRenderingContext2D, y: number, color: string, dashed = false) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  if (dashed) ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(CONTENT_X, y);
  ctx.lineTo(CONTENT_X + CONTENT_W, y);
  ctx.stroke();
  ctx.restore();
}

function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.lineTo(cx + size, cy);
  ctx.lineTo(cx, cy + size);
  ctx.lineTo(cx - size, cy);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

interface MetricCell {
  label: string;
  value: string;
  color: string;
}

export async function renderReport(data: ReportData): Promise<Blob> {
  const p = palette();
  const { opts } = data;

  const [logoImg, ...iconImgs] = await Promise.all([
    loadImage(mhxyLogo),
    ...data.items.map((it) => (it.image ? loadImage(it.image) : Promise.resolve(null))),
  ]);

  // 动态构建紧凑指标带（无卡片）
  const metrics: MetricCell[] = [];
  if (opts.showBasic) {
    metrics.push({ label: "在线时长", value: fmtDuration(data.duration), color: p.text });
    metrics.push({ label: "场次", value: `${data.count} 场`, color: p.text });
    metrics.push({ label: "号·小时", value: fmtPoints(data.accountHours), color: p.text });
  }
  if (opts.showFinance) {
    metrics.push({
      label: "点卡消耗",
      value: data.cost > 0 ? `-${fmtCoin(data.cost)}` : "0",
      color: data.cost > 0 ? p.loss : p.muted,
    });
    metrics.push({ label: "梦幻币", value: fmtCoin(data.coinIncome), color: data.coinIncome < 0 ? p.loss : p.text });
    metrics.push({ label: "物品估值", value: fmtCoin(data.itemIncome), color: p.gold });
  }

  const totalIncome = data.coinIncome + data.regularIncome + data.windfallIncome;
  const showBar = opts.showBreakdown && totalIncome > 0;
  const showAcc = opts.showAccounts && data.accounts.length > 0;
  const showItemsSection = opts.showItems && data.items.length > 0;

  // 多列网格：<= 6 件用 2 列舒展，> 6 件用 3 列紧凑
  const cols = data.items.length > 6 ? 3 : 2;
  const rowH = cols === 3 ? 42 : 44;
  const itemRows = showItemsSection ? Math.ceil(data.items.length / cols) : 0;

  // 预计算总高度
  const headerH = 92;
  const heroH = 74;
  const metricsH = metrics.length > 0 ? 54 : 0;
  const barH = showBar ? 48 : 0;
  const accH = showAcc ? 34 : 0;
  const itemsH = showItemsSection
    ? 34 + itemRows * rowH + (data.moreItems > 0 ? 26 : 0) + 10
    : 0;
  const footerH = 44;
  const H = 14 + headerH + heroH + metricsH + barH + accH + itemsH + footerH + 14;

  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持 Canvas 绘图");
  ctx.scale(SCALE, SCALE);

  // ① 外框宣纸底 + 描金双线（海报骨架）
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, W, H);

  roundRect(ctx, 14, 14, W - 28, H - 28, 16);
  ctx.fillStyle = p.panel;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.lineStrong;
  ctx.stroke();

  roundRect(ctx, 20, 20, W - 40, H - 40, 12);
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = p.line;
  ctx.stroke();

  // ② 固定品牌页眉（朱红漆木横幅 + 梦幻西游 Logo + 梦幻记账）
  const hdrX = 20;
  const hdrY = 20;
  const hdrW = W - 40;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(hdrX + 12, hdrY);
  ctx.arcTo(hdrX + hdrW, hdrY, hdrX + hdrW, hdrY + headerH, 12);
  ctx.lineTo(hdrX + hdrW, hdrY + headerH);
  ctx.lineTo(hdrX, hdrY + headerH);
  ctx.arcTo(hdrX, hdrY, hdrX + hdrW, hdrY, 12);
  ctx.closePath();
  const grad = ctx.createLinearGradient(hdrX, hdrY, hdrX + hdrW, hdrY + headerH);
  grad.addColorStop(0, p.redDark);
  grad.addColorStop(0.55, p.red);
  grad.addColorStop(1, p.redDark);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  // 页眉底部描金线
  ctx.fillStyle = p.goldLight;
  ctx.fillRect(hdrX, hdrY + headerH - 2, hdrW, 2);

  // 梦幻西游 Logo + 产品名称
  let textLeftX = CONTENT_X;
  if (logoImg) {
    const logoH = 54;
    const logoW = Math.round((logoImg.width / Math.max(1, logoImg.height)) * logoH);
    ctx.drawImage(logoImg, CONTENT_X, hdrY + (headerH - logoH) / 2 - 1, logoW, logoH);
    textLeftX = CONTENT_X + logoW + 14;
  }

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = p.goldPale;
  ctx.font = `700 22px ${p.kai}`;
  ctx.fillText("宣纸记账", textLeftX, hdrY + 34);

  const subBrand =
    opts.showServer && data.serverName ? `${data.serverName} · 刷本战报` : "多开刷本 · 战报海报";
  ctx.fillStyle = "rgba(255, 240, 194, 0.82)";
  ctx.font = `400 12px ${p.sans}`;
  ctx.fillText(subBrand, textLeftX, hdrY + 58);

  // 右侧：战报标题 + 范围与场次
  ctx.textAlign = "right";
  ctx.fillStyle = p.goldLight;
  ctx.font = `700 25px ${p.kai}`;
  ctx.fillText(ellipsis(ctx, data.title, 260), CONTENT_X + CONTENT_W, hdrY + 36);

  ctx.fillStyle = "rgba(255, 240, 194, 0.86)";
  ctx.font = `400 12.5px ${p.sans}`;
  ctx.fillText(`${data.rangeText} · 共 ${data.count} 场`, CONTENT_X + CONTENT_W, hdrY + 61);

  let y = hdrY + headerH;

  // ③ 核心净收益行（紧凑去留白）
  const profitColor = data.profit > 0 ? p.gain : data.profit < 0 ? p.loss : p.text;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = p.muted;
  ctx.font = `500 12px ${p.sans}`;
  ctx.fillText("净收益", CONTENT_X, y + 23);

  const profitText = signed(data.profit);
  ctx.fillStyle = profitColor;
  ctx.font = `800 38px ${p.sans}`;
  ctx.fillText(profitText, CONTENT_X, y + 60);
  const profitW = ctx.measureText(profitText).width;

  // 人民币折算胶囊
  const yuanText = opts.showYuan ? fmtYuan(data.profit, data.goldPrice) : null;
  if (yuanText) {
    ctx.font = `600 13px ${p.sans}`;
    const pillW = ctx.measureText(yuanText).width + 18;
    const pillX = CONTENT_X + profitW + 12;
    const pillY = y + 36;
    roundRect(ctx, pillX, pillY, pillW, 24, 12);
    ctx.fillStyle = p.goldPale;
    ctx.fill();
    ctx.strokeStyle = p.lineStrong;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = data.profit < 0 ? p.loss : p.redDeep;
    ctx.textBaseline = "middle";
    ctx.fillText(yuanText, pillX + 9, pillY + 12.5);
    ctx.textBaseline = "alphabetic";
  }

  // 右侧：时均净收益
  if (opts.showHourly && data.hourly !== null) {
    ctx.textAlign = "right";
    ctx.fillStyle = p.muted;
    ctx.font = `500 12px ${p.sans}`;
    ctx.fillText("平均每小时", CONTENT_X + CONTENT_W, y + 26);

    ctx.fillStyle = data.hourly > 0 ? p.gain : data.hourly < 0 ? p.loss : p.text;
    ctx.font = `700 22px ${p.sans}`;
    ctx.fillText(`${signed(data.hourly)}/时`, CONTENT_X + CONTENT_W, y + 56);
  }

  y += heroH;

  // ④ 高密度指标带（无卡片，细竖线分隔）
  if (metrics.length > 0) {
    drawDivider(ctx, y, p.line);
    const cellW = CONTENT_W / metrics.length;
    ctx.textAlign = "center";
    metrics.forEach((m, idx) => {
      const cx = CONTENT_X + cellW * idx + cellW / 2;
      if (idx > 0) {
        ctx.strokeStyle = p.line;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(CONTENT_X + cellW * idx, y + 12);
        ctx.lineTo(CONTENT_X + cellW * idx, y + metricsH - 12);
        ctx.stroke();
      }
      ctx.fillStyle = p.muted;
      ctx.font = `400 11px ${p.sans}`;
      ctx.fillText(m.label, cx, y + 20);
      ctx.fillStyle = m.color;
      ctx.font = `700 15px ${p.sans}`;
      ctx.fillText(ellipsis(ctx, m.value, cellW - 10), cx, y + 41);
    });
    y += metricsH;
  }

  // ⑤ 收入构成细条
  if (showBar) {
    drawDivider(ctx, y, p.line);
    const segs = [
      { label: "梦幻币", value: data.coinIncome, color: VIZ.coin },
      { label: "常规物品", value: data.regularIncome, color: VIZ.regular },
      { label: "高价值", value: data.windfallIncome, color: VIZ.windfall },
    ].filter((s) => s.value > 0);

    const barX = CONTENT_X;
    const barY = y + 12;
    const barW = CONTENT_W;
    const barHeight = 9;

    ctx.save();
    roundRect(ctx, barX, barY, barW, barHeight, 4.5);
    ctx.clip();
    let bx = barX;
    segs.forEach((s, i) => {
      const w = i === segs.length - 1 ? barX + barW - bx : (s.value / totalIncome) * barW;
      ctx.fillStyle = s.color;
      ctx.fillRect(bx, barY, w, barHeight);
      bx += w;
    });
    ctx.restore();

    // 图例行
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let lx = CONTENT_X;
    const ly = barY + 23;
    for (const s of segs) {
      const pct = Math.round((s.value / totalIncome) * 100);
      ctx.fillStyle = s.color;
      roundRect(ctx, lx, ly - 4, 8, 8, 2);
      ctx.fill();
      lx += 13;
      const txt = `${s.label} ${pct}% (${fmtCoin(s.value)})`;
      ctx.fillStyle = p.muted;
      ctx.font = `400 11px ${p.sans}`;
      ctx.fillText(txt, lx, ly);
      lx += ctx.measureText(txt).width + 16;
    }
    ctx.textBaseline = "alphabetic";
    y += barH;
  }

  // ⑥ 参与角色单行（单场/多场通用）
  if (showAcc) {
    drawDivider(ctx, y, p.line);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = p.gold;
    ctx.font = `600 12px ${p.sans}`;
    ctx.fillText("角色", CONTENT_X, y + accH / 2);

    ctx.fillStyle = p.text;
    ctx.font = `400 12.5px ${p.sans}`;
    const accStr = ellipsis(ctx, data.accounts.join(" · "), CONTENT_W - 44);
    ctx.fillText(accStr, CONTENT_X + 38, y + accH / 2);
    ctx.textBaseline = "alphabetic";
    y += accH;
  }

  // ⑦ 多列高密度出货网格（无卡片）
  if (showItemsSection) {
    drawDivider(ctx, y, p.lineStrong);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    drawDiamond(ctx, CONTENT_X + 5, y + 18, 4.5, p.gold);
    ctx.fillStyle = p.redDark;
    ctx.font = `700 14.5px ${p.kai}`;
    ctx.fillText("出货明细", CONTENT_X + 16, y + 18);

    ctx.textAlign = "right";
    ctx.fillStyle = p.muted;
    ctx.font = `400 11.5px ${p.sans}`;
    ctx.fillText(
      `共 ${data.totalItemKinds} 种 · 合计 ${fmtCoin(data.itemIncome)}`,
      CONTENT_X + CONTENT_W,
      y + 18,
    );
    y += 34;

    const colGap = 16;
    const colW = (CONTENT_W - colGap * (cols - 1)) / cols;
    const iconSize = cols === 3 ? 24 : 28;

    data.items.forEach((it, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const gx = CONTENT_X + c * (colW + colGap);
      const gy = y + r * rowH;

      // 细底线分隔（非最后一行）
      if (r < itemRows - 1) {
        ctx.strokeStyle = p.panel2;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx, gy + rowH - 2);
        ctx.lineTo(gx + colW, gy + rowH - 2);
        ctx.stroke();
      }

      // 物品图标
      const img = iconImgs[idx];
      const iconY = gy + (rowH - iconSize) / 2 - 1;
      if (img) {
        ctx.save();
        roundRect(ctx, gx, iconY, iconSize, iconSize, 5);
        ctx.clip();
        ctx.drawImage(img, gx, iconY, iconSize, iconSize);
        ctx.restore();
      } else {
        roundRect(ctx, gx, iconY, iconSize, iconSize, 5);
        ctx.fillStyle = p.panel2;
        ctx.fill();
        drawDiamond(ctx, gx + iconSize / 2, iconY + iconSize / 2, 4, p.lineStrong);
      }

      // 估值（右对齐）
      const valText = fmtCoin(it.value);
      ctx.textAlign = "right";
      ctx.font = `700 ${cols === 3 ? 12 : 13}px ${p.sans}`;
      ctx.fillStyle = it.windfall ? VIZ.windfall : p.gold;
      ctx.fillText(valText, gx + colW, gy + rowH / 2 - 1);
      const valW = ctx.measureText(valText).width;

      // 名称 + 数量
      const nameX = gx + iconSize + 8;
      const nameMaxW = colW - iconSize - valW - 14 - (it.windfall ? 18 : 0);
      ctx.textAlign = "left";
      ctx.fillStyle = p.text;
      ctx.font = `500 ${cols === 3 ? 12 : 13}px ${p.sans}`;
      const label = `${it.name} ×${Number.isInteger(it.qty) ? it.qty : it.qty.toFixed(1)}`;
      const trimmed = ellipsis(ctx, label, Math.max(30, nameMaxW));
      ctx.fillText(trimmed, nameX, gy + rowH / 2 - 1);

      // 高价值小角标
      if (it.windfall) {
        const badgeX = nameX + ctx.measureText(trimmed).width + 4;
        const badgeY = gy + rowH / 2 - 8;
        roundRect(ctx, badgeX, badgeY, 14, 14, 3);
        ctx.fillStyle = VIZ.windfall;
        ctx.fill();
        ctx.textAlign = "center";
        ctx.fillStyle = "#fff8eb";
        ctx.font = `700 9px ${p.sans}`;
        ctx.fillText("高", badgeX + 7, badgeY + 7.5);
      }
    });

    y += itemRows * rowH;

    if (data.moreItems > 0) {
      ctx.textAlign = "right";
      ctx.fillStyle = p.muted;
      ctx.font = `400 11.5px ${p.sans}`;
      ctx.fillText(
        `另有 ${data.moreItems} 种物品，合计 ${fmtCoin(data.moreItemsValue)}`,
        CONTENT_X + CONTENT_W,
        y + 13,
      );
      y += 26;
    }
    y += 10;
  }

  // ⑧ 固定页脚（品牌署名 + 可选金价快照 + 生成时间）
  drawDivider(ctx, y, p.line, true);
  const footParts = ["宣纸记账"];
  if (opts.showGoldPrice && data.goldPrice > 0) {
    footParts.push(`金价 1元=${fmtCoin(data.goldPrice)}`);
  }
  footParts.push(`生成于 ${fmtDateTime(Date.now())}`);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = p.muted;
  ctx.font = `400 11px ${p.sans}`;
  ctx.fillText(footParts.join(" · "), W / 2, y + footerH / 2 + 1);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("生成图片失败"))), "image/png");
  });
}
