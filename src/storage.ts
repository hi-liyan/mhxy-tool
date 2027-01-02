import { invoke, isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check as checkPluginUpdate, type Update } from "@tauri-apps/plugin-updater";
import type { CombatSessionListItem } from "./components/zhuaguiCombatSession";
import type {
  InstalledModelStatus,
  RuntimeModelsStatus,
  SystemHardwareInfo,
  VisionBenchmarkResult,
} from "./modelCatalog";
import { normalizeCharacterProfile } from "./characterData";
import { normalizePet } from "./petData";
import type {
  Account,
  DB,
  Hotkeys,
  Item,
  ItemPriceRecord,
  Note,
  NoteCategory,
  NoteCreateInput,
  NoteUpdateInput,
  Pet,
  PrivateNotePayload,
  Settings,
  VaultConfig,
  VaultStatus,
} from "./types";
import { uid } from "./utils";

const LS_KEY = "mhxy-ledger-data";
const inTauri = isTauri();

// MCP 监听会记录参数和返回值，只有这些只读查询走可被拦截的全局入口。
function diagnosticInvoke<T>(command: "get_data_dir" | "get_app_version" | "zhuagui_samples_stats") {
  if (import.meta.env.DEV) {
    const tauri = (window as Window & { __TAURI__?: { core: { invoke: typeof invoke } } }).__TAURI__;
    if (tauri) return tauri.core.invoke<T>(command);
  }
  return invoke<T>(command);
}

export const DEFAULT_HOTKEYS: Hotkeys = { quickAdd: "Ctrl+Alt+J", toggleMini: "Ctrl+Alt+M" };

export function defaultDB(): DB {
  return {
    version: 1,
    settings: {
      coinPerPoint: 30_000,
      pointsPerHour: 6,
      goldPrice: 300_000,
      pointsPerYuan: 10,
      cbgServer: null,
      goldHistory: [],
      windfallThreshold: null,
      hotkeys: { ...DEFAULT_HOTKEYS },
    },
    accounts: Array.from({ length: 5 }, (_, i) => ({
      id: uid() + i,
      name: `${i + 1}号`,
      defaultSelected: true,
    })),
    pets: [],
    items: [],
    builtinValues: {},
    sessions: [],
    todos: [],
    itemPriceHistory: [],
  };
}

interface LegacyPricePoint {
  time?: unknown;
  price?: unknown;
}

function normalizePriceRecord(raw: Partial<ItemPriceRecord>): ItemPriceRecord | null {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const itemId = typeof raw.itemId === "string" ? raw.itemId.trim() : "";
  const itemName = typeof raw.itemName === "string" ? raw.itemName.trim() : "";
  const newValue = typeof raw.newValue === "number" && Number.isFinite(raw.newValue) && raw.newValue >= 0 ? raw.newValue : null;
  const changedAt = typeof raw.changedAt === "number" && Number.isFinite(raw.changedAt) && raw.changedAt > 0 ? Math.trunc(raw.changedAt) : null;
  if (!id || !itemId || !itemName || newValue === null || changedAt === null) return null;

  const rec: ItemPriceRecord = { id, itemId, itemName, newValue, changedAt };
  if (typeof raw.oldValue === "number" && Number.isFinite(raw.oldValue) && raw.oldValue >= 0) {
    rec.oldValue = raw.oldValue;
  }
  if (typeof raw.note === "string" && raw.note.trim()) {
    rec.note = raw.note.trim().slice(0, 500);
  }
  return rec;
}

function migrateLegacyPriceHistory(rawItems: unknown[]): ItemPriceRecord[] {
  const records: ItemPriceRecord[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Partial<Item> & { priceHistory?: unknown };
    if (!Array.isArray(item.priceHistory) || typeof item.id !== "string" || typeof item.name !== "string") continue;
    const itemId = item.id.trim();
    const itemName = item.name.trim();
    if (!itemId || !itemName) continue;

    const points = (item.priceHistory as LegacyPricePoint[])
      .filter((p) => p && typeof p.price === "number" && Number.isFinite(p.price) && p.price >= 0)
      .map((p) => ({
        time: typeof p.time === "number" && Number.isFinite(p.time) && p.time > 0 ? Math.trunc(p.time) : (item.createdAt && item.createdAt > 0 ? Math.trunc(item.createdAt) : 1),
        price: p.price as number,
      }))
      .sort((a, b) => a.time - b.time);

    let prevPrice: number | undefined;
    points.forEach((pt, idx) => {
      const id = `legacy-${itemId.slice(0, 44)}-${idx}`;
      const rec: ItemPriceRecord = {
        id,
        itemId,
        itemName,
        newValue: pt.price,
        changedAt: pt.time,
      };
      if (prevPrice !== undefined && prevPrice > 0) {
        rec.oldValue = prevPrice;
      }
      records.push(rec);
      prevPrice = pt.price;
    });
  }
  return records.sort((a, b) => b.changedAt - a.changedAt);
}

