// tests/unit/final-step-backups.test.ts
// Who may stand in at a run's final steps (apps/runner/src/final-step-backups.ts): a backup writer or checker is one of the
// configured members whose model the run's OWN settings version seats, on the run's plan side, in the configured order. A model a
// newer build replaced stays a backup for the runs of the older version that seats it; a run with no version known reads the site
// version's rosters; with no line-up at all every configured member may stand in, as before. Made-up runs and versions.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ProviderGateway } from "@debateai/providers";
import { pickBackupChecker } from "@debateai/story";
import {
  backupCandidatesOfRun, configuredStepRoles, runSeatedModelsOf, seatedBackupCandidates, finalStepSeatsOf
} from "../../apps/runner/src/final-step-backups.js";
import { createRunSettingsVersions, type RunnerVersionSettings } from "../../apps/runner/src/run-settings.js";

const GLM = "zai-org/GLM-5.3-Flash";
const HAIKU = "claude-haiku-5-5";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const DEEPSEEK_REPLACED = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";

const gateway: ProviderGateway = { call: async () => { throw new Error("test: never called"); } };
const member = (providerRef: string, maker: string) => Object.freeze({ provider: gateway, providerRef, maker });
/** The runner's configured members, the older DeepSeek build before the newer one, as a runner that still serves older debates has them. */
const MEMBERS = Object.freeze([member("ref-haiku", "Anthropic"), member("ref-glm", "Z.AI"), member("ref-deepseek-replaced", "DeepSeek"),
  member("ref-deepseek", "DeepSeek"), member("ref-mimo", "Xiaomi")]);
const TARGETS = Object.freeze([{ providerRef: "ref-haiku", model: HAIKU }, { providerRef: "ref-glm", model: GLM },
  { providerRef: "ref-deepseek-replaced", model: DEEPSEEK_REPLACED }, { providerRef: "ref-deepseek", model: DEEPSEEK }, { providerRef: "ref-mimo", model: MIMO }]);
const refsOf = (members: readonly Readonly<{ providerRef: string }>[]) => members.map((entry) => entry.providerRef);

/** A loaded version's settings, with only the line-up the rule reads (undefined: a version with no preview line-up). */
const withLineUp = (lineUp: Readonly<{ free_model_ids: readonly string[]; premium_model_ids: readonly string[] }> | undefined) =>
  Object.freeze({ previewConfig: lineUp }) as unknown as RunnerVersionSettings;
/** Version 40 still seats the older build; version 46 seats the newer one, and MiMo on paid plans only. Version 46 is the site's. */
const VERSIONS: ReadonlyMap<number, RunnerVersionSettings> = new Map([
  [40, withLineUp({ free_model_ids: [GLM, DEEPSEEK_REPLACED], premium_model_ids: [GLM, DEEPSEEK_REPLACED, MIMO] })],
  [46, withLineUp({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [HAIKU, GLM, DEEPSEEK, MIMO] })]
]);
const cache = Object.freeze({ loaded: (version: number) => VERSIONS.get(version) });

function mapped(entries: readonly (readonly [string, number])[]) {
  const versions = createRunSettingsVersions({ log: () => undefined });
  for (const [runId, version] of entries) versions.set(runId, version);
  return versions;
}

describe("seatedBackupCandidates: the members whose model is seated, in their own order", () => {
  const modelOf = new Map(TARGETS.map((target) => [target.providerRef, target.model] as const));

  it("keeps only the seated models' members, in the configured order", () => {
    expect(refsOf(seatedBackupCandidates(MEMBERS, modelOf, [MIMO, DEEPSEEK, GLM]))).toEqual(["ref-glm", "ref-deepseek", "ref-mimo"]);
  });

  it("leaves out a member whose model no target names: it cannot be shown to be seated", () => {
    const extra = [...MEMBERS, member("ref-unknown", "Unknown")];
    expect(refsOf(seatedBackupCandidates(extra, modelOf, [GLM, DEEPSEEK]))).toEqual(["ref-glm", "ref-deepseek"]);
  });

  it("leaves out an AI that may not be asked, though the version seats it: its refusal would use up the step's one stand-in", () => {
    const [qwen, nanoGpt] = ["Qwen/Qwen3.8-Flash", "openai/gpt-6-luna"];
    const more = [member("ref-nanogpt", "OpenAI"), member("ref-qwen", "Alibaba"), ...MEMBERS];
    const models = new Map([...modelOf, ["ref-nanogpt", nanoGpt], ["ref-qwen", qwen]]);
    expect(refsOf(seatedBackupCandidates(more, models, [nanoGpt, qwen, GLM, MIMO]))).toEqual(["ref-glm", "ref-mimo"]);
  });

  it("no seated list (no line-up): every member, the very same list", () => {
    expect(seatedBackupCandidates(MEMBERS, modelOf, null)).toBe(MEMBERS);
  });
});

