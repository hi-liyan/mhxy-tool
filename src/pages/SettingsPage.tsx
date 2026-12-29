import { useEffect, useState } from "react";
import { useStore } from "../store";
import { WanInput, useUi } from "../components/ui";
import { ai, backupDB, cbg, getDataDir, openDataDir, vault } from "../storage";
import { fmtCoin, fmtDateTime, fmtPoints, fromUnitPrice, fromWan, stampNow, toUnitPrice, toWan, uid } from "../utils";
import { CbgPanel } from "../components/CbgPanel";
import { applyGold, useGoldRefresh } from "../components/gold";
import type { GoldQuote } from "../storage";
import type { VaultStatus } from "../types";
import { HotkeySettings } from "../components/hotkeys";
import { AiSettingsCard } from "../components/AiSettingsCard";
import { VisionSettingsCard } from "../components/VisionSettingsCard";
import { useZhuagui } from "../components/ZhuaguiProvider";
import { MODEL_CATALOG } from "../modelCatalog";
import { zhuagui } from "../storage";
import { CloudSyncCard } from "../components/CloudSyncCard";
import { VaultSettingsCard } from "../components/VaultSettingsCard";
import { UpdateSettingsCard, type UpdaterController } from "../components/UpdateModal";
import type { HotkeyErrors } from "../useDesktop";

type GoldInputMode = "ratio" | "unit";
export type SettingsTab = "cloud" | "vault" | "rates" | "accounts" | "cbg" | "ai" | "vision" | "hotkeys" | "data" | "about";

const GOLD_MODE_KEY = "mhxy-gold-input-mode";
const SETTINGS_TAB_KEY = "mhxy-settings-tab";

const SETTINGS_TABS: { key: SettingsTab; label: string; desc: string }[] = [
  { key: "cloud", label: "云同步与账号", desc: "登录状态与云端同步" },
  { key: "vault", label: "加密笔记保险库", desc: "Vaultwarden 密钥与锁定策略" },
  { key: "rates", label: "金价与点卡", desc: "梦幻币汇率与点卡消耗" },
  { key: "accounts", label: "账号管理", desc: "多开角色列表与排序" },
  { key: "cbg", label: "藏宝阁", desc: "区服绑定与登录会话" },
  { key: "ai", label: "AI 助手", desc: "模型协议、密钥与阈值" },
  { key: "vision", label: "视觉与模型", desc: "硬件加速、OCR 与识别模型" },
  { key: "hotkeys", label: "全局快捷键", desc: "唤出小窗与显示隐藏" },
  { key: "data", label: "数据与备份", desc: "本地目录与手动备份" },
  { key: "about", label: "关于与更新", desc: "版本信息与在线更新" },
];

function loadGoldMode(): GoldInputMode {
  try {
    return localStorage.getItem(GOLD_MODE_KEY) === "unit" ? "unit" : "ratio";
  } catch {
    return "ratio";
  }
}

