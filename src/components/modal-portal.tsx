"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders modal content directly under `<body>`.
 *
 * `position: fixed` is relative to the nearest ancestor with a transform, not
 * the viewport. The app's scroll pane (`#app-scroll`) carries a retained
 * transform from its entrance animation, so a dialog rendered inside it was
 * positioned in the page flow, scrolled with the page and jumped to the top
 * when focus entered it. Portalling every modal to the body escapes that trap
 * everywhere, including dialogs opened inside animated cards.
 *
 * The effect-mounted host keeps the first client paint identical to the
 * static export's server markup; dialogs are only opened after interaction
 * anyway.
 */
export function ModalPortal({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setHost(document.body);
  }, []);

  if (!host) return null;
  return createPortal(children, host);
}
