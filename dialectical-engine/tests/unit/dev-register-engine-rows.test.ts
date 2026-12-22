import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  ENGINE_VERSION_POLICY_ROW_KEY,
  LENGTH_GUIDANCE_POLICY_ROW_KEY,
  engineVersionPolicyRow,
  engineVersionPolicyStartValues,
  lengthGuidancePolicyRow,
  lengthGuidancePolicyStartValues,
  loadBootstrapRegister
} from "@debateai/register";
import {
  DEVELOPMENT_ENGINE_SOURCE_REF,
  buildDevelopmentDeploymentRegisterPublicationRows,
  buildDevelopmentEngineRegisterRows,
  buildDevelopmentStaffV2DeploymentRegisterPublicationRows
} from "../../apps/runner/src/dev-deployment-register.js";
import { buildPreviewSourceRowsV2 } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";
import { buildPreviewSourceRowsV3 } from "../../deploy/preview-auth-dev/v1/publish-register-v3.js";
import { TEST_DEVELOPMENT_PROVIDER_PANEL } from "../support/developmentProviderPanel.js";
import { TEST_OWNER_LIMIT_ROWS } from "../support/hostedRegisterRows.js";

type Row = Readonly<{ rowKey: string; valueJsonText: string; sourceRef: string }>;
const ENGINE_AND_LENGTH: readonly string[] = [ENGINE_VERSION_POLICY_ROW_KEY, LENGTH_GUIDANCE_POLICY_ROW_KEY];
const runtime = {
  nodeVersion: "v26.8.2", pnpmVersion: "11.20.0", sourceRevision: "a".repeat(40), sourceTree: "b".repeat(40),
  operatorSha256: "c".repeat(64), observedAt: "2026-10-13T12:00:00.000Z"
};
const HOSTED_OFF = {
  billing: "off", perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000,
  askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS
} as const;
const engineAndLengthKeys = (rows: readonly Row[]) =>
  rows.map((row) => row.rowKey).filter((key) => ENGINE_AND_LENGTH.includes(key)).sort();

/**
 * The local seeder turns on the new grading with two rows at the code's start values. Those two rows must never reach the
 * rows the preview publish kits build their source from: the kits carry the live engine and length rows themselves, and
 * start values in their source would replace the live settings at the next publication.
 */
describe("the development engine and length rows stay out of the publish kits' source", () => {
  it("the publication rows carry neither row, local, hosted or with the staff policy", async () => {
    const bootstrap = await loadBootstrapRegister();
    const panel = TEST_DEVELOPMENT_PROVIDER_PANEL;
    expect(engineAndLengthKeys(await buildDevelopmentDeploymentRegisterPublicationRows(bootstrap, panel))).toEqual([]);
    expect(engineAndLengthKeys(await buildDevelopmentDeploymentRegisterPublicationRows(bootstrap, panel, undefined, "hosted"))).toEqual([]);
    expect(engineAndLengthKeys(await buildDevelopmentStaffV2DeploymentRegisterPublicationRows(bootstrap, panel))).toEqual([]);
  });

  it("kit v2's and kit v3's source carry neither row unless the operator hands one", async () => {
    const bootstrap = await loadBootstrapRegister();
    expect(engineAndLengthKeys(await buildPreviewSourceRowsV2(bootstrap, runtime))).toEqual([]);
    expect(engineAndLengthKeys(await buildPreviewSourceRowsV3(bootstrap, runtime, HOSTED_OFF))).toEqual([]);

    // Handed by the operator, the rows are the operator's: here an engine row with fewer investigations than the start
    // values and the length row as it is, so a source that took the development start values instead would not match.
    const operatorEngine = { ...engineVersionPolicyStartValues(), investigate: { maxPerDebate: 1 } };
    const operatorLength = lengthGuidancePolicyStartValues();
    const handedV2 = await buildPreviewSourceRowsV2(bootstrap, runtime, undefined, undefined, null, null, null,
      operatorLength, operatorEngine);
    const handedV3 = await buildPreviewSourceRowsV3(bootstrap, runtime, HOSTED_OFF, undefined, undefined, null, null, null,
      operatorLength, operatorEngine);
    for (const rows of [handedV2, handedV3]) {
      expect(engineAndLengthKeys(rows)).toEqual([...ENGINE_AND_LENGTH].sort());
      const engine = rows.find((row) => row.rowKey === ENGINE_VERSION_POLICY_ROW_KEY)!;
      expect(JSON.parse(engine.valueJsonText).investigate).toEqual({ maxPerDebate: 1 });
      expect(engine.sourceRef).not.toBe(DEVELOPMENT_ENGINE_SOURCE_REF);
    }
  });

  it("the development rows are exactly the engine and length start values, under their own source", () => {
    expect(buildDevelopmentEngineRegisterRows()).toEqual([
      engineVersionPolicyRow(engineVersionPolicyStartValues(), DEVELOPMENT_ENGINE_SOURCE_REF),
      lengthGuidancePolicyRow(lengthGuidancePolicyStartValues(), DEVELOPMENT_ENGINE_SOURCE_REF)
    ]);
    // Start values never switch the engine off: no `enabled` member is written.
    expect(JSON.parse(buildDevelopmentEngineRegisterRows()[0]!.valueJsonText)).not.toHaveProperty("enabled");
  });

  it("only the local seeder and the local provider-set publisher add them", async () => {
    const source = await readFile("apps/runner/src/dev-deployment-register.ts", "utf8");
    const publicationBuilder = source.slice(
      source.indexOf("export async function buildDevelopmentDeploymentRegisterPublicationRows("),
      source.indexOf("export function buildDevelopmentEngineRegisterRows(")
    );
    expect(publicationBuilder.length).toBeGreaterThan(0);
    expect(publicationBuilder).not.toMatch(/buildDevelopmentEngineRegisterRows|engineVersionPolicy|lengthGuidancePolicy/u);
    expect(source.match(/buildDevelopmentEngineRegisterRows\(\)/gu)).toHaveLength(2);
    expect(source.match(/await buildDevelopmentLocalRegisterRows\(/gu)).toHaveLength(2);
    const kits = await Promise.all([
      readFile("deploy/preview-auth-dev/v1/publish-register.ts", "utf8"),
      readFile("deploy/preview-auth-dev/v1/publish-register-v2.ts", "utf8"),
      readFile("deploy/preview-auth-dev/v1/publish-register-v3.ts", "utf8")
    ]);
    for (const kit of kits) {
      // Every function that carries the two development rows, the local provider-set publisher included.
      expect(kit).not.toMatch(
        /buildDevelopmentEngineRegisterRows|buildDevelopmentLocalRegisterRows|seedDevelopmentDeploymentRegister|publishDevelopmentDeploymentRegisterProviderSet/u
      );
    }
  });
});
