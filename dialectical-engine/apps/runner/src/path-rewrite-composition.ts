import {
  PATH_REWRITE_CARRIER, PostgresDigAttemptRunnerRepository, PostgresDigModelRunnerRepository, PostgresDigPicksRunnerRepository, PostgresPublicDebateRunnerRepository, PostgresTreeUpdateRunnerRepository, encryptAttestedContentForRun,
  withRunContentLease, type Pool
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import type { ProviderGateway, TokenCounter } from "@debateai/providers";
import { postgresPathSuggestionsStore, refreshPathSuggestionsOnPool, writeOwnPathSuggestionsOnPool } from "./dig-suggestions-step.js";
import { firstDebateSuggestionFacts } from "./investigation-digest.js";
import { advanceAfterStory, advanceTree, delayedDigs, treeWhile, type TreeSweepSettings, type TreeUpdateSettings } from "./path-climb.js";
import { postgresTreeUpdatePorts, readRecentTreeDigs } from "./path-climb-sources.js";
import { leaseWhile, programClaimOn } from "./program-claim.js";
import { createPathRewriteInFlight, owedDigSuggestions, type PathRewriteRunnerSettings } from "./path-rewrite.js";
import { DIG_CHECK_MODEL, DIG_CHECK_OFFER_READER_MODEL, endTurnsLeftOpen, publicDigOnSettle, type PublicTreeRunnerSettings } from "./public-contribution.js";
import { postgresEmptyDigPorts, type EmptyDigPorts } from "./empty-dig.js";
import { copyDigFacts, copyDigReader, heldDigOnSettle, sweepHeldCopies } from "./held-copy-dig.js";
import { postgresPathRewriteSources } from "./path-rewrite-sources.js";
import { closedRowsOf, ownPageLineOf } from "./own-page-rows.js";
import type { PathRewriteSweepSettings } from "./path-rewrite-sweep.js";
import { readReplayBook, readTrySubjects, waiveRedoneCalls } from "./run-replay.js";
import { configuredStepRoles, type ReturnedForSteps, type RunSeatedModels } from "./final-step-backups.js";

/**
 * THE PATH REWRITE, COMPOSED (dig-model revision task W3-7): the one function apps/runner/src/main.ts and the preview
 * practice (tools/preview-practice/practice-runner-composition.ts) both call, so the two hand the runner the same rewrite
 * (tests/unit/preview-practice-wiring-drift.test.ts). On the runner's own pool:
 *  - the sources in PostgreSQL (path-rewrite-sources.ts), the turns of 0134, each rewrite's text sealed under the DIG's
 *    run key (carrier identity.path_rewrite, the rewrite id its key), the dig's recorded calls as its replay book;
 *  - the writer is Claude Haiku 5.5 and the checker GLM (owner Q-D10), each the configured target of that model; the
 *    run's own claim-eligible members serve after settle (the snapshot's resolver), the configured ones in the sweep, where a dig's
 *    backups are only the configured members its own settings version seats;
 *  - the money: every call names the dig's run on the story lane at a PATH_REWRITE: site, so the target gateways charge
 *    it on the never-walled PATH_REWRITE seam (`buildPathRewriteCostEnvelopeSeam`, W3-2's `pathRewriteSeam`);
 *  - the sweep's list (0135) and the shared in-flight set, so the sweep never runs a second copy beside a live rewrite;
 *  - R22 decisions 2 and 3 (0138): each dig's turn held to its path's whole line, and once its row is stored the climb and the main
 *    answer (path-climb.ts), with the configured members, on the same in-flight set, with their own sweep; V4 start step, Task 55e: and
 *    once a dig under the main question of a path debate has its story, that main-answer update (`afterStory`), on the same set and sweep;
 *  - one book of delayed digs (path-climb.ts `delayedDigs`) for the tree and the public tree, so a dig whose result failed on our side is
 *    tried again by either sweep only after its growing wait.
 * Absent (undefined) when the configured targets hold no Haiku or no GLM: every settled run then writes its story as
 * before, rather than every dig ending FAILED for want of its two roles.
 */
export const PATH_REWRITE_WRITER_MODEL = "claude-haiku-5-5" as const;
export const PATH_REWRITE_CHECKER_MODEL = "zai-org/GLM-5.3-Flash" as const;

export type PathRewriteComposed = Readonly<{ settings: PathRewriteRunnerSettings; sweep: PathRewriteSweepSettings; treeSweep: TreeSweepSettings; publicTree: PublicTreeRunnerSettings;
  /** A dig in which its person received nothing gives back what it took (empty-dig.ts). */
  emptyDigs: EmptyDigPorts }>;

export function composePathRewrite(input: Readonly<{
  pool: Pool;
  /** The configured targets (their refs and models). */
  targets: readonly Readonly<{ providerRef: string; model: string }>[];
  /** The configured members in their order (the story writer's boot resolver's): the sweep's writer, checker and backups. */
  members: readonly Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>[];
  /** Decision 28: Anthropic's free token count (main.ts). */
  tokenCount?: TokenCounter;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the runner's run → version map's reader
   * (main.ts `pieceSettingsVersionOf`); the rewrite, the tree's levels and main-answer versions and a public dig's passed check each note the version of the run its calls were charged to. Absent: none (NULL).
   */
  settingsVersionOf?: (runId: string) => number | undefined;
  /**
   * The models each dig's own settings version seats: the backups of the sweep's rewrite, the climb, the main-answer update and the
   * contribution check are among them (final-step-backups.ts). Absent: any configured member.
   */
  seatedModelsOf?: RunSeatedModels;
  /** Another company's AIs take over the checks of a one-company dig's rewrite and of what follows it (final-step-backups.ts). Absent: nobody looks. */
  returned?: ReturnedForSteps;
  log: (event: string, detail: Record<string, unknown>) => void;
  /** 0196: the release this runner runs as; its public tree's sweep opens one more attempt per failed dig under it, once. Absent: none. */
  releaseKey?: string;
  /**
   * The server's PRIVATE_COPY_OFFERED (0256): a dig a person keeps on their private copy of a public debate is written onto the copy. Off
   * or absent (the default): no copy is read anywhere, and public digs and first debates run exactly as before.
   */
  privateCopyOffered?: boolean;
}>): PathRewriteComposed | undefined {
  const writerRoleRef = input.targets.find((target) => target.model === PATH_REWRITE_WRITER_MODEL)?.providerRef;
  const checkerRoleRef = input.targets.find((target) => target.model === PATH_REWRITE_CHECKER_MODEL)?.providerRef;
  if (writerRoleRef === undefined || checkerRoleRef === undefined) return undefined;
  const pool = input.pool;
  const roles = configuredStepRoles({ members: input.members, targets: input.targets, pool,
    ...(input.returned === undefined ? {} : { returned: input.returned }),
    ...(input.seatedModelsOf === undefined ? {} : { seatedModelsOf: input.seatedModelsOf }) });
  const inFlight = createPathRewriteInFlight();
  const delays = delayedDigs();
  const refreshSuggestions = refreshPathSuggestionsOnPool(pool);
  const suggestionStore = postgresPathSuggestionsStore(pool);
  const tokenCount = input.tokenCount === undefined ? {} : { tokenCount: input.tokenCount };
  // Task 57p: one reader of the run → version map for the rewrite, the tree and the public tree alike.
  const versionOf = input.settingsVersionOf === undefined ? {} : { settingsVersionOf: input.settingsVersionOf };
  // A turn a hidden page left open on a path holds the author's private digs there too, so they end it as the public lane does.
  const endLeftOpen = (parentRunId: string, positionRef: string) => endTurnsLeftOpen(publicTree, parentRunId, positionRef);
  const tree: TreeUpdateSettings = Object.freeze({ ports: postgresTreeUpdatePorts(pool, input.log), roles, writerRoleRef, checkerRoleRef, inFlight, delays, log: input.log, ...tokenCount, ...versionOf,
    endTurnsLeftOpen: endLeftOpen,
    // Owner Q-D8: a level a climb really changed gets its suggestions worked out again, each level its own set and call site.
    afterLevel: async (level, written) => {
      if (written === null) return;
      await refreshSuggestions(Object.freeze({ digRunId: level.digRunId, workItemId: written.workItemId, free: written.free, question: written.question,
        debateRunId: level.parentRunId, positionRef: level.positionRef, line: written.line, points: written.points, whatChanged: written.whatChanged,
        step: written.step, writer: written.writer, send: written.send, log: written.log }));
    } });
  // Decision 13: a dig on a public debate is a contribution, on its own pipeline (public-contribution.ts), read only from the public copy.
  // The one check's first AIs, wherever this runner has an address for them, whatever a dig's line-up seats (as the web step's readers).
  const checkSeats = Object.freeze({ checker: input.targets.find((target) => target.model === DIG_CHECK_MODEL)?.providerRef ?? null,
    offerReader: input.targets.find((target) => target.model === DIG_CHECK_OFFER_READER_MODEL)?.providerRef ?? null });
  // Without one of the two, the other reads what it wrote itself: said once, when the runner starts.
  if (checkSeats.checker === null || checkSeats.offerReader === null) {
    input.log("DIG_CHECK_SEAT_WITHOUT_ADDRESS", { checker: checkSeats.checker !== null, offerReader: checkSeats.offerReader !== null });
  }
  // While the private copy is offered: one reader of "is this run a dig of a copy" for the process (each answer kept for its run); the
  // public lane never advances such a dig, and the copies' own sweep runs after its own.
  const copies = input.privateCopyOffered === true ? copyDigReader(pool) : undefined;
  const privateCopy = copies === undefined ? undefined : Object.freeze({ isDig: copies.isDig, sweep: sweepHeldCopies });
  const publicTree: PublicTreeRunnerSettings = Object.freeze({ pool, roles, writerRoleRef, checkerRoleRef, checkSeats, inFlight, delays, log: input.log, ...tokenCount, ...versionOf,
    ...(input.releaseKey === undefined ? {} : { releaseKey: input.releaseKey }), ...(privateCopy === undefined ? {} : { privateCopy }) });
  const publicDig = publicDigOnSettle(publicTree, () => settings);
  const heldDig = copies === undefined ? undefined : heldDigOnSettle(publicTree, () => settings, copies);
  // A settled run's own copy: worked on without a claim when none could be asked for, as nobody comes back to it for 20 minutes.
  const ownClaim = programClaimOn(pool, input.log, "GO_ON");
  const settings: PathRewriteRunnerSettings = Object.freeze({
    ...tokenCount,
    ...versionOf,
    // A contribution, on its own pipeline; then, while the private copy is offered, a dig a person keeps on their copy (held-copy-dig.ts),
    // whose work goes only onto the copy.
    publicDig: heldDig === undefined ? publicDig : async (input, lease) => await publicDig(input, lease) || await heldDig(input, lease),
    // Neither buys a first debate's suggestions. When the copy's dig cannot be read, the dig's own row alone says whether it is one (only a
    // dig of a copy has it); when that cannot be read either, the run is taken for what it otherwise is, so a debate keeps its suggestions.
    isPublicDig: async (runId: string) => (await new PostgresPublicDebateRunnerRepository(pool).readContribution(runId)) !== null
      || (copies !== undefined && await copies.isDig(runId).catch(() => copies.byRow(runId).catch(() => false))),
    sources: postgresPathRewriteSources(pool),
    turns: new PostgresDigModelRunnerRepository(pool),
    seal: (digRunId: string, rewriteId: string, content: unknown) => withRunContentLease(pool, [digRunId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, digRunId, PATH_REWRITE_CARRIER, rewriteId, content);
      if (sealed === null) throw new TypedDomainError("PATH_REWRITE_ENCRYPTION_REQUIRED", "A rewrite is kept only under its dig's run key");
      return sealed;
    }),
    writerRoleRef,
    checkerRoleRef,
    replayBookOf: (runId: string, workItemId: string | readonly string[]) => readReplayBook(pool, runId, workItemId),
    waiveCalls: (runId: string, attemptIds: readonly string[]) => waiveRedoneCalls(pool, runId, attemptIds).then(() => undefined),
    trySubjectsOf: (runId: string, base: string) => readTrySubjects(pool, runId, base),
    // 0197: a private dig's later attempts (0196's rows), and the same tries kept for later as the climb's.
    attemptsOf: (digRunId: string) => new PostgresDigAttemptRunnerRepository(pool).read(digRunId),
    delays,
    log: input.log,
    inFlight,
    // The AI's suggestions on the dig's own paths, told what the whole debate already investigated: asked once the row is stored,
    // beside the climb, each set kept in the suggestions store.
    suggest: writeOwnPathSuggestionsOnPool(pool),
    // Owner Q-D8, and a first debate's own (0141).
    refreshSuggestions,
    firstDebateSuggestions: Object.freeze({ store: suggestionStore, read: firstDebateSuggestionFacts(pool) }),
    line: new PostgresTreeUpdateRunnerRepository(pool),
    ownPageLineOf: (runId, entries) => ownPageLineOf(pool, runId, entries, input.log),
    closedRowsOf: (entries) => closedRowsOf(pool, entries),
    endTurnsLeftOpen: endLeftOpen,
    claim: ownClaim,
    afterStored: (digRunId, lease, alongside, mine) => advanceTree(mine === undefined ? tree : treeWhile(tree, mine), digRunId, lease, alongside),
    // V4 start step, Task 55e: a dig under the main question of a path debate updates the main answer once its story is written.
    // Another program's sweep lists such a dig too: whichever holds it writes the update.
    afterStory: (runId, lease, alongside) => ownClaim(runId, (mine) => advanceAfterStory(treeWhile(tree, mine), runId, leaseWhile(mine, lease), alongside))
  });
  const picks = new PostgresDigPicksRunnerRepository(pool);
  return Object.freeze({
    settings,
    publicTree,
    emptyDigs: postgresEmptyDigPorts(pool, { ...(input.privateCopyOffered === true ? { copies: copyDigFacts(pool) } : {}), log: input.log }),
    sweep: Object.freeze({
      rewrite: settings,
      list: (before: Date, limit: number) => picks.readUnwritten(before, limit),
      roles,
      claim: programClaimOn(pool, input.log)
    }),
    // Beside each climb it walks, the dig's own suggestions a stopped runner left unwritten, and a failed set asked again.
    treeSweep: Object.freeze({ tree, list: (since: Date, before: Date, limit: number) => readRecentTreeDigs(pool, since, before, limit),
      owed: (digRunId: string, askAgain: boolean) => owedDigSuggestions(settings, roles, suggestionStore, digRunId, askAgain) })
  });
}
