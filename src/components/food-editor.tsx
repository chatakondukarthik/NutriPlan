"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  saveCapturedFoodAction,
  updateCapturedFoodAction,
  extractFoodAction,
  lookupBarcodeAction,
  searchUsdaAction,
  importUsdaAction,
  promoteFoodToRecipeAction,
  saveFoodDefaultAction,
} from "@/app/actions";
import { ImageCapture, type CapturedImage } from "@/components/image-capture";
import { FoodFields } from "@/components/food-fields";
import { PageShell } from "@/components/page-shell";
import { UsdaCandidateList } from "@/components/usda-candidate-list";
import type { CapturedFoodInput } from "@/lib/captured-food";
import {
  applyFoodProposal,
  foodDraftFromFood,
  foodDraftToInput,
  type FoodDraft,
  type ProposalOrigin,
} from "@/lib/food-draft";
import type { UsdaCandidate } from "@/lib/food-sources/usda";
import { NUTRIENT_CODES } from "@/lib/nutrition/types";
import type { Food } from "@/lib/nutrition/types";
import { UNITS } from "@/lib/nutrition/units";

type Method = "manual" | "ai" | "barcode" | "usda";

const METHODS: { id: Method; emoji: string; title: string; blurb: string }[] = [
  { id: "manual", emoji: "✎", title: "Type it in", blurb: "Name, portions and the nutrients you know." },
  { id: "ai", emoji: "✦", title: "AI fill", blurb: "Describe the food or a label; the AI proposes values." },
  { id: "barcode", emoji: "▥", title: "Barcode", blurb: "Look up a packaged food by its barcode." },
  { id: "usda", emoji: "◈", title: "USDA search", blurb: "Search the USDA FoodData Central database." },
];

interface Props {
  initial?: Food;
  mode: "create" | "edit";
  ai?: { enabled: boolean; hasKey: boolean };
  /** The stored pin for this food, if any (edit mode only). */
  defaultPin?: { amount: number; unit: string } | null;
}

/** Draft values come from localStorage, so validate before putting them in state. */
function isDraftPortion(value: unknown): value is FoodDraft["portions"][number] {
  if (typeof value !== "object" || value === null) return false;
  const portion = value as { label?: unknown; grams?: unknown; source?: unknown };
  return (
    typeof portion.label === "string" &&
    typeof portion.grams === "string" &&
    (portion.source === undefined || typeof portion.source === "string")
  );
}

function draftNutrientPairs(value: unknown): [string, string][] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is [string, string] =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === "string" &&
      typeof entry[1] === "string",
  );
}

function draftStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function FoodEditor({ initial, mode, ai, defaultPin }: Props) {
  const aiAvailable = !!ai?.enabled && !!ai?.hasKey;
  const router = useRouter();
  const draftKey = `nutriplan-food-draft:${mode}:${initial?.id ?? "new"}`;

  const [method, setMethod] = useState<Method>("manual");
  const [name, setName] = useState(initial?.name ?? "");
  const [aliases, setAliases] = useState((initial?.aliases ?? []).join(", "));
  const [category, setCategory] = useState(initial?.category ?? "Custom");
  const [kind, setKind] = useState(initial?.kind ?? "provisional");
  const [source, setSource] = useState(initial?.source ?? "manual");
  // Provenance travels with the record. Dropping these on save used to turn
  // an accurate USDA import into an anonymous manual food the next time it
  // was edited, so they are part of the shared draft now.
  const [sourceCode, setSourceCode] = useState(initial?.sourceCode ?? "");
  const [sourceKind, setSourceKind] = useState(initial?.sourceKind ?? "");
  const [sourcePublished, setSourcePublished] = useState(initial?.sourcePublished ?? "");
  const [imagePath, setImagePath] = useState(initial?.imagePath ?? "");
  const [state, setState] = useState(initial?.state ?? "raw");
  const [basis, setBasis] = useState(initial?.basis ?? "per_100g");
  const [servingSizeG, setServingSizeG] = useState(initial?.servingSizeG ? String(initial.servingSizeG) : "");
  const [servingsPerPack, setServingsPerPack] = useState(initial?.servingsPerPack ? String(initial.servingsPerPack) : "");
  // `FoodDraft` owns the estimated flags and portion origin. Reading them
  // from the saved food here keeps an edit from promoting AI estimates into
  // known facts or relabelling a USDA household measure as user-authored.
  const [portions, setPortions] = useState<FoodDraft["portions"]>(
    () => foodDraftFromFood(initial).portions,
  );
  /**
   * The pinned default quantity: what this food pre-fills with when
   * added anywhere. Null = follow the chain (last-used → portion →
   * serving → rules → 100 g). Saved with the food, since a pin only
   * makes sense for a food that exists.
   */
  const [pin, setPin] = useState<{ amount: string; unit: string } | null>(
    defaultPin ? { amount: String(defaultPin.amount), unit: defaultPin.unit } : null,
  );
  const [nutrients, setNutrients] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    if (initial?.nutrients) {
      for (const code of NUTRIENT_CODES) {
        const v = initial.nutrients[code]?.amount;
        if (v != null) out[code] = String(v);
      }
    }
    return out;
  });
  const [estimated, setEstimated] = useState<Set<string>>(
    () => new Set(foodDraftFromFood(initial).estimated),
  );
  // AI reasons/confidence must survive an ordinary edit; otherwise a saved
  // estimate looks like an unexplained number on its next save.
  const [estimatedNotes, setEstimatedNotes] = useState<Record<string, string>>(
    () => foodDraftFromFood(initial).estimatedNotes,
  );
  const [aiText, setAiText] = useState("");
  const [aiNote, setAiNote] = useState("");
  const [barcode, setBarcode] = useState("");
  const [usdaQuery, setUsdaQuery] = useState("");
  /** The state the visible results were actually produced from. */
  /** USDA data source filter, comma-joined for the API. "" means all. */
  const [usdaDataType, setUsdaDataType] = useState("");
  const [usdaSort, setUsdaSort] = useState<"score" | "publishedDate" | "description">("score");
  const [usdaResults, setUsdaResults] = useState<UsdaCandidate[]>([]);
  const [aiImages, setAiImages] = useState<CapturedImage[]>([]);
  const [rationale, setRationale] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draftBanner, setDraftBanner] = useState<"hidden" | "restore" | "restoring">("hidden");
  const [pending, startTransition] = useTransition();

  // Track dirtiness for the leave guard + draft autosave
  const draftValue = useMemo(
    () => JSON.stringify({
      name, aliases, category, kind, state, basis, servingSizeG, servingsPerPack,
      portions, nutrients: Object.entries(nutrients).filter(([, v]) => v.trim() !== ""),
      source, sourceCode, sourceKind, sourcePublished, estimated: [...estimated],
      estimatedNotes, aiText, aiNote, barcode, usdaQuery, method,
    }),
    [name, aliases, category, kind, state, basis, servingSizeG, servingsPerPack, portions, nutrients, source, sourceCode, sourceKind, sourcePublished, estimated, estimatedNotes, aiText, aiNote, barcode, usdaQuery, method],
  );

  const dirty = draftValue.length > 2;

  // Restore an unsaved draft, once
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) setDraftBanner("restore");
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autosave the draft (debounced)
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => {
      try { window.localStorage.setItem(draftKey, draftValue); } catch { /* ignore */ }
    }, 600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftValue, dirty]);

  // Browser-level leave guard
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function restoreDraft() {
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return;
      const d = JSON.parse(raw);
      // The draft is local storage, not a trust boundary, but a malformed
      // value must not wedge the editor: `portions` is mapped during render.
      setName(typeof d.name === "string" ? d.name : "");
      setAliases(typeof d.aliases === "string" ? d.aliases : "");
      setCategory(typeof d.category === "string" ? d.category : "Custom");
      setKind(typeof d.kind === "string" ? d.kind : "provisional");
      setState(typeof d.state === "string" ? d.state : "raw");
      setBasis(typeof d.basis === "string" ? d.basis : "per_100g");
      setServingSizeG(typeof d.servingSizeG === "string" ? d.servingSizeG : "");
      setServingsPerPack(typeof d.servingsPerPack === "string" ? d.servingsPerPack : "");
      setPortions(
        Array.isArray(d.portions)
          ? d.portions.filter(isDraftPortion).map((portion: FoodDraft["portions"][number]) => ({
              label: portion.label,
              grams: portion.grams,
              ...(portion.source ? { source: portion.source } : {}),
            }))
          : [],
      );
      setNutrients(Object.fromEntries(draftNutrientPairs(d.nutrients)));
      setSource(typeof d.source === "string" ? d.source : "manual");
      setSourceCode(typeof d.sourceCode === "string" ? d.sourceCode : "");
      setSourceKind(typeof d.sourceKind === "string" ? d.sourceKind : "");
      setSourcePublished(typeof d.sourcePublished === "string" ? d.sourcePublished : "");
      setImagePath(typeof d.imagePath === "string" ? d.imagePath : "");
      setEstimated(new Set(draftStrings(d.estimated)));
      setEstimatedNotes(
        d.estimatedNotes && typeof d.estimatedNotes === "object"
          ? Object.fromEntries(
              Object.entries(d.estimatedNotes).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
              ),
            )
          : {},
      );
      setAiText(typeof d.aiText === "string" ? d.aiText : "");
      setAiNote(typeof d.aiNote === "string" ? d.aiNote : "");
      setBarcode(typeof d.barcode === "string" ? d.barcode : "");
      setUsdaQuery(typeof d.usdaQuery === "string" ? d.usdaQuery : "");
      setMethod(typeof d.method === "string" ? d.method : "manual");
      setDraftBanner("restoring");
      window.setTimeout(() => setDraftBanner("hidden"), 1200);
    } catch {
      window.localStorage.removeItem(draftKey);
    }
  }

  function discardDraft() {
    window.localStorage.removeItem(draftKey);
    setDraftBanner("hidden");
  }

  function clearDraftOnSave() {
    try { window.localStorage.removeItem(draftKey); } catch { /* ignore */ }
  }

  /** The single shape shared with the embedded AI-ingredient review editor. */
  function draftFromState(): FoodDraft {
    return {
      name, aliases, category, kind, state, basis, servingSizeG, servingsPerPack,
      portions, nutrients, estimated, estimatedNotes, source, sourceCode, sourceKind,
      sourcePublished, imagePath,
    };
  }

  function applyDraft(draft: FoodDraft) {
    setName(draft.name);
    setAliases(draft.aliases);
    setCategory(draft.category);
    setKind(draft.kind as Food["kind"]);
    setState(draft.state as Food["state"]);
    setBasis(draft.basis as NonNullable<Food["basis"]>);
    setServingSizeG(draft.servingSizeG);
    setServingsPerPack(draft.servingsPerPack);
    setPortions(draft.portions);
    setNutrients(draft.nutrients);
    setEstimated(draft.estimated);
    setEstimatedNotes(draft.estimatedNotes);
    setSource(draft.source);
    setSourceCode(draft.sourceCode);
    setSourceKind(draft.sourceKind);
    setSourcePublished(draft.sourcePublished);
    setImagePath(draft.imagePath);
  }

  function buildInput(): CapturedFoodInput {
    return foodDraftToInput(draftFromState());
  }

  function applyProposal(proposal: unknown, origin: ProposalOrigin) {
    const current = draftFromState();
    const next = applyFoodProposal(current, proposal, origin);
    applyDraft(next);
    const filledNutrients = Object.keys(next.nutrients).length;
    const rationaleText =
      proposal && typeof proposal === "object" && "rationale" in proposal
        ? (proposal as { rationale?: unknown }).rationale
        : null;
    if (typeof rationaleText === "string" && rationaleText) setRationale(rationaleText);
    setMessage(
      filledNutrients
        ? "Filled from the proposal. Review before saving."
        : "Filled the basics, but the model read no nutrients. Try a closer, sharper photo of the panel, or use Fill from text.",
    );
  }

  function runTextExtract() {
    setMessage(null);
    startTransition(async () => {
      const result = await extractFoodAction({ mode: "text", text: aiText });
      if (!result.ok) setMessage(result.message ?? "Extraction failed.");
      else applyProposal(result.proposal, "ai");
    });
  }

  function runImageExtract() {
    if (aiImages.length === 0) { setMessage("Choose an image first."); return; }
    setMessage(null);
    startTransition(async () => {
      const result = await extractFoodAction({
        mode: "image",
        images: aiImages,
        note: aiNote || undefined,
      });
      if (!result.ok) setMessage(result.message ?? "Extraction failed.");
      else applyProposal(result.proposal, "ai");
    });
  }

  function runBarcodeLookup() {
    if (!barcode.trim()) { setMessage("Enter a barcode."); return; }
    setMessage(null);
    startTransition(async () => {
      const result = await lookupBarcodeAction(barcode.trim());
      if (!result.ok) setMessage(result.message ?? "Lookup failed.");
      else applyProposal(result.proposal, "barcode");
    });
  }

  /** The state the visible results were actually produced from. */
  const [usdaSearchState, setUsdaSearchState] = useState<{ query: string; dataType: string; sortBy: typeof usdaSort } | null>(null);

  function runUsdaSearch() {
    if (!usdaQuery.trim()) { setMessage("Enter a search term."); return; }
    setMessage(null);
    startTransition(async () => {
      const result = await searchUsdaAction(usdaQuery.trim(), {
        dataType: usdaDataType === "" ? undefined : usdaDataType,
        sortBy: usdaSort,
        purpose: "food-search",
        entityType: "food",
        entityId: initial?.id,
      });
      if (!result.ok) setMessage(result.message ?? "Search failed.");
      else {
        setUsdaResults(result.results ?? []);
        setUsdaSearchState({ query: usdaQuery.trim(), dataType: usdaDataType, sortBy: usdaSort });
      }
    });
  }

  function runUsdaImport(fdcId: number) {
    setMessage(null);
    startTransition(async () => {
      const result = await importUsdaAction(fdcId, {
        purpose: "food-detail",
        entityType: "food",
        entityId: initial?.id,
      });
      if (!result.ok) setMessage(result.message ?? "Import failed.");
      else applyProposal(result.proposal, "usda");
    });
  }

  function save() {
    setMessage(null);
    const input = buildInput();
    startTransition(async () => {
      const result =
        mode === "create"
          ? await saveCapturedFoodAction(input)
          : await updateCapturedFoodAction(initial!.id, input);
      if (!result.ok) {
        setMessage(result.message ?? "Could not save.");
        return;
      }
      clearDraftOnSave();

      // The pin rides along with the save: null clears it, a value pins
      // it. A bad amount (typed but not finished) keeps the food save
      // and reports instead of discarding everything else.
      const foodId = result.foodId ?? initial?.id;
      if (foodId && (pin !== null || defaultPin != null)) {
        let pinResult: { ok: boolean; message?: string } = { ok: true };
        if (pin === null) {
          if (defaultPin != null) pinResult = await saveFoodDefaultAction(foodId, null);
        } else {
          const amount = Number(pin.amount);
          if (!Number.isFinite(amount) || amount <= 0) {
            setMessage("Saved, but the default amount must be a positive number — pin not saved.");
            router.push("/foods");
            router.refresh();
            return;
          }
          pinResult = await saveFoodDefaultAction(foodId, { amount, unit: pin.unit });
        }
        if (!pinResult.ok) {
          setMessage(`Saved, but the default pin failed: ${pinResult.message ?? "unknown error"}`);
          router.push("/foods");
          router.refresh();
          return;
        }
      }

      router.push("/foods");
      router.refresh();
    });
  }

  function promote() {
    if (!initial) return;
    startTransition(async () => {
      const result = await promoteFoodToRecipeAction(initial.id);
      if (!result.ok) setMessage(result.message ?? "Could not promote.");
      else {
        clearDraftOnSave();
        router.push(`/recipes/view?id=${encodeURIComponent(result.recipeId ?? "")}`);
      }
    });
  }

  return (
    <PageShell measure="reading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/foods" className="text-[11px] text-ink/40 hover:text-ink/60">
            ← Foods
          </Link>
          <h1 className="font-display mt-1 text-[28px] font-bold leading-none tracking-tight text-ink">
            {mode === "create" ? "New food" : `Edit ${initial?.name}`}
          </h1>
          <p className="mt-1 max-w-md text-xs text-muted">
            {mode === "create"
              ? "Add your own food — a home-made prep, a packaged product, or something you track. Everything here is editable; nothing is saved until you say so."
              : "Edit the record. Leaving with unsaved changes keeps a local draft until you come back."}
          </p>
        </div>
        {mode === "edit" && initial && (
          <Link href={`/foods/view?id=${encodeURIComponent(initial.id)}`} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium hover:bg-ink/5">
            View
          </Link>
        )}
      </div>

      {draftBanner !== "hidden" && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/5 px-3 py-2 text-[11px]">
          <span className="flex-1">
            {draftBanner === "restoring" ? "Draft restored." : "You have an unsaved draft from last time."}
          </span>
          {draftBanner === "restore" && (
            <>
              <button type="button" onClick={restoreDraft} className="rounded-md bg-accent px-2 py-1 text-accent-ink">Restore</button>
              <button type="button" onClick={discardDraft} className="rounded-md border border-line px-2 py-1">Discard</button>
            </>
          )}
        </div>
      )}

      {/* ── How you want to start ───────────────────────────────────── */}
      <section className="mt-5 rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h2 className="font-display text-sm font-semibold tracking-tight text-ink">How would you like to start?</h2>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {METHODS.map((item) => {
            const disabled = item.id === "ai" && !aiAvailable;
            const active = method === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => setMethod(item.id)}
                aria-pressed={active}
                className={[
                  "flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition",
                  disabled
                    ? "cursor-not-allowed border-line/60 bg-bg opacity-40"
                    : active
                      ? "border-accent bg-accent/5 ring-2 ring-accent/20"
                      : "border-line bg-bg hover:border-accent/40 hover:bg-surface",
                ].join(" ")}
              >
                <span className="text-lg leading-none" aria-hidden>{item.emoji}</span>
                <span className="text-xs font-semibold">{item.title}</span>
                <span className="text-[10px] leading-snug text-muted">{item.blurb}</span>
                {disabled && (
                  <span className="mt-0.5 text-[10px] font-medium text-warn-ink">
                    AI off — <Link href="/settings" className="underline">enable in Settings</Link>
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {method === "ai" && aiAvailable && (
          <div className="mt-3 rounded-xl border border-line/70 bg-bg p-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Describe the food</span>
              <textarea
                value={aiText}
                onChange={(e) => setAiText(e.target.value)}
                rows={2}
                placeholder="e.g. 100 g of home-made paneer, full fat"
                className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
              />
            </label>
            <div className="mt-2">
              <ImageCapture
                label="Label photos"
                hint="A screenshot of the panel works well. Up to 3."
                disabled={pending}
                onChange={setAiImages}
              />
            </div>
            {aiImages.length > 0 && (
              <input
                value={aiNote}
                onChange={(e) => setAiNote(e.target.value)}
                placeholder="note (per 100 g, front of pack…)"
                className="mt-2 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-[11px]"
              />
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" onClick={runTextExtract} disabled={pending || !aiText.trim()} className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                Fill from text
              </button>
              <span className="text-[10px] text-muted">or</span>
              <button type="button" onClick={runImageExtract} disabled={pending || aiImages.length === 0} className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                Fill from photo
              </button>
            </div>
            {rationale && <p className="mt-2 text-[11px] italic text-muted">{rationale}</p>}
          </div>
        )}

        {method === "barcode" && (
          <div className="mt-3 rounded-xl border border-line/70 bg-bg p-3">
            <label className="flex flex-wrap items-end gap-2 text-xs">
              <span className="flex w-full flex-col gap-1">
                <span className="font-medium">Barcode</span>
                <input
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && runBarcodeLookup()}
                  placeholder="e.g. 8901030835511"
                  inputMode="numeric"
                  className="w-56 rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
                />
              </span>
              <button type="button" onClick={runBarcodeLookup} disabled={pending || !barcode.trim()} className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                Look up
              </button>
            </label>
            <p className="mt-1 text-[10px] text-muted">Open Food Facts. Packaged products.</p>
          </div>
        )}

        {method === "usda" && (
          <div className="mt-3 rounded-xl border border-line/70 bg-bg p-3">
            <div className="flex flex-wrap items-end gap-2">
              <input
                value={usdaQuery}
                onChange={(e) => setUsdaQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runUsdaSearch()}
                placeholder="paneer, chicken, moong dal…"
                className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1.5 text-xs"
              />
              <button type="button" onClick={() => runUsdaSearch()} disabled={pending || !usdaQuery.trim()} className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                Search
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-0.5 text-[10px] font-medium text-muted">
                Data source
                <select
                  value={usdaDataType}
                  onChange={(event) => setUsdaDataType(event.target.value)}
                  className="rounded-md border border-line bg-surface px-2 py-1.5 text-[11px] text-ink"
                >
                  <option value="">All sources</option>
                  <option value="SR Legacy,Foundation">Generic reference (SR Legacy + Foundation)</option>
                  <option value="Foundation">Foundation only</option>
                  <option value="Survey (FNDDS)">Survey (FNDDS)</option>
                  <option value="Branded">Branded products</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] font-medium text-muted">
                Sort
                <select
                  value={usdaSort}
                  onChange={(event) => setUsdaSort(event.target.value as typeof usdaSort)}
                  className="rounded-md border border-line bg-surface px-2 py-1.5 text-[11px] text-ink"
                >
                  <option value="score">Best match</option>
                  <option value="publishedDate">Newest first</option>
                  <option value="description">A–Z</option>
                </select>
              </label>
              <p className="max-w-52 text-[9px] leading-snug text-faint">
                USDA has no cuisine or region tags; the dataset is US-based. For Indian foods, use the{" "}
                <Link href="/foods/import" className="text-accent underline underline-offset-2">
                  INDB importer
                </Link>
                .
              </p>
            </div>
            {(() => {
              const pristineSearch =
                usdaSearchState !== null &&
                usdaSearchState.query === usdaQuery.trim() &&
                usdaSearchState.dataType === usdaDataType &&
                usdaSearchState.sortBy === usdaSort;
              if (usdaResults.length > 0 && !pristineSearch) {
                return (
                  <p className="mt-1 text-[10px] leading-snug text-faint">
                    Showing your last search — press{" "}
                    <span className="font-medium text-ink/70">Search</span> to apply these filters.
                  </p>
                );
              }
              if (
                usdaResults.length === 0 &&
                !pending &&
                usdaSearchState !== null &&
                usdaQuery.trim() !== "" &&
                pristineSearch
              ) {
                return (
                  <p className="mt-1 text-[10px] leading-snug text-faint">
                    No USDA matches for “{usdaQuery.trim()}”. Try a simpler or more generic name — or
                    the <Link href="/foods/import" className="text-accent underline underline-offset-2">INDB importer</Link> for
                    Indian foods.
                  </p>
                );
              }
              return null;
            })()}
            <div className="mt-2">
              <UsdaCandidateList
                candidates={usdaResults}
                onPick={(candidate) => runUsdaImport(candidate.fdcId)}
                busy={pending}
              />
            </div>
            <p className="mt-1 text-[10px] text-muted">Public-domain USDA FoodData Central.</p>
          </div>
        )}
      </section>

      {/* ── The food ────────────────────────────────────────────────── */}
      <section className="mt-4 rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h2 className="font-display text-sm font-semibold tracking-tight text-ink">The food</h2>
        <div className="mt-3">
          <FoodFields draft={draftFromState()} onChange={applyDraft} />
        </div>

        {/* Portions */}
        <div className="mt-4">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink/50">Portions &amp; pieces</h3>
            <button
              type="button"
              onClick={() => setPortions([...portions, { label: "", grams: "" }])}
              className="text-[11px] font-medium text-accent hover:underline"
            >
              + Add portion
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {[
              { label: "1 piece", grams: "50" },
              { label: "1 egg", grams: "50" },
              { label: "1 banana", grams: "118" },
              { label: "1 cup", grams: "237" },
              { label: "1 tbsp", grams: "15" },
              { label: "1 tsp", grams: "5" },
              { label: "1 katori", grams: "150" },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  setPortions((current) =>
                    current.some((p) => p.label === preset.label)
                      ? current
                      : [...current, { label: preset.label, grams: preset.grams }],
                  )
                }
                className="rounded-full border border-line bg-bg px-2 py-0.5 text-[10px] text-muted transition hover:border-accent/40 hover:text-accent"
              >
                + {preset.label} ≈ {preset.grams} g
              </button>
            ))}
          </div>
          {portions.length === 0 && (
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Optional. How you actually measure this food: "1 egg = 50 g", "1 banana = 118 g",
              "1 cup = 120 g", "1 katori = 100 g". Everything downstream (diary, plan, recipes)
              can then log in those units.
            </p>
          )}

          {/* Pinned default quantity */}
          <div className="mt-4 rounded-xl border border-line bg-bg p-3">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={pin !== null}
                onChange={(e) =>
                  setPin(
                    e.target.checked
                      ? { amount: "1", unit: portions[0] ? `portion:${portions[0].label}` : "g" }
                      : null,
                  )
                }
                className="h-3.5 w-3.5 accent-accent"
              />
              Pin a default amount
            </label>
            {pin !== null ? (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-muted">
                  Amount
                  <input
                    inputMode="decimal"
                    value={pin.amount}
                    onChange={(e) => setPin({ ...pin, amount: e.target.value })}
                    className="w-20 rounded-md border border-line bg-bg px-2 py-1.5 text-sm text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-muted">
                  Unit
                  <select
                    value={pin.unit}
                    onChange={(e) => setPin({ ...pin, unit: e.target.value })}
                    className="rounded-md border border-line bg-bg px-2 py-1.5 text-sm text-ink"
                  >
                    {UNITS.map((unit) => (
                      <option key={unit.value} value={unit.value}>{unit.label}</option>
                    ))}
                    {portions
                      .filter((p) => p.label.trim())
                      .map((p) => (
                        <option key={p.label} value={`portion:${p.label.trim()}`}>
                          {p.label.trim()}
                        </option>
                      ))}
                  </select>
                </label>
                <p className="basis-full text-[11px] leading-relaxed text-muted">
                  Added foods open with this quantity everywhere. Off = last-used → portion →
                  serving size → rules → 100 g.
                </p>
              </div>
            ) : (
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Off: this food defaults to the chain — last amount used, then its portion,
                serving size, name rules, then 100 g.
              </p>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {portions.map((portion, index) => (
              <span key={index} className="flex items-center gap-1 rounded-full border border-line bg-bg py-1 pl-3 text-xs">
                <input
                  value={portion.label}
                  onChange={(e) => {
                    const next = [...portions];
                    next[index] = { ...next[index], label: e.target.value };
                    setPortions(next);
                  }}
                  placeholder="1 katori"
                  className="w-24 border-0 bg-transparent p-0 focus:outline-none"
                />
                <span className="text-muted">≈</span>
                <input
                  value={portion.grams}
                  onChange={(e) => {
                    const next = [...portions];
                    next[index] = { ...next[index], grams: e.target.value };
                    setPortions(next);
                  }}
                  className="w-12 border-0 bg-transparent p-0 text-right focus:outline-none"
                />
                <span className="text-muted">g</span>
                <button type="button" onClick={() => setPortions(portions.filter((_, i) => i !== index))} aria-label="Remove portion" className="px-1 text-muted hover:text-ink">×</button>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── Actions ─────────────────────────────────────────────────── */}
      <div className="sticky bottom-0 z-10 -mx-5 mt-4 border-t border-line/70 bg-canvas/90 px-5 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { clearDraftOnSave(); router.push("/foods"); }}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
          >
            Cancel
          </button>
          <div className="ml-auto flex items-center gap-2">
            {message && <p className="max-w-xs truncate text-[11px] text-muted" title={message}>{message}</p>}
            {mode === "edit" && initial && (
              <button type="button" onClick={promote} disabled={pending} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                Promote to recipe
              </button>
            )}
            <button
              type="button"
              onClick={save}
              disabled={pending || !name.trim()}
              className="rounded-md bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink disabled:opacity-50"
            >
              {pending ? "Saving…" : mode === "create" ? "Save food" : "Save changes"}
            </button>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
