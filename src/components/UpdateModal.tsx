import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence } from "motion/react";
import { appUpdater, type UpdateInfo, type UpdateProgress } from "../storage";
import { fmtDateTime } from "../utils";
import { Modal, useUi } from "./ui";

const SKIPPED_VERSION_KEY = "mhxy-skipped-update-version";

function loadSkippedVersion(): string | null {
  try {
    return localStorage.getItem(SKIPPED_VERSION_KEY);
  } catch {
    return null;
  }
}

function saveSkippedVersion(version: string): void {
  try {
    localStorage.setItem(SKIPPED_VERSION_KEY, version);
  } catch {
    // ignore storage errors
  }
}

function fmtBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtPublishedAt(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return fmtDateTime(ms);
}

function progressLabel(progress: UpdateProgress | null): string {
  if (!progress) return "准备下载…";
  if (progress.stage === "verifying") return "正在校验安装包 SHA-256…";
  if (progress.stage === "launching") return "校验通过，正在启动安装程序…";
  const done = fmtBytes(progress.downloaded);
  if (progress.total && progress.total > 0) {
    const pct = Math.min(100, Math.round((progress.downloaded / progress.total) * 100));
    return `正在下载安装包… ${done} / ${fmtBytes(progress.total)} (${pct}%)`;
  }
  return `正在下载安装包… ${done}`;
}

function progressPercent(progress: UpdateProgress | null): number {
  if (!progress) return 0;
  if (progress.stage === "verifying" || progress.stage === "launching") return 100;
  if (!progress.total || progress.total <= 0) return 0;
  return Math.min(100, Math.round((progress.downloaded / progress.total) * 100));
}

export interface UpdaterController {
  available: boolean;
  version: string;
  checking: boolean;
  downloading: boolean;
  progress: UpdateProgress | null;
  info: UpdateInfo | null;
  error: string | null;
  lastCheckedAt: number | null;
  modalOpen: boolean;
  openModal: () => void;
  closeModal: () => void;
  checkNow: (silent?: boolean) => Promise<void>;
  skipCurrent: () => void;
  installNow: () => Promise<void>;
}

