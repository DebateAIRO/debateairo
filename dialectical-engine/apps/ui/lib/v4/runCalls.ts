import { useEffect, useState } from "react";
import { CALL_KINDS, type CallCount, type ContractClient, type RunCalls, type RunTotals } from "@debateai/contract";
import { contractClient } from "../api.js";

/*
 * The owner's read of how many AI calls a debate or a dig made (GET /v1/runs/{id}/calls). Read once per debate per visit
 * and shared by all its paths, and only once the debate is done, since the count still grows while it runs. A read that
 * fails shows no calls line: the picture is extra, never in the way.
 */

type CallsClient = Pick<ContractClient, "readRunCalls">;

const reads = new Map<string, Promise<RunCalls | null>>();

/** The debate's calls, read once per visit; null when they cannot be read. */
export function readRunCallsOnce(runId: string, client: CallsClient = contractClient): Promise<RunCalls | null> {
  const known = reads.get(runId);
  if (known !== undefined) return known;
  const read = Promise.resolve().then(() => client.readRunCalls(runId)).catch(() => null);
  reads.set(runId, read);
  return read;
}

/** Forgets every read (tests). */
export function forgetRunCalls(): void {
  reads.clear();
}

/** The debate's calls once `ready` (the debate or dig is done); null before, while reading, or when unread. */
export function useRunCalls(runId: string | null, ready: boolean): RunCalls | null {
  const [calls, setCalls] = useState<Readonly<{ runId: string; calls: RunCalls | null }> | null>(null);
  useEffect(() => {
    if (runId === null || !ready) return;
    let live = true;
    void readRunCallsOnce(runId).then((read) => { if (live) setCalls({ runId, calls: read }); });
    return () => { live = false; };
  }, [runId, ready]);
  return calls !== null && calls.runId === runId ? calls.calls : null;
}

/** One path's counts (b1, b2…), or none. */
export function pathCallCounts(calls: Pick<RunCalls, "paths"> | null | undefined, pathId: string): readonly CallCount[] | null {
  return calls?.paths.find((path) => path.path_id === pathId)?.counts ?? null;
}

/** Counts added up by kind, kinds in their order: a dig's paths and its whole-dig calls make one picture. */
export function mergedCallCounts(lists: readonly (readonly CallCount[])[]): readonly CallCount[] {
  return CALL_KINDS.flatMap((kind) => {
    const of = lists.flatMap((list) => list.filter((one) => one.kind === kind));
    if (of.length === 0) return [];
    const calls = of.reduce((sum, one) => sum + one.calls, 0);
    const retries = of.reduce((sum, one) => sum + one.retries, 0);
    return calls + retries === 0 ? [] : [{ kind, calls, retries }];
  });
}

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

/** All of a dig's calls, its paths' and its own, as one list. */
export function digCallCounts(calls: RunCalls | null): readonly CallCount[] | null {
  return calls === null ? null : mergedCallCounts([...calls.paths.map((path) => path.counts), calls.whole]);
}