function loadSettingsTab(): SettingsTab {
  try {
    const raw = localStorage.getItem(SETTINGS_TAB_KEY) as SettingsTab | null;
    if (raw && SETTINGS_TABS.some((t) => t.key === raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "rates";
}

export default function SettingsPage({
  hotkeyErrors,
  updater,
  focusTab,
  onFocusTabHandled,
}: {
  hotkeyErrors: HotkeyErrors;
  updater: UpdaterController;
  focusTab?: SettingsTab | null;
  onFocusTabHandled?: () => void;
}) {
  const { db, update, auth, syncStatus } = useStore();
  const { confirm, toast } = useUi();
  const zg = useZhuagui();
  const [tab, setTab] = useState<SettingsTab>(focusTab ?? loadSettingsTab);

  useEffect(() => {
    if (!focusTab) return;
    setTab(focusTab);
    try {
      localStorage.setItem(SETTINGS_TAB_KEY, focusTab);
    } catch {
      // ignore storage errors
    }
    onFocusTabHandled?.();
  }, [focusTab, onFocusTabHandled]);
  const [goldMode, setGoldMode] = useState<GoldInputMode>(loadGoldMode);
  const [gold, setGold] = useState(toWan(db.settings.goldPrice));
  const [unitPrice, setUnitPrice] = useState(toUnitPrice(db.settings.goldPrice));
  const [pointsPerYuan, setPointsPerYuan] = useState(String(db.settings.pointsPerYuan));
  const [pointsPerHour, setPointsPerHour] = useState(String(db.settings.pointsPerHour));
  const [dataDir, setDataDir] = useState("");
  const [cbgLoggedIn, setCbgLoggedIn] = useState<boolean | null>(null);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(() =>
    vault.available ? vault.getCachedStatus() : null,
  );

  useEffect(() => {
    getDataDir().then(setDataDir).catch((e) => setDataDir(String(e)));
  }, []);

  useEffect(() => {
    if (!cbg.available) return;
    cbg.status().then((st) => setCbgLoggedIn(st.logged_in)).catch(() => setCbgLoggedIn(false));
  }, [tab]);

  useEffect(() => {
    if (!ai.available) return;
    const refreshAi = () => {
      ai.getConfig()
        .then((c) => {
          setAiConfigured(c.provider === "ollama" ? Boolean(c.base_url && c.model) : c.has_api_key && Boolean(c.base_url && c.model));
        })
        .catch(() => setAiConfigured(false));
    };
    refreshAi();
    window.addEventListener("mhxy-ai-config-updated", refreshAi);
    return () => window.removeEventListener("mhxy-ai-config-updated", refreshAi);
  }, [tab]);

  useEffect(() => {
    if (!vault.available) return;
    const syncCachedOrFetch = () => {
      const cached = vault.getCachedStatus();
      if (cached) setVaultStatus(cached);
      vault.status().then(setVaultStatus).catch(() => {});
    };
    const onVaultUpdate = () => {
      const cached = vault.getCachedStatus();
      if (cached) {
        setVaultStatus(cached);
      } else {
        vault.status().then(setVaultStatus).catch(() => setVaultStatus(null));
      }
    };
    syncCachedOrFetch();
    window.addEventListener(vault.EVENT, onVaultUpdate);
    return () => window.removeEventListener(vault.EVENT, onVaultUpdate);
  }, []);

  const tabStatus = (key: SettingsTab): { label: string; tone: "ok" | "warn" | "muted" } | null => {
    if (key === "cloud") {
      if (!auth) return { label: "未登录", tone: "muted" };
      if (syncStatus === "auth_expired" || syncStatus === "conflict") return { label: "需处理", tone: "warn" };
      if (syncStatus === "syncing") return { label: "同步中", tone: "muted" };
      if (syncStatus === "offline" || syncStatus === "pending") return { label: "待同步", tone: "warn" };
      return { label: "已登录", tone: "ok" };
    }
    if (key === "cbg") {
      if (!cbg.available) return { label: "桌面端", tone: "muted" };
      if (cbgLoggedIn === null) return null;
      return cbgLoggedIn ? { label: "已登录", tone: "ok" } : { label: "未登录", tone: "warn" };
    }
    if (key === "ai") {
      if (!ai.available) return { label: "桌面端", tone: "muted" };
      if (aiConfigured === null) return null;
      return aiConfigured ? { label: "已配置", tone: "ok" } : { label: "未配置", tone: "muted" };
    }
    if (key === "vision") {
      if (!zhuagui.available) return { label: "桌面端", tone: "muted" };
      const curOcr = MODEL_CATALOG.find((m) => m.id === zg.prefs.ocrModelId);
      const shortName = curOcr ? curOcr.id.replace("ocr-", "").toUpperCase() : zg.prefs.ocrModelId;
      if (zg.prefs.gpuEnabled && zg.hardwareInfo?.directmlRuntimeReady) {
        return { label: `${shortName} · DML`, tone: "ok" };
      }
      return { label: shortName, tone: "muted" };
    }
    if (key === "vault") {
      if (!vault.available) return { label: "桌面端", tone: "muted" };
      if (vaultStatus === null) return null;
      if (vaultStatus.unlocked) return { label: "已解锁", tone: "ok" };
      if (!vaultStatus.config.serverUrl && !vaultStatus.bwServerUrl) return { label: "未配置", tone: "muted" };
      return { label: "未解锁", tone: "warn" };
    }
    if (key === "accounts") {
      return { label: `${db.accounts.length}个`, tone: "muted" };
    }
    if (key === "about") {
      if (updater.info?.has_update) return { label: "有新版本", tone: "warn" };
      if (updater.version) return { label: `v${updater.version}`, tone: "muted" };
      return null;
    }
    return null;
  };

  const selectTab = (next: SettingsTab) => {
    setTab(next);
    try {
      localStorage.setItem(SETTINGS_TAB_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const setMode = (mode: GoldInputMode) => {
    setGoldMode(mode);
    try {
      localStorage.setItem(GOLD_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const onGoldChange = (v: string) => {
    setGold(v);
    const coins = fromWan(v);
    if (coins !== null && coins > 0) setUnitPrice(toUnitPrice(coins));
  };

  const onUnitPriceChange = (v: string) => {
    setUnitPrice(v);
    const coins = fromUnitPrice(v);
    if (coins !== null) setGold(toWan(coins));
  };

  const goldV = goldMode === "unit" ? fromUnitPrice(unitPrice) : fromWan(gold);
  const ppy = parseFloat(pointsPerYuan);
  const pph = parseFloat(pointsPerHour);
  const valid = goldV !== null && goldV > 0 && Number.isFinite(ppy) && ppy > 0 && Number.isFinite(pph) && pph >= 0;
  const coinPerPoint = valid ? Math.round(goldV / ppy) : 0;

  const saveRates = () => {
    if (!valid) return toast("请检查金价、点卡价格和每小时点数", "err");
    update((d) => {
      d.settings.pointsPerYuan = ppy;
      d.settings.pointsPerHour = pph;
      applyGold(d.settings, goldV, "manual");
    });
    toast("已保存（对之后开刷的场次生效）");
  };

  const gold$ = useGoldRefresh();
  const [quote, setQuote] = useState<GoldQuote | null>(null);
  const fetchGold = async () => {
    const q = await gold$.refresh();
    if (q) {
      setQuote(q);
      const p = Math.round(q.median);
      setGold(toWan(p));
      setUnitPrice(toUnitPrice(p));
    }
  };

  const n = db.accounts.filter((a) => a.defaultSelected).length || db.accounts.length || 5;

  const removeAccount = async (id: string, name: string) => {
    const ok = await confirm({ title: "删除账号", message: `确定删除「${name}」？历史记录不受影响。`, okText: "删除", danger: true });
    if (ok)
      update((d) => {
        d.accounts = d.accounts.filter((a) => a.id !== id);
      });
  };

  const move = (i: number, dir: -1 | 1) =>
    update((d) => {
      const j = i + dir;
      if (j < 0 || j >= d.accounts.length) return;
      [d.accounts[i], d.accounts[j]] = [d.accounts[j], d.accounts[i]];
    });

  return (
    <div className="page settings-page">
      <div className="settings-shell">
        <aside className="card settings-nav" data-tauri-drag-region="false">
          <div className="ai-sidebar-title settings-nav-title">设置</div>
          <div className="settings-nav-list">
            {SETTINGS_TABS.map((item) => {
              const badge = tabStatus(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`settings-nav-item${tab === item.key ? " active" : ""}`}
                  onClick={() => selectTab(item.key)}
                >
                  <div className="settings-nav-top">
                    <span className="settings-nav-label">{item.label}</span>
                    {badge && (
                      <span className={`settings-nav-badge ${badge.tone}`}>
                        {badge.tone !== "muted" && <span className="settings-nav-dot" />}
                        {badge.label}
                      </span>
                    )}
                  </div>
                  <span className="settings-nav-desc">{item.desc}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="settings-content" data-tauri-drag-region="false">
          <div className="settings-content-inner">
            {tab === "cloud" && <CloudSyncCard />}

            {tab === "rates" && (
              <section className="card">
        <div className="card-head">
          <h2>金价与点卡</h2>
          <div className="seg small-seg" role="group" aria-label="金价输入方式">
            <button type="button" className={goldMode === "ratio" ? "active" : ""} onClick={() => setMode("ratio")}>
              按比例
            </button>
            <button type="button" className={goldMode === "unit" ? "active" : ""} onClick={() => setMode("unit")}>
              按单价
            </button>
          </div>
        </div>
        <div className="settings-form-grid">
          {goldMode === "ratio" ? (
            <div className="field">
              <label>金价：1 元 = 多少梦幻币</label>
              <WanInput value={gold} onChange={onGoldChange} onEnter={saveRates} />
            </div>
          ) : (
            <div className="field">
              <label>金价单价（如 0.066 元/万两）</label>
              <div className="input-unit unit-wide">
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="例如 0.066"
                  value={unitPrice}
                  onChange={(e) => onUnitPriceChange(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveRates()}
                />
                <span>元/万两</span>
              </div>
            </div>
          )}
          <div className="field">
            <label>点卡：1 元 = 多少点（官方 10 点）</label>
            <div className="input-unit">
              <input type="number" min={0} step="any" value={pointsPerYuan} onChange={(e) => setPointsPerYuan(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveRates()} />
              <span>点</span>
            </div>
          </div>
          <div className="field">
            <label>每号每小时消耗（官方 6 点）</label>
            <div className="input-unit">
              <input type="number" min={0} step="any" value={pointsPerHour} onChange={(e) => setPointsPerHour(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveRates()} />
              <span>点</span>
            </div>
          </div>
        </div>
        <div className="start-row">
          <div className="muted">
            {valid ? (
              <>
                {goldMode === "unit" ? (
                  <>
                    1 元 = <b className="gold">{fmtCoin(goldV)}</b> ·{" "}
                  </>
                ) : (
                  <>
                    约 <b className="gold">{toUnitPrice(goldV)}</b> 元/万两 ·{" "}
                  </>
                )}
                1 点 = <b className="gold">{fmtCoin(coinPerPoint)}</b> 梦幻币 · {n} 个号刷 1 小时 = {fmtPoints(n * pph)} 点 ≈{" "}
                <b className="gold">{fmtCoin(n * pph * coinPerPoint)}</b>
              </>
            ) : (
              "请填写有效数值"
            )}
          </div>
          <div className="row">
            {gold$.available && (
              <button className="btn" onClick={fetchGold} disabled={gold$.loading}>
                {gold$.loading ? "获取中…" : "从藏宝阁获取金价"}
              </button>
            )}
            <button className="btn primary" onClick={saveRates}>
              保存
            </button>
          </div>
        </div>
        {quote && (
          <div className="quote">
            <div>
              <b>{quote.server_name}</b> 梦幻币寄售（共 {quote.total_pages} 页），单价最低的 {quote.listings.length} 单：最低 1 元 ={" "}
              <b className="gold">{fmtCoin(quote.best)}</b>，中位数 1 元 = <b className="gold">{fmtCoin(quote.median)}</b>（已采用中位数）
            </div>
            <div className="quote-list">
              {quote.listings.map((l, i) => (
                <span key={i} className="chip static">
                  {fmtCoin(l.count)} / {(l.price_fen / 100).toFixed(2)} 元
                </span>
              ))}
            </div>
          </div>
        )}
        <p className="muted small">修改只影响之后开刷的场次；已有记录可在「历史记录」里手动修正点卡消耗。</p>
        {db.settings.goldHistory.length > 0 && (
          <div className="gold-history">
            <span className="muted small">最近金价：</span>
            {db.settings.goldHistory.slice(0, 6).map((g) => (
              <span key={g.time} className="chip static">
                {fmtDateTime(g.time)} · {fmtCoin(g.price)}/元{g.source === "cbg" ? " · 藏宝阁" : ""}
              </span>
            ))}
          </div>
        )}
      </section>
            )}

            {tab === "cbg" && (
              <section className="card">
                <h2>藏宝阁</h2>
                <CbgPanel />
              </section>
            )}

            {tab === "hotkeys" && (
              <section className="card">
                <h2>全局快捷键</h2>
                <HotkeySettings errors={hotkeyErrors} />
              </section>
            )}

            {tab === "ai" && <AiSettingsCard />}

            {tab === "vision" && <VisionSettingsCard />}

            {tab === "vault" && <VaultSettingsCard />}

            {tab === "accounts" && (
              <section className="card">
        <div className="card-head">
          <h2>账号</h2>
          <button
            className="btn"
            onClick={() =>
              update((d) => {
                d.accounts.push({ id: uid(), name: `${d.accounts.length + 1}号`, defaultSelected: true });
              })
            }
          >
            ＋ 添加账号
          </button>
        </div>
        <div className="account-list">
          {db.accounts.map((a, i) => (
            <div key={a.id} className="account-item">
              <span className="idx">{i + 1}</span>
              <input
                value={a.name}
                onChange={(e) =>
                  update((d) => {
                    const x = d.accounts.find((y) => y.id === a.id);
                    if (x) x.name = e.target.value;
                  })
                }
              />
              <label className="switch">
                <input
                  type="checkbox"
                  checked={a.defaultSelected}
                  onChange={(e) =>
                    update((d) => {
                      const x = d.accounts.find((y) => y.id === a.id);
                      if (x) x.defaultSelected = e.target.checked;
                    })
                  }
                />
                开刷时默认勾选
              </label>
              <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} title="上移">
                ↑
              </button>
              <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === db.accounts.length - 1} title="下移">
                ↓
              </button>
              <button className="icon-btn del" onClick={() => removeAccount(a.id, a.name)} title="删除">
                ✕
              </button>
            </div>
          ))}
        </div>
      </section>
            )}

            {tab === "data" && (
              <section className="card">
        <h2>数据</h2>
        <p className="muted small">
          记账数据（data.json）与抓鬼日志、战斗阶段档案保存在本地目录，点击立即备份将一并复制到 backups 文件夹：
        </p>
        <code className="path" data-tauri-drag-region="false">{dataDir}</code>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => openDataDir().catch((e) => toast(String(e), "err"))}>
            打开数据目录
          </button>
          <button
            className="btn"
            onClick={() =>
              backupDB(stampNow())
                .then((p) => toast(`已备份到 ${p}`))
                .catch((e) => toast(String(e), "err"))
            }
          >
            立即备份
          </button>
        </div>
      </section>
            )}

            {tab === "about" && <UpdateSettingsCard updater={updater} />}
          </div>
        </div>
      </div>
    </div>
  );
}
