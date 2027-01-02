import { useCallback, useEffect, useRef, useState } from "react";
import { LayoutGroup, motion } from "motion/react";
import logo from "./assets/mhxy-logo.png";
import { PageTransition, SPRING_SNAP } from "./components/motion";
import { TitleBar, WindowControls } from "./components/TitleBar";
import { customTitlebar, platform } from "./platform";
import { useNow, useStore } from "./store";
import { fmtClock, fmtCoin, parseDateKey, sessionStats, sessionDuration, startOfToday, sumStats } from "./utils";
import { profitTone, useUi } from "./components/ui";
import { NavIcon } from "./components/NavIcons";
import SessionPage from "./pages/SessionPage";
import HistoryPage from "./pages/HistoryPage";
import AnalysisPage from "./pages/AnalysisPage";
import ItemsPage from "./pages/ItemsPage";
import CharactersPage from "./pages/CharactersPage";
import PetsPage from "./pages/PetsPage";
import NotesPage from "./pages/NotesPage";
import ToolsPage from "./pages/ToolsPage";
import type { ToolKey } from "./toolsRegistry";
import AiPage from "./pages/AiPage";
import SettingsPage, { type SettingsTab } from "./pages/SettingsPage";
import { useDesktop } from "./useDesktop";
import { desktop } from "./storage";
import { FirstLoginMergeModal, formatSyncStatusLabel } from "./components/CloudSyncCard";
import { UpdateModal, useAppUpdater } from "./components/UpdateModal";
import { useZhuagui } from "./components/ZhuaguiProvider";
import { useXiangyao } from "./components/XiangyaoProvider";
import { getCixinBackgroundState, subscribeCixinBackgroundState } from "./components/cixinSync";

const NAV_GROUPS = [
  {
    key: "ledger",
    label: "记账",
    items: [
      { key: "session", label: "总览" },
      { key: "history", label: "历史记录" },
      { key: "analysis", label: "统计分析" },
    ],
  },
  {
    key: "archive",
    label: "档案",
    items: [
      { key: "characters", label: "角色档案" },
      { key: "pets", label: "召唤兽档案" },
      { key: "items", label: "物品库" },
    ],
  },
  {
    key: "assist",
    label: "助手",
    items: [
      { key: "tools", label: "工具箱" },
      { key: "notes", label: "笔记" },
      { key: "ai", label: "AI 助手" },
    ],
  },
  {
    key: "system",
    label: "系统",
    items: [{ key: "settings", label: "设置" }],
  },
] as const;

type PageKey = (typeof NAV_GROUPS)[number]["items"][number]["key"];

