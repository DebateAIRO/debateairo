import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseProviderDiscoveryTargets } from "@debateai/providers";
import { loadDevelopmentApiProcessEnvironment } from "./dev-api-process.js";
import { readDevelopmentRunnerDatabaseUrl } from "./dev-api-environment.js";
import {
  DEVELOPMENT_ORGAN_COST_BOUNDS,
  DEVELOPMENT_RUN_DEATH_POLICY
} from "./dev-deployment-register.js";
import {
  parseDevelopmentProviderPanelTargets
} from "./dev-provider-panel.js";
import {
  DEFAULT_DEVELOPMENT_AUTH_STACK_PROFILE,
  type DevelopmentAuthStackProfile
} from "./dev-auth-stack-profile.js";

const DEVELOPMENT_CLAIM_MARGIN_MS = 1_000;

/**
 * The local runner's claim time: it covers the longest call a debate makes. Here that is the judge's: the answer
 * writer's and checker's rows are sealed against this judge clock and get the same deadline. The runner's own claim
 * gate checks all three bounds again before every claim.
 */
export function developmentRunnerClaimMs(): number {
  const longestDeadlineMs = DEVELOPMENT_ORGAN_COST_BOUNDS.organs.JUDGE.deadlineMs;
  return DEVELOPMENT_RUN_DEATH_POLICY.max_cooldown_holds_per_run
    * (DEVELOPMENT_RUN_DEATH_POLICY.cooldown_ms + longestDeadlineMs)
    + longestDeadlineMs
    + DEVELOPMENT_CLAIM_MARGIN_MS;
}

export type DevelopmentRunnerChildExit = Readonly<{
  code: number | null;
  signal: NodeJS.Signals | null;
}>;

export type DevelopmentRunnerChild = Readonly<{
  exited: Promise<DevelopmentRunnerChildExit>;
  ready: Promise<unknown>;
  terminate(): Promise<void>;
}>;

export type DevelopmentRunnerProcessOperations = Readonly<{
  loadApiEnvironment(repositoryRoot: string): Promise<Readonly<Record<string, string>>>;
  /** Row-level security S01 (SPEC X1): the runner's own login, the custody credential file's RUNNER_DATABASE_URL. */
  loadRunnerDatabaseUrl(repositoryRoot: string): Promise<string>;
  startRunner(environment: Readonly<Record<string, string>>): DevelopmentRunnerChild;
}>;

export type DevelopmentRunnerProcess = Readonly<{
  receipt: Readonly<{ worker: "debateai-dev-runner"; registerVersion: string; state: "REGISTERED" }>;
  exited: Promise<DevelopmentRunnerChildExit>;
  stop(): Promise<void>;
}>;

export class DevelopmentRunnerProcessError extends Error {
  constructor(code: string, cause?: unknown) {
    super(code, cause === undefined ? undefined : { cause });
    this.name = "DevelopmentRunnerProcessError";
  }
}

