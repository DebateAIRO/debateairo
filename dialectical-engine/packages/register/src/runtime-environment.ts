import { parsePreviewAsksOpenTo, parsePreviewEnvironmentConfig, parsePreviewProviderTestConfig, parsePreviewTeamUserIds } from "@debateai/providers";
import { isAbsolute } from "node:path";
import { internalAllowancePolicyFromValue } from "./internal-allowance-policy.js";
import {
  TypedDomainError,
  isDevelopmentReleaseKey,
  isMailAddress,
  parseReleaseKey,
  type StaffAccessEnvironment
} from "@debateai/kernel";
import { z } from "zod";
import {
  parseRegisterVersionText,
  registerVersionToSafeLegacyNumber
} from "./register-publication.js";
import {
  COST_ENVELOPE_POLICY_DEPLOYMENT_REGISTER_ROW,
  costEnvelopePolicyFromValue
} from "./cost-envelope-policy.js";

function parseEnvironmentSource<T extends z.ZodRawShape>(
  shape: T,
  source: Readonly<Record<string, string | undefined>>
): z.infer<z.ZodObject<T>> {
  return z.object(shape).strict().parse(Object.fromEntries(
    Object.keys(shape).map((key) => [key, source[key]])
  ));
}

function parseEnvironment<T extends z.ZodRawShape>(shape: T): z.infer<z.ZodObject<T>> {
  return parseEnvironmentSource(shape, process.env);
}

export class RuntimeKekUnresolvedError extends TypeError {
  readonly code = "KEK_UNRESOLVED";

  constructor() {
    super("KEK_UNRESOLVED");
    this.name = "RuntimeKekUnresolvedError";
  }
}

const kekPath = z.preprocess((value) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new RuntimeKekUnresolvedError();
  }
  return value;
}, z.string().min(1));

/**
 * Side-by-side uploads spec 2026-10-21 §1 (INTERFACE "RELEASE_KEY"): the release this process is, required by the API
 * and the runner alike (`hatchetShape`). Absent or empty refuses RELEASE_KEY_REQUIRED; a malformed value (upper case,
 * `legacy`, a leading zero) refuses RELEASE_KEY_INVALID through parseReleaseKey. Thrown from the preprocess, like
 * `kekPath`, so the key inventory reads it as required. The register-version and hosted checks need the other keys,
 * so they run after the shape: assertReleaseKeyForRegister.
 */
const releaseKeyValue = z.preprocess((value) => {
  if (typeof value !== "string" || value.length === 0) throw releaseKeyRequired();
  return parseReleaseKey(value).releaseKey;
}, z.string().min(1));

/** Content-free, like every refusal here: names the setting, never a value. */
function releaseKeyRequired(): TypedDomainError {
  return new TypedDomainError("RELEASE_KEY_REQUIRED", "RELEASE_KEY is required: r<REGISTER_VERSION>-<12 lowercase hex>");
}

/**
 * Side-by-side spec §1; INTERFACE environment values. The one check of a configured release key, for every loader that
 * reads one (the API and runner shapes here; plan C's and plan D's callers reuse it): absent or empty refuses
 * RELEASE_KEY_REQUIRED; then the key is parsed (RELEASE_KEY_INVALID); then a development key
 * (`r<v>-000000000000`, isDevelopmentReleaseKey) refuses RELEASE_KEY_INVALID on the hosted site, which always knows its
 * source revision; then a number that is not this process's REGISTER_VERSION refuses RELEASE_KEY_REGISTER_MISMATCH, so
 * a process never serves debates under another release's name. Returns the key.
 */
export function assertReleaseKeyForRegister(
  raw: string | undefined,
  registerVersion: number,
  deploymentMode: DeploymentMode
): string {
  if (raw === undefined || raw.length === 0) throw releaseKeyRequired();
  const parsed = parseReleaseKey(raw);
  if (deploymentMode === "hosted" && isDevelopmentReleaseKey(parsed.releaseKey)) {
    throw new TypedDomainError("RELEASE_KEY_INVALID", "A hosted release key names its source revision, never 000000000000");
  }
  if (parsed.siteVersion !== registerVersion) {
    throw new TypedDomainError("RELEASE_KEY_REGISTER_MISMATCH", "RELEASE_KEY's number is not this process's REGISTER_VERSION");
  }
  return parsed.releaseKey;
}

type EnvironmentSource = Readonly<Record<string, string | undefined>>;
const nodeEnvironment = z.enum(["development", "test", "production"]).optional();

/**
 * V-9(c), ruled 2026-09-22. The engine has TWO supported deployments and the
 * choice is configuration, never an inference from `NODE_ENV`:
 *
 * - `hosted` — the commercial website. Paid vendor APIs over `https:` only, one
 *   credential FILE per vendor, and the cost envelopes sealed before any work is
 *   claimed. The loopback relay path is refused here.
 * - `local` — anyone running this repository on their own computer, the owners
 *   before launch included: the command-line relays, loopback model servers and,
 *   optionally, the user's own API keys. This is a SUPPORTED product path, not
 *   development-only code, and its behaviour is byte-for-byte what this codebase
 *   did before the mode existed.
 */
export const DEPLOYMENT_MODES = Object.freeze(["hosted", "local"] as const);
export type DeploymentMode = typeof DEPLOYMENT_MODES[number];

/**
 * Production did not say which deployment it is. Deliberately NOT a default:
 * defaulting to `local` would silently permit relay targets on the hosted site,
 * and defaulting to `hosted` would break every operator's first boot with an
 * unrelated-looking provider refusal.
 */
export class DeploymentModeUnresolvedError extends TypeError {
  readonly code = "DEPLOYMENT_MODE_UNRESOLVED";

  constructor() {
    super("DEPLOYMENT_MODE_UNRESOLVED");
    this.name = "DeploymentModeUnresolvedError";
  }
}

/** A value that is not one of the two modes — a typo, in every environment. */
export class DeploymentModeInvalidError extends TypeError {
  readonly code = "DEPLOYMENT_MODE_INVALID";

  constructor() {
    super("DEPLOYMENT_MODE_INVALID");
    this.name = "DeploymentModeInvalidError";
  }
}

/**
 * `DEBATEAI_DEPLOYMENT_MODE` -> the mode. Absent outside production is `local`,
 * which is exactly what this codebase did before the setting existed; absent in
 * production refuses. Unknown refuses everywhere, untrimmed included: a stray
 * space in an `EnvironmentFile` must name itself rather than pick a deployment.
 */
export function resolveDeploymentMode(
  configured: string | undefined,
  nodeEnv: string | undefined
): DeploymentMode {
  if (configured === undefined || configured.trim() === "") {
    if (nodeEnv === "production") throw new DeploymentModeUnresolvedError();
    return "local";
  }
  const mode = DEPLOYMENT_MODES.find((candidate) => candidate === configured);
  if (mode === undefined) throw new DeploymentModeInvalidError();
  return mode;
}

/**
 * V-9(c): the two values the deployment mode is resolved from, for a local-mode
 * command that must refuse the hosted deployment before it does anything else
 * (the relay guard, acceptance/relay-deployment-guard.ts). Read as they are, not
 * validated here: `resolveDeploymentMode` decides on them, and refuses.
 */
export function loadDeploymentModeSource(): Readonly<Record<"DEBATEAI_DEPLOYMENT_MODE" | "NODE_ENV", string | undefined>> {
  return Object.freeze({
    DEBATEAI_DEPLOYMENT_MODE: process.env.DEBATEAI_DEPLOYMENT_MODE,
    NODE_ENV: process.env.NODE_ENV
  });
}

export type SealedCostEnvelopeStatus = "SEALED" | "NOT_SEALED";

/**
 * TASK 11 SEAM (V-28) — A BUILD-INTEGRITY CHECK, AND THAT IS ALL IT IS.
 *
 * Review round 2, I3, was right about this and the honest thing is to say so
 * plainly rather than let the name carry a promise the code cannot keep. This is
 * the FIRST decision of both start-ups — before a pool exists, before a
 * credential file is opened — so the only thing it CAN read is the row this
 * build ships. That row is a frozen in-source constant, so with the shipped
 * source it always parses and `COST_ENVELOPES_NOT_SEALED` is unreachable at
 * runtime. What it does catch is a BUILD whose constant was removed, emptied or
 * edited into something invalid, which is a real failure mode and a cheap one to
 * close, and it keeps task 10's seam where task 10 put it.
 *
 * THE LIVE FAIL-CLOSED GATE IS ELSEWHERE, and it is the one that matters: a
 * hosted deployment reads the `costEnvelopePolicy` row IN FORCE at its own
 * register version through `readCostEnvelopePolicy`, which refuses
 * `COST_ENVELOPE_POLICY_UNRESOLVED` when that version never sealed one and
 * `COST_ENVELOPE_POLICY_INVALID` when it sealed something malformed. Both
 * shipped roots call it in hosted mode before any work is claimed or admitted.
 * A host pinned to an older `REGISTER_VERSION` is refused THERE, by name.
 *
 * Local mode is untouched by either: the relays and loopback model servers spend
 * nothing this control could bound.
 */
export function readSealedCostEnvelopeStatus(): SealedCostEnvelopeStatus {
  try {
    const policy = costEnvelopePolicyFromValue(
      COST_ENVELOPE_POLICY_DEPLOYMENT_REGISTER_ROW.value,
      COST_ENVELOPE_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef
    );
    return policy.perRunCeilingMicros > 0 && policy.dailyCeilingMicros > 0
      ? "SEALED"
      : "NOT_SEALED";
  } catch {
    return "NOT_SEALED";
  }
}

export class CostEnvelopesNotSealedError extends TypeError {
  readonly code = "COST_ENVELOPES_NOT_SEALED";

  constructor() {
    super("COST_ENVELOPES_NOT_SEALED");
    this.name = "CostEnvelopesNotSealedError";
  }
}

/** The hosted-mode half of the start-up decision; `readStatus` is the task 11 seam. */
export function assertHostedCostEnvelopesSealed(
  mode: DeploymentMode,
  readStatus: () => SealedCostEnvelopeStatus = readSealedCostEnvelopeStatus
): void {
  if (mode !== "hosted") return;
  if (readStatus() !== "SEALED") throw new CostEnvelopesNotSealedError();
}

