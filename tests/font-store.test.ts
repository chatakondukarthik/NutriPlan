import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FONT_DB_NAME,
  deleteImportedFont,
  getImportedFontBytes,
  listImportedFonts,
  saveImportedFont,
  type ImportedFontMeta,
} from "@/lib/font-store";

/**
 * The font library's own store.
 *
 * Imported bytes live in IndexedDB, separate from the SQLite file. This small
 * in-memory IndexedDB shim pins the transaction shape: metadata and bytes are
 * written and deleted together, lists are newest first, and malformed rows
 * never reach the picker.
 */

interface FakeRequest {
  result?: unknown;
  error?: unknown;
  onsuccess?: ((event: unknown) => void) | null;
  onerror?: ((event: unknown) => void) | null;
}

interface FakeStore {
  rows: Map<string, Record<string, unknown>>;
  keyPath: string;
}

function schedule(callback: () => void): void {
  queueMicrotask(callback);
}

class FakeObjectStore {
  private readonly store: FakeStore;

  constructor(store: FakeStore) {
    this.store = store;
  }

  private request<T>(run: () => T): FakeRequest {
    const request: FakeRequest = {};
    schedule(() => {
      try {
        request.result = run();
        request.onsuccess?.({ target: request });
      } catch (error) {
        request.error = error;
        request.onerror?.({ target: request });
      }
    });
    return request;
  }

  getAll(): FakeRequest {
    return this.request(() => [...this.store.rows.values()]);
  }

  get(key: string): FakeRequest {
    return this.request(() => this.store.rows.get(key));
  }

  put(value: Record<string, unknown>): FakeRequest {
    return this.request(() => {
      this.store.rows.set(String(value[this.store.keyPath]), { ...value });
      return undefined;
    });
  }

  delete(key: string): FakeRequest {
    return this.request(() => {
      this.store.rows.delete(key);
      return undefined;
    });
  }
}

class FakeTransaction {
  error: unknown = null;
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private readonly stores: Map<string, FakeStore>;

  constructor(stores: Map<string, FakeStore>, names: string[]) {
    this.stores = new Map();
    for (const name of names) {
      const store = stores.get(name);
      if (!store) throw new Error(`missing store ${name}`);
      this.stores.set(name, store);
    }
    schedule(() => this.oncomplete?.());
  }

  objectStore(name: string): FakeObjectStore {
    const store = this.stores.get(name);
    if (!store) throw new Error(`missing store ${name}`);
    return new FakeObjectStore(store);
  }

  abort(): void {
    schedule(() => this.onabort?.());
  }
}

class FakeDatabase {
  readonly stores = new Map<string, FakeStore>();
  onversionchange: (() => void) | null = null;

  readonly objectStoreNames = {
    contains: (name: string) => this.stores.has(name),
  };

  createObjectStore(name: string, options?: { keyPath?: string }): FakeObjectStore {
    const store: FakeStore = { rows: new Map(), keyPath: options?.keyPath ?? "id" };
    this.stores.set(name, store);
    return new FakeObjectStore(store);
  }

  transaction(names: string | string[], _mode: "readonly" | "readwrite"): FakeTransaction {
    return new FakeTransaction(this.stores, Array.isArray(names) ? names : [names]);
  }

  close(): void {}
}

interface FakeIndexedDbOptions {
  databases: Map<string, FakeDatabase>;
  openError: Error | null;
  blocked: boolean;
}

function installFakeIndexedDb(options: FakeIndexedDbOptions): void {
  vi.stubGlobal("indexedDB", {
    open(name: string): FakeRequest {
      const request: FakeRequest = {};
      schedule(() => {
        if (options.blocked) {
          request.error = new Error("blocked");
          request.onerror?.({ target: request });
          return;
        }
        if (options.openError) {
          request.error = options.openError;
          request.onerror?.({ target: request });
          return;
        }
        let database = options.databases.get(name);
        const isNew = !database;
        if (!database) {
          database = new FakeDatabase();
          options.databases.set(name, database);
        }
        request.result = database;
        if (isNew) {
          (request as FakeRequest & { onupgradeneeded?: (event: unknown) => void }).onupgradeneeded?.(
            { target: request },
          );
        }
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  });
}

const state: FakeIndexedDbOptions = {
  databases: new Map(),
  openError: null,
  blocked: false,
};

beforeEach(() => {
  state.databases = new Map();
  state.openError = null;
  state.blocked = false;
  installFakeIndexedDb(state);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const META: ImportedFontMeta = {
  id: "f-one",
  name: "One",
  fileName: "One.woff2",
  format: "woff2",
  size: 8,
  importedAt: "2026-12-30T10:00:00.000Z",
};

function bytes(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

describe("font store", () => {
  it("saves metadata and bytes, lists newest first and reads bytes back", async () => {
    const older: ImportedFontMeta = {
      ...META,
      id: "f-old",
      name: "Older",
      importedAt: "2026-12-29T10:00:00.000Z",
    };
    const newer: ImportedFontMeta = {
      ...META,
      id: "f-new",
      name: "Newer",
      importedAt: "2026-12-30T11:00:00.000Z",
    };
    const firstBytes = bytes(1, 2, 3, 4);

    await saveImportedFont(older, bytes(9, 9));
    await saveImportedFont(newer, firstBytes);

    expect(FONT_DB_NAME).toBe("nutriplan-fonts");
    expect(await listImportedFonts()).toEqual([newer, older]);
    expect(await getImportedFontBytes("f-new")).toEqual(firstBytes);
    expect(await getImportedFontBytes("f-missing")).toBeNull();
  });

  it("deletes metadata and bytes together", async () => {
    await saveImportedFont(META, bytes(1, 2));
    await deleteImportedFont(META.id);

    expect(await listImportedFonts()).toEqual([]);
    expect(await getImportedFontBytes(META.id)).toBeNull();
  });

  it("ignores malformed rows and invalid ids", async () => {
    await saveImportedFont(META, bytes(1));
    const database = state.databases.get(FONT_DB_NAME)!;
    const library = database.stores.get("library")!;
    library.rows.set("bad-format", { ...META, id: "bad-format", format: "svg" });
    library.rows.set("bad-name", { ...META, id: "bad-name", name: 42 });
    library.rows.set("bad-id", { ...META, id: "../escape" });

    expect(await listImportedFonts()).toEqual([META]);
    expect(await getImportedFontBytes("../escape")).toBeNull();
    await expect(deleteImportedFont("bad id")).resolves.toBeUndefined();
  });

  it("rejects when the browser blocks opening the database", async () => {
    state.blocked = true;
    await expect(listImportedFonts()).rejects.toThrow(/blocked/);
    await expect(saveImportedFont(META, bytes(1))).rejects.toThrow(/blocked/);
  });

  it("rejects when opening the database reports an error", async () => {
    state.openError = new Error("database unavailable");
    await expect(listImportedFonts()).rejects.toThrow(/database unavailable/);
  });
});
