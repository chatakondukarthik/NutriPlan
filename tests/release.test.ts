import { afterEach, describe, expect, it, vi } from "vitest";
import packageJson from "../package.json";
import {
  APP_VERSION,
  LATEST_RELEASE,
  RELEASES,
  releaseDateLabel,
} from "@/lib/release";
import {
  RELEASE_SEEN_KEY,
  hasUnseenRelease,
  markReleaseSeen,
  readSeenRelease,
} from "@/lib/release-storage";

/**
 * The version is a contract, not decoration.
 *
 * A release note is what the person sees after an update. It must describe
 * the build that is actually running, so the newest note and `package.json`
 * are pinned together here. The seen marker is a browser preference: it must
 * remember one version, survive a missing storage API, and never touch the
 * SQLite file.
 */

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("release metadata", () => {
  it("takes the app version from package.json", () => {
    expect(APP_VERSION).toBe(packageJson.version);
  });

  it("keeps the newest note on the running version", () => {
    expect(LATEST_RELEASE.version).toBe(APP_VERSION);
    expect(RELEASES[0]).toBe(LATEST_RELEASE);
  });

  it("lists distinct versions newest first", () => {
    const versions = RELEASES.map((release) => release.version);
    expect(new Set(versions).size).toBe(versions.length);

    const ranked = versions.map((version) => version.split(".").map(Number));
    for (let index = 1; index < ranked.length; index += 1) {
      const [major, minor, patch] = ranked[index - 1]!;
      const [nextMajor, nextMinor, nextPatch] = ranked[index]!;
      expect(
        major! * 1_000_000 + minor! * 1_000 + patch!,
      ).toBeGreaterThan(nextMajor! * 1_000_000 + nextMinor! * 1_000 + nextPatch!);
    }
  });

  it("writes notes a person can use", () => {
    for (const release of RELEASES) {
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(`${release.date}T00:00:00Z`))).toBe(false);
      expect(release.title.trim()).not.toBe("");
      expect(release.summary.trim()).not.toBe("");
      expect(release.details.length).toBeGreaterThan(0);
      for (const paragraph of release.details) expect(paragraph.trim()).not.toBe("");
      expect(release.changes.length).toBeGreaterThan(0);
      for (const change of release.changes) expect(change.trim()).not.toBe("");
      for (const link of release.links ?? []) {
        expect(link.label.trim()).not.toBe("");
        expect(link.href).toMatch(/^(\/[a-z0-9#/_-]*|https:\/\/)/i);
      }
    }
  });

  it("formats dates without the browser locale", () => {
    expect(releaseDateLabel("2026-12-12")).toBe("12 Dec 2026");
    expect(releaseDateLabel("2026-01-02")).toBe("2 Jan 2026");
    expect(releaseDateLabel("not-a-date")).toBe("not-a-date");
  });
});

describe("release seen marker", () => {
  it("shows an unseen version and remembers the one that was read", () => {
    const storage = memoryStorage();
    vi.stubGlobal("window", { localStorage: storage });

    expect(readSeenRelease()).toBeNull();
    expect(hasUnseenRelease()).toBe(true);

    markReleaseSeen();

    expect(readSeenRelease()).toBe(APP_VERSION);
    expect(storage.getItem(RELEASE_SEEN_KEY)).toBe(APP_VERSION);
    expect(hasUnseenRelease()).toBe(false);
  });

  it("treats a different version as unseen again", () => {
    vi.stubGlobal("window", { localStorage: memoryStorage() });
    markReleaseSeen("0.1.0");

    expect(hasUnseenRelease("0.2.0")).toBe(true);
    expect(hasUnseenRelease("0.1.0")).toBe(false);
  });

  it("ignores blank storage", () => {
    const storage = memoryStorage();
    storage.setItem(RELEASE_SEEN_KEY, "   ");
    vi.stubGlobal("window", { localStorage: storage });

    expect(readSeenRelease()).toBeNull();
    expect(hasUnseenRelease()).toBe(true);
  });

  it("degrades when there is no window or storage throws", () => {
    expect(readSeenRelease()).toBeNull();
    expect(hasUnseenRelease()).toBe(true);

    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });

    expect(readSeenRelease()).toBeNull();
    expect(hasUnseenRelease()).toBe(true);
    expect(() => markReleaseSeen()).not.toThrow();
  });
});
