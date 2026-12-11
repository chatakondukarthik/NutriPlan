import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ExplanationNote } from "@/components/explanation-note";
import type { ExplanationRecord } from "@/lib/nutrition/explanation";

const ai: ExplanationRecord = {
  ai: "Oil is retained in the paneer.",
  text: "Oil is retained in the paneer.",
  source: "ai",
  confidence: "medium",
};

describe("ExplanationNote", () => {
  it("is read-only when no save handler is provided", async () => {
    const user = userEvent.setup();
    render(<ExplanationNote explanation={ai} label="for Fat" />);
    expect(screen.getByRole("note", { name: "Explanation for Fat" })).toHaveTextContent(
      "Oil is retained in the paneer.",
    );
    expect(screen.getByRole("note")).toHaveTextContent("AI");
    expect(screen.getByRole("note")).toHaveTextContent("a hypothesis, not a measured value");
    expect(screen.queryByRole("button", { name: /edit explanation/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /reset explanation/i })).toBeNull();
    await user.click(screen.getByRole("note"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("lets the cook rewrite the text and reset to the AI wording", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onReset = vi.fn();
    const { rerender } = render(
      <ExplanationNote explanation={ai} label="for Fat" onSave={onSave} onReset={onReset} />,
    );

    await user.click(screen.getByRole("button", { name: /edit explanation for Fat/i }));
    const textbox = screen.getByRole("textbox", { name: /explanation text for Fat/i });
    await user.clear(textbox);
    await user.type(textbox, "I used less oil.");
    await user.click(screen.getByRole("button", { name: /save note for Fat/i }));

    expect(onSave).toHaveBeenCalledWith("I used less oil.");
    expect(screen.queryByRole("textbox")).toBeNull();

    const edited: ExplanationRecord = { ...ai, text: "I used less oil.", source: "cook" };
    rerender(
      <ExplanationNote explanation={edited} label="for Fat" onSave={onSave} onReset={onReset} />,
    );
    expect(screen.getByRole("note")).toHaveTextContent("cook");
    await user.click(screen.getByRole("button", { name: /reset to AI wording for Fat/i }));
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("focuses the textarea when editing and returns focus to Edit afterwards", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const { rerender } = render(
      <ExplanationNote explanation={ai} label="for Fat" onSave={onSave} />,
    );
    const editButton = screen.getByRole("button", { name: /edit explanation for Fat/i });

    await user.click(editButton);
    expect(screen.getByRole("textbox", { name: /explanation text for Fat/i })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: /save note for Fat/i }));
    rerender(
      <ExplanationNote
        explanation={{ ...ai, text: "I used less oil.", source: "cook" }}
        label="for Fat"
        onSave={onSave}
      />,
    );
    expect(screen.getByRole("button", { name: /edit explanation for Fat/i })).toHaveFocus();
  });

  it("drops a stale draft when a re-estimate replaces the explanation", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const { rerender } = render(
      <ExplanationNote explanation={ai} label="for Fat" onSave={onSave} />,
    );
    await user.click(screen.getByRole("button", { name: /edit explanation for Fat/i }));
    await user.type(screen.getByRole("textbox", { name: /explanation text for Fat/i }), " stale");

    rerender(
      <ExplanationNote
        explanation={{
          ai: "Water was discarded, not oil.",
          text: "Water was discarded, not oil.",
          source: "ai",
        }}
        label="for Fat"
        onSave={onSave}
      />,
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent("Water was discarded, not oil.");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("does not offer a reset when there is no AI original", () => {
    render(
      <ExplanationNote
        explanation={{ ai: "", text: "My own note.", source: "cook" }}
        label="for the step summary"
        onSave={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: /reset explanation/i })).toBeNull();
  });
});
