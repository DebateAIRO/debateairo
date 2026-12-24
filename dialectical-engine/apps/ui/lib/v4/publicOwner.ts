import { useEffect, useRef, useState } from "react";
import type { Answer, AnswerContribution, AnswerStory, ContractClient, DigLinks, OwnPublicDebate, PublicDebate, RunProjection } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { readDigRecords, readLastVisit } from "./accountMemory.js";
import { diffSnapshots, snapshotItems } from "./changes.js";
import { loadStory } from "./load.js";
import { buildV4Map, rewriteByDig } from "./mapModel.js";
import { useQuotaRefresh } from "./quotaPulse.js";
import { withDigCompanies } from "./sameCompanyDig.js";
import { pathResults, readyNewsOf, type PathResult } from "./readyMoment.js";
import { oneCompanyMap } from "./trust.js";
import type { SeenSnapshot, V4Change, V4Map, V4Path } from "./types.js";

/*
 * A public debate's page, opened by its owner: the reads that give them the controls their own page has. Each read is the owner's own
 * (the session's), never part of the public read, whose body is the same for every reader. Nothing is kept in the browser.
 */

/**
 * Which of the signed-in person's debates this public page is (its run id), or null: not signed in, not theirs, not known yet, or a read
 * that failed. The server answers the same for a page that does not exist and a page someone else owns.
 */
export function usePublicOwner(publicRef: string, signedIn: boolean | null,
  client: Pick<ContractClient, "readOwnPublicDebate"> = contractClient): string | null {
  return usePublicOwnRead(publicRef, signedIn, client).runId;
}

/** The person's own reports on a public page that its check kept off it (migration 0206), from the same read; none when there are none. */
export type OwnKeptOffReports = readonly NonNullable<OwnPublicDebate["kept_off_reports"]>[number][];
/** The person's own reports on a public page still late (migration 0242), from the same read; none when there are none. */
export type OwnLateReports = readonly NonNullable<OwnPublicDebate["late_reports"]>[number][];

/**
 * The signed-in person's own read of a public page, once: which of their debates it is (null: not theirs, or not known) and their reports
 * its check kept off it (migration 0206). Nothing is read for a visitor who is not signed in; a read that fails says neither.
 */
export function usePublicOwnRead(publicRef: string, signedIn: boolean | null,
  client: Pick<ContractClient, "readOwnPublicDebate"> = contractClient)
  : Readonly<{ runId: string | null; keptOffReports: OwnKeptOffReports; lateReports: OwnLateReports }> {
  const [own, setOwn] = useState<Readonly<{ publicRef: string; runId: string | null; keptOffReports: OwnKeptOffReports; lateReports: OwnLateReports }> | null>(null);
  useEffect(() => {
    if (signedIn !== true) {
      // The next person signed in is not shown what was read for this one.
      setOwn(null);
      return undefined;
    }
    let active = true;
    void Promise.resolve().then(() => client.readOwnPublicDebate(publicRef)).then(
      (answer) => { if (active) setOwn({ publicRef, runId: answer.run_id, keptOffReports: answer.kept_off_reports ?? [], lateReports: answer.late_reports ?? [] }); },
      () => { if (active) setOwn({ publicRef, runId: null, keptOffReports: [], lateReports: [] }); }
    );
    return () => {
      active = false;
    };
  }, [publicRef, signedIn, client]);
  return signedIn === true && own !== null && own.publicRef === publicRef ? own : NO_OWN_READ;
}
const NO_OWN_READ: Readonly<{ runId: null; keptOffReports: OwnKeptOffReports; lateReports: OwnLateReports }> = Object.freeze({ runId: null,
  keptOffReports: Object.freeze([]), lateReports: Object.freeze([]) });

/** A dig's run states that mean it has not finished yet. */
const UNFINISHED: ReadonlySet<RunProjection["state"]> = new Set(["QUEUED", "WAITING", "CLAIMED", "RUNNING", "HOLDING"]);
/** While the page is open, the owner's digs are read again this often (a dig started elsewhere, one that finishes). */
export const OWNER_DIGS_REREAD_MS = 20_000;

export type OwnerDigCounts = Readonly<{ running: number; paused: number; waiting: number }>;

/** Where a dig's change of a path stands against this public page: on it, or one of a dig's standings that leave the page as it was. */
export type OwnerDigStanding = AnswerContribution["state"] | "NOT_ON_PAGE";

export type OwnerPublicNotes = Readonly<{
  map: V4Map;
  /** What the owner's digs did since their last visit, told as the owner's own page tells it, for a change this page shows or a dig that rewrote nothing. */
  shown: readonly V4Change[];
  /** A dig finished since the last visit whose change of a path this page does not show: the path's line and where the change stands. */
  elsewhere: readonly Readonly<{ digRunId: string; line: string; standing: OwnerDigStanding }>[];
  /** The paths a dig settled, for those whose newest change this page shows. */
  results: readonly PathResult[];
  counts: OwnerDigCounts;
}>;

