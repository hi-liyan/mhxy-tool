import bydImg from "../assets/maps/byd.jpg";
import caImg from "../assets/maps/ca.jpg";
import dfImg from "../assets/maps/df.jpg";
import dtgfImg from "../assets/maps/dtgf.jpg";
import fcsImg from "../assets/maps/fcs.jpg";
import hssImg from "../assets/maps/hss.jpg";
import lgImg from "../assets/maps/lg.jpg";
import mwzImg from "../assets/maps/mwz.jpg";
import plxdImg from "../assets/maps/plxd.jpg";
import psdImg from "../assets/maps/psd.jpg";
import stlImg from "../assets/maps/stl.jpg";
import wmgcImg from "../assets/maps/wmgc.jpg";
import wzsImg from "../assets/maps/wzs.jpg";
import ygImg from "../assets/maps/yg.jpg";

export type ExtraMapId =
  | "ca"
  | "dtgf"
  | "hss"
  | "fcs"
  | "lg"
  | "df"
  | "mwz"
  | "stl"
  | "psd"
  | "byd"
  | "wzs"
  | "plxd"
  | "wmgc"
  | "yg";

export interface ExtraMapMeta {
  id: ExtraMapId;
  name: string;
  category: "主城" | "门派" | "野外" | "场景";
  image: string;
  source: string;
}

/**
 * 除慈心渡鬼（12 张）与抓鬼（额外 9 张）外，已核验收入的其余梦幻西游官方小地图。
 * 来源：175LG 工具箱（ca/byd/wzs）及梦幻西游官网世界介绍（xyq.163.com/introduce/map/）。
 */
export const EXTRA_MAP_CATALOG: Record<ExtraMapId, ExtraMapMeta> = {
  ca: { id: "ca", name: "长安城", category: "主城", image: caImg, source: "175lg" },
  dtgf: { id: "dtgf", name: "大唐官府", category: "门派", image: dtgfImg, source: "xyq.163.com" },
  hss: { id: "hss", name: "化生寺", category: "门派", image: hssImg, source: "xyq.163.com" },
  fcs: { id: "fcs", name: "方寸山", category: "门派", image: fcsImg, source: "xyq.163.com" },
  lg: { id: "lg", name: "东海龙宫", category: "门派", image: lgImg, source: "xyq.163.com" },
  df: { id: "df", name: "阴曹地府", category: "门派", image: dfImg, source: "xyq.163.com" },
  mwz: { id: "mwz", name: "魔王寨", category: "门派", image: mwzImg, source: "xyq.163.com" },
  stl: { id: "stl", name: "狮驼岭", category: "门派", image: stlImg, source: "xyq.163.com" },
  psd: { id: "psd", name: "盘丝洞", category: "门派", image: psdImg, source: "xyq.163.com" },
  byd: { id: "byd", name: "波月洞", category: "野外", image: bydImg, source: "175lg" },
  wzs: { id: "wzs", name: "碗子山", category: "野外", image: wzsImg, source: "175lg" },
  plxd: { id: "plxd", name: "蓬莱仙岛", category: "场景", image: plxdImg, source: "xyq.163.com" },
  wmgc: { id: "wmgc", name: "无名鬼城", category: "场景", image: wmgcImg, source: "xyq.163.com" },
  yg: { id: "yg", name: "月宫", category: "场景", image: ygImg, source: "xyq.163.com" },
};