/** 兼容旧数据 / 缺字段 */
export function normalize(raw: Partial<DB>): DB {
  const base = defaultDB();
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: Item[] = rawItems.map((item) => {
    const { priceHistory: _legacy, ...rest } = item as Item & { priceHistory?: unknown };
    return rest;
  });
  const itemPriceHistory = Array.isArray(raw.itemPriceHistory)
    ? raw.itemPriceHistory.map((r) => normalizePriceRecord(r)).filter((r): r is ItemPriceRecord => r !== null)
    : migrateLegacyPriceHistory(rawItems);

  return {
    version: 1,
    settings: normalizeSettings(raw.settings, base.settings),
    accounts: Array.isArray(raw.accounts)
      ? raw.accounts.map((a): Account => ({
          ...a,
          profile: a.profile ? normalizeCharacterProfile(a.profile) : undefined,
        }))
      : base.accounts,
    pets: Array.isArray(raw.pets)
      ? raw.pets.map((p) => normalizePet(p)).filter((p): p is Pet => p !== null)
      : [],
    items,
    builtinValues: raw.builtinValues && typeof raw.builtinValues === "object" ? raw.builtinValues : {},
    sessions: Array.isArray(raw.sessions)
      ? raw.sessions.map((s) => ({ ...s, drops: s.drops ?? [], note: s.note ?? "", pointsOverride: s.pointsOverride ?? null }))
      : [],
    todos: Array.isArray(raw.todos)
      ? raw.todos.map((t) => ({
          ...t,
          kind: t.kind === "note" ? "note" : "reminder",
        }))
      : [],
    itemPriceHistory,
  };
}

function normalizeSettings(raw: Partial<Settings> | undefined, base: Settings): Settings {
  const s = { ...base, ...(raw ?? {}) };
  s.hotkeys = { ...base.hotkeys, ...(raw?.hotkeys ?? {}) };
  // 旧数据只有 coinPerPoint：反推金价
  if (raw && raw.goldPrice === undefined && raw.coinPerPoint !== undefined) {
    s.goldPrice = raw.coinPerPoint * s.pointsPerYuan;
  }
  return s;
}

export async function loadDB(): Promise<DB> {
  const text = inTauri ? await invoke<string | null>("load_data") : localStorage.getItem(LS_KEY);
  if (!text) return defaultDB();
  return normalize(JSON.parse(text));
}

async function write(content: string) {
  if (inTauri) await invoke("save_data", { content });
  else localStorage.setItem(LS_KEY, content);
}

// 合并频繁写入：同一时间只有一个写操作，期间的修改只保留最新一份
let saving = false;
let pending: string | null = null;

export function saveDB(db: DB, onError: (e: unknown) => void) {
  pending = JSON.stringify(db);
  if (saving) return;
  saving = true;
  (async () => {
    try {
      while (pending !== null) {
        const content = pending;
        pending = null;
        await write(content);
      }
    } catch (e) {
      onError(e);
    } finally {
      saving = false;
    }
  })();
}

export async function backupDB(stamp: string): Promise<string> {
  if (!inTauri) throw new Error("浏览器预览模式不支持备份");
  return invoke<string>("backup_data", { stamp });
}

export async function getDataDir(): Promise<string> {
  if (!inTauri) return "（浏览器预览模式，数据存在 localStorage）";
  return diagnosticInvoke<string>("get_data_dir");
}

export async function openDataDir(): Promise<void> {
  if (!inTauri) throw new Error("浏览器预览模式不支持");
  await invoke("open_data_dir");
}

// ---------- 藏宝阁 ----------

export interface CbgArea {
  id: number;
  name: string;
  servers: { id: number; name: string }[];
}

export interface CbgStatus {
  logged_in: boolean;
  server_id: number | null;
  saved_at: number | null;
  message: string;
}

function requireTauri(feature = "藏宝阁功能") {
  if (!inTauri) throw new Error(`${feature}需要在桌面应用中使用`);
}

export interface GoldQuote {
  server_id: number;
  server_name: string;
  listings: { count: number; price_fen: number; coins_per_yuan: number }[];
  best: number;
  median: number;
  total_pages: number;
  fetched_at: number;
}

export const cbg = {
  available: inTauri,
  servers: async () => (requireTauri(), invoke<CbgArea[]>("cbg_servers", { userAgent: navigator.userAgent })),
  status: async () => (requireTauri(), invoke<CbgStatus>("cbg_status")),
  openLogin: async (serverId: number) => (requireTauri(), invoke<void>("cbg_open_login", { serverId })),
  capture: async (serverId: number) =>
    (requireTauri(), invoke<CbgStatus>("cbg_capture", { serverId, userAgent: navigator.userAgent })),
  logout: async () => (requireTauri(), invoke<void>("cbg_logout")),
  goldPrice: async (serverId: number) => (requireTauri(), invoke<GoldQuote>("cbg_gold_price", { serverId })),
};

// ---------- 桌面端：主窗口、托盘、战报图片 ----------

export const desktop = {
  available: inTauri,
  mainShow: async () => (requireTauri("主窗口"), invoke<void>("main_show")),
  mainToggle: async () => (requireTauri("主窗口"), invoke<void>("main_toggle")),
  trayUpdate: async (status: string, tooltip: string, active: boolean) =>
    (requireTauri("托盘"), invoke<void>("tray_update", { status, tooltip, active })),
};

/** 保存战报图片：桌面端存到「图片/梦幻记账/」并返回路径；浏览器预览下载文件并返回 null */
export async function saveReportImage(png: Blob, fileName: string): Promise<string | null> {
  if (!inTauri) {
    const url = URL.createObjectURL(png);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return null;
  }
  const bytes = new Uint8Array(await png.arrayBuffer());
  return invoke<string>("save_report_image", bytes, { headers: { "x-file-name": fileName } });
}

