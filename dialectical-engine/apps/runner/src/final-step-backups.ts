import { randomUUID } from "node:crypto";
import { receiptIsOneCompany } from "@debateai/budget";
import type { DiscoveredPanelMember, Pool } from "@debateai/db";
import { modelKeptFromText, type ProviderGateway } from "@debateai/providers";
import type { StoryBackupCandidate, StoryBackupMaker, StoryCheckerBackups, StoryRoleMaker } from "@debateai/story";
import { neverAsked, notAskedAsFailed, type OtherCompanyCheckers } from "./other-company-checkers.js";
import type { PathRewriteRoles } from "./path-rewrite.js";
import type { ReturningCompanies } from "./returning-companies.js";
import type { ReplayBook } from "./run-replay.js";
import type { RunnerSettingsCache, RunSettingsVersions } from "./run-settings.js";
import { oneCompanyFinalSeatsOf } from "./shape-seats.js";

/**
 * WHO MAY STAND IN AT A RUN'S FINAL STEPS.
 *
 * The report, a public report, a main-answer update, a dig's path rewrite run by the sweep, a climb's level and the check on a public
 * contribution are composed once per runner, over every target the runner has configured. Those targets serve every settings version
 * the runner still runs, so they include builds a newer version no longer seats (a model a newer build replaced, or one its provider
 * stopped serving to us). When such a step's writer or checker cannot finish, its backup is taken only among the members whose model
 * the run's OWN settings version seats, on the run's plan side. A build the run's version does not seat has no line in that version's
 * thinking table, so it would run at its row's default level; and once it failed, its company would be excluded, so the build the
 * version does seat would never be asked.
 *
 * The companies the pick excludes are still read from every configured member (`backupMakers`), so a role whose own build is left
 * out here still excludes its company.
 */

/**
 * The models a run's own settings version seats on the run's plan side: its Free roster for a run on Free, its premium roster
 * otherwise. Null: no line-up applies (local mode, or a hosted runner without the preview), and every configured member may stand in.
 */
export type RunSeatedModels = (runId: string, free: boolean) => readonly string[] | null;

/**
 * The seated models of a run, read from the run → version map and the per-version cache (main.ts and the practice runner build one).
 * A run this process holds no version for, or whose version is not loaded, reads the site version's rosters. Null where the version
 * read has no preview line-up.
 */
export function runSeatedModelsOf(
  cache: Pick<RunnerSettingsCache, "loaded">,
  versions: Pick<RunSettingsVersions, "versionOf">,
  siteVersion: number
): RunSeatedModels {
  return (runId: string, free: boolean): readonly string[] | null => {
    const own = versions.versionOf(runId);
    const settings = (own === undefined ? undefined : cache.loaded(own)) ?? cache.loaded(siteVersion);
    const lineUp = settings?.previewConfig;
    if (lineUp === undefined) return null;
    return free ? lineUp.free_model_ids : lineUp.premium_model_ids;
  };
}

/**
 * The members whose model is among `seated`, in the members' own order. `modelOf` maps a member's ref to its model (the configured
 * targets); a member with no known model is left out, since it cannot be shown to be seated, and so is one that may not be asked, since its
 * refusal would use up the step's one stand-in. `seated` null: every member, unchanged.
 */
export function seatedBackupCandidates<M extends Readonly<{ providerRef: string }>>(
  members: readonly M[],
  modelOf: ReadonlyMap<string, string>,
  seated: readonly string[] | null
): readonly M[] {
  if (seated === null) return members;
  const seats = new Set(seated);
  return Object.freeze(members.filter((member) => {
    const model = modelOf.get(member.providerRef);
    return model !== undefined && seats.has(model) && !modelKeptFromText(model);
  }));
}

type ConfiguredMember = Readonly<{ provider: ProviderGateway; providerRef: string; maker: string }>;

/**
 * The roles a final step composed over the runner's configured members hands its steps: any configured member resolves for a named
 * writer or checker; every member's company is known to the backup rule; the members in their configured order are the backups when
 * no run is named. With `seatedModelsOf`, a run's backups are only the members its own settings version seats (`backupCandidatesOf`).
 */
