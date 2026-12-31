"use client";

import { useId, type ReactNode } from "react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/modal";

/**
 * The in-app font field guide.
 *
 * Choosing a font is easy once you have a usable file; finding a trustworthy
 * one, understanding which formats work, or having one made is the part
 * people rarely get told. The guide keeps those answers one click away from
 * the typeface picker without loading anything from a third-party host.
 */
const SOURCES = [
  {
    name: "Google Fonts",
    href: "https://fonts.google.com",
    note: "A large free, open-source library. Use “Download family”, unzip the folder and pick a .ttf, .otf or .woff2 file.",
  },
  {
    name: "Fontshare",
    href: "https://www.fontshare.com",
    note: "Curated free families from the Indian Type Foundry. Download the family pack and choose a file from the archive.",
  },
  {
    name: "Font Squirrel",
    href: "https://www.fontsquirrel.com",
    note: "Free fonts and web kits. Check each font’s licence before use; pick the .woff2 or desktop font file.",
  },
  {
    name: "Fontsource",
    href: "https://fontsource.org",
    note: "Open-source fonts packaged for the web. Download the family’s web-ready files and choose a .woff2.",
  },
] as const;

const PICKS = [
  { name: "Atkinson Hyperlegible", note: "body", href: "https://fonts.google.com/specimen/Atkinson+Hyperlegible" },
  { name: "Lexend", note: "body or headings", href: "https://fonts.google.com/specimen/Lexend" },
  { name: "JetBrains Mono", note: "numbers & code", href: "https://fonts.google.com/specimen/JetBrains+Mono" },
  { name: "IBM Plex Mono", note: "numbers & code", href: "https://fonts.google.com/specimen/IBM+Plex+Mono" },
] as const;

const FORMATS = [
  { ext: ".woff2", label: "Best for the web", note: "Smallest and fastest; recommended when the download offers it." },
  { ext: ".woff", label: "Older web format", note: "Works fine; usually larger than WOFF2." },
  { ext: ".ttf", label: "TrueType", note: "Common in desktop font downloads and zips." },
  { ext: ".otf", label: "OpenType", note: "Also common in desktop downloads; works the same way here." },
] as const;

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-accent underline underline-offset-2 hover:text-accent-strong"
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function SectionHeading({
  id,
  number,
  children,
}: {
  id: string;
  number: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent/15 font-ledger text-[10px] font-bold text-accent"
      >
        {number}
      </span>
      <h3 id={id} className="font-display text-sm font-semibold tracking-tight text-ink">
        {children}
      </h3>
    </div>
  );
}

