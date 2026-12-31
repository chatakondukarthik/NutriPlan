"use client";

import { motion, useAnimate } from "motion/react";
import { useState, type ReactNode } from "react";
import { CheckIcon, MonitorIcon, MoonIcon, SparkleIcon, SunIcon } from "@/components/icons";
import { useMotionEnabled, useTheme } from "@/components/theme-provider";
import { useFonts } from "@/components/font-provider";
import { TypefaceSettings } from "@/components/typeface-settings";
import { SPRING } from "@/lib/motion/tokens";
import {
  ACCENTS,
  ACCENT_LABELS,
  ACCENT_PREVIEW,
  MODE_DESCRIPTIONS,
  MODE_LABELS,
  THEME_MODES,
} from "@/lib/theme";
import { cn } from "@/lib/cn";

const MODE_ICONS = {
  system: MonitorIcon,
  light: SunIcon,
  dark: MoonIcon,
};

const ZONE_LABEL = "text-[10px] font-semibold uppercase tracking-wider text-faint";

const COLOR_ROLES = [
  { label: "Surface", swatch: "bg-surface", token: "--color-surface" },
  { label: "BG", swatch: "bg-canvas", token: "--color-canvas" },
  { label: "Line", swatch: "bg-line", token: "--color-line" },
  { label: "Accent", swatch: "bg-accent", token: "--color-accent" },
  { label: "Success", swatch: "bg-leaf", token: "--color-leaf" },
  { label: "Warn", swatch: "bg-warn", token: "--color-warn" },
  { label: "Danger", swatch: "bg-danger", token: "--color-danger" },
] as const;

const TYPE_SAMPLES = [
  { label: "Display", sample: "Thali", token: "--font-display", className: "font-display text-xs" },
  { label: "Body", sample: "Meal", token: "--font-sans", className: "text-xs" },
  { label: "Ledger", sample: "338", token: "--font-ledger", className: "font-ledger text-[11px] tabular" },
  { label: "Mono", sample: "01/04", token: "--font-mono", className: "font-mono text-[11px]" },
] as const;

