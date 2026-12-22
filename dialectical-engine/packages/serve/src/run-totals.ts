import type { Pool, PoolClient } from "pg";
import { RUN_TOTALS_LIMITS, RunTotalsSchema, type RunTotals } from "@debateai/contract";
import { PostgresInvestigationRunnerRepository, PostgresWebEvidenceRepository } from "@debateai/db";
import { previewModelRowForRef } from "@debateai/providers";
import { SITE_TAKEN_ATTEMPTS_OF_RUNS_SQL } from "./run-call-rows.js";

/**
 * What went into a debate and the digs made on it, as one line (contract ./run-calls.ts `RunTotals`): how many different
 * AI makers took part, how many AI calls they made, how many web searches were sent, how many different pages were read,
 * and how many digs are counted in.
 *
 * Plain words:
 *  - The runs counted are the run asked and every dig below it in its investigation (the debate and its digs as one unit,
 *    0133). For a first debate that is the debate and all its digs; for a dig, the dig and the digs made on it. A run in
 *    no investigation (no dig was ever made on it) is counted alone.
 *  - A call is one try of a model call in the ledger, the same tries ./run-call-rows.ts counts, so a retry counts as one. A try the
 *    site took over (0165's call waiver: a call bought again, or one made again because our passage sweep took its answer) is not
 *    counted, so the work the person paid for counts once.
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
 * The debate's page reads through what the API's request login may read for the owner's own runs: the ledger under its row
 * rule (0130), and 0133's and 0132's run-keyed readers (0171), which answer as for nothing stored for a run that is not the
 * connection's. The own lists read a page of runs at once through 0204's definer, which reads the same rows past the ledger's
 * row rule and asks the rule's own question itself, once per run (readOwnRunListFacts).
 */

type Executor = Pick<Pool, "query"> | PoolClient;

/** What the count reads: the runs counted, each try's provider ref and recorded maker, and the runs' web rows. */
export type RunTotalsRows = Readonly<{
  runIds: readonly string[];
  /** The tries, each with its provider ref and recorded maker; `count` tries alike when given as a group (one when absent). */
  tries: readonly Readonly<{ actorRef: string; maker: string | null; count?: number }>[];
  /** Each search's outcome, and whether the first run counted sent it; `first` absent when not known. */
  searches: readonly Readonly<{ outcome: string; first?: boolean }>[];
  /** The first run counted is itself a dig (the run asked was dug from another): it is no first debate, so its own searches are not told apart. */
  firstIsDig?: boolean;
  readings: readonly Readonly<{ pageId: string; maker: string; outcome: string }>[];
  /** The run counted first is a debate of one company's AIs (its receipt's `one_company` member): the totals then count its models too. */
  oneCompany?: boolean;
}>;

/** The run and every member below it, the run first; a run in no investigation is alone. */
export function runAndDigsBelow(runId: string, members: readonly Readonly<{ run_id: string; parent_run_id: string | null }>[]): readonly string[] {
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
    calls: atMost(rows.tries.reduce((sum, one) => sum + (one.count ?? 1), 0), max),
    searches: atMost(sent.length, max),
    pages: atMost(pages.size, max),
    digs: atMost(Math.max(rows.runIds.length - 1, 0), RUN_TOTALS_LIMITS.digsMax),
    ...(first === undefined ? {} : { first_searches: atMost(first, max) }),
    // A one-company debate: how many different models made its tries (a try's model is its provider ref's reviewed row, else the ref),
    // and only while everything counted is that one company's (`ais` 1): a dig of several companies below it counts other companies.
    ...(rows.oneCompany === true && makers.size === 1 && rows.tries.length > 0 ? {
      models: atMost(new Set(rows.tries.map((one) => previewModelRowForRef(one.actorRef)?.model ?? one.actorRef)).size, RUN_TOTALS_LIMITS.aisMax) } : {})
  });
}

/**
 * Of these runs, those whose own receipt says one company (its `one_company` member), by run id in lower case, in one query whatever
 * their number. A failure is the caller's to decide.
 */
