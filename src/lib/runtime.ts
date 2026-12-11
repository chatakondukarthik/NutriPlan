/**
 * Runtime probes that are safe to import from a client module.
 *
 * Everything goes through `globalThis` rather than a bare `process.env`
 * reference: in a browser `process` is absent and the optional chains yield
 * undefined. The bundle-boundary test uses this convention to keep direct
 * environment reads out of client-reachable modules.
 */
export const runningTests = globalThis.process?.env?.NODE_ENV === "test";

/** True while `next build` is prerendering, in Node only. */
export const nextBuildPhase =
  globalThis.process?.env?.NEXT_PHASE === "phase-production-build";

export function nodeEnv(name: string): string | undefined {
  return globalThis.process?.env?.[name];
}
