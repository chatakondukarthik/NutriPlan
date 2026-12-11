"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  importInndbAction,
  previewInndbAction,
  type InndbPreviewActionResult,
} from "@/app/actions";

type Preview = Extract<InndbPreviewActionResult, { ok: true }>["preview"];

const DEFAULT_MAPPING = {
  name: "Food name",
  aliases: "Aliases",
  category: "Food group",
  code: "Food code",
  defaultCategory: "Indian",
  defaultKind: "raw",
  nutrients: {
    "Energy (kcal)": "ENERC_KCAL",
    "Protein (g)": "PROCNT",
    "Fat (g)": "FAT",
    "Carbohydrate (g)": "CHOCDF",
    "Dietary fibre (g)": "FIBTG",
    "Total sugars (g)": "SUGAR",
    "Sodium (mg)": "NA",
    "Potassium (mg)": "K",
    "Calcium (mg)": "CA",
    "Iron (mg)": "FE",
    "Zinc (mg)": "ZN",
    "Magnesium (mg)": "MG",
    "Vitamin A (µg)": "VITA_RAE",
    "Vitamin C (mg)": "VITC",
    "Vitamin D (µg)": "VITD",
    "Vitamin B12 (µg)": "VITB12",
    "Folate (µg)": "FOL",
    "Vitamin B6 (mg)": "VITB6",
  },
};

/**
 * CSV import has two explicit steps. The first only previews: every row gets a
 * verdict and its unknown-data warnings. Nothing is written until the user
 * confirms the rows that remain checked.
 */
export function InndbImporter() {
  const [csv, setCsv] = useState("");
  const [mapping, setMapping] = useState(JSON.stringify(DEFAULT_MAPPING, null, 2));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [summary, setSummary] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ row: number; name: string; message: string }[]>([]);
  const [pending, startTransition] = useTransition();

  function invalidate() {
    setPreview(null);
    setSummary(null);
    setOutcome([]);
  }

  function inspect() {
    setSummary(null);
    setOutcome([]);
    startTransition(async () => {
      const r = await previewInndbAction(csv, mapping);
      if (!r.ok) {
        setPreview(null);
        setSummary(r.message ?? "Could not preview that CSV.");
        return;
      }
      setPreview(r.preview);
      setExcluded(new Set(r.preview.rows.filter((row) => row.status !== "create").map((row) => row.row)));
    });
  }

  function confirm() {
    if (!preview) return;
    const rows = preview.rows
      .filter((row) => row.status === "create" && !excluded.has(row.row))
      .map((row) => row.row);
    if (rows.length === 0) {
      setSummary("Nothing is selected. Go back and check at least one row.");
      return;
    }
    setSummary(null);
    startTransition(async () => {
      const r = await importInndbAction(csv, mapping, rows);
      if (!r.ok) {
        setSummary(r.message ?? "Import failed.");
        return;
      }
      setOutcome(r.errors ?? []);
      setSummary(`Imported ${r.imported}, skipped ${r.skipped}, ${(r.errors ?? []).length} errors.`);
      setPreview(null);
    });
  }

  const selectedCount =
    preview?.rows.filter((row) => row.status === "create" && !excluded.has(row.row)).length ?? 0;

  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <div>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">CSV data</span>
          <textarea
            value={csv}
            onChange={(e) => { setCsv(e.target.value); invalidate(); }}
            rows={12}
            placeholder="Food name,Energy (kcal),Protein (g),..."
            className="rounded-md border border-line bg-bg px-2 py-1.5 font-mono text-xs"
          />
        </label>
      </div>
      <div>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium">Column mapping (JSON)</span>
          <textarea
            value={mapping}
            onChange={(e) => { setMapping(e.target.value); invalidate(); }}
            rows={12}
            className="rounded-md border border-line bg-bg px-2 py-1.5 font-mono text-xs"
          />
        </label>
      </div>
      <div className="lg:col-span-2">
        {!preview && (
          <button
            type="button"
            onClick={inspect}
            disabled={pending || !csv.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
          >
            {pending ? "Checking…" : "Preview import"}
          </button>
        )}
        {preview && (
          <div className="mt-2 rounded-lg border border-line bg-bg p-3">
            <p className="text-xs font-semibold">
              Review {preview.rows.length} row{preview.rows.length === 1 ? "" : "s"} before saving
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              {preview.createCount} to create · {preview.skipCount} skipped · {preview.errorCount} with errors.
              Uncheck any row to leave it out. Nothing has been written yet.
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-[11px]">
                <thead className="text-muted">
                  <tr>
                    <th scope="col" className="px-1 py-1">Add</th>
                    <th scope="col" className="px-1 py-1">Line</th>
                    <th scope="col" className="px-1 py-1">Food</th>
                    <th scope="col" className="px-1 py-1">Verdict</th>
                    <th scope="col" className="px-1 py-1">Warnings</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.row} className="border-t border-line align-top">
                      <td className="px-1 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Import line ${row.row}: ${row.name || "unnamed"}`}
                          checked={row.status === "create" && !excluded.has(row.row)}
                          disabled={row.status !== "create"}
                          onChange={(event) => {
                            setExcluded((current) => {
                              const next = new Set(current);
                              if (event.target.checked) next.delete(row.row);
                              else next.add(row.row);
                              return next;
                            });
                          }}
                        />
                      </td>
                      <td className="px-1 py-1.5 tabular">{row.row}</td>
                      <td className="px-1 py-1.5">
                        {row.name || <span className="italic text-muted">no name</span>}
                        {row.code && <span className="ml-1 text-muted">· {row.code}</span>}
                      </td>
                      <td className="px-1 py-1.5">
                        {row.status === "create" ? (
                          <span className="text-accent">Create</span>
                        ) : row.status === "skip" ? (
                          <span className="text-muted">
                            Skip{row.duplicateOf ? (
                              <> · <Link className="underline" href={`/foods/view?id=${encodeURIComponent(row.duplicateOf ?? "")}`}>open existing</Link></>
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-danger-ink">Error: {row.message}</span>
                        )}
                      </td>
                      <td className="px-1 py-1.5 text-muted">
                        {row.warnings.length ? row.warnings.join(" ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={confirm}
                disabled={pending || selectedCount === 0}
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
              >
                {pending ? "Importing…" : `Import ${selectedCount} food${selectedCount === 1 ? "" : "s"}`}
              </button>
              <button
                type="button"
                onClick={() => { setPreview(null); setSummary(null); }}
                disabled={pending}
                className="rounded-md border border-line px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {summary && <p role="status" className="mt-2 text-xs text-muted">{summary}</p>}
        {outcome.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-[11px] text-danger-ink">
            {outcome.map((error) => (
              <li key={error.row}>Line {error.row} · {error.name || "unnamed"}: {error.message}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