function createRunnerEnvironment(
  commandEnvironment: Readonly<Record<string, string>>,
  apiEnvironment: Readonly<Record<string, string>>,
  runnerDatabaseUrl: string,
  profile: DevelopmentAuthStackProfile
): Readonly<Record<string, string>> {
  const providerPanel = parseDevelopmentProviderPanelTargets(
    apiEnvironment.PROVIDER_DISCOVERY_TARGETS_JSON!,
    profile
  );
  const targets = parseProviderDiscoveryTargets(
    apiEnvironment.PROVIDER_DISCOVERY_TARGETS_JSON!,
    providerPanel.configuredProviders
  );
  const primary = targets[0];
  const registerVersion = apiEnvironment.REGISTER_VERSION;
  // Side-by-side uploads spec 2026-10-21 §1: the dev runner is the dev API's own release; it never makes up a key.
  const releaseKey = apiEnvironment.RELEASE_KEY;
  if (primary === undefined
    || registerVersion === undefined
    || releaseKey === undefined
    || apiEnvironment.REGISTER_DEPLOYMENT_RECEIPT_SHA256 === undefined
    || apiEnvironment.REGISTER_DEPLOYMENT_RECEIPT_FILE === undefined
    || apiEnvironment.PROVIDER_DISCOVERY_TARGETS_JSON !== providerPanel.targetsJson
    // Row-level security S01 (SPEC X1): the runner reads across accounts on its own login, never on the API's.
    || runnerDatabaseUrl === apiEnvironment.DATABASE_URL) {
    throw new DevelopmentRunnerProcessError("DEV_RUNNER_PROCESS_ENVIRONMENT_INVALID");
  }
  return Object.freeze({
    ...commandEnvironment,
    KEK_PATH: apiEnvironment.KEK_PATH!,
    DATABASE_URL: runnerDatabaseUrl,
    RUNNER_WORKER_ID: "development:walking-skeleton",
    DEBATEAI_DEPLOYMENT_MODE: "local",
    REGISTER_VERSION: registerVersion,
    RELEASE_KEY: releaseKey,
    REGISTER_DEPLOYMENT_RECEIPT_SHA256: apiEnvironment.REGISTER_DEPLOYMENT_RECEIPT_SHA256!,
    REGISTER_DEPLOYMENT_RECEIPT_FILE: apiEnvironment.REGISTER_DEPLOYMENT_RECEIPT_FILE!,
    CONTENT_ENCRYPTION_ENABLED: apiEnvironment.CONTENT_ENCRYPTION_ENABLED!,
    USER_DEK_STORE_PATH: apiEnvironment.USER_DEK_STORE_PATH!,
    CLAIM_MS: String(developmentRunnerClaimMs()),
    CLAIM_MARGIN_MS: String(DEVELOPMENT_CLAIM_MARGIN_MS),
    JUDGE_MAX_ATTEMPTS: "3",
    JUDGE_TOKEN_CEILING: "2048",
    JUDGE_DEADLINE_MS: "180000",
    COMPOSER_MAX_ATTEMPTS: "3",
    COMPOSER_TOKEN_CEILING: "2048",
    COMPOSER_DEADLINE_MS: "60000",
    CONFORMANCE_MAX_ATTEMPTS: "3",
    CONFORMANCE_TOKEN_CEILING: "2048",
    CONFORMANCE_DEADLINE_MS: "60000",
    PROVIDER_REF: primary.providerRef,
    JUDGE_CONTRACT_HASH: "sealed-register-v4",
    COMPOSER_CONTRACT_HASH: "sealed-register-v4",
    CONFORMANCE_CONTRACT_HASH: "sealed-register-v4",
    PROPAGATION_CONTRACT_HASH: "sealed-register-v4",
    SERVE_CONTRACT_HASH: "sealed-register-v4",
    MAX_RECOMPOSE: "2",
    FACT_BUNDLE_VERSION: registerVersion,
    JUDGEMENT_NUMBER_KIND: "base-probability",
    JUDGEMENT_PRODUCER: "judgement:development",
    PROPAGATION_NUMBER_KIND: "propagated-probability",
    PROPAGATION_PRODUCER: "propagation:development",
    HATCHET_ENGINE_RETRIES: "0",
    HATCHET_WORKER_NAME: "debateai-dev-runner",
    VLLM_BASE_URL: primary.baseUrl,
    VLLM_MODEL: primary.model,
    VLLM_MAKER: primary.maker,
    ...(primary.authorizationHeader === undefined
      ? {} : { VLLM_AUTHORIZATION: primary.authorizationHeader }),
    PROVIDER_DISCOVERY_TARGETS_JSON: apiEnvironment.PROVIDER_DISCOVERY_TARGETS_JSON!,
    // FIX-HS1-probe-timeout: the runner re-probes each panel member at claim
    // time with this timeout. Unforwarded, the schema default (5 s) applied
    // while the API probed the same CLIs with its own 180 s, and a CLI that
    // answered in 6 s emptied the panel (RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM).
    // One value, read from the API's environment. When the API carries none,
    // neither does the runner: both then read the same schema default.
    ...(apiEnvironment.PROVIDER_PROBE_TIMEOUT_MS === undefined
      ? {} : { PROVIDER_PROBE_TIMEOUT_MS: apiEnvironment.PROVIDER_PROBE_TIMEOUT_MS }),
    HATCHET_CLIENT_TOKEN: apiEnvironment.HATCHET_CLIENT_TOKEN!,
    HATCHET_HOST_PORT: apiEnvironment.HATCHET_HOST_PORT!,
    HATCHET_API_URL: apiEnvironment.HATCHET_API_URL!,
    HATCHET_TENANT_ID: apiEnvironment.HATCHET_TENANT_ID!,
    HATCHET_WORKFLOW_NAME: apiEnvironment.HATCHET_WORKFLOW_NAME!,
    HATCHET_TLS_STRATEGY: apiEnvironment.HATCHET_TLS_STRATEGY!
  });
}

