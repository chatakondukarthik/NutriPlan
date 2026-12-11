import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The one page frame.
 *
 * Header, footer and every route key to the same 6xl measure, so moving
 * between a short screen (About) and a long one (Plan) never changes the
 * page's width or its left edge. Reading-heavy pages and forms keep a
 * narrower measure *inside* that frame rather than shrinking the frame
 * itself — the outer width is a property of the app, not of the page.
 *
 * `data-page-shell` is deliberate: it gives the layout a single structural
 * hook to test, instead of asserting on utility classes page by page.
 */
export function PageShell({
  children,
  measure = "wide",
  className,
  ...rest
}: {
  children: ReactNode;
  /** `reading` centres prose and forms at 3xl inside the 6xl frame. */
  measure?: "wide" | "reading";
  className?: string;
} & Omit<ComponentPropsWithoutRef<"main">, "children" | "className">) {
  return (
    <main
      data-page-shell=""
      className={cn("mx-auto w-full max-w-6xl px-5 py-6", className)}
      {...rest}
    >
      {measure === "reading" ? (
        <div className="mx-auto w-full max-w-3xl">{children}</div>
      ) : (
        children
      )}
    </main>
  );
}
