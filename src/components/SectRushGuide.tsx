import { useMemo, useState, type ReactNode } from "react";
import { ClearableInput } from "./ui";

/**
 * 周天活动「十九门派闯关」攻略：
 * 聚焦全部 19 个门派护法坐标、前往路线（怎么去）、导标旗与灵光宝匣（月光宝盒）定位建议。
 */

type RegionFilter = "all" | "changan" | "aolai" | "zhuzi" | "changshou" | "moon";
type Race = "人族" | "仙族" | "魔族";

interface SectInfo {
  id: string;
  name: string;
  aliases: string[];
  race: Race;
  coord: string;
  route: string;
  altRoute?: string;
  transport: string;
  moonRecommend: "必定" | "可选" | "无需";
  regions: Exclude<RegionFilter, "all" | "moon">[];
}

const SECTS: SectInfo[] = [
  {
    id: "dt",
    name: "大唐官府",
    aliases: ["dt", "datang"],
    race: "人族",
    coord: "(137, 56)",
    route: "长安城 (320, 275) 入口直接进入。",
    transport: "长安导标旗",
    moonRecommend: "无需",
    regions: ["changan"],
  },
  {
    id: "hs",
    name: "化生寺",
    aliases: ["hs", "huasheng"],
    race: "人族",
    coord: "(34, 21)",
    route: "长安城大雁塔后方 (505, 271) 入口直接进入。",
    transport: "长安导标旗",
    moonRecommend: "无需",
    regions: ["changan"],
  },
  {
    id: "fc",
    name: "方寸山",
    aliases: ["fc", "fangcun"],
    race: "人族",
    coord: "(118, 25)",
    route: "飞行符飞长寿村 → 右上角 (131, 148) 附近直接进入方寸山。",
    transport: "飞行符 / 长寿旗",
    moonRecommend: "无需",
    regions: ["changshou"],
  },
  {
    id: "nr",
    name: "女儿村",
    aliases: ["nr", "nver"],
    race: "人族",
    coord: "(65, 61)",
    route: "飞傲来国 → 左上角 (9, 141) 入口进入女儿村。",
    transport: "傲来导标旗 / 飞行符",
    moonRecommend: "无需",
    regions: ["aolai"],
  },
  {
    id: "sml",
    name: "神木林",
    aliases: ["sml", "shenmulin"],
    race: "人族",
    coord: "(43, 59)",
    route: "长安城 (352, 73) 找「战神山传送人」进战神山 → 战神山 (15, 38) 进入神木林。",
    transport: "月光宝盒 / 长安旗",
    moonRecommend: "必定",
    regions: ["changan"],
  },
  {
    id: "tjc",
    name: "天机城",
    aliases: ["tjc", "tianjicheng"],
    race: "人族",
    coord: "(61, 59)",
    route: "朱紫国左上角 (2, 2) 进大唐境外 → 境外 (190, 10) 找「幻影哒哒」传送进入天机城。",
    transport: "月光宝盒 / 朱紫旗",
    moonRecommend: "必定",
    regions: ["zhuzi"],
  },
  {
    id: "tg",
    name: "天宫",
    aliases: ["tg", "tiangong"],
    race: "仙族",
    coord: "(197, 35)",
    route: "朱紫国左下角进大唐境外 → 长寿郊外 → (26, 61) 找「天将」传进天宫。",
    altRoute: "也可飞行符飞长寿村 → 长寿郊外 (26, 61) 找天将进入（朱紫路线通常更快）。",
    transport: "月光宝盒 / 朱紫旗",
    moonRecommend: "可选",
    regions: ["zhuzi", "changshou"],
  },
  {
    id: "lg",
    name: "龙宫",
    aliases: ["lg", "longgong"],
    race: "仙族",
    coord: "(75, 38)",
    route: "飞傲来国 → 下方进东海湾 → 东海湾 (113, 88) 找「老虾」直接传送进入龙宫。",
    transport: "月光宝盒 / 傲来旗",
    moonRecommend: "可选",
    regions: ["aolai"],
  },
  {
    id: "wz",
    name: "五庄观",
    aliases: ["wz", "wuzhuang"],
    race: "仙族",
    coord: "(40, 46)",
    route: "大唐境外 (633, 77) 附近进入五庄观。",
    altRoute: "境外导标旗直接定在大唐境外 (633, 77) 附近，省去从长安跑国境的时间。",
    transport: "境外导标旗",
    moonRecommend: "无需",
    regions: ["zhuzi"],
  },
  {
    id: "pt",
    name: "普陀山",
    aliases: ["pt", "putuo"],
    race: "仙族",
    coord: "(70, 21)",
    route: "长安城 (280, 43) 驿站传大唐国境 → 国境 (220, 62) 找「普陀接引仙女」传送至普陀山。",
    transport: "长安旗 + 国境 / 回门派",
    moonRecommend: "无需",
    regions: ["changan"],
  },
  {
    id: "lbc",
    name: "凌波城",
    aliases: ["lbc", "lingbocheng"],
    race: "仙族",
    coord: "(43, 74)",
    route: "长安城 (280, 43) 驿站传大唐国境 → 国境 (176, 260) 找「大唐国境土地」传送进入凌波城。",
    transport: "月光宝盒 / 长安驿站",
    moonRecommend: "可选",
    regions: ["changan"],
  },
  {
    id: "hgs",
    name: "花果山",
    aliases: ["hgs", "huaguoshan"],
    race: "仙族",
    coord: "(48, 71)",
    route: "飞傲来国 → 傲来国 (213, 140) 附近入口进入花果山。",
    altRoute: "入口在傲来右上角，但护法在山中较深处，也可定月光省跑山时间。",
    transport: "傲来导标旗 / 月光宝盒",
    moonRecommend: "可选",
    regions: ["aolai"],
  },
  {
    id: "mls",
    name: "弥勒山",
    aliases: ["mls", "mile", "mileshan"],
    race: "仙族",
    coord: "(21, 16)",
    route: "长安城 (280, 43) 驿站传大唐国境 → 国境 (311, 93) 找「妙乐小和尚」传送进入弥勒山。",
    transport: "月光宝盒 / 长安驿站",
    moonRecommend: "必定",
    regions: ["changan"],
  },
  {
    id: "df",
    name: "阴曹地府",
    aliases: ["df", "difu"],
    race: "魔族",
    coord: "(99, 20)",
    route: "长安城 (280, 43) 驿站传酆都（大唐国境 87, 250）→ 左上角 (50, 325) 附近进入阴曹地府。",
    transport: "长安导标旗（驿站）",
    moonRecommend: "无需",
    regions: ["changan"],
  },
  {
    id: "mw",
    name: "魔王寨",
    aliases: ["mw", "mowang"],
    race: "魔族",
    coord: "(37, 31)",
    route: "大唐境外 (55, 114) 附近进入魔王寨。",
    altRoute: "使用境外导标旗直飞大唐境外左下；或飞朱紫国从左下角进境外跑过去。",
    transport: "境外导标旗 / 朱紫旗",
    moonRecommend: "无需",
    regions: ["zhuzi"],
  },
  {
    id: "stl",
    name: "狮驼岭",
    aliases: ["stl", "shituo"],
    race: "魔族",
    coord: "(114, 87)",
    route: "大唐境外 (8, 49) 附近进入狮驼岭。",
    altRoute: "使用境外导标旗直飞大唐境外最左侧；或飞朱紫国进境外跑过去。",
    transport: "境外导标旗 / 朱紫旗",
    moonRecommend: "无需",
    regions: ["zhuzi"],
  },
  {
    id: "ps",
    name: "盘丝洞",
    aliases: ["ps", "pansi"],
    race: "魔族",
    coord: "(148, 33)",
    route: "大唐境外 (528, 113) 附近进入盘丝洞。",
    transport: "境外导标旗",
    moonRecommend: "无需",
    regions: ["zhuzi"],
  },
  {
    id: "wdd",
    name: "无底洞",
    aliases: ["wdd", "wudidong"],
    race: "魔族",
    coord: "(82, 122)",
    route: "飞行符飞宝象国 → 右下角 (150, 10) 进碗子山 → 碗子山 (28, 15) 找「碗子山土地」传送进无底洞。",
    altRoute: "也可从大唐境外 (12, 28) 驿站老板直接传送至碗子山。",
    transport: "飞行符（宝象）/ 月光宝盒",
    moonRecommend: "可选",
    regions: ["changshou", "zhuzi"],
  },
  {
    id: "nbm",
    name: "女魃墓",
    aliases: ["nbm", "nvba", "nvbamu"],
    race: "魔族",
    coord: "(22, 46)",
    route: "96 级以上：长安驿站传大唐国境 → 国境 (196, 299) 找「接引守卫」进赤水洲 → 赤水洲 (97, 83) 进女魃墓。",
    altRoute: "全等级水路：傲来国 → 东海湾 (86, 33) 进东海岩洞（洞内禁飞）→ (110, 70) 附近传赤水洲/女魃墓。",
    transport: "月光宝盒 / 长安驿站",
    moonRecommend: "必定",
    regions: ["changan", "aolai"],
  },
];