export function configuredStepRoles(input: Readonly<{
  members: readonly ConfiguredMember[];
  targets: readonly Readonly<{ providerRef: string; model: string }>[];
  seatedModelsOf?: RunSeatedModels;
  /** The runner's pool, to read a run's receipt and panel for its one-company seats (`oneCompanyOf`). Absent: none, today's roles. */
  pool?: Pick<Pool, "query">;
  /** Whether another company's AIs can be reached again, for a one-company run's checks (`returnedForSteps`). Absent: nobody looks. */
  returned?: ReturnedForSteps;
}>): PathRewriteRoles {
  const members = Object.freeze([...input.members]);
  const modelOf: ReadonlyMap<string, string> = new Map(input.targets.map((target) => [target.providerRef, target.model] as const));
  const seatedModelsOf = input.seatedModelsOf;
  return Object.freeze({
    resolveProvider: (roleRef: string) => {
      const member = members.find((candidate) => candidate.providerRef === roleRef);
      return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef };
    },
    backupCandidates: members,
    backupMakers: Object.freeze(members.map((member) => Object.freeze({ providerRef: member.providerRef, maker: member.maker }))),
    ...(seatedModelsOf === undefined ? {} : {
      backupCandidatesOf: (runId: string, free: boolean) => seatedBackupCandidates(members, modelOf, seatedModelsOf(runId, free))
    }),
    ...(input.pool === undefined ? {} : { oneCompanyOf: oneCompanySeatsReader(input.pool, members) }),
    ...(input.pool === undefined || input.returned === undefined ? {} : { returnedFor: returnedReader(input.pool, members, input.returned) })
  });
}

/**
 * The seats of a final step of a run admitted on the AIs of ONE company (its receipt's `one_company` member): its panel's members this
 * runner configures, in the panel's order, each with its model; the writer and the checker as the run's own final answers had them
 * (`oneCompanyFinalSeatsOf`: the writer from the company, the checker another model of it where there is one, else the same one). Null
 * for every other run (its receipt says several companies): today's roles. A one-company run none of whose members this runner holds
 * has no writer and no checker (the step's own "role unavailable").
 */
export type OneCompanyStepSeats = Readonly<{
  writer: StoryRoleMaker | null;
  checker: StoryRoleMaker | null;
  members: readonly StoryBackupCandidate[];
  /** Who takes the check over when `checker` fails, in the order they are asked: a step of a run whose own story had such a list. Absent: nobody. */
  nextCheckers?: readonly StoryBackupCandidate[];
}>;

/** The runner's one noticing of returned companies and its one book of how their AIs are asked; both are the debates' own. */
export type ReturnedForSteps = Readonly<{ companies: Pick<ReturningCompanies, "pickup">; checkers: Pick<OtherCompanyCheckers, "askableNow" | "guarded"> }>;
/** The AIs of other companies that can check one step now, first asked first; `over` once the step has no more checks. */
export type ReturnedCheckers = Readonly<{ checkers: readonly StoryBackupCandidate[]; over: () => void }>;
const NOBODY_BACK: ReturnedCheckers = Object.freeze({ checkers: Object.freeze([]), over: () => undefined });

/**
 * How long a step waits to learn whether another company is back. A probe is one word, answered within seconds or refused at once; a
 * vendor that leaves it hanging does not hold the step, which its own company then checks.
 */
export const RETURNED_LOOK_WAIT_MS = 30 * 1_000;

/**
 * Who of another company can check a step done after its run ended. Each step is a pickup of its own: one look, waited for at most
 * `RETURNED_LOOK_WAIT_MS`, that reads the site's records first, so steps close to each other share one probe. The calls go through the
 * debates' own book, one send each. A look that fails costs the step nothing.
 */
