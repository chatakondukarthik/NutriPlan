/**
 * Recipe computation as a directed acyclic graph (D-040, D-041, D-044).
 *
 * A recipe is a DAG of nodes:
 *   - `food`     — a library food, loaded at full profile, scaled to its grams
 *   - `process`  — an operation with n incoming edges and 1..m outputs
 *
 * Each process applies, in order:
 *   1. retention — per-nutrient factor: node override > (table) > LLM estimate
 *      > none. The DB-aware caller passes the table; this module stays pure.
 *   2. yield — measured output mass wins; otherwise 1.0 and disclosed;
 *   3. split — multi-output nodes partition each nutrient across outputs.
 *
 * Absolute nutrient amounts never change because of mass loss (D-022
 * corrected): boiling concentrates per-100 g values but does not create or
 * destroy protein. Only retention factors change grams of nutrients.
 */

import { combine, rollup, scaleRollup, type Rollup } from "./engine";
import { NUTRIENT_CODES, type NutrientCode, type NutrientProfile } from "./types";
import type { ExplanationRecord, FactorExplanations } from "./explanation";

export type { ExplanationRecord, FactorExplanations } from "./explanation";

export type OutputTag = "consumed" | "discarded";

/**
 * Where a multi-output partition came from. A missing badge on an older
 * graph is treated as `estimated`: an unexplained split must never make a
 * derived nutrient look measured.
 */
export type SplitSource = "declared" | "estimated";

export interface GraphFoodNode {
  id: string;
  type: "food";
  foodId: string;
  /** What this recipe calls the ingredient. Absent means the food's name. */
  label?: string | null;
  grams: number;
  /** Display quantity: what the user typed and the unit chosen, or "g". */
  amount?: number | null;
  unit?: string | null;
  /**
   * Optional technique/consistency hint for this ingredient block. Purely
   * documentary: `computeGraph` never reads it, so it cannot change a
   * single nutrient value.
   */
  note?: string | null;
}

export interface GraphOutput {
  label: string;
  tag: OutputTag;
  /** Fraction of each nutrient going to this output, per nutrient. */
  split: Partial<Record<NutrientCode, number>>;
  /** Provenance for the partition; absent on legacy graphs means estimated. */
  splitSource?: SplitSource;
  /** Why this partition was chosen, when it was an estimate or a cook edit. */
  splitExplanation?: string | null;
}

export interface GraphProcessNode {
  id: string;
  type: "process";
  operation: string;
  qualifier?: string | null;
  name: string;
  /** Measured mass per output, index-aligned. */
  measuredOutputs?: (number | null)[];
  /** User-entered factor overrides per nutrient. */
  factorOverrides?: Partial<Record<NutrientCode, number>>;
  /** LLM-estimated factors per nutrient. */
  factorEstimates?: Partial<Record<NutrientCode, number>>;
  /** Why each estimated factor changed — AI wording plus any cook edit. */
  factorExplanations?: FactorExplanations;
  /** Step-level summary of the change, also editable by the cook. */
  estimateExplanation?: ExplanationRecord | null;
  outputs: GraphOutput[];
  /**
   * Optional technique/consistency/doneness hint for this step — guidance
   * that is not a step of its own. Never read by `computeGraph`.
   */
  note?: string | null;
}

export type GraphNode = GraphFoodNode | GraphProcessNode;

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  /**
   * Which predecessor output this connection consumes. Missing means the
   * predecessor's first consumed output, so older graphs keep their meaning.
   */
  fromOutput?: number;
  /**
   * Fraction of that output assigned to this consumer. Explicit shares win;
   * siblings without one split whatever portion is left equally. Missing on
   * a lone connection means the whole output.
   */
  share?: number;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface FactorTable {
  /** operation -> qualifier -> nutrient -> { factor, source } */
  lookup: Map<string, Map<string | null, Map<NutrientCode, { factor: number; source: string }>>>;
}