export async function openReportDir(): Promise<void> {
  if (!inTauri) throw new Error("浏览器预览模式不支持");
  await invoke("open_report_dir");
}

// ---------- AI 助手 ----------

export type AiProviderKind = "openai" | "anthropic" | "ollama";
export type ThinkingEffort = "default" | "low" | "medium" | "high";

export interface AiConfigView {
  provider: AiProviderKind;
  base_url: string;
  model: string;
  has_api_key: boolean;
  api_key_masked: string;
  context_window_tokens: number;
  thinking_effort: ThinkingEffort;
  compact_threshold_chars: number;
}

export interface AiConfigInput {
  provider: AiProviderKind;
  base_url: string;
  api_key: string | null;
  model: string;
  context_window_tokens?: number;
  thinking_effort?: ThinkingEffort;
  compact_threshold_chars?: number;
}

export interface AiImage {
  id: string;
  name: string;
  data_url: string;
}

export interface AiToolCallLog {
  id: string;
  name: string;
  args_preview: string;
  result_preview: string;
  ok: boolean;
}

export interface AiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images: AiImage[];
  tool_calls: AiToolCallLog[];
  created_at: number;
}

export interface AiSession {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  summary: string;
  compacted_count: number;
  messages: AiMessage[];
}

export interface AiSessionSummary {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  message_count: number;
  has_summary: boolean;
  context_chars: number;
}

export type AiStreamEvent =
  | { type: "started"; session_id: string; assistant_msg_id: string }
  | { type: "delta"; session_id: string; assistant_msg_id: string; chunk: string }
  | { type: "tool_start"; session_id: string; assistant_msg_id: string; call_id: string; name: string; args_preview: string }
  | { type: "tool_done"; session_id: string; assistant_msg_id: string; call_id: string; name: string; result_preview: string; ok: boolean }
  | { type: "tool_confirm"; session_id: string; assistant_msg_id: string; call_id: string; name: string; summary: string; args_json: string }
  | { type: "compacted"; session_id: string; summary: string; compacted_count: number }
  | { type: "title_updated"; session_id: string; title: string }
  | { type: "done"; session_id: string; assistant_msg_id: string }
  | { type: "error"; session_id: string; assistant_msg_id: string; message: string };

const AI_LABEL = "AI 助手";

export const ai = {
  available: inTauri,
  EVENT: "ai-stream",
  getConfig: async () => (requireTauri(AI_LABEL), invoke<AiConfigView>("ai_get_config")),
  saveConfig: async (input: AiConfigInput) => (requireTauri(AI_LABEL), invoke<AiConfigView>("ai_save_config", { input })),
  testConnection: async (input?: AiConfigInput) =>
    (requireTauri(AI_LABEL), invoke<string>("ai_test_connection", { input: input ?? null })),
  listModels: async (input?: AiConfigInput) =>
    (requireTauri(AI_LABEL), invoke<string[]>("ai_list_models", { input: input ?? null })),
  listSessions: async () => (requireTauri(AI_LABEL), invoke<AiSessionSummary[]>("ai_list_sessions")),
  getSession: async (sessionId: string) => (requireTauri(AI_LABEL), invoke<AiSession>("ai_get_session", { sessionId })),
  createSession: async (title?: string) => (requireTauri(AI_LABEL), invoke<AiSession>("ai_create_session", { title: title ?? null })),
  renameSession: async (sessionId: string, title: string) =>
    (requireTauri(AI_LABEL), invoke<AiSessionSummary>("ai_rename_session", { sessionId, title })),
  deleteSession: async (sessionId: string) => (requireTauri(AI_LABEL), invoke<void>("ai_delete_session", { sessionId })),
  compactSession: async (sessionId: string) => (requireTauri(AI_LABEL), invoke<AiSession>("ai_compact_session", { sessionId })),
  chatSend: async (sessionId: string, text: string, images: AiImage[], builtinNames: Record<string, string>) =>
    (
      requireTauri(AI_LABEL),
      invoke<void>("ai_chat_send", {
        sessionId,
        text,
        images,
        tzOffsetMin: -new Date().getTimezoneOffset(),
        builtinNames,
      })
    ),
  chatCancel: async (sessionId: string) => (requireTauri(AI_LABEL), invoke<void>("ai_chat_cancel", { sessionId })),
  regenerate: async (sessionId: string, assistantMsgId: string, builtinNames: Record<string, string>) =>
    (
      requireTauri(AI_LABEL),
      invoke<void>("ai_regenerate", {
        sessionId,
        assistantMsgId,
        tzOffsetMin: -new Date().getTimezoneOffset(),
        builtinNames,
      })
    ),
  toolConfirm: async (callId: string, approved: boolean, result: string) =>
    (requireTauri(AI_LABEL), invoke<void>("ai_tool_confirm", { callId, approved, result })),
  runningSessions: async () => (inTauri ? invoke<string[]>("ai_running_sessions") : []),
};

// ---------- 辅助文件（登录凭证与云同步队列，不进入 data.json 备份） ----------

const AUX_LS_PREFIX = "mhxy-aux-";

