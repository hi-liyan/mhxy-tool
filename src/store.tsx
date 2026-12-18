import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DB, Item } from "./types";
import { backupDB, loadDB, saveDB } from "./storage";
import { BUILTIN_CATALOG } from "./itemCatalog";
import {
  AuthExpiredError,
  bootstrapCloudLedger,
  clearAuthSession,
  diffDBToSyncOps,
  fetchCloudLedger,
  isLocalNonEmpty,
  loadAuthSession,
  loadCloudState,
  loginWithEmail,
  mergeDBs,
  newOpId,
  pushSyncOps,
  saveCloudState,
  subscribeCloudEvents,
  SyncConflictError,
  type AuthSession,
  type CloudState,
  type SyncStatus,
} from "./cloudSync";
import { isTauri } from "@tauri-apps/api/core";
import { stampNow } from "./utils";

const icons = import.meta.glob("./assets/items/*.{png,jpg,gif}", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

export interface FirstLoginChoiceState {
  local: DB;
  cloud: DB;
  cloudRevision: number;
  cloudEmpty: boolean;
}

interface StoreValue {
  db: DB;
  items: Item[];
  /** 在 db 的深拷贝上修改，然后自动保存/同步 */
  update: (fn: (draft: DB) => void) => void;
  saveError: string | null;
  // 云同步相关状态与操作
  auth: AuthSession | null;
  syncStatus: SyncStatus;
  syncError: string | null;
  syncedRevision: number;
  pendingCount: number;
  firstLoginChoice: FirstLoginChoiceState | null;
  login: (serverUrl: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  syncNow: () => Promise<void>;
  resolveFirstLogin: (strategy: "cloud" | "merge" | "local") => Promise<void>;
  cancelFirstLogin: () => Promise<void>;
}

const SYNC_DEBOUNCE_MS = 2_000;

const StoreCtx = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [auth, setAuth] = useState<AuthSession | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncedRevision, setSyncedRevision] = useState<number>(0);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [firstLoginChoice, setFirstLoginChoice] = useState<FirstLoginChoiceState | null>(null);

  const dbRef = useRef<DB | null>(null);
  const authRef = useRef<AuthSession | null>(null);
  const cloudStateRef = useRef<CloudState | null>(null);
  const flushingRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const syncDebounceTimerRef = useRef<number | null>(null);
  const dirtyBaseSnapshotRef = useRef<DB | null>(null);
  const pendingRemotePullRef = useRef(false);

  const items = useMemo(() => db ? [
    ...BUILTIN_CATALOG.map((item): Item => ({
      id: item.id, name: item.name,
      description: item.description ?? undefined, origin: "system",
      value: db.builtinValues[item.id] ?? 0, image: item.iconPath ? icons[item.iconPath] : undefined, createdAt: 0,
    })),
    ...db.items.map((item): Item => ({ ...item, origin: "user" })),
  ] : [], [db]);

  const clearRetryTimer = () => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  const clearDebounceTimer = useCallback(() => {
    if (syncDebounceTimerRef.current !== null) {
      window.clearTimeout(syncDebounceTimerRef.current);
      syncDebounceTimerRef.current = null;
    }
  }, []);

  const applyActiveDB = useCallback((next: DB) => {
    dbRef.current = next;
    setDb(next);
  }, []);

  const updateAuthState = useCallback((nextAuth: AuthSession | null) => {
    authRef.current = nextAuth;
    setAuth(nextAuth);
  }, []);

  const flushOutbox = useCallback(async (pullIfIdle = false) => {
    if (flushingRef.current) return;
    const session = authRef.current;
    const cs = cloudStateRef.current;
    if (!session || !cs) return;

    flushingRef.current = true;
    clearRetryTimer();

    try {
      if (cs.pendingBatches.length > 0) {
        setSyncStatus("syncing");
        setSyncError(null);

        while (cs.pendingBatches.length > 0) {
          const currentSession = authRef.current;
          if (!currentSession) break;
          const batch = cs.pendingBatches[0];

          const res = await pushSyncOps(
            currentSession,
            cs.syncedRevision,
            batch.opId,
            batch.ops,
            updateAuthState,
          );
          cs.syncedRevision = res.revision;
          cs.pendingBatches.shift();
          await saveCloudState(cs);
          setSyncedRevision(cs.syncedRevision);
          setPendingCount(cs.pendingBatches.length);
        }
      } else if (pullIfIdle && dirtyBaseSnapshotRef.current === null) {
        setSyncStatus("syncing");
        setSyncError(null);
        const remote = await fetchCloudLedger(session, updateAuthState);
        if (
          remote.revision !== cs.syncedRevision &&
          cs.pendingBatches.length === 0 &&
          dirtyBaseSnapshotRef.current === null
        ) {
          cs.syncedRevision = remote.revision;
          cs.snapshot = remote.ledger;
          await saveCloudState(cs);
          applyActiveDB(remote.ledger);
          setSyncedRevision(remote.revision);
        }
      }

      retryAttemptRef.current = 0;
      if (dirtyBaseSnapshotRef.current !== null || cs.pendingBatches.length > 0) {
        setSyncStatus("pending");
      } else {
        setSyncStatus("synced");
      }
      setSyncError(null);
    } catch (e) {
      if (e instanceof AuthExpiredError) {
        setSyncStatus("auth_expired");
        setSyncError(e.message);
      } else if (e instanceof SyncConflictError) {
        // 版本冲突：拉取云端最新快照并与待同步队列后的本地状态对比处理
        try {
          const currentSession = authRef.current;
          if (currentSession) {
            clearDebounceTimer();
            dirtyBaseSnapshotRef.current = null;
            const remote = await fetchCloudLedger(currentSession, updateAuthState);
            const merged = mergeDBs(cs.snapshot, remote.ledger);
            const diffOps = diffDBToSyncOps(remote.ledger, merged);
            cs.syncedRevision = remote.revision;
            cs.snapshot = merged;
            cs.pendingBatches = diffOps.length > 0 ? [{ opId: newOpId(), ops: diffOps, createdAt: Date.now() }] : [];
            await saveCloudState(cs);
            applyActiveDB(merged);
            setSyncedRevision(cs.syncedRevision);
            setPendingCount(cs.pendingBatches.length);

            if (cs.pendingBatches.length > 0) {
              setSyncStatus("pending");
              setSyncError("检测到多端更新，已自动合并并准备重传");
            } else {
              setSyncStatus("synced");
              setSyncError(null);
            }
          }
        } catch (inner) {
          setSyncStatus("conflict");
          setSyncError(inner instanceof Error ? inner.message : String(inner));
        }
      } else {
        setSyncStatus("offline");
        setSyncError(e instanceof Error ? e.message : String(e));
        const delayMs = Math.min(30_000, 2_000 * Math.pow(2, retryAttemptRef.current));
        retryAttemptRef.current = Math.min(retryAttemptRef.current + 1, 4);
        retryTimerRef.current = window.setTimeout(() => {
          void flushOutbox(false);
        }, delayMs);
      }
    } finally {
      flushingRef.current = false;
    }
  }, [applyActiveDB, clearDebounceTimer, updateAuthState]);

  const commitPendingEdits = useCallback(async (): Promise<boolean> => {
    clearDebounceTimer();
    const cs = cloudStateRef.current;
    const base = dirtyBaseSnapshotRef.current;
    if (!cs || !base) return false;
    dirtyBaseSnapshotRef.current = null;

    const ops = diffDBToSyncOps(base, cs.snapshot);
    if (ops.length > 0) {
      cs.pendingBatches.push({ opId: newOpId(), ops, createdAt: Date.now() });
      setPendingCount(cs.pendingBatches.length);
      setSyncStatus("pending");
    }
    await saveCloudState(cs);
    return ops.length > 0;
  }, [clearDebounceTimer]);

  // 初始化：优先检查是否有已登录的云端会话；未登录则保持纯本地模式
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await loadAuthSession();
        if (cancelled) return;
        if (session) {
          const cached = await loadCloudState(session.user.id);
          if (cancelled) return;
          if (cached) {
            updateAuthState(session);
            cloudStateRef.current = cached;
            setSyncedRevision(cached.syncedRevision);
            setPendingCount(cached.pendingBatches.length);
            setSyncStatus(cached.pendingBatches.length > 0 ? "pending" : "synced");
            applyActiveDB(cached.snapshot);
            void flushOutbox(true);
            return;
          }
          // 存在凭证但缺少本地缓存时，向云端拉取
          updateAuthState(session);
          const remote = await fetchCloudLedger(session, updateAuthState);
          if (cancelled) return;
          const fresh: CloudState = {
            userId: session.user.id,
            syncedRevision: remote.revision,
            snapshot: remote.ledger,
            pendingBatches: [],
          };
          await saveCloudState(fresh);
          cloudStateRef.current = fresh;
          setSyncedRevision(remote.revision);
          setPendingCount(0);
          setSyncStatus("synced");
          applyActiveDB(remote.ledger);
          return;
        }

        const localDb = await loadDB();
        if (cancelled) return;
        setSyncStatus("local");
        applyActiveDB(localDb);
      } catch (e) {
        if (!cancelled) setLoadError(String(e));
      }
    })();
    return () => {
      cancelled = true;
      clearRetryTimer();
      clearDebounceTimer();
    };
  }, [applyActiveDB, clearDebounceTimer, flushOutbox, updateAuthState]);

  // 页面隐藏或即将关闭时，立即将防抖中的变更落盘并触发同步，避免丢失最近输入
  useEffect(() => {
    const flushNow = () => {
      if (!authRef.current || dirtyBaseSnapshotRef.current === null) return;
      commitPendingEdits()
        .then((hasOps) => {
          const shouldPull = pendingRemotePullRef.current;
          pendingRemotePullRef.current = false;
          if (hasOps || shouldPull) void flushOutbox(shouldPull);
        })
        .catch((e) => setSaveError(String(e)));
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    window.addEventListener("beforeunload", flushNow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", flushNow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [commitPendingEdits, flushOutbox]);

  // 已登录且完成首次引导后，建立 SSE 实时推送订阅，收到远端版本变更立即自动拉取/合并
  useEffect(() => {
    if (!auth || firstLoginChoice) return;
    return subscribeCloudEvents(
      () => authRef.current,
      (remoteRev) => {
        const cs = cloudStateRef.current;
        if (!cs) return;
        if (remoteRev > cs.syncedRevision) {
          // 正在编辑（存在未提交的防抖变更）时先记下远端有更新，待输入停顿后一起同步合并，避免打断中文输入法
          if (dirtyBaseSnapshotRef.current !== null) {
            pendingRemotePullRef.current = true;
            return;
          }
          void flushOutbox(true);
        }
      },
      updateAuthState,
      (msg) => {
        setSyncStatus("auth_expired");
        setSyncError(msg);
      },
    );
  }, [auth?.user.id, auth?.serverUrl, firstLoginChoice, flushOutbox, updateAuthState]);

  const update = useCallback((fn: (draft: DB) => void) => {
    if (!dbRef.current) return;
    const prev = dbRef.current;
    const next = structuredClone(prev);
    fn(next);
    applyActiveDB(next);
    setSaveError(null);

    const session = authRef.current;
    const cs = cloudStateRef.current;
    if (!session || !cs) {
      // 未登录：完全保持原有本地存储逻辑
      saveDB(next, (e) => setSaveError(String(e)));
      return;
    }

    // 已登录：先更新内存快照并标记待同步，停顿一段时间后再合并增量、写盘并后台静默同步
    if (dirtyBaseSnapshotRef.current === null) {
      dirtyBaseSnapshotRef.current = prev;
      setSyncStatus("pending");
    }
    cs.snapshot = next;
    clearDebounceTimer();
    syncDebounceTimerRef.current = window.setTimeout(() => {
      syncDebounceTimerRef.current = null;
      commitPendingEdits()
        .then((hasOps) => {
          const shouldPull = pendingRemotePullRef.current;
          pendingRemotePullRef.current = false;
          if (hasOps || shouldPull) void flushOutbox(shouldPull);
        })
        .catch((e) => setSaveError(String(e)));
    }, SYNC_DEBOUNCE_MS);
  }, [applyActiveDB, clearDebounceTimer, commitPendingEdits, flushOutbox]);

  const activateCloudState = useCallback(async (session: AuthSession, revision: number, ledger: DB) => {
    const state: CloudState = {
      userId: session.user.id,
      syncedRevision: revision,
      snapshot: ledger,
      pendingBatches: [],
    };
    await saveCloudState(state);
    cloudStateRef.current = state;
    updateAuthState(session);
    applyActiveDB(ledger);
    setSyncedRevision(revision);
    setPendingCount(0);
    setSyncStatus("synced");
    setSyncError(null);
  }, [applyActiveDB, updateAuthState]);

  const login = useCallback(async (serverUrl: string, email: string, password: string) => {
    const session = await loginWithEmail(serverUrl, email, password);
    const existingCache = await loadCloudState(session.user.id);
    if (existingCache) {
      updateAuthState(session);
      cloudStateRef.current = existingCache;
      applyActiveDB(existingCache.snapshot);
      setSyncedRevision(existingCache.syncedRevision);
      setPendingCount(existingCache.pendingBatches.length);
      setSyncStatus(existingCache.pendingBatches.length > 0 ? "pending" : "synced");
      void flushOutbox(true);
      return;
    }

    const localDb = dbRef.current ?? (await loadDB());
    const remote = await fetchCloudLedger(session, updateAuthState);
    const localHasData = isLocalNonEmpty(localDb);
    const cloudEmpty = remote.revision === 0 && !isLocalNonEmpty(remote.ledger);

    if (!localHasData) {
      // 本地无数据，直接切入云端账本
      await activateCloudState(session, remote.revision, remote.ledger);
      return;
    }

    // 本地有数据：交由用户确认首次同步策略（不静默覆盖）
    updateAuthState(session);
    setFirstLoginChoice({
      local: localDb,
      cloud: remote.ledger,
      cloudRevision: remote.revision,
      cloudEmpty,
    });
  }, [activateCloudState, applyActiveDB, flushOutbox, updateAuthState]);

  const resolveFirstLogin = useCallback(async (strategy: "cloud" | "merge" | "local") => {
    const choice = firstLoginChoice;
    const session = authRef.current;
    if (!choice || !session) return;

    // 涉及合并或上传前，桌面端先自动对本地 data.json 做一次安全备份
    if (strategy !== "cloud" && isTauri()) {
      try {
        await backupDB(`pre-cloud-${stampNow()}`);
      } catch {
        // 若本地尚无 data.json 文件则忽略
      }
    }

    if (strategy === "cloud") {
      setFirstLoginChoice(null);
      await activateCloudState(session, choice.cloudRevision, choice.cloud);
      return;
    }

    if (strategy === "local") {
      const res = await bootstrapCloudLedger(
        session,
        choice.cloudRevision,
        !choice.cloudEmpty,
        newOpId(),
        choice.local,
        updateAuthState,
      );
      setFirstLoginChoice(null);
      await activateCloudState(session, res.revision, choice.local);
      return;
    }

    // merge：按 ID 智能合并后推送到云端
    const merged = mergeDBs(choice.local, choice.cloud);
    const res = await bootstrapCloudLedger(
      session,
      choice.cloudRevision,
      !choice.cloudEmpty,
      newOpId(),
      merged,
      updateAuthState,
    );
    setFirstLoginChoice(null);
    await activateCloudState(session, res.revision, merged);
  }, [activateCloudState, firstLoginChoice, updateAuthState]);

  const cancelFirstLogin = useCallback(async () => {
    clearDebounceTimer();
    dirtyBaseSnapshotRef.current = null;
    pendingRemotePullRef.current = false;
    setFirstLoginChoice(null);
    await clearAuthSession();
    updateAuthState(null);
    cloudStateRef.current = null;
    setSyncStatus("local");
    setSyncError(null);
  }, [clearDebounceTimer, updateAuthState]);

  const logout = useCallback(async () => {
    clearRetryTimer();
    clearDebounceTimer();
    dirtyBaseSnapshotRef.current = null;
    pendingRemotePullRef.current = false;
    await clearAuthSession();
    updateAuthState(null);
    cloudStateRef.current = null;
    setFirstLoginChoice(null);
    setSyncedRevision(0);
    setPendingCount(0);
    setSyncError(null);
    setSyncStatus("local");
    const localDb = await loadDB();
    applyActiveDB(localDb);
  }, [applyActiveDB, clearDebounceTimer, updateAuthState]);

  const syncNow = useCallback(async () => {
    if (!authRef.current) return;
    await commitPendingEdits();
    pendingRemotePullRef.current = false;
    await flushOutbox(true);
  }, [commitPendingEdits, flushOutbox]);

  if (loadError) {
    return (
      <div className="boot">
        <h2>数据读取失败</h2>
        <p>{loadError}</p>
        <p className="muted">为避免覆盖原有数据，应用不会继续启动。请检查数据目录中的 data.json。</p>
      </div>
    );
  }
  if (!db) return <div className="boot">加载中…</div>;

  return (
    <StoreCtx.Provider
      value={{
        db,
        items,
        update,
        saveError,
        auth,
        syncStatus,
        syncError,
        syncedRevision,
        pendingCount,
        firstLoginChoice,
        login,
        logout,
        syncNow,
        resolveFirstLogin,
        cancelFirstLogin,
      }}
    >
      {children}
    </StoreCtx.Provider>
  );
}

export function useStore(): StoreValue {
  const v = useContext(StoreCtx);
  if (!v) throw new Error("useStore 必须在 StoreProvider 内使用");
  return v;
}

/** 每 interval 毫秒刷新一次的当前时间 */
export function useNow(interval = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(t);
  }, [interval]);
  return now;
}
