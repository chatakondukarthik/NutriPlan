import { cn } from "@/lib/cn";
import type { Provenance } from "@/lib/provenance";

/**
 * The one provenance badge the foods list, the detail pages and the recipes
 * list share. Quiet by default: a measured value should not scream.
 */
export function ProvenanceChip({
  provenance,
  className,
}: {
  provenance: Provenance;
  className?: string;
}) {
  return (
    <details className="group relative inline-flex">
      <summary
        aria-label={`${provenance.short}. ${provenance.title}`}
        className={cn(
          "inline-flex cursor-help list-none items-center rounded bg-ink/[0.07] px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-ink/65 marker:content-none [&::-webkit-details-marker]:hidden",
          className,
        )}
      >
        {provenance.short}
      </summary>
      <span
        role="tooltip"
        className="absolute left-0 top-full z-20 mt-1 hidden w-56 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-surface px-2 py-1.5 text-left text-[10px] font-normal normal-case tracking-normal text-ink shadow-card group-open:block"
      >
        {provenance.title}
      </span>
    </details>
  );
}
