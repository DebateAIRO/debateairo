import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  canonicalRegisterJson,
  createPostgresRegisterPublicationPort,
  engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues,
  loadBootstrapRegister,
  parseRegisterVersionText,
  registerVersionToSafeLegacyNumber,
  type RegisterPublicationRow
} from "@debateai/register";
import { STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW } from "../../packages/register/src/staff-access-policy.js";
import { buildPreviewSourceRowsV2 } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";
import {
  buildPreviewSourceRowsV3,
  composePreviewSnapshotV3,
  publishPreviewRegisterV3,
  readSealedSnapshot
} from "../../deploy/preview-auth-dev/v1/publish-register-v3.js";
import { TEST_OWNER_LIMIT_ROWS } from "./hostedRegisterRows.js";

/**
 * What a hosted settings publication seals, built by the publish kit the upload runs (kit v3,
 * deploy/preview-auth-dev/v1/publish-register-v3.ts). Tests that need "the rows the next hosted publication carries"
 * read them here. Every owner input is made up: the ceilings are multiples of eleven, the room-read budget is the
 * kit's example, and the plans and abuse limits are the test stand-ins of ./hostedRegisterRows.ts.
 */
export const TEST_PUBLISH_OBSERVATION = Object.freeze({
  nodeVersion: "v26.8.2", pnpmVersion: "11.20.0", sourceRevision: "a".repeat(40), sourceTree: "b".repeat(40),
  operatorSha256: "c".repeat(64), observedAt: "2026-10-13T12:00:00.000Z"
});

/** The owner's hosted inputs with billing off. */
export const TEST_HOSTED_BILLING_OFF = Object.freeze({
  billing: "off", perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000,
  askRoomReads: Object.freeze({ limit: 60, windowMs: 60_000, capacity: 65_536 }), ...TEST_OWNER_LIMIT_ROWS
} as const);

/** The same inputs with billing on. */
export const TEST_HOSTED_BILLING_ON = Object.freeze({ ...TEST_HOSTED_BILLING_OFF, billing: "on" } as const);

/** Kit v3's source rows for the owner's inputs: every row the next hosted publication seals but the two base-owned ones. */
export async function hostedPreviewSourceRows(
  choice: typeof TEST_HOSTED_BILLING_OFF | typeof TEST_HOSTED_BILLING_ON = TEST_HOSTED_BILLING_OFF
): Promise<readonly RegisterPublicationRow[]> {
  return buildPreviewSourceRowsV3(await loadBootstrapRegister(), TEST_PUBLISH_OBSERVATION, choice);
}

/**
 * On a migrated test database: the live site's local shape imported as historical version 4 (kit v2's local rows and
 * the two base-owned staff rows; synthetic fixture setup only), then ONE hosted version published over it by kit v3,
 * exactly as the integration test of kit v3 does. Like every live version since the new grading, version 4 carries the
 * engine row and the length row it needs (the start values), which kit v3 carries over. Returns both version numbers.
 */
export async function publishHostedPreviewVersion(
  pool: Pool,
  choice: typeof TEST_HOSTED_BILLING_OFF | typeof TEST_HOSTED_BILLING_ON = TEST_HOSTED_BILLING_OFF
): Promise<Readonly<{ baseVersion: number; hostedVersion: number }>> {
  const bootstrap = await loadBootstrapRegister();
  const owned = [STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW]
    .map((row) => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef }));
  await createPostgresRegisterPublicationPort(pool).importHistorical({
    registerVersion: parseRegisterVersionText("4"),
    rows: [...await buildPreviewSourceRowsV2(bootstrap, TEST_PUBLISH_OBSERVATION, undefined, "on", null, null, null,
      lengthGuidancePolicyStartValues(), engineVersionPolicyStartValues()), ...owned]
  });
  const base = await readSealedSnapshot(pool, "4");
  const snapshot = composePreviewSnapshotV3({
    sourceRows: await buildPreviewSourceRowsV3(bootstrap, TEST_PUBLISH_OBSERVATION, choice),
    baseRows: base.rows, baseRegisterVersion: "4", baseSnapshotSha256: base.snapshotSha256
  });
  const receipt = await publishPreviewRegisterV3(pool, {
    publicationId: randomUUID(), sourceRef: "hosted publication test fixture", snapshot,
    approval: {
      baseRegisterVersion: snapshot.baseRegisterVersion, baseSnapshotSha256: snapshot.baseSnapshotSha256,
      snapshotSha256: snapshot.snapshotSha256, deltaSha256: snapshot.deltaSha256
    }
  });
  return Object.freeze({ baseVersion: 4, hostedVersion: registerVersionToSafeLegacyNumber(receipt.registerVersion) });
}
