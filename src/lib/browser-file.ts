"use client";

import {
  closeDatabase,
  databaseIsOpen,
  exportDatabaseBytes,
  openDatabase,
} from "@/lib/db/client";
import { setWriteListener, setWritesBlocked } from "@/lib/db/sqlite";
import { db } from "@/lib/db/client";
import { notifyDataChanged } from "@/lib/client-store";
import { planBoot } from "@/lib/file-boot";
import { IDB_OPEN_TIMEOUT_MS, openIdbDatabase } from "@/lib/idb";
import { TimeoutError, withTimeout } from "@/lib/with-timeout";

/**
 * The user's file is the only durable store.
 *
 * The database is held in memory by `sql.js` while the tab is open. Saving
 * writes the whole database back to the `.sqlite` file the person chose. Where
 * the File System Access API exists (Chromium desktop), the same file is
 * replaced in place; everywhere else the browser downloads a new copy and the
 * person replaces the old file by hand.
 *
 * IndexedDB also holds a *working copy* of the open database. It is not a
 * backup and not a second home for the data: it exists so a reload or reopened
 * tab can put the app back where it was, including unsaved edits. The `.sqlite`
 * file remains the copy the person owns and carries. The working copy is
 * written only by the tab that is allowed to write, and is cleared on an
 * explicit Close.
 *
 * The module owns a small observable state instead of putting file handles in
 * React: mutations, downloads and tab coordination all need the same state,
 * and a React tree can disappear while a save is in flight.
 */

interface WritableFile {
  write(data: BufferSource): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface FileHandleLike {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<WritableFile>;
  queryPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: "readwrite" }): Promise<PermissionState>;
}

interface FilePickerWindow {
  showSaveFilePicker?(options: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }): Promise<FileHandleLike>;
  showOpenFilePicker?(options: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }): Promise<FileHandleLike[]>;
}

export type FileMode = "handle" | "download";
export type FileConflict = "disk" | "peer" | null;

/** Metadata for the unsaved snapshot kept in IndexedDB while a file is dirty. */
export interface RecoveryInfo {
  name: string;
  savedAt: string;
  size: number;
  baseHash: string;
  dirty: boolean;
}

export interface FileState {
  status: "closed" | "opening" | "open";
  /** True while the first automatic open attempt is still in flight. */
  initializing: boolean;
  /** The file being read or created, while the open animation plays. */
  transitioning: string | null;
  name: string | null;
  mode: FileMode | null;
  hash: string | null;
  size: number;
  savedAt: string | null;
  dirty: boolean;
  readOnly: boolean;
  conflict: FileConflict;
  busy: boolean;
  rememberedName: string | null;
  /** A file handle is stored in this browser, not just a name. */
  rememberedFile: boolean;
  /** The remembered file's bytes changed since this browser last saw them. */
  rememberedChanged: boolean;
  /** Unsaved bytes recovered from a previous tab, if any. */
  recovery: RecoveryInfo | null;
  /** The open bytes came from the browser's working copy, not the file. */
  restored: boolean;
  supportsInPlaceSave: boolean;
  error: string | null;
  notice: string | null;
}

const SQLITE_TYPES = [
  {
    description: "SQLite database",
    accept: { "application/vnd.sqlite3": [".sqlite", ".sqlite3", ".db"] },
  },
];

const CHANNEL_NAME = "nutriplan-file-tabs";
const PROBE_WAIT_MS = 250;
/**
 * Legacy IndexedDB name. Renaming it would orphan the file handles and
 * recovery copies saved by earlier builds.
 */
const HANDLE_DB = "nutridex-file";
const HANDLE_DB_VERSION = 2;
const HANDLE_STORE = "handles";
const RECOVERY_STORE = "recovery";
const CURRENT_HANDLE = "current";
const CURRENT_RECOVERY = "current";
const RECOVERY_DEBOUNCE_MS = 300;
const AUTO_OPEN_KEY = "np_autoresume";
/** Automatic boot may read a large file over a slow disk, but not forever. */
const BOOT_DISK_READ_TIMEOUT_MS = 15_000;

export const initialFileState: FileState = {
  status: "closed",
  initializing: true,
  transitioning: null,
  name: null,
  mode: null,
  hash: null,
  size: 0,
  savedAt: null,
  dirty: false,
  readOnly: false,
  conflict: null,
  busy: false,
  rememberedName: null,
  rememberedFile: false,
  rememberedChanged: false,
  recovery: null,
  restored: false,
  supportsInPlaceSave: false,
  error: null,
  notice: null,
};

let state: FileState = initialFileState;
let handle: FileHandleLike | null = null;
let cachedHandle: FileHandleLike | null = null;
let tabs: TabCoordinator | null = null;
let initialized = false;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;
let unloadInstalled = false;
const listeners = new Set<() => void>();

interface RecoveryRecord {
  id: string;
  name: string;
  bytes: Uint8Array;
  baseHash: string;
  dirty: boolean;
  size: number;
  savedAt: string;
}

