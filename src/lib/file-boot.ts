/**
 * What a page load should do with the file the browser remembers.
 *
 * This is a pure decision so the edge cases can be tested without a browser:
 * a reload is allowed to reopen a file only when the bytes on disk are still
 * the bytes this browser last saw. If they differ, the person gets a choice
 * instead of a silent overwrite. A browser without a File System Access handle
 * has only its IndexedDB working copy, so that copy is restored whether it is
 * clean or dirty; saving downloads a replacement copy. A copy with unsaved
 * edits is also restored when a handle cannot be read without a user gesture,
 * because losing those edits is worse than showing a copy banner. The one
 * exception is an explicit Close: the gate may still offer the copy, but the
 * app does not reopen it on its own.
 */

export interface RecoverySummary {
  /** Hash of the file bytes the unsaved edits were made on top of. */
  baseHash: string;
  dirty: boolean;
}

export interface BootInput {
  /** False after an explicit Close. */
  autoOpen: boolean;
  /** A file handle is remembered (Chromium desktop). */
  hasHandle: boolean;
  /** Whether the remembered handle could be read without prompting. */
  diskRead: "ok" | "failed";
  /** Hash of the file currently on disk, when readable. */
  diskHash: string | null;
  recovery: RecoverySummary | null;
}

export type BootAction = "gate" | "open-disk" | "recover";

export interface BootPlan {
  action: BootAction;
  /** The file on disk is not the version this browser last saw. */
  changed: boolean;
  /** Bind the remembered handle, so a later Save can verify and write. */
  bindHandle: boolean;
  /** The recovered browser copy contains unsaved edits. */
  dirty: boolean;
  reason: "auto-open-off" | "no-file" | "unchanged" | "changed" | "unreadable" | "no-handle";
}

export function planBoot(input: BootInput): BootPlan {
  const recovery = input.recovery;
  const readable = input.diskRead === "ok" && input.diskHash !== null;

  if (!input.autoOpen) {
    // An explicit Close is a decision. Do not silently resurrect the copy;
    // the gate can still offer it when it holds unsaved edits.
    return gate("auto-open-off", false, recovery?.dirty ?? false);
  }

  if (recovery) {
    if (input.hasHandle && readable) {
      if (recovery.baseHash === input.diskHash) {
        return recovery.dirty
          ? {
              action: "recover",
              changed: false,
              bindHandle: true,
              dirty: true,
              reason: "unchanged",
            }
          : {
              action: "open-disk",
              changed: false,
              bindHandle: false,
              dirty: false,
              reason: "unchanged",
            };
      }
      return gate("changed", true, recovery.dirty);
    }

    // No usable handle, or the browser will not read it without a gesture.
    // Unreadable does not mean unchanged: the copy is opened as a browser
    // copy, and Save re-checks the on-disk hash before writing. Browsers with
    // no handle have only this working copy, so reopen it even when clean;
    // saving downloads a replacement copy.
    if (recovery.dirty) {
      return {
        action: "recover",
        changed: false,
        bindHandle: input.hasHandle,
        dirty: true,
        reason: input.hasHandle ? "unreadable" : "no-handle",
      };
    }
    if (input.hasHandle) {
      return {
        action: "recover",
        changed: false,
        bindHandle: true,
        dirty: false,
        reason: "unreadable",
      };
    }
    return {
      action: "recover",
      changed: false,
      bindHandle: false,
      dirty: false,
      reason: "no-handle",
    };
  }

  if (input.hasHandle && readable) {
    return {
      action: "open-disk",
      changed: false,
      bindHandle: false,
      dirty: false,
      reason: "unchanged",
    };
  }
  return gate("no-file", false, false);
}

function gate(
  reason: BootPlan["reason"],
  changed: boolean,
  dirty: boolean,
): BootPlan {
  return { action: "gate", changed, bindHandle: false, dirty, reason };
}