export const auxStorage = {
  async load(name: string): Promise<string | null> {
    if (inTauri) return invoke<string | null>("load_aux_file", { name });
    return localStorage.getItem(AUX_LS_PREFIX + name);
  },
  async save(name: string, content: string): Promise<void> {
    if (inTauri) {
      await invoke("save_aux_file", { name, content });
    } else {
      localStorage.setItem(AUX_LS_PREFIX + name, content);
    }
  },
  async remove(name: string): Promise<void> {
    if (inTauri) {
      await invoke("delete_aux_file", { name });
    } else {
      localStorage.removeItem(AUX_LS_PREFIX + name);
    }
  },
};

// ---------- 笔记（独立存储于 notes.json，不进入 data.json 备份） ----------

const NOTES_LS_KEY = "mhxy-notes-data";
const VALID_NOTE_CATEGORIES = new Set<NoteCategory>(["memo", "character", "guide", "economy", "other"]);

function normNoteCategory(raw?: string): NoteCategory {
  if (raw && VALID_NOTE_CATEGORIES.has(raw as NoteCategory)) return raw as NoteCategory;
  return "memo";
}

function readLocalNotes(): Note[] {
  try {
    const raw = localStorage.getItem(NOTES_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalNotes(list: Note[]): void {
  localStorage.setItem(NOTES_LS_KEY, JSON.stringify(list));
}

function sortNotes(list: Note[]): Note[] {
  return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

export const notes = {
  EVENT: "mhxy-notes-updated",
  notifyUpdated() {
    window.dispatchEvent(new CustomEvent("mhxy-notes-updated"));
  },
  async list(): Promise<Note[]> {
    if (inTauri) return invoke<Note[]>("notes_list");
    return sortNotes(readLocalNotes());
  },
  async get(id: string): Promise<Note> {
    if (inTauri) return invoke<Note>("notes_get", { id });
    const found = readLocalNotes().find((n) => n.id === id);
    if (!found) throw new Error(`找不到笔记: ${id}`);
    return found;
  },
  async create(input: NoteCreateInput): Promise<Note> {
    if (inTauri) {
      const created = await invoke<Note>("notes_create", { input });
      notes.notifyUpdated();
      return created;
    }
    const title = input.title.trim();
    if (!title) throw new Error("笔记标题不能为空");
    const now = Date.now();
    const note: Note = {
      id: `note-${uid()}`,
      title,
      category: normNoteCategory(input.category),
      tags: Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))),
      content: input.content ?? "",
      pinned: Boolean(input.pinned),
      createdAt: now,
      updatedAt: now,
    };
    const next = [note, ...readLocalNotes()];
    writeLocalNotes(next);
    notes.notifyUpdated();
    return note;
  },
  async update(input: NoteUpdateInput): Promise<Note> {
    if (inTauri) {
      const updated = await invoke<Note>("notes_update", { input });
      notes.notifyUpdated();
      return updated;
    }
    const list = readLocalNotes();
    const idx = list.findIndex((n) => n.id === input.id);
    if (idx < 0) throw new Error(`找不到笔记: ${input.id}`);
    const cur = { ...list[idx] };
    if (input.title !== undefined) {
      const title = input.title.trim();
      if (!title) throw new Error("笔记标题不能为空");
      cur.title = title;
    }
    if (input.category !== undefined) cur.category = normNoteCategory(input.category);
    if (input.tags !== undefined) cur.tags = Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)));
    if (input.content !== undefined) {
      cur.content = input.content;
    } else if (input.appendContent && input.appendContent.trim()) {
      const add = input.appendContent.trim();
      cur.content = cur.content.trim() ? `${cur.content.trimEnd()}\n\n${add}` : add;
    }
    if (input.pinned !== undefined) cur.pinned = input.pinned;
    cur.updatedAt = Date.now();
    list[idx] = cur;
    writeLocalNotes(list);
    notes.notifyUpdated();
    return cur;
  },
  async remove(id: string): Promise<Note> {
    if (inTauri) {
      const removed = await invoke<Note>("notes_delete", { id });
      notes.notifyUpdated();
      return removed;
    }
    const list = readLocalNotes();
    const idx = list.findIndex((n) => n.id === id);
    if (idx < 0) throw new Error(`找不到笔记: ${id}`);
    const [removed] = list.splice(idx, 1);
    writeLocalNotes(list);
    notes.notifyUpdated();
    return removed;
  },
  async replaceAll(list: Note[]): Promise<void> {
    if (inTauri) {
      await invoke<void>("notes_replace_all", { notes: list });
      return;
    }
    writeLocalNotes(sortNotes(list));
  },
};

// ---------- 加密笔记与 Vaultwarden 保险库 ----------

export const PRIVATE_NOTE_ENC_PREFIX = "__MHXY_ENC_V1__:";
export const PRIVATE_NOTE_PLACEHOLDER_TITLE = "🔒 加密笔记";

export function isPrivateNoteContent(content: string): boolean {
  return typeof content === "string" && content.startsWith(PRIVATE_NOTE_ENC_PREFIX);
}

const VAULT_LABEL = "加密笔记加解密";
let cachedVaultStatus: VaultStatus | null = null;

function setCachedVaultStatus(st: VaultStatus): VaultStatus {
  cachedVaultStatus = st;
  return st;
}

