import { PathSettlesSchema, StoryFateSchema, type NotebookEntry } from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_RESULT_CARRIERS, PATH_REWRITE_CARRIER, PATH_UPDATE_CARRIER, PostgresDigModelRunnerRepository, PostgresDigPicksRunnerRepository,
  PostgresInvestigationRunnerRepository, PostgresPathResultsRepository, PostgresPublicDebateRunnerRepository, PostgresStartPathsStore, PostgresTreeUpdateRunnerRepository, RunRepository, decryptContentForRun,
  encryptAttestedContentForRun, endGamePartOf, notebookPartOf, withRunContentLease, type CryptoEnvelope, type PathLineEntry, type Pool, type WebSealed
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { pageLinkReaderOf } from "./end-game.js";
import { endsThisCopy } from "./engine-judging.js";
import { postgresInvestigationCloseSources } from "./investigation-close-sources.js";
import { END_GAME_NOTEBOOK_UNREAD, dossierDigResultOf } from "./investigation-dossier.js";
import { examplePageIdsOf, objectionsDug } from "./notebook.js";
import type { PathTextAfter } from "./path-change.js";
import { pathDigFindsOf } from "./path-dig-finds.js";
import { ownPageLineOf, ownPageRowsOf } from "./own-page-rows.js";
import type { AddedPath, MainAnswerContent, TreeUpdatePorts } from "./path-climb.js";
import type { PathRewriteDig } from "./path-rewrite.js";
import { childStatementOf, isCardPlace } from "./path-rewrite-material.js";
import { openPointCardOf, postgresPathRewriteSources, storedDigPathsOf } from "./path-rewrite-sources.js";
import { readReplayBook, readTrySubjects, waiveRedoneCalls } from "./run-replay.js";
import { readDebateWebPacks } from "./web-packs.js";

/**
 * THE TREE'S SOURCES IN POSTGRESQL (plan 2026-10-31-r22-owner-changes decisions 2, 3, 5), on the runner's pool: 0138's turns, line and main
 * answer through their definers, each sealed value opened under its own run's key. Reads are deterministic for the same stored rows, so a
 * level or an answer run again sends the same prompts.
 */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The text a rewrite or a climb's row sealed, with what it says the path settles when it does and that part reads. */
export function storedPathTextOf(value: unknown): PathTextAfter | null {
  if (!isRecord(value) || !isRecord(value.text)) return null;
  const fate = StoryFateSchema.safeParse(value.text.fate);
  const settles = value.settles === undefined ? null : PathSettlesSchema.safeParse(value.settles);
  return typeof value.text.line === "string" && typeof value.text.summary === "string" && fate.success
    ? Object.freeze({ line: value.text.line, summary: value.text.summary, fate: fate.data, ...(settles?.success === true ? { settles: settles.data } : {}) }) : null;
}

/** The newest finished, visible entry of a path: its current text, if any turn wrote one. */
export function newestEntryOf(entries: readonly PathLineEntry[], positionRef: string): PathLineEntry | null {
  return entries.filter((entry) => entry.position_ref === positionRef && (entry.state === "READY" || entry.state === "READY_WITH_RESERVATION")
    && !entry.held && !entry.hidden && entry.entry_id !== null).at(-1) ?? null;
}

const seal = (pool: Pool, runId: string, carrier: typeof PATH_UPDATE_CARRIER | typeof MAIN_ANSWER_UPDATE_CARRIER | typeof PATH_RESULT_CARRIERS.part, id: string, content: unknown, failure: string): Promise<WebSealed> =>
  withRunContentLease(pool, [runId], async () => {
    const sealed = await encryptAttestedContentForRun(pool, runId, carrier, id, content);
    if (sealed === null) throw new TypedDomainError(failure, "Kept only under its run's key");
    return sealed;
  });

/**
 * Each dig whose rewrite or climb called an AI between the two times (the sweep's list). V4 start step, Task 55e: and each path debate dug
 * under the main question of a path debate whose paths' answers so far (PATH_OUTCOME calls) stood still in that window and whose first
 * debate has no main-answer version triggered by it yet (0164's PATH_ADDED): an update a runner left undone before its first call. Read
 * through the runtime's own definers (0138's climb and versions, 0159's path ids), so a first debate, a dig under a path and an R22 dig
 * are never listed by it.
 */