type NotesClient = Readonly<{
  readLastVisit: (runId: string) => Promise<SeenSnapshot | null>;
  readRunAnswer: (runId: string) => Promise<Answer>;
  /** The answer's story, which names an older debate's paths (a failed read reads as unavailable, never throws). */
  readStory: (answer: Answer) => Promise<AnswerStory>;
  readDigLinks: (runId: string) => Promise<DigLinks>;
  readRun: (runId: string) => Promise<RunProjection>;
}>;

const NOTES_CLIENT: NotesClient = {
  readLastVisit: (runId) => readLastVisit(runId),
  readRunAnswer: (runId) => contractClient.readRunAnswer(runId),
  readStory: (answer) => loadStory(answer.answer_id, contractClient, answer.answer_version),
  readDigLinks: (runId) => readDigRecords(runId),
  readRun: (runId) => contractClient.readRun(runId)
};

/** A dig's word as the owner's page keeps it in a visit, from its run's state, for a dig whose change of a path the answer does not hold. */
function runWord(run: RunProjection | null): string {
  if (run === null || UNFINISHED.has(run.state)) return "RUNNING";
  return run.state === "FAILED" ? "FAILED" : "DONE";
}

/** Each of the owner's digs of this debate, oldest first, with its run (null: it could not be read). */
async function readDigRuns(runId: string, client: NotesClient): Promise<readonly Readonly<{ digRunId: string; run: RunProjection | null }>[]> {
  const links = await client.readDigLinks(runId);
  return Promise.all(links.children.map(async (child) => ({
    digRunId: child.child_run_id, run: await client.readRun(child.child_run_id).catch(() => null)
  })));
}

function countsOf(runs: readonly Readonly<{ run: RunProjection | null }>[]): OwnerDigCounts {
  let running = 0;
  let paused = 0;
  let waiting = 0;
  for (const { run } of runs) {
    if (run === null || !UNFINISHED.has(run.state)) continue;
    if (run.month_pause !== undefined) paused += 1;
    else if (run.waits_for_ais !== undefined) waiting += 1;
    else running += 1;
  }
  return { running, paused, waiting };
}

/**
 * Where a dig's change of a path stands against this page: its own standing when its answer says one (a dig whose change goes through the
 * page's check), else on the page when the page shows that path with the changed line, else not on the page.
 */
async function standingOf(digRunId: string, path: V4Path, line: string, debate: PublicDebate, client: NotesClient): Promise<OwnerDigStanding> {
  const own = await client.readRunAnswer(digRunId).then((answer) => answer.contribution?.state ?? null, () => null);
  if (own !== null) return own;
  const ref = path.positionRef ?? path.id;
  const shown = (debate.contributions ?? []).some((contribution) => contribution.position_ref === ref && contribution.line.trim() === line.trim());
  return shown ? "ON_THE_PAGE" : "NOT_ON_PAGE";
}

/**
 * What the owner's digs did, as this public page can tell it: the owner's own answer and dig records, their last visit (read here, never
 * saved: their own page keeps it), and the public page they are on. A dig whose change of a path the page does not show is named apart,
 * with where it stands; one that changed no path is told as their own page tells it.
 */