function returnedReader(pool: Pick<Pool, "query">, members: readonly ConfiguredMember[], returned: ReturnedForSteps) {
  return async (runId: string): Promise<ReturnedCheckers> => {
    const row = await pool.query<{ basis: unknown; panel: unknown }>(
      "SELECT envelope_basis AS basis, discovered_panel AS panel FROM core.run WHERE run_id = $1", [runId]).then((read) => read.rows[0], () => undefined);
    if (row === undefined || !receiptIsOneCompany(row.basis) || !Array.isArray(row.panel)) return NOBODY_BACK;
    const step = `${runId}:${randomUUID()}`;
    const watch = returned.companies.pickup({ runId, knownAs: step, envelopeBasis: row.basis, panel: row.panel as readonly Pick<DiscoveredPanelMember, "maker">[] });
    let waited: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([watch.firstLook, new Promise<void>((resolve) => { waited = setTimeout(resolve, RETURNED_LOOK_WAIT_MS); })]);
    clearTimeout(waited);
    const checkers = returned.checkers.askableNow(step).flatMap((ai) => {
      const member = members.find((candidate) => candidate.providerRef === ai.providerRef);
      return member === undefined ? [] : [Object.freeze({ providerRef: member.providerRef, maker: member.maker,
        provider: notAskedAsFailed(returned.checkers.guarded(step, member.providerRef, member.provider)) })];
    });
    if (checkers.length === 0) watch.ended();
    return checkers.length === 0 ? NOBODY_BACK : Object.freeze({ checkers: Object.freeze(checkers), over: () => { watch.ended(); } });
  };
}

function oneCompanySeatsReader(pool: Pick<Pool, "query">, members: readonly ConfiguredMember[]) {
  return async (runId: string): Promise<OneCompanyStepSeats | null> => {
    const row = (await pool.query<{ basis: unknown; panel: unknown }>(
      "SELECT envelope_basis AS basis, discovered_panel AS panel FROM core.run WHERE run_id = $1", [runId])).rows[0];
    if (row === undefined || !receiptIsOneCompany(row.basis)) return null;
    const panel = Array.isArray(row.panel) ? row.panel as readonly Readonly<Record<string, unknown>>[] : [];
    const held = panel.flatMap((entry) => {
      const member = members.find((candidate) => candidate.providerRef === entry.provider_ref);
      return member === undefined || typeof entry.model_id !== "string" ? [] : [Object.freeze({ ...member, model: entry.model_id })];
    });
    const seats = oneCompanyFinalSeatsOf(held);
    const roleOf = (member: (typeof held)[number] | undefined): StoryRoleMaker | null =>
      member === undefined ? null : Object.freeze({ provider: member.provider, providerRef: member.providerRef });
    return Object.freeze({ writer: roleOf(seats?.writer), checker: roleOf(seats?.checker),
      members: Object.freeze(held.map((member) => Object.freeze({ provider: member.provider, providerRef: member.providerRef, maker: member.maker }))) });
  };
}

/**
 * Who writes, checks and stands in at one run's final step (a report, a dig's rewrite, a climb's level, a main-answer update). A run
 * admitted on the AIs of one company keeps to that company (`oneCompanyOf`): its own writer and checker, backup writers of the company
 * (any but the writer and the checker), and no backup checker beyond `nextCheckers`. Every other run: the named writer and checker (`writerRef`,
 * `checkerRef`) and today's backups. `writer` or `checker` null: the step's role is unavailable, as before.
 */
export async function finalStepSeatsOf(roles: PathRewriteRoles, runId: string, free: boolean, writerRef: string, checkerRef: string): Promise<Readonly<{
  writer: StoryRoleMaker | null;
  checker: StoryRoleMaker | null;
  backupCandidates: readonly StoryBackupCandidate[];
  backupMakers: readonly StoryBackupMaker[] | undefined;
  /** Spread into the write: a one-company run's same-company backup writers and its own list of backup checkers; nothing otherwise. */
  oneCompany: Readonly<{ backupSameCompany?: true; checkerBackups?: StoryCheckerBackups }>;
}>> {
  const own = roles.oneCompanyOf === undefined ? null : await roles.oneCompanyOf(runId);
  if (own !== null) {
    return Object.freeze({ writer: own.writer, checker: own.checker, backupCandidates: own.members,
      backupMakers: Object.freeze(own.members.map((member) => Object.freeze({ providerRef: member.providerRef, maker: member.maker }))),
      oneCompany: Object.freeze({ backupSameCompany: true as const, checkerBackups: ownListOf(own.nextCheckers ?? []) }) });
  }
  return Object.freeze({ writer: roles.resolveProvider?.(writerRef) ?? null, checker: roles.resolveProvider?.(checkerRef) ?? null,
    backupCandidates: backupCandidatesOfRun(roles, runId, free), backupMakers: roles.backupMakers, oneCompany: Object.freeze({}) });
}

