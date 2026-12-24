import { PostgresInvestigationRunnerRepository, crossAccount, type Pool } from "@debateai/db";
import type { Answer, AnswerMainAnswer, MainAnswerVersion, OtherCompanyChecked, PathRewrite } from "@debateai/contract";
import { mainAnswerWithCompanies, mainAnswerWithDiggers, runAndDigsBelow } from "@debateai/serve";
import { readRunReceiptOneCompany } from "./web-researched.js";

/**
 * THE ONE-COMPANY FACT AS A DEBATE'S PAGE SHOWS IT (the owner's rule for later digs, "drop the notes"): a first debate is shown as one
 * company while its own receipt has the `one_company` member AND no dig in its tree, at any depth, was admitted on several companies and
 * has served an answer. The moment such a dig has served, the debate's one-company notes drop from its page, report, PDF and mail, and
 * they never come back (an answer once served stays served). A dig's own page keeps its own receipt's fact: it is its own run.
 *
 * Read at each read from the runs' receipts and their served answers; never stored. "Served" is the dig's answer row
 * (`serve.answer`): a dig still running, waiting, failed or set aside has none, so it never drops the notes; a dig whose answer was served
 * has, whatever happened to it after.
 */
export type OneCompanyTree = Readonly<{
  /** The run's own receipt has the member. */
  ownMember: boolean;
  /** The run is itself a dig (a member of an investigation with a parent). */
  isDig: boolean;
  /** Every dig below the run, at any depth: whether its own receipt has the member, and whether it served an answer. */
  digs: readonly Readonly<{ member: boolean; served: boolean }>[];
}>;

/**
 * The digs below ($1), each with its receipt's member and whether it served, of those the root's ($2) current owner owns now, by the same
 * question the own list asks (`core.run_is_owned_by`). The root's owner is its latest ownership event, readable wherever its receipt is.
 */
const DIGS_OF_THE_OWNER_SQL = `WITH root AS (SELECT (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = $2::uuid
                                         ORDER BY event.at_seq DESC LIMIT 1) AS owner_ref)
  SELECT run.run_id::text AS run_id, COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS member,
         EXISTS (SELECT 1 FROM serve.answer AS answer WHERE answer.run_id = run.run_id) AS served
    FROM core.run AS run, root
   WHERE run.run_id = ANY($1::uuid[]) AND root.owner_ref IS NOT NULL
     AND COALESCE(core.run_is_owned_by(run.run_id, root.owner_ref, 'owner:' || root.owner_ref::text), false)`;

/** The rule, pure: a dig keeps its own fact; a first debate loses it once a several-company dig below it has served. */
export function oneCompanyShownOf(tree: OneCompanyTree): boolean {
  if (!tree.ownMember) return false;
  if (tree.isDig) return true;
  return !tree.digs.some((dig) => !dig.member && dig.served);
}

/**
 * The fact for one run, read on the API's own pool after the caller's own check that the run is the reader's (the run read, the report
 * for mail, the dig brief). A run whose own receipt has no member is not read further.
 *
 * Only the run owner's own digs count (`DIGS_OF_THE_OWNER_SQL`): the digs the owner's own page shows. An investigation can hold another
 * account's dig (the owner dug under a visitor's public dig); that dig never moves the owner's fact, whether the read runs inside a request
 * (where row rules would hide it anyway) or outside one (the report mail), so the page and the mail agree. The public page keeps its own
 * rule: it drops on any copy it shows without the mark, a visitor's included.
 */
export async function readOneCompanyShown(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  return await readOneCompanyRuns(pool, runId) !== null;
}

/** The run and its owner's own served digs, all one company's, when the run is shown as one company's; null when it is not. */
async function readOneCompanyRuns(pool: Pick<Pool, "query">, runId: string): Promise<readonly string[] | null> {
  if (!(await readRunReceiptOneCompany(pool, runId))) return null;
  const members = (await new PostgresInvestigationRunnerRepository(pool as Pool).ofRun(runId))?.members ?? [];
  const id = runId.toLowerCase();
  const isDig = members.some((member) => member.run_id.toLowerCase() === id && member.parent_run_id !== null);
  const below = isDig ? [] : runAndDigsBelow(runId, members).slice(1);
  const digs = below.length === 0 ? [] : (await pool.query<{ run_id: string; member: boolean; served: boolean }>(DIGS_OF_THE_OWNER_SQL, [[...below], runId])).rows;
  return oneCompanyShownOf({ ownMember: true, isDig, digs }) ? [runId, ...digs.filter((dig) => dig.served).map((dig) => dig.run_id)] : null;
}

