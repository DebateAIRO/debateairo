/**
 * WHICH TWO TEXTS COLLIDED, for one debate, on demand:
 *
 *   pnpm ops:collided-quotes <run id> --dry-run       counts the debate's kept web rows, and opens none
 *   pnpm ops:collided-quotes <run id>                 opens its kept texts and prints the candidates, without their words
 *   pnpm ops:collided-quotes <run id> --show-texts    the same, with each candidate's texts, each cut to 120 characters
 *
 * Plain words: it opens the debate's kept web texts (each label's passage while stored, else its short quote; the pages' link,
 * site, title and date; the readers' notes; the search words) and the debate's own texts (the question, the points, the saved
 * replies' values, the start paths' words) in memory under the debate's own key, and looks among them for the three shapes that made the passage swap refuse a prompt before it took only whole texts (apps/runner/src/collided-quotes.ts).
 * It prints counts first, then each candidate's labels, page ids, lengths and the place of the quotation mark, whether it is sure
 * or only possible, and what the real check says of it. Words of a text only with `--show-texts`. It writes nothing anywhere.
 *
 * Only the runner's account holds the debates' keys, so it runs as the runner, with the runner's own settings: `DATABASE_URL`
 * and the key settings (`CONTENT_ENCRYPTION_ENABLED`, `KEK_PATH`, `KEK_PREVIOUS_PATH`, `USER_DEK_STORE_PATH`,
 * `DEBATEAI_CUSTODY_GROUP`), read through the register's loader for the runner's operator reports
 * (`loadPastRefusalReasonsEnvironment()`, the same shape). On the host it also needs the custody group, as the runner's own unit
 * has it, or every user key read refuses:
 *
 *   systemd-run --pipe --wait --collect --uid=debateai-runner --gid=debateai-runner \
 *     --property=SupplementaryGroups=debateai-custody --property=EnvironmentFile=/etc/debateai/runner.env \
 *     --working-directory=/opt/debateai/dialectical-engine /usr/bin/pnpm ops:collided-quotes "$RUN_ID"
 *
 * The connections are READ-ONLY (`default_transaction_read_only`, checked before any read) with a statement timeout, the read is
 * one read-only transaction, and in production the principal must be the runner's own (`debateai_prod_runner_runtime`). Two
 * connections at most: one holds the debate's content lease while the key store looks up the debate's owner on the other.
 *
 * A debate whose texts are gone (deleted, not live, its key or owner gone) is one plain line on stdout and exit 0. A refusal is
 * ONE code on stderr: `COLLIDED_QUOTES_USAGE` (exit 2), `COLLIDED_QUOTES_ENVIRONMENT_INVALID`, `COLLIDED_QUOTES_KEYS_NOT_CONFIGURED`,
 * a floor refusal such as `DATABASE_URL_TLS_REQUIRED:DATABASE_URL`, `COLLIDED_QUOTES_CONNECTION_NOT_READ_ONLY`,
 * `COLLIDED_QUOTES_STATEMENT_TIMEOUT_MISSING`, `COLLIDED_QUOTES_PRINCIPAL_INVALID`, a typed code (for example
 * `DATABASE_POOL_FAILED`), or `COLLIDED_QUOTES_FAILED` (exit 1).
 */
import { pathToFileURL } from "node:url";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, configureCustodyGroup, loadKekRing } from "@debateai/crypto";
import { configureContentEncryption, createPool, type Pool } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { loadPastRefusalReasonsEnvironment } from "@debateai/register";
import {
  COLLIDED_QUOTES_STATEMENT_TIMEOUT_MS,
  PostgresCollidedQuotesSource,
  findQuoteCollisions,
  goneCodeOf,
  goneLine,
  openKeptWebTextsOn,
  parseCollidedQuotesArgs,
  renderCollidedQuotes,
  renderCollidedQuotesDryRun,
  type CollidedQuotesSource,
  type OpenKeptWebTexts
} from "./collided-quotes.js";

export type CollidedQuotesCliOutput = Readonly<{
  stdout(text: string): void;
  stderr(text: string): void;
}>;

/** What the command reads through, opened only after the arguments are accepted; `openTexts` is null for a dry run. */
export type CollidedQuotesAccess = Readonly<{
  source: CollidedQuotesSource;
  openTexts: OpenKeptWebTexts | null;
  close(): Promise<void>;
}>;
export type OpenCollidedQuotes = (dryRun: boolean) => Promise<CollidedQuotesAccess>;

/** A code a refusal may print as it is: an engine code, or a floor refusal such as `DATABASE_URL_TLS_REQUIRED:DATABASE_URL`. */
const PRINTABLE_CODE = /^[A-Z][A-Z0-9_]{2,95}(?::[A-Z][A-Z0-9_]{0,95})?$/u;

/** One failure as one printable code, never its message. */
function refusalCode(error: unknown): string {
  if (error instanceof TypedDomainError) return PRINTABLE_CODE.test(error.code) ? error.code : "COLLIDED_QUOTES_FAILED";
  if (error instanceof Error && error.name === "ZodError") return "COLLIDED_QUOTES_ENVIRONMENT_INVALID";
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && PRINTABLE_CODE.test(code)) return code;
  if (error instanceof TypeError && PRINTABLE_CODE.test(error.message)) return error.message;
  return "COLLIDED_QUOTES_FAILED";
}