export function FontGuideDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const introId = useId();

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      describedBy={introId}
      size="2xl"
    >
      <ModalHeader>
        <p className="font-ledger text-[9px] uppercase tracking-[0.22em] text-accent">
          Typography · Font guide
        </p>
        <h2
          id={titleId}
          className="mt-1.5 font-display text-lg font-semibold leading-snug tracking-tight text-ink sm:text-xl"
        >
          Find or make your own typeface
        </h2>
        <p id={introId} className="mt-1.5 text-xs leading-relaxed text-muted">
          Get a font file from a trusted source — or have one made for you — then import
          it under Settings → Appearance → Typefaces. NutriPlan never downloads fonts
          from the internet.
        </p>
      </ModalHeader>

      <ModalBody className="space-y-6">
        <section aria-labelledby="font-guide-sources">
          <SectionHeading id="font-guide-sources" number="1">
            Where to get fonts
          </SectionHeading>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            These sites host fonts from independent designers and foundries. Each opens
            in a new tab only when you click it.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {SOURCES.map((source) => (
              <div
                key={source.name}
                className="rounded-xl border border-line bg-bg p-3"
              >
                <GuideLink href={source.href}>{source.name}</GuideLink>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">{source.note}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-xl border border-line bg-bg p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
              Good places to start
            </p>
            <ul className="mt-2 grid gap-1.5 text-xs sm:grid-cols-2">
              {PICKS.map((pick) => (
                <li key={pick.name} className="flex flex-wrap items-baseline gap-x-1.5">
                  <GuideLink href={pick.href}>{pick.name}</GuideLink>
                  <span className="text-[10px] text-faint">for {pick.note}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="font-guide-formats">
          <SectionHeading id="font-guide-formats" number="2">
            Get a file NutriPlan can read
          </SectionHeading>
          <ol className="mt-3 space-y-2 text-xs leading-relaxed text-ink/85">
            <li className="flex gap-2">
              <span className="font-ledger text-[10px] text-accent">1</span>
              <span>Download a family or pack, then unzip it if it arrives as a zip.</span>
            </li>
            <li className="flex gap-2">
              <span className="font-ledger text-[10px] text-accent">2</span>
              <span>
                Open the folder and choose one font file — a <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.woff2</code> if
                there is one, otherwise a <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.ttf</code> or{" "}
                <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">.otf</code>.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="font-ledger text-[10px] text-accent">3</span>
              <span>
                Import it in Typefaces, then assign it to Headings, Body, Numbers &amp;
                stats or Code &amp; technical.
              </span>
            </li>
          </ol>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {FORMATS.map((format) => (
              <div
                key={format.ext}
                className="flex items-baseline gap-2 rounded-xl border border-line bg-bg px-3 py-2"
              >
                <code className="font-mono text-[11px] font-semibold text-ink">{format.ext}</code>
                <span className="text-[11px] text-muted">
                  <span className="font-medium text-ink/80">{format.label}.</span> {format.note}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-[11px] leading-relaxed text-muted">
            <p>
              <strong className="text-ink/80">Not accepted:</strong> .eot, .svg fonts, .ttc
              or other font collections, .zip archives and stylesheet files. Choose a
              single .woff2, .woff, .ttf or .otf font file instead.
            </p>
            <p className="mt-1.5">
              <strong className="text-ink/80">One file is one face.</strong> Pick the
              Regular weight for a static family; bold and italic are synthesised where
              needed. Variable fonts can cover several weights in one file. Limits are
              25 MB per file and 100 MB for the imported library.
            </p>
          </div>
        </section>

        <section aria-labelledby="font-guide-custom">
          <SectionHeading id="font-guide-custom" number="3">
            Have a font made for you
          </SectionHeading>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            A typeface does not have to come from a catalogue. A designer can make one
            for your household or project, or you can adapt an open-licensed font
            yourself.
          </p>
          <div className="mt-3 grid gap-2">
            <div className="rounded-xl border border-line bg-bg p-3">
              <h4 className="text-xs font-semibold text-ink">Commission a type designer</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Describe where the font will be used — headings, long-form body text,
                numbers or code — plus any scripts, languages, weights and styles you
                need. Ask for a licence that covers self-hosting in a personal browser
                app, and for delivery as webfont files (.woff2), with .ttf or .otf
                masters as a backup. A variable font, or a Regular/Bold/Italic set, gives
                you the most flexibility; test it at 12–16 px body sizes and at large
                heading sizes before you import it.
              </p>
            </div>
            <div className="rounded-xl border border-line bg-bg p-3">
              <h4 className="text-xs font-semibold text-ink">Make or adapt one yourself</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Start from a font you designed or one whose licence allows modification
                (many open fonts do, but a Reserved Font Name means a modified version
                must be renamed). Use a font editor such as FontForge, Glyphs or FontLab,
                or script the work with Python’s{" "}
                <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">fonttools</code>.
                Export a .ttf or .otf, then compress it to .woff2 with{" "}
                <code className="rounded bg-ink/5 px-1 py-0.5 font-mono text-[10px]">
                  fonttools ttLib.woff2 compress
                </code>{" "}
                or a webfont converter. Check numerals are tabular for Numbers &amp;
                stats, and check punctuation, accents and bold before importing.
              </p>
            </div>
            <div className="rounded-xl border border-warn-line bg-warn-soft px-3 py-2.5 text-[11px] leading-relaxed text-warn-ink">
              <strong>Check the licence.</strong> Free to download is not always the same
              as free to modify or share. Read the font’s licence before importing or
              passing the file on. Imported files stay in your browser and are never
              redistributed by NutriPlan.
            </div>
          </div>
        </section>

        <section
          aria-label="Where imported fonts are stored"
          className="rounded-xl border border-line bg-surface-2 px-3 py-3 text-[11px] leading-relaxed text-muted"
        >
          <h3 className="text-xs font-semibold text-ink">Where your fonts live</h3>
          <p className="mt-1">
            Imported files are kept only in this browser’s local font library. They
            survive a hard refresh and work offline, but they are not uploaded, not in
            your SQLite database file and not synced to another browser or device.
            “Reset typefaces” (or “Reset to defaults” in the picker) asks first, then
            returns roles to their bundled defaults and keeps your imported files; delete
            a font in the picker to remove it, or clear this site’s data to remove all of
            them.
          </p>
        </section>
      </ModalBody>

      <ModalFooter className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          autoFocus
          className="min-h-10 w-full rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-strong active:opacity-90 sm:min-h-0 sm:w-auto sm:py-2"
        >
          Close
        </button>
      </ModalFooter>
    </Modal>
  );
}
