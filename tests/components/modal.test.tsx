import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/modal";
import { useScrollLock } from "@/components/use-scroll-lock";

/**
 * The shared modal shell.
 *
 * Everything that opens as a dialog goes through `Modal`, so these tests pin
 * the properties that were broken when dialogs lived inside the transformed
 * `#app-scroll` pane: the overlay is portalled to the body, every scroll
 * surface locks while it is open, and the panel carries the phone sheet /
 * desktop dialog layout and its own scrollable body.
 */

function ModalHarness() {
  const [open, setOpen] = useState(false);

  return (
    <div id="app-scroll" style={{ overflowY: "auto", transform: "translateZ(0)" }}>
      <button type="button" onClick={() => setOpen(true)}>
        Open key help
      </button>
      <Modal open={open} onClose={() => setOpen(false)} ariaLabel="Key help" size="2xl">
        <ModalHeader>
          <h2>Key help</h2>
        </ModalHeader>
        <ModalBody>Steps</ModalBody>
        <ModalFooter>
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

function LockHarness({ first, second }: { first: boolean; second: boolean }) {
  useScrollLock(first);
  useScrollLock(second);
  return null;
}

afterEach(() => {
  document.documentElement.style.overflow = "";
  document.body.style.overflow = "";
  // Only remove the scroll pane a test attached directly to body; a rendered
  // ModalHarness owns its #app-scroll and React cleanup removes it.
  const appScroll = document.getElementById("app-scroll");
  if (appScroll?.parentElement === document.body) appScroll.remove();
});

describe("Modal", () => {
  it("portals the dialog to the body, outside the transformed scroll pane", async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);

    await user.click(screen.getByRole("button", { name: "Open key help" }));
    const dialog = await screen.findByRole("dialog", { name: "Key help" });
    const appScroll = document.getElementById("app-scroll")!;

    expect(appScroll.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
    // body > overlay > panel: fixed positioning is relative to the viewport.
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(dialog.parentElement?.className).toContain("fixed inset-0");
    expect(dialog.className).toContain("max-sm:rounded-t-2xl");
    expect(dialog.className).toContain("sm:rounded-2xl");
    expect(dialog.className).toContain("max-sm:max-h-[min(90dvh,48rem)]");
    expect(dialog.className).toContain("sm:max-h-[min(85dvh,48rem)]");
    expect(dialog.querySelector("[data-modal-handle]")).not.toBeNull();
    expect(dialog.querySelector("[data-modal-body]")?.className).toContain("overflow-y-auto");
    expect(dialog.querySelector("[data-modal-body]")?.className).toContain("overscroll-contain");
  });

  it("locks html, body and the app scroll pane without moving the page", async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);
    const appScroll = document.getElementById("app-scroll")!;
    appScroll.scrollTop = 480;

    await user.click(screen.getByRole("button", { name: "Open key help" }));
    await screen.findByRole("dialog", { name: "Key help" });

    expect(appScroll.scrollTop).toBe(480);
    expect(appScroll.style.overflow).toBe("hidden");
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Key help" })).not.toBeInTheDocument(),
    );

    expect(appScroll.scrollTop).toBe(480);
    expect(appScroll.style.overflow).toBe("");
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });

  it("keeps the scroll lock while nested dialogs are still open", () => {
    const appScroll = document.createElement("div");
    appScroll.id = "app-scroll";
    appScroll.style.overflow = "clip";
    document.body.appendChild(appScroll);

    const { rerender } = render(<LockHarness first second />);
    expect(appScroll.style.overflow).toBe("hidden");
    expect(document.documentElement.style.overflow).toBe("hidden");

    // Closing one of two stacked dialogs leaves the page locked.
    rerender(<LockHarness first={false} second />);
    expect(appScroll.style.overflow).toBe("hidden");

    // The last release restores the original inline value.
    rerender(<LockHarness first={false} second={false} />);
    expect(appScroll.style.overflow).toBe("clip");
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });
});
