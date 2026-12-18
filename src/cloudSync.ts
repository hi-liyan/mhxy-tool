import type { Account, DB, Drop, Item, ItemPriceRecord, Note, Pet, Session, TodoItem } from "./types";
import { auxStorage, normalize } from "./storage";

export const DEFAULT_API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_INMOOD_API_URL ||
  "http://localhost:8080";

const AUTH_FILE = "auth_session.json";
const MAX_ITEM_IMAGE_CHARS = 512 * 1024;
export const CURRENT_CLOUD_SCHEMA_VERSION = 2;

export interface AuthUser {
  id: number;
  email: string;
  username?: string;
}

export interface AuthSession {
  serverUrl: string;
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export type SyncStatus =
  | "local"
  | "synced"
  | "syncing"
  | "pending"
  | "offline"
  | "conflict"
  | "auth_expired";

export type SyncOp =
  | { type: "updateSettings"; settings: DB["settings"] }
  | { type: "updateBuiltinValues"; builtinValues: Record<string, number> }
  | { type: "replaceAccounts"; accounts: Account[] }
  | { type: "upsertAccount"; account: Account }
  | { type: "deleteAccount"; accountId: string }
  | { type: "replacePets"; pets: Pet[] }
  | { type: "upsertPet"; pet: Pet }
  | { type: "deletePet"; petId: string }
  | { type: "upsertItem"; item: Item }
  | { type: "deleteItem"; itemId: string }
  | { type: "upsertSession"; session: Session }
  | { type: "deleteSession"; sessionId: string }
  | { type: "upsertDrop"; sessionId: string; drop: Drop }
  | { type: "deleteDrop"; sessionId: string; dropId: string }
  | { type: "upsertTodo"; todo: TodoItem }
  | { type: "deleteTodo"; todoId: string }
  | { type: "upsertItemPriceRecord"; record: ItemPriceRecord }
  | { type: "deleteItemPriceRecord"; recordId: string }
  | { type: "upsertNote"; note: Note }
  | { type: "deleteNote"; noteId: string };

export interface PendingBatch {
  opId: string;
  ops: SyncOp[];
  createdAt: number;
}

export interface CloudState {
  userId: number;
  /** 客户端缓存结构版本：升级新增同步实体时递增，用于触发旧缓存自动对账 */
  schemaVersion?: number;
  syncedRevision: number;
  snapshot: DB;
  notes?: Note[];
  pendingBatches: PendingBatch[];
  lastSyncedAt?: number;
}

export class SyncConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncConflictError";
  }
}

export class AuthExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthExpiredError";
  }
}

export class SyncServerError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "SyncServerError";
    this.status = status;
  }
}

export function cloudStateFileName(userId: number): string {
  return `cloud_state_${userId}.json`;
}