export async function readOneCompanyReceipts(executor: Executor, runIds: readonly string[]): Promise<ReadonlySet<string>> {
  const asked = [...new Set(runIds.map((runId) => runId.toLowerCase()))];
  if (asked.length === 0) return new Set();
  return new Set((await executor.query<{ run_id: string }>(
    "SELECT run_id::text AS run_id FROM core.run WHERE run_id = ANY($1::uuid[]) AND envelope_basis->'one_company' = 'true'::jsonb",
    [asked])).rows.map((row) => row.run_id.toLowerCase()));
}

/**
 * Of these runs, by run id in lower case: those whose receipts say one company (their `one_company` member), and those admitted on several
 * companies (no member) that served an answer, which drop a first debate's one-company notes (the owner's rule for later digs); runs not
 * read are in neither. The first run is always read; the others only when the first run's owner owns them now (`core.run_is_owned_by`),
 * as the owner's page counts its digs: another account's dig in the tree never moves the fact, inside a request or outside one.
 */
async function readRunsOneCompany(executor: Executor, runIds: readonly string[]): Promise<Readonly<{
  member: ReadonlySet<string>; severalServed: ReadonlySet<string> }>> {
  if (runIds.length === 0) return { member: new Set(), severalServed: new Set() };
  const rows = (await executor.query<{ run_id: string; member: boolean; served: boolean }>(
    `WITH first AS (SELECT (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = $2::uuid
                                ORDER BY event.at_seq DESC LIMIT 1) AS owner_ref)
     SELECT run.run_id::text AS run_id, COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS member,
            EXISTS (SELECT 1 FROM serve.answer AS answer WHERE answer.run_id = run.run_id) AS served
       FROM core.run AS run, first
      WHERE run.run_id = ANY($1::uuid[]) AND (run.run_id = $2::uuid OR (first.owner_ref IS NOT NULL
        AND COALESCE(core.run_is_owned_by(run.run_id, first.owner_ref, 'owner:' || first.owner_ref::text), false)))`,
    [[...runIds], runIds[0]])).rows;
  return { member: new Set(rows.filter((row) => row.member).map((row) => row.run_id.toLowerCase())),
    severalServed: new Set(rows.filter((row) => !row.member && row.served).map((row) => row.run_id.toLowerCase())) };
}

/**
 * Whether the run counted first is shown as one company (apps/api one-company-tree.ts, the same rule): its own member, and, for a first
 * debate, no several-company dig counted below it that served.
 */
function shownOneCompany(runIds: readonly string[], read: Awaited<ReturnType<typeof readRunsOneCompany>>, firstIsDig: boolean): boolean {
  const ids = runIds.map((id) => id.toLowerCase());
  if (ids.length === 0 || !read.member.has(ids[0]!)) return false;
  return firstIsDig || !ids.slice(1).some((id) => read.severalServed.has(id));
}

/** The rows of the run asked and the digs below it. The caller has checked that the run is the reader's. */
export async function readRunTotalsRows(executor: Executor, runId: string): Promise<RunTotalsRows> {
  const investigation = await new PostgresInvestigationRunnerRepository(executor).ofRun(runId);
  const members = investigation?.members ?? [];
  const rows = await readRowsOfRuns(executor, runAndDigsBelow(runId, members));
  const isDig = members.some((member) => member.run_id.toLowerCase() === runId.toLowerCase() && member.parent_run_id !== null);
  const oneCompany = shownOneCompany(rows.runIds, await readRunsOneCompany(executor, rows.runIds), isDig);
  return Object.freeze({ ...rows, ...(isDig ? { firstIsDig: true } : {}), ...(oneCompany ? { oneCompany: true } : {}) });
}

/** The most runs one list read asks about (0204's function answers for 256 at most). */
const OWN_RUN_LIST_MAX = 256;

