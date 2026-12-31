import { afterEach, describe, expect, it, vi } from "vitest";
import { IDB_OPEN_TIMEOUT_MS, openIdbDatabase, type IdbOpenMessages } from "@/lib/idb";
import { TimeoutError, withTimeout } from "@/lib/with-timeout";

interface FakeRequest {
  result?: unknown;
  error?: unknown;
  onupgradeneeded?: (event: unknown) => void;
  onsuccess?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onblocked?: (event: unknown) => void;
}

const MESSAGES: IdbOpenMessages = {
  unavailable: "IndexedDB is unavailable.",
  blocked: "Close the other tabs first.",
  timeout: "IndexedDB did not answer in time.",
  failed: "IndexedDB failed.",
};

function stubOpen(request: FakeRequest) {
  const open = vi.fn(() => request);
  vi.stubGlobal("indexedDB", { open });
  return open;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("withTimeout", () => {
  it("rejects with a TimeoutError and observes a later rejection", async () => {
    vi.useFakeTimers();
    let rejectLater: (error: Error) => void = () => {};
    const work = new Promise<string>((_resolve, reject) => {
      rejectLater = reject;
    });

    const guarded = withTimeout(work, 100, "Too slow.");
    const settled = guarded.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(100);
    const error = await settled;
    expect(error).toBeInstanceOf(TimeoutError);
    expect((error as Error).message).toBe("Too slow.");

    // The original promise fails after the deadline; the timeout wrapper must
    // already hold a handler for it.
    rejectLater(new Error("late failure"));
    await Promise.resolve();
  });

  it("resolves the value when the work finishes before the deadline", async () => {
    vi.useFakeTimers();
    const guarded = withTimeout(Promise.resolve("done"), 100, "Too slow.");
    await expect(guarded).resolves.toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("openIdbDatabase", () => {
  it("opens, runs the upgrade, and closes on a later version change", async () => {
    const request: FakeRequest = {};
    stubOpen(request);
    const close = vi.fn();
    const database = { close } as unknown as IDBDatabase;
    const upgrade = vi.fn();

    const opening = openIdbDatabase("test-db", 2, upgrade, MESSAGES);
    request.result = database;
    request.onupgradeneeded?.({});
    expect(upgrade).toHaveBeenCalledWith(database);
    request.onsuccess?.({});

    const opened = await opening;
    expect(opened).toBe(database);
    opened.onversionchange?.(new Event("versionchange") as IDBVersionChangeEvent);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("rejects immediately when another connection blocks the upgrade", async () => {
    vi.useFakeTimers();
    const request: FakeRequest = {};
    stubOpen(request);
    const close = vi.fn();

    const opening = openIdbDatabase("test-db", 2, () => {}, MESSAGES);
    const expectation = expect(opening).rejects.toThrow(MESSAGES.blocked);
    request.onblocked?.({});
    await expectation;
    expect(vi.getTimerCount()).toBe(0);

    // A late success must not hold an open connection after the caller moved on.
    request.result = { close } as unknown as IDBDatabase;
    request.onsuccess?.({});
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("times out when the browser never settles the open request", async () => {
    vi.useFakeTimers();
    const request: FakeRequest = {};
    const open = stubOpen(request);
    const close = vi.fn();

    const opening = openIdbDatabase("test-db", 2, () => {}, MESSAGES);
    const expectation = expect(opening).rejects.toThrow(MESSAGES.timeout);
    await vi.advanceTimersByTimeAsync(IDB_OPEN_TIMEOUT_MS);
    await expectation;
    expect(open).toHaveBeenCalledTimes(1);

    request.result = { close } as unknown as IDBDatabase;
    request.onsuccess?.({});
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("rejects with a clear error when IndexedDB is absent or open throws", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(openIdbDatabase("test-db", 1, () => {}, MESSAGES)).rejects.toThrow(
      MESSAGES.unavailable,
    );

    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("SecurityError");
      },
    });
    await expect(openIdbDatabase("test-db", 1, () => {}, MESSAGES)).rejects.toThrow("SecurityError");
  });
});