export async function readOwnerPublicNotes(runId: string, debate: PublicDebate, client: NotesClient = NOTES_CLIENT): Promise<OwnerPublicNotes> {
  const [visit, answer, runs] = await Promise.all([client.readLastVisit(runId), client.readRunAnswer(runId), readDigRuns(runId, client)]);
  // A dig writes no story; an older debate's paths are its story's.
  const story = answer.dig !== undefined ? null : await client.readStory(answer);
  // A dig one company's AIs wrote is told as on the owner's own page: its run says so.
  const built = withDigCompanies(buildV4Map({ runId, answer, story, storyGaveUp: true }),
    runs.filter(({ run }) => run?.one_company === true).map(({ digRunId }) => ({ run: digRunId, sameCompany: true })));
  const map = debate.one_company === true ? oneCompanyMap(built) : built;
  const now: Record<string, string> = Object.fromEntries(Object.entries(snapshotItems(map, [])).filter(([id]) => id.startsWith("dig:")));
  for (const { digRunId, run } of runs) if (!(`dig:${digRunId}` in now)) now[`dig:${digRunId}`] = runWord(run);
  const before = visit === null ? null : Object.fromEntries(Object.entries(visit.items).filter(([id]) => id.startsWith("dig:")));
  const fresh = before === null ? [] : readyNewsOf(diffSnapshots({ at: visit!.at, items: before }, now));
  // Every dig whose change this page may or may not show: the news, and the newest change of each settled path.
  const results = pathResults(map);
  const asked = new Map<string, Readonly<{ path: V4Path; line: string }>>();
  for (const change of fresh) {
    const digRunId = change.id.slice("dig:".length);
    const rewritten = rewriteByDig(map, digRunId);
    if (rewritten !== null && "text" in rewritten.rewrite) asked.set(digRunId, { path: rewritten.path, line: rewritten.rewrite.text.line });
  }
  for (const result of results) {
    const newest = (result.path.rewrites?.history ?? []).filter((rewrite) => "text" in rewrite).at(-1);
    if (newest !== undefined && "text" in newest) asked.set(newest.dig_run_id, { path: result.path, line: newest.text.line });
  }
  const standings = new Map(await Promise.all([...asked].map(async ([digRunId, { path, line }]) =>
    [digRunId, await standingOf(digRunId, path, line, debate, client)] as const)));
  const shown = fresh.filter((change) => {
    const standing = standings.get(change.id.slice("dig:".length));
    return standing === undefined || standing === "ON_THE_PAGE";
  });
  const elsewhere = fresh.flatMap((change) => {
    const digRunId = change.id.slice("dig:".length);
    const standing = standings.get(digRunId);
    const line = asked.get(digRunId)?.line;
    return standing === undefined || standing === "ON_THE_PAGE" || line === undefined ? [] : [{ digRunId, line, standing }];
  });
  const shownResults = results.filter((result) => {
    const newest = (result.path.rewrites?.history ?? []).filter((rewrite) => "text" in rewrite).at(-1);
    return newest !== undefined && standings.get(newest.dig_run_id) === "ON_THE_PAGE";
  });
  return { map, shown, elsewhere, results: shownResults, counts: countsOf(runs) };
}

/**
 * The owner's notes for their public page, read when it opens; again every OWNER_DIGS_REREAD_MS only while a dig of theirs waits or runs
 * (and the page is in view); otherwise only after a quota moment (a dig sent or finished) and when the tab comes back to the front. Null for
 * no owner, and while the first read has not answered; a later read that fails keeps what was shown.
 */
export function useOwnerPublicNotes(runId: string | null, debate: PublicDebate, client?: NotesClient): OwnerPublicNotes | null {
  const [notes, setNotes] = useState<Readonly<{ runId: string; notes: OwnerPublicNotes }> | null>(null);
  const [round, setRound] = useState(0);
  useQuotaRefresh(() => setRound((at) => at + 1), runId !== null);
  // The tab coming back to the front reads again (a dig may have started or finished elsewhere meanwhile).
  useEffect(() => {
    if (runId === null || typeof document === "undefined") return undefined;
    const onVisible = (): void => {
      if (document.visibilityState === "visible") setRound((at) => at + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [runId]);
  useEffect(() => {
    if (runId === null) return undefined;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      // A tab behind others reads nothing; coming back to the front reads again (the listener above).
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void readOwnerPublicNotes(runId, debate, client).then((next) => {
        if (!active) return;
        setNotes({ runId, notes: next });
        if (next.counts.running + next.counts.paused + next.counts.waiting > 0) timer = setTimeout(read, OWNER_DIGS_REREAD_MS);
      }, () => undefined);
    };
    read();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [runId, debate, client, round]);
  return runId !== null && notes !== null && notes.runId === runId ? notes.notes : null;
}

/**
 * The owner's own debate as its public page shows it (the byline, the upvote count, "changed after review"), so their own address draws the
 * same head as the public one. Undefined while it is read; null when the read fails (a page hidden for a review, the read limit, a lost
 * connection), so the head says the debate is public with what it knows; nothing is read for a debate that is not public. `readAgain`: another
 * value reads it again, with what it already shows staying until then. `onFailed`: hears why a read failed, since the API may have said
 * that the debate is hidden or not there (pageRedraw.ts goneChangeOf).
 */
export function usePublicCopy(publicRef: string | null, client: Pick<ContractClient, "readPublicDebate"> = contractClient, readAgain: unknown = null,
  onFailed?: (failure: unknown) => void): PublicDebate | null | undefined {
  const [copy, setCopy] = useState<Readonly<{ publicRef: string; debate: PublicDebate | null }> | null>(null);
  const failed = useRef(onFailed);
  useEffect(() => { failed.current = onFailed; });
  useEffect(() => {
    if (publicRef === null) return undefined;
    let active = true;
    void Promise.resolve().then(() => client.readPublicDebate(publicRef)).then(
      (debate) => { if (active) setCopy({ publicRef, debate }); },
      (failure: unknown) => {
        if (!active) return;
        setCopy({ publicRef, debate: null });
        failed.current?.(failure);
      }
    );
    return () => {
      active = false;
    };
  }, [publicRef, client, readAgain]);
  if (publicRef === null) return null;
  return copy !== null && copy.publicRef === publicRef ? copy.debate : undefined;
}