/**
 * Tries of a model call in the ledger alike in their run, provider ref and the maker their reply was recorded with: how many, and the
 * first one's attempt (the tries' order, which decides which recorded maker stands for a ref: ./run-totals.ts makerKeysOf).
 */
type LedgerTry = Readonly<{ runId: string; actorRef: string; maker: string | null; count: number; firstAttempt: string }>;
/** What a run's web step kept that the totals count: each search's outcome, and each reading's page, maker and outcome. */
type RunWebRows = Readonly<{ searches: readonly string[]; readings: readonly Readonly<{ pageId: string; maker: string; outcome: string }>[] }>;

/**
 * Every try of a model call in these runs, in one query: each try once (its newest row), as ./run-call-rows.ts counts them, a try the
 * site took over left out (`SITE_TAKEN_ATTEMPTS_OF_RUNS_SQL`).
 */
async function readLedgerTries(executor: Executor, runIds: readonly string[]): Promise<readonly LedgerTry[]> {
  if (runIds.length === 0) return [];
  const rows = (await executor.query<{ run_id: string; attempt_id: string; actor_ref: string; maker: string | null }>(
    `WITH ${SITE_TAKEN_ATTEMPTS_OF_RUNS_SQL}
     SELECT DISTINCT ON (entry.attempt_id) entry.run_id::text AS run_id, entry.attempt_id::text AS attempt_id, entry.actor_ref, artifact.maker
       FROM ledger.ledger_entry AS entry
       LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
      WHERE entry.run_id = ANY($1::uuid[]) AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL
        AND entry.call_site_key IS NOT NULL
        AND NOT evaluator.ledger_entry_is_authenticated_scope(entry.ledger_entry_id)
        AND NOT EXISTS (SELECT 1 FROM taken WHERE taken.attempt_id = entry.attempt_id)
      ORDER BY entry.attempt_id, entry.sequence DESC`, [[...runIds]])).rows;
  return rows.map((row) => Object.freeze({ runId: row.run_id.toLowerCase(), actorRef: row.actor_ref, maker: row.maker, count: 1, firstAttempt: row.attempt_id }));
}

/**
 * The rows of exactly these runs, the first counted as the debate and the rest as its digs, from what was read of them: the one
 * place both reads (one debate's, and a page of the owner's list's) build the totals' rows, so they cannot count differently.
 */
function rowsOfRuns(runIds: readonly string[], tries: readonly LedgerTry[], web: ReadonlyMap<string, RunWebRows>, firstIsDig: boolean): RunTotalsRows {
  const ids = runIds.map((id) => id.toLowerCase());
  const counted = new Set(ids);
  const rows: RunTotalsRows = {
    runIds,
    tries: Object.freeze(tries.filter((one) => counted.has(one.runId))
      .sort((a, b) => (a.firstAttempt < b.firstAttempt ? -1 : a.firstAttempt > b.firstAttempt ? 1 : 0))
      .map((one) => Object.freeze({ actorRef: one.actorRef, maker: one.maker, count: one.count }))),
    searches: Object.freeze(ids.flatMap((id, at) => (web.get(id)?.searches ?? []).map((outcome) => Object.freeze({ outcome, first: at === 0 })))),
    readings: Object.freeze(ids.flatMap((id) => (web.get(id)?.readings ?? []).map((reading) => Object.freeze({ ...reading }))))
  };
  return Object.freeze(firstIsDig ? { ...rows, firstIsDig: true } : rows);
}

/**
 * The rows of exactly these runs, the first counted as the debate and the rest as its digs. The caller has checked that it may
 * read every one of them (the owner's own, or the cross-account marker's login for a public page's sweep).
 */
export async function readRowsOfRuns(executor: Executor, runIds: readonly string[]): Promise<RunTotalsRows> {
  const web = new PostgresWebEvidenceRepository(executor);
  const [tries, ...evidence] = await Promise.all([readLedgerTries(executor, runIds), ...runIds.map((id) => web.read(id))]);
  const byRun = new Map(runIds.map((id, at): [string, RunWebRows] => [id.toLowerCase(), {
    searches: (evidence[at]?.searches ?? []).map((search) => search.outcome),
    readings: (evidence[at]?.readings ?? []).map((reading) => ({ pageId: reading.page_id, maker: reading.maker, outcome: reading.outcome }))
  }]));
  return rowsOfRuns(runIds, tries, byRun, false);
}