/**
 * TASK 11 AMENDMENT (from task 8's review). The support chat's three admission
 * budgets — `support_reads`, `support_sessions`, `support_model_calls` — are
 * OPTIONAL members of the `admissionPolicy` row, because DL1-F2 added them in a
 * superseding version and a host still serving the sealed three-scope row had to
 * keep booting. The consequence is fail-OPEN: a host pinned to an older
 * `REGISTER_VERSION` runs unmetered support reads and an unshared model cap, and
 * says nothing about it.
 *
 * In HOSTED mode that is a spend hole of the same family as an unsealed
 * envelope, so start-up refuses. LOCAL mode keeps today's fail-open behaviour:
 * there the support chat reaches a relay or a local model and the budgets bound
 * nothing that costs money.
 */
export class SupportAdmissionScopesNotSealedError extends TypeError {
  readonly code = "SUPPORT_ADMISSION_SCOPES_NOT_SEALED";

  constructor(readonly absentScopes: readonly string[]) {
    super("SUPPORT_ADMISSION_SCOPES_NOT_SEALED");
    this.name = "SupportAdmissionScopesNotSealedError";
  }
}

/**
 * The second half of the hosted start-up decision, taken where the admission row
 * IN FORCE has been read — which is after a pool exists, so it cannot live
 * inside `assertHostedCostEnvelopesSealed` above (that one runs before the first
 * connection). The parameter is structural rather than the `AdmissionPolicy`
 * type so this module keeps no dependency on the policy reader.
 */
export function assertHostedSupportAdmissionSealed(
  mode: DeploymentMode,
  policy: Readonly<{
    supportReads: unknown;
    supportSessions: unknown;
    supportModelCalls: unknown;
  }>
): void {
  if (mode !== "hosted") return;
  const absent = (["supportReads", "supportSessions", "supportModelCalls"] as const)
    .filter((scope) => policy?.[scope] === null || policy?.[scope] === undefined);
  if (absent.length > 0) throw new SupportAdmissionScopesNotSealedError(Object.freeze(absent));
}

export function parseMigrationEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource({ MIGRATION_DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment }, source));
}

export function loadMigrationEnvironment() {
  return parseMigrationEnvironment(process.env);
}

export function loadDevelopmentCommandEnvironment(): Readonly<Record<string, string>> {
  const environment = parseEnvironment({
    PATH: z.string().min(1).optional(),
    HOME: z.string().min(1).optional(),
    TMPDIR: z.string().min(1).optional(),
    DOCKER_CONFIG: z.string().min(1).optional(),
    XDG_CONFIG_HOME: z.string().min(1).optional(),
    PNPM_EXECUTABLE: z.string().min(1).optional(),
    DEBATEAI_DEV_DOCKER_BIN: z.string().min(1).optional(),
    // Row-level security S01 (DECISIONS D43): "rls" is V's isolated TEST stack (apps/runner/src/dev-auth-stack-profile.ts).
    DEBATEAI_DEV_AUTH_STACK_PROFILE: z.enum(["default", "support-preview", "rls"]).optional(),
    DEBATEAI_DEV_PROVIDER_TARGETS_JSON: z.string().min(1).optional(),
    DEBATEAI_DEV_CUSTODY_ROOT: z.string().min(1).optional(),
    // T16 · operator overrides for the sealed synthesizer/evaluator role
    // identities. Goal 84-85 permits identical refs; without an override the
    // permitted case is unreachable and its startup warning is dead code.
    DEBATEAI_DEV_SYNTHESIZER_ROLE_REF: z.string().min(1).optional(),
    DEBATEAI_DEV_EVALUATOR_ROLE_REF: z.string().min(1).optional(),
    DEBATEAI_DEV_SUPPORT_MODEL_TARGET_JSON: z.string().min(1).optional(),
    // Paid plans (P6b, N24): "1" makes dev:auth:up start the fake NETOPIA, Quaderno and SmartBill servers.
    DEBATEAI_BILLING_FAKES: z.enum(["0", "1"]).optional(),
    NODE_ENV: z.enum(["development", "test", "production"]).optional()
  });
  return Object.freeze(Object.fromEntries(
    Object.entries(environment).filter((entry): entry is [string, string] => (
      typeof entry[1] === "string"
    ))
  ));
}

/**
 * An operator command run by hand names the keys it reads (ADR-0027); this file stays the ONE reader of the
 * process environment (tools/orphan-audit/src/index.ts:671-673). Exactly the listed keys that are set come back,
 * frozen: an unset key is absent, and a set key keeps its string value, empty included. A key a booting service
 * reads is read through that service's loader, never through this function.
 */
export function readOperatorCommandEnvironment<const K extends string>(
  keys: readonly K[]
): Readonly<Partial<Record<K, string>>> {
  const values: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined) values[key] = value;
  }
  return Object.freeze(values);
}

export function parseReplaySelfTestEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource({ REPLAY_SELF_TEST_DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment }, source));
}

export function loadReplaySelfTestEnvironment() {
  return parseReplaySelfTestEnvironment(process.env);
}

export function parseLivenessEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource({ LIVENESS_DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment }, source));
}

export function loadLivenessEnvironment() {
  return parseLivenessEnvironment(process.env);
}

export function parseSettlementEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource({ SETTLEMENT_DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment }, source));
}

export function loadSettlementEnvironment() {
  return parseSettlementEnvironment(process.env);
}

/**
 * Engine money rule, Task M5 (spec 2026-09-26 §14.4.5): the operator's
 * read-only disclosure report (`pnpm ops:serve-disclosure`,
 * apps/runner/src/serve-disclosure-cli.ts). It reads content-free rows as the
 * runner's own database principal, so it takes the runner's `DATABASE_URL`,
 * through this loader and no other: a key a booting service reads is never read
 * by `readOperatorCommandEnvironment`. On the host it runs under `systemd-run`
 * with the runner's `EnvironmentFile` (deploy/vps/README.md §11), the way the
 * rotation command runs with the API's; the production floors hold here too.
 */
export function parseServeDisclosureReportEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource({ DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment }, source));
}

export function loadServeDisclosureReportEnvironment() {
  return parseServeDisclosureReportEnvironment(process.env);
}

/**
 * The owner's cost read-out (`pnpm ops:cost-readout`, apps/runner/src/cost-readout-cli.ts). It reads the spend ledger
 * as the runner's own database principal, so it takes the runner's `DATABASE_URL`, through this loader and no other.
 * On the host it runs under `systemd-run` with the runner's `EnvironmentFile` (deploy/vps/README.md §11), and the
 * production floors hold here too.
 */
export function parseCostReadoutEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource({ DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment }, source));
}

export function loadCostReadoutEnvironment() {
  return parseCostReadoutEnvironment(process.env);
}

/**
 * The owner's past refusal reasons (`pnpm ops:past-refusal-reasons`, apps/runner/src/past-refusal-reasons-cli.ts). It opens
 * refused replies' sealed records under their debates' own keys, as the runner does, so it takes the runner's `DATABASE_URL`
 * and the runner's key settings (the same keys, with the same meaning as in the runner's shape), through this loader and no
 * other. The key settings are optional here because a dry run opens nothing; the command refuses a real run without them. On
 * the host it runs under `systemd-run` with the runner's `EnvironmentFile`, and the production floors hold here too.
 */
const pastRefusalReasonsEnvironmentShape = {
  DATABASE_URL: z.string().url(),
  NODE_ENV: nodeEnvironment,
  CONTENT_ENCRYPTION_ENABLED: z.enum(["true", "false"]).default("false"),
  KEK_PATH: z.string().min(1).optional(),
  KEK_PREVIOUS_PATH: z.string().min(1).optional(),
  USER_DEK_STORE_PATH: z.string().min(1).optional(),
  DEBATEAI_CUSTODY_GROUP: z.string().min(1).optional()
} as const;

export function parsePastRefusalReasonsEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource(pastRefusalReasonsEnvironmentShape, source));
}

export function loadPastRefusalReasonsEnvironment() {
  return parsePastRefusalReasonsEnvironment(process.env);
}

const positiveInteger = z.coerce.number().int().positive();
const nonNegativeInteger = z.coerce.number().int().nonnegative();
const boundedRate = z.coerce.number().min(0).max(1);
const legacyRegisterVersion = z.string().regex(/^[1-9][0-9]*$/u).transform((value) => (
  registerVersionToSafeLegacyNumber(parseRegisterVersionText(value))
));

/**
 * Paid plans P14b/P14c/P16b/W12: the owner's billing commands (`pnpm billing:dispute`, `pnpm billing:withdraw`,
 * `pnpm billing:tax-summary`, `pnpm billing:efactura-status`, `pnpm billing:invoice`). They run
 * on the host under `systemd-run` with the API's EnvironmentFile (deploy/vps/README.md "Billing") and read only
 * the API's own database URL, the register version and the mode; the production floors hold here too.
 */
const billingOperatorShape = {
  DATABASE_URL: z.string().url(), NODE_ENV: nodeEnvironment, REGISTER_VERSION: legacyRegisterVersion,
  // Row-level security S01 (DECISIONS D48, D56; V-9's default): the same EnvironmentFile carries the API's system login,
  // which reads across accounts outside a request; the commands connect as it. A file without it keeps DATABASE_URL,
  // which assertBillingOperatorConnection refuses in production.
  API_SYSTEM_DATABASE_URL: z.string().url().optional()
} as const;

/** The URL a billing operator command connects with: the API's system login when the file names one. */
function withBillingOperatorSystemUrl<
  T extends Readonly<{ DATABASE_URL: string; API_SYSTEM_DATABASE_URL?: string | undefined }>
>(environment: T): T {
  return environment.API_SYSTEM_DATABASE_URL === undefined
    ? environment
    : { ...environment, DATABASE_URL: environment.API_SYSTEM_DATABASE_URL } as T;
}

export function parseBillingOperatorEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource(billingOperatorShape, source)));
}

export function loadBillingOperatorEnvironment() {
  return parseBillingOperatorEnvironment(process.env);
}

/**
 * Paid plans P2-I4 (D5 5h), NETOPIA spec 2026-10-05 §2.17.1: `pnpm billing:withdraw` also reads `NETOPIA_API_BASE_URL`
 * from the API's EnvironmentFile, the one source of the payment system the API's outbox refunds in, so it refuses a
 * plan of another system. Required: without it the command cannot tell the systems apart and refuses to start.
 */
