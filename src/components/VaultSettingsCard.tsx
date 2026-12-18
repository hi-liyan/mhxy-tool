import { useCallback, useEffect, useRef, useState } from "react";
import { vault } from "../storage";
import type { VaultConfig, VaultLockPolicy, VaultStatus } from "../types";
import { Modal, useUi } from "./ui";

const LOCK_POLICY_OPTIONS: { value: VaultLockPolicy; label: string; desc: string }[] = [
  { value: "on_close", label: "关闭加密笔记后立即失效", desc: "适合公共电脑 / 共享环境，离开即销毁内存密钥" },
  { value: "15m", label: "15 分钟无操作后锁定", desc: "Bitwarden 常用短时有效，兼顾安全与连续编辑" },
  { value: "1h", label: "1 小时无操作后锁定", desc: "适合个人电脑较长时间连续使用" },
  { value: "4h", label: "4 小时无操作后锁定", desc: "半天内无需重复输入主密码" },
  { value: "until_exit", label: "本次启动期间始终有效", desc: "直到彻底退出应用前均保持解锁，重启后需重输主密码" },
];

export function VaultSettingsCard() {
  const { toast, confirm } = useUi();
  const initialStatus = vault.available ? vault.getCachedStatus() : null;
  const [status, setStatus] = useState<VaultStatus | null>(initialStatus);
  const [loading, setLoading] = useState<boolean>(() => vault.available && !initialStatus);
  const [checking, setChecking] = useState<boolean>(false);
  const [busy, setBusy] = useState(false);

  const [serverUrl, setServerUrl] = useState(() => initialStatus?.config.serverUrl ?? initialStatus?.bwServerUrl ?? "");
  const [bwPath, setBwPath] = useState(() => initialStatus?.config.bwPath ?? "");
  const [email, setEmail] = useState(() => initialStatus?.config.email ?? initialStatus?.bwUserEmail ?? "");
  const [masterPassword, setMasterPassword] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [need2fa, setNeed2fa] = useState(false);
  const [lockPolicy, setLockPolicy] = useState<VaultLockPolicy>(() => initialStatus?.config.lockPolicy ?? "15m");
  const [cacheDekDpapi, setCacheDekDpapi] = useState(() => initialStatus?.config.cacheDekDpapi ?? false);
  const formDirtyRef = useRef(false);

  const [migrateOpen, setMigrateOpen] = useState(false);
  const [newServerUrl, setNewServerUrl] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newMasterPassword, setNewMasterPassword] = useState("");
  const [newTwoFactorCode, setNewTwoFactorCode] = useState("");
  const [migrateNeed2fa, setMigrateNeed2fa] = useState(false);

  const applyStatusToForm = useCallback((st: VaultStatus) => {
    setServerUrl(st.config.serverUrl ?? st.bwServerUrl ?? "");
    setBwPath(st.config.bwPath ?? "");
    setEmail(st.config.email ?? st.bwUserEmail ?? "");
    setLockPolicy(st.config.lockPolicy);
    setCacheDekDpapi(st.config.cacheDekDpapi);
  }, []);

  const refreshStatus = useCallback(
    async (silent = Boolean(vault.getCachedStatus())) => {
      if (!vault.available) {
        setLoading(false);
        return;
      }
      setChecking(true);
      try {
        const st = await vault.status();
        setStatus(st);
        if (!formDirtyRef.current) {
          applyStatusToForm(st);
        }
      } catch (e) {
        if (!silent) {
          toast(e instanceof Error ? e.message : String(e), "err");
        }
      } finally {
        setLoading(false);
        setChecking(false);
      }
    },
    [applyStatusToForm, toast],
  );

  useEffect(() => {
    void refreshStatus(Boolean(vault.getCachedStatus()));
    const onUpdate = () => {
      const cached = vault.getCachedStatus();
      if (cached) {
        setStatus(cached);
        if (!formDirtyRef.current) {
          applyStatusToForm(cached);
        }
        setLoading(false);
      } else {
        void refreshStatus(true);
      }
    };
    window.addEventListener(vault.EVENT, onUpdate);
    return () => window.removeEventListener(vault.EVENT, onUpdate);
  }, [applyStatusToForm, refreshStatus]);

  if (!vault.available) {
    return (
      <section className="card">
        <h2>加密笔记（Vaultwarden）</h2>
        <p className="muted">
          加密笔记加解密依赖官方 Bitwarden CLI（<code>bw</code>）与桌面端安全内存，浏览器预览模式暂不支持。请在桌面端应用中使用。
        </p>
      </section>
    );
  }

  const saveConfig = async (override?: Partial<VaultConfig>) => {
    setBusy(true);
    try {
      const next: VaultConfig = {
        serverUrl: serverUrl.trim() || null,
        bwPath: bwPath.trim() || null,
        email: email.trim() || null,
        lockPolicy: override?.lockPolicy ?? lockPolicy,
        cacheDekDpapi: override?.cacheDekDpapi ?? cacheDekDpapi,
      };
      const st = await vault.saveConfig(next);
      formDirtyRef.current = false;
      setStatus(st);
      toast("Vaultwarden 设置已保存");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim()) {
      toast("请填写 Vaultwarden 服务器地址", "err");
      return;
    }
    if (!masterPassword) {
      toast("请输入 Bitwarden 主密码", "err");
      return;
    }
    setBusy(true);
    try {
      const st = await vault.unlock({
        serverUrl: serverUrl.trim(),
        email: email.trim() || undefined,
        masterPassword,
        twoFactorCode: twoFactorCode.trim() || undefined,
      });
      formDirtyRef.current = false;
      setStatus(st);
      setMasterPassword("");
      setTwoFactorCode("");
      setNeed2fa(false);
      toast("加密笔记保险库已解锁");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("NEED_2FA:")) {
        setNeed2fa(true);
        toast(msg.slice("NEED_2FA:".length), "err");
      } else {
        toast(msg, "err");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    setBusy(true);
    try {
      const st = await vault.lock();
      setStatus(st);
      toast("已立即锁定，内存密钥已清除");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const handleClearCache = async () => {
    const ok = await confirm({
      title: "清除本机密钥缓存",
      message: "清除后将删除保存在 Windows 凭据管理器中的加密密钥并立即锁定，下次查看加密笔记需重新输入 Bitwarden 主密码。",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const st = await vault.clearCachedDek();
      setStatus(st);
      toast("已清除本机缓存密钥");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    const ok = await confirm({
      title: "退出 Vaultwarden 账号",
      message: "退出后会清除本机 bw 会话、内存密钥及 DPAPI 缓存密钥（不会删除本地或云端的密文笔记）。",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const st = await vault.logout();
      setStatus(st);
      toast("已退出 Vaultwarden 账号");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const handleMigrate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newServerUrl.trim() || !newEmail.trim() || !newMasterPassword) {
      toast("请完整填写新服务器地址、邮箱和主密码", "err");
      return;
    }
    setBusy(true);
    try {
      const list = await vault.migrateServer({
        newServerUrl: newServerUrl.trim(),
        newEmail: newEmail.trim(),
        newMasterPassword,
        twoFactorCode: newTwoFactorCode.trim() || undefined,
      });
      setMigrateOpen(false);
      setNewMasterPassword("");
      setNewTwoFactorCode("");
      setMigrateNeed2fa(false);
      toast(`迁移完成，已重加密并同步 ${list.length} 条笔记记录`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("NEED_2FA:")) {
        setMigrateNeed2fa(true);
        toast(msg.slice("NEED_2FA:".length), "err");
      } else {
        toast(msg, "err");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>加密笔记（Vaultwarden / Bitwarden）</h2>
          {loading && !status ? (
            <span className="pill muted">检测中…</span>
          ) : (
            status && (
              <span className={`pill ${status.unlocked ? "ok" : "warn"}`}>
                {status.unlocked ? "已解锁" : "未解锁"}
                {checking ? " · 核验中" : ""}
              </span>
            )
          )}
        </div>
        <p className="muted small">
          加密笔记在本地和 InMood 云端始终以 <code>AES-256-GCM</code> 密文保存，加密密钥由自部署 Vaultwarden 通过官方 <code>bw</code> CLI 托管。
        </p>

        <div className="form" style={{ marginTop: 12 }}>
          <label className="field">
            <span>
              bw CLI 状态：
              {!status ? (
                <strong style={{ marginLeft: 6 }}>正在检测 bw CLI…</strong>
              ) : status.bwAvailable ? (
                <strong style={{ marginLeft: 6 }}>可用（{status.bwResolvedPath}）</strong>
              ) : (
                <strong style={{ marginLeft: 6 }}>未检测到 bw，请安装或指定路径</strong>
              )}
            </span>
            <input
              type="text"
              value={bwPath}
              onChange={(e) => {
                formDirtyRef.current = true;
                setBwPath(e.target.value);
              }}
              placeholder="可选：自定义 bw.exe 完整路径（留空则自动从系统 PATH 查找）"
              disabled={busy}
            />
            <small className="muted">
              Windows 可在终端运行 <code>winget install Bitwarden.CLI</code> 安装官方 CLI，安装后重启应用或重新检测即可使用。
            </small>
          </label>

          <label className="field">
            <span>Vaultwarden 服务器地址</span>
            <input
              type="url"
              value={serverUrl}
              onChange={(e) => {
                formDirtyRef.current = true;
                setServerUrl(e.target.value);
              }}
              placeholder="https://vault.example.com"
              disabled={busy}
            />
          </label>

          <div className="row" style={{ gap: 10 }}>
            <button type="button" className="btn" onClick={() => saveConfig()} disabled={busy}>
              保存连接配置
            </button>
            {status?.bwAuthStatus !== "unauthenticated" && (
              <button type="button" className="btn" onClick={handleLogout} disabled={busy}>
                退出 Vaultwarden 账号
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="card">
        <h2>解锁与安全策略</h2>
        <div className="form" style={{ marginTop: 12 }}>
          <label className="field">
            <span>密钥有效时长（适用个人电脑 / 公共环境）</span>
            <select
              value={lockPolicy}
              onChange={(e) => {
                const nextPolicy = e.target.value as VaultLockPolicy;
                setLockPolicy(nextPolicy);
                void saveConfig({ lockPolicy: nextPolicy });
              }}
              disabled={busy}
            >
              {LOCK_POLICY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <small className="muted">
              {LOCK_POLICY_OPTIONS.find((o) => o.value === lockPolicy)?.desc}
            </small>
          </label>

          <label className="switch">
            <input
              type="checkbox"
              checked={cacheDekDpapi}
              onChange={(e) => {
                const checked = e.target.checked;
                setCacheDekDpapi(checked);
                void saveConfig({ cacheDekDpapi: checked });
              }}
              disabled={busy}
            />
            允许将密钥缓存到本机 Windows 凭据管理器（DPAPI）（仅限个人电脑，公共环境请勿开启）
          </label>

          {(status?.unlocked || status?.hasCachedDek) && (
            <div className="row" style={{ gap: 10 }}>
              {status?.unlocked && (
                <button type="button" className="btn" onClick={handleLock} disabled={busy}>
                  立即锁定
                </button>
              )}
              {status?.hasCachedDek && (
                <button type="button" className="btn" onClick={handleClearCache} disabled={busy}>
                  清除本机缓存密钥
                </button>
              )}
              {status?.unlocked && (
                <button type="button" className="btn" onClick={() => setMigrateOpen(true)} disabled={busy}>
                  换绑服务器并重加密迁移
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {!status?.unlocked && (
        <section className="card">
          <h2>连接并解锁保险库</h2>
          <form className="form" onSubmit={handleUnlock} style={{ marginTop: 12 }}>
            <label className="field">
              <span>Vaultwarden 账号邮箱</span>
              <input
                type="email"
                value={email}
                onChange={(e) => {
                  formDirtyRef.current = true;
                  setEmail(e.target.value);
                }}
                placeholder="name@example.com"
                disabled={busy}
              />
            </label>
            <label className="field">
              <span>Bitwarden 主密码</span>
              <input
                type="password"
                value={masterPassword}
                onChange={(e) => setMasterPassword(e.target.value)}
                placeholder="仅传入本地 bw CLI，不保存、不上传"
                disabled={busy}
              />
            </label>
            {need2fa && (
              <label className="field">
                <span>两步验证码</span>
                <input
                  type="text"
                  value={twoFactorCode}
                  onChange={(e) => setTwoFactorCode(e.target.value)}
                  placeholder="请输入 6 位动态验证码"
                  autoFocus
                  disabled={busy}
                />
              </label>
            )}
            <div>
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? "正在连接解锁…" : "登录并解锁"}
              </button>
            </div>
          </form>
        </section>
      )}

      {migrateOpen && (
        <Modal
          onClose={() => !busy && setMigrateOpen(false)}
          title="换绑 Vaultwarden 服务器并迁移"
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMigrateOpen(false)} disabled={busy}>
                取消
              </button>
              <button type="submit" form="vault-migrate-form" className="btn primary" disabled={busy}>
                {busy ? "正在迁移重加密…" : "确认迁移"}
              </button>
            </>
          }
        >
        <form id="vault-migrate-form" className="form" onSubmit={handleMigrate}>
          <p className="muted small">
            将使用当前已解锁的旧密钥解密全部加密笔记，并在新服务器生成或拉取新密钥后批量重加密。若新服务器已通过 Bitwarden 导入旧密钥条目，直接“退出账号并重登新服”即可，无需重加密。
          </p>
          <label className="field">
            <span>新 Vaultwarden 服务器地址</span>
            <input
              type="url"
              value={newServerUrl}
              onChange={(e) => setNewServerUrl(e.target.value)}
              placeholder="https://new-vault.example.com"
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>新服务器账号邮箱</span>
            <input
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="name@example.com"
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>新服务器主密码</span>
            <input
              type="password"
              value={newMasterPassword}
              onChange={(e) => setNewMasterPassword(e.target.value)}
              disabled={busy}
            />
          </label>
          {migrateNeed2fa && (
            <label className="field">
              <span>两步验证码</span>
              <input
                type="text"
                value={newTwoFactorCode}
                onChange={(e) => setNewTwoFactorCode(e.target.value)}
                placeholder="请输入 6 位动态验证码"
                autoFocus
                disabled={busy}
              />
            </label>
          )}
        </form>
        </Modal>
      )}
    </>
  );
}