describe("runSeatedModelsOf: the run's own version's roster on its plan side", () => {
  it("a run on the site's version: its premium roster when paid, its Free roster when Free", () => {
    const seatedOf = runSeatedModelsOf(cache, mapped([["run-new", 46]]), 46);
    expect(seatedOf("run-new", false)).toEqual([HAIKU, GLM, DEEPSEEK, MIMO]);
    expect(seatedOf("run-new", true)).toEqual([GLM, DEEPSEEK]);
  });

  it("a run on an older version keeps that version's roster, the replaced build included", () => {
    const seatedOf = runSeatedModelsOf(cache, mapped([["run-old", 40]]), 46);
    expect(seatedOf("run-old", false)).toEqual([GLM, DEEPSEEK_REPLACED, MIMO]);
  });

  it("a run with no version held here, or whose version is not loaded, reads the site version's rosters", () => {
    const seatedOf = runSeatedModelsOf(cache, mapped([["run-unloaded", 52]]), 46);
    expect(seatedOf("run-unmapped", false)).toEqual([HAIKU, GLM, DEEPSEEK, MIMO]);
    expect(seatedOf("run-unloaded", true)).toEqual([GLM, DEEPSEEK]);
  });

  it("no line-up (local mode, or a hosted runner without the preview): null, for every run", () => {
    const none = Object.freeze({ loaded: (version: number) => (version === 7 ? withLineUp(undefined) : undefined) });
    const seatedOf = runSeatedModelsOf(none, mapped([["run-local", 7]]), 7);
    expect(seatedOf("run-local", false)).toBeNull();
    expect(seatedOf("run-unmapped", true)).toBeNull();
    // A runner whose site version is not loaded either has nothing to read: no filter.
    expect(runSeatedModelsOf(Object.freeze({ loaded: () => undefined }), mapped([]), 7)("run-any", false)).toBeNull();
  });
});

describe("configuredStepRoles and backupCandidatesOfRun: a run's backups are its own version's seated members", () => {
  const seatedOf = runSeatedModelsOf(cache, mapped([["run-new", 46], ["run-old", 40]]), 46);
  const roles = configuredStepRoles({ members: MEMBERS, targets: TARGETS, seatedModelsOf: seatedOf });

  it("a run on the newer version: the newer DeepSeek build only, never the older one configured before it", () => {
    expect(refsOf(backupCandidatesOfRun(roles, "run-new", false))).toEqual(["ref-haiku", "ref-glm", "ref-deepseek", "ref-mimo"]);
    // A Free run is never handed a model seated only on paid plans.
    expect(refsOf(backupCandidatesOfRun(roles, "run-new", true))).toEqual(["ref-glm", "ref-deepseek"]);
  });

  it("a run on the older version that seats the replaced build: that build stays its backup, and the newer one is not", () => {
    expect(refsOf(backupCandidatesOfRun(roles, "run-old", false))).toEqual(["ref-glm", "ref-deepseek-replaced", "ref-mimo"]);
  });

  it("every configured member still resolves for a named role, and every member's company stays known to the pick", () => {
    expect(roles.resolveProvider?.("ref-deepseek-replaced")).toEqual({ provider: gateway, providerRef: "ref-deepseek-replaced" });
    expect(roles.backupMakers).toEqual(MEMBERS.map((entry) => ({ providerRef: entry.providerRef, maker: entry.maker })));
    expect(refsOf(roles.backupCandidates ?? [])).toEqual(refsOf(MEMBERS));
  });

  it("a role whose own build is no candidate still excludes its company: the pick reads every configured member's company", () => {
    // The draft written by the older DeepSeek build (a role the run's version does not seat), GLM's check failed: on a Free run the
    // only seated member left is DeepSeek's newer build, of the writer's own company, so nobody may check.
    const pick = (free: boolean) => pickBackupChecker({ candidates: backupCandidatesOfRun(roles, "run-new", free), writerRef: "ref-deepseek-replaced",
      checkerRef: "ref-glm", makers: roles.backupMakers });
    expect(pick(true)).toBeNull();
    // On a paid run the first seated member of a third company checks, never DeepSeek's newer build.
    expect(pick(false)?.providerRef).toBe("ref-haiku");
  });

  it("without the seated models (and so with no line-up): every configured member, in its order, for every run", () => {
    const plain = configuredStepRoles({ members: MEMBERS, targets: TARGETS });
    expect(plain.backupCandidatesOf).toBeUndefined();
    expect(refsOf(backupCandidatesOfRun(plain, "run-new", false))).toEqual(refsOf(MEMBERS));
    const local = configuredStepRoles({ members: MEMBERS, targets: TARGETS, seatedModelsOf: () => null });
    expect(refsOf(backupCandidatesOfRun(local, "run-new", true))).toEqual(refsOf(MEMBERS));
  });

  it("roles that are the run's own snapshot keep their one list; roles with none give none", () => {
    const own = Object.freeze({ backupCandidates: [MEMBERS[3]!, MEMBERS[4]!] });
    expect(refsOf(backupCandidatesOfRun(own, "run-new", false))).toEqual(["ref-deepseek", "ref-mimo"]);
    expect(backupCandidatesOfRun({}, "run-new", false)).toEqual([]);
  });
});

