import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import { graphFromCanvas } from "@/lib/nutrition/graph-canvas";

function foodNode(data: Record<string, unknown>): Node {
  return {
    id: "f1",
    type: "food",
    position: { x: 0, y: 0 },
    data: { foodId: "paneer", grams: 100, amount: 100, unit: "g", ...data },
  };
}

describe("graphFromCanvas: ingredient names", () => {
  it("carries a custom ingredient name into the graph", () => {
    const graph = graphFromCanvas([foodNode({ label: "  Amma's paneer  " })], []);
    expect(graph.nodes[0]).toMatchObject({ id: "f1", type: "food", label: "Amma's paneer" });
  });

  it("omits a blank name so the food's own name remains the fallback", () => {
    const graph = graphFromCanvas([foodNode({ label: "   " })], []);
    expect(graph.nodes[0]).not.toHaveProperty("label");
  });

  it("keeps the label through an edge-heavy canvas", () => {
    const process: Node = {
      id: "p1",
      type: "process",
      position: { x: 300, y: 0 },
      data: {
        name: "Fry",
        operation: "fry",
        qualifier: null,
        outputs: [{ label: "Fried", tag: "consumed", split: {} }],
        measuredOutputs: [null],
        factorEstimates: {},
        factorOverrides: {},
        factorExplanations: {},
        estimateExplanation: null,
      },
    };
    const edge: Edge = { id: "e1", source: "f1", target: "p1" };
    const graph = graphFromCanvas([foodNode({ label: "Paneer cubes" }), process], [edge]);
    expect(graph.nodes.find((node) => node.id === "f1")).toMatchObject({
      label: "Paneer cubes",
    });
    expect(graph.edges).toHaveLength(1);
  });
});