export async function loadAuthSession(): Promise<AuthSession | null> {
  const raw = await auxStorage.load(AUTH_FILE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.accessToken || !parsed?.refreshToken || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveAuthSession(session: AuthSession): Promise<void> {
  await auxStorage.save(AUTH_FILE, JSON.stringify(session));
}

export async function clearAuthSession(): Promise<void> {
  await auxStorage.remove(AUTH_FILE);
}

export async function loadCloudState(userId: number): Promise<CloudState | null> {
  const raw = await auxStorage.load(cloudStateFileName(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CloudState;
    return {
      userId,
      schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 1,
      syncedRevision: Number(parsed.syncedRevision) || 0,
      snapshot: normalize(parsed.snapshot),
      notes: Array.isArray(parsed.notes) ? parsed.notes : undefined,
      pendingBatches: Array.isArray(parsed.pendingBatches) ? parsed.pendingBatches : [],
      lastSyncedAt: typeof parsed.lastSyncedAt === "number" ? parsed.lastSyncedAt : undefined,
    };
  } catch {
    return null;
  }
}

export async function saveCloudState(state: CloudState): Promise<void> {
  await auxStorage.save(cloudStateFileName(state.userId), JSON.stringify(state));
}

export function newOpId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cleanBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    if (!res.ok) throw new SyncServerError(`HTTP ${res.status}: ${text || res.statusText}`, res.status);
    throw new SyncServerError("服务器返回了无效的 JSON 数据", res.status);
  }

  if (!res.ok || body.success === false) {
    const errObj = body.error as { message?: string } | undefined;
    const msg =
      errObj?.message ||
      (typeof body.message === "string" ? body.message : null) ||
      `请求失败 (${res.status})`;
    if (res.status === 409) throw new SyncConflictError(msg);
    if (res.status === 401) throw new AuthExpiredError(msg);
    throw new SyncServerError(msg, res.status);
  }

  return ("data" in body ? body.data : body) as T;
}

export async function loginWithEmail(
  serverUrl: string,
  email: string,
  password: string,
): Promise<AuthSession> {
  const base = cleanBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const data = await parseApiJson<{
    token?: string;
    accessToken?: string;
    refreshToken?: string;
    access_token?: string;
    refresh_token?: string;
    user: { id: number; email: string; username?: string };
  }>(res);

  const accessToken = data.accessToken ?? data.access_token ?? data.token;
  const refreshToken = data.refreshToken ?? data.refresh_token;
  if (!accessToken || !refreshToken || !data.user?.id) {
    throw new Error("服务器返回了无效的登录凭证");
  }

  const session: AuthSession = {
    serverUrl: base,
    accessToken,
    refreshToken,
    user: {
      id: data.user.id,
      email: data.user.email,
      username: data.user.username,
    },
  };
  await saveAuthSession(session);
  return session;
}

async function refreshSessionToken(session: AuthSession): Promise<AuthSession> {
  const res = await fetch(`${cleanBaseUrl(session.serverUrl)}/api/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  const data = await parseApiJson<{
    token?: string;
    accessToken?: string;
    refreshToken?: string;
    access_token?: string;
    refresh_token?: string;
  }>(res);
  const accessToken = data.accessToken ?? data.access_token ?? data.token;
  if (!accessToken) {
    throw new AuthExpiredError("登录已过期，请重新登录");
  }
  const updated: AuthSession = {
    ...session,
    accessToken,
    refreshToken: data.refreshToken ?? data.refresh_token ?? session.refreshToken,
  };
  await saveAuthSession(updated);
  return updated;
}

export async function authedFetch<T>(
  session: AuthSession,
  path: string,
  init: RequestInit,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<T> {
  const doReq = (token: string) =>
    fetch(`${cleanBaseUrl(session.serverUrl)}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    });

  let res = await doReq(session.accessToken);
  if (res.status === 401) {
    try {
      const nextSession = await refreshSessionToken(session);
      onSessionUpdated(nextSession);
      res = await doReq(nextSession.accessToken);
    } catch (e) {
      if (e instanceof AuthExpiredError) throw e;
      throw new AuthExpiredError("登录已过期，请重新登录");
    }
  }
  return parseApiJson<T>(res);
}

export async function fetchCloudLedger(
  session: AuthSession,
  onSessionUpdated: (s: AuthSession) => void,
): Promise<{ revision: number; ledger: DB; notes: Note[] }> {
  const res = await authedFetch<{ revision: number; ledger: Partial<DB> & { notes?: Note[] } }>(
    session,
    "/api/mhxy/ledger",
    { method: "GET" },
    onSessionUpdated,
  );
  return {
    revision: res.revision,
    ledger: normalize(res.ledger),
    notes: Array.isArray(res.ledger?.notes) ? res.ledger.notes : [],
  };
}

export async function pushSyncOps(
  session: AuthSession,
  baseRevision: number,
  opId: string,
  ops: SyncOp[],
  onSessionUpdated: (s: AuthSession) => void,
): Promise<{ revision: number; deduplicated: boolean }> {
  return authedFetch<{ revision: number; deduplicated: boolean }>(
    session,
    "/api/mhxy/sync",
    {
      method: "POST",
      body: JSON.stringify({ baseRevision, opId, ops }),
    },
    onSessionUpdated,
  );
}

export async function bootstrapCloudLedger(
  session: AuthSession,
  baseRevision: number,
  force: boolean,
  opId: string,
  ledger: DB & { notes?: Note[] },
  onSessionUpdated: (s: AuthSession) => void,
): Promise<{ revision: number; deduplicated: boolean }> {
  return authedFetch<{ revision: number; deduplicated: boolean }>(
    session,
    "/api/mhxy/bootstrap",
    {
      method: "POST",
      body: JSON.stringify({ baseRevision, force, opId, ledger }),
    },
    onSessionUpdated,
  );
}

