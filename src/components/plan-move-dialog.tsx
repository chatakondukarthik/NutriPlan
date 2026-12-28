"use client";

import { useState } from "react";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/modal";
import { fmtDay } from "@/lib/format";
import { SLOTS, SLOT_LABELS, weekDays, type Slot } from "@/lib/plan";

/**
 * The keyboard equivalent of dragging a placed item.
 *
 * Drag-and-drop is the fast path for a mouse, but it cannot be performed
 * from the keyboard: a draggable element has nothing to activate. This
 * dialog is opened by the grip button (Enter or Space), offers the same
 * week's days and the same four slots, and calls the same `move` or `copy`
 * that a drop does — including the Alt-drop copy — so the two paths cannot
 * diverge.
 */
export function PlanMoveDialog({
  name,
  day: initialDay,
  slot: initialSlot,
  week,
  onMove,
  onCopy,
  onClose,
}: {
  name: string;
  day: string;
  slot: Slot;
  week: string;
  onMove: (day: string, slot: Slot) => void;
  /** Same target as a drag with Alt held: leaves the original where it is. */
  onCopy: (day: string, slot: Slot) => void;
  onClose: () => void;
}) {
  const days = weekDays(week);
  const [day, setDay] = useState(initialDay);
  const [slot, setSlot] = useState<Slot>(initialSlot);
  const [mode, setMode] = useState<"move" | "copy">("move");
  const unchanged = mode === "move" && day === initialDay && slot === initialSlot;

  return (
    <Modal open onClose={onClose} labelledBy="move-entry-title" size="sm">
      <form
        className="flex min-h-0 flex-auto flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (unchanged) {
            onClose();
            return;
          }
          if (mode === "copy") onCopy(day, slot);
          else onMove(day, slot);
          onClose();
        }}
      >
        <ModalHeader>
          <h2 id="move-entry-title" className="text-sm font-semibold">
            Move or copy “{name}”
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            Pick the day and meal. Moving changes the slot; copying leaves the original in place.
          </p>
        </ModalHeader>

        <ModalBody className="py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-faint">
                Day
              </span>
              <select
                value={day}
                onChange={(event) => setDay(event.target.value)}
                aria-label="Day"
                className="w-full rounded-control border border-line bg-surface px-2.5 py-2 text-sm"
              >
                {days.map((option) => (
                  <option key={option} value={option}>
                    {fmtDay(option)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-faint">
                Meal
              </span>
              <select
                value={slot}
                onChange={(event) => setSlot(event.target.value as Slot)}
                aria-label="Meal"
                className="w-full rounded-control border border-line bg-surface px-2.5 py-2 text-sm"
              >
                {SLOTS.map((option) => (
                  <option key={option} value={option}>
                    {SLOT_LABELS[option]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <fieldset className="mt-3">
            <legend className="sr-only">What to do</legend>
            <label className="mr-4 inline-flex items-center gap-1.5 text-[11px]">
              <input
                type="radio"
                name="move-mode"
                checked={mode === "move"}
                onChange={() => setMode("move")}
              />
              Move
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px]">
              <input
                type="radio"
                name="move-mode"
                checked={mode === "copy"}
                onChange={() => setMode("copy")}
              />
              Copy (like Alt-drop)
            </label>
          </fieldset>
        </ModalBody>

        <ModalFooter className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-lg border border-line bg-bg px-3 py-1.5 text-[11px] font-medium text-muted transition hover:text-ink sm:min-h-0"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={unchanged}
            className="min-h-10 rounded-lg bg-accent px-4 py-1.5 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-strong disabled:opacity-50 sm:min-h-0"
          >
            {mode === "copy" ? "Copy here" : "Move"}
          </button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