function PreviewZone({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <h3 className={ZONE_LABEL}>{label}</h3>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

function MotionCell({
  name,
  label,
  sample,
  onReplay,
}: {
  name: string;
  label: string;
  sample: ReactNode;
  onReplay: (name: string) => void;
}) {
  return (
    <button
      type="button"
      data-motion-replay={name}
      aria-label={`Replay ${label} motion`}
      onClick={() => onReplay(name)}
      className="group rounded-md border border-line bg-surface-2 px-1 py-1.5 text-center transition hover:border-accent/50 hover:bg-accent/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span className="grid h-5 place-items-center">{sample}</span>
      <span className="mt-1 block text-[9px] text-muted group-hover:text-ink">{label}</span>
    </button>
  );
}

/**
 * Event-driven motion. Nothing animates on first paint: a specimen moves only
 * when someone presses it, so the card is a lab rather than a museum piece.
 * All keyframes are transform/opacity, and a disabled gate writes no styles.
 */
function MotionSpecimens({ enabled }: { enabled: boolean }) {
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const [status, setStatus] = useState<string | null>(null);
  const ease = [0.2, 0, 0, 1] as const;

  function staggerBars(): HTMLElement[] {
    return Array.from(
      scope.current?.querySelectorAll<HTMLElement>('[data-motion-sample="stagger"] > span') ?? [],
    );
  }

  function replay(name: string): void {
    if (!enabled) {
      setStatus("Motion is paused — turn it on in Appearance.");
      return;
    }
    const label = name[0].toUpperCase() + name.slice(1);
    setStatus(`Replaying ${label}`);
    if (name === "rise") {
      void animate('[data-motion-sample="rise"]', { opacity: [0, 1], y: [6, 0] }, SPRING.settle);
    } else if (name === "pop") {
      void animate('[data-motion-sample="pop"]', { opacity: [0, 1], scale: [0.7, 1] }, { duration: 0.24, ease });
    } else if (name === "drop") {
      void animate('[data-motion-sample="drop"]', { opacity: [0, 1], y: [-6, 0] }, SPRING.drop);
    } else if (name === "stagger") {
      staggerBars().forEach((bar, index) => {
        void animate(
          bar,
          { opacity: [0, 1], y: [3, 0] },
          { ...SPRING.settle, delay: index * 0.04 },
        );
      });
    }
  }

  function replayAll(): void {
    if (!enabled) {
      setStatus("Motion is paused — turn it on in Appearance.");
      return;
    }
    setStatus("Replaying all four specimens");
    void Promise.all([
      animate('[data-motion-sample="rise"]', { opacity: [0, 1], y: [6, 0] }, SPRING.settle),
      animate('[data-motion-sample="pop"]', { opacity: [0, 1], scale: [0.7, 1] }, { duration: 0.24, ease, delay: 0.1 }),
      animate('[data-motion-sample="drop"]', { opacity: [0, 1], y: [-6, 0] }, { ...SPRING.drop, delay: 0.2 }),
      ...staggerBars().map((bar, index) =>
        animate(
          bar,
          { opacity: [0, 1], y: [3, 0] },
          { ...SPRING.settle, delay: 0.3 + index * 0.04 },
        ),
      ),
    ]);
  }

  return (
    <PreviewZone label="Motion">
      <div ref={scope}>
        <div className="flex justify-end">
          <button
            type="button"
            data-motion-replay="all"
            onClick={replayAll}
            className="rounded-md border border-line px-1.5 py-0.5 text-[9px] font-medium text-muted transition hover:border-accent/50 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Replay all
          </button>
        </div>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          <MotionCell
            name="rise"
            label="Rise"
            onReplay={replay}
            sample={
              <span
                data-motion-sample="rise"
                className="block h-2.5 w-4 rounded-sm border border-accent/40 bg-accent/15"
              />
            }
          />
          <MotionCell
            name="pop"
            label="Pop"
            onReplay={replay}
            sample={<span data-motion-sample="pop" className="h-3 w-3 rounded-full bg-leaf" />}
          />
          <MotionCell
            name="drop"
            label="Drop"
            onReplay={replay}
            sample={<span data-motion-sample="drop" className="h-2.5 w-2.5 rounded-sm bg-gold" />}
          />
          <MotionCell
            name="stagger"
            label="Stagger"
            onReplay={replay}
            sample={
              <span className="flex items-end gap-0.5" data-motion-sample="stagger">
                {[0, 1, 2].map((index) => (
                  <span key={index} className="h-2.5 w-0.5 rounded-full bg-accent" />
                ))}
              </span>
            }
          />
        </div>
        <p className="mt-1 text-[9px] leading-relaxed text-faint">
          Press a tile to replay it. Motion obeys the Appearance switch and your system setting.
        </p>
        {status && (
          <p role="status" className="mt-1 text-[9px] text-muted">
            {status}
          </p>
        )}
      </div>
    </PreviewZone>
  );
}

export function ThemeSettingsPanel() {
  const { settings, setMode, setAccent, setMotion, setSound, setTransition, reset } = useTheme();
  const { resetFontRoles } = useFonts();
  const motionEnabled = useMotionEnabled();
  const [demoButton, setDemoButton] = useState("Primary");
  const [demoToggle, setDemoToggle] = useState(true);
  const [demoChip, setDemoChip] = useState("All");
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  async function copyToken(token: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(token);
      setCopyStatus(`Copied ${token}`);
    } catch {
      setCopyStatus("Copy unavailable in this browser");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px] lg:items-start">
      <section className="rounded-card border border-line bg-surface p-5 shadow-card">
        <h2 className="font-display text-sm font-semibold tracking-tight text-ink">Appearance</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          These tokens are used by every screen. Add a new page and it inherits the
          same palette, radius and motion rules.
        </p>

        <div className="mt-5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            Mode
          </span>
          <div
            role="group"
            aria-label="Colour mode"
            className="mt-1.5 flex rounded-control bg-ink/5 p-1"
          >
            {THEME_MODES.map((mode) => {
              const Icon = MODE_ICONS[mode];
              const active = settings.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setMode(mode)}
                  aria-pressed={active}
                  className={cn(
                    "relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition",
                    active ? "text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="theme-mode-pill"
                      className="absolute inset-0 rounded-lg bg-surface shadow-sm"
                      transition={
                        motionEnabled
                          ? { type: "spring", stiffness: 420, damping: 34 }
                          : { duration: 0 }
                      }
                    />
                  )}
                  <span className="relative flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5" />
                    {MODE_LABELS[mode]}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11px] text-faint">{MODE_DESCRIPTIONS[settings.mode]}</p>
        </div>

        <div className="mt-5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            Accent
          </span>
          <div className="mt-2 flex flex-wrap gap-2">
            {ACCENTS.map((accent) => {
              const active = settings.accent === accent;
              return (
                <button
                  key={accent}
                  type="button"
                  onClick={() => setAccent(accent)}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-2 rounded-control border px-2.5 py-1.5 text-xs font-medium transition",
                    active
                      ? "border-accent/50 bg-accent/10 text-ink"
                      : "border-line text-muted hover:border-line-strong hover:text-ink",
                  )}
                >
                  <span
                    className="grid h-4 w-4 place-items-center rounded-full"
                    style={{ background: ACCENT_PREVIEW[accent] }}
                  >
                    {active && <CheckIcon className="h-2.5 w-2.5 text-accent-ink" />}
                  </span>
                  {ACCENT_LABELS[accent]}
                </button>
              );
            })}
          </div>
        </div>

        <TypefaceSettings />

        {[
          {
            label: "Motion",
            hint: "Springs, list drops and the thali tilt. The system setting always wins.",
            checked: settings.motion,
            onToggle: () => setMotion(!settings.motion),
            aria: "Enable motion",
          },
          {
            label: "Sound effects",
            hint: "A quiet kitchen whisper for saves, streaks and mis-steps. Off mutes everything.",
            checked: settings.sound,
            onToggle: () => setSound(!settings.sound),
            aria: "Enable sound effects",
          },
          {
            label: "Chef's transition",
            hint: "The corner plate folds into the next room's plate when you switch tabs. Off swaps instantly.",
            checked: settings.transition,
            onToggle: () => setTransition(!settings.transition),
            aria: "Enable the fold transition",
          },
        ].map((option) => (
          <div
            key={option.label}
            className="mt-4 flex items-start justify-between gap-4 rounded-control border border-line bg-surface-2 px-3 py-3 first:mt-5"
          >
            <div>
              <div className="text-xs font-medium">{option.label}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{option.hint}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={option.checked}
              aria-label={option.aria}
              onClick={option.onToggle}
              className={cn(
                "relative mt-0.5 h-6 w-10 shrink-0 rounded-full transition",
                option.checked ? "bg-accent" : "bg-ink/15",
              )}
            >
              <span
                className={cn(
                  "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-surface shadow-sm transition-transform",
                  option.checked ? "translate-x-4" : "translate-x-0",
                )}
              />
            </button>
          </div>
        ))}

        <button
          type="button"
          onClick={() => {
            reset();
            resetFontRoles();
          }}
          className="mt-4 text-[11px] font-medium text-muted underline underline-offset-2 transition hover:text-ink"
        >
          Reset to defaults
        </button>
      </section>

      <aside className="lg:sticky lg:top-20">
        <section aria-labelledby="theme-preview-title" className="rounded-card border border-line bg-surface p-4 shadow-card">
          <h2 id="theme-preview-title" className="font-display text-sm font-semibold tracking-tight text-ink">
            Preview
          </h2>
          <p className="mt-1 text-[11px] text-muted">
            A live sandbox for tokens, controls and motion. Demo presses do not change your settings.
          </p>

          <div className="mt-3 grid gap-x-3 gap-y-3">
            <div className="grid grid-cols-2 gap-3">
              <PreviewZone label="Modes">
                <div className="flex flex-wrap gap-1">
                  {THEME_MODES.map((mode) => {
                    const Icon = MODE_ICONS[mode];
                    const active = settings.mode === mode;
                    return (
                      <span
                        key={mode}
                        data-preview-mode={mode}
                        data-active={active}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-medium",
                          active
                            ? "border-accent/50 bg-accent/10 text-ink"
                            : "border-line text-muted",
                        )}
                      >
                        <Icon className="h-3 w-3" />
                        {MODE_LABELS[mode]}
                      </span>
                    );
                  })}
                </div>
              </PreviewZone>

              <PreviewZone label="Accents">
                <div className="flex flex-wrap gap-1">
                  {ACCENTS.map((accent) => {
                    const active = settings.accent === accent;
                    return (
                      <span
                        key={accent}
                        data-preview-accent={accent}
                        data-active={active}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-medium",
                          active
                            ? "border-accent/50 bg-accent/10 text-ink"
                            : "border-line text-muted",
                        )}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full border border-line-strong/40"
                          style={{ background: ACCENT_PREVIEW[accent] }}
                        />
                        {ACCENT_LABELS[accent]}
                      </span>
                    );
                  })}
                </div>
              </PreviewZone>
            </div>

            <PreviewZone label="Colour roles">
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                {COLOR_ROLES.map((role) => (
                  <button
                    key={role.label}
                    type="button"
                    data-copy-token={role.token}
                    aria-label={`Copy ${role.label} token ${role.token}`}
                    title={role.token}
                    onClick={() => void copyToken(role.token)}
                    className="flex min-w-0 items-center gap-1 rounded-md border border-line bg-surface-2 px-1 py-1 text-left transition hover:border-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className={cn("h-2.5 w-2.5 shrink-0 rounded-sm border border-line-strong/40", role.swatch)} />
                    <span className="truncate text-[10px] text-muted">{role.label}</span>
                  </button>
                ))}
              </div>
            </PreviewZone>

            <PreviewZone label="Type">
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                {TYPE_SAMPLES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    data-copy-token={sample.token}
                    aria-label={`Copy ${sample.label} token ${sample.token}`}
                    title={sample.token}
                    onClick={() => void copyToken(sample.token)}
                    className="min-w-0 rounded-md border border-line bg-surface-2 px-1 py-1 text-left transition hover:border-accent/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className={ZONE_LABEL}>{sample.label}</span>
                    <span className={cn("mt-0.5 block truncate text-ink", sample.className)}>{sample.sample}</span>
                  </button>
                ))}
              </div>
            </PreviewZone>

            <PreviewZone label="Controls">
              <div className="rounded-control border border-line bg-surface-2 p-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {["Primary", "Secondary", "Ghost"].map((label) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={`${label} preview button`}
                      aria-pressed={demoButton === label}
                      onClick={() => setDemoButton(label)}
                      className={cn(
                        "rounded-control border px-2 py-1 text-[11px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
                        label === "Primary" ? "border-accent/40 bg-accent/10 text-ink" : "border-line text-muted",
                        demoButton === label && "border-accent bg-accent/20 text-ink",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-muted">Toggle</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={demoToggle}
                    aria-label="Demo toggle"
                    onClick={() => setDemoToggle((value) => !value)}
                    className={cn(
                      "relative h-4 w-7 shrink-0 rounded-full transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
                      demoToggle ? "bg-accent" : "bg-ink/15",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-surface shadow-sm transition-transform",
                        demoToggle ? "translate-x-3" : "translate-x-0",
                      )}
                    />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {["All", "AI", "USDA"].map((label) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={`${label} chip`}
                      aria-pressed={demoChip === label}
                      onClick={() => setDemoChip(label)}
                      className={cn(
                        "rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
                        demoChip === label
                          ? "border-accent bg-accent/20 text-ink"
                          : "border-line text-muted hover:text-ink",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[9px] text-faint">Demo only — your settings stay unchanged.</p>
              </div>
            </PreviewZone>

            <PreviewZone label="Row + progress">
              <div className="rounded-control border border-line bg-surface-2 p-2">
                <div className="flex items-center gap-2">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">
                    <SparkleIcon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium text-ink">Paneer bhurji</span>
                    <span className="tabular mt-0.5 block font-ledger text-[10px] text-muted">
                      338 kcal · 62%
                    </span>
                  </span>
                  <span className="rounded-full bg-leaf/10 px-1.5 py-0.5 text-[10px] font-medium text-leaf">
                    On target
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink/10">
                  <div className="h-full w-[62%] rounded-full bg-accent" />
                </div>
              </div>
            </PreviewZone>

            <MotionSpecimens enabled={motionEnabled} />
          </div>

          {copyStatus && (
            <p role="status" className="mt-2 text-[10px] text-muted">
              {copyStatus}
            </p>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-faint">
            Saved in this browser. No account, no sync.
          </p>
        </section>
      </aside>
    </div>
  );
}
