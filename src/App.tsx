import { useCallback, useEffect, useRef, useState } from "react";
import logo from "./assets/mhxy-logo.png";
import { TitleBar, WindowControls } from "./components/TitleBar";
import { customTitlebar, platform } from "./platform";
import { useNow, useStore } from "./store";
import { fmtClock, fmtCoin, parseDateKey, sessionStats, sessionDuration, startOfToday, sumStats } from "./utils";
import { profitTone, useUi } from "./components/ui";
import SessionPage from "./pages/SessionPage";
import HistoryPage from "./pages/HistoryPage";
import CalendarPage from "./pages/CalendarPage";
import AnalysisPage from "./pages/AnalysisPage";
import ItemsPage from "./pages/ItemsPage";
import ToolsPage from "./pages/ToolsPage";
import AiPage from "./pages/AiPage";
import SettingsPage from "./pages/SettingsPage";
import { useDesktop } from "./useDesktop";
import { useFeedSync, useFeedUnread } from "./useFeeds";
import { desktop } from "./storage";
import { FirstLoginMergeModal, formatSyncStatusLabel } from "./components/CloudSyncCard";

const PAGES = [
  { key: "session", label: "开刷" },
  { key: "history", label: "历史记录" },
  { key: "calendar", label: "日历" },
  { key: "analysis", label: "统计分析" },
  { key: "items", label: "物品库" },
  { key: "tools", label: "工具箱" },
  { key: "ai", label: "AI 助手" },
  { key: "settings", label: "设置" },
] as const;
type PageKey = (typeof PAGES)[number]["key"];

export default function App() {
  const [page, setPage] = useState<PageKey>("session");
  const { db, saveError, auth, syncStatus, syncedRevision, pendingCount } = useStore();
  const { toast } = useUi();
  const now = useNow(1000);
  const active = db.sessions.find((s) => s.endAt === null);
  const [focusSessionId, setFocusSessionId] = useState<string | null>(null);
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
    setPage("session");
    setOfflineRequested(true);
  }, []);
  const { hotkeyErrors } = useDesktop({ onOffline: requestOffline });
  useFeedSync();
  const feedUnread = useFeedUnread();

  const t0 = startOfToday();
  const today = sumStats(db.sessions.filter((s) => s.startAt >= t0).map((s) => sessionStats(s, now)));

  return (
    <div className="app" data-tauri-drag-region="deep">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src={logo} alt="梦幻西游" draggable={false} />
        </div>
        <nav>
          {PAGES.map((p) => (
            <button key={p.key} className={page === p.key ? "active" : ""} onClick={() => setPage(p.key)}>
              {p.label}
              {p.key === "tools" && feedUnread > 0 && (
                <span className="nav-badge" title={`玩家心得有 ${feedUnread} 篇新内容`}>
                  {feedUnread > 99 ? "99+" : feedUnread}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          {active ? (
            <button className="live" onClick={() => setPage("session")}>
              <span className="live-dot" />
              正在刷 {fmtClock(sessionDuration(active, now))}
            </button>
          ) : (
            <div className="muted small">当前未上线</div>
          )}
          <div className="today">
            <span className="muted small">今日净收益</span>
            <b className={profitTone(today.profit)}>{fmtCoin(today.profit)}</b>
          </div>
          <button
            type="button"
            className="muted small"
            style={{ textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer" }}
            onClick={() => setPage("settings")}
            title={auth ? `账号：${auth.user.email}` : "点击前往登录开启云同步"}
          >
            {formatSyncStatusLabel(syncStatus, syncedRevision, pendingCount)}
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
          {page === "session" && <SessionPage offlineRequested={offlineRequested} onOfflineHandled={() => setOfflineRequested(false)} />}
          {page === "history" && <HistoryPage focusSessionId={focusSessionId} onFocusHandled={() => setFocusSessionId(null)} />}
          {page === "calendar" && (
            <CalendarPage
              onOpenSession={(id) => {
                setFocusSessionId(id);
                setPage("history");
              }}
            />
          )}
          {page === "analysis" && <AnalysisPage />}
          {page === "items" && <ItemsPage />}
          {page === "tools" && <ToolsPage />}
          <div style={{ display: page === "ai" ? "contents" : "none" }}>
            <AiPage active={page === "ai"} onGoSettings={() => setPage("settings")} />
          </div>
          {page === "settings" && <SettingsPage hotkeyErrors={hotkeyErrors} />}
        </main>
      </div>
      <FirstLoginMergeModal />
    </div>
  );
}
