"use client";

import { useEffect } from "react";

/**
 * Locks page scrolling while a modal is open.
 *
 * NutriPlan's scrolling surface is `#app-scroll`, a child of a fixed-height
 * body — not the window. Locking only `document.documentElement` or `body`
 * leaves that inner pane rolling behind the dialog (and, before dialogs were
 * portalled, rolling the dialog itself off screen). Lock all three so every
 * shell — including the start screen — behaves the same.
 *
 * Reference-counted because one dialog can open another (for example the
 * image lightbox inside the AI recipe dialog). The first lock snapshots the
 * inline styles; the last release restores them. `overflow: hidden` on a
 * scroll container keeps its scroll offset, so closing the dialog returns the
 * user to the exact place they were reading.
 */

interface SavedScrollTarget {
  element: HTMLElement;
  overflow: string;
  overscrollBehavior: string;
}

let activeLocks = 0;
let savedTargets: SavedScrollTarget[] = [];

function scrollTargets(): HTMLElement[] {
  const targets: HTMLElement[] = [document.documentElement, document.body];
  const appScroll = document.getElementById("app-scroll");
  if (appScroll) targets.push(appScroll);
  return targets;
}

function acquireScrollLock(): void {
  if (typeof document === "undefined") return;
  activeLocks += 1;
  if (activeLocks > 1) return;

  savedTargets = scrollTargets().map((element) => ({
    element,
    overflow: element.style.overflow,
    overscrollBehavior: element.style.overscrollBehavior,
  }));
  for (const { element } of savedTargets) {
    element.style.overflow = "hidden";
    element.style.overscrollBehavior = "contain";
  }
}

function releaseScrollLock(): void {
  if (activeLocks === 0) return;
  activeLocks -= 1;
  if (activeLocks > 0) return;

  for (const { element, overflow, overscrollBehavior } of savedTargets) {
    element.style.overflow = overflow;
    element.style.overscrollBehavior = overscrollBehavior;
  }
  savedTargets = [];
}

export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    acquireScrollLock();
    return releaseScrollLock;
  }, [active]);
}
