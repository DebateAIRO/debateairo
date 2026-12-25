import type { Pool } from "pg";
import {
  ANSWER_BRANCH_LIMITS, PurposeLinesSchema, RUN_PATH_LIMITS, endGamePlainTexts, mainAnswerTrustWordOf, oneCompanyMainTrustWordOf, purposeLinesHarm, settledItemsOf,
  startMoreOf,
  type Answer, type AnswerBranch, type AnswerBranches, type BranchState, type EndGame, type PathGapRound, type PathId, type PathOutcome, type PathSettles, type PurposeLines,
  type RunAnswerStep, type RunPathFinding, type RunPathPointState, type RunPathProgress, type RunPathSameCompanyPoint, type SettledItem
} from "@debateai/contract";
import {
  PostgresPathProgressRepository, PostgresPathResultsRepository, PostgresStartPathsStore, PostgresTreeUpdateRunnerRepository,
  RUN_PURPOSE_LINES_CARRIER, decryptContentForRun, decryptLeasedContentForRun, prepareLeasedContentEncryptionForRun, withRunContentLease,
  type AnswerVersionKey, type CryptoEnvelope, type PathProgressRead, type PathProgressStore,
  type PathResultsStore, type PathRootInForce, type StartPathsStore, type StoredStartPathSet
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { structureRepairAnsweredSql } from "@debateai/ledger";
import { isShapeReceiptV2 } from "@debateai/register";

/**
 * V4 start step, Task 57 (spec 2026-11-03 §2 items 7 and 8, §4.3; items journey-f1, wait-d1, wait-f16): the paths of a path debate as
 * the answer and the run read serve them (`Answer.branches`, Task 16), and each path's progress while it runs (`path_progress`, Task 57a).
 * Both are built by pure functions from what the debate stored: the chosen paths (0159), each path's root, answer so far and the gap round
 * (0160), and each path's step and point marks (0161). Only the run read's phase tells them apart: while the debate runs a path without an
 * answer so far is still being looked into, so each path fills in the moment its own outcome is stored, while the others keep working.
 * On a path debate the path id is the position everywhere, so its web paths are named by path id.
 */

/** RUN: the run read while the debate runs; ANSWER: the served answer, once every path is done. */
export type BranchPhase = "RUN" | "ANSWER";
export type BranchReadPorts = Pick<StartPathsStore, "readStartPaths" | "readStartPathIds">
  & Pick<PathResultsStore, "readPathRoots" | "readPathOutcomes" | "readPathGapRound">
  & Readonly<{
    /** Whether the debate's receipt says one company and at least one of its points was checked. Absent: never. */
    readOneCompanyPointsChecked?(runId: string): Promise<boolean>;
  }>;

/** A path's state: its outcome's, and without one: still being looked into while the debate runs, else argued with a root, failed without. */
export function branchStateOf(outcome: PathOutcome | null, rootNodeId: string | null, phase: BranchPhase): BranchState {
  if (outcome !== null) return outcome.state === "FAILED" ? "FAILED" : "ARGUED";
  if (phase === "RUN") return "LOOKING";
  return rootNodeId === null ? "FAILED" : "ARGUED";
}

/** A stored answer so far as the answer shows it: without the items only the debate's own AIs read whole, and those items as a page may show them. */
function shownOutcomeOf(stored: PathOutcome | null): Readonly<{ outcome: PathOutcome | null; settledItems: readonly SettledItem[] | null }> {
  if (stored?.settles === undefined) return { outcome: stored, settledItems: null };
  const { settles, ...outcome } = stored;
  return { outcome, settledItems: settledItemsOf(settles) };
}

/**
 * The paths of a path debate, in the person's order: each with its state, root and answer so far; "+ N more", the menu's paths none of
 * whose viewpoints was chosen (none without a menu); "also raised", the gap round's first 40 points no path took; the main trust word
 * from the paths' words (`oneCompanyPointsChecked`: as a debate one company wrote words it, `oneCompanyMainTrustWordOf`). What a path
 * settled item by item stands beside its answer so far as the page draws it (`settled_items`), never what an item rests on or what was not taken.
 */
export function answerBranchesOf(input: Readonly<{ set: StoredStartPathSet; roots: readonly Pick<PathRootInForce, "pathId" | "rootNodeId">[];
  outcomes: ReadonlyMap<string, PathOutcome>; gap: PathGapRound | null; phase: BranchPhase;
  oneCompanyPointsChecked?: boolean }>): AnswerBranches {
  const rootOf = new Map(input.roots.map((root) => [root.pathId as string, root.rootNodeId] as const));
  const paths = input.set.paths.map((path): AnswerBranch => {
    const { outcome, settledItems } = shownOutcomeOf(input.outcomes.get(path.pathId) ?? null);
    const rootNodeId = rootOf.get(path.pathId) ?? null;
    return {
      path_id: path.pathId,
      order: path.pathNo,
      title: path.title,
      question: path.question,
      author: path.author,
      viewpoints: path.viewpoints.map((viewpoint) => ({ title: viewpoint.title, question: viewpoint.question, own: viewpoint.own })),
      state: branchStateOf(outcome, rootNodeId, input.phase),
      root_node_id: rootNodeId,
      outcome,
      ...(settledItems === null ? {} : { settled_items: settledItems })
    };
  });
  const chosen = new Set(input.set.paths.flatMap((path) => path.viewpoints.flatMap((viewpoint) => viewpoint.viewpointId ?? [])));
  const more = input.set.menu === null ? [] : startMoreOf(input.set.menu.menu, chosen)
    .map((item) => ({ more_id: item.more_id, title: item.title, question: item.question, is_new: item.is_new }));
  const alsoRaised = (input.gap?.points ?? []).filter((point) => point.path_id === null).map((point) => point.text)
    .slice(0, ANSWER_BRANCH_LIMITS.alsoRaisedMax);
  return {
    source: input.set.source,
    width: input.set.width,
    paths,
    more,
    also_raised: alsoRaised,
    main_trust: input.oneCompanyPointsChecked === true ? oneCompanyMainTrustWordOf(paths.map((path) => path.outcome), true)
      : mainAnswerTrustWordOf(paths.map((path) => path.outcome?.trust ?? null)),
    carry_on_to_report: input.set.carryOnToReport
  };
}

/**
 * The paths with what each settles as it stands after the digs: `newest`, a path's newest finished rewrite's items, by path id
 * (./path-rewrites.ts `newestSettlesOf`). A path whose newest rewrite has none shows none (its new line and the first answer's items would
 * contradict each other); a path not in it is as it was.
 */
export function settledItemsNow(branches: AnswerBranches, newest: ReadonlyMap<string, PathSettles | null>): AnswerBranches {
  return { ...branches, paths: branches.paths.map((path) => {
    const settles = newest.get(path.path_id);
    if (settles === undefined) return path;
    const { settled_items: _before, ...rest } = path;
    return settles === null ? rest : { ...rest, settled_items: settledItemsOf(settles) };
  }) };
}

/**
 * A debate's paths, or null when it keeps none (an R22 debate, or a path debate whose paths are not named yet). The ids are read first,
 * codes only, so a debate without paths has none of its content opened. A root a reclaim set aside is not named: the answer never points
 * at a node it does not serve.
 */
export async function readAnswerBranches(ports: BranchReadPorts, runId: string, phase: BranchPhase): Promise<AnswerBranches | null> {
  if (await ports.readStartPathIds(runId) === null) return null;
  const set = await ports.readStartPaths(runId);
  if (set === null) return null;
  const roots = (await ports.readPathRoots(runId)).filter((root) => !root.stale);
  const outcomes = await ports.readPathOutcomes(runId);
  const gap = await ports.readPathGapRound(runId);
  const branches = answerBranchesOf({ set, roots, outcomes, gap: gap?.round ?? null, phase });
  // Only an answer that reads "Didn't hold" beside a path with no word can read otherwise in a debate one company wrote and checked, so
  // the receipt and the checks are asked for that one alone.
  if (branches.main_trust !== "DIDNT_HOLD" || ports.readOneCompanyPointsChecked === undefined
    || !branches.paths.some((path) => path.state === "ARGUED" && path.outcome !== null && path.outcome.trust === null)
    || !await ports.readOneCompanyPointsChecked(runId)) return branches;
  return answerBranchesOf({ set, roots, outcomes, gap: gap?.round ?? null, phase, oneCompanyPointsChecked: true });
}

/* ----------------------------------------------------------------- the end game of the version whose text is served (stage 1) */

/**
 * `runHasEndGame`: whether the debate's answer is the thing its person asked for: any version ever had an end game, from the parts' names
 * (0280), nothing opened, an erased debate's too; or its receipt holds one (`end_game_attackers`) and it was too wide to be written as one, or
 * nobody could write it to the last try, so it was given the ordinary answer and keeps no part (apps/runner end-game.ts).
 */
export type EndGameReadPorts = Pick<PathResultsStore, "readEndGame">
  & Readonly<{ runHasEndGame(runId: string): Promise<boolean>; readPurposeLines(runId: string): Promise<PurposeLines | null> }>;

/** The debate's erasure goes on, as every read of its answer does; any other failure of a read reads as `otherwise`. */
const erasedOr = <T>(otherwise: T) => (error: unknown): T => {
  if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") throw error;
  return otherwise;
};

/** A failure as a log may name it: its code when it has one in a code's shape (ours, or the database's SQLSTATE), else its class; never its words. */
const diagnosticOf = (error: unknown): string => {
  const code = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Z0-9][A-Z0-9_]{0,95}$/u.test(code) ? code : error instanceof Error ? error.name : "UNKNOWN";
};