function emit(patch: Partial<FileState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function getFileState(): FileState {
  return state;
}

export function subscribeFileState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function pickerWindow(): FilePickerWindow | null {
  if (typeof window === "undefined") return null;
  return window as unknown as FilePickerWindow;
}

export function canUseFileSystemAccess(): boolean {
  const win = pickerWindow();
  return typeof win?.showSaveFilePicker === "function" && typeof win.showOpenFilePicker === "function";
}

function autoOpenEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUTO_OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

function rememberAutoOpen(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_OPEN_KEY, enabled ? "1" : "0");
  } catch {
    // The preference only decides whether the next load tries the handle.
  }
}

/* ----------------------------------------------------------------- IndexedDB */

const BOOT_STORAGE_TIMEOUT_MESSAGE =
  "This browser did not respond while checking its saved file. Close other NutriPlan tabs and reload.";

function openIdb(): Promise<IDBDatabase> {
  return openIdbDatabase(
    HANDLE_DB,
    HANDLE_DB_VERSION,
    (database) => {
      if (!database.objectStoreNames.contains(HANDLE_STORE)) {
        database.createObjectStore(HANDLE_STORE, { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains(RECOVERY_STORE)) {
        database.createObjectStore(RECOVERY_STORE, { keyPath: "id" });
      }
    },
    {
      unavailable: "This browser does not expose IndexedDB.",
      blocked: "Close the other NutriPlan tabs so this browser can finish setting up.",
      timeout: BOOT_STORAGE_TIMEOUT_MESSAGE,
      failed: "Could not open IndexedDB.",
    },
  );
}

function runStore<T>(
  database: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      callback();
    };
    try {
      const transaction = database.transaction(storeName, mode);
      const request = run(transaction.objectStore(storeName));
      request.onsuccess = () => finish(() => resolve(request.result));
      request.onerror = () =>
        finish(() => reject(request.error ?? new Error("IndexedDB request failed.")));
      transaction.onerror = () =>
        finish(() => reject(transaction.error ?? new Error("IndexedDB failed.")));
      transaction.onabort = () =>
        finish(() => reject(transaction.error ?? new Error("IndexedDB was aborted.")));
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openIdb();
  try {
    return await runStore(database, storeName, mode, run);
  } finally {
    database.close();
  }
}

/**
 * Boot reads both records through one connection. Opening twice while an
 * upgrade is blocked queues a request that browsers may never settle; one
 * bounded open fails cleanly and lets the gate show its options instead.
 */
async function readBootRecords(includeHandle: boolean): Promise<{
  remembered: RememberedHandle | null;
  recovery: RecoveryRecord | null;
  error: string | null;
}> {
  let database: IDBDatabase | null = null;
  try {
    database = await openIdb();
    const connection = database;
    const records = await withTimeout(
      (async () => {
        const remembered = includeHandle
          ? ((await runStore<RememberedHandle | undefined>(
              connection,
              HANDLE_STORE,
              "readonly",
              (store) => store.get(CURRENT_HANDLE) as IDBRequest<RememberedHandle | undefined>,
            )) ?? null)
          : null;
        const recovery =
          (await runStore<RecoveryRecord | undefined>(
            connection,
            RECOVERY_STORE,
            "readonly",
            (store) => store.get(CURRENT_RECOVERY) as IDBRequest<RecoveryRecord | undefined>,
          )) ?? null;
        return { remembered, recovery };
      })(),
      IDB_OPEN_TIMEOUT_MS,
      BOOT_STORAGE_TIMEOUT_MESSAGE,
    );
    return { ...records, error: null };
  } catch (error) {
    return { remembered: null, recovery: null, error: errorMessage(error) };
  } finally {
    database?.close();
  }
}

async function rememberHandle(fileHandle: FileHandleLike, name: string): Promise<void> {
  cachedHandle = fileHandle;
  try {
    await withStore(HANDLE_STORE, "readwrite", (store) =>
      store.put({
        id: CURRENT_HANDLE,
        handle: fileHandle,
        name,
        rememberedAt: new Date().toISOString(),
      }),
    );
  } catch {
    // A handle is a convenience, not the data. A browser that cannot clone it
    // can still open and save files through a picker.
  }
}

interface RememberedHandle {
  id: string;
  handle: FileHandleLike;
  name: string;
}

async function recallHandle(): Promise<RememberedHandle | null> {
  try {
    return (await withStore(HANDLE_STORE, "readonly", (store) => store.get(CURRENT_HANDLE))) ?? null;
  } catch {
    return null;
  }
}

async function forgetStoredHandle(): Promise<void> {
  cachedHandle = null;
  try {
    await withStore(HANDLE_STORE, "readwrite", (store) => store.delete(CURRENT_HANDLE));
  } catch {
    // Nothing to forget.
  }
}

function bytesOf(record: RecoveryRecord): Uint8Array {
  const value = record.bytes as unknown;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(value as ArrayBufferLike);
}

function recoveryInfo(record: RecoveryRecord): RecoveryInfo {
  return {
    name: record.name,
    savedAt: record.savedAt,
    size: record.size,
    baseHash: record.baseHash,
    dirty: record.dirty,
  };
}

async function readRecovery(): Promise<RecoveryRecord | null> {
  try {
    return (await withStore(RECOVERY_STORE, "readonly", (store) => store.get(CURRENT_RECOVERY))) ?? null;
  } catch {
    return null;
  }
}

async function writeRecovery(record: RecoveryRecord): Promise<void> {
  try {
    await withStore(RECOVERY_STORE, "readwrite", (store) => store.put(record));
  } catch {
    // Quota or private-mode failures only cost crash recovery. The dirty
    // badge and the unload prompt still tell the person to save.
  }
}

async function deleteRecovery(): Promise<void> {
  try {
    await withStore(RECOVERY_STORE, "readwrite", (store) => store.delete(CURRENT_RECOVERY));
  } catch {
    // Nothing to delete.
  }
}

function cancelScheduledSnapshot(): void {
  if (!snapshotTimer) return;
  clearTimeout(snapshotTimer);
  snapshotTimer = null;
}

/**
 * Keep the browser's working copy in step with the in-memory database.
 *
 * Called after every write (debounced), after a save, and when a tab is hidden
 * or unloaded. The person never sees it, but it is what makes a reload keep
 * unsaved work instead of asking them to re-open the file.
 */
async function persistSnapshot(
  dirty: boolean,
  bytesOverride?: Uint8Array,
  hashOverride?: string,
): Promise<void> {
  const status = state.status;
  const name = state.name;
  const hash = hashOverride ?? state.hash;
  const readOnly = state.readOnly;
  if (status !== "open" || !name || !hash || readOnly || !databaseIsOpen()) return;

  const bytes = bytesOverride ?? exportDatabaseBytes();
  const record: RecoveryRecord = {
    id: CURRENT_RECOVERY,
    name,
    bytes: new Uint8Array(bytes),
    baseHash: hash,
    dirty,
    size: bytes.byteLength,
    savedAt: new Date().toISOString(),
  };
  await writeRecovery(record);
}

function scheduleSnapshot(): void {
  if (snapshotTimer) return;
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    void persistSnapshot(true);
  }, RECOVERY_DEBOUNCE_MS);
}

