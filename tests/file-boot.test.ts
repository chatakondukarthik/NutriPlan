import { describe, expect, it } from "vitest";
import { planBoot, type BootInput } from "@/lib/file-boot";

/**
 * Reload must not silently replace unsaved work, and must continue from the
 * browser working copy when nothing changed. These cases pin the decision table
 * that sits between the remembered handle, the on-disk hash and the browser
 * recovery copy.
 */

const CLEAN = { baseHash: "aaa", dirty: false } as const;
const DIRTY = { baseHash: "aaa", dirty: true } as const;

function input(overrides: Partial<BootInput>): BootInput {
  return {
    autoOpen: true,
    hasHandle: true,
    diskRead: "ok",
    diskHash: "aaa",
    recovery: null,
    ...overrides,
  };
}

describe("planBoot", () => {
  it("shows the gate when the browser remembers nothing", () => {
    expect(
      planBoot(input({ hasHandle: false, diskRead: "failed", diskHash: null })),
    ).toMatchObject({ action: "gate", reason: "no-file" });
  });

  it("reopens an unchanged file silently", () => {
    expect(planBoot(input({}))).toMatchObject({
      action: "open-disk",
      changed: false,
      reason: "unchanged",
    });
  });

  it("does not auto-open after an explicit close", () => {
    expect(planBoot(input({ autoOpen: false }))).toMatchObject({
      action: "gate",
      reason: "auto-open-off",
    });
  });

  it("does not silently reopen a dirty copy after an explicit close", () => {
    // Close deletes the copy. If a delete did not finish, the gate may offer
    // it, but it must not override the person's decision to close.
    expect(planBoot(input({ autoOpen: false, recovery: DIRTY }))).toMatchObject({
      action: "gate",
      dirty: true,
      reason: "auto-open-off",
    });
  });

  it("reopens the file when the browser holds a clean copy of the same bytes", () => {
    expect(planBoot(input({ recovery: CLEAN }))).toMatchObject({
      action: "open-disk",
      changed: false,
    });
  });

  it("restores a clean copy in browsers with no handle as a browser copy", () => {
    expect(
      planBoot(
        input({
          hasHandle: false,
          diskRead: "failed",
          diskHash: null,
          recovery: CLEAN,
        }),
      ),
    ).toMatchObject({
      action: "recover",
      changed: false,
      bindHandle: false,
      dirty: false,
      reason: "no-handle",
    });
  });

  it("restores unsaved edits when the file is unchanged", () => {
    expect(planBoot(input({ recovery: DIRTY }))).toMatchObject({
      action: "recover",
      dirty: true,
      bindHandle: true,
      changed: false,
    });
  });

  it("offers a choice when the file changed on disk", () => {
    expect(
      planBoot(input({ recovery: CLEAN, diskHash: "bbb" })),
    ).toMatchObject({
      action: "gate",
      changed: true,
      dirty: false,
      reason: "changed",
    });
  });

  it("offers recovery when the file changed and the browser has unsaved edits", () => {
    expect(
      planBoot(input({ recovery: DIRTY, diskHash: "bbb" })),
    ).toMatchObject({
      action: "gate",
      changed: true,
      dirty: true,
      reason: "changed",
    });
  });

  it("opens the browser copy when permission is not available without a click", () => {
    expect(
      planBoot(input({ recovery: CLEAN, diskRead: "failed", diskHash: null })),
    ).toMatchObject({
      action: "recover",
      dirty: false,
      bindHandle: true,
      changed: false,
      reason: "unreadable",
    });
  });

  it("restores unsaved edits even when the file cannot be read", () => {
    expect(
      planBoot(input({ recovery: DIRTY, diskRead: "failed", diskHash: null })),
    ).toMatchObject({
      action: "recover",
      dirty: true,
      bindHandle: true,
      reason: "unreadable",
    });
  });

  it("restores a dirty copy in browsers with no file handle", () => {
    expect(
      planBoot(
        input({
          hasHandle: false,
          diskRead: "failed",
          diskHash: null,
          recovery: DIRTY,
        }),
      ),
    ).toMatchObject({
      action: "recover",
      dirty: true,
      bindHandle: false,
      reason: "no-handle",
    });
  });

  it("shows the gate when the remembered handle cannot be read and there is no copy", () => {
    expect(
      planBoot(input({ recovery: null, diskRead: "failed", diskHash: null })),
    ).toMatchObject({ action: "gate", reason: "no-file" });
  });
});
