import type { ProviderGateway } from "@debateai/providers";
import type { StoryBackupCandidate } from "@debateai/story";
import type { PathRewriteRoles } from "./path-rewrite.js";
import type { RunnerSettingsCache, RunSettingsVersions } from "./run-settings.js";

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
    })
  });
}

/**
 * The backups of one run's final step: the members its own settings seat, when the roles can say (`configuredStepRoles`); otherwise
 * the roles' one list, which is already the run's own when the roles are its snapshot's.
 */
export function backupCandidatesOfRun(roles: PathRewriteRoles, runId: string, free: boolean): readonly StoryBackupCandidate[] {
  return roles.backupCandidatesOf?.(runId, free) ?? roles.backupCandidates ?? [];
}
