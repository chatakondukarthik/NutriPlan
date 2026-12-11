/**
 * Database-aware helpers around the pure graph engine (server only).
 */

import { db } from "@/lib/db/client";
import { getFood } from "@/lib/db/foods";
import {
  computeGraph,
  type FactorTable,
  type Graph,
  type GraphNode,
  type GraphProcessNode,
  type ComputedProcessNode,
} from "./graph";
import { cleanNote } from "@/lib/notes";
import { inputGrams } from "@/lib/recipe-draft";
import type { BuilderBlock, BuilderInput } from "@/lib/recipe-draft";
import { tableFromRows, type FactorRow } from "./factor-table";
export { type FactorRow } from "./factor-table";
export { tableFromRows } from "./factor-table";

/** Load the retention table through the same validated adapter as the client. */
export function buildFactorTable(): FactorTable {
  const rows = db
    .prepare(`SELECT operation, qualifier, nutrient, factor, source FROM retention_factors`)
    .all() as unknown as FactorRow[];
  return tableFromRows(rows);
}

/** Resolve a food's per-100 g profile for the engine. */
export function resolveProfile(foodId: string) {
  const food = getFood(foodId);
  if (!food) throw new Error(`Unknown food: ${foodId}`);
  return food.nutrients;
}

export function computeRecipeGraph(graph: Graph) {
  return computeGraph(graph, resolveProfile, { factorTable: buildFactorTable() });
}

/**
 * Convert a legacy v1 draft (ordered blocks) into a v2 graph.
 * Each block becomes one process node; block output masses carry over as
 * measured outputs. Operation names come from the block operation. All
 * blocks are linear: out of one into the next.
 */
export function graphFromBlocks(
  blocks: BuilderBlock[],
  foods: Map<string, ReturnType<typeof getFood>>,
  prefix = "n",
): Graph {
  const nodes: GraphNode[] = [];
  const edges: Graph["edges"] = [];

  let previousProcess: string | null = null;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const processId = `${prefix}${i + 1}`;
    const process: GraphProcessNode = {
      id: processId,
      type: "process",
      operation: (block.operation ?? "assemble").trim() || "assemble",
      name: block.name?.trim() || `Step ${i + 1}`,
      measuredOutputs: (() => {
        const grams = Number(block.outputGrams);
        return [Number.isFinite(grams) && grams > 0 ? grams : null];
      })(),
      outputs: [{ label: block.name?.trim() || `Step ${i + 1} output`, tag: "consumed", split: {} }],
    };
    nodes.push(process);

    for (const input of block.inputs) {
      const foodId = input.foodId;
      if (!foodId) continue;
      const food = foods.get(foodId);
      if (!food) throw new Error(`Unknown food: ${foodId}`);
      const converted = inputGrams(food, input);
      if (!converted.ok) throw new Error(converted.reason);
      const foodNodeId = `${prefix}${i + 1}-f${nodes.length}`;
      nodes.push({
        id: foodNodeId,
        type: "food",
        foodId,
        grams: converted.grams,
        // The classic builder's per-ingredient note survives conversion.
        note: cleanNote(input.note) ?? null,
      });
      edges.push({ id: `${processId}-${foodNodeId}`, from: foodNodeId, to: processId });
    }

    if (previousProcess) {
      edges.push({ id: `${previousProcess}-${processId}`, from: previousProcess, to: processId });
    }
    previousProcess = processId;
  }
  return { nodes, edges };
}

/** Summarise a computed graph for the snapshot (test-friendly shape). */
export function summariseGraph(result: ReturnType<typeof computeGraph>) {
  const perNode: Record<string, unknown> = {};
  for (const [id, node] of result.perNode) {
    perNode[id] = {
      name: node.name,
      operation: node.operation,
      qualifier: node.qualifier,
      factors: node.factors,
      estimateExplanation: node.estimateExplanation ?? null,
      unknownNutrients: node.unknownNutrients,
      masses: node.masses,
      splitSources: node.splitSources,
      splitExplanations: node.splitExplanations,
      lostFractions: node.lostFractions,
      before: node.before,
      after: node.after,
    };
  }
  return perNode;
}

/** Plain-JSON rows for passing to the client. */
export function factorRows(): FactorRow[] {
  const rows = db
    .prepare(`SELECT operation, qualifier, nutrient, factor, source FROM retention_factors ORDER BY operation`)
    .all() as unknown as FactorRow[];
  // node:sqlite returns null-prototype rows; copy into plain objects for the
  // RSC boundary. Values are passed through untouched so `tableFromRows` can
  // reject a hand-edited row instead of coercing it into a plausible number.
  return rows.map((row) => ({
    operation: row.operation,
    qualifier: row.qualifier ?? null,
    nutrient: row.nutrient,
    factor: row.factor,
    source: row.source,
  }));
}