export const vault = {
  available: inTauri,
  EVENT: "mhxy-vault-updated",
  getCachedStatus(): VaultStatus | null {
    return cachedVaultStatus;
  },
  notifyUpdated(): void {
    window.dispatchEvent(new CustomEvent("mhxy-vault-updated"));
  },
  async status(): Promise<VaultStatus> {
    requireTauri(VAULT_LABEL);
    return setCachedVaultStatus(await invoke<VaultStatus>("vault_status"));
  },
  async saveConfig(config: VaultConfig): Promise<VaultStatus> {
    requireTauri(VAULT_LABEL);
    const st = setCachedVaultStatus(await invoke<VaultStatus>("vault_save_config", { config }));
    vault.notifyUpdated();
    return st;
  },
  async unlock(input: {
    serverUrl?: string;
    email?: string;
    masterPassword: string;
    twoFactorCode?: string;
  }): Promise<VaultStatus> {
    requireTauri(VAULT_LABEL);
    const st = setCachedVaultStatus(await invoke<VaultStatus>("vault_unlock", { input }));
    vault.notifyUpdated();
    return st;
  },
  async lock(): Promise<VaultStatus> {
    requireTauri(VAULT_LABEL);
    const st = setCachedVaultStatus(await invoke<VaultStatus>("vault_lock"));
    vault.notifyUpdated();
    return st;
  },
  async clearCachedDek(): Promise<VaultStatus> {
    requireTauri(VAULT_LABEL);
    const st = setCachedVaultStatus(await invoke<VaultStatus>("vault_clear_cached_dek"));
    vault.notifyUpdated();
    return st;
  },
  async logout(): Promise<VaultStatus> {
    requireTauri(VAULT_LABEL);
    const st = setCachedVaultStatus(await invoke<VaultStatus>("vault_bw_logout"));
    vault.notifyUpdated();
    return st;
  },
  async decryptNote(content: string): Promise<PrivateNotePayload> {
    requireTauri(VAULT_LABEL);
    return invoke<PrivateNotePayload>("vault_decrypt_note", { content });
  },
  async encryptNote(title: string, tags: string[], content: string): Promise<string> {
    requireTauri(VAULT_LABEL);
    return invoke<string>("vault_encrypt_note", { title, tags, content });
  },
  async migrateServer(input: {
    newServerUrl: string;
    newEmail: string;
    newMasterPassword: string;
    twoFactorCode?: string;
  }): Promise<Note[]> {
    requireTauri(VAULT_LABEL);
    const updated = await invoke<Note[]>("vault_migrate_server", { input });
    vault.notifyUpdated();
    notes.notifyUpdated();
    return updated;
  },
};

// ---------- 应用内更新 ----------

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_url: string;
  published_at: string | null;
  notes: string;
  can_install: boolean;
  _update: Update | null;
}

export interface UpdateProgress {
  stage: "downloading" | "launching";
  downloaded: number;
  total: number | null;
}

const UPDATER_LABEL = "应用内更新";
const RELEASE_FALLBACK_URL = "https://github.com/hi-liyan/mhxy-tool/releases/latest";

export const appUpdater = {
  available: inTauri,
  getVersion: async (): Promise<string> => (inTauri ? diagnosticInvoke<string>("get_app_version") : ""),
  check: async (): Promise<UpdateInfo> => {
    requireTauri(UPDATER_LABEL);
    const [currentVersion, update] = await Promise.all([
      diagnosticInvoke<string>("get_app_version"),
      checkPluginUpdate(),
    ]);
    if (!update) {
      return {
        current_version: currentVersion,
        latest_version: currentVersion,
        has_update: false,
        release_url: RELEASE_FALLBACK_URL,
        published_at: null,
        notes: "",
        can_install: false,
        _update: null,
      };
    }
    return {
      current_version: update.currentVersion || currentVersion,
      latest_version: update.version,
      has_update: true,
      release_url: `https://github.com/hi-liyan/mhxy-tool/releases/tag/v${update.version}`,
      published_at: update.date ?? null,
      notes: update.body ?? "",
      can_install: true,
      _update: update,
    };
  },
  downloadAndInstall: async (
    info: UpdateInfo,
    onProgress?: (p: UpdateProgress) => void,
  ): Promise<void> => {
    requireTauri(UPDATER_LABEL);
    if (!info._update) {
      throw new Error("当前版本暂无可自动安装的更新包");
    }
    let downloaded = 0;
    let total: number | null = null;
    await info._update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? null;
        downloaded = 0;
        onProgress?.({ stage: "downloading", downloaded, total });
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        onProgress?.({ stage: "downloading", downloaded, total });
      } else if (event.event === "Finished") {
        onProgress?.({ stage: "launching", downloaded, total });
      }
    });
    await relaunch();
  },
  openReleasePage: async (url?: string): Promise<void> => {
    if (inTauri) {
      return invoke<void>("open_release_page", { url: url ?? null });
    }
    window.open(url ?? RELEASE_FALLBACK_URL, "_blank", "noopener");
  },
};

export interface CixinCaptureSource {
  id: string;
  kind: "window" | "screen";
  title: string;
  width: number;
  height: number;
  thumbBase64: string;
}

