import { PostgresInvestigationRunnerRepository, type Pool } from "@debateai/db";
import type { Answer } from "@debateai/contract";
import { mainAnswerWithCompanies, runAndDigsBelow } from "@debateai/serve";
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
 * Each main-answer version of a run (by its number) with its trigger run and whether that run's own receipt says one company, read
 * only for a trigger run the reader owns ($2, $3: `core.run_is_owned_by`), the same answer inside a request and outside one; another
 * account's run gives no yes.
 */
const MAIN_ANSWER_COMPANIES_SQL = `SELECT (version->>'answer_seq')::int AS answer_seq, lower(version->>'trigger_run_id') AS trigger_run_id,
    COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS one_company
  FROM jsonb_array_elements(COALESCE(identity.read_main_answer_updates_of_run($1), '[]'::jsonb)) AS version
  LEFT JOIN core.run AS run ON run.run_id = (version->>'trigger_run_id')::uuid
    AND COALESCE(core.run_is_owned_by(run.run_id, $2::uuid, $3), false)`;

/**
 * The owner's answer with each version of its main answer a dig of one company wrote saying so (`one_company`): the runner wrote and
 * checked that version within the dig's company, whatever the debate's own. Read only when a version is shown, in one query: each
 * version's trigger run (through the reader serve's answer read uses) beside that run's receipt. A read that fails marks every version,
 * the cautious way: each then reads as written by one company, with its note, rather than claiming a check by several companies it may
 * not have had. Read after the caller's own check that the run is the reader's.
 */
export async function withMainAnswerCompanies(pool: Pick<Pool, "query">, runId: string,
  ownership: Readonly<{ ownerRef: string | null; legacyAskerId: string | null }>, answer: Answer | null): Promise<Answer | null> {
  const main = answer?.main_answer;
  if (answer === null || main === undefined || main.history.length === 0) return answer;
  const rows = await pool.query<{ answer_seq: number; trigger_run_id: string; one_company: boolean }>(MAIN_ANSWER_COMPANIES_SQL,
    [runId, ownership.ownerRef, ownership.legacyAskerId])
    .then((read) => read.rows, () => null);
  const triggers = new Map(rows === null ? main.history.map((version) => [version.version, "unread"] as const)
    : rows.map((row) => [row.answer_seq, row.trigger_run_id] as const));
  const oneCompany = new Set(rows === null ? ["unread"] : rows.filter((row) => row.one_company).map((row) => row.trigger_run_id));
  return { ...answer, main_answer: mainAnswerWithCompanies(main, triggers, oneCompany) };
}
