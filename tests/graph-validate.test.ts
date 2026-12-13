import { describe, expect, it } from "vitest";
import {
  sanitizeGraph,
  sanitizeLayout,
  validateGraphShape,
  validateLayout,
} from "@/lib/nutrition/graph-validate";
import type { Graph } from "@/lib/nutrition/graph";

/**
 * `saveGraphAction` accepts whatever JSON a caller posts. Counts alone are
 * not enough: per-node outputs make the engine quadratic, and grams/factors
 * are multiplied straight into the stored nutrition. These cases pin the
 * per-node checks.
 */

function graph(overrides: Partial<Graph> = {}): Graph {
  return {
    nodes: [
      { id: "f1", type: "food", foodId: "paneer", grams: 100 },
      {
        id: "p1",
        type: "process",
        operation: "fry",
        name: "Fry",
        outputs: [{ label: "Fried", tag: "consumed", split: {} }],
      },
    ],
    edges: [{ id: "e1", from: "f1", to: "p1" }],
    ...overrides,
  };
}

function withProcess(patch: Record<string, unknown>): Graph {
  const base = graph();
  return {
    ...base,
    nodes: [base.nodes[0], { ...base.nodes[1], ...patch } as Graph["nodes"][number]],
  };
}

describe("validateGraphShape", () => {
  it("accepts a normal food → process graph", () => {
    expect(validateGraphShape(graph())).toBeNull();
  });

  it("rejects an empty or malformed graph", () => {
    expect(validateGraphShape(null)).toMatch(/not valid/);
    expect(validateGraphShape({ nodes: [], edges: [] })).toMatch(/at least one/i);
    expect(validateGraphShape({ nodes: "x", edges: [] })).toMatch(/not valid/);
  });

  it("rejects an all-discarded step feeding another step", () => {
    const bad = graph({
      nodes: [
        { id: "f1", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "p1", type: "process", operation: "strain", name: "Strain",
          outputs: [{ label: "Whey", tag: "discarded", split: {} }],
        },
        {
          id: "p2", type: "process", operation: "mix", name: "Mix",
          outputs: [{ label: "Dish", tag: "consumed", split: {} }],
        },
      ],
      edges: [
        { id: "e1", from: "f1", to: "p1" },
        { id: "e2", from: "p1", to: "p2" },
      ],
    });
    expect(validateGraphShape(bad)).toMatch(/Strain.*only discarded outputs.*Whey/i);
  });

  it("allows a terminal step whose only output is discarded", () => {
    const terminal = graph({
      nodes: [
        { id: "f1", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "p1", type: "process", operation: "strain", name: "Strain",
          outputs: [{ label: "Whey", tag: "discarded", split: {} }],
        },
      ],
    });
    expect(validateGraphShape(terminal)).toBeNull();
  });

  it("rejects an edge that selects a missing or discarded output", () => {
    const badOutput = graph({
      nodes: [
        { id: "f1", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "p1", type: "process", operation: "strain", name: "Strain",
          outputs: [
            { label: "Curd", tag: "consumed", split: {} },
            { label: "Whey", tag: "discarded", split: {} },
          ],
        },
        { id: "p2", type: "process", operation: "mix", name: "Mix", outputs: [{ label: "Dish", tag: "consumed", split: {} }] },
      ],
      edges: [{ id: "e1", from: "f1", to: "p1" }, { id: "e2", from: "p1", to: "p2", fromOutput: 1 }],
    });
    expect(validateGraphShape(badOutput)).toMatch(/discarded output/);

    const missingOutput = { ...badOutput, edges: [{ ...badOutput.edges[1], fromOutput: 9 }] };
    expect(validateGraphShape(missingOutput)).toMatch(/unknown output/i);
  });

  it("bounds an ingredient's recipe-owned display name", () => {
    const named = graph({
      nodes: [{ id: "f1", type: "food", foodId: "paneer", grams: 100, label: "Amma's paneer" }],
      edges: [],
    });
    expect(validateGraphShape(named)).toBeNull();
    expect(
      validateGraphShape({
        ...named,
        nodes: [{ ...named.nodes[0], label: "x".repeat(81) }],
      }),
    ).toMatch(/ingredient name is too long/i);
  });

  it("rejects out-of-range and over-allocated fan-out shares", () => {
    const fanOut = graph({
      nodes: [
        { id: "f1", type: "food", foodId: "paneer", grams: 100 },
        {
          id: "p1", type: "process", operation: "mix", name: "Mix",
          outputs: [{ label: "Mixture", tag: "consumed", split: {} }],
        },
        { id: "a", type: "process", operation: "fry", name: "A", outputs: [{ label: "A", tag: "consumed", split: {} }] },
        { id: "b", type: "process", operation: "fry", name: "B", outputs: [{ label: "B", tag: "consumed", split: {} }] },
      ],
      edges: [
        { id: "f", from: "f1", to: "p1" },
        { id: "pa", from: "p1", to: "a", share: 0.75 },
        { id: "pb", from: "p1", to: "b", share: 0.5 },
      ],
    });
    expect(validateGraphShape(fanOut)).toMatch(/more than 100%/i);
    expect(
      validateGraphShape({
        ...fanOut,
        edges: fanOut.edges.map((e) => (e.id === "pa" ? { ...e, share: 1.5 } : e)),
      }),
    ).toMatch(/share/i);
  });

  it("sanitizes edge output and share fields", () => {
    const rich = graph({
      edges: [
        {
          id: "e1", from: "f1", to: "p1", fromOutput: 0, share: 0.4, blob: "drop",
        } as unknown as Graph["edges"][number],
      ],
    });
    expect(sanitizeGraph(rich).edges).toEqual([
      { id: "e1", from: "f1", to: "p1", fromOutput: 0, share: 0.4 },
    ]);
  });

  it("rejects duplicate node ids", () => {
    const dup = graph({
      nodes: [
        { id: "f1", type: "food", foodId: "paneer", grams: 100 },
        { id: "f1", type: "food", foodId: "egg", grams: 50 },
      ],
      edges: [],
    });
    expect(validateGraphShape(dup)).toMatch(/duplicate node ids/i);
  });

  it.each([-500, 0, Number.NaN, Number.POSITIVE_INFINITY, 1_000_001])(
    "rejects a food weight of %s",
    (grams) => {
      const bad = graph({
        nodes: [{ id: "f1", type: "food", foodId: "paneer", grams }],
        edges: [],
      });
      expect(validateGraphShape(bad)).toMatch(/positive number|out of range/i);
    },
  );

  it("rejects more than eight outputs on one step", () => {
    const outputs = Array.from({ length: 9 }, (_, i) => ({
      label: `out ${i}`,
      tag: "consumed" as const,
      split: {},
    }));
    expect(validateGraphShape(withProcess({ outputs }))).toMatch(/between 1 and 8/i);
  });

  it("rejects a split that names an unknown nutrient or exceeds 1", () => {
    expect(
      validateGraphShape(
        withProcess({ outputs: [{ label: "x", tag: "consumed", split: { NOT_A_CODE: 0.5 } }] }),
      ),
    ).toMatch(/unknown nutrient/i);
    expect(
      validateGraphShape(
        withProcess({ outputs: [{ label: "x", tag: "consumed", split: { FAT: 1.5 } }] }),
      ),
    ).toMatch(/out of range/i);
  });

  it("rejects split weights that total more than 100% for a nutrient", () => {
    const bad = withProcess({
      outputs: [
        { label: "curd", tag: "consumed", split: { FAT: 0.8 } },
        { label: "whey", tag: "discarded", split: { FAT: 0.5 } },
      ],
    });
    expect(validateGraphShape(bad)).toMatch(/FAT/);
    expect(validateGraphShape(bad)).toMatch(/cannot exceed 100%/i);
  });

  it("accepts bounded split provenance but rejects an unknown source", () => {
    const outputs = [
      {
        label: "curd",
        tag: "consumed",
        split: { FAT: 0.4 },
        splitSource: "declared",
        splitExplanation: "Cook's measure",
      },
    ];
    expect(validateGraphShape(withProcess({ outputs }))).toBeNull();
    expect(
      validateGraphShape(
        withProcess({ outputs: [{ ...outputs[0], splitSource: "oracle" }] }),
      ),
    ).toMatch(/unknown source/i);
  });

  it("rejects an out-of-range or unknown factor override", () => {
    expect(validateGraphShape(withProcess({ factorOverrides: { FAT: 1e9 } }))).toMatch(
      /out-of-range factor/i,
    );
    expect(validateGraphShape(withProcess({ factorOverrides: { NOPE: 0.5 } }))).toMatch(
      /unknown nutrient/i,
    );
  });

  it("rejects measured outputs that do not line up with the outputs", () => {
    expect(validateGraphShape(withProcess({ measuredOutputs: [10, 20] }))).toMatch(
      /line up/i,
    );
  });

  it("rejects edges to unknown nodes, self-links and duplicates", () => {
    expect(
      validateGraphShape(graph({ edges: [{ id: "e", from: "f1", to: "ghost" }] })),
    ).toMatch(/unknown node/i);
    expect(
      validateGraphShape(graph({ edges: [{ id: "e", from: "p1", to: "p1" }] })),
    ).toMatch(/feed itself/i);
    expect(
      validateGraphShape(
        graph({
          edges: [
            { id: "e1", from: "f1", to: "p1" },
            { id: "e2", from: "f1", to: "p1" },
          ],
        }),
      ),
    ).toMatch(/duplicate connection/i);
  });
});