const REGION_FILTERS: { key: RegionFilter; label: string }[] = [
  { key: "all", label: "全部 (19)" },
  { key: "moon", label: "建议定月光" },
  { key: "changan", label: "长安 / 国境" },
  { key: "zhuzi", label: "朱紫 / 境外" },
  { key: "aolai", label: "傲来 / 东海" },
  { key: "changshou", label: "长寿 / 宝象" },
];

function Section({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={className ? `card guide ${className}` : "card guide"} data-tauri-drag-region="false">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function AllSects() {
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState<RegionFilter>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SECTS.filter((s) => {
      if (region === "moon") {
        if (s.moonRecommend === "无需") return false;
      } else if (region !== "all" && !s.regions.includes(region)) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.includes(q) ||
        s.race.includes(q) ||
        s.route.toLowerCase().includes(q) ||
        (s.altRoute && s.altRoute.toLowerCase().includes(q)) ||
        s.transport.toLowerCase().includes(q) ||
        s.aliases.some((a) => a.includes(q))
      );
    });
  }, [query, region]);

  return (
    <Section title="十九门派位置与走法速查" className="sect-card">
      <div className="sect-toolbar">
        <ClearableInput
          className="sect-search"
          value={query}
          onChange={setQuery}
          placeholder="搜门派名、简称(如 dt/mls)、出发地(如 傲来/国境)…"
        />
        <div className="sect-filters">
          {REGION_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={region === f.key ? "chip active" : "chip"}
              onClick={() => setRegion(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <p className="muted small" style={{ marginBottom: 8, flexShrink: 0 }}>
        当前显示 {filtered.length} / {SECTS.length} 个门派。奇遇门派「九黎城」不在周日门派闯关护法名单内。
      </p>

      <div className="sect-table-wrap">
        <table className="table guide-table sect-table">
          <thead>
            <tr>
              <th style={{ width: 112 }}>门派</th>
              <th style={{ width: 92 }}>护法位置</th>
              <th>怎么去（路线与坐标）</th>
              <th style={{ width: 148 }}>推荐道具</th>
              <th style={{ width: 76 }}>定月光</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((s) => (
              <tr key={s.id}>
                <td>
                  <b>{s.name}</b>
                  <div className="muted small">{s.race}</div>
                </td>
                <td>
                  <code className="sect-coord">{s.coord}</code>
                </td>
                <td>
                  <div>{s.route}</div>
                  {s.altRoute && <div className="muted small">{s.altRoute}</div>}
                </td>
                <td className="small">{s.transport}</td>
                <td>
                  <span
                    className={
                      s.moonRecommend === "必定"
                        ? "tool-tag new"
                        : s.moonRecommend === "可选"
                          ? "tool-tag"
                          : "tool-tag off"
                    }
                  >
                    {s.moonRecommend}
                  </span>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: "24px 0" }}>
                  没有匹配的门派，试试清空搜索词或切换区域筛选。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function RoutesAndProps() {
  return (
    <>
      <Section title="灵光宝匣（月光宝盒）定位建议">
        <div className="guide-tier">
          <h3>第一优先级（跑路最远或需多次过图，建议必留）</h3>
          <ul>
            <li>
              <b>弥勒山 (21, 16)</b>：需从大唐国境 (311, 93) 找妙乐小和尚传送，定月光最省时间。
            </li>
            <li>
              <b>女魃墓 (22, 46)</b>：无论是国境进赤水洲还是傲来走东海岩洞（禁飞）都很费时，强烈建议定月光。
            </li>
            <li>
              <b>神木林 (43, 59)</b>：需经长安战神山传送人再穿过战神山，路程较长，建议定月光。
            </li>
            <li>
              <b>天机城 (61, 59)</b>：需朱紫国进境外再找幻影哒哒传送，建议定月光。
            </li>
          </ul>
        </div>

        <div className="guide-tier">
          <h3>第二优先级（眼位富余或全队分摊时推荐定）</h3>
          <ul>
            <li>
              <b>天宫 (197, 35)</b>、<b>龙宫 (75, 38)</b>、<b>凌波城 (43, 74)</b>、<b>无底洞 (82, 122)</b>、<b>花果山 (48, 71)</b>：
              均需 1～2 次过图或长距离飞行，5 个号可以各自错开定不同门派（比如 A 号定弥勒山+女魃墓，B 号定神木林+天机城，C 号定龙宫+天宫），遇上对应门派就切该号飞过去。
            </li>
          </ul>
        </div>

        <div className="guide-tier">
          <h3>定月光防挡技巧</h3>
          <ul>
            <li>
              <b>不要贴脸定在护法重合点上</b>：飞过去后容易被 NPC 模型挡住点不到，站在护法旁边 2～3 步的位置即可。
            </li>
            <li>
              <b>动作固位</b>：走到满意位置后按 <code>ALT + D</code> 做一个动作锁定坐标，再定灵光宝匣坐标。
            </li>
          </ul>
        </div>
      </Section>

      <Section title="导标旗与飞行符清单">
        <table className="table guide-table">
          <thead>
            <tr>
              <th style={{ width: 140 }}>道具</th>
              <th style={{ width: 180 }}>关键定位点</th>
              <th>覆盖门派</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><b>长安合成旗</b></td>
              <td>皇宫(活动使者)、驿站(280,43)、大唐入口(320,275)、大雁塔后(505,271)、战神山传送(352,73)</td>
              <td>大唐、化生、地府、普陀、凌波、神木、弥勒、女魃、领任务</td>
            </tr>
            <tr>
              <td><b>大唐境外旗</b></td>
              <td>五庄观 (633, 77)、盘丝洞 (528, 113)、魔王寨 (55, 114)、狮驼岭 (8, 49)</td>
              <td>五庄观、盘丝洞、魔王寨、狮驼岭（有境外旗均无需月光）</td>
            </tr>
            <tr>
              <td><b>傲来合成旗</b></td>
              <td>左上女儿村 (9, 141)、右上花果山 (213, 140)、下方东海湾入口</td>
              <td>女儿村、花果山、龙宫</td>
            </tr>
            <tr>
              <td><b>朱紫合成旗</b></td>
              <td>左上天机方向 (2, 2)、左下境外入口、门派闯关使者</td>
              <td>天机城、天宫（经境外→郊外）、魔王、狮驼、领任务</td>
            </tr>
            <tr>
              <td><b>飞行符</b></td>
              <td>长寿村、宝象国</td>
              <td>方寸山（长寿右上）、无底洞（宝象右下→碗子山）</td>
            </tr>
          </tbody>
        </table>
      </Section>
    </>
  );
}

function RulesAndTips() {
  return (
    <>
      <Section title="周天活动基本规则">
        <ol className="guide-key">
          <li>
            <b>活动时间：</b>每月第一周的周日下午 <code>15:00 - 17:00</code>。
          </li>
          <li>
            <b>参与条件：</b>至少 3 人组队，全员等级 ≥ 40 级。活动开始后前往<b>长安城皇宫门前</b>或<b>朱紫国</b>找「门派闯关使者」领取任务。
          </li>
          <li>
            <b>队伍锁定：</b>闯关中途<b>不允许加入新队员或换人</b>；若队员掉线或暂离，原队员重新归队后可继续任务。
          </li>
          <li>
            <b>死亡与失败：</b>挑战失败或死亡<b>无损失</b>，当前轮次进度保留，但需等待 5 分钟才可再次挑战。
          </li>
          <li>
            <b>任务范围：</b>一轮共 19 个天命门派（含弥勒山，不含奇遇门派九黎城），全部击败算完成一轮，每轮稳定得 10 个太清符。
          </li>
        </ol>
      </Section>

      <Section title="高效竞速实战要点">
        <ul>
          <li>
            <b>先集火主怪：</b>大多数门派护法战斗都是「主怪倒地后小怪易清或迅速结束」，点杀/群秒优先压主怪血线。
          </li>
          <li>
            <b>感知须弥宠：</b>部分关卡小怪带隐身，全队须弥宠尽量带高感知/低感知（或队里备感知卡），避免隐身怪拖回合。
          </li>
          <li>
            <b>常备解封药：</b>每人包里放 6～7 个五龙丹、少量金香玉和拉人药，防封系门派（方寸、女儿、五庄、盘丝、弥勒山）卡回合。
          </li>
          <li>
            <b>经验加成：</b>活动不受双倍/精修影响，但可吃初/中级回梦丹、秘制回梦饮、同心玉酿提高经验收益。
          </li>
          <li>
            <b>门派法术复用：</b>如果队伍里有化生、普陀、地府、天宫、龙宫等门派，队长注意观察上一关后如果恰好是队员本门派，可换该队员接手带队直接用师门回门派技能飞过去。
          </li>
        </ul>
      </Section>
    </>
  );
}

type TabKey = "sects" | "routes" | "rules";
const TABS: [TabKey, string][] = [
  ["sects", "十九门派位置与走法"],
  ["routes", "月光与旗帜配置"],
  ["rules", "活动规则与备战"],
];

export function SectRushGuide() {
  const [tab, setTab] = useState<TabKey>("sects");
  return (
    <>
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === "sects" && <AllSects />}
      {tab === "routes" && (
        <div className="sect-tab-scroll">
          <RoutesAndProps />
        </div>
      )}
      {tab === "rules" && (
        <div className="sect-tab-scroll">
          <RulesAndTips />
        </div>
      )}
    </>
  );
}