export interface CixinCaptureFrame {
  mime: string;
  dataBase64: string;
  width: number;
  height: number;
}

export const cixin = {
  available: inTauri,
  listCaptureSources: async (): Promise<CixinCaptureSource[]> => {
    requireTauri("画面列表");
    return invoke<CixinCaptureSource[]>("cixin_list_capture_sources");
  },
  captureFrame: async (sourceId: string): Promise<CixinCaptureFrame> => {
    requireTauri("画面捕获");
    return invoke<CixinCaptureFrame>("cixin_capture_frame", { sourceId });
  },
  ocrHud: async (imageBase64: string): Promise<string> => {
    if (!inTauri) return "";
    return invoke<string>("cixin_ocr_hud", { imageBase64 });
  },
  openOverlay: async (size?: { width: number; height: number }): Promise<void> => {
    requireTauri("悬浮窗");
    return invoke<void>("cixin_overlay_show", {
      width: size?.width,
      height: size?.height,
    });
  },
  closeOverlay: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("cixin_overlay_hide");
  },
  showMainFromOverlay: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("main_show");
  },
};

const ZHUAGUI_LOG_LS_KEY = "xuanzhi-zhuagui-log";
const ZHUAGUI_OCR_PROFILE_LS_KEY = "xuanzhi-zhuagui-ocr-profile";
const ZHUAGUI_TEMPLATES_LS_KEY = "xuanzhi-zhuagui-templates";
const ZHUAGUI_COMBAT_PROFILES_LS_KEY = "xuanzhi-zhuagui-combat-profiles";
const ZHUAGUI_COMBAT_SESSIONS_LS_KEY = "xuanzhi-zhuagui-combat-sessions";
const ZHUAGUI_COMBAT_ROUNDS_LS_KEY = "xuanzhi-zhuagui-combat-rounds";

export interface ZhuaguiSamplesStats {
  count: number;
  totalBytes: number;
  dir: string;
}

export interface OcrRegion {
  text: string;
  confidence: number;
  row: number;
  bbox: [number, number, number, number];
}

export interface ModelInferenceOpts {
  modelId?: string;
  useGpu?: boolean;
  gpuAdapterIndex?: number | null;
}