/**
 * Whether `endGame` is the structure of `text`, a version's segments as they were stored: only when they are its own two plain texts, character
 * for character. The page and the report withhold a structure by it, and that of a first answer one of whose numbers was put out of force
 * (`readAnswerProjection`; the runner's investigation-close-sources.ts).
 */
export function endGameIsOfText(endGame: EndGame, text: readonly string[]): boolean {
  const own = endGamePlainTexts(endGame);
  return text.length === own.length && own.every((one, at) => one === text[at]);
}

/** One structure withheld, told by the run and a code or a class, never by a text. */
const tellEndGameUnread = (runId: string, diagnostic: string): void => {
  console.error(JSON.stringify({ event: "serve.end_game_unread", run_id: runId, diagnostic }));
};

/** A failed read of a debate's end game or its line, told as above by the failure's code or class; the debate's erasure is no fault and is not told. */
export function tellEndGameReadFailed(runId: string, error: unknown): void {
  if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return;
  tellEndGameUnread(runId, diagnosticOf(error));
}

/**
 * The end game of `version`, and of no other: a version without one has none, never an older version's under its newer text. One that cannot
 * be read or opened is none as well: a broken structure never costs the person the answer. A read that throws is told by the run and the
 * failure's code or class, never its message; the debate's erasure is no fault and is not told.
 */
