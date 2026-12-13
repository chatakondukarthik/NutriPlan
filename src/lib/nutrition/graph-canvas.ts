import type { Edge, Node } from "@xyflow/react";
import { cleanNote } from "@/lib/notes";
import type { Graph, GraphNode as EngineNode } from "@/lib/nutrition/graph";
import {
  cleanFactorExplanations,
  cleanStepExplanation,
  type ExplanationRecord,
  type FactorExplanations,
} from "@/lib/nutrition/explanation";
import { cleanFoodLabel, validFactors } from "@/lib/nutrition/graph-validate";

/**
 * Serialize the *live canvas* — React Flow nodes and edges, including
 * unsaved edits — into the same `Graph` shape the model receives from a
 * stored recipe snapshot.
 *
 * The AI context contract: what is on your canvas is what the model sees,
 * quantized only by what can be interpolated into the prompt. Anything
 * derived from the canvas is still untrusted input — pass it through
 * `sanitizeGraph` before it reaches a prompt or a stored snapshot.
 */
export function graphFromCanvas(nodes: Node[], edges: Edge[]): Graph {
  const engineNodes: EngineNode[] = [];
  for (const node of nodes) {
    if (node.type === "food") {
      const d = node.data as { foodId: string; label?: string; grams: number; amount?: number | null; unit?: string | null; note?: string | null };
      const label = cleanFoodLabel(d.label);
      engineNodes.push({
        id: node.id,
        type: "food",
        foodId: d.foodId,
        ...(label ? { label } : {}),
        grams: d.grams,
        amount: d.amount ?? null,
        unit: d.unit ?? "g",
        note: cleanNote(d.note) ?? null,
      });
    } else {
      const d = node.data as unknown as {
        name: string; operation: string; qualifier: string | null;
        outputs: { label: string; tag: "consumed" | "discarded"; split: Record<string, number> }[];
        measuredOutputs: (number | null)[];
        factorEstimates: Record<string, number>;
        factorOverrides?: Record<string, number>;
        factorExplanations?: FactorExplanations;
        estimateExplanation?: ExplanationRecord | null;
        note?: string | null;
      };
      engineNodes.push({
        id: node.id,
        type: "process",
        operation: d.operation,
        qualifier: d.qualifier,
        name: d.name,
        measuredOutputs: d.measuredOutputs,
        outputs: d.outputs.map((o) => ({ label: o.label, tag: o.tag, split: o.split })),
        factorEstimates: validFactors(d.factorEstimates),
        factorOverrides: validFactors(d.factorOverrides),
        factorExplanations: cleanFactorExplanations(d.factorExplanations),
        estimateExplanation: cleanStepExplanation(d.estimateExplanation) ?? null,
        note: cleanNote(d.note) ?? null,
      });
    }
  }
  return {
    nodes: engineNodes,
    edges: edges.map((e) => {
      const data = (e.data ?? {}) as { fromOutput?: unknown; share?: unknown };
      return {
        id: String(e.id),
        from: e.source,
        to: e.target,
        ...(typeof data.fromOutput === "number" && Number.isInteger(data.fromOutput)
          ? { fromOutput: data.fromOutput }
          : {}),
        ...(typeof data.share === "number" && Number.isFinite(data.share)
          ? { share: data.share }
          : {}),
      };
    }),
  };
}

/** True when the canvas carries at least one node worth sending as context. */
export function canvasHasContent(nodes: Node[]): boolean {
  return nodes.some((n) => n.type === "food" || n.type === "process");
}
