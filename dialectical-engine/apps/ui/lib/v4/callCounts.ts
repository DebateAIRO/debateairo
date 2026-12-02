import type { CallCount, RunCalls, RunTotals } from "@debateai/contract";

/*
 * Pure counts over a debate's AI calls, with no React: the page's hooks (./runCalls.ts) and the public report's PDF route both read them.
 */

/** Every call and retry. */
export function callsTotal(counts: readonly CallCount[]): number {
  return counts.reduce((sum, one) => sum + one.calls + one.retries, 0);
}

/**
 * The AI calls of a shared debate's paths when the debate looked nothing up on the web: no path made a web call, no point
 * rests on a looked-up page (a Free debate; Free never searches) and, when the copy carries its totals, neither the debate
 * nor its digs sent a search or read a page. null when the debate carries no counts, or when anything was looked up.
 */
export function callsWithoutWeb(
  calls: Readonly<{ paths: RunCalls["paths"]; totals?: RunTotals | undefined }> | null | undefined,
  points: readonly Readonly<{ sources?: readonly unknown[] }>[]
): number | null {
  if (calls === null || calls === undefined) return null;
  if (calls.totals !== undefined && (calls.totals.searches > 0 || calls.totals.pages > 0)) return null;
  if (calls.paths.some((path) => path.counts.some((one) => one.kind === "WEB"))) return null;
  if (points.some((point) => (point.sources?.length ?? 0) > 0)) return null;
  const total = calls.paths.reduce((sum, path) => sum + callsTotal(path.counts), 0);
  return total > 0 ? total : null;
}