export function useAppUpdater(): UpdaterController {
  const { toast } = useUi();
  const [version, setVersion] = useState("");
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const autoCheckedRef = useRef(false);

  useEffect(() => {
    if (!appUpdater.available) return;
    appUpdater.getVersion().then(setVersion).catch(() => {});
  }, []);

  useEffect(() => {
    if (!appUpdater.available) return;
    let active = true;
    const unlistenPromise = listen<UpdateProgress>(appUpdater.EVENT, (e) => {
      if (active) setProgress(e.payload);
    });
    return () => {
      active = false;
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const checkNow = useCallback(
    async (silent = false) => {
      if (!appUpdater.available) {
        if (!silent) toast("仅桌面端支持应用内检查更新", "err");
        return;
      }
      if (checking || downloading) return;
      setChecking(true);
      setError(null);
      try {
        const res = await appUpdater.check();
        setInfo(res);
        setVersion(res.current_version);
        setLastCheckedAt(Date.now());
        if (res.has_update) {
          const skipped = loadSkippedVersion();
          if (!silent || skipped !== res.latest_version) {
            setModalOpen(true);
          }
        } else if (!silent) {
          toast(`当前已是最新版本 v${res.current_version}`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg);
        if (!silent) toast(msg, "err");
      } finally {
        setChecking(false);
      }
    },
    [checking, downloading, toast],
  );

  // 启动后延迟静默检查一次更新，避免拖慢冷启动
  useEffect(() => {
    if (!appUpdater.available || autoCheckedRef.current) return;
    autoCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      void checkNow(true);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [checkNow]);

  const openModal = useCallback(() => {
    if (info?.has_update) setModalOpen(true);
  }, [info]);

  const closeModal = useCallback(() => {
    if (downloading) return;
    setModalOpen(false);
  }, [downloading]);

  const skipCurrent = useCallback(() => {
    if (downloading || !info) return;
    saveSkippedVersion(info.latest_version);
    setModalOpen(false);
    toast(`已跳过 v${info.latest_version} 的启动提醒，仍可在设置中更新`);
  }, [downloading, info, toast]);

  const installNow = useCallback(async () => {
    if (!info || downloading) return;
    setDownloading(true);
    setError(null);
    setProgress({ stage: "downloading", downloaded: 0, total: info.asset_size });
    try {
      await appUpdater.downloadAndInstall(info);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast(msg, "err");
      setDownloading(false);
    }
  }, [downloading, info, toast]);

  return {
    available: appUpdater.available,
    version,
    checking,
    downloading,
    progress,
    info,
    error,
    lastCheckedAt,
    modalOpen,
    openModal,
    closeModal,
    checkNow,
    skipCurrent,
    installNow,
  };
}

export function UpdateModal({ updater }: { updater: UpdaterController }) {
  const { info, modalOpen, downloading, progress, error, closeModal, skipCurrent, installNow } = updater;
  const pct = progressPercent(progress);

  return (
    <AnimatePresence>
      {modalOpen && info && (
        <Modal
          key="app-update-modal"
          title={`发现新版本 v${info.latest_version}`}
          onClose={closeModal}
          width={520}
          footer={
            <>
              <button className="btn" onClick={skipCurrent} disabled={downloading}>
                跳过此版本
              </button>
              <button className="btn" onClick={closeModal} disabled={downloading}>
                稍后再说
              </button>
              <button
                className="btn"
                onClick={() => {
                  appUpdater.openReleasePage(info.release_url).catch(() => {});
                }}
                disabled={downloading}
              >
                去浏览器下载
              </button>
              {info.download_url && (
                <button className="btn primary" onClick={() => void installNow()} disabled={downloading}>
                  {downloading ? "更新中…" : "立即更新"}
                </button>
              )}
            </>
          }
        >
          <div className="update-meta">
            <span>
              当前版本：<b>v{info.current_version}</b> → 最新版本：<b className="gold">v{info.latest_version}</b>
            </span>
            {info.asset_size ? <span className="muted small">安装包大小：{fmtBytes(info.asset_size)}</span> : null}
            {info.published_at ? <span className="muted small">发布于：{fmtPublishedAt(info.published_at)}</span> : null}
          </div>

          <div className="update-notes" data-tauri-drag-region="false">
            {info.notes.trim() ? info.notes : "暂无更新说明。"}
          </div>

          {downloading && (
            <div className="update-progress">
              <div className="update-progress-bar">
                <div className="update-progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="muted small">{progressLabel(progress)}</div>
            </div>
          )}

          {error && <div className="update-err">{error}</div>}

          {!info.download_url && (
            <p className="muted small" style={{ marginTop: 10 }}>
              本次发布未附带可直接运行的 Windows 安装包，请点击「去浏览器下载」手动更新。
            </p>
          )}
        </Modal>
      )}
    </AnimatePresence>
  );
}

export function UpdateSettingsCard({ updater }: { updater: UpdaterController }) {
  const { available, version, checking, downloading, info, error, lastCheckedAt, checkNow, openModal, installNow } = updater;

  return (
    <section className="card">
      <div className="card-head">
        <h2>关于与更新</h2>
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              appUpdater.openReleasePage(info?.release_url).catch(() => {});
            }}
          >
            GitHub 发布页
          </button>
          {available && (
            <button className="btn primary" onClick={() => void checkNow(false)} disabled={checking || downloading}>
              {checking ? "检查中…" : "检查更新"}
            </button>
          )}
        </div>
      </div>

      <div className="update-summary">
        <div>
          当前版本：<b>{version ? `v${version}` : "桌面端获取中"}</b>
        </div>
        {lastCheckedAt && (
          <div className="muted small">上次检查：{fmtDateTime(lastCheckedAt)}</div>
        )}
      </div>

      {!available && (
        <p className="muted small" style={{ marginTop: 10 }}>
          仅桌面端支持应用内自动更新。在浏览器预览模式下，请点击右上角「GitHub 发布页」下载安装包。
        </p>
      )}

      {available && info?.has_update && (
        <div className="update-banner">
          <div className="update-banner-head">
            <div>
              发现新版本 <b className="gold">v{info.latest_version}</b>
              {info.asset_size ? <span className="muted small">（{fmtBytes(info.asset_size)}）</span> : null}
            </div>
            <div className="row">
              <button className="btn" onClick={openModal} disabled={downloading}>
                查看详情
              </button>
              {info.download_url && (
                <button className="btn primary" onClick={() => void installNow()} disabled={downloading}>
                  {downloading ? "更新中…" : "立即更新"}
                </button>
              )}
            </div>
          </div>
          {info.notes.trim() && (
            <div className="update-notes compact" data-tauri-drag-region="false">
              {info.notes}
            </div>
          )}
        </div>
      )}

      {available && info && !info.has_update && (
        <p className="muted small" style={{ marginTop: 10 }}>
          当前已是最新版本（v{info.current_version}）。
        </p>
      )}

      {error && (
        <div className="update-err" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
    </section>
  );
}