/** 订阅云端账本版本号 SSE 实时推送，自动处理断线重连与 401 刷新 */
export function subscribeCloudEvents(
  getSession: () => AuthSession | null,
  onRevision: (revision: number) => void,
  onSessionUpdated: (s: AuthSession) => void,
  onAuthExpired: (msg: string) => void,
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (stopped) return;
    const delay = Math.min(30_000, 2_000 * Math.pow(2, attempt));
    attempt = Math.min(attempt + 1, 4);
    retryTimer = window.setTimeout(() => {
      void connect();
    }, delay);
  };

  const connect = async () => {
    if (stopped) return;
    let session = getSession();
    if (!session) return;

    controller = new AbortController();
    const doFetch = (token: string) =>
      fetch(`${cleanBaseUrl(session!.serverUrl)}/api/mhxy/events`, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        signal: controller!.signal,
      });

    try {
      let res = await doFetch(session.accessToken);
      if (res.status === 401) {
        try {
          session = await refreshSessionToken(session);
          onSessionUpdated(session);
          res = await doFetch(session.accessToken);
        } catch {
          if (!stopped) onAuthExpired("登录已过期，请重新登录");
          return;
        }
      }
      if (!res.ok || !res.body) {
        scheduleReconnect();
        return;
      }

      attempt = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

        let idx = buffer.indexOf("\n\n");
        while (idx !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          for (const line of frame.split("\n")) {
            if (line.startsWith("data:")) {
              const payload = line.slice(5).trim();
              try {
                const parsed = JSON.parse(payload) as { revision?: unknown };
                if (typeof parsed.revision === "number") {
                  onRevision(parsed.revision);
                }
              } catch {
                // 忽略心跳或非 JSON 帧
              }
            }
          }
          idx = buffer.indexOf("\n\n");
        }
      }
      if (!stopped) scheduleReconnect();
    } catch {
      if (!stopped) scheduleReconnect();
    }
  };

  void connect();

  return () => {
    stopped = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    controller?.abort();
  };
}

// ---------- 本地与云端辅助判断、Diff 与合并 ----------

export function isLocalNonEmpty(db: DB): boolean {
  return (
    db.sessions.length > 0 ||
    db.pets.length > 0 ||
    db.items.length > 0 ||
    db.todos.length > 0 ||
    db.itemPriceHistory.length > 0 ||
    Object.keys(db.builtinValues).length > 0
  );
}

function eqJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sanitizeItemForSync(item: Item): Item {
  if (item.image && item.image.length > MAX_ITEM_IMAGE_CHARS) {
    const { image: _drop, ...rest } = item;
    return rest;
  }
  return item;
}

/** 用云端快照对齐本地时，保留本地独有的超大物品图片（>512KB 未上传部分） */
export function applyRemoteSnapshotPreservingLocalImages(local: DB, remote: DB): DB {
  const localOversizedImages = new Map<string, string>();
  for (const item of local.items) {
    if (item.image && item.image.length > MAX_ITEM_IMAGE_CHARS) {
      localOversizedImages.set(item.id, item.image);
    }
  }
  if (localOversizedImages.size === 0) return remote;
  return {
    ...remote,
    items: remote.items.map((item) => {
      if (!item.image) {
        const localImg = localOversizedImages.get(item.id);
        if (localImg) return { ...item, image: localImg };
      }
      return item;
    }),
  };
}