/**
 * The checks these runs ($2) hold, each with the company whose AI made it: their points' (`ledger.node_review`), their paths' answers' and
 * their stories', the attacks on a composed answer, a dig's rewrite, the levels and main-answer versions after it, and the report (the answered calls at their places), and the served answer's of the debate itself ($1), the last of those its
 * conformance record names. The company is the recorded reply's own, beside the companies of its run's panel frozen at Start, which wrote it.
 */
const OTHER_COMPANY_CHECKED_SQL = `WITH wrote AS (
    SELECT DISTINCT run.run_id, seat->>'maker' AS maker FROM core.run AS run, jsonb_array_elements(run.discovered_panel) AS seat WHERE run.run_id = ANY($2::uuid[])),
  checks AS (
    SELECT review.run_id, false AS of_answer, artifact.maker FROM ledger.node_review AS review
      JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = review.review_raw_artifact_ref WHERE review.run_id = ANY($2::uuid[])
    UNION ALL
    SELECT entry.run_id, false, artifact.maker FROM ledger.ledger_entry AS entry
      JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
     WHERE entry.run_id = ANY($2::uuid[]) AND entry.outcome = 'OK' AND (entry.call_site_key LIKE 'PATH_OUTCOME:CHECKER:%' OR entry.call_site_key LIKE 'STORY:CHECKER:%'
       OR entry.call_site_key LIKE 'ENDGAME:ATTACK:%' OR entry.call_site_key LIKE 'PATH_REWRITE:CHECKER:%' OR entry.call_site_key LIKE 'PATH_CLIMB:CHECKER:%'
       OR entry.call_site_key LIKE 'ANSWER_UPDATE:ANSWER_CHECK:%' OR entry.call_site_key LIKE 'INVESTIGATION_REPORT:%CHECK:%')
    UNION ALL
    SELECT $1::uuid, true, artifact.maker FROM (SELECT answer.conformance_record_id FROM serve.answer AS answer WHERE answer.run_id = $1::uuid
             ORDER BY answer.answer_version DESC LIMIT 1) AS served
      JOIN serve.conformance_record AS record ON record.conformance_record_id = served.conformance_record_id
      JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id::text = record.raw_artifact_refs->>-1)
  SELECT COALESCE(bool_or(checks.of_answer), false) AS answer, count(*) > 0 AS some
    FROM checks WHERE NOT EXISTS (SELECT 1 FROM wrote WHERE wrote.run_id = checks.run_id AND wrote.maker = checks.maker)`;

/**
 * What AIs of another company checked in a run one company's AIs wrote, and in the digs given with it, which are part of it; null: nothing.
 * ANSWER is only ever the run's own served answer. Asked only of runs shown as one company's (`readOneCompanyShown`), after the caller's own
 * check that they are the reader's. A check that is on its way says nothing yet.
 */
export async function readOtherCompanyChecked(pool: Pick<Pool, "query">, runId: string, digs: readonly string[] = []): Promise<OtherCompanyChecked | null> {
  const read = (await pool.query<{ answer: boolean; some: boolean }>(OTHER_COMPANY_CHECKED_SQL, [runId, [runId, ...digs]])).rows[0];
  return read?.answer === true ? "ANSWER" : read?.some === true ? "SOME" : null;
}

/** Both facts of a run as its page shows them: one company's AIs wrote it, and what another company's checked in it and its served digs. */
export async function readCompaniesShown(pool: Pick<Pool, "query">, runId: string): Promise<Readonly<{ one_company?: true; other_company_checked?: OtherCompanyChecked }>> {
  const runs = await readOneCompanyRuns(pool, runId);
  if (runs === null) return {};
  const checked = await readOtherCompanyChecked(pool, runId, runs.slice(1));
  return { one_company: true, ...(checked === null ? {} : { other_company_checked: checked }) };
}