export function parseBillingWithdrawEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource({
    ...billingOperatorShape, NETOPIA_API_BASE_URL: z.string().url()
  }, source)));
}

export function loadBillingWithdrawEnvironment() {
  return parseBillingWithdrawEnvironment(process.env);
}

/**
 * The owner-of-email lookup uses only the API database and its sign-in blind-index key. Row-level security (merge onto
 * synthesis-flag S05): the address may be any account's, so, like the billing commands, it connects as the API's system
 * login when the file names one; DATABASE_URL alone is the request login, which reads no account outside a request.
 */
export function parseBillingOwnerLookupEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource({
    DATABASE_URL: z.string().url(),
    API_SYSTEM_DATABASE_URL: z.string().url().optional(),
    BLIND_INDEX_KEY_PATH: z.string().min(1),
    NODE_ENV: nodeEnvironment
  }, source)));
}

export function loadBillingOwnerLookupEnvironment() {
  return parseBillingOwnerLookupEnvironment(process.env);
}

/**
 * Paid plans W12 (P2-I17), NETOPIA spec 2026-10-05 §2.17.1: `pnpm billing:invoice` reads, from the API's
 * EnvironmentFile, `NETOPIA_API_BASE_URL` (the payment system the API's invoicers follow: it refuses a charge of
 * another system) and `PUBLIC_APP_URL` (the origin a recorded Quaderno receipt's M2 links to when it carries no
 * Quaderno link, R-7). Both required.
 */
export function parseBillingInvoiceEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource({
    ...billingOperatorShape, NETOPIA_API_BASE_URL: z.string().url(),
    PUBLIC_APP_URL: z.string().url().refine((value) => value.startsWith("https://"))
  }, source)));
}

export function loadBillingInvoiceEnvironment() {
  return parseBillingInvoiceEnvironment(process.env);
}

/**
 * N14 (spec §2.12.2 item 4): `pnpm billing:refund-done` reads `NETOPIA_API_BASE_URL` from the API's EnvironmentFile, the
 * NETOPIA environment whose refunds it records (it refuses another system's charge). Required.
 */
export function parseBillingRefundDoneEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource({
    ...billingOperatorShape, NETOPIA_API_BASE_URL: z.string().url()
  }, source)));
}

export function loadBillingRefundDoneEnvironment() {
  return parseBillingRefundDoneEnvironment(process.env);
}

/**
 * B1 part 2 (NETOPIA answers 2026-10-21, Q22): `pnpm billing:renewal-resume` reads `NETOPIA_API_BASE_URL` from the API's
 * EnvironmentFile, the NETOPIA environment whose held renewals it releases (never another system's). Required. C6: it
 * also reads the OWNER-RUN sandbox's optional `BILLING_STAGE_CLOCK_OFFSET_DAYS`, so its marker is dated on the API's
 * billing clock (`billingClock`, which refuses it against live).
 */
export function parseBillingRenewalResumeEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource({
    ...billingOperatorShape, NETOPIA_API_BASE_URL: z.string().url(),
    BILLING_STAGE_CLOCK_OFFSET_DAYS: z.coerce.number().int().min(1).max(400).optional()
  }, source)));
}

export function loadBillingRenewalResumeEnvironment() {
  return parseBillingRenewalResumeEnvironment(process.env);
}

/**
 * `pnpm billing:order-end` reads `NETOPIA_API_BASE_URL` from the API's EnvironmentFile, the NETOPIA environment whose
 * orders it may end (never another system's), and the sandbox's optional `BILLING_STAGE_CLOCK_OFFSET_DAYS`, so the
 * ENDED it writes is dated on the API's billing clock, as the daily pass would date it.
 */
export function parseBillingOrderEndEnvironment(source: EnvironmentSource) {
  return withBillingOperatorSystemUrl(withProductionFloors(parseEnvironmentSource({
    ...billingOperatorShape, NETOPIA_API_BASE_URL: z.string().url(),
    BILLING_STAGE_CLOCK_OFFSET_DAYS: z.coerce.number().int().min(1).max(400).optional()
  }, source)));
}

export function loadBillingOrderEndEnvironment() {
  return parseBillingOrderEndEnvironment(process.env);
}

export const ACCOUNT_ERASURE_GRACE_MS = 604_800_000 as const;
const hatchetShape = {
  HATCHET_CLIENT_TOKEN: z.string().min(1), HATCHET_HOST_PORT: z.string().min(1),
  HATCHET_API_URL: z.string().url(), HATCHET_TENANT_ID: z.string().min(1),
  HATCHET_WORKFLOW_NAME: z.string().min(1), HATCHET_TLS_STRATEGY: z.enum(["tls", "mtls", "none"]),
  /** Side-by-side §1-§2: the release this process is; its Hatchet task is named after it (releaseTaskName). */
  RELEASE_KEY: releaseKeyValue
} as const;

