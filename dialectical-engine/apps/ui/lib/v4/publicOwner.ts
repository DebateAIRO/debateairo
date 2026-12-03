import { useEffect, useState } from "react";
import type { Answer, AnswerStory, ContractClient, PublicDebate, RunProjection } from "@debateai/contract";
import { contractClient } from "../api.js";
import { readDigRecords, readLastVisit } from "./accountMemory.js";
import { diffSnapshots, snapshotItems } from "./changes.js";
import { loadStory } from "./load.js";
import { buildV4Map } from "./mapModel.js";
import { readyNewsOf } from "./readyMoment.js";
import type { SeenSnapshot, V4Change, V4Map } from "./types.js";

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
  const [own, setOwn] = useState<Readonly<{ publicRef: string; runId: string | null }> | null>(null);
  useEffect(() => {
    if (signedIn !== true) return undefined;
    let active = true;
    void Promise.resolve().then(() => client.readOwnPublicDebate(publicRef)).then(
      (answer) => { if (active) setOwn({ publicRef, runId: answer.run_id }); },
      () => { if (active) setOwn({ publicRef, runId: null }); }
    );
    return () => {
      active = false;
    };
  }, [publicRef, signedIn, client]);
  return signedIn === true && own !== null && own.publicRef === publicRef ? own.runId : null;
}

/** A dig's run states that mean it has not finished yet. */
const UNFINISHED: ReadonlySet<RunProjection["state"]> = new Set(["QUEUED", "WAITING", "CLAIMED", "RUNNING", "HOLDING"]);
/** The newest digs whose state is read (an older one has long finished). */
const DIGS_READ = 6;
/** While a dig of the owner's runs, its state is read again this often. */
export const OWNER_DIGS_REREAD_MS = 20_000;

export type OwnerDigCounts = Readonly<{ running: number; paused: number }>;

type DigStateClient = Pick<ContractClient, "readDigLinks" | "recordDigLink" | "readRun">;

/** How many of the owner's newest digs of this debate are still running, and how many wait at the month's pause. */
export async function readOwnerDigCounts(runId: string, client: DigStateClient = contractClient): Promise<OwnerDigCounts> {
  const records = await readDigRecords(runId, client);
  const newest = records.children.slice(-DIGS_READ);
  const runs = await Promise.all(newest.map((child) => client.readRun(child.child_run_id).catch(() => null)));
  let running = 0;
  let paused = 0;
  for (const run of runs) {
    if (run === null || !UNFINISHED.has(run.state)) continue;
    if (run.month_pause !== undefined) paused += 1;
    else running += 1;
  }
  return { running, paused };
}

/** The owner's digs of this debate that have not finished, read now and again while any has not; null for no owner. */
export function useOwnerDigCounts(runId: string | null, client?: DigStateClient): OwnerDigCounts | null {
  const [counts, setCounts] = useState<Readonly<{ runId: string; counts: OwnerDigCounts }> | null>(null);
  useEffect(() => {
    if (runId === null) return undefined;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        timer = setTimeout(read, OWNER_DIGS_REREAD_MS);
        return;
      }
      void readOwnerDigCounts(runId, client).then((next) => {
        if (!active) return;
        setCounts({ runId, counts: next });
        if (next.running + next.paused > 0) timer = setTimeout(read, OWNER_DIGS_REREAD_MS);
      }, () => undefined);
    };
    read();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [runId, client]);
  return runId !== null && counts !== null && counts.runId === runId ? counts.counts : null;
}

export type OwnerVisitNews = Readonly<{ map: V4Map; fresh: readonly V4Change[] }>;

type VisitClient = Readonly<{
  readLastVisit: (runId: string) => Promise<SeenSnapshot | null>;
  readRunAnswer: (runId: string) => Promise<Answer>;
  /** The answer's story, which names an older debate's paths (a failed read reads as unavailable, never throws). */
  readStory: (answer: Answer) => Promise<AnswerStory>;
}>;

const VISIT_CLIENT: VisitClient = {
  readLastVisit: (runId) => readLastVisit(runId),
  readRunAnswer: (runId) => contractClient.readRunAnswer(runId),
  readStory: (answer) => loadStory(answer.answer_id, contractClient, answer.answer_version)
};

/**
 * What the owner's digs did since their last visit, as their own page tells it: the paths a dig rewrote since the visit the account kept,
 * from the owner's own answer. This page only reads that visit; the owner's own page keeps saving it, so the news stays until they see
 * it there. Null while the reads have not answered, or when either fails.
 */
export async function readOwnerVisitNews(runId: string, client: VisitClient = VISIT_CLIENT): Promise<OwnerVisitNews> {
  const [visit, answer] = await Promise.all([client.readLastVisit(runId), client.readRunAnswer(runId)]);
  // A dig writes no story; an older debate's paths are its story's.
  const story = answer.dig !== undefined ? null : await client.readStory(answer);
  const map = buildV4Map({ runId, answer, story, storyGaveUp: true });
  if (visit === null) return { map, fresh: [] };
  // A dig's rewrite is the one news a dig leaves on the answer itself; the rest of the page's items are this page's own.
  const now = Object.fromEntries(Object.entries(snapshotItems(map, [])).filter(([id]) => id.startsWith("dig:")));
  const before = Object.fromEntries(Object.entries(visit.items).filter(([id]) => id.startsWith("dig:")));
  return { map, fresh: readyNewsOf(diffSnapshots({ at: visit.at, items: before }, now)) };
}

export function useOwnerVisitNews(runId: string | null, client?: VisitClient): OwnerVisitNews | null {
  const [news, setNews] = useState<Readonly<{ runId: string; news: OwnerVisitNews }> | null>(null);
  useEffect(() => {
    if (runId === null) return undefined;
    let active = true;
    void readOwnerVisitNews(runId, client).then((next) => { if (active) setNews({ runId, news: next }); }, () => undefined);
    return () => {
      active = false;
    };
  }, [runId, client]);
  return runId !== null && news !== null && news.runId === runId ? news.news : null;
}

/**
 * The owner's own debate as its public page shows it (the byline, the upvote count, "changed after review"), so their own address draws the
 * same head as the public one; null while it is read, when it is not public, or when the read fails.
 */
export function usePublicCopy(publicRef: string | null, client: Pick<ContractClient, "readPublicDebate"> = contractClient): PublicDebate | null {
  const [copy, setCopy] = useState<Readonly<{ publicRef: string; debate: PublicDebate | null }> | null>(null);
  useEffect(() => {
    if (publicRef === null) return undefined;
    let active = true;
    void Promise.resolve().then(() => client.readPublicDebate(publicRef)).then(
      (debate) => { if (active) setCopy({ publicRef, debate }); },
      () => { if (active) setCopy({ publicRef, debate: null }); }
    );
    return () => {
      active = false;
    };
  }, [publicRef, client]);
  return publicRef !== null && copy !== null && copy.publicRef === publicRef ? copy.debate : null;
}