export const zhuagui = {
  recognize: async (imageBase64: string, opts?: ModelInferenceOpts) => {
    requireTauri("抓鬼识别");
    return invoke<OcrRegion[]>("zhuagui_ocr", {
      imageBase64,
      modelId: opts?.modelId ?? null,
      useGpu: opts?.useGpu ?? null,
      gpuAdapterIndex: opts?.gpuAdapterIndex ?? null,
    });
  },
  available: inTauri,
  openOverlay: async (size?: { width: number; height: number }): Promise<void> => {
    requireTauri("抓鬼悬浮窗");
    return invoke<void>("zhuagui_overlay_show", {
      width: size?.width,
      height: size?.height,
    });
  },
  closeOverlay: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("zhuagui_overlay_hide");
  },
  resizeOverlay: async (size: { width: number; height: number }): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("zhuagui_overlay_resize", {
      width: size.width,
      height: size.height,
    });
  },
  showMainFromOverlay: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("main_show");
  },
  loadLog: async (): Promise<string | null> => {
    if (!inTauri) return localStorage.getItem(ZHUAGUI_LOG_LS_KEY);
    return invoke<string | null>("zhuagui_load_log");
  },
  saveLog: async (json: string): Promise<void> => {
    if (!inTauri) {
      localStorage.setItem(ZHUAGUI_LOG_LS_KEY, json);
      return;
    }
    return invoke<void>("zhuagui_save_log", { json });
  },
  loadOcrProfile: async (): Promise<string | null> => {
    if (!inTauri) return localStorage.getItem(ZHUAGUI_OCR_PROFILE_LS_KEY);
    return invoke<string | null>("zhuagui_load_ocr_profile");
  },
  saveOcrProfile: async (json: string): Promise<void> => {
    if (!inTauri) {
      localStorage.setItem(ZHUAGUI_OCR_PROFILE_LS_KEY, json);
      return;
    }
    return invoke<void>("zhuagui_save_ocr_profile", { json });
  },
  appendEvent: async (eventObj: Record<string, unknown>): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("zhuagui_append_event", { line: JSON.stringify(eventObj) });
  },
  appendCombatRound: async (roundEntry: Record<string, unknown>): Promise<void> => {
    const line = JSON.stringify(roundEntry);
    if (!inTauri) {
      try {
        const raw = localStorage.getItem(ZHUAGUI_COMBAT_ROUNDS_LS_KEY);
        const list = raw ? (JSON.parse(raw) as string[]) : [];
        list.push(line);
        localStorage.setItem(ZHUAGUI_COMBAT_ROUNDS_LS_KEY, JSON.stringify(list.slice(-300)));
      } catch {
        // 忽略预览存储上限
      }
      return;
    }
    return invoke<void>("zhuagui_append_combat_round", { line });
  },
  loadCombatRounds: async (limit = 200): Promise<string[]> => {
    if (!inTauri) {
      try {
        const raw = localStorage.getItem(ZHUAGUI_COMBAT_ROUNDS_LS_KEY);
        const list = raw ? (JSON.parse(raw) as string[]) : [];
        return [...list].slice(-limit).reverse();
      } catch {
        return [];
      }
    }
    return invoke<string[]>("zhuagui_load_combat_rounds", { limit });
  },
  saveSample: async (sampleId: string, imageDataUrl: string, meta: Record<string, unknown>): Promise<string | null> => {
    if (!inTauri) return null;
    return invoke<string>("zhuagui_save_sample", {
      sampleId,
      imageDataUrl,
      metaJson: JSON.stringify(meta, null, 2),
    });
  },
  samplesStats: async (): Promise<ZhuaguiSamplesStats> => {
    if (!inTauri) return { count: 0, totalBytes: 0, dir: "" };
    return diagnosticInvoke<ZhuaguiSamplesStats>("zhuagui_samples_stats");
  },
  clearSamples: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("zhuagui_clear_samples");
  },
  openSamplesDir: async (): Promise<void> => {
    requireTauri("打开样本目录");
    return invoke<void>("zhuagui_open_samples_dir");
  },
  aiCalibrate: async (imageDataUrl: string, ocrText: string): Promise<string> => {
    requireTauri("AI 校准");
    return invoke<string>("zhuagui_ai_calibrate", { imageDataUrl, ocrText });
  },
  verifyPanel: async (imageDataUrl: string): Promise<string> => {
    requireTauri("AI 任务栏校准");
    return invoke<string>("zhuagui_ai_calibrate", { imageDataUrl, ocrText: "", verifyPanel: true });
  },
  locatePanel: async (imageDataUrl: string): Promise<string> => {
    requireTauri("AI 全图定位任务栏");
    return invoke<string>("zhuagui_ai_calibrate", { imageDataUrl, ocrText: "", locatePanel: true });
  },
  embedMonster: async (imageBase64: string, opts?: ModelInferenceOpts): Promise<number[]> => {
    requireTauri("主怪视觉特征提取");
    return invoke<number[]>("zhuagui_embed", {
      imageBase64,
      modelId: opts?.modelId ?? null,
      useGpu: opts?.useGpu ?? null,
      gpuAdapterIndex: opts?.gpuAdapterIndex ?? null,
    });
  },
  identifyCombatBoss: async (imageDataUrl: string, taskContext: string): Promise<string> => {
    requireTauri("AI 辨认战斗主怪");
    return invoke<string>("zhuagui_ai_calibrate", {
      imageDataUrl,
      ocrText: taskContext,
      identifyCombatBoss: true,
    });
  },
  identifyCombatParty: async (imageDataUrl: string, rosterContext: string): Promise<string> => {
    requireTauri("AI 战斗阵容建档");
    return invoke<string>("zhuagui_ai_calibrate", {
      imageDataUrl,
      ocrText: rosterContext,
      identifyCombatParty: true,
    });
  },
  loadTemplates: async (): Promise<string | null> => {
    if (!inTauri) return localStorage.getItem(ZHUAGUI_TEMPLATES_LS_KEY);
    return invoke<string | null>("zhuagui_load_templates");
  },
  saveTemplates: async (json: string): Promise<void> => {
    if (!inTauri) {
      localStorage.setItem(ZHUAGUI_TEMPLATES_LS_KEY, json);
      return;
    }
    return invoke<void>("zhuagui_save_templates", { json });
  },
  loadCombatProfiles: async (): Promise<string | null> => {
    if (!inTauri) return localStorage.getItem(ZHUAGUI_COMBAT_PROFILES_LS_KEY);
    return invoke<string | null>("zhuagui_load_combat_profiles");
  },
  saveCombatProfiles: async (json: string): Promise<void> => {
    if (!inTauri) {
      localStorage.setItem(ZHUAGUI_COMBAT_PROFILES_LS_KEY, json);
      return;
    }
    return invoke<void>("zhuagui_save_combat_profiles", { json });
  },
  saveCombatSession: async (sessionId: string, json: string): Promise<string> => {
    if (!inTauri) {
      try {
        const raw = localStorage.getItem(ZHUAGUI_COMBAT_SESSIONS_LS_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        map[sessionId] = json;
        localStorage.setItem(ZHUAGUI_COMBAT_SESSIONS_LS_KEY, JSON.stringify(map));
      } catch {
        // 忽略预览存储上限
      }
      return `localStorage/${sessionId}.json`;
    }
    return invoke<string>("zhuagui_save_combat_session", { sessionId, json });
  },
  listCombatSessions: async (): Promise<CombatSessionListItem[]> => {
    if (!inTauri) {
      try {
        const raw = localStorage.getItem(ZHUAGUI_COMBAT_SESSIONS_LS_KEY);
        if (!raw) return [];
        const map = JSON.parse(raw) as Record<string, string>;
        return Object.entries(map)
          .map(([sessionId, txt]) => {
            const v = JSON.parse(txt) as {
              startedAt?: number;
              endedAt?: number | null;
              status?: string;
              ghostCount?: number;
              events?: { unitId?: string }[];
            };
            const events = Array.isArray(v.events) ? v.events : [];
            const units = new Set(events.map((e) => e.unitId).filter(Boolean));
              return {
              sessionId,
              startedAt: v.startedAt ?? 0,
              endedAt: v.endedAt ?? null,
              status: v.status ?? "active",
              eventCount: events.length,
              unitCount: units.size,
              ghostCount: v.ghostCount ?? 0,
              battleCount: Array.isArray((v as { battles?: unknown[] }).battles)
                ? (v as { battles: unknown[] }).battles.length
                : 0,
              oneRoundCount: Array.isArray((v as { battles?: { totalRounds?: number }[] }).battles)
                ? (v as { battles: { totalRounds?: number }[] }).battles.filter((b) => b?.totalRounds === 1).length
                : 0,
              fileName: `${sessionId}.json`,
              bytes: txt.length,
            };
          })
          .sort((a, b) => b.startedAt - a.startedAt);
      } catch {
        return [];
      }
    }
    return invoke<CombatSessionListItem[]>("zhuagui_list_combat_sessions");
  },
  loadCombatSession: async (sessionId: string): Promise<string> => {
    if (!inTauri) {
      const raw = localStorage.getItem(ZHUAGUI_COMBAT_SESSIONS_LS_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      if (!map[sessionId]) throw new Error("本地预览中找不到该阶段记录");
      return map[sessionId];
    }
    return invoke<string>("zhuagui_load_combat_session", { sessionId });
  },
  deleteCombatSession: async (sessionId: string): Promise<void> => {
    if (!inTauri) {
      const raw = localStorage.getItem(ZHUAGUI_COMBAT_SESSIONS_LS_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      delete map[sessionId];
      localStorage.setItem(ZHUAGUI_COMBAT_SESSIONS_LS_KEY, JSON.stringify(map));
      return;
    }
    return invoke<void>("zhuagui_delete_combat_session", { sessionId });
  },
  openCombatSessionsDir: async (): Promise<void> => {
    requireTauri("打开战斗统计目录");
    return invoke<void>("zhuagui_open_combat_sessions_dir");
  },
  detectHardware: async (): Promise<SystemHardwareInfo | null> => {
    if (!inTauri) return null;
    return invoke<SystemHardwareInfo>("detect_system_hardware");
  },
  listInstalledModels: async (): Promise<InstalledModelStatus[]> => {
    if (!inTauri) return [];
    return invoke<InstalledModelStatus[]>("model_list_installed");
  },
  downloadModel: async (modelId: string): Promise<InstalledModelStatus> => {
    requireTauri("下载视觉模型");
    return invoke<InstalledModelStatus>("model_download", { modelId });
  },
  cancelModelDownload: async (modelId: string): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("model_cancel_download", { modelId });
  },
  removeModel: async (modelId: string): Promise<void> => {
    requireTauri("卸载视觉模型");
    return invoke<void>("model_remove", { modelId });
  },
  openModelsDir: async (): Promise<void> => {
    requireTauri("打开模型目录");
    return invoke<void>("model_open_dir");
  },
  unloadModels: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("zhuagui_unload_models");
  },
  runtimeStatus: async (): Promise<RuntimeModelsStatus | null> => {
    if (!inTauri) return null;
    return invoke<RuntimeModelsStatus>("zhuagui_runtime_status");
  },
  benchmarkVision: async (opts: {
    ocrModelId: string;
    visionModelId: string;
    useGpu: boolean;
    gpuAdapterIndex: number | null;
  }): Promise<VisionBenchmarkResult> => {
    requireTauri("视觉模型测速");
    return invoke<VisionBenchmarkResult>("zhuagui_benchmark_vision", {
      ocrModelId: opts.ocrModelId,
      visionModelId: opts.visionModelId,
      useGpu: opts.useGpu,
      gpuAdapterIndex: opts.gpuAdapterIndex,
    });
  },
};

