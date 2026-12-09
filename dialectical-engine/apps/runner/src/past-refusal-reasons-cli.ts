/**
 * WHY PAST REPLIES WERE REFUSED, on demand:
 *
 *   pnpm ops:past-refusal-reasons --dry-run                     counts the records it would open, and opens none
 *   pnpm ops:past-refusal-reasons                               every refused reply before the first one with rule codes
 *   pnpm ops:past-refusal-reasons --from 2026-11-02 --to 2026-12-07
 *   pnpm ops:past-refusal-reasons --max 50                      opens at most 50 records (500 is the most any run opens)
 *
 * Plain words: for the AI replies a step's check refused before the rule codes were kept in the clear (migration 0233), it
 * unseals each reply's record in memory under its debate's own key, keeps only the check's note on why it refused, and prints
 * how many replies broke which rule, by kind of call, AI and failure class (apps/runner/src/past-refusal-reasons.ts). A reply
 * sealed without the check's note is shown by its refusal status only, on lines of its own; a rule code outside the known list
 * is printed as OTHER. It never prints a word of a reply or of a note, a field name or value, an id, or a date finer than a day;
 * it writes nothing.
 *
 * Only the runner's account holds the debates' keys, so it runs as the runner, with the runner's own settings: `DATABASE_URL`
 * and the key settings (`CONTENT_ENCRYPTION_ENABLED`, `KEK_PATH`, `KEK_PREVIOUS_PATH`, `USER_DEK_STORE_PATH`,
 * `DEBATEAI_CUSTODY_GROUP`), read through the register's `loadPastRefusalReasonsEnvironment()`. On the host it also needs the
 * custody group, which the runner's own unit adds by name (deploy/vps/systemd/debateai-runner@.service: with a user and a group
 * both given, systemd adds no other group), or every user key read refuses:
 *
 *   systemd-run --pipe --wait --collect --uid=debateai-runner --gid=debateai-runner \
 *     --property=SupplementaryGroups=debateai-custody --property=EnvironmentFile=/etc/debateai/runner.env \
 *     --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm ops:past-refusal-reasons --dry-run
 *
 * The connections are READ-ONLY (`default_transaction_read_only`, checked before any read) with a statement timeout, the read is
 * one read-only transaction, and in production the principal must be the runner's own (`debateai_prod_runner_runtime`). Two
 * connections at most: one holds a debate's content lease while the key store looks up the debate's owner on the other, as
 * the runner's own pool does.
 *
 * A refusal is ONE code on stderr: `PAST_REFUSALS_USAGE` (exit 2), `PAST_REFUSALS_ENVIRONMENT_INVALID` (the `EnvironmentFile`
 * was not loaded), `PAST_REFUSALS_KEYS_NOT_CONFIGURED` (a real run without the runner's key settings), a floor refusal such as
 * `DATABASE_URL_TLS_REQUIRED:DATABASE_URL`, `PAST_REFUSALS_CONNECTION_NOT_READ_ONLY`, `PAST_REFUSALS_STATEMENT_TIMEOUT_MISSING`,
 * `PAST_REFUSALS_PRINCIPAL_INVALID` (not run as the runner), a typed code (for example `DATABASE_POOL_FAILED`, or a key file's
 * custody refusal), or `PAST_REFUSALS_FAILED` (exit 1). A record that cannot be opened is not a refusal: it is counted under
 * "Not opened, by reason" (`RUN_CONTENT_KEY_UNRESOLVED`: the debate's key or its owner is gone; `PRIVATE_CONTENT_ERASED`: the
 * debate was erased; `PRIVATE_STREAM_CLOSED`: its lease was not free within ten seconds; `NOT_SEALED`: written in the clear,
 * without the note; `OVER_CAP`: past the most one run opens).
 *
 * Every decision lives in the exported functions, which the unit tests drive without a database; the bottom of this file only
 * opens things.
 */
import { pathToFileURL } from "node:url";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, configureCustodyGroup, loadKekRing } from "@debateai/crypto";
import { configureContentEncryption, createPool, type Pool } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { loadPastRefusalReasonsEnvironment } from "@debateai/register";
import {
  PAST_REFUSALS_STATEMENT_TIMEOUT_MS,
  PostgresPastRefusalsSource,
  openRefusalDetailOn,
  parsePastRefusalsArgs,
  renderPastRefusals,
  renderPastRefusalsDryRun,
  tallyPastRefusals,
  type OpenRefusalDetail,
  type PastRefusalsSource
} from "./past-refusal-reasons.js";

export type PastRefusalsCliOutput = Readonly<{
  stdout(text: string): void;
  stderr(text: string): void;
}>;

/** What the command reads through, opened only after the arguments are accepted; `openDetail` is null for a dry run. */
export type PastRefusalsAccess = Readonly<{
  source: PastRefusalsSource;
  openDetail: OpenRefusalDetail | null;
  close(): Promise<void>;
}>;
export type OpenPastRefusals = (dryRun: boolean) => Promise<PastRefusalsAccess>;

/** A code a refusal may print as it is: an engine code, or a floor refusal such as `DATABASE_URL_TLS_REQUIRED:DATABASE_URL`. */
const PRINTABLE_CODE = /^[A-Z][A-Z0-9_]{2,95}(?::[A-Z][A-Z0-9_]{0,95})?$/u;

/** One failure as one printable code, never its message. */
function refusalCode(error: unknown): string {
  if (error instanceof TypedDomainError) return PRINTABLE_CODE.test(error.code) ? error.code : "PAST_REFUSALS_FAILED";
  if (error instanceof Error && error.name === "ZodError") return "PAST_REFUSALS_ENVIRONMENT_INVALID";
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && PRINTABLE_CODE.test(code)) return code;
  if (error instanceof TypeError && PRINTABLE_CODE.test(error.message)) return error.message;
  return "PAST_REFUSALS_FAILED";
}