const apiEnvironmentShape = {
    PREVIEW_PROVIDER_TEST_CONFIG_JSON: z.string().min(1).max(8192).optional(),
    /**
     * The preview's team (identity user ids): who may ask, and who may buy unless the buyer rule lets any account
     * (previewBuyerAdmits); under PREVIEW_ASKS_OPEN_TO's "everyone-with-listed-buyers" only who may buy. Parsed with the
     * preview configuration below.
     */
    PREVIEW_TEAM_USER_IDS_JSON: z.string().max(4096).optional(),
    /**
     * Who may start debates instead of the team: absent (the team rule), "everyone", "everyone-with-test-payments" or
     * "everyone-with-listed-buyers". A string here so the shared parser (parsePreviewAsksOpenTo) names every refusal.
     */
    PREVIEW_ASKS_OPEN_TO: z.string().max(32).optional(),
    KEK_PATH: kekPath,
    SUPPORT_KEK_PATH: kekPath,
    /**
     * V-3, fix wave A-C2. The three previous-key paths a CHANGEOVER sets, each
     * OPTIONAL because their absence is the steady state: the operator sets one
     * for the length of a rotation and removes it once a verification pass is
     * clean. Absent, every store this root builds is the single-key store it
     * has always been. Present, reads try the current key and then the previous
     * one, and every WRITE still uses the current key.
     *
     * Same custody rules as the current paths — they are read by the same
     * loaders — so a previous key the API cannot open refuses at boot rather
     * than at the first private debate.
     */
    KEK_PREVIOUS_PATH: z.string().min(1).optional(),
    CORPUS_KEK_PREVIOUS_PATH: z.string().min(1).optional(),
    SUPPORT_KEK_PREVIOUS_PATH: z.string().min(1).optional(),
    // V-19: opt-in custody group. Absent, every key file and wrapped-key record
    // must be 0600 owned by this uid inside a 0700 directory owned by this uid.
    // Present (a group name or a decimal gid), @debateai/crypto additionally
    // accepts a 0640 file whose gid is that group's inside a 0750 directory
    // whose gid is that group's, so a second principal can READ the shared
    // user-DEK store without being able to replace anything in it.
    DEBATEAI_CUSTODY_GROUP: z.string().min(1).optional(),
    // V-9(c): which of the two supported deployments this process is. Resolved
    // by the loader (see `resolveDeploymentMode`) so no composition root can
    // forget to ask; the resolved value rides on `DEPLOYMENT_MODE`.
    DEBATEAI_DEPLOYMENT_MODE: z.string().min(1).optional(),
    BLIND_INDEX_KEY_PATH: z.string().min(1),
    /**
     * Paid plans L1 (spec 2026-09-29 §2.3.1, amendment A14): the RECORDS KEY — 32 raw bytes under
     * the same custody contract as every key file. Required in EVERY mode, because the acceptance
     * record of the Terms and the Privacy Policy is written at every sign-up. The API alone holds
     * it; the runner has no shape for it.
     */
    RECORDS_KEY_PATH: z.string().min(1),
    /**
     * Paid plans G1: the country data the country gate reads — DB-IP's Lite country MMDB and the Tor
     * exit list. PUBLIC data, not custody files (the refresh timer writes them 0644). The same files
     * also feed the Italy approval's IP leg on every hosted boot, gate or not (ADR-0038). Optional in
     * the shape and REQUIRED when hosted (validateApiEnvironment, GEOIP_PATHS_REQUIRED); local mode
     * has no country gate and no IP leg, and needs neither.
     */
    GEOIP_COUNTRY_DB_PATH: z.string().min(1).optional(),
    TOR_EXIT_LIST_PATH: z.string().min(1).optional(),
    AUDIT_KEY_STORE_PATH: z.string().min(1),
    AUDIT_SOURCE_IP_SALT_PATH: z.string().min(1),
    USER_DEK_STORE_PATH: z.string().min(1),
    DATA_EXPORT_STORE_PATH: z.string().min(1).optional(),
    DATA_EXPORT_DATABASE_URL: z.string().url().optional(),
    CONTENT_ENCRYPTION_ENABLED: z.enum(["true", "false"]).default("false"),
    CONTENT_BLIND_INDEX_KEY_PATH: z.string().min(1).optional(),
    CONTENT_PROVISION_DATABASE_URL: z.string().url(),
    PUBLICATION_ENABLED: z.enum(["true", "false"]).default("false"),
    CORPUS_KEK_PATH: z.string().min(1).optional(),
    PUBLICATION_KEY_STORE_PATH: z.string().min(1).optional(),
    AUTHORIZATION_DATABASE_URL: z.string().url().optional(),
    // Row-level security S01 (DECISIONS D29): the system targets of the runtime and authorization pools, which run every
    // statement made outside a request; required and separate (validateApiEnvironment).
    API_SYSTEM_DATABASE_URL: z.string().url().optional(),
    API_AUTHORIZATION_SYSTEM_DATABASE_URL: z.string().url().optional(),
    PUBLICATION_CLEANUP_DATABASE_URL: z.string().url().optional(),
    ERASURE_DATABASE_URL: z.string().url(),
    ACCOUNT_ERASURE_GRACE_MS: z.literal(String(ACCOUNT_ERASURE_GRACE_MS))
      .transform(() => ACCOUNT_ERASURE_GRACE_MS),
    MAIL_SENDMAIL_PATH: z.string().min(1),
    MAIL_FROM: z.string().regex(/^noreply@[A-Za-z0-9.-]+$/),
    PUBLIC_APP_URL: z.string().url().refine((value) => value.startsWith("https://")),
    // Public Unix relay address only; the API has no Turnstile credential.
    SOCIAL_SOCKET_PATH: z.string().max(103).optional(),
    SOCIAL_PROVIDERS_JSON: z.string().max(8192).optional(),
    /**
     * How many lines open pages may hold in this API, and how often they may ask: a JSON object with any of the names in the API's
     * live/limits.ts. Unset, the values written there. What the API cannot read refuses its start.
     */
    LIVE_LINE_LIMITS: z.string().max(1024).optional(),
    TURNSTILE_SOCKET_PATH: z.string().max(103).regex(/^\/(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0]*\.sock$/u).optional(),
    /**
     * Auth API hardening 2026-10-09. Sign-up and resend always require a Turnstile proof. These two
     * settings extend it, each OFF by default, because an older website draws no widget there and
     * sends no proof. The website now draws it on those pages and sends a proof whenever it has one
     * (ignored while off), so switch one on only once that website is the one being served:
     *   TURNSTILE_LOGIN_REQUIRED=true    — POST /v1/auth/login (email + password step), action "login".
     *   TURNSTILE_RECOVERY_REQUIRED=true — password-reset/start, mfa-recovery/start and recovery/start,
     *                                      actions "password-reset", "mfa-recovery", "account-recovery".
     * On, they fail closed like sign-up, and need TURNSTILE_SOCKET_PATH (the API refuses to start
     * without it). The relay must be the 2026-10-09 build, which knows the new actions.
     */
    TURNSTILE_LOGIN_REQUIRED: z.enum(["true", "false"]).default("false"),
    TURNSTILE_RECOVERY_REQUIRED: z.enum(["true", "false"]).default("false"),
    /**
     * Reading the AIs' work (migration 0235), OFF by default. While off, the team's "Read this reply" is refused for everyone (the
     * API hands this value to the database on every call, and the database refuses too) and Settings shows no "Help us improve".
     * While on, the Owner and the members the Owner allowed may open an AI's reply of a debate asked on Free (unless the publication
     * check kept it private), of a public debate's report, and of any other debate whose person has not turned "Help us improve" off.
     * Switch it on only once the Privacy Policy says so. Turning it off again stops every reading at once; a person's "off" is kept.
     */
    IMPROVE_READING_OFFERED: z.enum(["true", "false"]).default("false"),
    /**
     * A person's private copy of a public debate (migration 0256), OFF by default. While off, Start refuses a dig asked to be kept
     * private (`keep_private`, KEEP_PRIVATE_NOT_OFFERED) and a dig under a place a private dig found; it never makes such a dig public
     * instead. A dig that sends no `keep_private` is public, exactly as before, whatever this says. Switch it on only once the page's
     * box, the copy's own view, its Delete and Make public all work, and the Terms and the Privacy Policy say what a copy is.
     */
    PRIVATE_COPY_OFFERED: z.enum(["true", "false"]).default("false"),
    /**
     * Late, not lost (migration 0242): the team's support mailbox, where a story or a report whose automatic tries stopped is
     * emailed (ids and codes only), once for each round that stopped. No default: unset, nothing is sent and the team page still
     * lists every such item.
     */
    LATE_WORK_NOTICE_TO: z.string().max(254).refine((value) => isMailAddress(value)).optional(),
    /**
     * The key touch unlocks the team tools (migration 0245): the Unix socket of root's request service on the server
     * (deploy/preview-lifecycle/v1/README.md, KEYTOUCH). Set, a team member's fresh key touch on the Team page asks root for the
     * hour of unlocked team tools by itself, and the page shows whether they are locked, being unlocked or unlocked until when.
     * Unset (the default), the page and every staff route answer as before: the tools stay locked until root unlocks them by hand.
     */
    STAFF_TOOLS_UNLOCK_SOCKET_PATH: z.string().max(103).regex(/^\/(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0]*\.sock$/u).optional(),
    /**
     * NV-03: the API's copy of the UI-to-API proof (0600, owner-only, in the 0700 API key folder). The API honours a
     * forwarded client address and the edge country only from a loopback peer that carries the same bytes; the
     * hosted API refuses to start without it (UI_API_PROOF_REQUIRED, checked at main.ts's composition root).
     */
    UI_API_PROOF_PATH: z.string().min(1).optional(),
    DATABASE_URL: z.string().url(),
    SUPPORT_DATABASE_URL: z.string().url(),
    API_HOST: z.string().min(1), API_PORT: positiveInteger,
    STRANGER_SAMPLE_RATE: boundedRate, REGISTER_VERSION: legacyRegisterVersion,
    BATTERY_VERSION: z.string().min(1), SETTLEMENT_WATCH_HANDLE: z.string().min(1),
    PROVIDER_DISCOVERY_TARGETS_JSON: z.string().min(1).optional(),
    SUPPORT_MODEL_TARGET_JSON: z.string().min(1).optional(),
    PROVIDER_PROBE_TIMEOUT_MS: positiveInteger.default(5_000),
    NODE_ENV: z.enum(["development", "test", "production"]).optional(),
    EVALUATOR_DEV_MENU_ENABLED: z.enum(["true", "false"]).default("false"),
    EVALUATOR_DEV_MENU_DATABASE_URL: z.string().url().optional(),
    // Paid plans (spec 2026-09-29 §2.11; amendments R1 A22/A23; ruling R-7) and NETOPIA (spec 2026-10-05 §2.17.1).
    // OPTIONAL in the shape: billing is off until the published billingPolicy row says `enabled: true`, and only
    // then — hosted — does readBillingEnvironmentGroup require the whole group, naming the first missing key. Hosted
    // with billing off, NETOPIA's four set together are the provider-only mode (ruling C-9). The public origin is
    // PUBLIC_APP_URL (above); billing has no second one. The company's CIF is not here either: SmartBill receives a
    // code built from the legal notice's own facts (COMPANY's CUI, or its RO VAT code), through their mirror in
    // @debateai/billing-core (RULINGS-R3 R3-4).
    NETOPIA_API_BASE_URL: z.string().url().optional(),
    NETOPIA_POS_SIGNATURE: z.string().min(1).optional(),
    NETOPIA_API_KEY_PATH: z.string().min(1).optional(),
    NETOPIA_IPN_KEYS_PATH: z.string().min(1).optional(),
    /**
     * The hosted preview's switch to real payments: exactly "real-money", set by the owner beside NETOPIA's live base.
     * Absent, the preview takes sandbox payments only. Any other value is refused by name in parseApiEnvironment; the
     * preview launcher and main.ts's "preview-live-payments" stage check what it goes with.
     */
    PREVIEW_LIVE_PAYMENTS: z.literal("real-money").optional(),
    /**
     * B3a (NETOPIA answers 2026-10-21): the folder where a verified NETOPIA message the database could not take is kept,
     * sealed, until it is stored (NETOPIA sends the saved card only in its first message). Optional: absent, nothing is
     * kept (one boot line says so); set, it must be an existing folder the API can write, or the API refuses to start.
     */
    BILLING_NOTICE_SPOOL_PATH: z.string().min(1).optional(),
    /**
     * NV-07: the restore fence file. Outside every backed-up store; one file per host, shared by every release on it;
     * required in hosted mode (checked at boot by apps/api/src/restore-fence.ts).
     */
    RESTORE_FENCE_PATH: z.string().min(1).optional(),
    /**
     * OWNER-RUN sandbox only (spec 2026-10-05 §2.3, README §14.9): whole days added to the billing jobs' clock.
     * Absent in every real deployment; `billingClock` refuses it unless NETOPIA_API_BASE_URL is one of NETOPIA's
     * sandbox bases.
     */
    BILLING_STAGE_CLOCK_OFFSET_DAYS: z.coerce.number().int().min(1).max(400).optional(),
    QUADERNO_API_KEY_PATH: z.string().min(1).optional(),
    QUADERNO_API_BASE_URL: z.string().url().optional(),
    SMARTBILL_CREDENTIALS_PATH: z.string().min(1).optional(),
    SMARTBILL_API_BASE_URL: z.string().url().optional(),
    SMARTBILL_SERIES: z.string().min(1).optional(),
    OWNER_REPORT_EMAIL_PATH: z.string().min(1).optional(),
    ...hatchetShape
} as const;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase());
}

/** Host of a `host:port` pair; bracketed and bare IPv6 literals keep their whole address. */
function hostOfHostPort(value: string): string {
  if (value.startsWith("[")) {
    const close = value.indexOf("]");
    return close === -1 ? value : value.slice(0, close + 1);
  }
  return value.split(":").length === 2 ? value.replace(/:\d+$/u, "") : value;
}

/**
 * pg 8 / pg-connection-string 2.14 honour only the URL: `verify-full` checks chain + hostname,
 * a private CA needs `sslrootcert=`, `uselibpqcompat` downgrades `require` to unverified,
 * `no-verify` and `ssl=0` disable verification. Loopback and unix-socket hosts are exempt.
 */
function databaseUrlSatisfiesTlsFloor(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const parameters = parsed.searchParams;
  const hosts = parsed.hostname === "" ? (parameters.get("host") ?? "").split(",") : [parsed.hostname];
  if (hosts.every((host) => host === "" || host.startsWith("/") || isLoopbackHost(host))) return true;
  return parameters.get("sslmode") === "verify-full"
    && (parameters.get("sslrootcert") ?? "").trim() !== ""
    && !parameters.has("uselibpqcompat")
    && !["0", "false"].includes(parameters.get("ssl") ?? "");
}

/**
 * Fail-closed floors for `NODE_ENV === "production"` (R2; L5-F3, L5-F5, L4-F5, L1 q10).
 * Every `*_DATABASE_URL` off-box must pin verified TLS; content encryption must be on
 * wherever the shape carries the flag; cleartext Hatchet gRPC and a public API bind are refused.
 */
export function assertProductionFloors(environment: Readonly<Record<string, unknown>>): void {
  if (environment.NODE_ENV !== "production") return;
  for (const [key, value] of Object.entries(environment)) {
    if ((key === "DATABASE_URL" || key.endsWith("_DATABASE_URL"))
      && typeof value === "string" && !databaseUrlSatisfiesTlsFloor(value)) {
      throw new TypeError(`DATABASE_URL_TLS_REQUIRED:${key}`);
    }
  }
  if (environment.CONTENT_ENCRYPTION_ENABLED !== undefined
    && environment.CONTENT_ENCRYPTION_ENABLED !== "true") {
    throw new TypeError("CONTENT_ENCRYPTION_REQUIRED_IN_PRODUCTION");
  }
  if (environment.HATCHET_TLS_STRATEGY === "none") {
    const hatchetHost = typeof environment.HATCHET_HOST_PORT === "string"
      ? hostOfHostPort(environment.HATCHET_HOST_PORT)
      : "";
    if (!isLoopbackHost(hatchetHost)) throw new TypeError("HATCHET_TLS_REQUIRED");
  }
  if (typeof environment.API_HOST === "string" && !isLoopbackHost(environment.API_HOST)) {
    throw new TypeError("API_HOST_MUST_BE_LOOPBACK");
  }
}