const XIANGYAO_LOG_LS_KEY = "xuanzhi-xiangyao-log-v1";
const XIANGYAO_OCR_PROFILE_LS_KEY = "xuanzhi-xiangyao-ocr-profile-v1";

export const xiangyao = {
  available: inTauri,
  showOverlay: async (size?: { width?: number; height?: number }): Promise<void> => {
    requireTauri("降妖伏魔悬浮窗");
    return invoke<void>("xiangyao_overlay_show", size ?? {});
  },
  resizeOverlay: async (size: { width: number; height: number }): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("xiangyao_overlay_resize", size);
  },
  closeOverlay: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("xiangyao_overlay_hide");
  },
  showMainFromOverlay: async (): Promise<void> => {
    if (!inTauri) return;
    return invoke<void>("main_show");
  },
  loadLog: async (): Promise<string | null> => {
    if (!inTauri) return localStorage.getItem(XIANGYAO_LOG_LS_KEY);
    return invoke<string | null>("xiangyao_load_log");
  },
  saveLog: async (content: string): Promise<void> => {
    if (!inTauri) {
      localStorage.setItem(XIANGYAO_LOG_LS_KEY, content);
      return;
    }
    return invoke<void>("xiangyao_save_log", { content });
  },
  loadOcrProfile: async (): Promise<string | null> => {
    if (!inTauri) return localStorage.getItem(XIANGYAO_OCR_PROFILE_LS_KEY);
    return invoke<string | null>("xiangyao_load_ocr_profile");
  },
  saveOcrProfile: async (content: string): Promise<void> => {
    if (!inTauri) {
      localStorage.setItem(XIANGYAO_OCR_PROFILE_LS_KEY, content);
      return;
    }
    return invoke<void>("xiangyao_save_ocr_profile", { content });
  },
};