export default function App() {
  const [page, setPage] = useState<PageKey>("session");
  const [visited, setVisited] = useState<Set<PageKey>>(() => new Set(["session", "ai"]));
  const navigate = useCallback((next: PageKey) => {
    setPage(next);
    setVisited((prev) => {
      if (prev.has(next)) return prev;
      const s = new Set(prev);
      s.add(next);
      return s;
    });
  }, []);
  const { db, saveError, auth, syncStatus, syncErrorKind, syncedRevision, lastSyncedAt, pendingCount } = useStore();
  const { toast } = useUi();
  const now = useNow(1000);
  const active = db.sessions.find((s) => s.endAt === null);
  const [focusSessionId, setFocusSessionId] = useState<string | null>(null);
  const [focusPetId, setFocusPetId] = useState<string | null>(null);
  const [focusTool, setFocusTool] = useState<ToolKey | null>(null);
  const clearFocusTool = useCallback(() => setFocusTool(null), []);
  const [activeTool, setActiveTool] = useState<ToolKey | null>(null);
  const [focusSettingsTab, setFocusSettingsTab] = useState<SettingsTab | null>(null);
  const { backgroundActive: zhuaguiRunning } = useZhuagui();
  const { backgroundActive: xiangyaoRunning } = useXiangyao();
  const [cixinBg, setCixinBg] = useState(() => getCixinBackgroundState());
  useEffect(() => subscribeCixinBackgroundState(setCixinBg), []);
  const showZhuaguiDock = zhuaguiRunning && !(page === "tools" && activeTool === "zhuagui");
  const showXiangyaoDock = xiangyaoRunning && !(page === "tools" && activeTool === "xiangyao");
  const showCixinDock = cixinBg.active && !(page === "tools" && activeTool === "cixin");
  // 进入程序时提醒今日及 2 天内临近的未完成待办
  const remindedRef = useRef(false);
  useEffect(() => {
    if (remindedRef.current) return;
    remindedRef.current = true;
    const t0 = startOfToday();
    const todayList: string[] = [];
    const soonList: string[] = [];
    for (const t of db.todos) {
      if (t.done) continue;
      const diff = Math.round((parseDateKey(t.date).getTime() - t0) / 86_400_000);
      if (diff === 0) todayList.push(t.text);
      else if (diff === 1) soonList.push(`明天 ${t.text}`);
      else if (diff === 2) soonList.push(`后天 ${t.text}`);
    }
    if (todayList.length > 0) {
      const summary = todayList.slice(0, 3).join("、") + (todayList.length > 3 ? "…" : "");
      toast(`今日待办（${todayList.length}项）：${summary}`);
    }
    if (soonList.length > 0) {
      const summary = soonList.slice(0, 2).join("；") + (soonList.length > 2 ? "…" : "");
      toast(`临近待办：${summary}`);
    }
  }, [db.todos, toast]);
  // 托盘或小窗请求下线结算：显示主窗口，切到开刷页并打开结算弹窗
  const [offlineRequested, setOfflineRequested] = useState(false);
  const requestOffline = useCallback(() => {
    if (desktop.available) desktop.mainShow().catch(() => {});
    navigate("session");
    setOfflineRequested(true);
  }, [navigate]);
  const { hotkeyErrors } = useDesktop({ onOffline: requestOffline });
  const updater = useAppUpdater();

  const t0 = startOfToday();
  const today = sumStats(db.sessions.filter((s) => s.startAt >= t0).map((s) => sessionStats(s, now)));

  return (
    <div className="app" data-tauri-drag-region="deep">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src={logo} alt="梦幻西游" draggable={false} />
        </div>
        <LayoutGroup id="sidebar-nav">
          <nav className="nav-grouped" aria-label="主导航">
            {NAV_GROUPS.map((group) => (
              <div key={group.key} className={`nav-group nav-group-${group.key}`}>
                <div className="nav-group-label">{group.label}</div>
                <div className="nav-group-items">
                  {group.items.map((p) => {
                    const activeNav = page === p.key;
                    return (
                      <motion.button
                        key={p.key}
                        className={activeNav ? "active" : ""}
                        onClick={() => navigate(p.key)}
                        whileTap={{ scale: 0.96 }}
                        transition={SPRING_SNAP}
                      >
                        {activeNav && (
                          <motion.span
                            className="nav-active-pill"
                            layoutId="sidebar-active-pill"
                            transition={SPRING_SNAP}
                          />
                        )}
                        <NavIcon name={p.key} className="nav-icon" />
                        <span className="nav-label">{p.label}</span>
                        {p.key === "settings" && updater.info?.has_update && (
                          <span className="nav-badge">新</span>
                        )}
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </LayoutGroup>
        <div className="side-foot">
          {(showZhuaguiDock || showXiangyaoDock || showCixinDock) && (
            <div className="bg-dock-list" aria-label="后台托管运行中的工具">
              {showZhuaguiDock && (
                <button
                  type="button"
                  className="bg-dock-pill"
                  onClick={() => {
                    setFocusTool("zhuagui");
                    navigate("tools");
                  }}
                  title="抓鬼助手正在后台识别，点击返回抓鬼主窗口"
                >
                  <span className="bg-dock-dot" />
                  <span>抓鬼后台运行中</span>
                </button>
              )}
              {showXiangyaoDock && (
                <button
                  type="button"
                  className="bg-dock-pill"
                  onClick={() => {
                    setFocusTool("xiangyao");
                    navigate("tools");
                  }}
                  title="降妖伏魔正在后台识别，点击返回"
                >
                  <span className="bg-dock-dot" />
                  <span>降妖后台运行中</span>
                </button>
              )}
              {showCixinDock && (
                <button
                  type="button"
                  className="bg-dock-pill"
                  onClick={() => {
                    setFocusTool("cixin");
                    navigate("tools");
                  }}
                  title={cixinBg.label ? `慈心渡鬼正在后台识别（${cixinBg.label}），点击返回` : "慈心渡鬼正在后台识别，点击返回主窗口"}
                >
                  <span className="bg-dock-dot" />
                  <span>慈心后台运行中</span>
                </button>
              )}
            </div>
          )}
          {active ? (
            <button className="live" onClick={() => navigate("session")}>
              <span className="live-dot" />
              正在刷 {fmtClock(sessionDuration(active, now))}
            </button>
          ) : (
            <div className="side-idle">
              <span className="side-idle-dot" />
              <span>未上线 · 待命</span>
            </div>
          )}
          <div className="today">
            <span className="muted small">今日</span>
            <b className={profitTone(today.profit)}>
              {today.profit > 0 ? "+" : ""}
              {fmtCoin(today.profit)}
            </b>
          </div>
          <button
            type="button"
            className="muted small sync-sidebar-status"
            onClick={() => {
              setFocusSettingsTab("cloud");
              navigate("settings");
            }}
            title={auth ? `账号：${auth.user.email}（内部版本 v${syncedRevision}）` : "点击前往登录开启云同步"}
          >
            {formatSyncStatusLabel(syncStatus, pendingCount, lastSyncedAt, syncErrorKind)}
          </button>
          {saveError && <div className="save-err">保存失败：{saveError}</div>}
        </div>
        {customTitlebar && platform === "win" && (
          <div className="top-win-controls">
            <WindowControls />
          </div>
        )}
      </aside>
      <div className="main-col">
        {customTitlebar && <TitleBar />}
        <main className="main">
          {visited.has("session") && (
            <PageTransition active={page === "session"}>
              <SessionPage
                offlineRequested={offlineRequested}
                onOfflineHandled={() => setOfflineRequested(false)}
                onOpenTool={(toolKey) => {
                  setFocusTool(toolKey);
                  navigate("tools");
                }}
                onOpenSession={(id) => {
                  setFocusSessionId(id);
                  navigate("history");
                }}
                onGoHistory={() => navigate("history")}
              />
            </PageTransition>
          )}
          {visited.has("history") && (
            <PageTransition active={page === "history"}>
              <HistoryPage focusSessionId={focusSessionId} onFocusHandled={() => setFocusSessionId(null)} />
            </PageTransition>
          )}
          {visited.has("analysis") && (
            <PageTransition active={page === "analysis"}>
              <AnalysisPage />
            </PageTransition>
          )}
          {visited.has("items") && (
            <PageTransition active={page === "items"}>
              <ItemsPage />
            </PageTransition>
          )}
          {visited.has("characters") && (
            <PageTransition active={page === "characters"}>
              <CharactersPage
                onGoAccounts={() => {
                  setFocusSettingsTab("accounts");
                  navigate("settings");
                }}
                onOpenPet={(petId) => {
                  setFocusPetId(petId);
                  navigate("pets");
                }}
              />
            </PageTransition>
          )}
          {visited.has("pets") && (
            <PageTransition active={page === "pets"}>
              <PetsPage focusPetId={focusPetId} onFocusHandled={() => setFocusPetId(null)} />
            </PageTransition>
          )}
          {visited.has("notes") && (
            <PageTransition active={page === "notes"}>
              <NotesPage
                active={page === "notes"}
                onGoVaultSettings={() => {
                  setFocusSettingsTab("vault");
                  navigate("settings");
                }}
              />
            </PageTransition>
          )}
          {visited.has("tools") && (
            <PageTransition active={page === "tools"}>
              <ToolsPage
                focusTool={focusTool}
                onFocusToolHandled={clearFocusTool}
                onActiveToolChange={setActiveTool}
              />
            </PageTransition>
          )}
          {visited.has("ai") && (
            <PageTransition active={page === "ai"}>
              <AiPage
                active={page === "ai"}
                onGoSettings={() => {
                  setFocusSettingsTab("ai");
                  navigate("settings");
                }}
              />
            </PageTransition>
          )}
          {visited.has("settings") && (
            <PageTransition active={page === "settings"}>
              <SettingsPage
                hotkeyErrors={hotkeyErrors}
                updater={updater}
                focusTab={focusSettingsTab}
                onFocusTabHandled={() => setFocusSettingsTab(null)}
              />
            </PageTransition>
          )}
        </main>
      </div>
      <FirstLoginMergeModal />
      <UpdateModal updater={updater} />
    </div>
  );
}