export interface AppliedFactor {
  nutrient: NutrientCode;
  factor: number;
  source: "override" | "table" | "estimated";
  /** The table's own source string, e.g. `usda-r6`, when one was used. */
  detailSource?: string;
  /** A winning override of 1 is a decision to suppress another source. */
  noChange?: boolean;
  /** Only attached to `estimated` factors — a reason must describe the number shown. */
  explanation?: ExplanationRecord;
}

export interface ComputedProcessNode {
  id: string;
  name: string;
  operation: string;
  qualifier: string | null;
  before: Rollup;
  /** one per output, index-aligned */
  after: Rollup[];
  factors: AppliedFactor[];
  /** Step-level explanation from the estimate, when one was requested. */
  estimateExplanation?: ExplanationRecord | null;
  unknownNutrients: NutrientCode[];
  /** mass per output, index-aligned */
  masses: number[];
  /** Provenance for each output's nutrient partition. */
  splitSources: SplitSource[];
  splitExplanations: (string | null)[];
  /** Fraction of each nutrient not assigned to any output (explicitly lost). */
  lostFractions: Partial<Record<NutrientCode, number>>;
  /** total mass of the inputs (food + upstream) */
  inputGrams: number;
  /** input node ids with their grams and the share of the upstream output used. */
  inputEdges: { from: string; grams: number; share: number; fromOutput: number }[];
}

export interface GraphResult {
  perNode: Map<string, ComputedProcessNode>;
  consumed: Rollup;
  consumedGrams: number;
  discarded: Rollup;
  discardedGrams: number;
  inputGrams: number;
  yieldBasis: "measured" | "partial" | "none";
}

export interface ComputeOptions {
  /** Per 100 g table lookup. May be empty — the engine stays honest without it. */
  factorTable?: FactorTable;
}

function tableLookup(
  table: FactorTable | undefined,
  operation: string,
  qualifier: string | null,
  code: NutrientCode,
): { factor: number; source: string } | null {
  if (!table) return null;
  const byQualifier = table.lookup.get(operation);
  if (!byQualifier) return null;
  const byNutrient =
    byQualifier.get(qualifier) ?? byQualifier.get(null) ?? null;
  return byNutrient?.get(code) ?? null;
}

/** A step with only discarded outputs has nothing to hand to the next step. */
function consumedOutputIndex(node: GraphProcessNode): number {
  const index = node.outputs.findIndex((output) => output.tag === "consumed");
  if (index !== -1) return index;
  const labels = node.outputs.map((output) => `"${output.label}"`).join(", ");
  throw new Error(
    `Step "${node.name}" has only discarded outputs (${labels}); it cannot feed another step.`,
  );
}

interface EdgeAllocation {
  outputIndex: number;
  share: number;
}

/**
 * Decide how much of each upstream output every outgoing edge carries.
 *
 * Old graphs have no `fromOutput`/`share`, so a single edge inherits the whole
 * first consumed output and older fan-outs split it evenly. An explicit share
 * is authoritative: it wins over the implicit remainder, and siblings that
 * did not state a share divide what is left.
 */
function resolveEdgeAllocations(
  graph: Graph,
  byId: Map<string, GraphNode>,
): Map<string, EdgeAllocation> {
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const list = outgoing.get(edge.from) ?? [];
    list.push(edge);
    outgoing.set(edge.from, list);
  }

  const allocations = new Map<string, EdgeAllocation>();
  for (const [fromId, edges] of outgoing) {
    const from = byId.get(fromId)!;
    const outputCount = from.type === "food" ? 1 : from.outputs.length;
    const byOutput = new Map<number, GraphEdge[]>();
    for (const edge of edges) {
      let outputIndex: number;
      if (edge.fromOutput == null) {
        outputIndex = from.type === "process" ? consumedOutputIndex(from) : 0;
      } else {
        outputIndex = edge.fromOutput;
        if (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex >= outputCount) {
          throw new Error(
            `Edge "${edge.id}" selects output ${outputIndex}, which does not exist on "${fromId}".`,
          );
        }
        if (
          from.type === "process" &&
          from.outputs[outputIndex]?.tag !== "consumed"
        ) {
          throw new Error(
            `Edge "${edge.id}" selects discarded output "${from.outputs[outputIndex]?.label}".`,
          );
        }
      }
      if (edge.share != null && (!Number.isFinite(edge.share) || edge.share < 0 || edge.share > 1)) {
        throw new Error(`Edge "${edge.id}" has a share outside 0–100%.`);
      }
      const group = byOutput.get(outputIndex) ?? [];
      group.push(edge);
      byOutput.set(outputIndex, group);
    }

    for (const [outputIndex, siblings] of byOutput) {
      const explicitTotal = siblings.reduce((sum, edge) => sum + (edge.share ?? 0), 0);
      if (explicitTotal > 1 + 1e-9) {
        throw new Error(
          `Edges from "${fromId}" assign ${Math.round(explicitTotal * 100)}% of output ` +
            `${outputIndex}; a fan-out cannot assign more than 100%.`,
        );
      }
      const implicit = siblings.filter((edge) => edge.share == null);
      const implicitShare = implicit.length > 0 ? Math.max(0, 1 - explicitTotal) / implicit.length : 0;
      for (const edge of siblings) {
        allocations.set(edge.id, {
          outputIndex,
          share: edge.share ?? implicitShare,
        });
      }
    }
  }
  return allocations;
}