/** 计算两次 DB 快照之间的增量同步操作列表 */
export function diffDBToSyncOps(prev: DB, next: DB): SyncOp[] {
  const ops: SyncOp[] = [];

  if (!eqJson(prev.settings, next.settings)) {
    ops.push({ type: "updateSettings", settings: next.settings });
  }
  if (!eqJson(prev.builtinValues, next.builtinValues)) {
    ops.push({ type: "updateBuiltinValues", builtinValues: next.builtinValues });
  }
  // 先同步 pets 再同步 accounts，确保服务端维护角色-召唤兽资产关系时 mhxy_pets 已落库
  if (!eqJson(prev.pets, next.pets)) {
    const prevPets = new Map(prev.pets.map((p) => [p.id, p]));
    const nextPets = new Map(next.pets.map((p) => [p.id, p]));
    for (const [id] of prevPets) {
      if (!nextPets.has(id)) ops.push({ type: "deletePet", petId: id });
    }
    for (const [id, pet] of nextPets) {
      const old = prevPets.get(id);
      if (!old || !eqJson(old, pet)) {
        ops.push({ type: "upsertPet", pet });
      }
    }
  }
  if (!eqJson(prev.accounts, next.accounts)) {
    const prevIds = prev.accounts.map((a) => a.id);
    const nextIds = next.accounts.map((a) => a.id);
    const sameOrder =
      prevIds.length === nextIds.length && prevIds.every((id, idx) => id === nextIds[idx]);
    if (sameOrder) {
      const prevMap = new Map(prev.accounts.map((a) => [a.id, a]));
      for (const acc of next.accounts) {
        const old = prevMap.get(acc.id);
        if (!old || !eqJson(old, acc)) {
          ops.push({ type: "upsertAccount", account: acc });
        }
      }
    } else {
      ops.push({ type: "replaceAccounts", accounts: next.accounts });
    }
  }

  // Items
  const prevItems = new Map(prev.items.map((i) => [i.id, i]));
  const nextItems = new Map(next.items.map((i) => [i.id, i]));
  for (const [id] of prevItems) {
    if (!nextItems.has(id)) ops.push({ type: "deleteItem", itemId: id });
  }
  for (const [id, item] of nextItems) {
    const old = prevItems.get(id);
    if (!old || !eqJson(old, item)) {
      ops.push({ type: "upsertItem", item: sanitizeItemForSync(item) });
    }
  }

  // Sessions & Drops
  const prevSessions = new Map(prev.sessions.map((s) => [s.id, s]));
  const nextSessions = new Map(next.sessions.map((s) => [s.id, s]));
  for (const [id] of prevSessions) {
    if (!nextSessions.has(id)) ops.push({ type: "deleteSession", sessionId: id });
  }
  for (const [id, sess] of nextSessions) {
    const old = prevSessions.get(id);
    if (!old) {
      ops.push({ type: "upsertSession", session: sess });
      continue;
    }
    const metaChanged =
      old.startAt !== sess.startAt ||
      old.endAt !== sess.endAt ||
      old.pointsPerHour !== sess.pointsPerHour ||
      old.coinPerPoint !== sess.coinPerPoint ||
      old.pointsOverride !== sess.pointsOverride ||
      old.note !== sess.note ||
      !eqJson(old.accounts, sess.accounts);

    if (metaChanged) {
      ops.push({ type: "upsertSession", session: sess });
    } else if (!eqJson(old.drops, sess.drops)) {
      const oldDrops = new Map(old.drops.map((d) => [d.id, d]));
      const newDrops = new Map(sess.drops.map((d) => [d.id, d]));
      for (const [did] of oldDrops) {
        if (!newDrops.has(did)) ops.push({ type: "deleteDrop", sessionId: id, dropId: did });
      }
      for (const [did, d] of newDrops) {
        const od = oldDrops.get(did);
        if (!od || !eqJson(od, d)) {
          ops.push({ type: "upsertDrop", sessionId: id, drop: d });
        }
      }
    }
  }

  // Todos
  const prevTodos = new Map(prev.todos.map((t) => [t.id, t]));
  const nextTodos = new Map(next.todos.map((t) => [t.id, t]));
  for (const [id] of prevTodos) {
    if (!nextTodos.has(id)) ops.push({ type: "deleteTodo", todoId: id });
  }
  for (const [id, todo] of nextTodos) {
    const old = prevTodos.get(id);
    if (!old || !eqJson(old, todo)) {
      ops.push({ type: "upsertTodo", todo });
    }
  }

  // ItemPriceHistory
  const prevPriceRecords = new Map(prev.itemPriceHistory.map((r) => [r.id, r]));
  const nextPriceRecords = new Map(next.itemPriceHistory.map((r) => [r.id, r]));
  for (const [id] of prevPriceRecords) {
    if (!nextPriceRecords.has(id)) ops.push({ type: "deleteItemPriceRecord", recordId: id });
  }
  for (const [id, record] of nextPriceRecords) {
    const old = prevPriceRecords.get(id);
    if (!old || !eqJson(old, record)) {
      ops.push({ type: "upsertItemPriceRecord", record });
    }
  }

  return ops;
}

function accountTimestamp(acc: Account): number {
  return Math.max(acc.updatedAt ?? 0, acc.profile?.updatedAt ?? 0);
}

function mergeAccount(cloudAcc: Account, localAcc: Account): Account {
  const localTs = accountTimestamp(localAcc);
  const cloudTs = accountTimestamp(cloudAcc);
  const preferLocal = localTs > cloudTs;
  const primary = preferLocal ? localAcc : cloudAcc;
  const secondary = preferLocal ? cloudAcc : localAcc;

  let profile = primary.profile;
  if (!profile && secondary.profile) {
    profile = secondary.profile;
  } else if (localAcc.profile && cloudAcc.profile) {
    profile = localAcc.profile.updatedAt > cloudAcc.profile.updatedAt ? localAcc.profile : cloudAcc.profile;
  }

  return {
    ...primary,
    profile,
    assetLink: primary.assetLink ?? secondary.assetLink,
    updatedAt: Math.max(localTs, cloudTs) || undefined,
  };
}