/**
 * Of these main-answer versions ($1, by the ids their rows carry), those whose last answered check was made by an AI of another company than
 * their dig's panel, frozen at its Start, which wrote them ($2: each version's trigger run, in the same order). A later try of a version asks
 * under its own subject, the version's with a suffix.
 */
const VERSIONS_CHECKED_ELSEWHERE_SQL = `SELECT version.update_id FROM unnest($1::text[], $2::uuid[]) AS version(update_id, run_id)
  JOIN core.run AS run ON run.run_id = version.run_id AND run.run_id = ANY($2::uuid[])
  JOIN LATERAL (SELECT artifact.maker FROM ledger.ledger_entry AS entry
      JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref AND artifact.run_id = entry.run_id
     WHERE entry.run_id = version.run_id AND entry.outcome = 'OK' AND entry.call_site_key LIKE 'ANSWER_UPDATE:ANSWER_CHECK:%'
       AND split_part(entry.subject_item_id, ':', 1) = 'main-answer-update' AND split_part(entry.subject_item_id, ':', 2) = version.update_id
     ORDER BY entry.sequence DESC LIMIT 1) AS checked ON true
 WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(run.discovered_panel) AS seat WHERE seat->>'maker' = checked.maker)`;

type AnswerVersion = Readonly<{ update_id: string; trigger_run_id: string }>;
/** Those of these versions another company's AI checked (`VERSIONS_CHECKED_ELSEWHERE_SQL`), by their ids; with no version nothing is asked. */
export async function versionsCheckedElsewhere(pool: Pick<Pool, "query">, versions: readonly AnswerVersion[]): Promise<ReadonlySet<string>> {
  if (versions.length === 0) return new Set();
  const read = await pool.query<{ update_id: string }>(VERSIONS_CHECKED_ELSEWHERE_SQL, [versions.map((one) => one.update_id), versions.map((one) => one.trigger_run_id)]);
  return new Set(read.rows.map((row) => row.update_id));
}

/**
 * Each main-answer version of a run (by its number) with its trigger run, whether the reader owns that run (`owned`, $2 and $3:
 * `core.run_is_owned_by`) and, when it does, whether that run's own receipt says one company. The same answer inside a request and
 * outside one: another account's run gives no yes here. `dug_by`: whose dig wrote the version, from the row's own record of who paid for it,
 * which never leaves the statement; null once that account is gone.
 */
const MAIN_ANSWER_COMPANIES_SQL = `SELECT (version->>'answer_seq')::int AS answer_seq, version->>'update_id' AS update_id, lower(version->>'trigger_run_id') AS trigger_run_id,
    run.run_id IS NOT NULL AS owned, COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS one_company,
    CASE WHEN run.run_id IS NOT NULL OR lower(version->>'paid_by_owner_ref') = ($2::uuid)::text THEN 'OWNER'
      WHEN $2::uuid IS NOT NULL AND version->>'paid_by_owner_ref' IS NOT NULL THEN 'VISITOR' END AS dug_by
  FROM jsonb_array_elements(COALESCE(identity.read_main_answer_updates_of_run($1), '[]'::jsonb)) AS version
  LEFT JOIN core.run AS run ON run.run_id = (version->>'trigger_run_id')::uuid
    AND COALESCE(core.run_is_owned_by(run.run_id, $2::uuid, $3), false)`;

/**
 * Of these runs, those whose own receipt says one company: the ids asked for, each back only when its answer is yes, and nothing else of
 * the run (no owner, no time, no other column). The ids are taken from the requested run's own answer alone: its main-answer versions (those
 * another account's run wrote are asked on the API's system login, X46) and its rewrites.
 */
const RECEIPTS_ONE_COMPANY_SQL = `SELECT lower(run.run_id::text) AS run_id FROM core.run AS run
  WHERE run.run_id = ANY($1::uuid[]) AND run.envelope_basis->'one_company' = 'true'::jsonb`;

