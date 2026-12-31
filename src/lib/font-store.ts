import { isFontFormat, isValidFontId, type FontFormat } from "@/lib/fonts";

/**
 * The browser-local font library.
 *
 * Imported font files are display preferences, not household data. They live
 * in their own IndexedDB database so they never bloat the SQLite file, its
 * backups or its migrations. Metadata is kept in one store and bytes in
 * another, so opening the picker lists imported fonts without reading every
 * binary into memory; a FontFace is only created when a role uses it or its
 * row is shown in the picker.
 */

export const FONT_DB_NAME = "nutriplan-fonts";
export const FONT_DB_VERSION = 1;
const LIBRARY_STORE = "library";
const FILES_STORE = "files";

export interface ImportedFontMeta {
  id: string;
  name: string;
  fileName: string;
  format: FontFormat;
  size: number;
  importedAt: string;
}

interface StoredFontFile {
  id: string;
  bytes: ArrayBuffer;
}

function openFontDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser does not expose IndexedDB."));
      return;
    }
    const request = indexedDB.open(FONT_DB_NAME, FONT_DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(LIBRARY_STORE)) {
        database.createObjectStore(LIBRARY_STORE, { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains(FILES_STORE)) {
        database.createObjectStore(FILES_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the font library."));
    request.onblocked = () =>
      reject(new Error("Close other NutriPlan tabs so this browser can open the font library."));
  });
}

function recordMeta(value: unknown): ImportedFontMeta | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !isValidFontId(record.id)) return null;
  if (typeof record.name !== "string" || typeof record.fileName !== "string") return null;
  if (!isFontFormat(record.format)) return null;
  if (typeof record.size !== "number" || !Number.isFinite(record.size) || record.size < 0) {
    return null;
  }
  if (typeof record.importedAt !== "string") return null;
  return {
    id: record.id,
    name: record.name,
    fileName: record.fileName,
    format: record.format,
    size: record.size,
    importedAt: record.importedAt,
  };
}

function bytesFromStored(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
  }
  return null;
}

function runRead<T>(
  storeName: string,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openFontDatabase().then((database) => {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        database.close();
        callback();
      };
      try {
        const transaction = database.transaction(storeName, "readonly");
        const request = run(transaction.objectStore(storeName));
        request.onsuccess = () => finish(() => resolve(request.result));
        request.onerror = () =>
          finish(() => reject(request.error ?? new Error("Font storage request failed.")));
        transaction.onerror = () =>
          finish(() => reject(transaction.error ?? new Error("Font storage failed.")));
        transaction.onabort = () =>
          finish(() => reject(transaction.error ?? new Error("Font storage was aborted.")));
      } catch (error) {
        finish(() => reject(error));
      }
    });
  });
}

function runWrite(
  storeNames: string[],
  run: (transaction: IDBTransaction) => void,
): Promise<void> {
  return openFontDatabase().then((database) => {
    return new Promise<void>((resolve, reject) => {
      try {
        const transaction = database.transaction(storeNames, "readwrite");
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error ?? new Error("Font storage failed."));
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error ?? new Error("Font storage was aborted."));
        };
        run(transaction);
      } catch (error) {
        database.close();
        reject(error);
      }
    });
  });
}

export async function listImportedFonts(): Promise<ImportedFontMeta[]> {
  const rows = await runRead<unknown[]>(LIBRARY_STORE, (store) => store.getAll());
  return rows
    .map(recordMeta)
    .filter((record): record is ImportedFontMeta => record !== null)
    .sort((a, b) => {
      const byDate = b.importedAt.localeCompare(a.importedAt);
      return byDate !== 0 ? byDate : a.name.localeCompare(b.name);
    });
}

export async function getImportedFontBytes(id: string): Promise<ArrayBuffer | null> {
  if (!isValidFontId(id)) return null;
  const record = await runRead<StoredFontFile | undefined>(FILES_STORE, (store) => store.get(id));
  return bytesFromStored(record?.bytes);
}

export async function saveImportedFont(
  meta: ImportedFontMeta,
  bytes: ArrayBuffer,
): Promise<void> {
  await runWrite([LIBRARY_STORE, FILES_STORE], (transaction) => {
    transaction.objectStore(LIBRARY_STORE).put(meta);
    transaction.objectStore(FILES_STORE).put({ id: meta.id, bytes } satisfies StoredFontFile);
  });
}

export async function deleteImportedFont(id: string): Promise<void> {
  if (!isValidFontId(id)) return;
  await runWrite([LIBRARY_STORE, FILES_STORE], (transaction) => {
    transaction.objectStore(LIBRARY_STORE).delete(id);
    transaction.objectStore(FILES_STORE).delete(id);
  });
}