export function readEndGameOf(ports: Pick<EndGameReadPorts, "readEndGame">, runId: string, version: AnswerVersionKey): Promise<EndGame | null> {
  return ports.readEndGame(runId, version).catch((error: unknown) => {
    const none = erasedOr(null)(error);
    tellEndGameUnread(runId, diagnosticOf(error));
    return none;
  });
}

/**
 * Whether the line that the answer is no professional advice stays on a version that has no end game to say it. Null: the debate asked for no
 * thing (`runHasEndGame`), so its answer never said the line. Else the `harm` mark of the debate's own purpose lines, read here, since an
 * answer read inside a caller's lease (a publication's) is read without them; true when there are none or they cannot be read, so the line is
 * never lost.
 */
export async function readAdviceLine(ports: Pick<EndGameReadPorts, "runHasEndGame" | "readPurposeLines">, runId: string): Promise<boolean | null> {
  if (!await ports.runHasEndGame(runId)) return null;
  return ports.readPurposeLines(runId).then((lines) => lines === null || purposeLinesHarm(lines), erasedOr(true));
}

/**
 * The end game, stage 1: what the served answer says beside its text, read under the answer's own lease or its caller's: `end_game`, the
 * structure of `version`, the version whose text is served (null: the answer serves no text now, or one the public page shows as its plain text alone, so
 * no structure goes out either), with that version named right before it (`end_game_version`), or, when there is none, `advice_line`. A debate that asked for no thing (every judgement debate) costs one read and gets neither.
 * `text`: that version's segments as they were stored (before the contract trims a newer version's). A structure goes out only when they are
 * its own two plain texts, character for character: two copies of a run may store the one an end game and the other an ordinary answer, and a
 * structure is never shown beside another reply's text. It is then withheld as one that cannot be read, told by TEXT_MISMATCH.
 * Neither, and nothing read, on a debate that keeps no paths (every R22 answer), for a legacy asker and on a dig's own answer: a dig is told
 * by the caller, or by its paths, a dig's picks, where the caller's lease keeps the dig's own rows from being read.
 */
