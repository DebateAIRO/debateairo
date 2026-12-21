import { PostgresInvestigationRunnerRepository, type Pool } from "@debateai/db";
import { runAndDigsBelow } from "@debateai/serve";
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

/** The rule, pure: a dig keeps its own fact; a first debate loses it once a several-company dig below it has served. */
export function oneCompanyShownOf(tree: OneCompanyTree): boolean {
  if (!tree.ownMember) return false;
  if (tree.isDig) return true;
  return !tree.digs.some((dig) => !dig.member && dig.served);
}

/**
 * The fact for one run, read on the API's own pool after the caller's own check that the run is the reader's (the run read, the report
 * for mail, the dig brief). A run whose own receipt has no member is not read further.
 */
export async function readOneCompanyShown(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  if (!(await readRunReceiptOneCompany(pool, runId))) return false;
  const members = (await new PostgresInvestigationRunnerRepository(pool as Pool).ofRun(runId))?.members ?? [];
  const id = runId.toLowerCase();
  const isDig = members.some((member) => member.run_id.toLowerCase() === id && member.parent_run_id !== null);
  const below = isDig ? [] : runAndDigsBelow(runId, members).slice(1);
  const digs = below.length === 0 ? [] : (await pool.query<{ member: boolean; served: boolean }>(
    `SELECT COALESCE(run.envelope_basis->'one_company' = 'true'::jsonb, false) AS member,
            EXISTS (SELECT 1 FROM serve.answer AS answer WHERE answer.run_id = run.run_id) AS served
       FROM core.run AS run WHERE run.run_id = ANY($1::uuid[])`, [[...below]])).rows;
  return oneCompanyShownOf({ ownMember: true, isDig, digs });
}