describe("validateLayout", () => {
  it("accepts finite positions and an absent layout", () => {
    expect(validateLayout(undefined)).toBeNull();
    expect(validateLayout({ f1: { x: 10, y: -20 } })).toBeNull();
  });

  it("rejects a non-finite position or a non-object value", () => {
    expect(validateLayout({ f1: { x: Number.NaN, y: 0 } })).toMatch(/invalid position/i);
    expect(validateLayout({ f1: { x: 0, y: Number.POSITIVE_INFINITY } })).toMatch(
      /invalid position/i,
    );
    expect(validateLayout({ f1: "nope" })).toMatch(/invalid position/i);
  });
});

describe("sanitizeGraph and sanitizeLayout", () => {
  it("drops extra keys from nodes, outputs, edges and layout positions", () => {
    const raw = {
      nodes: [
        {
          id: "f1",
          type: "food",
          foodId: "paneer",
          grams: 100,
          blob: "x".repeat(1_000_000),
        },
        {
          id: "p1",
          type: "process",
          operation: "fry",
          name: "Fry",
          outputs: [{ label: "Fried", tag: "consumed", split: {}, blob: "y" }],
          factorOverrides: { FAT: 0.9 },
          blob: "z",
        },
      ],
      edges: [{ id: "e1", from: "f1", to: "p1", blob: "w" }],
    };
    expect(validateGraphShape(raw)).toBeNull();

    const clean = sanitizeGraph(raw);
    expect(clean.nodes[0]).not.toHaveProperty("blob");
    expect(clean.nodes[1]).not.toHaveProperty("blob");
    const process = clean.nodes[1] as Extract<Graph["nodes"][number], { type: "process" }>;
    expect(process.outputs[0]).toEqual({ label: "Fried", tag: "consumed", split: {} });
    expect(process.factorOverrides).toEqual({ FAT: 0.9 });
    expect(clean.edges[0]).not.toHaveProperty("blob");
    // Serialising the sanitised graph is small regardless of the input.
    expect(JSON.stringify(clean).length).toBeLessThan(2_000);

    const layout = sanitizeLayout({ f1: { x: 1, y: 2, blob: "x".repeat(1_000_000) } });
    expect(layout).toEqual({ f1: { x: 1, y: 2 } });
    expect(JSON.stringify(layout).length).toBeLessThan(100);
  });

  it("trims a custom ingredient name and drops an empty one", () => {
    const raw = graph({
      nodes: [
        { id: "f1", type: "food", foodId: "paneer", grams: 100, label: "  Amma's paneer  " },
        { id: "f2", type: "food", foodId: "tomato", grams: 100, label: "   " },
      ],
      edges: [],
    });
    expect(validateGraphShape(raw)).toBeNull();
    const clean = sanitizeGraph(raw);
    expect(clean.nodes[0]).toMatchObject({ label: "Amma's paneer" });
    expect(clean.nodes[1]).not.toHaveProperty("label");
  });

  it("keeps an absent layout absent", () => {
    expect(sanitizeLayout(undefined)).toBeUndefined();
  });
});

