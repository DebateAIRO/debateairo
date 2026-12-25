import type { Pool } from "pg";
import { PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicTreeRepository, type InvestigationRead, type PublicContributionRead, type PublicPageUpdateRead } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { ownPageStandsSince, type OwnPageDig } from "./own-page.js";

/**
 * Reads what `./own-page.ts` decides on, for the debate's own author, on the API's ordinary login: no system read and no database step.
 *
 * - The debate's first run: the run a public dig of theirs joined (0137's `read_own_public_contributions`, the person's own rows alone), or the
 *   root of the investigation the run is in (0133), or the run itself. A private dig under one of their own public digs is in an investigation
 *   whose root is that public dig, so the walk goes on from there.
 * - Their digs: every member of those investigations that is theirs. The public ones are the rows of that same list; nobody else can write into
 *   an owner's debate but by a public dig.
 */
export type OwnPageRead = Readonly<{
  /** Since when the page stands still (`ownPageStandsSince`); null: it follows the public page. */
  since: string | null;
  /** The author's own digs that belong to the public page, in lower case. */
  publicDigs: ReadonlySet<string>;
  /** The author's private digs, in lower case, whatever became of them. */
  privateDigs: ReadonlySet<string>;
}>;

const lower = (id: string): string => id.toLowerCase();

type Log = (event: string, detail: Record<string, unknown>) => void;
/** What the page shows now, by its publication. */
type ShownOnPage = Readonly<{ shown: (publicationRef: string) => Promise<readonly PublicPageUpdateRead[]> }>;
/** A public dig as the page names it. */
type DigOnPage = Pick<PublicContributionRead, "publication_ref" | "contributed_at">;

/** The versions of a debate's answer the page shows of what one dig wrote, in lower case. */
export const versionsShownOf = async (lists: ShownOnPage, contribution: DigOnPage): Promise<readonly string[]> => (await lists.shown(contribution.publication_ref))
  .filter((one) => one.kind === "MAIN_ANSWER" && one.contributed_at === contribution.contributed_at).map((one) => lower(one.update_id));

/**
 * THE ONE QUESTION, the runner's and the site's, for "does the page keep this version's structure and notebook beside it?" (`contribution`, the public dig
 * that wrote it). The page may show a version as its plain text alone, its check never having read the rest: nothing of that rest is then read for anybody's
 * dig, on the public page or in private, nor for the author's report or their own page. A page that cannot be read is logged and keeps nothing.
 */
export async function pageKeepsPartsOf(pool: Pool, runId: string, lists: ShownOnPage, contribution: DigOnPage, log?: Log): Promise<boolean> {
  const shown = await versionsShownOf(lists, contribution);
  const kept = await new PostgresPublicPageRepository(pool).readResult(contribution.publication_ref).catch((error: unknown) => {
    log?.("PUBLIC_PAGE_LIST_UNREAD", { runId, list: "PIECES", code: error instanceof TypedDomainError ? error.code : error instanceof Error ? error.name : "UNTYPED" });
    return [];
  });
  return kept.some(({ piece }) => shown.includes(lower(piece)));
}

const OWN_AND_INVESTIGATION_SQL = `SELECT identity.read_own_public_contributions($1::uuid,$2::uuid) AS own,
  identity.read_investigation_of_run($2::uuid) AS investigation`;
const OWNED_RUNS_SQL = `SELECT lower(run.run_id::text) AS run_id FROM core.run AS run
  WHERE run.run_id = ANY($1::uuid[]) AND COALESCE(core.run_is_owned_by(run.run_id,$2::uuid,NULL),false)`;
const INVESTIGATIONS_SQL = "SELECT identity.read_investigation_of_run(asked.run_id) AS investigation FROM unnest($1::uuid[]) AS asked(run_id)";
/** How each of these digs stands: with an answer, failed, or neither yet; only those that are the person's. */
const STANDING_SQL = `SELECT lower(run.run_id::text) AS run_id,
    EXISTS (SELECT 1 FROM serve.answer AS answer WHERE answer.run_id = run.run_id) AS served,
    EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = run.run_id AND work.state = 'FAILED') AS failed
  FROM core.run AS run WHERE run.run_id = ANY($1::uuid[]) AND COALESCE(core.run_is_owned_by(run.run_id,$2::uuid,NULL),false)`;