function withProductionFloors<T extends Readonly<Record<string, unknown>>>(environment: T): T {
  assertProductionFloors(environment);
  return environment;
}

/** NV-11: publication key custody (keys, store, cleanup) is separate from publication SERVING. Erasure needs custody
 *  whenever a database may hold publication keys, so it is engaged when serving or when it is fully configured. */
export function publicationCustodyOf(environment: Readonly<{
  PUBLICATION_ENABLED?: string; CORPUS_KEK_PATH?: string | undefined;
  PUBLICATION_KEY_STORE_PATH?: string | undefined; PUBLICATION_CLEANUP_DATABASE_URL?: string | undefined;
}>): Readonly<{ keys: boolean; cleanup: boolean }> {
  const serving = environment.PUBLICATION_ENABLED === "true";
  const keys = serving || (environment.CORPUS_KEK_PATH !== undefined && environment.PUBLICATION_KEY_STORE_PATH !== undefined);
  return Object.freeze({ keys, cleanup: serving || (keys && environment.PUBLICATION_CLEANUP_DATABASE_URL !== undefined) });
}

function validateApiEnvironment(
  environment: z.infer<z.ZodObject<typeof apiEnvironmentShape>>
) {
  const custody = publicationCustodyOf(environment);
  if (environment.EVALUATOR_DEV_MENU_ENABLED === "true"
    && environment.EVALUATOR_DEV_MENU_DATABASE_URL === undefined) {
    throw new TypeError("EVALUATOR_DEV_MENU_DATABASE_URL_REQUIRED");
  }
  if (environment.EVALUATOR_DEV_MENU_ENABLED === "true" && environment.NODE_ENV !== "development") {
    throw new TypeError("EVALUATOR_DEV_MENU_PRODUCTION_FORBIDDEN");
  }
  if (environment.CONTENT_BLIND_INDEX_KEY_PATH !== undefined) {
    throw new TypeError("CONTENT_BLIND_INDEX_V1_KEY_MUST_BE_RETIRED");
  }
  if (environment.ERASURE_DATABASE_URL === environment.DATABASE_URL
    || environment.ERASURE_DATABASE_URL === environment.AUTHORIZATION_DATABASE_URL
    || environment.ERASURE_DATABASE_URL === environment.PUBLICATION_CLEANUP_DATABASE_URL
    || environment.ERASURE_DATABASE_URL === environment.CONTENT_PROVISION_DATABASE_URL
    || environment.ERASURE_DATABASE_URL === environment.EVALUATOR_DEV_MENU_DATABASE_URL) {
    throw new TypeError("ERASURE_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.DATA_EXPORT_STORE_PATH !== undefined && environment.DATA_EXPORT_DATABASE_URL === undefined) {
    throw new TypeError("DATA_EXPORT_DATABASE_URL_REQUIRED");
  }
  if (environment.DATA_EXPORT_DATABASE_URL !== undefined && [
    environment.DATABASE_URL, environment.AUTHORIZATION_DATABASE_URL,
    environment.CONTENT_PROVISION_DATABASE_URL, environment.PUBLICATION_CLEANUP_DATABASE_URL,
    environment.ERASURE_DATABASE_URL, environment.SUPPORT_DATABASE_URL,
    environment.EVALUATOR_DEV_MENU_DATABASE_URL,
    // Row-level security S01 (DECISIONS D66, B6 (b)): both system logins read every account.
    environment.API_SYSTEM_DATABASE_URL, environment.API_AUTHORIZATION_SYSTEM_DATABASE_URL
  ].includes(environment.DATA_EXPORT_DATABASE_URL)) {
    throw new TypeError("DATA_EXPORT_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.CONTENT_PROVISION_DATABASE_URL === environment.DATABASE_URL
      || environment.CONTENT_PROVISION_DATABASE_URL === environment.AUTHORIZATION_DATABASE_URL
      || environment.CONTENT_PROVISION_DATABASE_URL === environment.PUBLICATION_CLEANUP_DATABASE_URL) {
    throw new TypeError("CONTENT_PROVISION_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.PUBLICATION_ENABLED === "true"
    && (environment.CORPUS_KEK_PATH === undefined
      || environment.PUBLICATION_KEY_STORE_PATH === undefined)) {
    throw new TypeError("PUBLICATION_KEY_PATHS_REQUIRED");
  }
  if (environment.PUBLICATION_ENABLED === "true"
    && environment.CONTENT_ENCRYPTION_ENABLED !== "true") {
    throw new TypeError("PUBLICATION_REQUIRES_CONTENT_ENCRYPTION");
  }
  if (environment.AUTHORIZATION_DATABASE_URL === undefined) {
    throw new TypeError("AUTHORIZATION_DATABASE_URL_REQUIRED");
  }
  // Row-level security S01 (DECISIONS D29): each system login is its own URL, never a T1 login's or the other's.
  if (environment.API_SYSTEM_DATABASE_URL === undefined) {
    throw new TypeError("API_SYSTEM_DATABASE_URL_REQUIRED");
  }
  if (environment.API_AUTHORIZATION_SYSTEM_DATABASE_URL === undefined) {
    throw new TypeError("API_AUTHORIZATION_SYSTEM_DATABASE_URL_REQUIRED");
  }
  if (environment.API_SYSTEM_DATABASE_URL === environment.DATABASE_URL
    || environment.API_SYSTEM_DATABASE_URL === environment.AUTHORIZATION_DATABASE_URL
    || environment.API_SYSTEM_DATABASE_URL === environment.API_AUTHORIZATION_SYSTEM_DATABASE_URL) {
    throw new TypeError("API_SYSTEM_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.API_AUTHORIZATION_SYSTEM_DATABASE_URL === environment.DATABASE_URL
    || environment.API_AUTHORIZATION_SYSTEM_DATABASE_URL === environment.AUTHORIZATION_DATABASE_URL) {
    throw new TypeError("API_AUTHORIZATION_SYSTEM_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.PUBLICATION_ENABLED === "true"
    && environment.PUBLICATION_CLEANUP_DATABASE_URL === undefined) {
    throw new TypeError("PUBLICATION_CLEANUP_DATABASE_URL_REQUIRED");
  }
  if (custody.cleanup
    && (environment.PUBLICATION_CLEANUP_DATABASE_URL === environment.DATABASE_URL
      || environment.PUBLICATION_CLEANUP_DATABASE_URL === environment.AUTHORIZATION_DATABASE_URL)) {
    throw new TypeError("PUBLICATION_CLEANUP_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.AUTHORIZATION_DATABASE_URL === environment.DATABASE_URL) {
    throw new TypeError("AUTHORIZATION_DATABASE_URL_MUST_BE_SEPARATE");
  }
  const supportConflicts = [
    environment.DATABASE_URL,
    environment.AUTHORIZATION_DATABASE_URL,
    environment.CONTENT_PROVISION_DATABASE_URL,
    environment.PUBLICATION_CLEANUP_DATABASE_URL,
    environment.ERASURE_DATABASE_URL,
    environment.EVALUATOR_DEV_MENU_DATABASE_URL
  ];
  if (supportConflicts.includes(environment.SUPPORT_DATABASE_URL)) {
    throw new TypeError("SUPPORT_DATABASE_URL_MUST_BE_SEPARATE");
  }
  if (environment.SUPPORT_KEK_PATH === environment.KEK_PATH
    || environment.SUPPORT_KEK_PATH === environment.CORPUS_KEK_PATH
    || environment.SUPPORT_KEK_PATH === environment.BLIND_INDEX_KEY_PATH
    || environment.SUPPORT_KEK_PATH === environment.AUDIT_SOURCE_IP_SALT_PATH) {
    throw new TypeError("SUPPORT_KEK_PATH_MUST_BE_SEPARATE");
  }
  if (custody.keys
    && (environment.CORPUS_KEK_PATH === environment.KEK_PATH
      || environment.PUBLICATION_KEY_STORE_PATH === environment.USER_DEK_STORE_PATH)) {
    throw new TypeError("PUBLICATION_KEY_DOMAIN_MUST_BE_SEPARATE");
  }
  // L1: the records key is its own file. The byte-level pairwise check runs at boot
  // (assertPublicationSecretDomains); this refuses the obvious mistake before any file is opened.
  if ([
    environment.KEK_PATH, environment.SUPPORT_KEK_PATH, environment.CORPUS_KEK_PATH,
    environment.BLIND_INDEX_KEY_PATH, environment.AUDIT_SOURCE_IP_SALT_PATH,
    environment.KEK_PREVIOUS_PATH, environment.CORPUS_KEK_PREVIOUS_PATH,
    environment.SUPPORT_KEK_PREVIOUS_PATH
  ].includes(environment.RECORDS_KEY_PATH)) {
    throw new TypeError("RECORDS_KEY_PATH_MUST_BE_SEPARATE");
  }
  assertProductionFloors(environment);
  const deploymentMode = resolveDeploymentMode(environment.DEBATEAI_DEPLOYMENT_MODE, environment.NODE_ENV);
  if (deploymentMode === "hosted"
    && (environment.GEOIP_COUNTRY_DB_PATH === undefined || environment.TOR_EXIT_LIST_PATH === undefined)) {
    throw new TypeError("GEOIP_PATHS_REQUIRED");
  }
  // Auth API hardening 2026-10-09: hosted sign-up, resend and social sign-up need the Turnstile relay.
  // Without its address every proof fails closed (TURNSTILE_UNAVAILABLE), a silent sign-up outage, so a
  // hosted API refuses to start instead. Local mode keeps it optional.
  const turnstileBeyondSignup = environment.TURNSTILE_LOGIN_REQUIRED === "true"
    || environment.TURNSTILE_RECOVERY_REQUIRED === "true";
  if ((deploymentMode === "hosted" || turnstileBeyondSignup) && environment.TURNSTILE_SOCKET_PATH === undefined) {
    throw new TypeError("TURNSTILE_SOCKET_PATH_REQUIRED");
  }
  // Side-by-side §1: the key names this API's own register version (and a real source revision when hosted).
  const releaseKey = assertReleaseKeyForRegister(environment.RELEASE_KEY, environment.REGISTER_VERSION, deploymentMode);
  return { ...environment, RELEASE_KEY: releaseKey, DEPLOYMENT_MODE: deploymentMode };
}

export function parseApiEnvironment(
  source: Readonly<Record<string, string | undefined>>
) {
  // The live payments switch takes one value; any other is refused by name, never echoed (the shape would refuse it unnamed).
  if (source.PREVIEW_LIVE_PAYMENTS !== undefined && source.PREVIEW_LIVE_PAYMENTS !== "real-money") {
    throw new TypeError("PREVIEW_LIVE_PAYMENTS_REFUSED:value");
  }
  const staffAccess = parseStaffAccessEnvironment(source);
  const environment = validateApiEnvironment(parseEnvironmentSource(apiEnvironmentShape, source));
  const preview = parsePreviewEnvironment(source.PREVIEW_PROVIDER_TEST_CONFIG_JSON);
  return { ...environment, STAFF_ACCESS: staffAccess, ...preview,
    PREVIEW_TEAM_USER_IDS: parsePreviewTeamUserIds(environment.PREVIEW_TEAM_USER_IDS_JSON, preview.PREVIEW_GATE_SETTINGS !== undefined),
    PREVIEW_ASKS_OPEN: parsePreviewAsksOpenTo(environment.PREVIEW_ASKS_OPEN_TO, {
      previewConfigured: preview.PREVIEW_GATE_SETTINGS !== undefined,
      teamKeyPresent: environment.PREVIEW_TEAM_USER_IDS_JSON !== undefined,
      hosted: environment.DEPLOYMENT_MODE === "hosted" }) };
}

/**
 * Side-by-side spec §13 ADDITION D13-D14 (owner 2026-10-22): the one preview variable, PREVIEW_PROVIDER_TEST_CONFIG_JSON,
 * parsed for the API and the runner alike (no new variable). It may carry the gate part with a line-up (the two old
 * forms) or the gate part alone (the sockets-only form: the line-up then lives in the settings version,
 * previewLineUpPolicy). Three parsed keys:
 * - PREVIEW_GATE_SETTINGS: the gate part (deployment, wire word, sockets, scope), present for every form; "is this the
 *   preview?" keys on it (the team rule, the hosted preview's check, the runner launcher's start rule);
 * - PREVIEW_ENV_LINE_UP: the old forms' rosters and table (the fallback for a settings version without the row, D14),
 *   null for the sockets-only form;
 * - PREVIEW_PROVIDER_TEST_CONFIG: exactly today's parse of the two old forms (parsePreviewProviderTestConfig, unchanged),
 *   undefined for the sockets-only form (its readers move to the per-version line-up in SA4/SA6).
 * All three are undefined without the variable. A refused value throws the parsers' own codes, as before; whether a
 * sockets-only value may boot beside a given site version is the boot's decision (D15), not this parse's.
 */
function parsePreviewEnvironment(source: string | undefined) {
  const parsed = parsePreviewEnvironmentConfig(source);
  return {
    PREVIEW_GATE_SETTINGS: parsed?.gate,
    PREVIEW_ENV_LINE_UP: parsed?.envLineUp,
    PREVIEW_PROVIDER_TEST_CONFIG: parsed === undefined || parsed.envLineUp === null ? undefined : parsePreviewProviderTestConfig(source)
  };
}

/** NETOPIA (spec 2026-10-05 §2.17.1): the payment system's four settings, in the order a missing one is reported. */
export const NETOPIA_ENVIRONMENT_KEYS = Object.freeze([
  "NETOPIA_API_BASE_URL", "NETOPIA_POS_SIGNATURE", "NETOPIA_API_KEY_PATH", "NETOPIA_IPN_KEYS_PATH"
] as const);
export type NetopiaEnvironmentKey = typeof NETOPIA_ENVIRONMENT_KEYS[number];

/**
 * NETOPIA spec 2026-10-05 §2.17.1: the API settings of the previous card processor are removed from the shape, so a
 * boot ignores them. A boot that still finds one names it once (main.ts), never its value, and starts normally.
 */
export const RETIRED_BILLING_SETTINGS = Object.freeze([
  "XMONEY_PRIVATE_KEY_PATH", "XMONEY_PUBLIC_KEY", "XMONEY_SITE_ID", "XMONEY_API_BASE_URL"
] as const);
export type RetiredBillingSetting = typeof RETIRED_BILLING_SETTINGS[number];

/** The removed settings that are set in `source`, in the list's order; an empty value counts as set. */
export function retiredBillingSettingsIn(source: EnvironmentSource): ReadonlyArray<RetiredBillingSetting> {
  return Object.freeze(RETIRED_BILLING_SETTINGS.filter((key) => source[key] !== undefined));
}

export function loadRetiredBillingSettings(): ReadonlyArray<RetiredBillingSetting> {
  return retiredBillingSettingsIn(process.env);
}

/** Paid plans: the ten keys of the billing group, in the order a missing one is reported. */
export const BILLING_ENVIRONMENT_KEYS = Object.freeze([
  "NETOPIA_API_BASE_URL", "NETOPIA_POS_SIGNATURE", "NETOPIA_API_KEY_PATH", "NETOPIA_IPN_KEYS_PATH",
  "QUADERNO_API_KEY_PATH", "QUADERNO_API_BASE_URL",
  "SMARTBILL_CREDENTIALS_PATH", "SMARTBILL_API_BASE_URL", "SMARTBILL_SERIES",
  "OWNER_REPORT_EMAIL_PATH"
] as const);
export type BillingEnvironmentKey = typeof BILLING_ENVIRONMENT_KEYS[number];

/**
 * NETOPIA's settings as the boot holds them. Which of the four bases the URL names (and so sandbox or live), and the
 * POS signature's form, are NETOPIA's facts: `loadNetopiaConnectors` checks them with @debateai/payments-netopia's own
 * table, in the same boot step, under the same code (BILLING_CONFIGURATION_INVALID:<KEY>).
 */
export type NetopiaEnvironmentGroup = Readonly<{
  netopiaApiBaseUrl: string; netopiaPosSignature: string; netopiaApiKeyPath: string; netopiaIpnKeysPath: string;
  /** R-7: PUBLIC_APP_URL reduced to its origin; the notify address is built from it. */
  publicAppUrl: string;
}>;

export type BillingEnvironmentGroup = NetopiaEnvironmentGroup & Readonly<{
  quadernoApiKeyPath: string; quadernoApiBaseUrl: string;
  smartbillCredentialsPath: string; smartbillApiBaseUrl: string; smartbillSeries: string;
  ownerReportEmailPath: string;
}>;

type GroupKey = BillingEnvironmentKey;
type GroupSource = Readonly<Partial<Record<GroupKey, string | undefined>>> & Readonly<{ PUBLIC_APP_URL: string }>;

function billingInvalid(key: GroupKey): never {
  throw new TypeError(`BILLING_CONFIGURATION_INVALID:${key}`);
}

function httpsBillingUrl(value: string, key: GroupKey): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return billingInvalid(key);
  }
  if (url.protocol !== "https:") billingInvalid(key);
  return url;
}

function presentValue(environment: GroupSource, key: GroupKey): string | null {
  const found = environment[key];
  return found === undefined || found.trim() === "" ? null : found;
}

function requiredValue(environment: GroupSource, key: GroupKey): string {
  const found = presentValue(environment, key);
  if (found === null) throw new TypeError(`BILLING_CONFIGURATION_INCOMPLETE:${key}`);
  return found;
}

/** Drops every trailing "/"; a loop, not a pattern (a `/+$` regex is quadratic on a long run of slashes). */
function trimSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

/**
 * NETOPIA's group alone: the provider-only mode (hosted, billing off) builds the NETOPIA connector from it, and
 * readBillingEnvironmentGroup reads it first. BILLING_CONFIGURATION_INCOMPLETE:<KEY> names the first missing key.
 */
export function readNetopiaEnvironmentGroup(environment: GroupSource): NetopiaEnvironmentGroup {
  const values = Object.fromEntries(NETOPIA_ENVIRONMENT_KEYS.map((key) => [key, requiredValue(environment, key)])) as
    Record<NetopiaEnvironmentKey, string>;
  httpsBillingUrl(values.NETOPIA_API_BASE_URL, "NETOPIA_API_BASE_URL");
  return Object.freeze({
    netopiaApiBaseUrl: trimSlashes(values.NETOPIA_API_BASE_URL),
    netopiaPosSignature: values.NETOPIA_POS_SIGNATURE,
    netopiaApiKeyPath: values.NETOPIA_API_KEY_PATH,
    netopiaIpnKeysPath: values.NETOPIA_IPN_KEYS_PATH,
    publicAppUrl: new URL(environment.PUBLIC_APP_URL).origin
  });
}

/**
 * A22: called by the API boot ONLY when hosted and the billingPolicy row in force says enabled.
 * BILLING_CONFIGURATION_INCOMPLETE:<KEY> names the first missing key; BILLING_CONFIGURATION_INVALID:<KEY>
 * a malformed one. The public origin is taken from PUBLIC_APP_URL (R-7), which the shape already requires
 * to be https, so billing's return, notify and cancel links can never drift from the site's own address.
 */
export function readBillingEnvironmentGroup(environment: GroupSource): BillingEnvironmentGroup {
  const netopia = readNetopiaEnvironmentGroup(environment);
  const value = (key: BillingEnvironmentKey): string => requiredValue(environment, key);
  const quadernoApiKeyPath = value("QUADERNO_API_KEY_PATH");
  const quadernoApiBaseUrl = value("QUADERNO_API_BASE_URL");
  const smartbillCredentialsPath = value("SMARTBILL_CREDENTIALS_PATH");
  const smartbillApiBaseUrl = value("SMARTBILL_API_BASE_URL");
  const smartbillSeries = value("SMARTBILL_SERIES");
  const ownerReportEmailPath = value("OWNER_REPORT_EMAIL_PATH");
  httpsBillingUrl(quadernoApiBaseUrl, "QUADERNO_API_BASE_URL");
  httpsBillingUrl(smartbillApiBaseUrl, "SMARTBILL_API_BASE_URL");
  if (!/^[A-Za-z0-9]{1,16}$/u.test(smartbillSeries)) billingInvalid("SMARTBILL_SERIES");
  return Object.freeze({
    ...netopia,
    quadernoApiKeyPath,
    quadernoApiBaseUrl: trimSlashes(quadernoApiBaseUrl),
    smartbillCredentialsPath,
    smartbillApiBaseUrl: trimSlashes(smartbillApiBaseUrl),
    smartbillSeries,
    ownerReportEmailPath
  });
}

/**
 * NETOPIA spec 2026-10-05 §2.17.3: `pnpm billing:check` reads the API's billing settings AS THEY ARE (it runs under
 * systemd-run with the API's EnvironmentFile), so it can say which one is missing or malformed instead of stopping at
 * the first. It judges each one itself and prints no value. Exactly the listed keys that are set come back.
 */
export const BILLING_CHECK_ENVIRONMENT_KEYS = Object.freeze([...BILLING_ENVIRONMENT_KEYS, "PUBLIC_APP_URL"] as const);
export type BillingCheckEnvironmentKey = typeof BILLING_CHECK_ENVIRONMENT_KEYS[number];
export type BillingCheckEnvironment = Readonly<Partial<Record<BillingCheckEnvironmentKey, string>>>;

export function readBillingCheckEnvironment(source: EnvironmentSource): BillingCheckEnvironment {
  const values: Partial<Record<BillingCheckEnvironmentKey, string>> = {};
  for (const key of BILLING_CHECK_ENVIRONMENT_KEYS) {
    const value = source[key];
    if (value !== undefined) values[key] = value;
  }
  return Object.freeze(values);
}

export function loadBillingCheckEnvironment(): BillingCheckEnvironment {
  return readBillingCheckEnvironment(process.env);
}

/**
 * V-3. What `apps/runner/src/rotate-kek-cli.ts` needs. Each `*_KEK_PREVIOUS_PATH`
 * is OPTIONAL because its absence is the steady state: an operator sets it only
 * for the length of a changeover and removes it once a verification pass is
 * clean.
 *
 * The corpus pair is NOT optional in the way it looks. The command applies the
 * API's own rule: with `PUBLICATION_ENABLED=true` both `CORPUS_KEK_PATH` and
 * `PUBLICATION_KEY_STORE_PATH` are required and their absence fails the run,
 * and half a pair fails it whatever the flag says. Only a host that never
 * enabled publication may leave both unset, and the command prints that store
 * as declined by configuration rather than counting it as a clean zero.
 */
const keyRotationEnvironmentShape = {
  KEK_PATH: kekPath,
  KEK_PREVIOUS_PATH: z.string().min(1).optional(),
  USER_DEK_STORE_PATH: z.string().min(1),
  CORPUS_KEK_PATH: z.string().min(1).optional(),
  CORPUS_KEK_PREVIOUS_PATH: z.string().min(1).optional(),
  PUBLICATION_KEY_STORE_PATH: z.string().min(1).optional(),
  PUBLICATION_ENABLED: z.enum(["true", "false"]).default("false"),
  SUPPORT_KEK_PATH: kekPath,
  SUPPORT_KEK_PREVIOUS_PATH: z.string().min(1).optional(),
  // The ONLY database this command opens. It writes two support key columns and
  // touches nothing else, so it asserts the support role alone
  // (assertSupportPrincipalRole) and never holds the runtime credential.
  SUPPORT_DATABASE_URL: z.string().url(),
  DEBATEAI_CUSTODY_GROUP: z.string().min(1).optional(),
  /**
   * C-I7. Present for the production floors alone, which is the rule C1 wrote
   * and `tests/unit/production-environment-floors.test.ts` pins: EVERY loader
   * floors every `*_DATABASE_URL` in production. Without it this command was
   * the one place `SUPPORT_DATABASE_URL` was never floored — and it is the
   * command that rewrites both support key columns, so an off-box support
   * database with no verified TLS carried the whole re-wrap in cleartext.
   */
  NODE_ENV: nodeEnvironment
} as const;

export function parseKeyRotationEnvironment(source: EnvironmentSource) {
  return withProductionFloors(parseEnvironmentSource(keyRotationEnvironmentShape, source));
}

export function loadKeyRotationEnvironment() {
  return parseEnvironment(keyRotationEnvironmentShape);
}

export function loadApiEnvironment() {
  return parseApiEnvironment(process.env);
}

export function loadRunnerEnvironment() {
  return parseRunnerEnvironment(process.env);
}

const runnerEnvironmentShape = {
    PREVIEW_PROVIDER_TEST_CONFIG_JSON: z.string().min(1).max(8192).optional(),
    /**
     * The same team list as the API's key, so the runner's start-up can refuse work no team
     * member owns before it hands any job to the job system. Same rules as the API's (parsed with
     * the preview configuration below); with asks open the start-up gate does not read it, and under
     * "everyone-with-listed-buyers" it is here only so both files keep one list.
     */
    PREVIEW_TEAM_USER_IDS_JSON: z.string().max(4096).optional(),
    /** The API's same setting, parsed by the same rules, so the runner's start gate agrees with the API's routes. */
    PREVIEW_ASKS_OPEN_TO: z.string().max(32).optional(),
    KEK_PATH: kekPath,
    /**
     * V-3, fix wave A-C2. The runner's half of a changeover. It holds ONE
     * master key — its own copy of the user-DEK KEK — so this is the only
     * previous path its shape carries: `CORPUS_KEK_PREVIOUS_PATH` and
     * `SUPPORT_KEK_PREVIOUS_PATH` are refused here exactly as their current
     * halves are, because this principal has no corpus and no support key.
     * Absent is the steady state and the single-key behaviour of today.
     */
    KEK_PREVIOUS_PATH: z.string().min(1).optional(),
    DATABASE_URL: z.string().url(), RUNNER_WORKER_ID: z.string().min(1),
    REGISTER_VERSION: legacyRegisterVersion, NODE_ENV: nodeEnvironment,
    CONTENT_ENCRYPTION_ENABLED: z.enum(["true", "false"]).default("false"),
    CONTENT_BLIND_INDEX_KEY_PATH: z.string().min(1).optional(),
    USER_DEK_STORE_PATH: z.string().min(1).optional(),
    // V-19: the runner reads the API's user-DEK store and owns none of it, so
    // this is the setting that lets it in. Same shape and meaning as the API's.
    DEBATEAI_CUSTODY_GROUP: z.string().min(1).optional(),
    // V-9(c): see the API shape. Same key, same meaning, one deployment.
    DEBATEAI_DEPLOYMENT_MODE: z.string().min(1).optional(),
    CLAIM_MS: positiveInteger, CLAIM_MARGIN_MS: nonNegativeInteger,
    JUDGE_MAX_ATTEMPTS: positiveInteger, JUDGE_TOKEN_CEILING: positiveInteger, JUDGE_DEADLINE_MS: positiveInteger,
    PROVIDER_REF: z.string().min(1), JUDGE_CONTRACT_HASH: z.string().min(1),
    COMPOSER_CONTRACT_HASH: z.string().min(1), CONFORMANCE_CONTRACT_HASH: z.string().min(1),
    PROPAGATION_CONTRACT_HASH: z.string().min(1), SERVE_CONTRACT_HASH: z.string().min(1),
    MAX_RECOMPOSE: positiveInteger, FACT_BUNDLE_VERSION: positiveInteger,
    JUDGEMENT_NUMBER_KIND: z.string().min(1), JUDGEMENT_PRODUCER: z.string().min(1),
    PROPAGATION_NUMBER_KIND: z.string().min(1), PROPAGATION_PRODUCER: z.string().min(1),
    HATCHET_ENGINE_RETRIES: nonNegativeInteger, HATCHET_WORKER_NAME: z.string().min(1),
    // V-20, ruled 2026-09-22: despite their name these three describe the
    // PRIMARY provider, and a hosted deployment has no self-hosted inference
    // server to describe. Absent, `PROVIDER_DISCOVERY_TARGETS_JSON` is the
    // single source; present (development), the cross-check is unchanged.
    VLLM_BASE_URL: z.string().url().optional(),
    VLLM_MODEL: z.string().min(1).optional(),
    VLLM_MAKER: z.string().min(1).optional(),
    VLLM_AUTHORIZATION: z.string().min(1).optional(),
    PROVIDER_DISCOVERY_TARGETS_JSON: z.string().min(1).optional(),
    // T3C / F34: the runner re-probes each pinned panel member at claim time
    // (DR-182 VROW-5), so it needs the same probe timeout the API already reads.
    // Same key, same shape, same default — one knob, two entry points.
    PROVIDER_PROBE_TIMEOUT_MS: positiveInteger.default(5_000),
    // Verdict story (spec §5.1): the shape pack's directory. Absent, the pack is
    // found relative to the repository; a path that does not resolve fails loudly
    // (STORY_PACK_DIR_UNRESOLVED) and only switches the story off.
    DEBATEAI_STORY_SHAPES_DIR: z.string().min(1).optional(),
    /**
     * A person's private copy of a public debate (migration 0256), OFF by default. While off, the runner reads no copy anywhere: public digs
     * and first debates run exactly as before. While on, a dig the API joined to a person's copy is written onto that copy (its rewrite, the
     * climb and the copy's main answer), and the copies' sweep runs. Switch it on before the API's own switch of the same name, so no dig is
     * joined to a copy that no runner writes; turned off again, digs already joined wait, written by nothing, until it is on again.
     */
    PRIVATE_COPY_OFFERED: z.enum(["true", "false"]).default("false"),
    ...hatchetShape
} as const;

export function parseRunnerEnvironment(source: EnvironmentSource) {
  const environment = parseEnvironmentSource(runnerEnvironmentShape, source);
  if (environment.CONTENT_BLIND_INDEX_KEY_PATH !== undefined) {
    throw new TypeError("CONTENT_BLIND_INDEX_V1_KEY_MUST_BE_RETIRED");
  }
  if (environment.CONTENT_ENCRYPTION_ENABLED === "true"
    && environment.USER_DEK_STORE_PATH === undefined) {
    throw new TypeError("CONTENT_ENCRYPTION_KEY_PATHS_REQUIRED");
  }
  // V-20: the three keys are one declaration, all or none. Half a set is neither
  // source of truth — the cross-check would compare a declared primary against
  // values nobody finished writing — so it refuses here rather than at the first
  // claim, and `VLLM_AUTHORIZATION` alone declares a credential for nothing.
  const declaredPrimary = [
    environment.VLLM_BASE_URL, environment.VLLM_MODEL, environment.VLLM_MAKER
  ].filter((value) => value !== undefined).length;
  if (declaredPrimary !== 0 && declaredPrimary !== 3) {
    throw new TypeError("RUNNER_PRIMARY_PROVIDER_KEYS_INCOMPLETE");
  }
  if (declaredPrimary === 0 && environment.VLLM_AUTHORIZATION !== undefined) {
    throw new TypeError("RUNNER_PRIMARY_PROVIDER_KEYS_INCOMPLETE");
  }
  assertProductionFloors(environment);
  // Addition D14: the gate part, the env line-up and today's config (parsePreviewEnvironment, the API's same parse).
  const preview = parsePreviewEnvironment(environment.PREVIEW_PROVIDER_TEST_CONFIG_JSON);
  const previewTeamUserIds = parsePreviewTeamUserIds(environment.PREVIEW_TEAM_USER_IDS_JSON, preview.PREVIEW_GATE_SETTINGS !== undefined);
  const deploymentMode = resolveDeploymentMode(environment.DEBATEAI_DEPLOYMENT_MODE, environment.NODE_ENV);
  const previewAsksOpen = parsePreviewAsksOpenTo(environment.PREVIEW_ASKS_OPEN_TO, {
    previewConfigured: preview.PREVIEW_GATE_SETTINGS !== undefined,
    teamKeyPresent: environment.PREVIEW_TEAM_USER_IDS_JSON !== undefined,
    hosted: deploymentMode === "hosted" });
  // Side-by-side §1: the same check as the API's, so a runner never serves under another release's name.
  const releaseKey = assertReleaseKeyForRegister(environment.RELEASE_KEY, environment.REGISTER_VERSION, deploymentMode);
  return {
    ...environment,
    RELEASE_KEY: releaseKey,
    ...preview,
    PREVIEW_TEAM_USER_IDS: previewTeamUserIds,
    PREVIEW_ASKS_OPEN: previewAsksOpen,
    DEPLOYMENT_MODE: deploymentMode
  };
}

const observationAbsolutePath = z.string().min(1).regex(/^\//u);
const observationAgentEnvironmentShape = {
  OBSERVATION_DATABASE_URL: z.string().url(),
  OBSERVATION_STATE_DIR: observationAbsolutePath,
  OBSERVATION_TARGETS_PATH: observationAbsolutePath,
  OBSERVATION_HATCHET_TOKEN_PATH: z.string().min(1).optional()
} as const;

export function loadObservationAgentEnvironment() {
  const observationEnvironment = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.startsWith("OBSERVATION_"))
  );
  const environment = Object.freeze(
    z.object(observationAgentEnvironmentShape).strict().parse(observationEnvironment)
  );
  // C1 / L5-F3: every loader floors its `*_DATABASE_URL` in production. NODE_ENV is read
  // for the floor only — the agent's ruled inputs stay the four OBSERVATION_ keys above.
  assertProductionFloors({ ...environment, NODE_ENV: process.env.NODE_ENV });
  return environment;
}

/**
 * Task 14 amendment. Which keys each service's strict shape REQUIRES and which it merely
 * ACCEPTS, read from the shape itself so a deployment template can be checked against it
 * (`tests/architecture/vps-env-examples-match-shapes.test.ts`). A key is required when the
 * shape refuses it absent — a zod failure or a typed refusal such as `KEK_UNRESOLVED`; a key
 * with a default or an `.optional()` is accepted-only. Conditional requirements (a key made
 * mandatory by another key's value, like `CORPUS_KEK_PATH` under `PUBLICATION_ENABLED=true`)
 * are the loaders' business and are not reported here.
 */
export type EnvironmentKeyInventory = Readonly<{
  required: readonly string[];
  optional: readonly string[];
}>;

function environmentKeyInventory(shape: z.ZodRawShape): EnvironmentKeyInventory {
  const required: string[] = [];
  const optional: string[] = [];
  for (const [key, schema] of Object.entries(shape)) {
    let acceptsAbsent: boolean;
    try {
      acceptsAbsent = (schema as z.ZodType).safeParse(undefined).success;
    } catch {
      acceptsAbsent = false;
    }
    (acceptsAbsent ? optional : required).push(key);
  }
  return Object.freeze({
    required: Object.freeze(required),
    optional: Object.freeze(optional)
  });
}

export const API_ENVIRONMENT_KEYS = environmentKeyInventory(apiEnvironmentShape);
export const RUNNER_ENVIRONMENT_KEYS = environmentKeyInventory(runnerEnvironmentShape);
export const OBSERVATION_AGENT_ENVIRONMENT_KEYS =
  environmentKeyInventory(observationAgentEnvironmentShape);

/** Configuration shape only: custody, implementation and independent alert readiness are later activation gates. */
export function parseStaffAccessEnvironment(source: EnvironmentSource): StaffAccessEnvironment {
  const version = source.STAFF_ACCESS_POLICY_VERSION;
  const fundingKeys = ["INTERNAL_ALLOWANCE_POLICY_VERSION", "INTERNAL_ALLOWANCE_CURRENCY", "INTERNAL_ALLOWANCE_MAXIMUM_GRANT_MICROS",
    "INTERNAL_ALLOWANCE_MAXIMUM_DAY_MICROS", "INTERNAL_ALLOWANCE_MAXIMUM_WEEK_MICROS", "INTERNAL_ALLOWANCE_MAXIMUM_LIFETIME_MS",
    "INTERNAL_ALLOWANCE_FINISH_ALLOWANCE_BP", "INTERNAL_ALLOWANCE_POLICY_SOURCE_REF"];
  const hasFunding = fundingKeys.some(key => source[key] !== undefined);
  if ((version === undefined || version === "1") && hasFunding) throw new TypeError("INTERNAL_ALLOWANCE_STAFF_V2_REQUIRED");
  if (version === undefined || version === "1") return Object.freeze({ policyVersion: 1 });
  if (version !== "2") throw new TypeError("STAFF_ACCESS_POLICY_VERSION_INVALID");
  const publicUrl = source.PUBLIC_APP_URL;
  const origin = source.STAFF_WEBAUTHN_ORIGIN;
  const rpId = source.STAFF_WEBAUTHN_RP_ID;
  const configPath = source.STAFF_INDEPENDENT_ALERT_CONFIG_PATH;
  const operatorModulePath = source.STAFF_ALERT_OPERATOR_MODULE_PATH, operatorModuleSha256 = source.STAFF_ALERT_OPERATOR_MODULE_SHA256;
  if (!publicUrl || !origin || !rpId || !configPath || !operatorModulePath || !operatorModuleSha256) throw new TypeError("STAFF_ACCESS_CONFIGURATION_REQUIRED");
  let app: URL;
  let ceremony: URL;
  try { app = new URL(publicUrl); ceremony = new URL(origin); }
  catch { throw new TypeError("STAFF_ACCESS_ORIGIN_INVALID"); }
  if (app.protocol !== "https:" || app.username || app.password || app.pathname !== "/" || app.search || app.hash
    || ceremony.protocol !== "https:" || origin !== ceremony.origin || origin !== app.origin
    || rpId !== app.hostname || rpId !== ceremony.hostname) {
    throw new TypeError("STAFF_ACCESS_ORIGIN_RP_MISMATCH");
  }
  if (configPath !== configPath.trim() || !isAbsolute(configPath) || /[\u0000-\u001f\u007f]/u.test(configPath)) {
    throw new TypeError("STAFF_INDEPENDENT_ALERT_CONFIG_PATH_INVALID");
  }
  if (operatorModulePath !== operatorModulePath.trim() || !isAbsolute(operatorModulePath) || /[\u0000-\u001f\u007f]/u.test(operatorModulePath) || operatorModulePath.split('/').some(part => part === '..' || part === '.')) throw new TypeError("STAFF_ALERT_OPERATOR_MODULE_PATH_INVALID");
  if (!/^[0-9a-f]{64}$/u.test(operatorModuleSha256)) throw new TypeError("STAFF_ALERT_OPERATOR_MODULE_SHA256_INVALID");
  if (!hasFunding) return Object.freeze({ policyVersion: 2, origin, rpId, independentAlertConfigPath: configPath, operatorModulePath, operatorModuleSha256 });
  if (source.INTERNAL_ALLOWANCE_POLICY_VERSION !== "1" || fundingKeys.some(key => source[key] === undefined)) throw new TypeError("INTERNAL_ALLOWANCE_CONFIGURATION_REQUIRED");
  const integer = (key: string) => {
    const text = source[key];
    if (text === undefined || !/^[1-9][0-9]*$/u.test(text)) throw new TypeError("INTERNAL_ALLOWANCE_CONFIGURATION_INVALID");
    return Number(text);
  };
  const policy = internalAllowancePolicyFromValue({ enabled: true, funding_policy_version: 1, currency: source.INTERNAL_ALLOWANCE_CURRENCY,
    maximum_grant_micros: integer("INTERNAL_ALLOWANCE_MAXIMUM_GRANT_MICROS"), maximum_day_micros: integer("INTERNAL_ALLOWANCE_MAXIMUM_DAY_MICROS"),
    maximum_week_micros: integer("INTERNAL_ALLOWANCE_MAXIMUM_WEEK_MICROS"), maximum_lifetime_ms: integer("INTERNAL_ALLOWANCE_MAXIMUM_LIFETIME_MS"),
    finish_allowance_bp: integer("INTERNAL_ALLOWANCE_FINISH_ALLOWANCE_BP") }, source.INTERNAL_ALLOWANCE_POLICY_SOURCE_REF!);
  if (!policy.enabled) throw new TypeError("INTERNAL_ALLOWANCE_CONFIGURATION_INVALID");
  return Object.freeze({ policyVersion: 2, origin, rpId, independentAlertConfigPath: configPath, operatorModulePath, operatorModuleSha256, internalAllowancePolicy: policy });
}

/** Owner CLI must inspect the full snapshot for forbidden secrets, including unexpected names. */
export function loadOwnerOperatorEnvironment(): Readonly<NodeJS.ProcessEnv> {
  return Object.freeze({ ...process.env });
}