/** A one-company step's backup checkers: its own list, asked in its order. */
const ownListOf = (candidates: readonly StoryBackupCandidate[]): StoryCheckerBackups => candidates.length === 0
  ? Object.freeze({ candidates: Object.freeze([]) }) : Object.freeze({ candidates: Object.freeze([...candidates]), sameCompany: true as const });

/** A check's call site, whichever of these steps it is of, a backup checker's included. */
const STEP_CHECK_SITE = /:(?:CHECKER|ANSWER_CHECK|STORY_CHECK):/u;

export type CheckedStepSeats = Awaited<ReturnType<typeof finalStepSeatsOf>> & Readonly<{
  /** The seats once the step's earlier answers are read: who already answered a check of it comes first, its answers being on record. */
  resumedFrom: (book: Pick<ReplayBook, "answeredBy"> | null) => Pick<Awaited<ReturnType<typeof finalStepSeatsOf>>, "checker" | "oneCompany">;
  /** The step has no more checks. */
  over: () => void;
}>;

/**
 * The seats of a final step that is checked (`finalStepSeatsOf`), with the checking of a one-company run's step taken over by the AIs of
 * another company that can be reached again: they come first, the company's own checker last. The company keeps writing. Nobody back, and
 * every other run: the seats as they are.
 */
export async function checkedStepSeatsOf(roles: PathRewriteRoles, runId: string, free: boolean, writerRef: string, checkerRef: string): Promise<CheckedStepSeats> {
  const seats = await finalStepSeatsOf(roles, runId, free, writerRef, checkerRef);
  const nobody: CheckedStepSeats = Object.freeze({ ...seats, resumedFrom: () => seats, over: () => undefined });
  const { writer, checker } = seats;
  if (seats.oneCompany.backupSameCompany !== true || writer === null || checker === null || roles.returnedFor === undefined) return nobody;
  const { checkers: back, over } = await roles.returnedFor(runId);
  const makerOf = (providerRef: string): string => roles.backupMakers?.find((member) => member.providerRef === providerRef)?.maker ?? "";
  const listOf = (answered: readonly string[]): Readonly<{ checker: StoryRoleMaker; oneCompany: typeof seats.oneCompany }> => {
    const own = [{ ...checker, maker: makerOf(checker.providerRef) }, ...seats.oneCompany.checkerBackups?.candidates ?? []];
    const list = [...back, ...own];
    // An AI that answered a check of an earlier try stands in the list for its answers on record, reachable now or not.
    const first = answered.flatMap((ref) => {
      const listed = list.find((candidate) => candidate.providerRef === ref);
      const known = listed === undefined ? roles.resolveProvider?.(ref) ?? null : null;
      return listed !== undefined ? [listed] : known === null ? [] : [{ provider: notAskedAsFailed(neverAsked(ref)), providerRef: ref, maker: makerOf(ref) }];
    });
    const [now, ...next] = [...new Map([...first, ...list].map((candidate) => [candidate.providerRef, candidate] as const)).values()];
    return Object.freeze({ checker: Object.freeze({ provider: now!.provider, providerRef: now!.providerRef }),
      oneCompany: Object.freeze({ backupSameCompany: true as const, checkerBackups: ownListOf(next) }) });
  };
  return Object.freeze({ ...seats, ...listOf([]), over, resumedFrom: (book: Pick<ReplayBook, "answeredBy"> | null) => listOf(book?.answeredBy((key) => STEP_CHECK_SITE.test(key)) ?? []) });
}

/**
 * The backups of one run's final step: the members its own settings seat, when the roles can say (`configuredStepRoles`); otherwise
 * the roles' one list, which is already the run's own when the roles are its snapshot's.
 */
export function backupCandidatesOfRun(roles: PathRewriteRoles, runId: string, free: boolean): readonly StoryBackupCandidate[] {
  return roles.backupCandidatesOf?.(runId, free) ?? roles.backupCandidates ?? [];
}
