import type { ContractClient, DigLinks, InvestigationReports, RunProjection, RunVisibility } from "@debateai/contract";
import { loadDigView } from "./load.js";
import type { RunShareRead } from "./money.js";
import type { DigView } from "./types.js";

/*
 * The map page's first reads, made on the page's server beside the debate's own read (app/debates/[id]/page.tsx).
 *
 * The browser asks for each of these once the map is drawn, one answer after another, and each answer used to add a part above the
 * map after the first paint: the owner's lines (the visibility read), the line about what the debate used (the run read's share), the
 * report's older line and the box "Some paths changed since your report" (the investigation read), and the digs with their states (the
 * dig records, then each dig's own read), which also decide which cards the map shows. A person who reloads with the map on screen saw
 * the map step down four times. Read here, they are in the page the server sends, so the first paint has the page's final arrangement.
 *
 * They are extras, as the totals line is: each is given `waitMs` and no longer, the debate is never held for one, and a read that fails
 * or comes late is simply absent, so the page asks for it in the browser as before. The browser makes its own reads either way and what
 * they answer takes the place of these. A plain module (no "use client"): the server page calls it, the page's component reads its type.
 */

/** One dig as its own read says it, without the link the page builds for itself. */
export type FirstDigView = Omit<DigView, "link">;

export type V4FirstReads = Readonly<{
  /** The debate these were read for. */
  runId: string;
  /** The visibility read (GET /v1/runs/{id}/visibility) as it answered; absent: not read in time. */
  visibility?: RunVisibility;
  /** What the run read says the debate used of its owner's month; absent: not read in time. */
  share?: RunShareRead & Readonly<{ final: boolean }>;
  /** The investigation read (the report's versions); absent: not read in time. */
  investigation?: InvestigationReports;
  /** The dig records, and each recorded dig's own read by its run id (a dig whose read failed or came late is left out). */
  digs?: Readonly<{ records: DigLinks; views: Readonly<Record<string, FirstDigView>> }>;
}>;

type FirstReadsClient = Pick<ContractClient, "readRun" | "readRunAnswer" | "readAnswerStory" | "readRunVisibility" | "readInvestigation" | "readDigLinks">;

/** The run read's share, in the shape the page's own read of it has (lib/v4/money.ts readRunShare). */
function shareOf(run: RunProjection): RunShareRead & Readonly<{ final: boolean }> {
  return { basisPoints: run.quota_share_basis_points ?? null, ownWorkBasisPoints: run.quota_own_work_basis_points ?? null,
    expected: run.quota_expected ?? null, final: run.state === "SETTLED" || run.state === "FAILED" };
}

/** The recorded digs' own reads, side by side. A dig's read needs only its run id; the page builds the link it shows. */
async function digViewsOf(records: DigLinks, client: FirstReadsClient): Promise<Readonly<Record<string, FirstDigView>>> {
  const read = await Promise.all(records.children.map(async (record): Promise<readonly [string, FirstDigView] | null> => {
    try {
      const { link: _link, ...view } = await loadDigView({
        parentRunId: record.parent_run_id, childRunId: record.child_run_id, openQuestionIds: record.places, questions: [],
        mode: record.mode, startedAt: record.created_at
      }, client);
      return [record.child_run_id, view];
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(read.filter((entry): entry is readonly [string, FirstDigView] => entry !== null));
}

/**
 * Reads them all side by side and answers after `waitMs` at the latest, with what has answered by then. Never throws: nothing here
 * can fail the page.
 */
export async function readV4FirstReads(runId: string, client: FirstReadsClient, waitMs: number): Promise<V4FirstReads> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), waitMs); });
  const inTime = <T>(read: () => Promise<T>): Promise<T | undefined> =>
    Promise.race([Promise.resolve().then(read).then((value) => value, () => undefined), late]);
  try {
    const [visibility, share, investigation, digs] = await Promise.all([
      inTime(() => client.readRunVisibility(runId)),
      inTime(async () => shareOf(await client.readRun(runId))),
      inTime(() => client.readInvestigation(runId)),
      inTime(async () => {
        const records = await client.readDigLinks(runId);
        return { records, views: await digViewsOf(records, client) };
      })
    ]);
    return {
      runId,
      ...(visibility === undefined ? {} : { visibility }),
      ...(share === undefined ? {} : { share }),
      ...(investigation === undefined ? {} : { investigation }),
      ...(digs === undefined ? {} : { digs })
    };
  } finally {
    clearTimeout(timer);
  }
}