/** The runner's own database principal on the host (deploy/vps/README.md §3). */
const RUNNER_RUNTIME_PRINCIPAL = "debateai_prod_runner_runtime";

/**
 * The connection the command reads through: read-only for every transaction it opens, with a statement timeout, and in
 * production the runner's principal and no other. Refused before any row is read.
 */
export async function assertPastRefusalsConnection(pool: Pick<Pool, "query">, production: boolean): Promise<void> {
  const witness = await pool.query<{ role: string; read_only: string; statement_timeout: string }>(
    `SELECT current_user::text AS role, current_setting('default_transaction_read_only') AS read_only,
      current_setting('statement_timeout') AS statement_timeout`
  );
  const row = witness.rows[0];
  if (row?.read_only !== "on") throw new TypeError("PAST_REFUSALS_CONNECTION_NOT_READ_ONLY");
  if (row.statement_timeout === "0") throw new TypeError("PAST_REFUSALS_STATEMENT_TIMEOUT_MISSING");
  if (production && row.role !== RUNNER_RUNTIME_PRINCIPAL) throw new TypeError("PAST_REFUSALS_PRINCIPAL_INVALID");
}

/**
 * The command's pool: at most two connections, each set read-only with a statement timeout when it opens (a replacement
 * connection opens the same way), then the connection check above. Ended again on a refusal.
 */
export async function openPastRefusalsPool(databaseUrl: string, production: boolean): Promise<Pool> {
  const pool = createPool(databaseUrl, { max: 2, connectionTimeoutMillis: 10_000 });
  pool.on("connect", (client) => {
    client.query(`SET default_transaction_read_only = on; SET statement_timeout = ${String(PAST_REFUSALS_STATEMENT_TIMEOUT_MS)};
      SET idle_in_transaction_session_timeout = ${String(PAST_REFUSALS_STATEMENT_TIMEOUT_MS)}`).catch(() => undefined);
  });
  try {
    await assertPastRefusalsConnection(pool, production);
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
  return pool;
}

/** The runner's key settings a real run needs, or the command's refusal: a dry run never asks for them. */
export function pastRefusalsKeySettingsOf(environment: Readonly<{
  CONTENT_ENCRYPTION_ENABLED: string; KEK_PATH?: string | undefined; USER_DEK_STORE_PATH?: string | undefined;
}>): Readonly<{ kekPath: string; userDekStorePath: string }> {
  if (environment.CONTENT_ENCRYPTION_ENABLED !== "true" || environment.KEK_PATH === undefined
    || environment.USER_DEK_STORE_PATH === undefined) {
    throw new TypeError("PAST_REFUSALS_KEYS_NOT_CONFIGURED");
  }
  return Object.freeze({ kekPath: environment.KEK_PATH, userDekStorePath: environment.USER_DEK_STORE_PATH });
}

/**
 * The whole command, with its outputs and its database seam injected. Returns the exit code. A dry run reads the candidates'
 * clear columns and opens nothing; a real run opens the oldest records up to the cap and counts the rest.
 */
export async function runPastRefusalsCli(
  args: readonly string[],
  output: PastRefusalsCliOutput,
  open: OpenPastRefusals
): Promise<number> {
  const request = parsePastRefusalsArgs(args);
  if (request === null) {
    output.stderr("PAST_REFUSALS_USAGE\n");
    return 2;
  }
  try {
    const access = await open(request.dryRun);
    try {
      if (request.dryRun) {
        output.stdout(renderPastRefusalsDryRun(request, await access.source.read(request, 0)));
        return 0;
      }
      if (access.openDetail === null) throw new TypeError("PAST_REFUSALS_KEYS_NOT_CONFIGURED");
      const read = await access.source.read(request, request.max);
      output.stdout(renderPastRefusals(request, read, await tallyPastRefusals(read, access.openDetail)));
      return 0;
    } finally {
      await access.close().catch(() => undefined);
    }
  } catch (error) {
    output.stderr(`${refusalCode(error)}\n`);
    return 1;
  }
}

/**
 * Opens what the command reads through, from the runner's settings: the read-only pool, and for a real run the runner's key
 * store exactly as the runner builds it (apps/runner/src/main.ts): the custody group, the master key ring, the user key store
 * and the debates' key store, whose owner is looked up among the active accounts.
 */
async function openFromRunnerSettings(dryRun: boolean): Promise<PastRefusalsAccess> {
  const environment = loadPastRefusalReasonsEnvironment();
  const keys = dryRun ? null : pastRefusalsKeySettingsOf(environment);
  const pool = await openPastRefusalsPool(environment.DATABASE_URL, environment.NODE_ENV === "production");
  try {
    if (keys !== null) {
      configureCustodyGroup(environment.DEBATEAI_CUSTODY_GROUP);
      const users = new FileUserDekStore(keys.userDekStorePath, loadKekRing(keys.kekPath, environment.KEK_PREVIOUS_PATH));
      configureContentEncryption(pool, new ContentCipher(new FileRunContentKeyStore(keys.userDekStorePath, users, async (ownerRef) => {
        const resolved = await pool.query<{ user_id: string }>(
          `SELECT user_id FROM identity."user"
           WHERE owner_ref=$1 AND state='active'`,
          [ownerRef]
        );
        const userId = resolved.rows[0]?.user_id;
        if (userId === undefined) throw new TypeError("OWNER_REF_UNRESOLVED");
        return userId;
      })));
    }
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
  return Object.freeze({
    source: new PostgresPastRefusalsSource(pool),
    openDetail: keys === null ? null : openRefusalDetailOn(pool),
    close: () => pool.end()
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runPastRefusalsCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text)
  }, openFromRunnerSettings);
}