/** What 0204's identity.read_own_run_totals answers. */
type OwnRunTotalsRead = Readonly<{
  runs: readonly Readonly<{ run_id: string; dig: boolean; member: boolean; parent_run_id: string | null; path_first: boolean | null; root_run_id: string | null;
    members: readonly Readonly<{ run_id: string; parent_run_id: string | null }>[]; public_page_current: boolean | null }>[];
  web: readonly Readonly<{ run_id: string; searches: readonly string[]; readings: readonly Readonly<{ page_id: string; maker: string; outcome: string }>[] }>[];
  tries: readonly Readonly<{ run_id: string; actor_ref: string; maker: string | null; count: number; first_attempt: string }>[];
}>;

const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);

/**
 * The own list's one statement: 0204's facts and 0165's site-taken tries, as before, and beside them, for every run the facts name (the
 * listed runs and their investigations' members) that the owner owns now (the function's own question, `core.run_is_owned_by`: another
 * account's dig in the tree is never read), whether its receipt says one company and whether it served an answer. One query for a page of
 * runs, whatever its length. The owner filter is belt and braces: the list is read only inside the owner's request, where the row rules
 * already leave out another account's run (and outside one the function answers nothing), so no test can see it fail; it keeps the
 * statement's answer the same should it ever be read on another login.
 */
const OWN_LIST_FACTS_SQL = `WITH own AS (SELECT identity.read_own_run_totals($1,$2::uuid[]) AS facts, ledger.call_waived_attempts($1) AS taken)
  SELECT own.facts, own.taken,
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('run_id', run.run_id::text,
                   'member', COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false),
                   'served', EXISTS (SELECT 1 FROM serve.answer AS served WHERE served.run_id = run.run_id))), '[]'::jsonb)
            FROM core.run AS run
           WHERE COALESCE(core.run_is_owned_by(run.run_id, $1, 'owner:' || $1::text), false)
             AND run.run_id IN (SELECT (listed->>'run_id')::uuid FROM jsonb_array_elements(COALESCE(own.facts->'runs', '[]'::jsonb)) AS listed
                                UNION
                                SELECT (member->>'run_id')::uuid FROM jsonb_array_elements(COALESCE(own.facts->'runs', '[]'::jsonb)) AS listed,
                                       jsonb_array_elements(COALESCE(listed->'members', '[]'::jsonb)) AS member)) AS companies
    FROM own`;

/** The one statement's `companies`, as `readRunsOneCompany` gives them; anything not in that shape counts as no member (no model count). */
function companiesOf(raw: unknown): Readonly<{ member: ReadonlySet<string>; severalServed: ReadonlySet<string> }> {
  const rows = Array.isArray(raw) && raw.every((one) => typeof one === "object" && one !== null && isUuid((one as Record<string, unknown>).run_id)
    && typeof (one as Record<string, unknown>).member === "boolean" && typeof (one as Record<string, unknown>).served === "boolean")
    ? raw as readonly Readonly<{ run_id: string; member: boolean; served: boolean }>[] : [];
  return { member: new Set(rows.filter((row) => row.member).map((row) => row.run_id.toLowerCase())),
    severalServed: new Set(rows.filter((row) => !row.member && row.served).map((row) => row.run_id.toLowerCase())) };
}
const isList = (value: unknown, each: (one: Record<string, unknown>) => boolean): boolean =>
  Array.isArray(value) && value.every((one) => typeof one === "object" && one !== null && each(one as Record<string, unknown>));