export async function endGameMembersOf(ports: EndGameReadPorts, input: Readonly<{ runId: string; branches: AnswerBranches | null;
  version: AnswerVersionKey | null; text: readonly string[]; legacyAsker: boolean; dig: boolean }>): Promise<Pick<Answer, "end_game_version" | "end_game" | "advice_line">> {
  if (input.branches === null || input.legacyAsker || input.dig || input.branches.source === "DIG_PICKS") return {};
  if (!await ports.runHasEndGame(input.runId)) return {};
  if (input.version !== null) {
    const endGame = await readEndGameOf(ports, input.runId, input.version);
    if (endGame !== null) {
      if (endGameIsOfText(endGame, input.text)) return { end_game_version: input.version, end_game: endGame };
      tellEndGameUnread(input.runId, "TEXT_MISMATCH");
    }
  }
  const said = await readAdviceLine({ ...ports, runHasEndGame: async () => true }, input.runId);
  return said === true ? { advice_line: true } : {};
}

/**
 * The end-game reads on the runtime's pool: 0280's parts and 0138's purpose lines, each opened under the debate's key in the lease that is
 * held. Lines that open and are not lines read as none; a debate erased before its lines are read throws PRIVATE_CONTENT_ERASED.
 */
export function postgresEndGameReadPorts(pool: Pool): EndGameReadPorts {
  const results = new PostgresPathResultsRepository(pool);
  const tree = new PostgresTreeUpdateRunnerRepository(pool);
  return Object.freeze({
    runHasEndGame: async (runId: string) =>
      (await pool.query<{ has: boolean }>(`SELECT core.run_has_end_game($1) OR EXISTS (SELECT 1 FROM core.run AS run
        WHERE run.run_id = $1 AND run.envelope_basis->'shape'->'end_game_attackers' IS NOT NULL) AS has`, [runId])).rows[0]?.has === true,
    readEndGame: (runId: string, version: AnswerVersionKey) => results.readEndGame(runId, version),
    readPurposeLines: (runId: string) => withRunContentLease(pool, [runId], async () => {
      const sealed = await tree.readPurposeLines(runId);
      if (sealed === null) return null;
      const lines = PurposeLinesSchema.safeParse(await decryptContentForRun<unknown>(pool, runId, RUN_PURPOSE_LINES_CARRIER, runId, sealed, null));
      return lines.success ? lines.data : null;
    })
  });
}

/** What the notebook of `version` says is argued. Nothing when it is not there or cannot be read: that never costs the person the answer. */
export async function readArguedOf(pool: Pool, runId: string, version: AnswerVersionKey): Promise<readonly Readonly<{ path_id: string | null; text: string }>[]> {
  const notebook = await new PostgresPathResultsRepository(pool).readNotebook(runId, version).catch(erasedOr(null));
  return notebook?.entries.filter((entry) => entry.status === "ARGUED") ?? [];
}

/**
 * Whether the answer of a debate that still runs is being written or checked (`RunProjection.answer_step`), read once every path is done.
 * Null unless the debate's receipt holds an end game (`end_game_attackers`, Free's 0 included). WRITING until a reply of the answer's writer
 * is recorded, at any key it or its backup is asked (apps/runner end-game.ts), a reply its structure repair answered included; then CHECKING,
 * which people read as "other AIs are checking it": only where at least two different models of the debate's AIs are there, an AI being there
 * when its newest call in this debate was answered. One never answered, or whose last call failed, is not counted; in doubt it stays WRITING.
 * Knowingly left: an AI behind a closed gate whose own last call was answered still counts, since a call refused before it is sent leaves no row
 * here (only the runner could record it). A debate too wide for its end game reads the same: its ordinary answer is asked at those keys. The
 * ledger is asked only for such a debate.
 *
 * NO OWNER CHECK OF ITS OWN: callers outside this package must use `ServeRepository.readRunAnswerStep`, which has it.
 */
