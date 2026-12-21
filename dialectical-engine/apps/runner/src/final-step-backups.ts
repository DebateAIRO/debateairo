import { receiptIsOneCompany } from "@debateai/budget";
import type { Pool } from "@debateai/db";
import type { ProviderGateway } from "@debateai/providers";
import type { StoryBackupCandidate, StoryBackupMaker, StoryRoleMaker } from "@debateai/story";
import type { PathRewriteRoles } from "./path-rewrite.js";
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
 * targets); a member with no known model is left out, since it cannot be shown to be seated. `seated` null: every member, unchanged.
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
    return model !== undefined && seats.has(model);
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
    ...(input.pool === undefined ? {} : { oneCompanyOf: oneCompanySeatsReader(input.pool, members) })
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
}>;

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
 * (any but the writer and the checker), and no backup checker. Every other run: the named writer and checker (`writerRef`,
 * `checkerRef`) and today's backups. `writer` or `checker` null: the step's role is unavailable, as before.
 */
export async function finalStepSeatsOf(roles: PathRewriteRoles, runId: string, free: boolean, writerRef: string, checkerRef: string): Promise<Readonly<{
  writer: StoryRoleMaker | null;
  checker: StoryRoleMaker | null;
  backupCandidates: readonly StoryBackupCandidate[];
  backupMakers: readonly StoryBackupMaker[] | undefined;
  /** Spread into the write: a one-company run's same-company backup writers and its empty list of backup checkers; nothing otherwise. */
  oneCompany: Readonly<{ backupSameCompany?: true; checkerBackups?: Readonly<{ candidates: readonly StoryBackupCandidate[] }> }>;
}>> {
  const own = roles.oneCompanyOf === undefined ? null : await roles.oneCompanyOf(runId);
  if (own !== null) {
    return Object.freeze({ writer: own.writer, checker: own.checker, backupCandidates: own.members,
      backupMakers: Object.freeze(own.members.map((member) => Object.freeze({ providerRef: member.providerRef, maker: member.maker }))),
      oneCompany: Object.freeze({ backupSameCompany: true as const, checkerBackups: Object.freeze({ candidates: Object.freeze([]) }) }) });
  }
  return Object.freeze({ writer: roles.resolveProvider?.(writerRef) ?? null, checker: roles.resolveProvider?.(checkerRef) ?? null,
    backupCandidates: backupCandidatesOfRun(roles, runId, free), backupMakers: roles.backupMakers, oneCompany: Object.freeze({}) });
}

/**
 * The backups of one run's final step: the members its own settings seat, when the roles can say (`configuredStepRoles`); otherwise
 * the roles' one list, which is already the run's own when the roles are its snapshot's.
 */
export function backupCandidatesOfRun(roles: PathRewriteRoles, runId: string, free: boolean): readonly StoryBackupCandidate[] {
  return roles.backupCandidatesOf?.(runId, free) ?? roles.backupCandidates ?? [];
}
