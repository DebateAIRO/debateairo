import { PostgresInvestigationRunnerRepository, crossAccount, type Pool } from "@debateai/db";
import type { Answer } from "@debateai/contract";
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
  SELECT COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS member,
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
  if (!(await readRunReceiptOneCompany(pool, runId))) return false;
  const members = (await new PostgresInvestigationRunnerRepository(pool as Pool).ofRun(runId))?.members ?? [];
  const id = runId.toLowerCase();
  const isDig = members.some((member) => member.run_id.toLowerCase() === id && member.parent_run_id !== null);
  const below = isDig ? [] : runAndDigsBelow(runId, members).slice(1);
  const digs = below.length === 0 ? [] : (await pool.query<{ member: boolean; served: boolean }>(DIGS_OF_THE_OWNER_SQL, [[...below], runId])).rows;
  return oneCompanyShownOf({ ownMember: true, isDig, digs });
}

/**
 * Each main-answer version of a run (by its number) with its trigger run, whether the reader owns that run (`owned`, $2 and $3:
 * `core.run_is_owned_by`) and, when it does, whether that run's own receipt says one company. The same answer inside a request and
 * outside one: another account's run gives no yes here. `dug_by`: whose dig wrote the version, from the row's own record of who paid for it,
 * which never leaves the statement; null once that account is gone.
 */
const MAIN_ANSWER_COMPANIES_SQL = `SELECT (version->>'answer_seq')::int AS answer_seq, lower(version->>'trigger_run_id') AS trigger_run_id,
    run.run_id IS NOT NULL AS owned, COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS one_company,
    CASE WHEN run.run_id IS NOT NULL OR lower(version->>'paid_by_owner_ref') = ($2::uuid)::text THEN 'OWNER'
      WHEN $2::uuid IS NOT NULL AND version->>'paid_by_owner_ref' IS NOT NULL THEN 'VISITOR' END AS dug_by
  FROM jsonb_array_elements(COALESCE(identity.read_main_answer_updates_of_run($1), '[]'::jsonb)) AS version
  LEFT JOIN core.run AS run ON run.run_id = (version->>'trigger_run_id')::uuid
    AND COALESCE(core.run_is_owned_by(run.run_id, $2::uuid, $3), false)`;

/**
 * Of these runs, those whose own receipt says one company: the ids asked for, each back only when its answer is yes, and nothing else of
 * the run (no owner, no time, no other column). Asked on the API's system login (X46) with ids taken from the requested run's own
 * main-answer versions alone.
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
 * company: run ids taken from the requested run's own versions, never from the request, and only that yes or no comes back, one per
 * version. The public page already carries the same fact on its copy of such a version.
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
  const rows = await pool.query<{ answer_seq: number; trigger_run_id: string; owned: boolean; one_company: boolean; dug_by?: "OWNER" | "VISITOR" | null }>(MAIN_ANSWER_COMPANIES_SQL,
    [runId, ownership.ownerRef, ownership.legacyAskerId]).then((read) => read.rows, (error: unknown) => unread("VERSIONS", error));
  if (rows === null) {
    const all = new Map(main.history.map((version) => [version.version, "unread"] as const));
    return { ...answer, main_answer: mainAnswerWithCompanies(main, all, new Set(["unread"])) };
  }
  const triggers = new Map(rows.map((row) => [row.answer_seq, row.trigger_run_id] as const));
  const others = [...new Set(rows.filter((row) => !row.owned).map((row) => row.trigger_run_id))];
  const othersOne = others.length === 0 ? [] : await crossAccount("X46", () => pool.query<{ run_id: string }>(RECEIPTS_ONE_COMPANY_SQL, [others]))
    .then((read) => read.rows.map((row) => row.run_id), (error: unknown) => unread("OTHERS_TRIGGERS", error) ?? others);
  const oneCompany = new Set([...rows.filter((row) => row.owned && row.one_company).map((row) => row.trigger_run_id), ...othersOne]);
  const dugBy = new Map(rows.flatMap((row) => (row.dug_by === "OWNER" || row.dug_by === "VISITOR" ? [[row.answer_seq, row.dug_by] as const] : [])));
  return { ...answer, main_answer: mainAnswerWithDiggers(mainAnswerWithCompanies(main, triggers, oneCompany), dugBy) };
}

/** One content-free log line for a version read that failed; the caller then marks what it could not read. */
function unread(read: "VERSIONS" | "OTHERS_TRIGGERS", error: unknown): null {
  console.error(JSON.stringify({ event: "api.answer.main_answer_companies_unread", read,
    diagnostic: error instanceof Error ? error.name : "UNKNOWN" }));
  return null;
}
