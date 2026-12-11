import { describe, expect, it } from "vitest";
import {
  computeGraph,
  type FactorTable,
  type Graph,
  type GraphProcessNode,
} from "@/lib/nutrition/graph";
import { makeProfile } from "@/lib/nutrition/engine";
import { NUTRIENT_CODES, type NutrientProfile } from "@/lib/nutrition/types";

const paneerProfile = makeProfile(
  { ENERC_KCAL: 265, PROCNT: 18, FAT: 20, CA: 208 },
  "test",
) as NutrientProfile;
const tomatoProfile = makeProfile(
  { ENERC_KCAL: 18, CHOCDF: 3.9, VITC: 13 },
  "test",
) as NutrientProfile;
const cashewProfile = makeProfile(
  { ENERC_KCAL: 553, FAT: 44, PROCNT: 18.2 },
  "test",
) as NutrientProfile;
const riceProfile = makeProfile(
  { ENERC_KCAL: 130, CHOCDF: 28, PROCNT: 2.7 },
  "test",
) as NutrientProfile;

const resolve = (id: string): NutrientProfile => {
  switch (id) {
    case "paneer": return paneerProfile;
    case "tomato": return tomatoProfile;
    case "cashew": return cashewProfile;
    case "rice": return riceProfile;
    default: throw new Error(`unknown food ${id}`);
  }
};

const four = (n: number): number => n;
void four;