/** Split a rollup across outputs by per-nutrient fractions. */
function splitRollup(
  source: Rollup,
  fractions: Partial<Record<NutrientCode, number[]>>,
  outputCount: number,
  splitSources: SplitSource[],
): Rollup[] {
  const out: Rollup[] = [];
  for (let i = 0; i < outputCount; i++) {
    const totals = {} as Record<NutrientCode, number | null>;
    const coverage = {} as Rollup["coverage"];
    const status = {} as Rollup["status"];
    // An unexplained partition is an estimate, so a known upstream value
    // becomes estimated once a split decides how much of it ends up here.
    const estimatedSplit = splitSources[i] === "estimated";
    for (const code of NUTRIENT_CODES) {
      const frac = fractions[code]?.[i] ?? 0;
      const value = source.totals[code];
      totals[code] = value == null ? null : value * frac;
      status[code] =
        estimatedSplit && source.status[code] === "known" ? "estimated" : source.status[code];
      coverage[code] = source.coverage[code]
        ? { ...source.coverage[code] }
        : { total: 0, known: 0 };
    }
    out.push({ totals, status, coverage });
  }
  return out;
}

export function computeGraph(
  graph: Graph,
  resolveProfile: (foodId: string) => NutrientProfile,
  options: ComputeOptions = {},
): GraphResult {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, string[]>();
  const incomingEdges = new Map<string, GraphEdge[]>();
  for (const node of graph.nodes) {
    incoming.set(node.id, []);
    incomingEdges.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (!byId.has(edge.from)) throw new Error(`Edge from unknown node: ${edge.from}`);
    if (!byId.has(edge.to)) throw new Error(`Edge to unknown node: ${edge.to}`);
    incoming.get(edge.to)!.push(edge.from);
    incomingEdges.get(edge.to)!.push(edge);
  }
  const edgeAllocations = resolveEdgeAllocations(graph, byId);

  // Topological sort (Kahn), with a cycle message
  const indegree = new Map<string, number>();
  for (const [id, preds] of incoming) indegree.set(id, preds.length);
  const queue = graph.nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order: string[] = [];
  const remaining = new Map(indegree);
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const edge of graph.edges) {
      if (edge.from !== id) continue;
      const next = (remaining.get(edge.to) ?? 1) - 1;
      remaining.set(edge.to, next);
      if (next === 0) queue.push(edge.to);
    }
  }
  if (order.length !== graph.nodes.length) {
    const cyclic = graph.nodes.map((n) => n.id).filter((id) => !order.includes(id));
    throw new Error(`Recipe graph has a cycle: ${cyclic.join(" → ")}`);
  }

  const nodeOutputs = new Map<string, Rollup[]>();
  const gramsOut = new Map<string, number[]>();
  const perNode = new Map<string, ComputedProcessNode>();
  let anyMeasuredOutput = false;
  let anyMeasuredTerminal = false;

  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const list = outgoing.get(edge.from) ?? [];
    list.push(edge);
    outgoing.set(edge.from, list);
  }

  for (const id of order) {
    const node = byId.get(id)!;

    if (node.type === "food") {
      const profile = resolveProfile(node.foodId);
      const result = rollup([{ label: node.foodId, profile, grams: node.grams }]);
      nodeOutputs.set(id, [result]);
      gramsOut.set(id, [node.grams]);
      continue;
    }

    // ---- process node ----
    const inputEntries: {
      from: string;
      grams: number;
      profile: Rollup;
      share: number;
      fromOutput: number;
    }[] = [];
    for (const edge of incomingEdges.get(id) ?? []) {
      const predId = edge.from;
      const allocation = edgeAllocations.get(edge.id)!;
      const outputs = nodeOutputs.get(predId)!;
      const grams = gramsOut.get(predId)!;
      const outputRollup = outputs[allocation.outputIndex];
      if (!outputRollup) throw new Error(`Edge "${edge.id}" points to a missing output.`);
      inputEntries.push({
        from: predId,
        grams: (grams[allocation.outputIndex] ?? 0) * allocation.share,
        profile: allocation.share === 1 ? outputRollup : scaleRollup(outputRollup, allocation.share),
        share: allocation.share,
        fromOutput: allocation.outputIndex,
      });
    }
    const inputs = inputEntries.map((entry) => ({ profile: entry.profile, grams: entry.grams }));
    const inputGrams = inputs.reduce((sum, entry) => sum + entry.grams, 0);

    const before = combine(inputs.map((entry) => entry.profile));

    // Factors: node overrides first, then the table, then LLM estimates
    const factors: AppliedFactor[] = [];
    const totals = { ...before.totals };
    const status = { ...before.status };
    const coverage = { ...before.coverage };
    for (const code of NUTRIENT_CODES) {
      const override = node.factorOverrides?.[code];
      const estimate = node.factorEstimates?.[code];
      const tableHit = tableLookup(options.factorTable, node.operation, node.qualifier ?? null, code);

      let factor: number | null = null;
      let source: AppliedFactor["source"] | null = null;
      let detailSource: string | undefined;
      if (override != null) {
        factor = override;
        source = "override";
      } else if (tableHit) {
        factor = tableHit.factor;
        source = "table";
        detailSource = tableHit.source;
      } else if (estimate != null) {
        factor = estimate;
        source = "estimated";
      }

      if (factor == null || source == null) continue;
      // An unedited table/estimate row of 1 changes nothing and is just noise.
      // An override of 1 is different: it deliberately suppresses the table,
      // so the saved snapshot must be able to say who made that decision.
      if (factor === 1 && source !== "override") continue;
      factors.push({
        nutrient: code,
        factor,
        source,
        ...(detailSource ? { detailSource } : {}),
        ...(source === "override" && factor === 1 ? { noChange: true } : {}),
        ...(source === "estimated" && node.factorExplanations?.[code]
          ? { explanation: node.factorExplanations[code] }
          : {}),
      });
      if (factor === 1) continue;
      if (totals[code] != null) totals[code] = totals[code]! * factor;
      if (source === "estimated" && status[code] === "known") status[code] = "estimated";
    }

    const effective: Rollup = { totals, status, coverage };
    const unknownNutrients = NUTRIENT_CODES.filter((code) => before.totals[code] == null);

    // ---- split into outputs ----
    const outputCount = node.outputs.length;
    const splitSources: SplitSource[] = node.outputs.map(
      (output) => output.splitSource ?? (outputCount > 1 ? "estimated" : "declared"),
    );
    const splitExplanations = node.outputs.map((output) => output.splitExplanation ?? null);
    const fractions: Partial<Record<NutrientCode, number[]>> = {};
    const lostFractions: Partial<Record<NutrientCode, number>> = {};
    for (const code of NUTRIENT_CODES) {
      if (outputCount <= 1) {
        fractions[code] = [1];
        continue;
      }
      const declared = node.outputs.map((o) => o.split[code] ?? 0);
      const sum = declared.reduce((a, b) => a + b, 0);
      if (sum > 1 + 1e-9) {
        throw new Error(
          `Step "${node.name}" assigns ${Math.round(sum * 100)}% of ${code} across outputs; ` +
            "a split cannot assign more than 100% of a nutrient.",
        );
      }
      // Declared weights are authoritative. A sum below 1 is an explicit
      // loss, not a hint to renormalise the cook's numbers.
      fractions[code] = [...declared];
      const lost = 1 - sum;
      // Only report a loss where there was an upstream value to lose. Unknown
      // nutrients stay unknown; they do not gain a meaningless 100% loss badge.
      if (lost > 1e-9 && effective.totals[code] != null) lostFractions[code] = lost;
    }
    const after = splitRollup(effective, fractions, outputCount, splitSources);

    // ---- mass per output ----
    const masses = node.outputs.map((_, index) => {
      const measured = node.measuredOutputs?.[index];
      if (measured != null && Number.isFinite(measured) && measured > 0) {
        anyMeasuredOutput = true;
        return measured;
      }
      // No measurement: split the input mass by the declared nutrient
      // fractions, falling back to an even split.
      const share = averageDeclaredShare(node, index);
      return inputGrams * share;
    });

    perNode.set(id, {
      id,
      name: node.name,
      operation: node.operation,
      qualifier: node.qualifier ?? null,
      before,
      after,
      factors,
      estimateExplanation: node.estimateExplanation ?? null,
      unknownNutrients,
      masses,
      splitSources,
      splitExplanations,
      lostFractions,
      inputGrams,
      inputEdges: inputEntries.map((entry) => ({
        from: entry.from,
        grams: entry.grams,
        share: entry.share,
        fromOutput: entry.fromOutput,
      })),
    });
    nodeOutputs.set(id, after);
    gramsOut.set(id, masses);
  }

  const consumedRolls: Rollup[] = [];
  const discardedRolls: Rollup[] = [];
  let consumedGrams = 0;
  let discardedGrams = 0;

  const pushTerminal = (nodeId: string) => {
    const outputs = nodeOutputs.get(nodeId)!;
    const grams = gramsOut.get(nodeId)!;
    const node = byId.get(nodeId)!;
    if (node.type === "food") {
      consumedRolls.push(outputs[0]);
      consumedGrams += grams[0];
      return;
    }
    node.outputs.forEach((output, index) => {
      const measured = node.measuredOutputs?.[index];
      if (
        output.tag === "consumed" &&
        measured != null &&
        Number.isFinite(measured) &&
        measured > 0
      ) {
        anyMeasuredTerminal = true;
      }
      if (output.tag === "consumed") {
        consumedRolls.push(outputs[index]);
        consumedGrams += grams[index];
      } else {
        discardedRolls.push(outputs[index]);
        discardedGrams += grams[index];
      }
    });
  };
  for (const node of graph.nodes) {
    if ((outgoing.get(node.id) ?? []).length === 0) pushTerminal(node.id);
  }

  // A measured intermediate mass is disclosed as `partial`, never as a
  // measured dish: only a terminal consumed output supports per-100 g.
  const yieldBasis = anyMeasuredTerminal ? "measured" : anyMeasuredOutput ? "partial" : "none";

  return {
    perNode,
    consumed: combine(consumedRolls),
    consumedGrams,
    discarded: combine(discardedRolls),
    discardedGrams,
    inputGrams: graph.nodes
      .filter((n): n is GraphFoodNode => n.type === "food")
      .reduce((sum, n) => sum + n.grams, 0),
    yieldBasis,
  };
}

/** Average of the declared nutrient-share fractions for one output. */
function averageDeclaredShare(node: GraphProcessNode, index: number): number {
  const codes = NUTRIENT_CODES;
  const shares = codes.map((code) => {
    const declared = node.outputs.map((o) => o.split[code] ?? 0);
    const sum = declared.reduce((a, b) => a + b, 0);
    if (sum <= 0) return index === 0 ? 1 : 0;
    return declared[index] / sum;
  });
  const positive = shares.filter((s) => s > 0);
  if (positive.length === 0) return 1 / node.outputs.length;
  return positive.reduce((a, b) => a + b, 0) / positive.length;
}
