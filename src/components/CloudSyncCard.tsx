import { useState } from "react";
import { useStore, type SyncErrorKind } from "../store";
import { DEFAULT_API_BASE, type SyncStatus } from "../cloudSync";
import { Modal, useUi } from "./ui";

function fmtClock(ms: number | null | undefined): string {
  if (!ms) return "";
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatSyncStatusLabel(
  status: SyncStatus,
  pendingCount: number,
  lastSyncedAt?: number | null,
  errorKind?: SyncErrorKind | null,
): string {
  switch (status) {
    case "local":
      return "本地模式（未登录）";
    case "synced": {
      const clock = fmtClock(lastSyncedAt);
      return clock ? `已同步 · ${clock}` : "云端已同步";
    }
    case "syncing":
      return "正在同步…";
    case "pending":
      return `待同步 (${pendingCount})`;
    case "offline":
      if (errorKind === "server") {
        return pendingCount > 0 ? `同步失败 (${pendingCount})` : "同步失败";
      }
      return pendingCount > 0 ? `离线暂存 (${pendingCount})` : "网络离线";
    case "conflict":
      return "版本冲突，请手动同步";
    case "auth_expired":
      return "登录已过期，请重新登录";
  }
}

export function CloudSyncCard() {
  const { auth, syncStatus, syncError, syncErrorKind, syncedRevision, lastSyncedAt, pendingCount, login, logout, syncNow } = useStore();
  const { confirm, toast } = useUi();
  const [email, setEmail] = useState(auth?.user.email || "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast("请填写账号邮箱和密码", "err");
      return;
    }
    setBusy(true);
    try {
      await login(DEFAULT_API_BASE, email.trim(), password);
      setPassword("");
      toast("登录成功");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "err");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    const msg =
      pendingCount > 0
        ? `当前仍有 ${pendingCount} 批操作尚未同步到云端，退出后将切回本地 data.json（未同步队列会保留在本地缓存中，下次登录同一账号可继续同步）。确定退出？`
        : "退出登录后将切换回本地 data.json 记账模式，云端数据不会丢失。确定退出？";
    const ok = await confirm({ title: "退出云同步账号", message: msg, okText: "退出登录" });
    if (!ok) return;
    await logout();
    toast("已退出登录，当前为本地模式");
  };

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      await syncNow();
      toast("云端同步完成");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card span-2">
      <div className="card-head">
        <h2>云同步与账号</h2>
        <span className="muted small sync-status-label" title={auth ? `内部版本 v${syncedRevision}` : undefined}>
          {formatSyncStatusLabel(syncStatus, pendingCount, lastSyncedAt, syncErrorKind)}
        </span>
      </div>

      {!auth ? (
        <form className="form" onSubmit={handleLogin}>
          <p className="muted small">
            未登录时所有数据仅保存在本地 data.json；登录后将自动同步至 InMood 云端，方便在 Web 端使用 AI 助手统计分析并优化玩法。
          </p>
          <div className="row">
            <div className="field" style={{ flex: 1 }}>
              <span>账号邮箱</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                disabled={busy}
              />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <span>密码</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入登录密码"
                disabled={busy}
              />
            </div>
          </div>
          <div className="row">
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "登录中…" : "登录并开启云同步"}
            </button>
          </div>
        </form>
      ) : (
        <div className="form">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div>
                当前账号：<b>{auth.user.email}</b>
              </div>
              <div className="muted small" title={`内部版本 v${syncedRevision}`}>
                {lastSyncedAt ? `最近同步：${fmtClock(lastSyncedAt)}` : "云端已连接"}
                {pendingCount > 0 ? ` · 待同步批次：${pendingCount}` : ""}
              </div>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn sync-now-btn"
                onClick={handleSyncNow}
                disabled={busy || syncStatus === "syncing"}
              >
                {busy || syncStatus === "syncing" ? "同步中…" : "立即同步"}
              </button>
              <button type="button" className="btn danger" onClick={handleLogout} disabled={busy}>
                退出登录
              </button>
            </div>
          </div>
          <p className="muted small sync-error-slot" aria-live="polite">
            {syncError ? `同步提示：${syncError}` : "\u00A0"}
          </p>
        </div>
      )}
    </section>
  );
}

export function FirstLoginMergeModal() {
  const { firstLoginChoice, resolveFirstLogin, cancelFirstLogin } = useStore();
  const { confirm, toast } = useUi();
  const [busy, setBusy] = useState(false);

  if (!firstLoginChoice) return null;

  const choose = async (strategy: "cloud" | "merge" | "local") => {
    if (strategy === "local" && !firstLoginChoice.cloudEmpty) {
      const ok = await confirm({
        title: "确认覆盖云端数据",
        message: "云端已有历史记账数据，以本地覆盖将替换云端现有记录（本地会先自动备份）。确定继续？",
        okText: "确认覆盖",
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await resolveFirstLogin(strategy);
      toast(
        strategy === "cloud"
          ? "已加载云端记账数据"
          : strategy === "merge"
            ? "已完成本地与云端数据合并并同步"
            : "已将本地数据同步至云端",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="检测到本地记账数据" onClose={() => { if (!busy) void cancelFirstLogin(); }}>
      <div className="form">
        <p>
          当前设备本地已有 {firstLoginChoice.local.sessions.length} 场刷本记录、
          {firstLoginChoice.local.items.length} 个自定义物品；
          {firstLoginChoice.cloudEmpty
            ? "云端当前为空。"
            : `云端已有 ${firstLoginChoice.cloud.sessions.length} 场记录（v${firstLoginChoice.cloudRevision}）。`}
        </p>
        <p className="muted small">
          无论选择哪种方式，本地原有 data.json 都不会被删除（合并或上传前还会自动备份）。
        </p>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {!firstLoginChoice.cloudEmpty && (
            <button type="button" className="btn primary" disabled={busy} onClick={() => choose("merge")}>
              智能合并（按 ID 去重）
            </button>
          )}
          {!firstLoginChoice.cloudEmpty && (
            <button type="button" className="btn" disabled={busy} onClick={() => choose("cloud")}>
              使用云端数据
            </button>
          )}
          <button
            type="button"
            className={firstLoginChoice.cloudEmpty ? "btn primary" : "btn danger"}
            disabled={busy}
            onClick={() => choose("local")}
          >
            {firstLoginChoice.cloudEmpty ? "上传本地数据到云端" : "用本地覆盖云端"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void cancelFirstLogin()}>
            取消登录
          </button>
        </div>
      </div>
    </Modal>
  );
}