export async function readAnswerStep(pool: Pool, runId: string): Promise<RunAnswerStep | null> {
  const row = (await pool.query<{ envelope_basis: unknown; others_check: boolean; replied: boolean }>(
    `SELECT run.envelope_basis,
         CASE WHEN run.envelope_basis->'shape'->'end_game_attackers' IS NULL THEN false
         ELSE (SELECT count(DISTINCT panel.member->>'model_id') FROM jsonb_array_elements(run.discovered_panel) AS panel(member)
           JOIN (SELECT DISTINCT ON (entry.actor_ref) entry.actor_ref, entry.outcome FROM ledger.ledger_entry AS entry
             WHERE entry.run_id = run.run_id AND entry.action_kind = 'MODEL_CALL' ORDER BY entry.actor_ref, entry.sequence DESC) AS newest
             ON newest.actor_ref = panel.member->>'provider_ref' AND newest.outcome = 'OK') >= 2 END AS others_check,
         CASE WHEN run.envelope_basis->'shape'->'end_game_attackers' IS NULL THEN false
         ELSE EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry
           WHERE entry.run_id = run.run_id AND entry.action_kind = 'MODEL_CALL' AND entry.call_site_key LIKE 'COMPOSER:SYNTHESIZER:%'
             AND (entry.outcome = 'OK' OR ${structureRepairAnsweredSql("entry")})) END AS replied
       FROM core.run AS run WHERE run.run_id = $1`, [runId])).rows[0];
  if (row === undefined || !isObject(row.envelope_basis) || !isShapeReceiptV2(row.envelope_basis)) return null;
  const shape = row.envelope_basis.shape;
  if (!isObject(shape) || shape.end_game_attackers === undefined) return null;
  return row.replied && row.others_check ? "CHECKING" : "WRITING";
}

/** A path debate's web paths are stored and served by path id: the path id is the position everywhere (`webPathsAtRoots`). */
export function webPathRootsOfBranches(pathIds: readonly string[]): ReadonlyMap<string, string> {
  return new Map(pathIds.map((pathId) => [pathId, pathId] as const));
}