describe("explanation fields", () => {
  const explanation = {
    ai: "Oil is retained.",
    text: "I used less oil.",
    source: "cook",
    confidence: "low",
  };

  it("accepts valid per-factor and step explanations", () => {
    expect(
      validateGraphShape(
        withProcess({ factorExplanations: { FAT: explanation }, estimateExplanation: explanation }),
      ),
    ).toBeNull();
  });

  it("rejects oversized, malformed and unknown-code explanations", () => {
    expect(
      validateGraphShape(withProcess({ factorExplanations: { FAT: { ...explanation, text: "x".repeat(1_000) } } })),
    ).toMatch(/too long/);
    expect(
      validateGraphShape(withProcess({ factorExplanations: { NOPE: explanation } })),
    ).toMatch(/unknown nutrient/);
    expect(
      validateGraphShape(withProcess({ estimateExplanation: { ai: 42, text: "x" } })),
    ).toMatch(/not valid/);
    expect(
      validateGraphShape(withProcess({ factorExplanations: { FAT: { ...explanation, source: "oracle" } } })),
    ).toMatch(/not valid/);
  });

  it("caps the aggregate explanation payload even when each field is small", () => {
    const long = "x".repeat(500);
    const map: Record<string, unknown> = {};
    for (const code of ["ENERC_KCAL", "PROCNT", "FAT", "CHOCDF", "FIBTG"]) {
      map[code] = { ai: long, text: long, source: "ai" };
    }
    const nodes = Array.from({ length: 299 }, (_, i) => ({
      id: `p${i}`,
      type: "process" as const,
      operation: "fry",
      name: "Fry",
      outputs: [{ label: "Fried", tag: "consumed" as const, split: {} }],
      factorExplanations: map,
    }));
    const oversized = {
      nodes: [{ id: "f", type: "food", foodId: "paneer", grams: 100 }, ...nodes],
      edges: [],
    };
    expect(validateGraphShape(oversized)).toMatch(/too many explanations/i);
  });

  it("keeps valid explanations and drops unknown codes when sanitising", () => {
    const clean = sanitizeGraph(
      withProcess({
        factorExplanations: { FAT: explanation, NOPE: explanation },
        estimateExplanation: explanation,
      }),
    );
    const process = clean.nodes[1] as Extract<Graph["nodes"][number], { type: "process" }>;
    expect(process.factorExplanations).toEqual({ FAT: explanation });
    expect(process.estimateExplanation).toEqual(explanation);
  });
});
