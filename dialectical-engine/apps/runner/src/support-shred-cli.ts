import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createPool,
  PostgresHelpChatRepository,
  PostgresSupportShredRepository,
  type HelpChatOperatorErasure,
  type Pool,
  type SupportShredResult
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { loadDevelopmentCommandEnvironment } from "@debateai/register";
import { resolveDevCustodyRoot } from "../../../deploy/dev-auth/custody-root.mjs";
import {
  loadDevelopmentSupportStatusCliCredentials,
  loadProductionSupportStatusCliCredentials
} from "./support-status-cli-credentials.js";

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
/** A saved help chat conversation's reference, as the person sees it (0252): the first eight characters of its id, upper case. */
const HELP_CHAT_REFERENCE = /^[0-9A-F]{8}$/u;
const PUBLIC_CODES = new Set([
  "SUPPORT_SHRED_TARGET_NOT_FOUND",
  "SUPPORT_SHRED_SESSION_BOUND",
  "SUPPORT_SHRED_STATE_INVALID",
  "SUPPORT_SHRED_KEY_COVERAGE_INVALID",
  "SUPPORT_SHRED_AUDIT_INVALID",
  "SUPPORT_SHRED_INPUT_INVALID",
  "SUPPORT_SHRED_USAGE",
  "SUPPORT_SHRED_REFERENCE_AMBIGUOUS",
  "SUPPORT_SHRED_POOL_CLOSE_FAILED"
]);

export class SupportShredCliError extends TypedDomainError {
  constructor(code: string) {
    super(code, code);
    this.name = "SupportShredCliError";
  }
}

/**
 * `owner` and `session`: the old support store's shred (SUP-07). `help-chats-owner`: every saved help chat conversation of one
 * account (0252), by its owner reference or by the reference of one of its signed-in conversations, which the person quotes.
 * `help-chat`: one saved conversation, by its id or its reference, for a person who was signed out and quotes it. The two help chat targets delete the conversations with their keys and turns; the database writes who
 * ran it, when and how many in support_chat.erasure_audit.
 */
export type SupportShredCliTarget = Readonly<{
  kind: "owner" | "session" | "help-chats-owner" | "help-chat";
  targetRef: string;
}>;

type SupportShredRepositoryPort = Readonly<{
  shredOwner(ownerRef: string, osUser: string, at: Date): Promise<SupportShredResult>;
  shredSession(sessionId: string, osUser: string, at: Date): Promise<SupportShredResult>;
}>;

type HelpChatEraserPort = Readonly<{
  eraseByOperator(kind: "owner" | "conversation", target: string, osUser: string): Promise<HelpChatOperatorErasure>;
}>;

export type SupportShredCliDependencies = Readonly<{
  loadCredentials(): Promise<Readonly<{ supportDatabaseUrl: string }>>;
  openPool(databaseUrl: string): Pick<Pool, "end">;
  createRepository(pool: Pick<Pool, "end">): SupportShredRepositoryPort;
  createHelpChatEraser(pool: Pick<Pool, "end">): HelpChatEraserPort;
  osUsername(): string;
  clock(): Date;
}>;

/**
 * DL7-F11: a shred destroys the keys that make a person's support history readable, and it
 * cannot be undone. One mistyped or mis-pasted reference used to be enough, so the caller
 * now says so explicitly with `--yes`. The refusal is its own code, distinct from a
 * malformed command, so an operator sees WHICH mistake they made.
 */
export function parseSupportShredArguments(arguments_: readonly string[]): SupportShredCliTarget {
  const flag = arguments_[0];
  const target = arguments_[1];
  const kind = flag === "--owner" ? "owner" : flag === "--session" ? "session"
    : flag === "--help-chats-owner" ? "help-chats-owner" : flag === "--help-chat" ? "help-chat" : null;
  if ((arguments_.length !== 2 && arguments_.length !== 3)
    || kind === null
    || typeof target !== "string"
    || !(CANONICAL_UUID.test(target)
      || ((kind === "help-chat" || kind === "help-chats-owner") && HELP_CHAT_REFERENCE.test(target)))
    || (arguments_.length === 3 && arguments_[2] !== "--yes")) {
    throw new SupportShredCliError("SUPPORT_SHRED_USAGE");
  }
  if (arguments_.length !== 3) {
    throw new SupportShredCliError("SUPPORT_SHRED_UNCONFIRMED");
  }
  return Object.freeze({ kind, targetRef: target });
}

