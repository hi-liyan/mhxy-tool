import { useEffect, useId, useState } from "react";
import { vault } from "../storage";
import type { VaultStatus } from "../types";
import { Modal, useUi } from "./ui";

export type VaultUnlockMode = "unlock" | "create";

export function VaultUnlockModal({
  open,
  mode,
  status,
  onClose,
  onUnlocked,
  onGoSettings,
}: {
  open: boolean;
  mode: VaultUnlockMode;
  status: VaultStatus | null;
  onClose: () => void;
  onUnlocked: (nextStatus: VaultStatus) => void;
  onGoSettings?: () => void;
}) {
  const { toast } = useUi();
  const formId = useId();
  const [email, setEmail] = useState("");
  const [masterPassword, setMasterPassword] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [need2fa, setNeed2fa] = useState(false);
  const [busy, setBusy] = useState(false);

  const configuredServerUrl = (status?.config.serverUrl ?? status?.bwServerUrl ?? "").trim();
  const isConfigured = Boolean(configuredServerUrl);
  const needsLogin = !status || status.bwAuthStatus === "unauthenticated";
  const modalTitle = mode === "create" ? "新建加密笔记" : "解锁加密笔记";

  useEffect(() => {
    if (!open || !status) return;
    setEmail(status.config.email ?? status.bwUserEmail ?? "");
    setMasterPassword("");
    setTwoFactorCode("");
    setNeed2fa(false);
  }, [open, status]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configuredServerUrl) {
      toast("请先前往设置完成保险库连接配置", "err");
      return;
    }
    if (!masterPassword) {
      toast("请输入主密码", "err");
      return;
    }
    setBusy(true);
    try {
      const next = await vault.unlock({
        serverUrl: configuredServerUrl,
        email: email.trim() || undefined,
        masterPassword,
        twoFactorCode: twoFactorCode.trim() || undefined,
      });
      setMasterPassword("");
      setTwoFactorCode("");
      setNeed2fa(false);
      toast(mode === "create" ? "已解锁，正在创建加密笔记" : "加密笔记已解锁");
      onUnlocked(next);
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

  if (!isConfigured) {
    return (
      <Modal
        onClose={() => !busy && onClose()}
        title={modalTitle}
        width={420}
        footer={
          <>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onClose();
                onGoSettings?.();
              }}
            >
              前往设置
            </button>
          </>
        }
      >
        <div className="form">
          <p style={{ margin: 0 }}>
            尚未配置保险库连接信息，暂时无法加密或解锁笔记。
          </p>
          <p className="muted small" style={{ margin: 0 }}>
            请先前往「设置 → 加密笔记保险库」完成连接配置。
          </p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      onClose={() => !busy && onClose()}
      title={modalTitle}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={busy}>
            {busy ? "解锁中…" : mode === "create" ? "解锁并新建" : "解锁"}
          </button>
        </>
      }
    >
      <form id={formId} className="form" onSubmit={handleSubmit}>
        <p className="muted small" style={{ margin: 0 }}>
          {mode === "create"
            ? "新建加密笔记前，请先输入主密码解锁保险库。"
            : "请输入主密码解锁保险库，主密码仅用于本次本地解锁，不会被保存。"}
        </p>

        {needsLogin && (
          <label className="field">
            <span>账号邮箱</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              disabled={busy}
            />
          </label>
        )}

        <label className="field">
          <span>主密码</span>
          <input
            type="password"
            value={masterPassword}
            onChange={(e) => setMasterPassword(e.target.value)}
            placeholder="请输入主密码"
            autoFocus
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
      </form>
    </Modal>
  );
}
