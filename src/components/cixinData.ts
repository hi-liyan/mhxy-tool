/**
 * 慈心渡鬼（善恶棋盘）60 格坐标数据与 12 张梦幻西游地图的示意地形定义。
 *
 * 坐标数据来源：17173 慈心渡鬼 8×8 棋盘坐标图（交叉比对腾讯新闻对照图）。
 * 坐标系约定：与梦幻西游一致，(0, 0) 位于左下角，X 向右增大，Y 向上增大。
 */

export type TaskKind = "battle" | "archery" | "rps" | "seed";

export type MapId =
  | "cs"
  | "csjw"
  | "xl"
  | "bx"
  | "zz"
  | "al"
  | "hgs"
  | "dhw"
  | "gj"
  | "jw"
  | "jnyw"
  | "jy";

export interface BoardCellData {
  scene: string;
  mapId: MapId;
  x: number;
  y: number;
  task?: TaskKind;
  note?: string;
}

export interface PolyShape {
  points: readonly (readonly [number, number])[];
  fill: "water" | "beach" | "forest" | "mountain" | "plaza" | "wall" | "desert" | "building";
  stroke?: boolean;
}

export interface LineShape {
  points: readonly (readonly [number, number])[];
  kind: "road" | "river" | "bridge" | "wall";
  width?: number;
}

export interface Landmark {
  name: string;
  x: number;
  y: number;
  kind?: "npc" | "exit" | "flag";
}

export interface MapDef {
  id: MapId;
  name: string;
  width: number;
  height: number;
  bg: "grass" | "town" | "coast" | "desert" | "mountain" | "water";
  hasFlag: boolean;
  fixedBattle: boolean;
  desc: string;
  polys: readonly PolyShape[];
  lines: readonly LineShape[];
  landmarks: readonly Landmark[];
}

export const TASK_META: Record<TaskKind, { label: string; short: string; className: string; tip: string }> = {
  battle: {
    label: "战斗",
    short: "战",
    className: "task-battle",
    tip: "直接切入战斗。上半盘 6 怪（左上野鬼血少），下半盘 8 怪（左天将慢/右天将快）。",
  },
  archery: {
    label: "射箭",
    short: "箭",
    className: "task-archery",
    tip: "推荐做：首回合打 1 个；敌打 1 我打 2、敌打 2 我打 1；剩 4 打 1、剩 5 打 2 稳赢免战。",
  },
  rps: {
    label: "猜拳",
    short: "拳",
    className: "task-rps",
    tip: "克制：灵猴 → 剑豪 → 凤凰 → 灵猴。效率队嫌慢可直接切入战斗。",
  },
  seed: {
    label: "种种子",
    short: "种",
    className: "task-seed",
    tip: "每个种子可种 3 次；原地种 1 次不成功可直接放弃或切入战斗。",
  },
};

/**
 * 12 张相关地图的近似尺寸、地貌形状与关键地标。
 * 所有坐标均以梦幻西游左下角为原点 (0, 0)。
 */
