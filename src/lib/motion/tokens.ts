/**
 * The JS springs used by shared motion wrappers.
 *
 * Linear-grade precision: short springs, transform and opacity only. Easing,
 * duration and micro-snap values are owned by globals.css; this module only
 * holds springs that a JS wrapper actually consumes.
 */
export const SPRING = {
  /** Sheets, dialogs, reveals. */
  settle: { type: "spring", stiffness: 260, damping: 26 },
  /** Food falls into the diary. */
  drop: { type: "spring", stiffness: 330, damping: 22 },
} as const;