function flushSnapshot(): void {
  if (snapshotTimer) {
    cancelScheduledSnapshot();
  }
  if (state.status === "open" && state.dirty && !state.readOnly) {
    void persistSnapshot(true);
  }
}

function markDirty(): void {
  if (state.status !== "open" || state.readOnly) return;
  if (!state.dirty) emit({ dirty: true });
  scheduleSnapshot();
}

function installUnloadListeners(): void {
  if (unloadInstalled || typeof window === "undefined") return;
  unloadInstalled = true;

  window.addEventListener("beforeunload", (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSnapshot();
  });
  window.addEventListener("pagehide", flushSnapshot);
}

/* --------------------------------------------------------------------- files */

async function sha256(bytes: Uint8Array): Promise<string> {
  // `crypto.subtle.digest` wants an ArrayBuffer-backed view; copying also
  // detaches our bytes from a shared buffer (sql.js can hand one over).
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readHandle(fileHandle: FileHandleLike): Promise<{
  name: string;
  bytes: Uint8Array;
  hash: string;
  size: number;
}> {
  const file = await fileHandle.getFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { name: file.name, bytes, hash: await sha256(bytes), size: bytes.byteLength };
}

async function writeHandle(fileHandle: FileHandleLike, bytes: Uint8Array): Promise<void> {
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(new Uint8Array(bytes));
    await writable.close();
  } catch (error) {
    try {
      await writable.abort?.();
    } catch {
      // Keep the original failure.
    }
    throw error;
  }
}

async function ensureWritePermission(fileHandle: FileHandleLike): Promise<boolean> {
  if (typeof fileHandle.queryPermission !== "function") return true;
  const current = await fileHandle.queryPermission({ mode: "readwrite" });
  if (current === "granted") return true;
  if (current === "denied") return false;
  if (typeof fileHandle.requestPermission !== "function") return false;
  return (await fileHandle.requestPermission({ mode: "readwrite" })) === "granted";
}

function downloadBytes(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/vnd.sqlite3" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function filenameForToday(): string {
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  return `nutriplan-${local.toISOString().slice(0, 10)}.sqlite`;
}

/** The universal open path for browsers without a file-handle picker. */
function chooseFileWithInput(): Promise<File | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".sqlite,.sqlite3,.db,application/vnd.sqlite3,application/x-sqlite3";
    input.hidden = true;

    let settled = false;
    let openedAt = 0;
    let cancelTimer: ReturnType<typeof setTimeout> | null = null;
    let focusTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (cancelTimer) clearTimeout(cancelTimer);
      if (focusTimer) clearTimeout(focusTimer);
      window.removeEventListener("focus", onFocus);
      input.remove();
    };
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(file);
    };
    const scheduleCancel = () => {
      if (cancelTimer) clearTimeout(cancelTimer);
      cancelTimer = setTimeout(() => finish(null), 500);
    };
    const onFocus = () => {
      if (Date.now() - openedAt < 1_000) return;
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!settled && !input.files?.length) finish(null);
      }, 500);
    };

    input.addEventListener("change", () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", scheduleCancel, { once: true });
    window.addEventListener("focus", onFocus);

    try {
      document.body.append(input);
      openedAt = Date.now();
      input.click();
    } catch (error) {
      settled = true;
      cleanup();
      reject(error);
    }
  });
}