export async function startDevelopmentRunnerProcess(input: Readonly<{
  repositoryRoot: string;
  commandEnvironment: Readonly<Record<string, string>>;
  operations: DevelopmentRunnerProcessOperations;
  profile?: DevelopmentAuthStackProfile;
}>): Promise<DevelopmentRunnerProcess> {
  const profile = input.profile ?? DEFAULT_DEVELOPMENT_AUTH_STACK_PROFILE;
  const apiEnvironment = await input.operations.loadApiEnvironment(input.repositoryRoot);
  const runnerDatabaseUrl = await input.operations.loadRunnerDatabaseUrl(input.repositoryRoot);
  // An environment the runner cannot be given names itself (DEV_RUNNER_PROCESS_ENVIRONMENT_INVALID); any other failure
  // while building it or spawning stays DEV_RUNNER_PROCESS_START_FAILED, its cause kept off the printed line.
  let runnerEnvironment: Readonly<Record<string, string>>;
  try {
    runnerEnvironment = createRunnerEnvironment(
      input.commandEnvironment, apiEnvironment, runnerDatabaseUrl, profile
    );
  } catch (error) {
    if (error instanceof DevelopmentRunnerProcessError) throw error;
    throw new DevelopmentRunnerProcessError("DEV_RUNNER_PROCESS_START_FAILED", error);
  }
  let child: DevelopmentRunnerChild;
  try {
    child = input.operations.startRunner(runnerEnvironment);
  } catch (error) {
    throw new DevelopmentRunnerProcessError("DEV_RUNNER_PROCESS_START_FAILED", error);
  }
  try {
    const outcome = await Promise.race([
      child.ready.then((message) => Object.freeze({ kind: "ready" as const, message })),
      child.exited.then((exit) => Object.freeze({ kind: "exit" as const, exit }))
    ]);
    if (outcome.kind === "exit") {
      throw new DevelopmentRunnerProcessError("DEV_RUNNER_PROCESS_EXITED");
    }
    const message = outcome.message as Readonly<Record<string, unknown>> | null;
    // Side-by-side spec §1: the ready line names the release, and it must be the API's own (the key forwarded above).
    if (message === null
      || message.kind !== "DEBATEAI_RUNNER_READY"
      || message.worker !== "debateai-dev-runner"
      || typeof message.registerVersion !== "string"
      || message.registerVersion !== apiEnvironment.REGISTER_VERSION
      || typeof message.releaseKey !== "string"
      || message.releaseKey !== apiEnvironment.RELEASE_KEY) {
      throw new DevelopmentRunnerProcessError("DEV_RUNNER_PROCESS_READINESS_INVALID");
    }
    let stopped = false;
    return Object.freeze({
      receipt: Object.freeze({
        worker: "debateai-dev-runner",
        registerVersion: apiEnvironment.REGISTER_VERSION!,
        state: "REGISTERED"
      }),
      exited: child.exited,
      async stop() {
        if (stopped) return;
        stopped = true;
        await child.terminate();
      }
    });
  } catch (error) {
    await child.terminate().catch(() => undefined);
    throw error;
  }
}

export function createDevelopmentRunnerProcessOperations(
  repositoryRoot: string,
  profile: DevelopmentAuthStackProfile = DEFAULT_DEVELOPMENT_AUTH_STACK_PROFILE
): DevelopmentRunnerProcessOperations {
  const cwd = resolve(repositoryRoot);
  return Object.freeze({
    loadApiEnvironment: (root) => loadDevelopmentApiProcessEnvironment(root, profile),
    loadRunnerDatabaseUrl: (root) => readDevelopmentRunnerDatabaseUrl(root, profile),
    startRunner(environment) {
      const child = spawn(
        process.execPath,
        [join(cwd, "node_modules", "tsx", "dist", "cli.mjs"), "apps/runner/src/main.ts"],
        { cwd, env: { ...environment }, shell: false, stdio: ["ignore", "ignore", "ignore", "ipc"] }
      );
      let exitSettled = false;
      let resolveReady!: (message: unknown) => void;
      let rejectReady!: (error: unknown) => void;
      const ready = new Promise<unknown>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      child.once("message", resolveReady);
      const exited = new Promise<DevelopmentRunnerChildExit>((resolve, reject) => {
        child.once("error", (error) => {
          exitSettled = true;
          rejectReady(error);
          reject(error);
        });
        child.once("exit", (code, signal) => {
          exitSettled = true;
          rejectReady(new DevelopmentRunnerProcessError("DEV_RUNNER_PROCESS_EXITED"));
          resolve(Object.freeze({ code, signal }));
        });
      });
      return Object.freeze({
        ready,
        exited,
        async terminate() {
          if (!exitSettled && child.exitCode === null && child.signalCode === null) {
            child.kill("SIGTERM");
            const stopped = await Promise.race([
              exited.then(() => true, () => true),
              delay(5_000).then(() => false)
            ]);
            if (!stopped) child.kill("SIGKILL");
          }
          await exited.catch(() => undefined);
        }
      });
    }
  });
}
