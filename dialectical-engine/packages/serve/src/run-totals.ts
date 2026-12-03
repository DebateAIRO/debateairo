import type { Pool, PoolClient } from "pg";
import { RUN_TOTALS_LIMITS, RunTotalsSchema, type RunTotals } from "@debateai/contract";
import { PostgresInvestigationRunnerRepository, PostgresWebEvidenceRepository, type InvestigationRead } from "@debateai/db";
import { previewModelRowForRef } from "@debateai/providers";

/**
 * What went into a debate and the digs made on it, as one line (contract ./run-calls.ts `RunTotals`): how many different
 * AI makers took part, how many AI calls they made, how many web searches were sent, how many different pages were read,
 * and how many digs are counted in.
 *
 * Plain words:
 *  - The runs counted are the run asked and every dig below it in its investigation (the debate and its digs as one unit,
 *    0133). For a first debate that is the debate and all its digs; for a dig, the dig and the digs made on it. A run in
 *    no investigation (no dig was ever made on it) is counted alone.
 *  - A call is one try of a model call in the ledger, the same tries ./run-call-rows.ts counts, so a retry counts as one.
 *  - A try's maker (the company) is that of its provider ref's reviewed model row (packages/providers preview-models.ts);
 *    for a ref with no reviewed row, the maker its reply was recorded with (ledger.raw_artifact); for a ref with neither,
 *    the ref itself stands for one maker, so no try is ever left without one. Each web reading's maker counts too, since
 *    a reading reused from an earlier debate made no try here. Makers are compared in 0132's maker shape ("Z.AI" is
 *    `z.ai`), so the same company named two ways is one. Only the count of makers leaves this file, never a name.
 *  - A search counts when it was sent (FOUND, EMPTY or FAILED), not when it was held back (REFUSED). A page counts once
 *    when a reader read it (READ). A page is a row of one run's web step, so the same address read in two runs counts
 *    twice: the address is sealed and not opened for a count. The searches the run asked sent itself, not its digs, are
 *    also counted apart (`first_searches`), so a line can say that only the digs looked things up. A run that is itself a
 *    dig is no first debate: its totals leave that count out.
 * Every read goes through what the API's request login may read for the owner's own runs: the ledger under its row rule
 * (0130), and 0133's and 0132's run-keyed readers (0171), which answer as for nothing stored for a run that is not the
 * connection's.
 */

type Executor = Pick<Pool, "query"> | PoolClient;

/** What the count reads: the runs counted, each try's provider ref and recorded maker, and the runs' web rows. */
export type RunTotalsRows = Readonly<{
  runIds: readonly string[];
  tries: readonly Readonly<{ actorRef: string; maker: string | null }>[];
  /** Each search's outcome, and whether the first run counted sent it; `first` absent when not known. */
  searches: readonly Readonly<{ outcome: string; first?: boolean }>[];
  /** The first run counted is itself a dig (the run asked was dug from another): it is no first debate, so its own searches are not told apart. */
  firstIsDig?: boolean;
  readings: readonly Readonly<{ pageId: string; maker: string; outcome: string }>[];
}>;

/** The run and every member below it, the run first; a run in no investigation is alone. */
export function runAndDigsBelow(runId: string, members: InvestigationRead["members"]): readonly string[] {
  const id = runId.toLowerCase();
  const childrenOf = new Map<string, string[]>();
  for (const member of members) {
    if (member.parent_run_id === null) continue;
    const parent = member.parent_run_id.toLowerCase();
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), member.run_id.toLowerCase()]);
  }
  const seen = new Set<string>([id]);
  const order = [id];
  for (let at = 0; at < order.length; at += 1) {
    for (const child of childrenOf.get(order[at]!) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      order.push(child);
    }
  }
  return Object.freeze(order);
}

/** 0132's maker shape (lower case letters, digits, dots and dashes), the runner's webMakerSlug: "Z.AI" is `z.ai`. */
export function makerKey(maker: string): string {
  const slug = maker.toLowerCase().replace(/[^a-z0-9.-]+/gu, "-").replace(/^[^a-z0-9]+/u, "").slice(0, 40);
  return slug === "" ? "unknown" : slug;
}

const atMost = (value: number, max: number): number => Math.min(value, max);

/**
 * Every maker that made a try or a reading in the rows, each once in 0132's maker shape. For a count only: a caller that keeps
 * them (the public page's counts, apps/api public-tree.ts) keeps a digest of each, never the name.
 */