/* ---------------------------------------------------------------------- tabs */

interface TabCoordinator {
  mode: "writer" | "reader";
  takeOver(): void;
  notifySaved(hash: string): void;
  close(): void;
}

function joinTabs(fileKey: string, label: string): Promise<TabCoordinator> {
  if (typeof BroadcastChannel === "undefined") {
    setWritesBlocked(false);
    return Promise.resolve({
      mode: "writer",
      takeOver() {},
      notifySaved() {},
      close() {},
    });
  }

  const tabId = crypto.randomUUID();
  const channel = new BroadcastChannel(CHANNEL_NAME);
  let mode: "writer" | "reader" = "writer";
  let collecting = true;

  const applyMode = (next: "writer" | "reader") => {
    mode = next;
    setWritesBlocked(next === "reader");
    emit({ readOnly: next === "reader" });
  };

  channel.onmessage = (event: MessageEvent) => {
    const message = event.data as Record<string, unknown> | null;
    if (!message || message.fileKey !== fileKey || message.tabId === tabId) return;

    if (message.type === "probe") {
      channel.postMessage({
        type: "busy",
        fileKey,
        tabId,
        to: message.tabId,
        label,
        mode,
      });
      return;
    }
    if (message.type === "busy" && message.to === tabId && collecting) {
      applyMode("reader");
      return;
    }
    if (message.type === "takeover" && mode === "writer") {
      applyMode("reader");
      emit({ notice: "Another tab took over editing. This tab is now read-only." });
      return;
    }
    if (message.type === "saved" && mode === "reader") {
      emit({
        conflict: "peer",
        notice: "Another tab saved this file. Reload from disk to see the latest data.",
      });
    }
  };

  channel.postMessage({ type: "probe", fileKey, tabId, label });
  return new Promise((resolve) => {
    setTimeout(() => {
      collecting = false;
      setWritesBlocked(mode === "reader");
      emit({ readOnly: mode === "reader" });
      resolve({
        get mode() {
          return mode;
        },
        takeOver() {
          if (mode === "writer") return;
          applyMode("writer");
          channel.postMessage({ type: "takeover", fileKey, tabId, label });
        },
        notifySaved(hash) {
          channel.postMessage({ type: "saved", fileKey, tabId, label, hash });
        },
        close() {
          channel.postMessage({ type: "closed", fileKey, tabId, label });
          channel.close();
        },
      });
    }, PROBE_WAIT_MS);
  });
}

async function withFileLock<T>(fileKey: string, operation: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks?.request) return operation();
  // Legacy lock name: a tab from an older build may still hold this file, and
  // both versions must contend for the same lock rather than write at once.
  return locks.request(`nutridex-file:${fileKey}`, { mode: "exclusive" }, operation);
}

/* ------------------------------------------------------------------- lifecycle */

function fileId(): string {
  try {
    const row = db.prepare("SELECT value FROM meta WHERE key = 'file_id'").get() as
      | { value: string }
      | undefined;
    return row?.value ?? "unidentified";
  } catch {
    return "unidentified";
  }
}