/**
 * Of these digs, those whose version of the answer the page shows, and when the page took it. Which contribution a version belongs to is told by
 * the digs' own entry on the page (`read_public_tree_of_run`): the reader of a contribution by its run is not the ordinary login's (0171), and the page gives every entry of
 * one dig the same `contributed_at`. In one statement, so the two halves are of one moment.
 */
const LET_THROUGH_SQL = `WITH asked AS (
    SELECT lower(dig.run_id::text) AS run_id, dig.tree->>'publication_ref' AS ref, dig.tree->>'dig_update_id' AS entry
      FROM (SELECT given.run_id, identity.read_public_tree_of_run(given.run_id) AS tree FROM unnest($1::uuid[]) AS given(run_id)) AS dig
     WHERE dig.tree->>'dig_update_id' IS NOT NULL),
  shown AS (
    SELECT page.ref, entry->>'kind' AS kind, entry->>'update_id' AS entry, entry->>'contributed_at' AS contributed_at, entry->>'recorded_at' AS recorded_at
      FROM (SELECT DISTINCT asked.ref FROM asked) AS page
        CROSS JOIN LATERAL jsonb_array_elements(identity.read_public_debate_updates(page.ref::uuid)) AS entry)
  SELECT asked.run_id, to_jsonb(max(answer.recorded_at::timestamptz)) AS took_at
    FROM asked JOIN shown AS path ON path.ref = asked.ref AND path.kind = 'PATH' AND path.entry = asked.entry
      JOIN shown AS answer ON answer.ref = path.ref AND answer.kind = 'MAIN_ANSWER' AND answer.contributed_at = path.contributed_at
   GROUP BY asked.run_id`;

/**
 * Of these digs, the texts that climbed from them onto a path further up which the page shows, by the path, and when the page took each. A dig's
 * first entry is its own rewrite. The page names a path, not the debate it is on: when a dig's changes climbed onto two paths of one name, the page
 * showing either stands for both here.
 */
const CLIMBED_SHOWN_SQL = `WITH asked AS (
    SELECT lower(dig.run_id::text) AS run_id, dig.tree->>'publication_ref' AS ref, dig.tree->>'dig_update_id' AS entry
      FROM (SELECT given.run_id, identity.read_public_tree_of_run(given.run_id) AS tree FROM unnest($1::uuid[]) AS given(run_id)) AS dig
     WHERE dig.tree->>'dig_update_id' IS NOT NULL),
  shown AS (
    SELECT page.ref, entry->>'update_id' AS entry, lower(entry->>'position_ref') AS position_ref, entry->>'contributed_at' AS contributed_at, entry->>'recorded_at' AS recorded_at
      FROM (SELECT DISTINCT asked.ref FROM asked) AS page
        CROSS JOIN LATERAL jsonb_array_elements(identity.read_public_debate_updates(page.ref::uuid)) AS entry
     WHERE entry->>'kind' = 'PATH')
  SELECT asked.run_id, climbed.position_ref, to_jsonb(max(climbed.recorded_at::timestamptz)) AS took_at
    FROM asked JOIN shown AS own ON own.ref = asked.ref AND own.entry = asked.entry
      JOIN shown AS climbed ON climbed.ref = own.ref AND climbed.contributed_at = own.contributed_at AND climbed.entry <> own.entry
   GROUP BY asked.run_id, climbed.position_ref`;

/** One climbed text's name in `climbedShown`. */
export const climbedTextKey = (digRunId: string, positionRef: string): string => `${lower(digRunId)} ${lower(positionRef)}`;

export class PostgresOwnPageReader {
  constructor(private readonly pool: Pool) {}