export async function readRecentTreeDigs(pool: Pool, since: Date, before: Date, limit: number): Promise<readonly string[]> {
  const rows = (await pool.query<{ run_id: string }>(
    `WITH climbed AS (
       SELECT entry.run_id, max(entry.finished_at) AS last_at FROM ledger.ledger_entry AS entry
        WHERE entry.action_kind = 'MODEL_CALL' AND entry.finished_at >= $1
          AND (entry.call_site_key LIKE 'PATH\\_REWRITE:%' OR entry.call_site_key LIKE 'PATH\\_CLIMB:%' OR entry.call_site_key LIKE 'ANSWER\\_UPDATE:%')
        GROUP BY entry.run_id
       HAVING max(entry.finished_at) < $2),
     argued AS (
       SELECT entry.run_id, max(entry.finished_at) AS last_at FROM ledger.ledger_entry AS entry
        WHERE entry.action_kind = 'MODEL_CALL' AND entry.finished_at >= $1 AND entry.call_site_key LIKE 'PATH\\_OUTCOME:%'
        GROUP BY entry.run_id
       HAVING max(entry.finished_at) < $2),
     added AS (
       SELECT argued.run_id, argued.last_at FROM argued
         CROSS JOIN LATERAL (SELECT identity.read_path_climb_next(argued.run_id) AS next) AS climb
        WHERE climb.next IS NOT NULL AND climb.next->>'position_ref' IS NULL
          AND climb.next->>'parent_run_id' = climb.next->>'root_run_id'
          AND core.read_start_path_ids((climb.next->>'root_run_id')::uuid) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(identity.read_main_answer_updates_of_run((climb.next->>'root_run_id')::uuid),
              '[]'::jsonb)) AS version
            WHERE version->>'trigger_kind' = 'PATH_ADDED' AND (version->>'trigger_id')::uuid = argued.run_id))
     SELECT listed.run_id::text AS run_id FROM (SELECT * FROM climbed UNION ALL SELECT * FROM added) AS listed
      GROUP BY listed.run_id
      ORDER BY max(listed.last_at), listed.run_id
      LIMIT $3`, [since, before, limit])).rows;
  return Object.freeze(rows.map((row) => row.run_id));
}

/** A dig whose paths were argued, with its last AI call of any kind (as the database writes it). */
export type ArguedDig = Readonly<{ runId: string; lastAt: string }>;

/**
 * The empty-dig sweep's list (empty-dig.ts): each dig with a call for a path's answer so far (`PATH_OUTCOME:`) since `since` and no AI call
 * at all since `before`, but those in `looked` (`<run id>@<last call>`), oldest first. A run with no picks (a first debate) is never listed.
 */
export async function readArguedDigs(pool: Pool, since: Date, before: Date, limit: number, looked: readonly string[]): Promise<readonly ArguedDig[]> {
  const rows = (await pool.query<{ run_id: string; last_at: string }>(
    `WITH argued AS (
       SELECT DISTINCT entry.run_id FROM ledger.ledger_entry AS entry
        WHERE entry.action_kind = 'MODEL_CALL' AND entry.finished_at >= $1 AND entry.call_site_key LIKE 'PATH\\_OUTCOME:%'),
     quiet AS (
       SELECT argued.run_id, (SELECT max(entry.finished_at) FROM ledger.ledger_entry AS entry
          WHERE entry.run_id = argued.run_id AND entry.action_kind = 'MODEL_CALL') AS last_at FROM argued)
     SELECT quiet.run_id::text AS run_id, to_char(quiet.last_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS last_at FROM quiet
      WHERE quiet.last_at < $2 AND identity.read_dig_picks_of_run(quiet.run_id) IS NOT NULL
        AND NOT (quiet.run_id::text || '@' || to_char(quiet.last_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') = ANY ($4::text[]))
      ORDER BY quiet.last_at, quiet.run_id LIMIT $3`, [since, before, limit, [...looked]])).rows;
  return Object.freeze(rows.map((row) => Object.freeze({ runId: row.run_id, lastAt: row.last_at })));
}