async function adoptOpenDatabase(opened: {
  name: string;
  hash: string;
  size: number;
  fileHandle: FileHandleLike | null;
  dirty: boolean;
  restored?: boolean;
  notice?: string | null;
  savedAt?: string | null;
}): Promise<void> {
  tabs?.close();
  const key = fileId();
  tabs = await joinTabs(key, opened.name);
  handle = opened.fileHandle;
  cachedHandle = opened.fileHandle;
  setWritesBlocked(tabs.mode === "reader");
  setWriteListener(markDirty);
  emit({
    status: "open",
    initializing: false,
    transitioning: null,
    name: opened.name,
    mode: opened.fileHandle ? "handle" : "download",
    hash: opened.hash,
    size: opened.size,
    savedAt: opened.savedAt ?? new Date().toISOString(),
    dirty: opened.dirty,
    readOnly: tabs.mode === "reader",
    conflict: null,
    busy: false,
    error: null,
    notice: opened.notice ?? null,
    rememberedName: opened.fileHandle?.name ?? null,
    rememberedFile: Boolean(opened.fileHandle),
    rememberedChanged: false,
    recovery: null,
    restored: opened.restored ?? false,
    supportsInPlaceSave: canUseFileSystemAccess(),
  });

  const bytes = exportDatabaseBytes();
  await persistSnapshot(opened.dirty, bytes, opened.hash);
  notifyDataChanged();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface CapturedOpen {
  name: string;
  hash: string;
  size: number;
  dirty: boolean;
  restored: boolean;
  savedAt: string | null;
  bytes: Uint8Array;
}

function captureOpenState(): CapturedOpen | null {
  if (state.status !== "open" || !state.name || !state.hash) return null;
  return {
    name: state.name,
    hash: state.hash,
    size: state.size,
    dirty: state.dirty,
    restored: state.restored,
    savedAt: state.savedAt,
    bytes: exportDatabaseBytes(),
  };
}

/**
 * A rejected file must not throw away the database that was already open.
 * `openDatabase` closes the previous engine only after the new bytes parse;
 * a boot/migration failure can still leave no engine, so the in-memory bytes
 * are kept here and reopened.
 */
async function restoreCapturedOpen(captured: CapturedOpen | null): Promise<boolean> {
  if (!captured) return false;
  try {
    await openDatabase(captured.bytes);
    await adoptOpenDatabase({
      name: captured.name,
      hash: captured.hash,
      size: captured.size,
      savedAt: captured.savedAt,
      fileHandle: handle,
      dirty: captured.dirty,
      restored: captured.restored,
      notice: "That file could not be opened. The database already open in this tab was restored.",
    });
    return true;
  } catch {
    return false;
  }
}

async function openDisk(
  read: { name: string; bytes: Uint8Array; hash: string; size: number },
  fileHandle: FileHandleLike | null,
  notice: string | null = null,
): Promise<void> {
  await openDatabase(read.bytes);
  await adoptOpenDatabase({
    name: read.name,
    hash: read.hash,
    size: read.size,
    fileHandle,
    dirty: false,
    notice,
  });
}

async function openRecovery(
  record: RecoveryRecord,
  fileHandle: FileHandleLike | null,
  notice: string | null,
): Promise<void> {
  const bytes = bytesOf(record);
  await openDatabase(bytes);
  await adoptOpenDatabase({
    name: record.name,
    hash: record.baseHash,
    size: bytes.byteLength,
    fileHandle,
    dirty: record.dirty,
    restored: true,
    notice,
    savedAt: record.savedAt,
  });
}

export async function initializeFileState(): Promise<void> {
  if (initialized) return;
  initialized = true;
  emit({ supportsInPlaceSave: canUseFileSystemAccess(), initializing: true });
  setWriteListener(markDirty);
  installUnloadListeners();

  try {
    const persist = navigator.storage?.persist?.();
    if (persist) void persist.catch(() => {});
  } catch {
    // Persistence is an optimisation for the working copy, not a requirement.
  }

  try {
    const supports = canUseFileSystemAccess();
    const boot = await readBootRecords(supports);
    const remembered = boot.remembered;
    const recovery = boot.recovery;
    cachedHandle = remembered?.handle ?? null;
    let bootError = boot.error;

    let disk: Awaited<ReturnType<typeof readHandle>> | null = null;
    if (remembered) {
      try {
        disk = await withTimeout(
          readHandle(remembered.handle),
          BOOT_DISK_READ_TIMEOUT_MS,
          `Reading ${remembered.name} took too long. Reconnect to try again.`,
        );
      } catch (error) {
        disk = null;
        if (error instanceof TimeoutError) bootError = errorMessage(error);
      }
    }

    const plan = planBoot({
      autoOpen: autoOpenEnabled(),
      hasHandle: Boolean(remembered),
      diskRead: disk ? "ok" : "failed",
      diskHash: disk?.hash ?? null,
      recovery: recovery
        ? { baseHash: recovery.baseHash, dirty: recovery.dirty }
        : null,
    });

    emit({
      rememberedName: remembered?.name ?? recovery?.name ?? null,
      rememberedFile: Boolean(remembered),
      ...(bootError ? { error: bootError } : {}),
    });

    let usingRecovery = false;
    try {
      if (plan.action === "open-disk" && disk && remembered) {
        await openDisk(disk, remembered.handle);
      } else if (plan.action === "recover" && recovery) {
        usingRecovery = true;
        const bound =
          plan.bindHandle && remembered?.name === recovery.name ? remembered.handle : null;
        const notice = plan.dirty
          ? bound
            ? `Recovered unsaved changes from this browser. Save writes them to ${recovery.name}.`
            : "Recovered unsaved changes from this browser. Save a copy to keep them."
          : bound
            ? `Continuing from this browser's copy of ${recovery.name}. Reconnect your file to keep saving into it.`
            : `Continuing from this browser's working copy of ${recovery.name}. Saves download a replacement copy.`;
        await openRecovery(recovery, bound, notice);
      } else {
        emit({
          initializing: false,
          transitioning: null,
          rememberedChanged: plan.changed,
          recovery:
            plan.action === "gate" && recovery && plan.dirty ? recoveryInfo(recovery) : null,
        });
      }
    } catch (error) {
      const message = errorMessage(error);
      const newerSchema = /newer version of NutriPlan/i.test(message);
      // A working copy that cannot be booted would trap every reload. Drop it
      // and let the person open the real file. A copy from a newer app version
      // is kept: upgrading may make it readable again.
      if (usingRecovery && !newerSchema) await deleteRecovery().catch(() => {});
      closeDatabase();
      emit({
        initializing: false,
        transitioning: null,
        status: "closed",
        recovery:
          recovery && !usingRecovery && !newerSchema ? recoveryInfo(recovery) : null,
        error: usingRecovery
          ? newerSchema
            ? "The browser's working copy was saved by a newer version of NutriPlan. Open your file or use the newer app."
            : "The browser's working copy could not be opened. Open your file to continue."
          : message,
      });
    }
  } catch (error) {
    // No boot step may leave the gate checking forever.
    closeDatabase();
    emit({
      initializing: false,
      transitioning: null,
      status: "closed",
      error: errorMessage(error),
    });
  } finally {
    if (state.initializing) emit({ initializing: false, transitioning: null });
  }
}

export async function createDatabaseFile(): Promise<void> {
  if (state.busy || state.initializing) return;
  if (state.status === "open" && state.dirty) {
    emit({
      error:
        "Save or download a copy before starting another file. The changes in this tab are not in the file yet.",
    });
    return;
  }
  emit({ busy: true, error: null, notice: null });
  const filename = filenameForToday();
  let chosen: FileHandleLike | null = null;
  let before: CapturedOpen | null = null;
  let adopted = false;
  try {
    const win = pickerWindow();
    if (canUseFileSystemAccess()) {
      chosen = await win!.showSaveFilePicker!({ suggestedName: filename, types: SQLITE_TYPES });
    }
    cancelScheduledSnapshot();
    before = captureOpenState();
    emit({ transitioning: chosen?.name ?? filename });
    await openDatabase();
    const bytes = exportDatabaseBytes();
    const hash = await sha256(bytes);
    if (chosen) {
      await writeHandle(chosen, bytes);
    } else {
      downloadBytes(bytes, filename);
    }
    await adoptOpenDatabase({
      name: chosen?.name ?? filename,
      hash,
      size: bytes.byteLength,
      fileHandle: chosen,
      dirty: false,
    });
    adopted = true;
    if (chosen) await rememberHandle(chosen, chosen.name);
    rememberAutoOpen(true);
    emit({
      notice: chosen
        ? null
        : `Created and downloaded ${filename}. This browser saves future changes as a new download; replace the old file yourself.`,
    });
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") {
      emit({ busy: false, transitioning: null, notice: null });
      return;
    }
    if (!adopted) {
      if (before) await restoreCapturedOpen(before);
      else if (databaseIsOpen()) closeDatabase();
    }
    emit({
      busy: false,
      transitioning: null,
      status: databaseIsOpen() ? "open" : "closed",
      error: errorMessage(error),
    });
  }
}