  /** Any run of the debate may be named. Rejects when it cannot be read; null on a debate whose first run is not this person's. */
  async read(ownerRef: string, runId: string): Promise<OwnPageRead | null> {
    const root = await this.#rootOf(ownerRef, lower(runId));
    if (!(await this.ownedOf(ownerRef, [root.runId])).has(root.runId)) return null;
    const publicDigs = new Set(root.own.filter((row) => lower(row.root_run_id) === root.runId).map((row) => lower(row.dig_run_id)));
    const investigations = (await this.pool.query<{ investigation: InvestigationRead | null }>(INVESTIGATIONS_SQL, [[root.runId, ...publicDigs]])).rows;
    const joined = new Map<string, string>();
    for (const { investigation } of investigations) {
      for (const member of investigation?.members ?? []) {
        if (member.parent_run_id !== null && !publicDigs.has(lower(member.run_id))) joined.set(lower(member.run_id), member.joined_at);
      }
    }
    if (joined.size === 0) return Object.freeze({ since: null, publicDigs, privateDigs: new Set<string>() });
    const standing = (await this.pool.query<{ run_id: string; served: boolean; failed: boolean }>(STANDING_SQL, [[...joined.keys()], ownerRef])).rows;
    const digs = standing.map((row): OwnPageDig => ({ joinedAt: joined.get(row.run_id)!, publicSide: false,
      standing: row.served ? "SERVED" : row.failed ? "ENDED_WITHOUT_ANSWER" : "RUNNING" }));
    return Object.freeze({ since: ownPageStandsSince(digs), publicDigs, privateDigs: new Set(standing.map((row) => row.run_id)) });
  }

  async standsSince(ownerRef: string, runId: string): Promise<string | null> {
    return (await this.read(ownerRef, runId))?.since ?? null;
  }

  /** "Does this debate hold a private dig of its author?": `standsSince(…) !== null`. */
  async holdsPrivateDig(ownerRef: string, runId: string): Promise<boolean> {
    return await this.standsSince(ownerRef, runId) !== null;
  }

  /**
   * Of these public digs, in lower case, those whose version of the answer the page's own check let through, each with when the page took it
   * (`pageTookAt` of ./own-page.ts): the page shows it now. Every other was refused, was never checked, waits for its check, or is on a page that
   * is not on show. Rejects when it cannot be read.
   */
  async letThrough(digRunIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (digRunIds.length === 0) return new Map();
    return new Map((await this.pool.query<{ run_id: string; took_at: string }>(LET_THROUGH_SQL, [digRunIds])).rows.map((row) => [row.run_id, row.took_at]));
  }

  /** `pageKeepsPartsOf` of a public dig's version, the dig told by its own entry on the page as in `letThrough`. Rejects when what the page shows cannot be read. */
  async keepsParts(runId: string, digRunId: string, log?: Log): Promise<boolean> {
    const dig = await new PostgresPublicTreeRepository(this.pool).readTreeOfRun(digRunId);
    if (dig === null || dig.dig_update_id === null) return false;
    const updates = await new PostgresPublicDebateRunnerRepository(this.pool).readPageUpdates(dig.publication_ref);
    const at = updates.find((one) => one.kind === "PATH" && one.update_id === dig.dig_update_id)?.contributed_at ?? null;
    return at !== null && await pageKeepsPartsOf(this.pool, runId, { shown: async () => updates }, { publication_ref: dig.publication_ref, contributed_at: at }, log);
  }

  /** The same for the texts that climbed from these digs, by `climbedTextKey`. Rejects when it cannot be read. */
  async climbedShown(digRunIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (digRunIds.length === 0) return new Map();
    return new Map((await this.pool.query<{ run_id: string; position_ref: string; took_at: string }>(CLIMBED_SHOWN_SQL, [digRunIds])).rows
      .map((row) => [climbedTextKey(row.run_id, row.position_ref), row.took_at]));
  }

  /** Of these runs, the person's own, in lower case. */
  async ownedOf(ownerRef: string, runIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (runIds.length === 0) return new Set();
    return new Set((await this.pool.query<{ run_id: string }>(OWNED_RUNS_SQL, [runIds, ownerRef])).rows.map((row) => row.run_id));
  }

  /** The debate's first run, from any of its runs, with the person's own public digs around it. */
  async #rootOf(ownerRef: string, runId: string): Promise<Readonly<{ runId: string; own: readonly PublicContributionRead[] }>> {
    let at = runId;
    // Two steps at most: a private dig, the public dig it hangs under, the debate, which is the root of itself.
    for (let step = 0; step < 4; step += 1) {
      const row = (await this.pool.query<{ own: readonly PublicContributionRead[] | null; investigation: InvestigationRead | null }>(
        OWN_AND_INVESTIGATION_SQL, [ownerRef, at])).rows[0];
      const own = row?.own ?? [];
      const joined = own.find((entry) => lower(entry.dig_run_id) === at);
      const next = lower(joined?.root_run_id ?? row?.investigation?.root_run_id ?? at);
      if (next === at) return { runId: at, own };
      at = next;
    }
    throw new TypeError("OWN_PAGE_ROOT_UNRESOLVED");
  }
}