describe("the runner hands every composition with final steps its runs' seated models", () => {
  const flat = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\s+/gu, " ");
  const callOf = (source: string, opening: string) => {
    const at = source.indexOf(opening);
    expect(at, opening).toBeGreaterThan(0);
    return source.slice(at, source.indexOf("});", at));
  };

  it("main.ts: the path rewrite (its sweep, tree and public tree), the closing and the public report", () => {
    const main = flat("apps/runner/src/main.ts");
    expect(main).toContain("const runSeatedModels = runSeatedModelsOf(runnerSettings, runSettingsVersions, environment.REGISTER_VERSION);");
    for (const opening of ["const pathRewrite = composePathRewrite({", "const investigationCloseComposed = composeInvestigationClose({",
      "const publicReports = composePublicReport({"]) {
      expect(callOf(main, opening), opening).toContain("seatedModelsOf: runSeatedModels");
    }
  });

  it("the preview practice: its path rewrite and its closing, as main.ts", () => {
    const practice = flat("tools/preview-practice/practice-runner-composition.ts");
    for (const opening of ["const pathRewrite = composePathRewrite({", "const investigationClose = composeInvestigationClose({"]) {
      expect(callOf(practice, opening), opening).toContain("seatedModelsOf: runSeatedModels");
    }
  });
});

/**
 * A final step of a run admitted on the AIs of one company (a report, a dig's rewrite, a climb's level, a main-answer update) keeps to
 * that company: the run's panel members this runner holds, its writer and its checker as its own answers had them, those members as
 * backup writers and no backup checker. Any other run: the named writer and checker and today's backups.
 */
describe("finalStepSeatsOf: one company's run keeps to its company", () => {
  const gateway = (): ProviderGateway => ({ call: async () => { throw new Error("unused"); } });
  const member = (providerRef: string, maker: string) => Object.freeze({ provider: gateway(), providerRef, maker });
  const members = [member("ref-haiku", "Anthropic"), member("ref-glm", "Z.AI"), member("ref-ds", "DeepSeek"), member("ref-ds-older", "DeepSeek")];
  const targets = [{ providerRef: "ref-haiku", model: "claude-haiku-5-5" }, { providerRef: "ref-glm", model: "zai-org/GLM-5.3-Flash" },
    { providerRef: "ref-ds", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017" }, { providerRef: "ref-ds-older", model: "deepseek-ai/DeepSeek-V4.1-Flash" }];
  const panel = [{ provider_ref: "ref-ds", model_id: "deepseek-ai/DeepSeek-V4.1-Flash-1017" }, { provider_ref: "ref-ds-older", model_id: "deepseek-ai/DeepSeek-V4.1-Flash" }];
  const poolOf = (basis: unknown) => ({ query: async () => ({ rows: [{ basis, panel }] }) }) as never;

  it("one company: its two models write and check, both are its backup writers, with no backup checker; several: as before", async () => {
    const one = await finalStepSeatsOf(configuredStepRoles({ members, targets, pool: poolOf({ one_company: true }) }), "run-1", false, "ref-haiku", "ref-glm");
    expect([one.writer?.providerRef, one.checker?.providerRef]).toEqual(["ref-ds", "ref-ds-older"]);
    expect(one.backupCandidates.map((candidate) => candidate.providerRef)).toEqual(["ref-ds", "ref-ds-older"]);
    expect(one.oneCompany).toEqual({ backupSameCompany: true, checkerBackups: { candidates: [] } });
    const several = await finalStepSeatsOf(configuredStepRoles({ members, targets, pool: poolOf({}) }), "run-2", false, "ref-haiku", "ref-glm");
    expect([several.writer?.providerRef, several.checker?.providerRef]).toEqual(["ref-haiku", "ref-glm"]);
    expect(several.backupCandidates.map((candidate) => candidate.providerRef)).toEqual(["ref-haiku", "ref-glm", "ref-ds", "ref-ds-older"]);
    expect(several.oneCompany).toEqual({});
    // No pool (a composition that reads no run): today's roles for every run.
    const none = await finalStepSeatsOf(configuredStepRoles({ members, targets }), "run-3", false, "ref-haiku", "ref-glm");
    expect(none.writer?.providerRef).toBe("ref-haiku");
  });

  it("one company none of whose members this runner holds: no writer and no checker (the step's own role unavailable)", async () => {
    const seats = await finalStepSeatsOf(configuredStepRoles({ members: members.slice(0, 2), targets, pool: poolOf({ one_company: true }) }),
      "run-4", false, "ref-haiku", "ref-glm");
    expect([seats.writer, seats.checker, seats.backupCandidates]).toEqual([null, null, []]);
  });
});
