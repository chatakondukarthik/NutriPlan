// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { clearBrowserCaches } from "@/lib/browser-cleanup";

/**
 * A purge that says "cannot be undone" must also drop the browser's copy:
 * cached documents (diary, plan, profile) and the food editor's draft.
 */

function fakeCaches() {
  const store = new Map<string, unknown>();
  return {
    store,
    async keys() {
      return [...store.keys()];
    },
    async delete(key: string) {
      return store.delete(key);
    },
  };
}

type CachesGlobal = { caches?: unknown };

describe("clearBrowserCaches", () => {
  beforeEach(() => {
    localStorage.clear();
    delete (globalThis as CachesGlobal).caches;
  });

  it("deletes every cache and only the app's draft/column keys", async () => {
    const fake = fakeCaches();
    fake.store.set("nutriplan-v2", new Response("page"));
    fake.store.set("some-old-cache", new Response("page"));
    (globalThis as CachesGlobal).caches = fake;

    localStorage.setItem("nutriplan-food-draft:create:new", "{}");
    localStorage.setItem("nutriplan-food-draft:edit:food-1", "{}");
    localStorage.setItem("nutriplan-item-sheet-columns", "[]");
    localStorage.setItem("np_theme", "dark");
    localStorage.setItem("unrelated", "keep me");

    await clearBrowserCaches();

    expect([...fake.store.keys()]).toEqual([]);
    expect(localStorage.getItem("nutriplan-food-draft:create:new")).toBeNull();
    expect(localStorage.getItem("nutriplan-food-draft:edit:food-1")).toBeNull();
    expect(localStorage.getItem("nutriplan-item-sheet-columns")).toBeNull();
    expect(localStorage.getItem("np_theme")).toBe("dark");
    expect(localStorage.getItem("unrelated")).toBe("keep me");
  });

  it("still clears drafts when Cache Storage is blocked", async () => {
    (globalThis as CachesGlobal).caches = {
      async keys(): Promise<string[]> {
        throw new Error("blocked");
      },
    };
    localStorage.setItem("nutriplan-food-draft:create:new", "{}");

    await expect(clearBrowserCaches()).resolves.toBeUndefined();
    expect(localStorage.getItem("nutriplan-food-draft:create:new")).toBeNull();
  });

  it("still clears drafts when a cache deletion rejects", async () => {
    const fake = fakeCaches();
    fake.store.set("nutriplan-v2", new Response("page"));
    (globalThis as CachesGlobal).caches = {
      keys: fake.keys,
      async delete(): Promise<boolean> {
        throw new Error("blocked");
      },
    };
    localStorage.setItem("nutriplan-food-draft:edit:food-1", "{}");
    localStorage.setItem("np_theme", "dark");
    localStorage.setItem("unrelated", "keep me");

    await expect(clearBrowserCaches()).resolves.toBeUndefined();
    expect(localStorage.getItem("nutriplan-food-draft:edit:food-1")).toBeNull();
    expect(localStorage.getItem("np_theme")).toBe("dark");
    expect(localStorage.getItem("unrelated")).toBe("keep me");
  });

  it("still clears drafts when Cache Storage is absent", async () => {
    localStorage.setItem("nutriplan-food-draft:create:new", "{}");
    localStorage.setItem("nutriplan-item-sheet-columns", "[]");
    localStorage.setItem("unrelated", "keep me");

    await expect(clearBrowserCaches()).resolves.toBeUndefined();
    expect(localStorage.getItem("nutriplan-food-draft:create:new")).toBeNull();
    expect(localStorage.getItem("nutriplan-item-sheet-columns")).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("keep me");
  });

  it("resolves when localStorage access throws", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      await expect(clearBrowserCaches()).resolves.toBeUndefined();
    } finally {
      if (descriptor) Object.defineProperty(window, "localStorage", descriptor);
      else Reflect.deleteProperty(window, "localStorage");
    }
  });
});
