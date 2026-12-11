import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InndbImporter } from "@/components/inndb-importer";

const previewInndbAction = vi.fn();
const importInndbAction = vi.fn();

vi.mock("@/app/actions", () => ({
  previewInndbAction: (...args: unknown[]) => previewInndbAction(...args),
  importInndbAction: (...args: unknown[]) => importInndbAction(...args),
}));

describe("INDB importer review step (F-02)", () => {
  beforeEach(() => {
    previewInndbAction.mockReset();
    importInndbAction.mockReset();
    previewInndbAction.mockResolvedValue({
      ok: true,
      preview: {
        rows: [
          { row: 2, name: "Paneer", code: "P1", status: "create", warnings: [] },
          { row: 3, name: "Dal", code: "D1", status: "create", warnings: ['Energy (kcal): "na" — ENERC_KCAL stays unknown.'] },
          { row: 4, name: "Paneer", code: "P2", status: "skip", message: "Already in your food library — this row will be skipped.", duplicateOf: "f-1", warnings: [] },
        ],
        createCount: 2,
        skipCount: 1,
        errorCount: 0,
      },
    });
    importInndbAction.mockResolvedValue({ ok: true, imported: 1, skipped: 0, errors: [] });
  });

  it("shows every row verdict and writes only after an explicit confirm", async () => {
    const user = userEvent.setup();
    render(<InndbImporter />);

    await user.type(screen.getByLabelText("CSV data"), "Food name,Energy (kcal)\nPaneer,265\n");
    await user.click(screen.getByRole("button", { name: /preview import/i }));

    expect(await screen.findByText(/review 3 rows before saving/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing has been written yet/i)).toBeInTheDocument();
    expect(screen.getByText(/stays unknown/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open existing/i })).toHaveAttribute("href", "/foods/view?id=f-1");
    expect(importInndbAction).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText("Import line 2: Paneer"));
    await user.click(screen.getByRole("button", { name: /import 1 food/i }));

    await waitFor(() => expect(importInndbAction).toHaveBeenCalledWith(expect.any(String), expect.any(String), [3]));
    expect(await screen.findByRole("status")).toHaveTextContent(/imported 1/i);
  });
});
