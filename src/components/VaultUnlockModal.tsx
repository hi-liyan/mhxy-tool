import { useEffect, useState } from "react";
import { vault } from "../storage";
import type { VaultStatus } from "../types";
import { Modal, useUi } from "./ui";

export function VaultUnlockModal({
  open,
  status,
  onClose,
  onUnlocked,
}: {
  open: boolean;
  status: VaultStatus | null;
  onClose: () => void;
  onUnlocked: (nextStatus: VaultStatus) => void;
}) {
  const { toast } = useUi();
  const [serverUrl, setServerUrl] = useState("");
  const [email, setEmail] = useState("");
  const [masterPassword, setMasterPassword] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !status) return;
    setServerUrl(status.config.serverUrl ?? status.bwServerUrl ?? "");
    setEmail(status.config.email ?? status.bwUserEmail ?? "");
    setMasterPassword("");
    setTwoFactorCode("");
  }, [open, status]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim()) {
      toast("请先填写 Vaultwarden 服务器地址", "err");
      return;
    }
    if (!masterPassword) {
      toast("请输入 Bitwarden 主密码", "err");
      return;
    }
    setBusy(true);
    try {
      const next = await vault.unlock({
        serverUrl: serverUrl.trim(),
        email: email.trim() || undefined,
        masterPassword,
        twoFactorCode: twoFactorCode.trim() || undefined,
      });
      setMasterPassword("");
      setTwoFactorCode("");
      toast("私密笔记已解锁");
      onUnlocked(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "err");
    } finally {
      setBusy(false);
    }
  };

  const needsLogin = !status || status.bwAuthStatus === "unauthenticated";

  if (!open) return null;

  return (
    <Modal onClose={() => !busy && onClose()} title="解锁私密笔记" width={420}>
      <form className="form-grid" onSubmit={handleSubmit}>
        <p className="muted small">
          通过本地官方 <code>bw</code> CLI 连接自部署 Vaultwarden 获取解密密钥，主密码与明文密钥仅保存在安全内存中。
        </p>

        {needsLogin && (
          <>
            <label className="field">
              <span>Vaultwarden 服务器地址</span>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://vault.example.com"
                disabled={busy}
              />
            </label>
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
          </>
        )}

        <label className="field">
          <span>Bitwarden 主密码</span>
          <input
            type="password"
            value={masterPassword}
            onChange={(e) => setMasterPassword(e.target.value)}
            placeholder="请输入主密码"
            autoFocus
            disabled={busy}
          />
        </label>

        {needsLogin && (
          <label className="field">
            <span>两步验证码（如开启了 2FA 可选填）</span>
            <input
              type="text"
              value={twoFactorCode}
              onChange={(e) => setTwoFactorCode(e.target.value)}
              placeholder="可选"
              disabled={busy}
            />
          </label>
        )}

        <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn btn-p" disabled={busy}>
            {busy ? "解锁中…" : "解锁"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