export function postgresTreeUpdatePorts(pool: Pool, log?: (event: string, detail: Record<string, unknown>) => void): TreeUpdatePorts {
  const tree = new PostgresTreeUpdateRunnerRepository(pool);
  const digModel = new PostgresDigModelRunnerRepository(pool);
  const picks = new PostgresDigPicksRunnerRepository(pool);
  const runs = new RunRepository(pool);
  const startPaths = new PostgresStartPathsStore(pool);
  const investigations = new PostgresInvestigationRunnerRepository(pool);
  const pathResults = new PostgresPathResultsRepository(pool);
  const sources = postgresPathRewriteSources(pool);
  const closing = postgresInvestigationCloseSources(pool, log);
  /**
   * V4 start step, Task 55e: the run as a first-level path of its first debate, by the investigation's own rule (investigation-close-sources):
   * a private dig whose picks hang under the main question of the first debate (0135's set, 0138's climb), both path debates (0159), each
   * of the dig's paths with its answer so far (0160). Its name is the item its path's pick named ("more-<id>"), else `<b n>@<dig run>`; a
   * second dig of the same item is "#2" there, and keeps the item's name here. Ids first, then the dig's sealed set and outcomes, each
   * under the dig's own short lease (never inside another run's).
   */
  const addedPathOf = async (runId: string, pathRef: string | null): Promise<AddedPath | null> => {
    const own = await picks.read(runId);
    if (own === null || own.positionRef !== null) return null;
    const next = await tree.readClimbNext(runId);
    if (next === null || next.position_ref !== null || next.parent_run_id.toLowerCase() !== next.root_run_id.toLowerCase()) return null;
    if (await startPaths.readStartPathIds(next.root_run_id) === null || await startPaths.readStartPathIds(runId) === null) return null;
    const set = await startPaths.readStartPaths(runId);
    if (set === null || set.paths.length === 0) return null;
    const outcomes = await pathResults.readPathOutcomes(runId);
    if (set.paths.some((path) => !outcomes.has(path.pathId))) return null;
    const path = set.paths.find((candidate) => candidate.pathId === pathRef) ?? set.paths[0]!;
    const place = path.viewpoints.map((viewpoint) => own.picks.find((pick) => pick.pickNo === viewpoint.pickNo)?.place)
      .find((candidate): candidate is string => candidate !== undefined && candidate.startsWith("more-"));
    const ask = await runs.readStoredAsk(runId);
    // The card under the main question the dig was started from (what would change the answer, an objection, a left-out path): its first pick on
    // one, whose words are the card's. A dig on an open point of the answer has no pick: the point's own entry has the words.
    const joinedAt = async () => (await investigations.ofRun(next.root_run_id))?.members.find((member) => member.run_id.toLowerCase() === runId.toLowerCase())?.places ?? [];
    const card = own.picks.find((pick) => isCardPlace(pick.place))
      ?? (own.picks.length === 0 ? (await openPointCardOf(pool, next.root_run_id, runId, await joinedAt()))?.card : undefined);
    return Object.freeze({ rootRunId: next.root_run_id, positionRef: place ?? `${path.pathId}@${runId.toLowerCase()}`, free: ask?.planTier === "free",
      ...(card === undefined ? {} : { card: Object.freeze({ place: card.place, text: card.text }) }) });
  };
  /**
   * The objection a dig was started on from the map of a path of the first debate, where its ask names no entry: while the notebook of the answer in force
   * still holds it as one nobody checked, the first of several, and only one the dig found something on. Null for any other dig, and when that notebook does
   * not read or the debate is gone.
   */
  const objectionDugOf = async (digRunId: string, { parentRunId, positionRef, picks: started }: PathRewriteDig): Promise<NotebookEntry | null> => {
    if (started.length === 0 || await tree.readClimbNext(parentRunId) !== null || await tree.readMainAnswers(parentRunId) === null) return null;
    const read = await closing.investigationInputOf(parentRunId, null).catch((error: unknown) => {
      if (error instanceof TypedDomainError && error.code === END_GAME_NOTEBOOK_UNREAD) return null;
      throw error;
    });
    const foundOn = read?.input.digs.find((dig) => dig.runId.toLowerCase() === digRunId.toLowerCase())?.foundOn;
    return read === null || read.endGame === null ? null : objectionsDug(read.endGame.notebook, positionRef, foundOn ?? started.map((pick) => pick.text))[0] ?? null;
  };
  return Object.freeze({
    ownAnswer: true as const,
    addedPathOf,
    tree,
    digOf: sources.digOf,
    parentPathOf: sources.parentPathOf,
    ownRewriteOf: async (digRunId: string) => {
      const entry = (await digModel.readPathRewrites(digRunId))?.own ?? null;
      if (entry === null) return null;
      if ((entry.state !== "READY" && entry.state !== "READY_WITH_RESERVATION") || entry.rewrite_id === null) return Object.freeze({ entry, text: null });
      const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, PATH_REWRITE_CARRIER,
        entry.rewrite_id!, (entry.content ?? null) as CryptoEnvelope | null, null));
      return Object.freeze({ entry, text: storedPathTextOf(opened) });
    },
    // The author's own page: what the public page brought to it after it stood still, or never took, is not read here.
    ownPageLineOf: (runId, entries) => ownPageLineOf(pool, runId, entries, log),
    standingAnswerOf: async (rootRunId) => (await ownPageRowsOf(pool, rootRunId, log).versions()).at(-1)?.row ?? null,
    childOf: async (runId: string, items?: true) => {
      const kept = await picks.read(runId);
      if (kept === null || kept.input === null || kept.input === undefined) return null;
      const line = await ownPageLineOf(pool, runId, (await tree.readLine(runId)) ?? [], log);
      const digPaths = [];
      for (const path of storedDigPathsOf(kept.input.value)) {
        // Each of the debate's paths as it stands now: the one that just changed, and any an earlier dig changed.
        const newest = newestEntryOf(line, path.positionRef);
        const current = await sources.parentPathOf({ parentRunId: runId, positionRef: path.positionRef,
          baseRewriteId: newest?.source === "PATH_REWRITE" ? newest.entry_id : null, baseUpdateId: newest?.source === "PATH_UPDATE" ? newest.entry_id : null,
          ...(items === true ? { items } : {}) });
        digPaths.push(Object.freeze({ ...path, statement: childStatementOf(current) }));
      }
      return Object.freeze({ picks: Object.freeze(kept.picks.map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), digPaths: Object.freeze(digPaths) });
    },
    sealUpdate: (digRunId: string, updateId: string, content: unknown) =>
      seal(pool, digRunId, PATH_UPDATE_CARRIER, updateId, content, "PATH_CLIMB_ENCRYPTION_REQUIRED"),
    sealMainAnswer: (rootRunId: string, updateId: string, content: MainAnswerContent) =>
      seal(pool, rootRunId, MAIN_ANSWER_UPDATE_CARRIER, updateId, content, "MAIN_ANSWER_ENCRYPTION_REQUIRED"),
    // The structure and the notebook of a version, each its own part under the root's key, as the version's text.
    sealEndGameParts: async (rootRunId, updateId, parts) => Object.freeze({
      endGame: await seal(pool, rootRunId, PATH_RESULT_CARRIERS.part, endGamePartOf(updateId), parts.endGame, "MAIN_ANSWER_ENCRYPTION_REQUIRED"),
      notebook: await seal(pool, rootRunId, PATH_RESULT_CARRIERS.part, notebookPartOf(updateId), parts.notebook, "MAIN_ANSWER_ENCRYPTION_REQUIRED") }),
    pagesOf: async (rootRunId) => Object.freeze({ packs: await readDebateWebPacks({ pool, runId: rootRunId, abandon: endsThisCopy }),
      pageLinkOf: pageLinkReaderOf(pool, rootRunId) }),
    dugEntryOf: async (digRunId) => {
      const dig = await sources.digOf(digRunId);
      const named = dig?.endGame?.dug ?? null;
      const entry = dig?.endGame === undefined ? null : (await digModel.readPathRewrites(digRunId))?.own ?? null;
      if (entry === null || entry.rewrite_id === null || (entry.state !== "READY" && entry.state !== "READY_WITH_RESERVATION")) return null;
      const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, PATH_REWRITE_CARRIER,
        entry.rewrite_id!, (entry.content ?? null) as CryptoEnvelope | null, null));
      const settled = dossierDigResultOf(opened)?.settled ?? null;
      const dug = named ?? ((settled ?? "").trim() === "" ? null : await objectionDugOf(digRunId, dig!));
      return dug === null ? null : Object.freeze({ path_id: dug.path_id, text: dug.text, settled });
    },
    digFindsOf: async (rootRunId, debate) => {
      const contributions = new PostgresPublicDebateRunnerRepository(pool);
      const line = await ownPageLineOf(pool, rootRunId, (await tree.readLine(rootRunId)) ?? [], log);
      const rewrites = (await digModel.readPathRewrites(rootRunId))?.paths ?? [];
      return pathDigFindsOf(debate, {
        isPrivate: async (digRunId) => await contributions.readContribution(digRunId) === null,
        newestOn: async (positionRef) => newestEntryOf(line, positionRef),
        contentOf: async (entry) => {
          const climbed = entry.source === "PATH_UPDATE";
          const content = climbed ? entry.content : rewrites.find((one) => one.rewrite_id === entry.entry_id)?.content ?? null;
          return withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id, climbed ? PATH_UPDATE_CARRIER : PATH_REWRITE_CARRIER,
            entry.entry_id!, content as CryptoEnvelope | null, null)).catch((error: unknown) => {
            // An older dig that was erased: what it settled is gone, and the notebook keeps what it has.
            if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
            throw error;
          });
        },
        dugOf: async (digRunId) => {
          const dug = (await sources.digOf(digRunId).catch((error: unknown) => {
            // An older dig that no longer reads names no entry: the point it was started from then stays listed.
            if (error instanceof TypedDomainError && error.code === "PATH_REWRITE_SOURCE_UNREAD") return null;
            throw error;
          }))?.endGame?.dug ?? null;
          return dug === null ? null : Object.freeze({ path_id: dug.path_id, text: dug.text });
        },
        packsOf: async (digRunId) => {
          const packs = await readDebateWebPacks({ pool, runId: digRunId, abandon: endsThisCopy });
          const linkOf = pageLinkReaderOf(pool, digRunId);
          return Promise.all((packs === null ? [] : await startPaths.readStartPathIds(digRunId) ?? []).flatMap((pathId) => packs!.packOf(pathId) ?? [])
            .map(async (pack) => Object.freeze({ pack, links: new Map(await Promise.all(examplePageIdsOf([{ pathId: pack.pathRef }], packs)
              .map(async (pageId) => [pageId, await linkOf(pageId)] as const))) })));
        }
      });
    },
    openMainAnswer: async (rootRunId, row) => {
      const opened = await withRunContentLease(pool, [rootRunId], () => decryptContentForRun<unknown>(pool, rootRunId, MAIN_ANSWER_UPDATE_CARRIER,
        row.update_id, row.content, null));
      return isRecord(opened) && Array.isArray(opened.segments) && opened.segments.every((segment) => typeof segment === "string")
        ? opened.segments as readonly string[] : null;
    },
    answerInputOf: closing.investigationInputOf,
    payerOf: async (digRunId: string) => {
      const asker = (await runs.readStoredAsk(digRunId))?.askerId;
      return asker?.startsWith("owner:") === true ? asker.slice("owner:".length) : null;
    },
    answerSpentMicros: async (digRunId: string) => Number((await pool.query<{ spent: string | null }>(
      `SELECT COALESCE(sum(charge_micros), 0)::text AS spent FROM ledger.model_spend WHERE run_id = $1 AND spend_source = 'ANSWER_UPDATE'`,
      [digRunId])).rows[0]?.spent ?? 0),
    replayBookOf: (runId: string, subjectItemId: string | readonly string[]) => readReplayBook(pool, runId, subjectItemId),
    // A step bought again (what it reads changed, or another release's words): the earlier paid call is the site's, so its person pays once.
    failedLevelTriesStay: true as const,
    waiveCalls: (runId: string, attemptIds: readonly string[]) => waiveRedoneCalls(pool, runId, attemptIds).then(() => undefined),
    // A delayed step's later tries: their own subjects, each replaying what an earlier try was answered.
    trySubjectsOf: (runId: string, base: string) => readTrySubjects(pool, runId, base)
  });
}