function renderHelpChats(result: HelpChatOperatorErasure): string {
  if (result.outcome === "NOT_FOUND") throw new SupportShredCliError("SUPPORT_SHRED_TARGET_NOT_FOUND");
  if (result.outcome === "AMBIGUOUS") throw new SupportShredCliError("SUPPORT_SHRED_REFERENCE_AMBIGUOUS");
  return `help chat conversations deleted: ${result.conversations}\n`;
}

function render(result: SupportShredResult): string {
  return result.kind === "ALREADY_SHREDDED"
    ? "already shredded\n"
    : `sessions: ${result.counts.sessions}, cases: ${result.counts.cases}, keys destroyed: ${result.counts.keysDestroyed}\n`;
}

export async function runSupportShredCli(
  arguments_: readonly string[],
  dependencies: SupportShredCliDependencies
): Promise<string> {
  const target = parseSupportShredArguments(arguments_);
  const credentials = await dependencies.loadCredentials();
  const pool = dependencies.openPool(credentials.supportDatabaseUrl);
  let output: string | undefined;
  let primaryFailure: unknown;
  try {
    const osUser = dependencies.osUsername();
    if (target.kind === "help-chats-owner" || target.kind === "help-chat") {
      output = renderHelpChats(await dependencies.createHelpChatEraser(pool).eraseByOperator(
        target.kind === "help-chats-owner" ? "owner" : "conversation", target.targetRef, osUser));
    } else {
      const repository = dependencies.createRepository(pool);
      const at = dependencies.clock();
      output = render(target.kind === "owner"
        ? await repository.shredOwner(target.targetRef, osUser, at)
        : await repository.shredSession(target.targetRef, osUser, at));
    }
  } catch (error) {
    primaryFailure = error;
  }
  let closeFailed = false;
  try {
    await pool.end();
  } catch {
    closeFailed = true;
  }
  if (primaryFailure !== undefined) throw primaryFailure;
  if (closeFailed) throw new SupportShredCliError("SUPPORT_SHRED_POOL_CLOSE_FAILED");
  if (output === undefined) throw new SupportShredCliError("SUPPORT_SHRED_FAILED");
  return output;
}

export function publicSupportShredErrorCode(error: unknown): string {
  const code = error instanceof TypedDomainError
    ? error.code
    : error instanceof Error ? error.message : "";
  if (PUBLIC_CODES.has(code)) return code;
  if (code === "SUPPORT_STATUS_CREDENTIAL_CUSTODY_INVALID"
    || code === "SUPPORT_STATUS_CREDENTIAL_FILE_INVALID"
    || code === "SUPPORT_STATUS_DATABASE_URL_INVALID") {
    return "SUPPORT_SHRED_CREDENTIAL_INVALID";
  }
  return "SUPPORT_SHRED_FAILED";
}

async function loadDefaultCredentials(): Promise<Readonly<{ supportDatabaseUrl: string }>> {
  if (loadDevelopmentCommandEnvironment().NODE_ENV === "production") {
    return loadProductionSupportStatusCliCredentials(resolve("secrets/api-support.json"));
  }
  return loadDevelopmentSupportStatusCliCredentials(
    join(resolveDevCustodyRoot(resolve(".")), "database-principals.env")
  );
}

async function main(): Promise<void> {
  const output = await runSupportShredCli(process.argv.slice(2), {
    loadCredentials: loadDefaultCredentials,
    openPool: createPool,
    createRepository: (pool) => new PostgresSupportShredRepository(pool as Pool),
    createHelpChatEraser: (pool) => new PostgresHelpChatRepository(pool as Pool),
    osUsername: () => userInfo().username,
    clock: () => new Date()
  });
  process.stdout.write(output);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    process.stderr.write(`${publicSupportShredErrorCode(error)}\n`);
    process.exitCode = 1;
  });
}