describe("computeGraph", () => {
  it("a single food resolves to its full rollup", () => {
    const graph: Graph = {
      nodes: [{ id: "a", type: "food", foodId: "paneer", grams: 100 }],
      edges: [],
    };
    const result = computeGraph(graph, resolve);
    expect(result.consumed.totals.ENERC_KCAL).toBe(265);
    expect(result.consumedGrams).toBe(100);
  });

  it("a boil block drops nutrients per the table factors", () => {
    const table: FactorTable = {
      lookup: new Map([
        ["boil", new Map([
          ["drained", new Map([
            ["VITC", { factor: 0.5, source: "usda-r6" }],
          ] as const)],
        ])],
      ]),
    };
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "tomato", grams: 100 },
        {
          id: "boil",
          type: "process",
          operation: "boil",
          qualifier: "drained",
          name: "Boil tomatoes",
          outputs: [{ label: "Boiled tomatoes", tag: "consumed", split: {} }],
        },
      ],
      edges: [{ id: "e1", from: "food", to: "boil" }],
    };
    const result = computeGraph(graph, resolve, { factorTable: table });
    expect(result.consumed.totals.VITC).toBe(6.5);
    const node = result.perNode.get("boil")!;
    expect(node.factors).toEqual([
      { nutrient: "VITC", factor: 0.5, source: "table", detailSource: "usda-r6" },
    ]);
    expect(node.unknownNutrients).toContain("PROCNT");
  });

  it("a node override beats the table", () => {
    const table: FactorTable = {
      lookup: new Map([
        ["boil", new Map([["drained", new Map([["VITC", { factor: 0.5, source: "usda-r6" }]])]])],
      ]),
    };
    const node: GraphProcessNode = {
      id: "boil", type: "process", operation: "boil", qualifier: "drained",
      name: "Boil", factorOverrides: { VITC: 0.1 },
      outputs: [{ label: "out", tag: "consumed", split: {} }],
    };
    const graph: Graph = {
      nodes: [{ id: "f", type: "food", foodId: "tomato", grams: 100 }, node],
      edges: [{ id: "e", from: "f", to: "boil" }],
    };
    const result = computeGraph(graph, resolve, { factorTable: table });
    expect(result.perNode.get("boil")!.factors[0].source).toBe("override");
    expect(result.consumed.totals.VITC).toBe(1.3);
  });

  it("records a 1 override that suppresses a table factor", () => {
    const table: FactorTable = {
      lookup: new Map([
        ["boil", new Map([["drained", new Map([["VITC", { factor: 0.5, source: "usda-r6" }]])]])],
      ]),
    };
    const graph: Graph = {
      nodes: [
        { id: "f", type: "food", foodId: "tomato", grams: 100 },
        {
          id: "boil", type: "process", operation: "boil", qualifier: "drained", name: "Boil",
          factorOverrides: { VITC: 1 },
          outputs: [{ label: "out", tag: "consumed", split: {} }],
        },
      ],
      edges: [{ id: "e", from: "f", to: "boil" }],
    };
    const result = computeGraph(graph, resolve, { factorTable: table });
    const factor = result.perNode.get("boil")!.factors.find((f) => f.nutrient === "VITC")!;

    expect(result.consumed.totals.VITC).toBe(13);
    expect(factor).toEqual({
      nutrient: "VITC",
      factor: 1,
      source: "override",
      noChange: true,
    });
  });

  it("an LLM estimate fills gaps the table does not cover", () => {
    const node: GraphProcessNode = {
      id: "fry", type: "process", operation: "fry", name: "Fry paneer",
      factorEstimates: { PROCNT: 0.95, VITB12: 0.8 },
      outputs: [{ label: "Fried paneer", tag: "consumed", split: {} }],
    };
    const graph: Graph = {
      nodes: [{ id: "f", type: "food", foodId: "paneer", grams: 50 }, node],
      edges: [{ id: "e", from: "f", to: "fry" }],
    };
    const result = computeGraph(graph, resolve);
    expect(result.consumed.totals.PROCNT).toBeCloseTo(8.55, 5);
    const factor = result.perNode.get("fry")!.factors.find((f) => f.nutrient === "PROCNT")!;
    expect(factor.source).toBe("estimated");
  });

  it("carries explanations only on estimated factors, with a step-level summary", () => {
    const summary = { ai: "Most losses are water-soluble.", text: "Most losses are water-soluble.", source: "ai" as const };
    const node: GraphProcessNode = {
      id: "fry", type: "process", operation: "fry", name: "Fry paneer",
      factorEstimates: { PROCNT: 0.95 },
      factorExplanations: {
        PROCNT: { ai: "Some protein stays in the pan.", text: "Some protein stays in the pan.", source: "ai", confidence: "medium" },
      },
      estimateExplanation: summary,
      outputs: [{ label: "Fried paneer", tag: "consumed", split: {} }],
    };
    const graph: Graph = {
      nodes: [{ id: "f", type: "food", foodId: "paneer", grams: 50 }, node],
      edges: [{ id: "e", from: "f", to: "fry" }],
    };
    const computed = computeGraph(graph, resolve).perNode.get("fry")!;
    expect(computed.factors[0].explanation).toEqual({
      ai: "Some protein stays in the pan.",
      text: "Some protein stays in the pan.",
      source: "ai",
      confidence: "medium",
    });
    expect(computed.estimateExplanation).toEqual(summary);
  });

  it("never shows an estimate explanation on a table or overridden factor", () => {
    const explanation = { ai: "Vitamins leach.", text: "Vitamins leach.", source: "ai" as const };
    const table: FactorTable = {
      lookup: new Map([["boil", new Map([["drained", new Map([["VITC", { factor: 0.5, source: "usda-r6" }]])]])]]),
    };
    const graph: Graph = {
      nodes: [
        { id: "f", type: "food", foodId: "tomato", grams: 100 },
        {
          id: "boil", type: "process", operation: "boil", qualifier: "drained", name: "Boil",
          factorEstimates: { VITC: 0.4 },
          factorExplanations: { VITC: explanation },
          outputs: [{ label: "out", tag: "consumed", split: {} }],
        },
      ],
      edges: [{ id: "e", from: "f", to: "boil" }],
    };
    const tableComputed = computeGraph(graph, resolve, { factorTable: table }).perNode.get("boil")!;
    expect(tableComputed.factors[0].source).toBe("table");
    expect(tableComputed.factors[0].explanation).toBeUndefined();

    const overridden: Graph = {
      ...graph,
      nodes: [
        graph.nodes[0],
        { ...(graph.nodes[1] as GraphProcessNode), factorOverrides: { VITC: 0.2 } },
      ],
    };
    const overrideComputed = computeGraph(overridden, resolve, { factorTable: table }).perNode.get("boil")!;
    expect(overrideComputed.factors[0].source).toBe("override");
    expect(overrideComputed.factors[0].explanation).toBeUndefined();
  });

  it("multi-output (hung curd) partitions nutrients across outputs", () => {
    const curd = makeProfile(
      { ENERC_KCAL: 98, PROCNT: 3.5, FAT: 4.75, CHOCDF: 4.7, NA: 36, VITB12: 0.4 },
      "test",
    ) as NutrientProfile;
    const resolve2 = () => curd;
    const graph: Graph = {
      nodes: [
        { id: "curd", type: "food", foodId: "curd", grams: 100 },
        {
          id: "hang",
          type: "process",
          operation: "strain",
          name: "Hang curd",
          measuredOutputs: [70, 30],
          outputs: [
            { label: "Hung curd", tag: "consumed", split: { FAT: 0.98, PROCNT: 0.8, CHOCDF: 0.35, NA: 0.55, VITB12: 0.6, ENERC_KCAL: 0.6 } },
            { label: "Whey", tag: "discarded", split: { FAT: 0.02, PROCNT: 0.2, CHOCDF: 0.65, NA: 0.45, VITB12: 0.4, ENERC_KCAL: 0.4 } },
          ],
        },
      ],
      edges: [{ id: "e", from: "curd", to: "hang" }],
    };
    const result = computeGraph(graph, resolve2);
    // curd keeps almost all the fat
    const hung = result.perNode.get("hang")!.after[0];
    expect(hung.totals.FAT).toBeCloseTo(4.655, 6);
    // whey keeps most of the lactose
    const whey = result.perNode.get("hang")!.after[1];
    expect(whey.totals.CHOCDF).toBeCloseTo(3.055, 5);
    // consumed output is the hung curd; grams recorded
    expect(result.consumedGrams).toBe(70);
    expect(result.discardedGrams).toBe(30);
    // discarded whey is tracked separately
    expect(result.discarded.totals.CHOCDF).toBeCloseTo(3.055, 5);
  });

  it("throws if an all-discarded step is used as an input", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "strain", type: "process", operation: "strain", name: "Strain",
          outputs: [{ label: "Whey", tag: "discarded", split: {} }],
        },
        {
          id: "mix", type: "process", operation: "mix", name: "Mix",
          outputs: [{ label: "Dish", tag: "consumed", split: {} }],
        },
      ],
      edges: [
        { id: "e1", from: "food", to: "strain" },
        { id: "e2", from: "strain", to: "mix" },
      ],
    };
    expect(() => computeGraph(graph, resolve)).toThrow(/Strain.*only discarded outputs.*Whey/i);
  });

  it("reports a partial yield when only an intermediate output was weighed", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "prep",
          type: "process",
          operation: "cut",
          name: "Prep",
          measuredOutputs: [80],
          outputs: [{ label: "Prepped", tag: "consumed", split: {} }],
        },
        {
          id: "finish",
          type: "process",
          operation: "portion",
          name: "Portion",
          outputs: [
            {
              label: "Plate",
              tag: "consumed",
              split: Object.fromEntries(NUTRIENT_CODES.map((code) => [code, 0.5])),
            },
            {
              label: "Leftovers",
              tag: "discarded",
              split: Object.fromEntries(NUTRIENT_CODES.map((code) => [code, 0.5])),
            },
          ],
        },
      ],
      edges: [
        { id: "e1", from: "food", to: "prep" },
        { id: "e2", from: "prep", to: "finish" },
      ],
    };

    const result = computeGraph(graph, resolve);
    expect(result.yieldBasis).toBe("partial");
    // The terminal mass is still an estimate from the declared split, not a
    // measured dish weight inherited from the intermediate step.
    expect(result.consumedGrams).toBeCloseTo(40, 6);
  });

  it("keeps declared split weights and discloses the lost remainder", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "split",
          type: "process",
          operation: "strain",
          name: "Strain",
          outputs: [
            {
              label: "Curd",
              tag: "consumed",
              split: { FAT: 0.4 },
              splitSource: "declared",
              splitExplanation: "Cook weighed the two portions.",
            },
            { label: "Whey", tag: "discarded", split: { FAT: 0 }, splitSource: "declared" },
          ],
        },
      ],
      edges: [{ id: "e", from: "food", to: "split" }],
    };

    const result = computeGraph(graph, resolve);
    const node = result.perNode.get("split")!;
    expect(node.after[0].totals.FAT).toBeCloseTo(8, 6);
    expect(node.after[1].totals.FAT).toBe(0);
    expect(node.lostFractions.FAT).toBeCloseTo(0.6, 6);
    expect(node.lostFractions.CHOCDF).toBeUndefined();
    expect(node.splitSources).toEqual(["declared", "declared"]);
    expect(node.splitExplanations[0]).toBe("Cook weighed the two portions.");
  });

  it("rejects a declared split that assigns more than all of a nutrient", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "split",
          type: "process",
          operation: "strain",
          name: "Strain",
          outputs: [
            { label: "Curd", tag: "consumed", split: { FAT: 0.8 } },
            { label: "Whey", tag: "discarded", split: { FAT: 0.5 } },
          ],
        },
      ],
      edges: [{ id: "e", from: "food", to: "split" }],
    };
    expect(() => computeGraph(graph, resolve)).toThrow(/FAT/);
  });

  it("detects cycles in the graph", () => {
    const graph: Graph = {
      nodes: [
        { id: "a", type: "process", operation: "mix", name: "A", outputs: [{ label: "a", tag: "consumed", split: {} }] },
        { id: "b", type: "process", operation: "mix", name: "B", outputs: [{ label: "b", tag: "consumed", split: {} }] },
      ],
      edges: [
        { id: "ab", from: "a", to: "b" },
        { id: "ba", from: "b", to: "a" },
      ],
    };
    expect(() => computeGraph(graph, resolve)).toThrow(/cycle/);
  });

  it("two inputs merging into one process node works", () => {
    const graph: Graph = {
      nodes: [
        { id: "tomato", type: "food", foodId: "tomato", grams: 100 },
        { id: "cashew", type: "food", foodId: "cashew", grams: 50 },
        { id: "cook", type: "process", operation: "sauté", name: "Cook", outputs: [{ label: "Cooked", tag: "consumed", split: {} }] },
      ],
      edges: [
        { id: "e1", from: "tomato", to: "cook" },
        { id: "e2", from: "cashew", to: "cook" },
      ],
    };
    const result = computeGraph(graph, resolve);
    // 18*1 + 553*0.5 = 294.5 kcal
    expect(result.consumed.totals.ENERC_KCAL).toBeCloseTo(294.5, 5);
  });

  it("splits a shared intermediate output across its consumers instead of double counting it", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        { id: "prep", type: "process", operation: "mix", name: "Prepare mixture", outputs: [{ label: "Mixture", tag: "consumed", split: {} }] },
        { id: "fryA", type: "process", operation: "fry", name: "Fry A", outputs: [{ label: "A", tag: "consumed", split: {} }] },
        { id: "fryB", type: "process", operation: "fry", name: "Fry B", outputs: [{ label: "B", tag: "consumed", split: {} }] },
        { id: "combine", type: "process", operation: "assemble", name: "Combine", outputs: [{ label: "Dish", tag: "consumed", split: {} }] },
      ],
      edges: [
        { id: "f-p", from: "food", to: "prep" },
        { id: "p-a", from: "prep", to: "fryA" },
        { id: "p-b", from: "prep", to: "fryB" },
        { id: "a-c", from: "fryA", to: "combine" },
        { id: "b-c", from: "fryB", to: "combine" },
      ],
    };

    const result = computeGraph(graph, resolve);
    expect(result.consumed.totals.ENERC_KCAL).toBeCloseTo(265, 5);
    expect(result.perNode.get("fryA")!.before.totals.ENERC_KCAL).toBeCloseTo(132.5, 5);
    expect(result.perNode.get("fryB")!.before.totals.ENERC_KCAL).toBeCloseTo(132.5, 5);
    expect(result.perNode.get("fryA")!.inputEdges).toEqual([
      { from: "prep", grams: 50, share: 0.5, fromOutput: 0 },
    ]);
  });

  it("honours explicit unequal shares when one output feeds two steps", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        { id: "prep", type: "process", operation: "mix", name: "Prepare mixture", outputs: [{ label: "Mixture", tag: "consumed", split: {} }] },
        { id: "fryA", type: "process", operation: "fry", name: "Fry A", outputs: [{ label: "A", tag: "consumed", split: {} }] },
        { id: "fryB", type: "process", operation: "fry", name: "Fry B", outputs: [{ label: "B", tag: "consumed", split: {} }] },
        { id: "combine", type: "process", operation: "assemble", name: "Combine", outputs: [{ label: "Dish", tag: "consumed", split: {} }] },
      ],
      edges: [
        { id: "f-p", from: "food", to: "prep" },
        { id: "p-a", from: "prep", to: "fryA", share: 0.25 },
        { id: "p-b", from: "prep", to: "fryB", share: 0.75 },
        { id: "a-c", from: "fryA", to: "combine" },
        { id: "b-c", from: "fryB", to: "combine" },
      ],
    };

    const result = computeGraph(graph, resolve);
    expect(result.consumed.totals.ENERC_KCAL).toBeCloseTo(265, 5);
    expect(result.perNode.get("fryA")!.before.totals.ENERC_KCAL).toBeCloseTo(66.25, 5);
    expect(result.perNode.get("fryB")!.before.totals.ENERC_KCAL).toBeCloseTo(198.75, 5);
  });

  it("rejects fan-out shares that assign more than the whole output", () => {
    const graph: Graph = {
      nodes: [
        { id: "food", type: "food", foodId: "paneer", grams: 100 },
        { id: "prep", type: "process", operation: "mix", name: "Prepare mixture", outputs: [{ label: "Mixture", tag: "consumed", split: {} }] },
        { id: "a", type: "process", operation: "fry", name: "A", outputs: [{ label: "A", tag: "consumed", split: {} }] },
        { id: "b", type: "process", operation: "fry", name: "B", outputs: [{ label: "B", tag: "consumed", split: {} }] },
      ],
      edges: [
        { id: "f-p", from: "food", to: "prep" },
        { id: "p-a", from: "prep", to: "a", share: 0.75 },
        { id: "p-b", from: "prep", to: "b", share: 0.5 },
      ],
    };
    expect(() => computeGraph(graph, resolve)).toThrow(/100%/);
  });

  it("intermediate consumed output is preferred when a node has both", () => {
    // A food node followed by a process with 2 outputs: the consumed one flows onward
    const graph: Graph = {
      nodes: [
        { id: "curd", type: "food", foodId: "rice", grams: 100 },
        {
          id: "split",
          type: "process",
          operation: "strain",
          name: "Split",
          outputs: [
            { label: "out1", tag: "consumed", split: { ENERC_KCAL: 0.3, PROCNT: 0.2, CHOCDF: 0.1 } },
            { label: "out2", tag: "discarded", split: { ENERC_KCAL: 0.7, PROCNT: 0.8, CHOCDF: 0.9 } },
          ],
        },
        {
          id: "next",
          type: "process",
          operation: "mix",
          name: "Next",
          outputs: [{ label: "final", tag: "consumed", split: {} }],
        },
      ],
      edges: [
        { id: "e1", from: "curd", to: "split" },
        { id: "e2", from: "split", to: "next" },
      ],
    };
    const result = computeGraph(graph, resolve);
    // rice = 130 kcal; split out (consumed) = 40% -> next node = 39 kcal
    expect(result.consumed.totals.ENERC_KCAL).toBeCloseTo(39, 5);
  });
});

describe("notes never touch nutrition", () => {
  it("produces identical results with and without notes", () => {
    const base: Graph = {
      nodes: [
        { id: "f", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "p",
          type: "process",
          operation: "fry",
          name: "Fry",
          outputs: [{ label: "Fried", tag: "consumed", split: {} }],
        },
      ],
      edges: [{ id: "e", from: "f", to: "p" }],
    };
    const noted: Graph = {
      ...base,
      nodes: base.nodes.map((node) => ({
        ...node,
        note: node.type === "food" ? "pat dry" : "whip to a ribbon",
      })),
    };

    const plain = computeGraph(base, resolve);
    const withNotes = computeGraph(noted, resolve);

    expect(withNotes.consumed.totals).toEqual(plain.consumed.totals);
    expect(withNotes.inputGrams).toBe(plain.inputGrams);
    expect(withNotes.perNode.get("p")!.after[0].totals).toEqual(
      plain.perNode.get("p")!.after[0].totals,
    );
    expect(withNotes.perNode.get("p")!.masses).toEqual(plain.perNode.get("p")!.masses);
  });
});