/** The function's answer in its shape, or a refusal: a list built on a shape it does not know would count wrong. */
function ownRunTotalsReadOf(raw: unknown): OwnRunTotalsRead {
  const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const runsOk = isList(value.runs, (run) => isUuid(run.run_id) && typeof run.dig === "boolean" && typeof run.member === "boolean"
    && (run.parent_run_id === null || isUuid(run.parent_run_id)) && (run.path_first === null || typeof run.path_first === "boolean")
    && (run.root_run_id === null || isUuid(run.root_run_id))
    && isList(run.members, (member) => isUuid(member.run_id) && (member.parent_run_id === null || isUuid(member.parent_run_id)))
    && (run.public_page_current === null || typeof run.public_page_current === "boolean"));
  const webOk = isList(value.web, (one) => isUuid(one.run_id) && Array.isArray(one.searches) && one.searches.every((outcome) => typeof outcome === "string")
    && isList(one.readings, (reading) => isUuid(reading.page_id) && typeof reading.maker === "string" && typeof reading.outcome === "string"));
  const triesOk = isList(value.tries, (one) => isUuid(one.run_id) && typeof one.actor_ref === "string" && (one.maker === null || typeof one.maker === "string")
    && Number.isInteger(one.count) && (one.count as number) > 0 && isUuid(one.first_attempt));
  if (!runsOk || !webOk || !triesOk) throw new TypeError("OWN_RUN_TOTALS_SHAPE");
  return value as unknown as OwnRunTotalsRead;
}

/** What the owner's list knows of one of their runs: its totals (none for a dig), the run it was dug from, and its public page's state. */
export type OwnRunListFacts = Readonly<{
  /** The debate and the digs below it, as its own page counts them; absent for a run that is itself a dig, a public one included. */
  totals?: RunTotals;
  /**
   * The run it was dug from (null: a first debate in an investigation); undefined when the run is in no investigation, or was dug from a
   * run that is not the owner's (no other account's run id leaves for a browser).
   */
  dugFrom: string | null | undefined;
  /** For a dig: whether its first place is a path's (what its name needs off English), from its own member row; null when not known. */
  pathFirst: boolean | null;
  /** For a dig: its investigation's first debate, where it hangs on a list, when that debate is the owner's own; null otherwise. */
  digRoot: string | null;
  /** For the owner's dig on a public debate: whether that page is still the debate's current publication; null for any other run. */
  publicPageCurrent: boolean | null;
}>;

/**
 * For a page of the owner's list, in one query whatever its length: 0204's identity.read_own_run_totals (each run's investigation members,
 * the web rows of every run counted, and their AI calls counted by run, provider ref and recorded maker, the ledger's row rule asked once
 * per run rather than once per row). Each run's totals are built by the same rows and the same count its own page uses (rowsOfRuns,
 * runTotalsOf), the tries the site took over left out as the page leaves them out (one more query, only when there are any). A run
 * that is not the owner's is not in the answer.
 */