/** The branch reads on the runtime's pool: 0159's and 0160's stores. */
export function postgresBranchReadPorts(pool: Pool): BranchReadPorts {
  const paths = new PostgresStartPathsStore(pool);
  const results = new PostgresPathResultsRepository(pool);
  return Object.freeze({
    readStartPathIds: (runId: string) => paths.readStartPathIds(runId),
    readStartPaths: (runId: string) => paths.readStartPaths(runId),
    readPathRoots: (runId: string) => results.readPathRoots(runId),
    readPathOutcomes: (runId: string) => results.readPathOutcomes(runId),
    readPathGapRound: (runId: string) => results.readPathGapRound(runId),
    readOneCompanyPointsChecked: async (runId: string) => (await pool.query<{ checked: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM ledger.node_review AS review
         JOIN core.run AS run ON run.run_id = review.run_id AND run.envelope_basis->'one_company' = 'true'::jsonb
         JOIN core.node AS node ON node.node_id = review.node_id AND node.generation_status <> 'stale'
        WHERE review.run_id = $1 AND review.outcome IN ('agree', 'dispute')) AS checked`, [runId])).rows[0]?.checked === true
  });
}

/* ----------------------------------------------------------------- each path's progress (wait-d1, journey-f1, wait-f16) */

export type PathProgressReadPorts = Pick<StartPathsStore, "readStartPathIds"> & Pick<PathResultsStore, "readPathOutcomes">
  & Pick<PathProgressStore, "readPathProgress">
  & Readonly<{ isPathRun(runId: string): Promise<boolean>; nodeClaimsOf(runId: string, nodeIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
    /** Of these points of the debate, those only an AI of their writer's own company checked, and agreed with. Absent: none. */
    sameCompanyAgreedOf?(runId: string, nodeIds: readonly string[]): Promise<ReadonlySet<string>> }>;

/** A path's dot: checked once its point has a CHECKED mark, being checked with a CHECKING mark, else put forward. */
function dotOf(marks: PathProgressRead["marks"], nodeId: string): RunPathPointState {
  if (marks.some((mark) => mark.nodeId === nodeId && mark.mark === "CHECKED")) return "CHECKED";
  if (marks.some((mark) => mark.nodeId === nodeId && mark.mark === "CHECKING")) return "BEING_CHECKED";
  return "PUT_FORWARD";
}

/** The marks that make a path's findings: what was found, while the path's outcome is stored and did not fail. */
function foundMarksOf(marks: PathProgressRead["marks"], outcome: PathOutcome | undefined): PathProgressRead["marks"] {
  return outcome === undefined || outcome.state === "FAILED" ? [] : marks.filter((mark) => mark.mark === "FOUND" && mark.trust !== null);
}

/**
 * The points of a path that were checked and have no word, while its outcome is stored and did not fail: a point its writer's own company
 * agreed with is one of these, since a FOUND mark always carries a trust word.
 */
function checkedWithoutWordOf(marks: PathProgressRead["marks"], outcome: PathOutcome | undefined): readonly string[] {
  if (outcome === undefined || outcome.state === "FAILED") return [];
  const found = new Set(foundMarksOf(marks, outcome).map((mark) => mark.nodeId));
  return marks.filter((mark) => mark.mark === "CHECKED" && !found.has(mark.nodeId)).map((mark) => mark.nodeId);
}

/**
 * Each path's progress, one entry per path id in order. A path whose outcome is stored shows no step and no dots but its findings: the
 * points found, in the order they were found, each in its own words (only the points in `claims`) and with its trust word, the first 40
 * (a failed path: none). A path still at work shows its newest step (none before its first) and its first 6 points put forward, in that
 * order, each checked, being checked or put forward; it shows nothing found. Nothing unchecked is ever readable. Beside the findings,
 * the path's points in `sameCompanyAgreed` (their writer's own company checked them and agreed): in their own words, with no trust word.
 */
export function runPathProgressOf(input: Readonly<{ pathIds: readonly PathId[]; outcomes: ReadonlyMap<string, PathOutcome>; read: PathProgressRead;
  claims: ReadonlyMap<string, string>; sameCompanyAgreed?: ReadonlySet<string> }>): readonly RunPathProgress[] {
  return Object.freeze(input.pathIds.map((pathId): RunPathProgress => {
    const marks = input.read.marks.filter((mark) => mark.pathId === pathId);
    const outcome = input.outcomes.get(pathId);
    if (outcome !== undefined) {
      const findings = foundMarksOf(marks, outcome).flatMap((mark): RunPathFinding[] => {
        const text = input.claims.get(mark.nodeId);
        return text === undefined || mark.trust === null ? [] : [{ node_ref: mark.nodeId, text, trust: mark.trust }];
      });
      const agreed = input.sameCompanyAgreed === undefined ? [] : checkedWithoutWordOf(marks, outcome).flatMap((nodeId): RunPathSameCompanyPoint[] => {
        const text = input.sameCompanyAgreed!.has(nodeId) ? input.claims.get(nodeId) : undefined;
        return text === undefined ? [] : [{ node_ref: nodeId, text }];
      });
      return { path_id: pathId, step: null, points: [], findings: findings.slice(0, RUN_PATH_LIMITS.findingsMax),
        ...(agreed.length === 0 ? {} : { same_company_agreed: agreed.slice(0, RUN_PATH_LIMITS.findingsMax) }) };
    }
    const points = marks.filter((mark) => mark.mark === "PUT_FORWARD").slice(0, RUN_PATH_LIMITS.pointsShownMax)
      .map((mark) => dotOf(marks, mark.nodeId));
    return { path_id: pathId, step: input.read.steps.get(pathId) ?? null, points, findings: [] };
  }));
}

/**
 * A debate's path progress, or null for an R22 debate (nothing else is read). A path debate whose paths are not named yet ("Just answer
 * it", or a list that could not be made, until the runner names them) has none to show: []. Else the ids, the outcomes and the marks, and
 * then the words of the points found on the paths that show findings, and of those there that carry the grey mark instead of a word (asked
 * only when a checked point has none), and no other content.
 */
export async function readRunPathProgress(ports: PathProgressReadPorts, runId: string): Promise<readonly RunPathProgress[] | null> {
  if (!await ports.isPathRun(runId)) return null;
  const pathIds = await ports.readStartPathIds(runId);
  if (pathIds === null) return Object.freeze([]);
  const outcomes = await ports.readPathOutcomes(runId);
  const read = await ports.readPathProgress(runId);
  const marksOf = (pathId: PathId): PathProgressRead["marks"] => read.marks.filter((mark) => mark.pathId === pathId);
  const wordless = [...new Set(pathIds.flatMap((pathId) => checkedWithoutWordOf(marksOf(pathId), outcomes.get(pathId))))];
  const sameCompanyAgreed = wordless.length === 0 || ports.sameCompanyAgreedOf === undefined ? new Set<string>()
    : await ports.sameCompanyAgreedOf(runId, wordless);
  const found = [...new Set([...pathIds.flatMap((pathId) => foundMarksOf(marksOf(pathId), outcomes.get(pathId)).map((mark) => mark.nodeId)),
    ...wordless.filter((nodeId) => sameCompanyAgreed.has(nodeId))])];
  const claims = found.length === 0 ? new Map<string, string>() : await ports.nodeClaimsOf(runId, found);
  return runPathProgressOf({ pathIds, outcomes, read, claims, sameCompanyAgreed });
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The progress reads on the runtime's pool: 0159's ids, 0160's outcomes and 0161's marks. A path debate is one whose receipt is shape v2.
 * The points' words are opened in the run's content lease under its key, as the served answer opens its nodes; a node a reclaim set
 * aside is not the answer's and is not opened, and a debate erased meanwhile opens nothing.
 */
export function postgresPathProgressReadPorts(pool: Pool): PathProgressReadPorts {
  const paths = new PostgresStartPathsStore(pool);
  const results = new PostgresPathResultsRepository(pool);
  const progress = new PostgresPathProgressRepository(pool);
  return Object.freeze({
    isPathRun: async (runId: string) => {
      const basis = (await pool.query<{ envelope_basis: unknown }>("SELECT envelope_basis FROM core.run WHERE run_id = $1", [runId])).rows[0]?.envelope_basis;
      return isObject(basis) && isShapeReceiptV2(basis);
    },
    readStartPathIds: (runId: string) => paths.readStartPathIds(runId),
    readPathOutcomes: (runId: string) => results.readPathOutcomes(runId),
    readPathProgress: (runId: string) => progress.readPathProgress(runId),
    // Both companies are always on record (ledger.raw_artifact), and only a debate whose receipt says one company takes such a check.
    sameCompanyAgreedOf: async (runId: string, nodeIds: readonly string[]): Promise<ReadonlySet<string>> => new Set((await pool.query<{ node_id: string }>(
      `SELECT review.node_id::text AS node_id FROM ledger.node_review AS review
         JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = review.author_raw_artifact_ref
         JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
        WHERE review.run_id = $1 AND review.node_id = ANY($2::uuid[]) AND review.outcome = 'agree' AND checker.maker = writer.maker`,
      [runId, [...nodeIds]])).rows.map((row) => row.node_id)),
    nodeClaimsOf: async (runId: string, nodeIds: readonly string[]): Promise<ReadonlyMap<string, string>> => {
      if (nodeIds.length === 0) return new Map();
      try {
        return await withRunContentLease(pool, [runId], async () => {
          const rows = (await pool.query<{ node_id: string; claim_text: string; content_ciphertext: CryptoEnvelope | null }>(
            `SELECT node_id::text AS node_id, claim_text, content_ciphertext FROM core.node
              WHERE run_id = $1 AND node_id = ANY($2::uuid[]) AND generation_status <> 'stale'`, [runId, [...nodeIds]])).rows;
          const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
          try {
            const claims = new Map<string, string>();
            for (const row of rows) {
              const opened = decryptLeasedContentForRun<unknown>(cipher, "core.node", row.node_id, row.content_ciphertext, { claimText: row.claim_text });
              if (isObject(opened) && typeof opened.claimText === "string" && opened.claimText !== "") claims.set(row.node_id, opened.claimText);
            }
            await cipher.assertLive();
            return claims;
          } finally {
            await cipher.close();
          }
        });
      } catch (error) {
        if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return new Map();
        throw error;
      }
    }
  });
}
