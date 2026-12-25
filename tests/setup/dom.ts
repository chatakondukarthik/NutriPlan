import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// jsdom does not implement these, and both are used by the app:
// - `matchMedia` powers the theme listener.
// - `ResizeObserver` powers layout-aware components.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// jsdom 31.3 moved its Blob storage behind private fields that Vitest 5.1.x
// cannot read, so `URL.createObjectURL` throws before our preview code runs.
// Component tests only need a stable URL string for an <img> source; stub the
// object URL API here for every DOM test instead of per-file feature checks.
let objectUrlCount = 0;

URL.createObjectURL = () => `blob:nutriplan-test-${(objectUrlCount += 1)}`;
URL.revokeObjectURL = () => undefined;

// axe-core touches a canvas for colour contrast. jsdom has no renderer and
// logs a "Not implemented" warning for every probe; the rules that need it
// are disabled in these tests.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
}
