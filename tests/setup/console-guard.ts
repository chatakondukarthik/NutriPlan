import { afterAll, afterEach } from "vitest";

/**
 * Make unexpected console output and Node process warnings fail the test.
 *
 * A green suite used to print jsdom navigation errors, Motion notices and
 * Node `ExperimentalWarning`s on stderr while every test still passed. These
 * channels are assertions now:
 *
 * - Any call to `console.log`, `console.info`, `console.warn` or
 *   `console.error` fails the test that produced it unless the test explicitly
 *   replaces that method with a spy (preferably asserting what was logged).
 * - Any Node process warning fails the next test check (or the file's final
 *   check) with its name and message.
 *
 * Keep the allowlist below to exact, justified library messages rather than
 * patterns that could hide a real failure.
 */

const METHODS = ["log", "info", "warn", "error"] as const;
type Method = (typeof METHODS)[number];

type MutableConsole = Record<Method, (...args: unknown[]) => void>;

const mutableConsole = console as unknown as MutableConsole;
const original = Object.fromEntries(METHODS.map((method) => [method, console[method]])) as MutableConsole;

interface Captured {
  channel: Method | "process.warning";
  text: string;
}

const captured: Captured[] = [];

function formatArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return arg.stack ?? arg.message;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

function formatArgs(args: unknown[]): string {
  return args.map(formatArg).join(" ");
}

const EXPECTED_WARNINGS = [
  // Motion emits this dev-only notice whenever MotionConfig is set to
  // reducedMotion="always", which is exactly the Motion-off behaviour these
  // component tests assert. Any other warning text still fails.
  "You have Reduced Motion enabled on your device. Animations may not appear as expected.",
] as const;

function isExpected(entry: Captured): boolean {
  return (
    entry.channel === "warn" &&
    EXPECTED_WARNINGS.some((message) => entry.text.startsWith(message))
  );
}

function checkCaptured(): void {
  const entries = captured.splice(0);
  const unexpected = entries.filter((entry) => !isExpected(entry));
  if (unexpected.length === 0) return;

  const lines = unexpected.map((entry) => `  [${entry.channel}] ${entry.text}`).join("\n");
  throw new Error(`Unexpected console/process output during the test:\n${lines}`);
}

for (const method of METHODS) {
  mutableConsole[method] = (...args: unknown[]) => {
    captured.push({ channel: method, text: formatArgs(args) });
  };
}

function onWarning(warning: Error): void {
  captured.push({
    channel: "process.warning",
    text: `${warning.name}: ${warning.message}`,
  });
}

process.on("warning", onWarning);

// Node delivers process warnings on the next turn, so give them a turn before
// checking; otherwise a warning could be blamed on the following test.
function flushWarnings(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

afterEach(async () => {
  await flushWarnings();
  checkCaptured();
});

afterAll(async () => {
  await flushWarnings();
  try {
    checkCaptured();
  } finally {
    process.off("warning", onWarning);
    for (const method of METHODS) mutableConsole[method] = original[method];
  }
});