/** The runner's own database principal on the host (deploy/vps/README.md §3). */
const RUNNER_RUNTIME_PRINCIPAL = "debateai_prod_runner_runtime";

/**
 * The connection the command reads through: read-only for every transaction it opens, with a statement timeout, and in
 * production the runner's principal and no other. Refused before any row is read.
 */
export async function assertCollidedQuotesConnection(pool: Pick<Pool, "query">, production: boolean): Promise<void> {
  const witness = await pool.query<{ role: string; read_only: string; statement_timeout: string }>(
    `SELECT current_user::text AS role, current_setting('default_transaction_read_only') AS read_only,
      current_setting('statement_timeout') AS statement_timeout`
  );
  const row = witness.rows[0];
  if (row?.read_only !== "on") throw new TypeError("COLLIDED_QUOTES_CONNECTION_NOT_READ_ONLY");
  if (row.statement_timeout === "0") throw new TypeError("COLLIDED_QUOTES_STATEMENT_TIMEOUT_MISSING");
  if (production && row.role !== RUNNER_RUNTIME_PRINCIPAL) throw new TypeError("COLLIDED_QUOTES_PRINCIPAL_INVALID");
}

/**
 * The command's pool: at most two connections, each set read-only with a statement timeout when it opens (a replacement
 * connection opens the same way), then the connection check above. Ended again on a refusal.
 */
export async function openCollidedQuotesPool(databaseUrl: string, production: boolean): Promise<Pool> {
  const pool = createPool(databaseUrl, { max: 2, connectionTimeoutMillis: 10_000 });
  pool.on("connect", (client) => {
    client.query(`SET default_transaction_read_only = on; SET statement_timeout = ${String(COLLIDED_QUOTES_STATEMENT_TIMEOUT_MS)};
      SET idle_in_transaction_session_timeout = ${String(COLLIDED_QUOTES_STATEMENT_TIMEOUT_MS)}`).catch(() => undefined);
  });
  try {
    await assertCollidedQuotesConnection(pool, production);
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
  return pool;
}

/** The runner's key settings a real run needs, or the command's refusal: a dry run never asks for them. */
export function collidedQuotesKeySettingsOf(environment: Readonly<{
  CONTENT_ENCRYPTION_ENABLED: string; KEK_PATH?: string | undefined; USER_DEK_STORE_PATH?: string | undefined;
}>): Readonly<{ kekPath: string; userDekStorePath: string }> {
  if (environment.CONTENT_ENCRYPTION_ENABLED !== "true" || environment.KEK_PATH === undefined
    || environment.USER_DEK_STORE_PATH === undefined) {
    throw new TypeError("COLLIDED_QUOTES_KEYS_NOT_CONFIGURED");
  }
  return Object.freeze({ kekPath: environment.KEK_PATH, userDekStorePath: environment.USER_DEK_STORE_PATH });
}

/**
 * The whole command, with its outputs and its database seam injected. Returns the exit code. A dry run reads the clear rows and
 * opens nothing; a real run opens the kept texts, searches them and prints the report. A debate whose texts are gone is one
 * plain line and exit 0.
 */
export async function runCollidedQuotesCli(
  args: readonly string[],
  output: CollidedQuotesCliOutput,
  open: OpenCollidedQuotes
): Promise<number> {
  const request = parseCollidedQuotesArgs(args);
  if (request === null) {
    output.stderr("COLLIDED_QUOTES_USAGE\n");
    return 2;
  }
  try {
    const access = await open(request.dryRun);
    try {
      const read = await access.source.read(request.runId);
      if (request.dryRun) {
        output.stdout(renderCollidedQuotesDryRun(request, read));
        return 0;
      }
      if (access.openTexts === null) throw new TypeError("COLLIDED_QUOTES_KEYS_NOT_CONFIGURED");
      if (read.evidence === null || read.shown === null) {
        output.stdout(`${goneLine(request.runId)}\n`);
        return 0;
      }
      let kept;
      try {
        kept = await access.openTexts(request.runId, read);
      } catch (error) {
        const gone = goneCodeOf(error);
        if (gone === null) throw error;
        output.stdout(`${goneLine(request.runId, gone)}\n`);
        return 0;
      }
      output.stdout(renderCollidedQuotes(request, kept, findQuoteCollisions(kept)));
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
async function openFromRunnerSettings(dryRun: boolean): Promise<CollidedQuotesAccess> {
  const environment = loadPastRefusalReasonsEnvironment();
  const keys = dryRun ? null : collidedQuotesKeySettingsOf(environment);
  const pool = await openCollidedQuotesPool(environment.DATABASE_URL, environment.NODE_ENV === "production");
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
    source: new PostgresCollidedQuotesSource(pool),
    openTexts: keys === null ? null : openKeptWebTextsOn(pool),
    close: () => pool.end()
  });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runCollidedQuotesCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text)
  }, openFromRunnerSettings);
}