export async function readOwnRunListFacts(executor: Executor, ownerRef: string, runIds: readonly string[]): Promise<ReadonlyMap<string, OwnRunListFacts>> {
  const asked = [...new Set(runIds.map((id) => id.toLowerCase()))].slice(0, OWN_RUN_LIST_MAX);
  if (asked.length === 0) return new Map();
  // With the facts, the owner's tries the site took over (0165's reader): nearly always none, and then nothing more is read.
  // In the same one statement: each listed run's and each of its investigation's members' one-company facts (`OWN_LIST_FACTS_SQL`).
  const answer = (await executor.query<{ facts: unknown; taken: unknown; companies: unknown }>(OWN_LIST_FACTS_SQL, [ownerRef, asked])).rows[0];
  const read = ownRunTotalsReadOf(answer?.facts);
  const web = new Map(read.web.map((one): [string, RunWebRows] => [one.run_id.toLowerCase(), {
    searches: one.searches, readings: one.readings.map((reading) => ({ pageId: reading.page_id, maker: reading.maker, outcome: reading.outcome }))
  }]));
  // Only a run that is no dig gets a line, so only those runs' trees are counted (the read gives no members, web rows or calls for a dig).
  const counted = new Map(read.runs.filter((run) => !run.dig).map((run) => [run.run_id.toLowerCase(), runAndDigsBelow(run.run_id, run.members)] as const));
  const tries: readonly LedgerTry[] = await withoutSiteTakenTries(executor, read.tries.map((one) => ({ runId: one.run_id.toLowerCase(),
    actorRef: one.actor_ref, maker: one.maker, count: one.count, firstAttempt: one.first_attempt.toLowerCase() })), answer?.taken);
  // Which of the counted runs are one company's debates (their own receipts): only their lines count models. A read that fails counts
  // none, so the list is never lost over it.
  // The rule a debate's own totals follow (`shownOneCompany`), over the owner's own digs only, as the owner's page reads it. It only gates
  // `models`, which also needs `ais` 1: once a several-company dig has made calls, `ais` is above 1 and no model count is given whatever
  // this reads, so even the root's receipt alone would give the same list.
  const oneCompany = companiesOf(answer?.companies);
  return new Map(read.runs.map((run): [string, OwnRunListFacts] => {
    const id = run.run_id.toLowerCase();
    const tree = counted.get(id);
    return [id, Object.freeze({
      ...(tree === undefined ? {} : { totals: runTotalsOf({ ...rowsOfRuns(tree, tries, web, false),
        ...(shownOneCompany(tree, oneCompany, false) ? { oneCompany: true } : {}) }) }),
      dugFrom: run.member ? run.parent_run_id?.toLowerCase() ?? null : undefined,
      pathFirst: run.dig ? run.path_first : null,
      digRoot: run.root_run_id?.toLowerCase() ?? null,
      publicPageCurrent: run.public_page_current
    })];
  }));
}

/**
 * The list's tries (0204 counts them by run, provider ref and recorded maker) less the owner's tries the site took over (`taken`, 0165's
 * reader's answer), so the list counts what the debate's own page counts. Each such try is read once, as the page reads a try (its newest
 * row, on the request login under the ledger's row rule), and taken off its group. One query, and only when the site took any over.
 */
async function withoutSiteTakenTries(executor: Executor, tries: readonly LedgerTry[], taken: unknown): Promise<readonly LedgerTry[]> {
  const ids = Array.isArray(taken) ? taken.filter(isUuid) : [];
  if (ids.length === 0 || tries.length === 0) return tries;
  const rows = (await executor.query<{ run_id: string; actor_ref: string; maker: string | null }>(
    `SELECT DISTINCT ON (entry.attempt_id) entry.run_id::text AS run_id, entry.actor_ref, artifact.maker
       FROM ledger.ledger_entry AS entry
       LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
      WHERE entry.attempt_id = ANY($1::uuid[]) AND entry.run_id = ANY($2::uuid[]) AND entry.action_kind = 'MODEL_CALL'
        AND entry.call_site_key IS NOT NULL
        AND NOT evaluator.ledger_entry_is_authenticated_scope(entry.ledger_entry_id)
      ORDER BY entry.attempt_id, entry.sequence DESC`, [ids, [...new Set(tries.map((one) => one.runId))]])).rows;
  const groupOf = (runId: string, actorRef: string, maker: string | null): string => JSON.stringify([runId.toLowerCase(), actorRef, maker]);
  const less = new Map<string, number>();
  for (const row of rows) less.set(groupOf(row.run_id, row.actor_ref, row.maker), (less.get(groupOf(row.run_id, row.actor_ref, row.maker)) ?? 0) + 1);
  return Object.freeze(tries.flatMap((one) => {
    const count = one.count - Math.min(less.get(groupOf(one.runId, one.actorRef, one.maker)) ?? 0, one.count);
    return count > 0 ? [Object.freeze({ ...one, count })] : [];
  }));
}

/** The totals of the run asked and the digs below it, read from the ledger and the web rows. */
export async function readRunTotals(executor: Executor, runId: string): Promise<RunTotals> {
  return runTotalsOf(await readRunTotalsRows(executor, runId));
}
