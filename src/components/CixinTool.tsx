import { useMemo, useState, type ReactNode } from "react";
import { BOARD_CELL_DATA, MAP_DEFS, TASK_META, type BoardCellData, type MapId, type TaskKind } from "./cixinData";
import { CixinMapCanvas, type MapMarker } from "./CixinMapCanvas";

/**
 * 慈心渡鬼（善恶棋盘）攻略：
 * 1. 大号 8×8 善恶棋盘位置图：格内标注地图名称、坐标与任务类型；
 *    默认「按地图」着色，并支持「任务类型」「落子权重」「象限难度」视角切换与图例高亮。
 * 2. 点击任意格子在棋盘右侧用 Canvas 绘制对应梦幻西游地图的近似形状、地貌与坐标点。
 * 3. 棋盘下方排列高频小技巧与数据说明；另一 Tab 提供完整活动流程、任务应对与奖励一览。
 */

const SIZE = 8;

type ViewMode = "map" | "task" | "weight" | "quadrant";
const MAP_ORDER: MapId[] = ["cs", "csjw", "xl", "bx", "zz", "al", "hgs", "dhw", "gj", "jw", "jnyw", "jy"];
type PositionType = "corner" | "edge" | "inner" | "c-pos" | "x-pos" | "start";
type QuadrantKey = "nw" | "ne" | "sw" | "se";

interface CellMeta {
  idx: number;
  row: number;
  col: number;
  label: string;
  posType: PositionType;
  quadrant: QuadrantKey;
  startPiece?: "white" | "black";
  data?: BoardCellData;
}

interface LegendItem {
  key: string;
  label: string;
  className: string;
  count: number;
}

const POSITION_META: Record<
  PositionType,
  { label: string; short: string; className: string; summary: string; advice: string }
> = {
  corner: {
    label: "金角",
    short: "角",
    className: "pos-corner",
    summary: "绝对安全格，一旦占领永远不会被翻转。",
    advice: "最高优先级：有机会能占到角就优先抢下。",
  },
  edge: {
    label: "银边",
    short: "边",
    className: "pos-edge",
    summary: "优质边缘格，稳定性高于内格（不含紧邻角的 C 位）。",
    advice: "次高优先级：控制外围，压缩黑子活动空间。",
  },
  inner: {
    label: "稳健内格",
    short: "内",
    className: "pos-inner",
    summary: "中心过渡区域（草肚皮），用于铺垫局势。",
    advice: "少给对手送外围落点，逼系统去踩危险格。",
  },
  "c-pos": {
    label: "C 位（谨慎）",
    short: "C",
    className: "pos-c",
    summary: "紧邻金角的正交边格，前期落子容易送角。",
    advice: "对应金角尚未被占据时，尽量避免主动踩 C 位。",
  },
  "x-pos": {
    label: "X 位（危险）",
    short: "X",
    className: "pos-x",
    summary: "紧邻金角的斜对角内格，极度危险的禁忌格。",
    advice: "除非能确定反手占角，否则不要主动下在 X 位。",
  },
  start: {
    label: "开局中心",
    short: "始",
    className: "pos-start",
    summary: "初始摆放的 4 枚棋子（白子善·我方，黑子恶·系统）。",
    advice: "开局固定占用，围绕这 4 子向外展开落子。",
  },
};

const QUADRANT_META: Record<
  QuadrantKey,
  { label: string; short: string; range: string; monsters: string; className: string; summary: string; advice: string }
> = {
  nw: {
    label: "左上角（6怪·效率最高）",
    short: "左上",
    range: "A1–D4",
    monsters: "6 怪",
    className: "quad-nw",
    summary: "上半盘 6 怪区域，主怪血量很少，小怪多为野鬼。",
    advice: "全盘耗时最短，速刷队伍优先往左上角落子。",
  },
  ne: {
    label: "右上角（6怪·主血稍厚）",
    short: "右上",
    range: "E1–H4",
    monsters: "6 怪",
    className: "quad-ne",
    summary: "上半盘 6 怪区域，主怪血量比左上多，小怪多为女娲。",
    advice: "仍属于 6 怪优势区，但耗时略长于左上角。",
  },
  sw: {
    label: "左下角（8怪·天将在左）",
    short: "左下",
    range: "A5–D8",
    monsters: "8 怪",
    className: "quad-sw",
    summary: "下半盘 8 怪区域，天将在主怪左侧，小怪出手较慢。",
    advice: "整体压力小于右下角；固伤可直接点秒双抗天将。",
  },
  se: {
    label: "右下角（8怪·天将在右）",
    short: "右下",
    range: "E5–H8",
    monsters: "8 怪",
    className: "quad-se",
    summary: "下半盘 8 怪区域，天将在主怪右侧，小怪出手很快。",
    advice: "耗时相对最长；固伤建议点秒主怪，硬件一般少走。",
  },
};