/**
 * The owner's answer with whose dig each version of its main answer was written after (`dug_by`: theirs, or a visitor's on the public page;
 * absent when it cannot be told), and with each version a dig of one company wrote saying so (`one_company`): the runner wrote and
 * checked that version within the dig's company, whatever the debate's own. Read only when a version is shown, in one query: each
 * version's trigger run (through the reader serve's answer read uses) beside that run's receipt.
 *
 * A visitor's dig on the owner's public page writes versions of the owner's main answer too, and inside the owner's request the row
 * rules hide the visitor's run (and the first read keys every trigger run to the reader). For the versions whose trigger run is not the
 * reader's, and only when there is one, a second read asks the API's system login (X46) whether each of those runs' receipts says one
 * company, and of one that does whether another company's AI checked its version: ids taken from the requested run's own versions, never
 * from the request, and only those yeses or noes come back, for each version. The public page already carries the same fact on its copy of such a version.
 *
 * A one-company version another company's AI checked says that too (`other_company_checked`), by the same two ways and only when there is one;
 * where it cannot be read, the version keeps the cautious words.
 *
 * A read that fails marks every version it could not read, the cautious way, and writes one log line: each then reads as written by
 * one company, so no page shows "Clear answer" or "Sure" over it, rather than claiming a check by several companies it may not have
 * had. Read after the caller's own check that the run is the reader's.
 *
 * And with the lines its newest version changed marked so only when the reader's own dig wrote that version (`dug_by`): after a visitor's, or
 * where nothing tells whose it was, the mark is left out.
 */
export async function withMainAnswerCompanies(pool: Pick<Pool, "query">, runId: string,
  ownership: Readonly<{ ownerRef: string | null; legacyAskerId: string | null }>, answer: Answer | null): Promise<Answer | null> {
  const read = await withDigsOfVersions(pool, runId, ownership, answer);
  return read === null ? null : withOwnChangesOnly(read);
}

/** The answer with that mark kept only after the reader's own dig; the same object when no line is marked, or when the marks stay. */
export function withOwnChangesOnly(answer: Answer): Answer {
  const endGame = answer.end_game;
  if (endGame === undefined || answer.main_answer?.current?.dug_by === "OWNER"
    || !endGame.parts.some((part) => part.lines.some((line) => line.changed === true))) return answer;
  return { ...answer, end_game: { ...endGame, parts: endGame.parts.map((part) => ({ ...part,
    lines: part.lines.map(({ changed: _changed, ...line }) => line) })) } };
}

async function withDigsOfVersions(pool: Pick<Pool, "query">, runId: string,
  ownership: Readonly<{ ownerRef: string | null; legacyAskerId: string | null }>, answer: Answer | null): Promise<Answer | null> {
  const main = answer?.main_answer;
  if (answer === null || main === undefined || main.history.length === 0) return answer;
  const rows = await pool.query<{ answer_seq: number; update_id: string; trigger_run_id: string; owned: boolean; one_company: boolean; dug_by?: "OWNER" | "VISITOR" | null }>(MAIN_ANSWER_COMPANIES_SQL,
    [runId, ownership.ownerRef, ownership.legacyAskerId]).then((read) => read.rows, (error: unknown) => unread("VERSIONS", error));
  if (rows === null) {
    const all = new Map(main.history.map((version) => [version.version, "unread"] as const));
    return { ...answer, main_answer: mainAnswerWithCompanies(main, all, new Set(["unread"])) };
  }
  const triggers = new Map(rows.map((row) => [row.answer_seq, row.trigger_run_id] as const));
  const others = [...new Set(rows.filter((row) => !row.owned).map((row) => row.trigger_run_id))];
  const checkedElsewhere = (versions: readonly AnswerVersion[]) => versionsCheckedElsewhere(pool, versions)
    .catch((error: unknown) => { unread("CHECKED_ELSEWHERE", error); return new Set<string>(); });
  const { othersOne, othersChecked } = others.length === 0 ? { othersOne: [], othersChecked: new Set<string>() } : await crossAccount("X46", async () => {
    const one = await oneCompanyRunsOf(pool, others, "OTHERS_TRIGGERS");
    return { othersOne: one, othersChecked: await checkedElsewhere(rows.filter((row) => !row.owned && one.includes(row.trigger_run_id))) };
  });
  const checked = new Set([...othersChecked, ...await checkedElsewhere(rows.filter((row) => row.owned && row.one_company))]);
  const checkedVersions = new Set(rows.filter((row) => checked.has(row.update_id)).map((row) => row.answer_seq));
  const oneCompany = new Set([...rows.filter((row) => row.owned && row.one_company).map((row) => row.trigger_run_id), ...othersOne]);
  const dugBy = new Map(rows.flatMap((row) => (row.dug_by === "OWNER" || row.dug_by === "VISITOR" ? [[row.answer_seq, row.dug_by] as const] : [])));
  return { ...answer, main_answer: withCheckedElsewhere(mainAnswerWithDiggers(mainAnswerWithCompanies(main, triggers, oneCompany), dugBy), checkedVersions) };
}