export const MAP_DEFS: Record<MapId, MapDef> = {
  cs: {
    id: "cs",
    name: "长寿村",
    width: 160,
    height: 210,
    bg: "town",
    hasFlag: true,
    fixedBattle: false,
    desc: "黄金三图之一，可用导标旗直达；山谷村落，南北狭长，中部广场、右下有小河与桥。",
    polys: [
      {
        fill: "mountain",
        points: [
          [0, 145], [32, 165], [40, 210], [0, 210],
        ],
      },
      {
        fill: "mountain",
        points: [
          [115, 175], [160, 160], [160, 210], [110, 210],
        ],
      },
      {
        fill: "water",
        points: [
          [90, 0], [160, 0], [160, 78], [130, 58], [108, 35],
        ],
      },
      {
        fill: "plaza",
        points: [
          [55, 85], [115, 85], [122, 130], [50, 130],
        ],
        stroke: true,
      },
      {
        fill: "building",
        points: [[24, 108], [46, 108], [46, 126], [24, 126]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[96, 142], [124, 142], [124, 162], [96, 162]],
        stroke: true,
      },
      {
        fill: "forest",
        points: [[8, 25], [42, 35], [48, 72], [10, 68]],
      },
    ],
    lines: [
      { kind: "road", points: [[80, 18], [76, 85], [88, 130], [126, 192]], width: 4 },
      { kind: "road", points: [[30, 100], [82, 106], [136, 118]], width: 3 },
      { kind: "bridge", points: [[118, 44], [134, 62]], width: 4 },
    ],
    landmarks: [
      { name: "方寸山", x: 132, y: 148, kind: "exit" },
      { name: "长寿郊外", x: 80, y: 14, kind: "exit" },
      { name: "村长家", x: 108, y: 152, kind: "npc" },
    ],
  },
  csjw: {
    id: "csjw",
    name: "长寿郊外",
    width: 192,
    height: 176,
    bg: "grass",
    hasFlag: false,
    fixedBattle: false,
    desc: "绿野溪流地带，连接长寿村（中上）、大唐境外（左下）与天宫传送点。",
    polys: [
      {
        fill: "forest",
        points: [[0, 115], [46, 122], [58, 176], [0, 176]],
      },
      {
        fill: "forest",
        points: [[138, 120], [192, 118], [192, 176], [130, 176]],
      },
      {
        fill: "mountain",
        points: [[148, 0], [192, 0], [192, 62], [156, 48]],
      },
      {
        fill: "water",
        points: [[56, 18], [88, 52], [116, 68], [142, 48], [126, 12], [86, 0]],
      },
    ],
    lines: [
      { kind: "road", points: [[24, 24], [52, 74], [98, 112], [150, 152]], width: 4 },
      { kind: "road", points: [[98, 112], [148, 92], [174, 80]], width: 3 },
      { kind: "river", points: [[16, 102], [68, 72], [128, 36]], width: 4 },
      { kind: "bridge", points: [[56, 70], [68, 82]], width: 4 },
    ],
    landmarks: [
      { name: "长寿村", x: 146, y: 158, kind: "exit" },
      { name: "天宫天将", x: 26, y: 61, kind: "npc" },
      { name: "境外入口", x: 16, y: 18, kind: "exit" },
    ],
  },
  xl: {
    id: "xl",
    name: "西梁女国",
    width: 164,
    height: 124,
    bg: "town",
    hasFlag: false,
    fixedBattle: false,
    desc: "精致宫城小镇，上方王宫，中央及左下水池莲塘，右侧偏下有通往朱紫国方向。",
    polys: [
      {
        fill: "building",
        points: [[52, 82], [112, 82], [112, 112], [52, 112]],
        stroke: true,
      },
      {
        fill: "plaza",
        points: [[50, 48], [114, 48], [114, 80], [50, 80]],
        stroke: true,
      },
      {
        fill: "water",
        points: [[10, 10], [46, 14], [48, 46], [14, 42]],
      },
      {
        fill: "water",
        points: [[118, 14], [152, 18], [150, 50], [118, 44]],
      },
      {
        fill: "forest",
        points: [[0, 74], [34, 80], [38, 124], [0, 124]],
      },
    ],
    lines: [
      { kind: "wall", points: [[8, 6], [156, 6], [156, 118], [8, 118], [8, 6]], width: 2 },
      { kind: "road", points: [[16, 64], [82, 64], [148, 64]], width: 3 },
      { kind: "road", points: [[82, 12], [82, 82]], width: 3 },
    ],
    landmarks: [
      { name: "叶法善", x: 58, y: 72, kind: "npc" },
      { name: "王宫", x: 82, y: 98, kind: "npc" },
      { name: "解阳山", x: 148, y: 66, kind: "exit" },
    ],
  },
  bx: {
    id: "bx",
    name: "宝象国",
    width: 160,
    height: 120,
    bg: "desert",
    hasFlag: false,
    fixedBattle: false,
    desc: "西域沙城，城墙规整，中北部皇宫广场，西侧与南侧为绿洲和商道。",
    polys: [
      {
        fill: "desert",
        points: [[0, 0], [160, 0], [160, 120], [0, 120]],
      },
      {
        fill: "plaza",
        points: [[44, 34], [116, 34], [116, 92], [44, 92]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[56, 70], [104, 70], [104, 98], [56, 98]],
        stroke: true,
      },
      {
        fill: "water",
        points: [[12, 18], [34, 20], [32, 42], [14, 38]],
      },
      {
        fill: "forest",
        points: [[122, 14], [150, 18], [148, 46], [122, 40]],
      },
    ],
    lines: [
      { kind: "wall", points: [[10, 8], [150, 8], [150, 112], [10, 112], [10, 8]], width: 2 },
      { kind: "road", points: [[16, 56], [80, 56], [144, 56]], width: 4 },
      { kind: "road", points: [[80, 12], [80, 70]], width: 4 },
    ],
    landmarks: [
      { name: "叶法善", x: 96, y: 107, kind: "npc" },
      { name: "宝象王宫", x: 80, y: 84, kind: "npc" },
      { name: "碗子山", x: 146, y: 54, kind: "exit" },
    ],
  },
  zz: {
    id: "zz",
    name: "朱紫国",
    width: 192,
    height: 120,
    bg: "town",
    hasFlag: true,
    fixedBattle: true,
    desc: "黄金三图之一（推荐领棋点），固定战斗区；皇宫位于中北，叶法善在 (105,62)。",
    polys: [
      {
        fill: "plaza",
        points: [[48, 28], [146, 28], [146, 86], [48, 86]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[68, 76], [126, 76], [126, 108], [68, 108]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[18, 48], [40, 48], [40, 74], [18, 74]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[152, 42], [176, 42], [176, 72], [152, 72]],
        stroke: true,
      },
      {
        fill: "water",
        points: [[12, 12], [44, 12], [42, 30], [12, 30]],
      },
    ],
    lines: [
      { kind: "wall", points: [[6, 6], [186, 6], [186, 114], [6, 114], [6, 6]], width: 2 },
      { kind: "road", points: [[14, 42], [96, 42], [180, 42]], width: 4 },
      { kind: "road", points: [[96, 12], [96, 76]], width: 4 },
    ],
    landmarks: [
      { name: "叶法善", x: 105, y: 62, kind: "flag" },
      { name: "大唐境外", x: 10, y: 10, kind: "exit" },
      { name: "皇宫", x: 96, y: 92, kind: "npc" },
    ],
  },
  al: {
    id: "al",
    name: "傲来国",
    width: 224,
    height: 151,
    bg: "coast",
    hasFlag: true,
    fixedBattle: false,
    desc: "黄金三图之一，可用导标旗直达；东南部临海，西北城镇建筑，右上通花果山。",
    polys: [
      {
        fill: "water",
        points: [[88, 0], [224, 0], [224, 96], [186, 68], [148, 36], [108, 22]],
      },
      {
        fill: "beach",
        points: [[72, 0], [108, 22], [148, 36], [186, 68], [224, 96], [224, 112], [174, 82], [134, 52], [92, 32], [58, 12]],
      },
      {
        fill: "plaza",
        points: [[30, 58], [116, 58], [122, 116], [30, 116]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[36, 98], [66, 98], [66, 122], [36, 122]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[86, 86], [114, 86], [114, 112], [86, 112]],
        stroke: true,
      },
      {
        fill: "forest",
        points: [[148, 112], [224, 112], [224, 151], [140, 151]],
      },
    ],
    lines: [
      { kind: "road", points: [[14, 134], [62, 102], [118, 76], [184, 124]], width: 4 },
      { kind: "road", points: [[62, 102], [66, 22]], width: 3 },
      { kind: "bridge", points: [[126, 36], [156, 22]], width: 4 },
    ],
    landmarks: [
      { name: "女儿村", x: 14, y: 138, kind: "exit" },
      { name: "花果山", x: 204, y: 134, kind: "exit" },
      { name: "东海湾", x: 64, y: 14, kind: "exit" },
    ],
  },
  hgs: {
    id: "hgs",
    name: "花果山",
    width: 160,
    height: 120,
    bg: "mountain",
    hasFlag: false,
    fixedBattle: false,
    desc: "海岛山岭地形，北侧山峰与水帘洞，南侧沿海礁石，西南角连接傲来国。",
    polys: [
      {
        fill: "mountain",
        points: [[20, 74], [84, 114], [148, 86], [124, 52], [44, 52]],
        stroke: true,
      },
      {
        fill: "mountain",
        points: [[88, 18], [144, 24], [152, 56], [102, 50]],
      },
      {
        fill: "water",
        points: [[0, 0], [52, 0], [34, 22], [0, 34]],
      },
      {
        fill: "water",
        points: [[118, 0], [160, 0], [160, 26], [132, 16]],
      },
      {
        fill: "forest",
        points: [[8, 42], [42, 46], [40, 82], [8, 76]],
      },
    ],
    lines: [
      { kind: "road", points: [[18, 14], [52, 44], [86, 86]], width: 4 },
      { kind: "road", points: [[52, 44], [116, 42], [138, 74]], width: 3 },
      { kind: "river", points: [[86, 102], [96, 62], [128, 16]], width: 3 },
    ],
    landmarks: [
      { name: "水帘洞", x: 90, y: 98, kind: "npc" },
      { name: "傲来国", x: 16, y: 12, kind: "exit" },
    ],
  },
  dhw: {
    id: "dhw",
    name: "东海湾",
    width: 120,
    height: 120,
    bg: "coast",
    hasFlag: false,
    fixedBattle: true,
    desc: "固定战斗区；东侧碧海湾，西侧沙滩与林带，北连傲来国、左连建邺城。",
    polys: [
      {
        fill: "water",
        points: [[68, 0], [120, 0], [120, 120], [82, 120], [92, 86], [76, 48]],
      },
      {
        fill: "beach",
        points: [[42, 0], [68, 0], [76, 48], [92, 86], [82, 120], [52, 120], [58, 80], [46, 42]],
      },
      {
        fill: "forest",
        points: [[0, 18], [34, 24], [38, 92], [0, 98]],
      },
    ],
    lines: [
      { kind: "road", points: [[12, 58], [46, 56], [62, 110]], width: 3 },
      { kind: "bridge", points: [[84, 78], [108, 86]], width: 4 },
    ],
    landmarks: [
      { name: "傲来国", x: 64, y: 112, kind: "exit" },
      { name: "建邺城", x: 10, y: 58, kind: "exit" },
      { name: "老虾(龙宫)", x: 104, y: 84, kind: "npc" },
    ],
  },
  gj: {
    id: "gj",
    name: "大唐国境",
    width: 352,
    height: 336,
    bg: "grass",
    hasFlag: false,
    fixedBattle: true,
    desc: "大型固定战斗地图；东北角连长安城，中部河流纵横，西南通往大唐境外。",
    polys: [
      {
        fill: "mountain",
        points: [[0, 265], [108, 286], [132, 336], [0, 336]],
      },
      {
        fill: "forest",
        points: [[160, 250], [268, 262], [278, 336], [156, 336]],
      },
      {
        fill: "forest",
        points: [[18, 84], [84, 92], [92, 178], [16, 166]],
      },
      {
        fill: "water",
        points: [[148, 0], [218, 0], [244, 110], [210, 182], [176, 168], [198, 96]],
      },
      {
        fill: "plaza",
        points: [[252, 224], [322, 224], [322, 294], [252, 294]],
        stroke: true,
      },
    ],
    lines: [
      { kind: "road", points: [[320, 280], [220, 210], [116, 188], [32, 200]], width: 5 },
      { kind: "road", points: [[220, 210], [286, 128], [330, 82]], width: 4 },
      { kind: "road", points: [[116, 188], [94, 96], [26, 44]], width: 4 },
      { kind: "bridge", points: [[188, 126], [226, 134]], width: 5 },
    ],
    landmarks: [
      { name: "长安城", x: 326, y: 292, kind: "exit" },
      { name: "大唐境外", x: 24, y: 40, kind: "exit" },
      { name: "金山寺", x: 290, y: 120, kind: "npc" },
    ],
  },
  jw: {
    id: "jw",
    name: "大唐境外",
    width: 640,
    height: 120,
    bg: "desert",
    hasFlag: false,
    fixedBattle: true,
    desc: "超长横向峡谷地图（固定战斗），东连大唐国境，西通朱紫国/狮驼岭方向。",
    polys: [
      {
        fill: "desert",
        points: [[0, 0], [640, 0], [640, 120], [0, 120]],
      },
      {
        fill: "mountain",
        points: [[0, 86], [190, 92], [230, 120], [0, 120]],
      },
      {
        fill: "mountain",
        points: [[360, 82], [580, 90], [640, 120], [330, 120]],
      },
      {
        fill: "water",
        points: [[250, 0], [312, 0], [298, 120], [262, 120]],
      },
      {
        fill: "forest",
        points: [[48, 8], [148, 14], [136, 44], [38, 38]],
      },
    ],
    lines: [
      { kind: "road", points: [[12, 54], [260, 56], [480, 52], [628, 56]], width: 5 },
      { kind: "bridge", points: [[256, 56], [308, 56]], width: 6 },
    ],
    landmarks: [
      { name: "朱紫国", x: 18, y: 14, kind: "exit" },
      { name: "五庄观", x: 620, y: 78, kind: "exit" },
      { name: "大唐国境", x: 620, y: 40, kind: "exit" },
    ],
  },
  jnyw: {
    id: "jnyw",
    name: "江南野外",
    width: 160,
    height: 120,
    bg: "grass",
    hasFlag: false,
    fixedBattle: false,
    desc: "江南绿林与溪流交错，左上连长安城，右下通建邺城。",
    polys: [
      {
        fill: "forest",
        points: [[0, 68], [52, 74], [60, 120], [0, 120]],
      },
      {
        fill: "forest",
        points: [[102, 8], [160, 10], [160, 58], [110, 52]],
      },
      {
        fill: "water",
        points: [[68, 0], [92, 0], [108, 58], [86, 120], [66, 120], [88, 58]],
      },
    ],
    lines: [
      { kind: "road", points: [[18, 106], [76, 62], [142, 18]], width: 4 },
      { kind: "bridge", points: [[80, 62], [104, 58]], width: 4 },
    ],
    landmarks: [
      { name: "长安城", x: 18, y: 108, kind: "exit" },
      { name: "建邺城", x: 146, y: 16, kind: "exit" },
    ],
  },
  jy: {
    id: "jy",
    name: "建邺城",
    width: 288,
    height: 144,
    bg: "town",
    hasFlag: false,
    fixedBattle: false,
    desc: "新手主城，城中河道纵横、石桥相连，东侧通往东海湾，左上连接江南野外。",
    polys: [
      {
        fill: "water",
        points: [[116, 0], [146, 0], [162, 68], [134, 144], [112, 144], [138, 68]],
      },
      {
        fill: "water",
        points: [[236, 0], [288, 0], [288, 48], [254, 24]],
      },
      {
        fill: "plaza",
        points: [[42, 60], [114, 60], [114, 114], [42, 114]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[54, 92], [86, 92], [86, 116], [54, 116]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[176, 76], [218, 76], [218, 108], [176, 108]],
        stroke: true,
      },
      {
        fill: "building",
        points: [[178, 22], [214, 22], [214, 48], [178, 48]],
        stroke: true,
      },
      {
        fill: "forest",
        points: [[0, 0], [34, 0], [38, 52], [0, 46]],
      },
    ],
    lines: [
      { kind: "road", points: [[20, 128], [84, 86], [198, 62], [270, 56]], width: 4 },
      { kind: "road", points: [[198, 62], [244, 104]], width: 3 },
      { kind: "bridge", points: [[132, 74], [164, 70]], width: 4 },
      { kind: "bridge", points: [[118, 116], [148, 116]], width: 4 },
    ],
    landmarks: [
      { name: "江南野外", x: 18, y: 128, kind: "exit" },
      { name: "东海湾", x: 274, y: 54, kind: "exit" },
      { name: "衙门", x: 70, y: 104, kind: "npc" },
    ],
  },
};