function getPositionType(r: number, c: number): PositionType {
  if ((r === 3 || r === 4) && (c === 3 || c === 4)) return "start";
  const isEdgeR = r === 0 || r === 7;
  const isEdgeC = c === 0 || c === 7;
  if (isEdgeR && isEdgeC) return "corner";
  const isNearR = r === 1 || r === 6;
  const isNearC = c === 1 || c === 6;
  if (isNearR && isNearC) return "x-pos";
  if ((isEdgeR && isNearC) || (isEdgeC && isNearR)) return "c-pos";
  if (isEdgeR || isEdgeC) return "edge";
  return "inner";
}

function getQuadrant(r: number, c: number): QuadrantKey {
  if (r < 4) return c < 4 ? "nw" : "ne";
  return c < 4 ? "sw" : "se";
}

const BOARD_CELLS: CellMeta[] = Array.from({ length: SIZE * SIZE }, (_, idx) => {
  const row = Math.floor(idx / SIZE);
  const col = idx % SIZE;
  const label = `${String.fromCharCode(65 + col)}${row + 1}`;
  let startPiece: "white" | "black" | undefined;
  if ((row === 3 && col === 3) || (row === 4 && col === 4)) startPiece = "white";
  else if ((row === 3 && col === 4) || (row === 4 && col === 3)) startPiece = "black";
  return {
    idx,
    row,
    col,
    label,
    posType: getPositionType(row, col),
    quadrant: getQuadrant(row, col),
    startPiece,
    data: BOARD_CELL_DATA[label],
  };
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card guide" data-tauri-drag-region="false">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function BoardReference() {
  const [view, setView] = useState<ViewMode>("map");
  const [selectedIdx, setSelectedIdx] = useState<number>(0); // 默认选中 A1
  const [activeLegend, setActiveLegend] = useState<string | null>(null);
  const [hoverLegend, setHoverLegend] = useState<string | null>(null);

  const highlightKey = hoverLegend ?? activeLegend;
  const selected = BOARD_CELLS[selectedIdx];
  const selectedPos = POSITION_META[selected.posType];
  const selectedQuad = QUADRANT_META[selected.quadrant];
  const selectedData = selected.data;
  const selectedMap = selectedData ? MAP_DEFS[selectedData.mapId] : null;
  const selectedTask = selectedData?.task ? TASK_META[selectedData.task] : null;

  const legends = useMemo<LegendItem[]>(() => {
    if (view === "map") {
      return [
        ...MAP_ORDER.map((id) => ({
          key: id,
          label: MAP_DEFS[id].name,
          className: `map-${id}`,
          count: BOARD_CELLS.filter((cell) => cell.data?.mapId === id).length,
        })),
        {
          key: "start",
          label: "开局中心",
          className: "pos-start",
          count: 4,
        },
      ];
    }
    if (view === "task") {
      const taskOrder: TaskKind[] = ["battle", "archery", "rps", "seed"];
      return [
        ...taskOrder.map((key) => ({
          key,
          label: TASK_META[key].label,
          className: TASK_META[key].className,
          count: BOARD_CELLS.filter((cell) => cell.data?.task === key).length,
        })),
        {
          key: "start",
          label: "开局中心",
          className: "pos-start",
          count: 4,
        },
      ];
    }
    if (view === "weight") {
      const order: PositionType[] = ["corner", "edge", "inner", "c-pos", "x-pos", "start"];
      return order.map((key) => ({
        key,
        label: POSITION_META[key].label,
        className: POSITION_META[key].className,
        count: BOARD_CELLS.filter((cell) => cell.posType === key).length,
      }));
    }
    const order: QuadrantKey[] = ["nw", "ne", "sw", "se"];
    return order.map((key) => ({
      key,
      label: `${QUADRANT_META[key].short}（${QUADRANT_META[key].monsters}）`,
      className: QUADRANT_META[key].className,
      count: BOARD_CELLS.filter((cell) => cell.quadrant === key).length,
    }));
  }, [view]);

  const mapMarkers = useMemo<MapMarker[]>(() => {
    if (!selectedData) return [];
    return BOARD_CELLS.filter((cell) => cell.data?.mapId === selectedData.mapId).map((cell) => ({
      boardLabel: cell.label,
      idx: cell.idx,
      x: cell.data!.x,
      y: cell.data!.y,
      taskLabel: cell.data?.task ? TASK_META[cell.data.task].short : "",
    }));
  }, [selectedData]);

  const activeMarker = useMemo<MapMarker | null>(() => {
    if (!selectedData) return null;
    return {
      boardLabel: selected.label,
      idx: selected.idx,
      x: selectedData.x,
      y: selectedData.y,
      taskLabel: selectedTask?.short ?? "",
    };
  }, [selected, selectedData, selectedTask]);

  function handleViewChange(next: ViewMode) {
    setView(next);
    setActiveLegend(null);
    setHoverLegend(null);
  }

  function handleLegendClick(key: string) {
    setActiveLegend((prev) => (prev === key ? null : key));
  }

  function getCellColorClass(cell: CellMeta): string {
    if (view === "map") {
      if (cell.startPiece) return "pos-start";
      return cell.data ? `map-${cell.data.mapId}` : "pos-inner";
    }
    if (view === "task") {
      if (cell.startPiece) return "pos-start";
      return cell.data?.task ? TASK_META[cell.data.task].className : "pos-inner";
    }
    if (view === "weight") return POSITION_META[cell.posType].className;
    return QUADRANT_META[cell.quadrant].className;
  }

  function getCellFilterKey(cell: CellMeta): string {
    if (view === "map") return cell.startPiece ? "start" : cell.data?.mapId ?? "none";
    if (view === "task") return cell.startPiece ? "start" : cell.data?.task ?? "none";
    if (view === "weight") return cell.posType;
    return cell.quadrant;
  }

  return (
    <div className="cixin-scroll">
      <div className="cixin-layout">
        <section className="card cixin-board-card" data-tauri-drag-region="false">
          <div className="cixin-board-head">
            <h2>善恶棋盘位置图（8×8）</h2>
            <div className="cixin-mode-btns">
              <button
                type="button"
                className={view === "map" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("map")}
              >
                按地图
              </button>
              <button
                type="button"
                className={view === "task" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("task")}
              >
                任务类型
              </button>
              <button
                type="button"
                className={view === "weight" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("weight")}
              >
                落子权重
              </button>
              <button
                type="button"
                className={view === "quadrant" ? "btn small primary" : "btn small"}
                onClick={() => handleViewChange("quadrant")}
              >
                象限难度
              </button>
            </div>
          </div>

          <div className="cixin-legend" role="group" aria-label="棋盘颜色指示器">
            {legends.map((item) => {
              const isActive = activeLegend === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={["cixin-legend-item", isActive ? "active" : ""].filter(Boolean).join(" ")}
                  onClick={() => handleLegendClick(item.key)}
                  onMouseEnter={() => setHoverLegend(item.key)}
                  onMouseLeave={() => setHoverLegend(null)}
                  title={`${item.label}：点击或悬停高亮对应格子`}
                >
                  <span className={`cixin-swatch ${item.className}`} aria-hidden="true" />
                  <span className="cixin-legend-label">{item.label}</span>
                  <span className="cixin-legend-count">{item.count}</span>
                </button>
              );
            })}
            {activeLegend && (
              <button type="button" className="cixin-legend-clear" onClick={() => setActiveLegend(null)}>
                清除高亮
              </button>
            )}
          </div>

          <div className="cixin-quad-banner" aria-hidden="true">
            <span>上半盘（1–4 行）：6 怪（左上野鬼血少 · 右上女娲稍厚）</span>
          </div>

          <div className="cixin-board-scroll">
            <div className="cixin-col-labels" aria-hidden="true">
              <span />
              {Array.from({ length: SIZE }, (_, c) => (
                <span key={c}>{String.fromCharCode(65 + c)}</span>
              ))}
            </div>

            <div className="cixin-board-body">
              <div className="cixin-row-labels" aria-hidden="true">
                {Array.from({ length: SIZE }, (_, r) => (
                  <span key={r}>{r + 1}</span>
                ))}
              </div>
              <div className="cixin-grid" role="grid" aria-label="慈心渡鬼 8x8 棋盘位置图">
                {BOARD_CELLS.map((cell) => {
                  const posMeta = POSITION_META[cell.posType];
                  const taskMeta = cell.data?.task ? TASK_META[cell.data.task] : null;
                  const isDimmed = highlightKey !== null && highlightKey !== getCellFilterKey(cell);
                  const isSelected = selectedIdx === cell.idx;
                  const isDividerCol = cell.col === 3;
                  const isDividerRow = cell.row === 3;
                  const markCorner = view === "quadrant" && cell.posType === "corner" ? "mark-corner" : "";
                  const markX = view === "quadrant" && cell.posType === "x-pos" ? "mark-x" : "";

                  return (
                    <button
                      key={cell.idx}
                      type="button"
                      className={[
                        "cixin-cell",
                        getCellColorClass(cell),
                        markCorner,
                        markX,
                        isDimmed ? "dim" : "",
                        isSelected ? "selected" : "",
                        isDividerCol ? "div-right" : "",
                        isDividerRow ? "div-bottom" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => setSelectedIdx(cell.idx)}
                      title={
                        cell.data
                          ? `${cell.label} · ${cell.data.scene} (${cell.data.x}, ${cell.data.y}) · ${taskMeta?.label ?? ""} · ${posMeta.label}`
                          : `${cell.label} · 开局中心`
                      }
                    >
                      {cell.startPiece ? (
                        <span className={`cixin-piece ${cell.startPiece}`} />
                      ) : cell.data ? (
                        <span className="cixin-cell-inner">
                          <span className="cixin-cell-top">
                            <span className="cixin-cell-pos">{cell.label}</span>
                            {taskMeta && (
                              <span className={`cixin-cell-task ${taskMeta.className}`}>{taskMeta.short}</span>
                            )}
                          </span>
                          <span className="cixin-cell-scene">{cell.data.scene}</span>
                          <span className="cixin-cell-coord">
                            {cell.data.x},{cell.data.y}
                          </span>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="cixin-quad-banner bottom" aria-hidden="true">
            <span>下半盘（5–8 行）：8 怪（左下方天将在左小怪慢 · 右下方天将在右小怪快）</span>
          </div>
        </section>

        <aside className="card cixin-panel" data-tauri-drag-region="false">
          <div className="cixin-detail-head">
            <span className="cixin-coord-badge">{selected.label}</span>
            <div className="cixin-detail-main">
              <div className="cixin-detail-title">
                {selectedData ? `${selectedData.scene} (${selectedData.x}, ${selectedData.y})` : "开局中心格"}
              </div>
              <div className="cixin-badges">
                {selectedTask && <span className={`cixin-pill ${selectedTask.className}`}>{selectedTask.label}</span>}
                <span className={`cixin-pill ${selectedPos.className}`}>{selectedPos.label}</span>
                {selectedMap?.hasFlag && <span className="cixin-pill flag">导标旗直达</span>}
                {selectedMap?.fixedBattle && <span className="cixin-pill fixed">固定战斗区</span>}
              </div>
            </div>
          </div>

          {selectedMap && activeMarker ? (
            <>
              <CixinMapCanvas
                map={selectedMap}
                active={activeMarker}
                siblings={mapMarkers}
                onSelectMarker={setSelectedIdx}
              />
              <p className="muted small cixin-map-desc">{selectedMap.desc}</p>
              {mapMarkers.length > 1 && (
                <div className="cixin-siblings">
                  <span className="muted small">同图棋格：</span>
                  {mapMarkers.map((m) => (
                    <button
                      key={m.idx}
                      type="button"
                      className={m.idx === selected.idx ? "chip active" : "chip"}
                      onClick={() => setSelectedIdx(m.idx)}
                    >
                      {m.boardLabel} ({m.x},{m.y})
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="cixin-detail-block muted-box">
              <p className="small">
                <b>{selected.startPiece === "white" ? "白子（善·我方）" : "黑子（恶·系统）"}</b>：善恶棋盘开局固定占用，无需跑图。
              </p>
            </div>
          )}

          {selectedTask && (
            <div className="cixin-detail-block">
              <div className="cixin-detail-label">
                <span className={`cixin-swatch ${selectedTask.className}`} aria-hidden="true" />
                <span>任务应对（{selectedTask.label}）</span>
              </div>
              <p className="small">{selectedTask.tip}</p>
            </div>
          )}

          <div className="cixin-detail-block">
            <div className="cixin-detail-label">
              <span className={`cixin-swatch ${selectedQuad.className}`} aria-hidden="true" />
              <span>
                {selectedPos.label} · {selectedQuad.label}
              </span>
            </div>
            <p className="small">{selectedPos.advice}</p>
            <p className="muted small">{selectedQuad.advice}</p>
          </div>

          {selectedData?.note && (
            <div className="cixin-detail-block muted-box">
              <div className="cixin-detail-label">
                <span>校对备注</span>
              </div>
              <p className="muted small">{selectedData.note}</p>
            </div>
          )}
        </aside>
      </div>

      <div className="cixin-tips-grid" data-tauri-drag-region="false">
        <section className="card cixin-tip-card">
          <h2>落子与胜负口诀</h2>
          <ul>
            <li>
              <b>金角必抢：</b><code>A1 / H1 / A8 / H8</code> 占下后不会被翻转，是整盘胜负核心。
            </li>
            <li>
              <b>慎踩 X 位：</b><code>B2 / G2 / B7 / G7</code> 极易把角拱手让给系统黑子，尽量诱导系统去踩。
            </li>
            <li>
              <b>第一盘必赢：</b>首次上交获胜棋盘有额外物品奖励；结算时白子 = 黑子（平局）可触发隐藏任务。
            </li>
          </ul>
        </section>

        <section className="card cixin-tip-card">
          <h2>四象限怪物特征</h2>
          <ul>
            <li>
              <b>上半盘（1–4 行）6 怪：</b>左上主血少（野鬼）最快；右上主血稍厚（女娲）。
            </li>
            <li>
              <b>左下（A5–D8）8 怪：</b>天将在主怪左侧，小怪速度慢，固伤可直接点秒天将。
            </li>
            <li>
              <b>右下（E5–H8）8 怪：</b>天将在主怪右侧，小怪速度快，固伤建议点秒主怪。
            </li>
          </ul>
        </section>

        <section className="card cixin-tip-card">
          <h2>四类任务应对技巧</h2>
          <ul>
            <li>
              <b>战斗：</b>怪血量偏低；输出不足时集火主怪（倒地后小怪通常逃跑）或优先清「恶」怪。
            </li>
            <li>
              <b>射箭（必胜）：</b>首回合打 1 个；敌打 1 我打 2、敌打 2 我打 1；剩 4 打 1、剩 5 打 2 稳赢。
            </li>
            <li>
              <b>猜拳 / 种花：</b>看运气较慢，追求效率时可直接切入战斗（或种子种 1 次不成放弃）。
            </li>
          </ul>
        </section>

        <section className="card cixin-tip-card">
          <h2>五开 / 多开提速技巧</h2>
          <ul>
            <li>
              <b>跳过动画：</b>打开善恶棋盘后<b>快速右击 2 次</b>，可直接跳过系统落子演出。
            </li>
            <li>
              <b>黄金三图备旗：</b>提前定好<b>朱紫国、傲来国、长寿村</b>导标旗；朱紫叶法善旁定一步旗。
            </li>
            <li>
              <b>小窗口优化：</b>多开可将分辨率调至 <code>640×480</code>，切号与加载更流畅。
            </li>
          </ul>
        </section>
      </div>

      <p className="muted small cixin-source-note" data-tauri-drag-region="false">
        说明：60 格地图名称、坐标与任务类型整理自 17173 慈心渡鬼棋盘坐标图并交叉比对腾讯新闻对照图（不同版本攻略对少数格子略有差异，已在对应格子备注中标出）。右侧地图为 Canvas 绘制的梦幻西游近似地形与坐标示意（左下角为 0,0），供快速定位参考。
      </p>
    </div>
  );
}

function ActivityGuide() {
  return (
    <div className="sect-tab-scroll">
      <Section title="活动基本信息与准备">
        <ol className="guide-key">
          <li>
            <b>活动时间：</b>每周六上午 <code>10:00 - 11:30</code>（共 90 分钟）。
          </li>
          <li>
            <b>参与条件：</b>角色等级 ≥ 30 级，至少 3 人组队。
          </li>
          <li>
            <b>领取 NPC（叶法善）：</b>
            <ul>
              <li>
                <b>朱紫国 (105, 62)</b> —— <b>强烈推荐</b>，离驿站和传送点最近，建议旁定一步旗。
              </li>
              <li>宝象国 (96, 107)</li>
              <li>西梁女国 (58, 72)</li>
            </ul>
          </li>
          <li>
            <b>机制说明：</b>不受双倍 / 精修时间影响；战斗死亡<b>无损失</b>；计入<b>太清符</b>；每 10 个任务为一轮，完成第 10 环队长可开启转盘奖励。
          </li>
        </ol>
      </Section>

      <Section title="固定战斗与导标旗「黄金三图」">
        <ul>
          <li>
            <b>固定战斗场景：</b><b>朱紫国、东海湾、大唐国境、大唐境外</b>对应的棋盘格子必定直接切入战斗，不会刷出种花、射箭或猜拳。
          </li>
          <li>
            <b>黄金三图：</b><b>朱紫国、傲来国、长寿村</b>可用导标旗一步直达，是效率队伍优先挑选的区域。
          </li>
          <li>
            <b>偏远坐标取舍：</b>需要长距离跑图且无旗直达的格子，可根据队伍节奏避开或放弃棋盘重领。
          </li>
        </ul>
      </Section>

      <Section title="四类任务应对策略">
        <ul>
          <li>
            <b>战斗任务：</b>上半盘 6 怪（左上野鬼主血少、右上女娲主血稍厚），下半盘 8 怪（左下方天将在左小怪慢，右下方天将在右小怪快）。硬件一般可集火主怪或优先清理「恶」怪。
          </li>
          <li>
            <b>射箭小游戏（必胜套路）：</b>第一回合选「一箭穿心」（打 1 个）；之后敌打 1 我打 2、敌打 2 我打 1，保持打完后留给对手 3 的倍数（9、6、3）。收尾时剩 4 个选「一箭穿心」、剩 5 个选「一箭双雕」稳赢免战斗。
          </li>
          <li>
            <b>猜拳小游戏：</b>克制关系为「长眉灵猴 → 疾风剑豪 → 墨羽凤凰 → 长眉灵猴」。容易被连续克制拖节奏，效率队可直接<b>切入战斗</b>解决。
          </li>
          <li>
            <b>种花 / 种植任务：</b>每个种子可种 3 次，领取后原地种 1 次不成功可直接放弃或切入战斗，避免反复跑图浪费时间。
          </li>
        </ul>
      </Section>

      <Section title="效率提速、隐藏任务与奖励">
        <ul>
          <li>
            <b>快速跳过动画：</b>打开善恶棋盘后，<b>快速右击鼠标 2 次</b>可直接跳过系统落子动画。
          </li>
          <li>
            <b>道具栏布局：</b>将「善恶棋盘」放在固定顺手格，战斗结束秒开下一局。
          </li>
          <li>
            <b>盘数规划：</b>主流五开常见「稳健 6 盘」或「极限 10 盘」目标；只刷效率时专挑近点和上半盘落子。
          </li>
          <li>
            <b>隐藏任务：</b>最终结算<b>白子数 = 黑子数（平局）</b>时触发隐藏任务，速刷队一般不刻意控平局。
          </li>
          <li>
            <b>奖励一览：</b>经验与梦幻币（环数越往后经验越高）；物品含各级宝石、强化石、金柳露、超级金柳露（C66）、净瓶露、修行卷轴、金银锦盒、五宝等；每满 10 环队长获一次大转盘。
          </li>
        </ul>
      </Section>
    </div>
  );
}

type TabKey = "board" | "guide";
const TABS: [TabKey, string][] = [
  ["board", "善恶棋盘位置图"],
  ["guide", "活动流程与秘籍"],
];

export function CixinTool() {
  const [tab, setTab] = useState<TabKey>("board");
  return (
    <>
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "board" && <BoardReference />}
      {tab === "guide" && <ActivityGuide />}
    </>
  );
}
