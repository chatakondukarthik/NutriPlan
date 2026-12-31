/**
 * Bounded IndexedDB opening.
 *
 * An upgrade can be blocked by another open tab or old connection, and some
 * browser states never deliver `blocked` at all. Opening without a deadline
 * leaves callers waiting forever. A late success after the deadline closes
 * the connection immediately so it cannot block another tab's upgrade.
 */

export const IDB_OPEN_TIMEOUT_MS = 3_000;

export interface IdbOpenMessages {
  unavailable: string;
  blocked: string;
  timeout: string;
  failed: string;
}

export function openIdbDatabase(
  name: string,
  version: number,
  upgrade: (database: IDBDatabase) => void,
  messages: IdbOpenMessages,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error(messages.unavailable));
      return;
    }

    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(name, version);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(messages.failed));
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(error);
    };

    timer = setTimeout(() => fail(new Error(messages.timeout)), IDB_OPEN_TIMEOUT_MS);

    request.onupgradeneeded = () => {
      try {
        upgrade(request.result);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(messages.failed));
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (settled) {
        // The caller already moved on after a blocked or timed-out open.
        database.close();
        return;
      }
      settled = true;
      if (timer) clearTimeout(timer);
      // Never hold a later tab's upgrade open; callers still close after
      // each transaction.
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => fail(request.error ?? new Error(messages.failed));
    request.onblocked = () => fail(new Error(messages.blocked));
  });
}