export function makerKeysOf(rows: Pick<RunTotalsRows, "tries" | "readings">): ReadonlySet<string> {
  const recorded = new Map<string, string>();
  for (const one of rows.tries) if (one.maker !== null && !recorded.has(one.actorRef)) recorded.set(one.actorRef, one.maker);
  const makers = new Set<string>();
  for (const one of rows.tries) {
    makers.add(makerKey(previewModelRowForRef(one.actorRef)?.maker ?? recorded.get(one.actorRef) ?? one.actorRef));
  }
  for (const reading of rows.readings) makers.add(makerKey(reading.maker));
  return makers;
}

/** The totals from the rows. Each count is held to the contract's limit, so a count past it never fails the read. */
export function runTotalsOf(rows: RunTotalsRows): RunTotals {
  const makers = makerKeysOf(rows);
  const pages = new Set(rows.readings.filter((reading) => reading.outcome === "READ").map((reading) => reading.pageId.toLowerCase()));
  const max = RUN_TOTALS_LIMITS.countMax;
  const sent = rows.searches.filter((search) => search.outcome !== "REFUSED");
  // The first debate's own searches: all of them when no dig is counted, else those marked as its own; not known when a search is unmarked,
  // and not told at all when the run counted first is a dig.
  const first = rows.firstIsDig === true ? undefined : rows.runIds.length <= 1 ? sent.length
    : sent.every((search) => search.first !== undefined) ? sent.filter((search) => search.first === true).length : undefined;
  return RunTotalsSchema.parse({
    ais: atMost(makers.size, RUN_TOTALS_LIMITS.aisMax),
    calls: atMost(rows.tries.length, max),
    searches: atMost(sent.length, max),
    pages: atMost(pages.size, max),
    digs: atMost(Math.max(rows.runIds.length - 1, 0), RUN_TOTALS_LIMITS.digsMax),
    ...(first === undefined ? {} : { first_searches: atMost(first, max) })
  });
}

/** The rows of the run asked and the digs below it. The caller has checked that the run is the reader's. */
export async function readRunTotalsRows(executor: Executor, runId: string): Promise<RunTotalsRows> {
  const investigation = await new PostgresInvestigationRunnerRepository(executor).ofRun(runId);
  const members = investigation?.members ?? [];
  const rows = await readRowsOfRuns(executor, runAndDigsBelow(runId, members));
  const isDig = members.some((member) => member.run_id.toLowerCase() === runId.toLowerCase() && member.parent_run_id !== null);
  return isDig ? Object.freeze({ ...rows, firstIsDig: true }) : rows;
}

/**
 * The rows of exactly these runs, the first counted as the debate and the rest as its digs. The caller has checked that it may
 * read every one of them (the owner's own, or the cross-account marker's login for a public page's sweep).
 */
export async function readRowsOfRuns(executor: Executor, runIds: readonly string[]): Promise<RunTotalsRows> {
  const web = new PostgresWebEvidenceRepository(executor);
  const [tries, ...evidence] = await Promise.all([
    executor.query<{ actor_ref: string; maker: string | null }>(
      `SELECT DISTINCT ON (entry.attempt_id) entry.actor_ref, artifact.maker
         FROM ledger.ledger_entry AS entry
         LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
        WHERE entry.run_id = ANY($1::uuid[]) AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL
          AND entry.call_site_key IS NOT NULL
          AND NOT evaluator.ledger_entry_is_authenticated_scope(entry.ledger_entry_id)
        ORDER BY entry.attempt_id, entry.sequence DESC`, [[...runIds]]),
    ...runIds.map((id) => web.read(id))
  ]);
  return Object.freeze({
    runIds,
    tries: Object.freeze(tries.rows.map((row) => Object.freeze({ actorRef: row.actor_ref, maker: row.maker }))),
    searches: Object.freeze(evidence.flatMap((one, at) => (one?.searches ?? []).map((search) => Object.freeze({ outcome: search.outcome, first: at === 0 })))),
    readings: Object.freeze(evidence.flatMap((one) => (one?.readings ?? []).map((reading) =>
      Object.freeze({ pageId: reading.page_id, maker: reading.maker, outcome: reading.outcome }))))
  });
}

/** The totals of the run asked and the digs below it, read from the ledger and the web rows. */
export async function readRunTotals(executor: Executor, runId: string): Promise<RunTotals> {
  return runTotalsOf(await readRunTotalsRows(executor, runId));
}