export async function openDatabaseFile(): Promise<void> {
  if (state.busy || state.initializing) return;
  if (state.status === "open" && state.dirty) {
    emit({
      error:
        "Save or download a copy before opening another file. The changes in this tab are not in the file yet.",
    });
    return;
  }
  emit({ busy: true, error: null, notice: null });
  let before: CapturedOpen | null = null;
  let adopted = false;
  try {
    let bytes: Uint8Array;
    let name: string;
    let fileHandle: FileHandleLike | null = null;

    if (canUseFileSystemAccess()) {
      const win = pickerWindow();
      const [picked] = await win!.showOpenFilePicker!({
        multiple: false,
        types: SQLITE_TYPES,
      });
      fileHandle = picked;
      emit({ transitioning: picked.name });
      const read = await readHandle(picked);
      bytes = read.bytes;
      name = read.name;
    } else {
      const file = await chooseFileWithInput();
      if (!file) {
        emit({ busy: false });
        return;
      }
      emit({ transitioning: file.name });
      bytes = new Uint8Array(await file.arrayBuffer());
      name = file.name;
    }

    cancelScheduledSnapshot();
    before = captureOpenState();
    const hash = await sha256(bytes);
    await openDatabase(bytes);
    await adoptOpenDatabase({
      name,
      hash,
      size: bytes.byteLength,
      fileHandle,
      dirty: false,
    });
    adopted = true;
    if (fileHandle) await rememberHandle(fileHandle, name);
    rememberAutoOpen(true);
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") {
      emit({ busy: false, transitioning: null });
      return;
    }
    if (!adopted) {
      if (before) await restoreCapturedOpen(before);
      else if (databaseIsOpen()) closeDatabase();
    }
    emit({
      busy: false,
      transitioning: null,
      status: databaseIsOpen() ? "open" : "closed",
      error: errorMessage(error),
    });
  }
}

