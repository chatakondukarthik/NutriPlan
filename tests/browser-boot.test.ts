// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDB_OPEN_TIMEOUT_MS } from "@/lib/idb";
import type { FileHandleLike } from "@/lib/browser-file";

/**
 * The file gate must always finish checking, even when IndexedDB blocks an
 * upgrade or a remembered file handle never answers. Each case used to leave
 * `initializing` true forever and the "Looking for your last ledger…" row on
 * screen.
 */

interface FakeRequest {
  result?: unknown;
  error?: unknown;
  onupgradeneeded?: (event: unknown) => void;
  onsuccess?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onblocked?: (event: unknown) => void;
}

interface FakeStore {
  values: Map<string, unknown>;
}

interface FakeDatabase {
  stores: Map<string, FakeStore>;
  objectStoreNames: { contains(name: string): boolean };
  onversionchange: (() => void) | null;
  close(): void;
  transaction(storeName: string): {
    objectStore(name: string): { get(key: string): FakeRequest };
    onerror: ((event: unknown) => void) | null;
    onabort: ((event: unknown) => void) | null;
  };
}

function fakeDatabase(records: Record<string, Record<string, unknown>>): FakeDatabase {
  const stores = new Map(
    Object.entries(records).map(([name, entries]) => [
      name,
      { values: new Map(Object.entries(entries)) },
    ]),
  );
  return {
    stores,
    objectStoreNames: { contains: (name) => stores.has(name) },
    onversionchange: null,
    close() {},
    transaction() {
      return {
        objectStore(name) {
          const store = stores.get(name);
          return {
            get(key) {
              const request: FakeRequest = {};
              queueMicrotask(() => {
                request.result = store?.values.get(key);
                request.onsuccess?.({});
              });
              return request;
            },
          };
        },
        onerror: null,
        onabort: null,
      };
    },
  };
}

function stubBlockedOpen(): ReturnType<typeof vi.fn> {
  const open = vi.fn(() => {
    const request: FakeRequest = {};
    queueMicrotask(() => request.onblocked?.({}));
    return request;
  });
  vi.stubGlobal("indexedDB", { open });
  return open;
}

beforeEach(() => {
  // Keep the module state, window listeners and fake timers isolated per test.
  vi.resetModules();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("initializeFileState", () => {
  it("shows the gate with an explanation when another tab blocks the database", async () => {
    const open = stubBlockedOpen();
    const { getFileState, initializeFileState } = await import("@/lib/browser-file");

    await initializeFileState();

    const state = getFileState();
    expect(open).toHaveBeenCalledTimes(1);
    expect(state.initializing).toBe(false);
    expect(state.status).toBe("closed");
    expect(state.error).toMatch(/Close the other NutriPlan tabs/);
  });

  it("stops checking when IndexedDB never settles the open request", async () => {
    vi.useFakeTimers();
    const open = vi.fn(() => ({}));
    vi.stubGlobal("indexedDB", { open });
    const { getFileState, initializeFileState } = await import("@/lib/browser-file");

    const initializing = initializeFileState();
    await vi.advanceTimersByTimeAsync(IDB_OPEN_TIMEOUT_MS);
    await initializing;

    const state = getFileState();
    expect(open).toHaveBeenCalledTimes(1);
    expect(state.initializing).toBe(false);
    expect(state.status).toBe("closed");
    expect(state.error).toMatch(/did not respond while checking its saved file/);
  });

  it("stops checking when the working-copy read never settles", async () => {
    vi.useFakeTimers();
    const database = fakeDatabase({ handles: {}, recovery: {} });
    database.transaction = () => ({
      objectStore: () => ({ get: () => ({}) }),
      onerror: null,
      onabort: null,
    });
    const open = vi.fn(() => {
      const request: FakeRequest = {};
      queueMicrotask(() => {
        request.result = database;
        request.onsuccess?.({});
      });
      return request;
    });
    vi.stubGlobal("indexedDB", { open });
    const { getFileState, initializeFileState } = await import("@/lib/browser-file");

    const initializing = initializeFileState();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(IDB_OPEN_TIMEOUT_MS);
    await initializing;

    const state = getFileState();
    expect(open).toHaveBeenCalledTimes(1);
    expect(state.initializing).toBe(false);
    expect(state.status).toBe("closed");
    expect(state.error).toMatch(/did not respond while checking its saved file/);
  });

  it("stops checking when a remembered file handle never answers", async () => {
    vi.useFakeTimers();
    const getFile = vi.fn(() => new Promise<File>(() => {}));
    const rememberedHandle: FileHandleLike = {
      name: "ledger.sqlite",
      getFile,
      createWritable: () => Promise.reject(new Error("not used")),
    };
    const database = fakeDatabase({
      handles: { current: { id: "current", handle: rememberedHandle, name: "ledger.sqlite" } },
      recovery: {},
    });
    const open = vi.fn(() => {
      const request: FakeRequest = {};
      queueMicrotask(() => {
        request.result = database;
        request.onsuccess?.({});
      });
      return request;
    });
    vi.stubGlobal("indexedDB", { open });
    vi.stubGlobal("showSaveFilePicker", vi.fn());
    vi.stubGlobal("showOpenFilePicker", vi.fn());
    const { getFileState, initializeFileState } = await import("@/lib/browser-file");

    const initializing = initializeFileState();
    await vi.advanceTimersByTimeAsync(0);
    expect(getFile).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    await initializing;

    const state = getFileState();
    expect(open).toHaveBeenCalledTimes(1);
    expect(state.initializing).toBe(false);
    expect(state.status).toBe("closed");
    expect(state.rememberedName).toBe("ledger.sqlite");
    expect(state.rememberedFile).toBe(true);
    expect(state.error).toBe("Reading ledger.sqlite took too long. Reconnect to try again.");
  });
});