/** 计算两次笔记快照之间的增量同步操作列表 */
export function diffNotesToSyncOps(prev: Note[], next: Note[]): SyncOp[] {
  const ops: SyncOp[] = [];
  const prevMap = new Map(prev.map((n) => [n.id, n]));
  const nextMap = new Map(next.map((n) => [n.id, n]));
  for (const [id] of prevMap) {
    if (!nextMap.has(id)) ops.push({ type: "deleteNote", noteId: id });
  }
  for (const [id, note] of nextMap) {
    const old = prevMap.get(id);
    if (!old || !eqJson(old, note)) {
      ops.push({ type: "upsertNote", note });
    }
  }
  return ops;
}

/** 按 updatedAt LWW 合并本地与云端笔记 */
export function mergeNotes(local: Note[], cloud: Note[]): Note[] {
  const map = new Map<string, Note>();
  for (const n of cloud) map.set(n.id, n);
  for (const n of local) {
    const existing = map.get(n.id);
    if (!existing || n.updatedAt > existing.updatedAt) {
      map.set(n.id, n);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
  );
}

function mergePet(cloudPet: Pet, localPet: Pet): Pet {
  const localTs = Math.max(localPet.updatedAt ?? 0, localPet.profile.updatedAt ?? 0);
  const cloudTs = Math.max(cloudPet.updatedAt ?? 0, cloudPet.profile.updatedAt ?? 0);
  const preferLocal = localTs > cloudTs;
  const primary = preferLocal ? localPet : cloudPet;
  const secondary = preferLocal ? cloudPet : localPet;

  return {
    ...primary,
    profile:
      localPet.profile.updatedAt > cloudPet.profile.updatedAt ? localPet.profile : cloudPet.profile,
    assetLink: primary.assetLink ?? secondary.assetLink,
    updatedAt: Math.max(localTs, cloudTs) || Date.now(),
  };
}

/** 首次登录或冲突时将本地与云端按 ID 与时间戳智能去重合并 */
export function mergeDBs(local: DB, cloud: DB): DB {
  const mergeById = <T extends { id: string }>(base: T[], extra: T[]): T[] => {
    const map = new Map<string, T>();
    for (const item of base) map.set(item.id, item);
    for (const item of extra) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values());
  };

  // 合并账号：保留较新的角色档案与互补的 InMood 资产关联
  const accountMap = new Map<string, Account>();
  for (const a of cloud.accounts) accountMap.set(a.id, a);
  for (const a of local.accounts) {
    const existing = accountMap.get(a.id);
    accountMap.set(a.id, existing ? mergeAccount(existing, a) : a);
  }

  // 合并召唤兽：按 updatedAt LWW 合并
  const petMap = new Map<string, Pet>();
  for (const p of cloud.pets) petMap.set(p.id, p);
  for (const p of local.pets) {
    const existing = petMap.get(p.id);
    petMap.set(p.id, existing ? mergePet(existing, p) : p);
  }

  // 合并场次时，同 ID 场次内部也合并 drops
  const sessionMap = new Map<string, Session>();
  for (const s of cloud.sessions) sessionMap.set(s.id, s);
  for (const s of local.sessions) {
    const existing = sessionMap.get(s.id);
    if (!existing) {
      sessionMap.set(s.id, s);
    } else {
      sessionMap.set(s.id, {
        ...existing,
        drops: mergeById(existing.drops, s.drops),
      });
    }
  }

  return {
    version: 1,
    settings: cloud.settings,
    accounts: Array.from(accountMap.values()),
    pets: Array.from(petMap.values()),
    items: mergeById(cloud.items, local.items).map(sanitizeItemForSync),
    builtinValues: { ...local.builtinValues, ...cloud.builtinValues },
    sessions: Array.from(sessionMap.values()).sort((a, b) => a.startAt - b.startAt),
    todos: mergeById(cloud.todos, local.todos),
    itemPriceHistory: mergeById(cloud.itemPriceHistory, local.itemPriceHistory).sort(
      (a, b) => b.changedAt - a.changedAt,
    ),
  };
}
