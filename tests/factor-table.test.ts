import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { tableFromRows, type FactorRow } from "@/lib/nutrition/factor-table";

/**
 * Retention rows come from a hand-editable SQLite file and from live canvas
 * state. `tableFromRows` is the one adapter that turns them into engine input;
 * a bad row must fail with its number and nutrient in the message instead of
 * becoming a plausible nutrition total.
 */

const valid: FactorRow = {
  operation: "boil",
  qualifier: "drained",
  nutrient: "VITC",
  factor: 0.5,
  source: "usda-r6",
};

describe("tableFromRows", () => {
  it.each([
    ["an unknown nutrient", { nutrient: "NOT_A_CODE" }, /unknown nutrient/i],
    ["NaN", { factor: Number.NaN }, /out-of-range factor/i],
    ["a negative factor", { factor: -0.1 }, /out-of-range factor/i],
    ["a factor above the shared bound", { factor: 3 }, /out-of-range factor/i],
    ["an empty source", { source: "  " }, /source/i],
    ["an empty operation", { operation: " " }, /operation/i],
  ])("rejects %s with a row-specific reason", (_label, patch, reason) => {
    expect(() => tableFromRows([{ ...valid, ...patch }])).toThrow(/Retention factor row 1/);
    expect(() => tableFromRows([{ ...valid, ...patch }])).toThrow(reason);
  });

  it("normalises a missing qualifier to null", () => {
    const row = { ...valid, qualifier: undefined } as unknown as FactorRow;
    const table = tableFromRows([row]);

    expect(table.lookup.get("boil")?.get(null)?.get("VITC")).toEqual({
      factor: 0.5,
      source: "usda-r6",
    });
    expect(table.lookup.get("boil")?.has("drained")).toBe(false);
  });
});

describe("seeded database adapter", () => {
  let dir: string;
  let graphServer: typeof import("@/lib/nutrition/graph-server");

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "nutriplan-factor-table-"));
    vi.stubEnv("NUTRIPLAN_DB_PATH", path.join(dir, "test.sqlite"));
    vi.stubEnv("NUTRIPLAN_DATA_DIR", dir);
    graphServer = await import("@/lib/nutrition/graph-server");
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("builds the same lookup from DB rows as from the client rows", () => {
    const fromDatabase = graphServer.buildFactorTable();
    const fromRows = tableFromRows(graphServer.factorRows());
    const expected = { factor: 0.5, source: "usda-r6 (seed, unverified)" };

    expect(fromDatabase.lookup.size).toBe(fromRows.lookup.size);
    expect(fromDatabase.lookup.get("boil")?.get("drained")?.get("VITC")).toEqual(expected);
    expect(fromRows.lookup.get("boil")?.get("drained")?.get("VITC")).toEqual(expected);
  });
});