/** The main answer with each one-company version another company's AI checked saying so, by its number. The same object when none is. */
function withCheckedElsewhere(main: AnswerMainAnswer, versions: ReadonlySet<number>): AnswerMainAnswer {
  if (versions.size === 0) return main;
  const marked = (version: MainAnswerVersion): MainAnswerVersion =>
    version.one_company === true && versions.has(version.version) ? { ...version, other_company_checked: true } : version;
  return { ...main, current: main.current === null ? null : marked(main.current), history: main.history.map(marked) };
}

/** Of these runs, those whose own receipt says one company; every one of them when that cannot be read. */
async function oneCompanyRunsOf(pool: Pick<Pool, "query">, runIds: readonly string[], read: "OTHERS_TRIGGERS" | "REWRITES"): Promise<readonly string[]> {
  return pool.query<{ run_id: string }>(RECEIPTS_ONE_COMPANY_SQL, [runIds])
    .then((found) => found.rows.map((row) => row.run_id), (error: unknown) => unread(read, error) ?? runIds);
}

/**
 * The owner's answer with each finished rewrite of a path, and a dig's own, saying so (`one_company`) when the dig that wrote it ran on one
 * company. The digs are the reader's own (a visitor's dig on a public page is served as that page's change, never here), so one query on the
 * reader's own login asks for them all. With no finished rewrite nothing is asked. A read that fails marks them all, the cautious way.
 */
export async function withRewriteCompanies(pool: Pick<Pool, "query">, answer: Answer | null): Promise<Answer | null> {
  if (answer === null) return answer;
  const { path_rewrites: rewrites, dig } = answer;
  const finished = [...(rewrites?.paths ?? []).flatMap((path) => path.history), ...(dig === undefined || dig.rewrite === null ? [] : [dig.rewrite])].filter(isFinished);
  if (finished.length === 0) return answer;
  const ofOne = new Set(await oneCompanyRunsOf(pool, [...new Set(finished.map((rewrite) => rewrite.dig_run_id.toLowerCase()))], "REWRITES"));
  if (ofOne.size === 0) return answer;
  const marked = (rewrite: PathRewrite): PathRewrite => isFinished(rewrite) && ofOne.has(rewrite.dig_run_id.toLowerCase()) ? { ...rewrite, one_company: true } : rewrite;
  return { ...answer,
    ...(rewrites === undefined ? {} : { path_rewrites: { ...rewrites, paths: rewrites.paths.map((path) => ({ ...path, history: path.history.map(marked) })) } }),
    ...(dig === undefined || dig.rewrite === null ? {} : { dig: { ...dig, rewrite: marked(dig.rewrite) } }) };
}
const isFinished = (rewrite: PathRewrite): rewrite is Extract<PathRewrite, { state: "READY" | "READY_WITH_RESERVATION" }> =>
  rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION";

/** One content-free log line for a version or rewrite read that failed; the caller then marks what it could not read. */
function unread(read: "VERSIONS" | "OTHERS_TRIGGERS" | "REWRITES" | "CHECKED_ELSEWHERE", error: unknown): null {
  console.error(JSON.stringify({ event: "api.answer.main_answer_companies_unread", read,
    diagnostic: error instanceof Error ? error.name : "UNKNOWN" }));
  return null;
}