/** The gate's "Open the latest file" action after a disk change. */
export async function openRememberedFile(): Promise<void> {
  if (state.busy || state.initializing) return;
  if (state.status === "open") {
    await reconnectFile();
    return;
  }
  const remembered = cachedHandle
    ? { handle: cachedHandle, name: cachedHandle.name }
    : await recallHandle();
  if (!remembered) {
    emit({ rememberedName: null, rememberedFile: false, error: "There is no remembered file in this browser." });
    return;
  }
  emit({ busy: true, transitioning: remembered.name, error: null, notice: null });
  try {
    const granted = await ensureWritePermission(remembered.handle);
    if (!granted) throw new Error("The browser did not grant access to that file. Open it again.");
    const read = await readHandle(remembered.handle);
    await rememberHandle(remembered.handle, read.name);
    await openDisk(read, remembered.handle);
    rememberAutoOpen(true);
  } catch (error) {
    emit({ busy: false, transitioning: null, error: errorMessage(error) });
  }
}

/** Reopen the IndexedDB working copy after the gate has shown its options. */
export async function recoverBrowserCopy(): Promise<void> {
  if (state.busy || state.initializing) return;
  const record = await readRecovery();
  if (!record) {
    emit({ recovery: null, error: "This browser no longer has a working copy. Open your file." });
    return;
  }
  const remembered = cachedHandle
    ? { handle: cachedHandle, name: cachedHandle.name }
    : canUseFileSystemAccess()
      ? await recallHandle()
      : null;
  const changed = state.rememberedChanged;
  // A working copy made before the disk file changed must not be bound to that
  // file: Save would only refuse. Leaving it in download mode lets Save a copy
  // keep the edits and resolve the conflict cleanly.
  const bound = !changed && remembered?.name === record.name ? remembered.handle : null;
  emit({ busy: true, transitioning: record.name, error: null, notice: null });
  try {
    await openRecovery(
      record,
      bound,
      record.dirty
        ? bound
          ? `Recovered unsaved changes from this browser. Save writes them to ${record.name}.`
          : "Recovered unsaved changes from this browser. Save a copy to keep them."
        : bound
          ? `Continuing from this browser's copy of ${record.name}. Reconnect your file to keep saving into it.`
          : `Continuing from this browser's working copy of ${record.name}. Saves download a replacement copy.`,
    );
    if (changed) {
      emit({
        conflict: "disk",
        error:
          "This working copy was made before the file changed on disk. Save a copy to keep these edits; Save will not overwrite the file.",
      });
    }
    rememberAutoOpen(true);
  } catch (error) {
    const message = errorMessage(error);
    const newerSchema = /newer version of NutriPlan/i.test(message);
    if (!newerSchema) await deleteRecovery();
    emit({
      busy: false,
      transitioning: null,
      status: databaseIsOpen() ? "open" : "closed",
      recovery: newerSchema ? recoveryInfo(record) : null,
      error: newerSchema
        ? "This working copy was saved by a newer version of NutriPlan. Open your file or use the newer app."
        : "The browser's working copy could not be opened. Open your file to continue.",
    });
  }
}

export async function reconnectFile(): Promise<void> {
  if (state.busy || state.initializing) return;
  if (state.status !== "open") {
    await openRememberedFile();
    return;
  }

  const remembered = cachedHandle
    ? { handle: cachedHandle, name: cachedHandle.name }
    : await recallHandle();
  if (!remembered) {
    emit({ rememberedName: null, rememberedFile: false, error: "There is no remembered file in this browser." });
    return;
  }

  emit({ busy: true, error: null, notice: null });
  try {
    const granted = await ensureWritePermission(remembered.handle);
    if (!granted) throw new Error("The browser did not grant access to that file. Open it again.");
    const read = await readHandle(remembered.handle);

    if (state.dirty) {
      if (!state.hash || read.hash !== state.hash) {
        emit({
          busy: false,
          conflict: "disk",
          error: `"${read.name}" changed on disk. Save a copy of your unsaved changes, then open the file again.`,
        });
        return;
      }
      // The file still matches the version the edits were made on. Bind it
      // without replacing the in-memory bytes, so the edits survive the click.
      handle = remembered.handle;
      cachedHandle = remembered.handle;
      await rememberHandle(remembered.handle, read.name);
      emit({
        busy: false,
        mode: "handle",
        name: read.name,
        rememberedName: read.name,
        rememberedFile: true,
        conflict: null,
        notice: `Reconnected to ${read.name}. Save writes your recovered changes to it.`,
      });
      rememberAutoOpen(true);
      return;
    }

    const before = captureOpenState();
    const notice =
      state.hash && read.hash !== state.hash
        ? `Opened the latest version of ${read.name}.`
        : `Reconnected to ${read.name}.`;
    try {
      await openDisk(read, remembered.handle, notice);
    } catch (error) {
      await restoreCapturedOpen(before);
      throw error;
    }
    rememberAutoOpen(true);
  } catch (error) {
    emit({ busy: false, error: errorMessage(error) });
  }
}

