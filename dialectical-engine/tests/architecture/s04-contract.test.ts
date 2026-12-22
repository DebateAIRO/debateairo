import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { CLAIM_TYPES } from "@debateai/kernel";

const migrationUrl = new URL("../../migrations/0004_s04.sql", import.meta.url);
const reworkMigrationUrl = new URL("../../migrations/0005_s04_rework.sql", import.meta.url);

describe("S04 DDL and runtime attachment contract", () => {
  it("FX-LG-16 carries claim typing, parse/schema distinction, and the full reduced receipt", async () => {
    const sql = `${await readFile(migrationUrl, "utf8")}\n${await readFile(reworkMigrationUrl, "utf8")}`;
    for (const claimType of CLAIM_TYPES) expect(sql).toContain(`'${claimType}'`);
    for (const status of ["PARSE_FAILED", "SCHEMA_FAILED"]) expect(sql).toContain(`'${status}'`);
    for (const column of [
      "uncertainty_ladder_position", "uncertainty_drivers", "score_caps", "holes",
      "branch_identifier", "reducer_version", "judge_weight_version",
      "selected_judgement_ref", "dispersion", "panel_contract_hashes", "disagreement"
    ]) expect(sql).toContain(column);
    expect(sql).toContain("reduced_judgement_ref uuid");
  });

  it("DR-128 mints only the claim-type composition structure and wires a loud register read", async () => {
    const [skeleton, sql, register, runnerMain, runnerPolicy, runnerSettings] = await Promise.all([
      readFile(new URL("../../docs/architecture/05-register-skeleton.md", import.meta.url), "utf8"),
      readFile(reworkMigrationUrl, "utf8"),
      readFile(new URL("../../packages/register/src/index.ts", import.meta.url), "utf8"),
      readFile(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8"),
      readFile(new URL("../../apps/runner/src/dev-runner-policy.ts", import.meta.url), "utf8"),
      readFile(new URL("../../apps/runner/src/run-settings.ts", import.meta.url), "utf8")
    ]);
    expect(skeleton).toContain("`claimTypeCompositionMap`");
    expect(skeleton).toContain("`ClaimTypeCompositionMember`");
    expect(skeleton).toContain("RULED — DR-128");
    expect(sql).toContain("claimTypeCompositionMap");
    expect(sql).toContain("claim_type_composition_map_is_valid");
    expect(register).toContain('CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY = "claimTypeCompositionMap"');
    expect(register).toContain("readClaimTypeCompositionMap");
    expect(register).toContain("CLAIM_TYPE_COMPOSITION_MAP_UNRESOLVED");
    // Commit 2d1f86b8 moved the runner's register reads behind one loader:
    // main.ts calls readDevelopmentRunnerPolicy (DECISIONS.md T14a-G2 —
    // "readDevelopmentRunnerPolicy is NOT unwired — it is called at
    // apps/runner/src/main.ts:41"), and that loader performs the loud DR-128
    // read and its provenance check. Re-pointing at the loader also lets this
    // contract pin what the bare `toContain` never did: that the row actually
    // REACHES the runner. A duplicate read in main.ts would add a second query,
    // not a second safeguard.
    expect(runnerPolicy).toContain("readClaimTypeCompositionMap");
    expect(runnerPolicy).toContain("DEV_RUNNER_POLICY_PROVENANCE_INVALID");
    // Side-by-side spec §13: the loader call and the row's mapping now sit in the one per-version settings loader
    // (run-settings.ts), which main.ts boots its site version through and whose debate members it spreads.
    expect(runnerSettings).toContain("readDevelopmentRunnerPolicy");
    // S6: the debate members' one mapping is its own module, re-exported by the loader.
    expect(await readFile(new URL("../../apps/runner/src/run-debate-members.ts", import.meta.url), "utf8"))
      .toContain("compositionRow: policy.compositionRow");
    expect(runnerMain).toContain("loadRunnerVersionSettings");
    expect(runnerMain).toContain("...runnerSettingsOfVersion(siteVersionSettings),");
  });

  it("DR-077 records declared selection-rule provenance and attaches selection to the runner", async () => {
    const [sql, runner] = await Promise.all([
      Promise.all([readFile(migrationUrl, "utf8"), readFile(reworkMigrationUrl, "utf8")])
        .then((parts) => parts.join("\n")),
      readFile(new URL("../../apps/runner/src/index.ts", import.meta.url), "utf8")
    ]);
    expect(sql).toContain("judgement_selection_rule_key");
    expect(sql).toContain("judgement_selection_rule_register_version");
    expect(sql).toContain("judgement_selection_rule_source_ref");
    expect(runner).toContain("reduceAssessment(");
    // The selection the runner attaches: the honest median over the panel's voices (engine-reduce.ts).
    expect(runner).toContain("reduceHonest({");
    expect(runner).toContain("recordReduced(");
  });
});
