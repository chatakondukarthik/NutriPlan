/**
 * Display-safe normalization for free text that may have crossed a JSON or
 * prompt boundary. Models sometimes return the two characters `\` + `n`
 * instead of a real line break; in a textarea or a `whitespace-pre-wrap` block
 * that reads as one continuation line. Keep the text, but make the intended
 * line break real.
 */
export function normalizeInstructions(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n");
}

export type InstructionBlock = {
  /** The model's own step number, when it wrote one. */
  number: string | null;
  text: string;
};

/**
 * Split saved instructions into readable blocks.
 *
 * Models are inconsistent: one returns `1. …\n2. …`, the next returns the same
 * steps as one run-on paragraph. Rendering the raw string makes the second one
 * unreadable, so the display layer splits on step markers without rewriting
 * the stored text. Decimals such as `1.5 tsp` are not markers because a marker
 * must be followed by whitespace.
 */
export function splitInstructionBlocks(value: unknown): InstructionBlock[] {
  const text = normalizeInstructions(value);
  if (!text.trim()) return [];

  const matches = [...text.matchAll(/(?<!\S)(\d{1,2})\.\s+/g)];
  if (matches.length === 0) return [{ number: null, text }];

  const blocks: InstructionBlock[] = [];
  const lead = text.slice(0, matches[0].index ?? 0).trim();
  if (lead) blocks.push({ number: null, text: lead });

  matches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? text.length) : text.length;
    const body = text.slice(start, end).trim();
    if (body) blocks.push({ number: match[1], text: body });
  });

  return blocks;
}