export async function saveDatabase(): Promise<void> {
  if (state.status !== "open" || state.busy) return;
  if (!state.dirty) {
    emit({ notice: "No changes to save." });
    return;
  }
  if (state.readOnly) {
    emit({ error: "This tab is read-only. Take over editing before saving." });
    return;
  }
  if (state.conflict === "disk" || state.conflict === "peer") {
    emit({ error: "Reload the file before saving; it changed outside this tab." });
    return;
  }
  if (!handle) {
    await saveCopy();
    return;
  }

  emit({ busy: true, error: null, notice: null });
  const key = fileId();
  try {
    // Ask for write permission before taking the cross-tab lock: the request
    // must stay close to the click that granted transient activation.
    const granted = await ensureWritePermission(handle);
    if (!granted) throw new Error("Write permission for that file was not granted.");
    await withFileLock(key, async () => {
      const current = await readHandle(handle!);
      if (current.hash !== state.hash) {
        throw new Error(
          `"${current.name}" changed on disk since this tab read it. Saving now would overwrite those changes.`,
        );
      }
      const bytes = exportDatabaseBytes();
      const hash = await sha256(bytes);
      await writeHandle(handle!, bytes);
      cancelScheduledSnapshot();
      tabs?.notifySaved(hash);
      emit({
        name: current.name,
        hash,
        size: bytes.byteLength,
        savedAt: new Date().toISOString(),
        dirty: false,
        conflict: null,
        busy: false,
        restored: false,
        notice: `Saved ${bytes.byteLength.toLocaleString()} bytes to ${current.name}.`,
      });
      await persistSnapshot(false, bytes, hash);
      rememberAutoOpen(true);
    });
  } catch (error) {
    const message = errorMessage(error);
    emit({
      busy: false,
      error: message,
      conflict: message.includes("changed on disk") ? "disk" : state.conflict,
    });
  }
}

export async function saveCopy(): Promise<void> {
  if (state.status !== "open" || state.busy) return;
  const bytes = exportDatabaseBytes();
  const filename = state.name ?? filenameForToday();
  downloadBytes(bytes, filename);
  const hash = await sha256(bytes);
  const hadHandle = Boolean(handle);
  const now = new Date().toISOString();
  emit({
    hash: hadHandle ? state.hash : hash,
    size: hadHandle ? state.size : bytes.byteLength,
    savedAt: hadHandle ? state.savedAt : now,
    dirty: hadHandle ? state.dirty : false,
    restored: hadHandle ? state.restored : false,
    conflict: hadHandle ? state.conflict : null,
    error: null,
    notice: hadHandle
      ? `Downloaded a copy as ${filename}. The bound file is still the one Save writes.`
      : `Downloaded ${filename}. Replace the old file with this one; the app cannot do it for you.`,
  });
  if (!hadHandle) {
    await persistSnapshot(false, bytes, hash);
    rememberAutoOpen(true);
  }
}

export async function reloadFromDisk(): Promise<void> {
  if (!handle) {
    emit({ error: "Open the file again to reload it in this browser." });
    return;
  }
  if (!confirmLeaveUnsaved("Reloading the file from disk")) return;
  emit({ busy: true, error: null, notice: null });
  try {
    const read = await readHandle(handle);
    cancelScheduledSnapshot();
    const before = captureOpenState();
    try {
      await openDatabase(read.bytes);
    } catch (error) {
      await restoreCapturedOpen(before);
      throw error;
    }
    await adoptOpenDatabase({
      name: read.name,
      hash: read.hash,
      size: read.size,
      fileHandle: handle,
      dirty: false,
    });
    emit({ notice: "Reloaded the file from disk." });
    rememberAutoOpen(true);
  } catch (error) {
    emit({ busy: false, error: errorMessage(error) });
  }
}

export function takeOverEditing(): void {
  tabs?.takeOver();
  setWritesBlocked(false);
  emit({ readOnly: false, conflict: null, notice: "This tab is now the writer." });
}

function confirmLeaveUnsaved(action: string): boolean {
  if (!state.dirty) return true;
  return window.confirm(
    `${action} replaces the changes in this tab that are not in the file yet. Download a copy first if you want to keep them. Continue?`,
  );
}

export function closeOpenDatabase(): void {
  if (state.dirty && !window.confirm(
    "You have unsaved changes. Close the database and discard them? Download a copy first if you want to keep them.",
  )) {
    return;
  }
  const wasWriter = !state.readOnly;
  cancelScheduledSnapshot();
  tabs?.close();
  tabs = null;
  closeDatabase();
  handle = null;
  setWritesBlocked(false);
  // A read-only tab shares the writer's working copy. Closing it must not
  // delete the writer's recovery snapshot or turn off auto-resume.
  if (wasWriter) {
    void deleteRecovery();
    rememberAutoOpen(false);
  }
  emit({
    ...initialFileState,
    initializing: false,
    supportsInPlaceSave: canUseFileSystemAccess(),
    rememberedName: state.rememberedName,
    rememberedFile: state.rememberedFile,
  });
}

export async function forgetRememberedHandle(): Promise<void> {
  await forgetStoredHandle();
  emit({
    rememberedName: null,
    rememberedFile: false,
    notice: "Forgot the remembered file. The file itself is untouched.",
  });
}

export function dismissNotice(): void {
  emit({ notice: null, error: null });
}