/**
 * 8×8 棋盘 60 格坐标表（row 0–7, col 0–7）。
 * 中心 4 格（D4/E4/D5/E5）为初始黑白子，不在此表中。
 */
export const BOARD_CELL_DATA: Record<string, BoardCellData> = {
  // 第 1 行
  A1: { scene: "长寿郊外", mapId: "csjw", x: 102, y: 161, task: "battle" },
  B1: { scene: "西梁女国", mapId: "xl", x: 37, y: 83, task: "battle", note: "17173 图未标任务类型，对照图为战斗。" },
  C1: { scene: "长寿村", mapId: "cs", x: 31, y: 24, task: "seed", note: "对照图标记为 (32, 25) 种种子。" },
  D1: { scene: "长寿村", mapId: "cs", x: 27, y: 72, task: "rps" },
  E1: { scene: "长寿村", mapId: "cs", x: 82, y: 102, task: "archery" },
  F1: { scene: "长寿村", mapId: "cs", x: 139, y: 130, task: "battle", note: "对照图标记为难度战斗。" },
  G1: { scene: "长寿村", mapId: "cs", x: 69, y: 140, task: "archery", note: "17173 原图误印 69.410，经对照图核实为 69, 140。" },
  H1: { scene: "花果山", mapId: "hgs", x: 18, y: 98, task: "battle" },

  // 第 2 行
  A2: { scene: "长寿村", mapId: "cs", x: 100, y: 188, task: "seed" },
  B2: { scene: "西梁女国", mapId: "xl", x: 20, y: 93, task: "rps" },
  C2: { scene: "宝象国", mapId: "bx", x: 26, y: 95, task: "rps" },
  D2: { scene: "长寿郊外", mapId: "csjw", x: 53, y: 127, task: "rps" },
  E2: { scene: "长寿郊外", mapId: "csjw", x: 93, y: 122, task: "seed" },
  F2: { scene: "长寿郊外", mapId: "csjw", x: 136, y: 111, task: "rps" },
  G2: { scene: "长寿郊外", mapId: "csjw", x: 154, y: 104, task: "rps" },
  H2: { scene: "长寿郊外", mapId: "csjw", x: 179, y: 88, task: "battle", note: "17173 原图误印 19, 88；经对照图与外部坐标库（mhxyzs.com）交叉核实为 (179, 88)。" },

  // 第 3 行
  A3: { scene: "花果山", mapId: "hgs", x: 39, y: 105, task: "seed" },
  B3: { scene: "宝象国", mapId: "bx", x: 8, y: 61, task: "rps" },
  C3: { scene: "大唐国境", mapId: "gj", x: 8, y: 200, task: "battle", note: "部分新版攻略称此格调整至朱紫国 (36, 65) 战斗。" },
  D3: { scene: "大唐国境", mapId: "gj", x: 31, y: 230, task: "battle" },
  E3: { scene: "大唐国境", mapId: "gj", x: 51, y: 188, task: "battle" },
  F3: { scene: "大唐国境", mapId: "gj", x: 86, y: 266, task: "battle" },
  G3: { scene: "傲来国", mapId: "al", x: 26, y: 128, task: "archery", note: "对照图标记为 (36, 129) 射箭。" },
  H3: { scene: "花果山", mapId: "hgs", x: 46, y: 81, task: "battle" },

  // 第 4 行（D4/E4 为开局中心棋子）
  A4: { scene: "西梁女国", mapId: "xl", x: 60, y: 78, task: "seed" },
  B4: { scene: "宝象国", mapId: "bx", x: 16, y: 19, task: "rps" },
  C4: { scene: "朱紫国", mapId: "zz", x: 110, y: 24, task: "battle", note: "对照图标记为 (35, 65) 战斗。" },
  F4: { scene: "东海湾", mapId: "dhw", x: 31, y: 11, task: "battle" },
  G4: { scene: "傲来国", mapId: "al", x: 61, y: 115, task: "battle" },
  H4: { scene: "花果山", mapId: "hgs", x: 19, y: 72, task: "rps" },

  // 第 5 行（D5/E5 为开局中心棋子）
  A5: { scene: "西梁女国", mapId: "xl", x: 52, y: 50, task: "archery" },
  B5: { scene: "宝象国", mapId: "bx", x: 31, y: 12, task: "archery" },
  C5: { scene: "朱紫国", mapId: "zz", x: 36, y: 95, task: "battle" },
  F5: { scene: "东海湾", mapId: "dhw", x: 10, y: 92, task: "battle", note: "17173 图与 F6 坐标相同，对照图 F5 为东海湾 (31, 11)。" },
  G5: { scene: "傲来国", mapId: "al", x: 40, y: 82, task: "seed", note: "17173 图重复标为 (61, 115)，此处采用对照图 (40, 82) 种种子。" },
  H5: { scene: "花果山", mapId: "hgs", x: 13, y: 44, task: "battle" },

  // 第 6 行
  A6: { scene: "西梁女国", mapId: "xl", x: 78, y: 22, task: "battle", note: "对照图标记为 (72, 22) 难度战斗。" },
  B6: { scene: "宝象国", mapId: "bx", x: 67, y: 3, task: "seed" },
  C6: { scene: "大唐国境", mapId: "gj", x: 252, y: 226, task: "battle", note: "对照图标记为 (252, 256) 战斗。" },
  D6: { scene: "大唐国境", mapId: "gj", x: 262, y: 140, task: "battle", note: "对照图标记为 (242, 141) 战斗。" },
  E6: { scene: "大唐国境", mapId: "gj", x: 330, y: 89, task: "battle" },
  F6: { scene: "东海湾", mapId: "dhw", x: 10, y: 92, task: "battle" },
  G6: { scene: "傲来国", mapId: "al", x: 65, y: 42, task: "archery", note: "对照图标记为 (25, 48) 射箭。" },
  H6: { scene: "花果山", mapId: "hgs", x: 27, y: 31, task: "battle" },

  // 第 7 行
  A7: { scene: "西梁女国", mapId: "xl", x: 114, y: 9, task: "archery" },
  B7: { scene: "江南野外", mapId: "jnyw", x: 8, y: 75, task: "rps" },
  C7: { scene: "江南野外", mapId: "jnyw", x: 31, y: 81, task: "battle" },
  D7: { scene: "江南野外", mapId: "jnyw", x: 48, y: 50, task: "battle" },
  E7: { scene: "江南野外", mapId: "jnyw", x: 112, y: 46, task: "battle" },
  F7: { scene: "江南野外", mapId: "jnyw", x: 142, y: 60, task: "rps" },
  G7: { scene: "傲来国", mapId: "al", x: 187, y: 19, task: "rps", note: "对照图标记为 (187, 17) 猜拳。" },
  H7: { scene: "花果山", mapId: "hgs", x: 24, y: 3, task: "rps" },

  // 第 8 行
  A8: { scene: "大唐境外", mapId: "jw", x: 39, y: 51, task: "battle" },
  B8: { scene: "建邺城", mapId: "jy", x: 61, y: 100, task: "battle", note: "对照图标记为 (61, 102) 战斗。" },
  C8: { scene: "建邺城", mapId: "jy", x: 126, y: 130, task: "seed", note: "对照图标记为战斗。" },
  D8: { scene: "建邺城", mapId: "jy", x: 159, y: 110, task: "rps" },
  E8: { scene: "建邺城", mapId: "jy", x: 184, y: 101, task: "battle", note: "对照图标记为 (185, 101) 难度战斗。" },
  F8: { scene: "建邺城", mapId: "jy", x: 192, y: 76, task: "battle", note: "对照图标记为 (196, 72) 战斗。" },
  G8: { scene: "建邺城", mapId: "jy", x: 249, y: 48, task: "seed" },
  H8: { scene: "建邺城", mapId: "jy", x: 256, y: 17, task: "battle" },
};
