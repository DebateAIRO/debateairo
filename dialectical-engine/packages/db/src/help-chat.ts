import type { Pool, PoolClient } from "pg";

/**
 * The help chat's saved conversations (migration 0252), on the API's support login (`debateai_support`, SUPPORT_DATABASE_URL). It
 * reaches the schema support_chat only through 0252's functions and holds no privilege on its tables. Ciphertext and wrapped keys
 * only: the API seals and opens (apps/api/src/support/conversations.ts); nothing here sees a word of a conversation or a usable key.
 */

/** A conversation the token names for this account (or for no account): its id, its wrapped key and how many turns it has. */
export type HelpChatConversationFound = Readonly<{ conversationId: string; wrappedKey: Buffer; turnCount: number }>;

/** One exchange to save: the person's turn and the helper's, each sealed, with how the message was answered. */
export type HelpChatExchange = Readonly<{
  conversationId: string;
  tokenSha256: string;
  ownerRef: string | null;
  language: string;
  /** The new conversation's wrapped key; absent when the exchange joins an existing conversation. */
  wrappedKey?: Uint8Array;
  outcome: string;
  personTurnId: string;
  personContent: Uint8Array;
  helperTurnId: string;
  helperContent: Uint8Array;
}>;

/**
 * How long one save may take in the database. The route also stops waiting after two seconds and answers without saving; this
 * bound makes the database stop too.
 */
const HELP_CHAT_STATEMENT_TIMEOUT = "2s";
/** One pass of the daily deletion deletes at most this many conversations per call. */
const HELP_CHAT_EXPIRY_BATCH = 500;
/** The most calls one daily pass makes, so a pass always ends; the next day's pass deletes what is left. */
const HELP_CHAT_EXPIRY_MAX_BATCHES = 200;

async function bounded<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '${HELP_CHAT_STATEMENT_TIMEOUT}'`);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export class PostgresHelpChatRepository {
  constructor(readonly pool: Pool) {}

  /** The conversation the token's digest names, if it belongs to `ownerRef` (null: signed out) and is within its 12 months. */
  async resolve(tokenSha256: string, ownerRef: string | null): Promise<HelpChatConversationFound | null> {
    const row = await bounded(this.pool, async (client) => (await client.query<{
      conversation_id: string; wrapped_key: Buffer; turn_count: number;
    }>("SELECT conversation_id,wrapped_key,turn_count FROM support_chat.resolve($1,$2::uuid)", [tokenSha256, ownerRef])).rows[0]);
    return row === undefined ? null
      : Object.freeze({ conversationId: row.conversation_id, wrappedKey: Buffer.from(row.wrapped_key), turnCount: row.turn_count });
  }

  /**
   * Saves one exchange. START_NEW: the conversation can take no more (gone, another account's, past its 12 months, or full).
   * OWNER_GONE: the account it would belong to is not active (being closed, or gone); nothing is written.
   */
  async append(exchange: HelpChatExchange): Promise<"STORED" | "START_NEW" | "OWNER_GONE"> {
    const person = Buffer.from(exchange.personContent);
    const helper = Buffer.from(exchange.helperContent);
    const wrapped = exchange.wrappedKey === undefined ? null : Buffer.from(exchange.wrappedKey);
    try {
      const outcome = await bounded(this.pool, async (client) => (await client.query<{ outcome: string }>(
        "SELECT support_chat.append($1::uuid,$2,$3::uuid,$4,$5,$6,$7::uuid,$8,$9::uuid,$10) AS outcome",
        [exchange.conversationId, exchange.tokenSha256, exchange.ownerRef, exchange.language, wrapped, exchange.outcome,
          exchange.personTurnId, person, exchange.helperTurnId, helper])).rows[0]?.outcome);
      if (outcome !== "STORED" && outcome !== "START_NEW" && outcome !== "OWNER_GONE") throw new TypeError("HELP_CHAT_APPEND_ANSWER_INVALID");
      return outcome;
    } finally {
      person.fill(0);
      helper.fill(0);
      wrapped?.fill(0);
    }
  }

  /** One call of the daily deletion: the count of conversations deleted, at most `limit`. */
  async expireDue(limit: number = HELP_CHAT_EXPIRY_BATCH): Promise<number> {
    const row = (await this.pool.query<{ deleted: number }>("SELECT support_chat.expire_due($1) AS deleted", [limit])).rows[0];
    const deleted = row?.deleted;
    if (typeof deleted !== "number" || !Number.isSafeInteger(deleted) || deleted < 0) throw new TypeError("HELP_CHAT_EXPIRY_ANSWER_INVALID");
    return deleted;
  }

  /** One call of the daily deletion's second part: the count of conversations whose account is gone, at most `limit`. */
  async eraseOrphans(limit: number = HELP_CHAT_EXPIRY_BATCH): Promise<number> {
    const row = (await this.pool.query<{ deleted: number }>("SELECT support_chat.erase_orphans($1) AS deleted", [limit])).rows[0];
    const deleted = row?.deleted;
    if (typeof deleted !== "number" || !Number.isSafeInteger(deleted) || deleted < 0) throw new TypeError("HELP_CHAT_EXPIRY_ANSWER_INVALID");
    return deleted;
  }

  /**
   * An operator's deletion on request (support:shred): every conversation of one account (`owner`, its owner reference), or one
   * conversation by its id or its eight-character reference (`conversation`). The database writes who ran it, when and how many
   * in support_chat.erasure_audit; a reference that several conversations share deletes nothing.
   */
  async eraseByOperator(kind: "owner" | "conversation", target: string, osUser: string): Promise<HelpChatOperatorErasure> {
    const value = (await this.pool.query<{ value: { outcome?: unknown; conversations?: unknown; matches?: unknown } | null }>(
      "SELECT support_chat.erase_by_operator($1,$2,$3) AS value", [kind, target, osUser])).rows[0]?.value;
    const count = (item: unknown): number => {
      if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 1) throw new TypeError("HELP_CHAT_ERASURE_ANSWER_INVALID");
      return item;
    };
    if (value?.outcome === "NOT_FOUND") return Object.freeze({ outcome: "NOT_FOUND" });
    if (value?.outcome === "AMBIGUOUS") return Object.freeze({ outcome: "AMBIGUOUS", matches: count(value.matches) });
    if (value?.outcome === "DELETED") return Object.freeze({ outcome: "DELETED", conversations: count(value.conversations) });
    throw new TypeError("HELP_CHAT_ERASURE_ANSWER_INVALID");
  }
}

/** What an operator's deletion did. */
export type HelpChatOperatorErasure =
  | Readonly<{ outcome: "DELETED"; conversations: number }>
  | Readonly<{ outcome: "NOT_FOUND" }>
  | Readonly<{ outcome: "AMBIGUOUS"; matches: number }>;

/** Calls one deletion in batches until one deletes fewer than a whole batch, or the pass's own bound. */
async function inBatches(deleteBatch: (limit: number) => Promise<number>): Promise<number> {
  let total = 0;
  for (let batch = 0; batch < HELP_CHAT_EXPIRY_MAX_BATCHES; batch += 1) {
    const deleted = await deleteBatch(HELP_CHAT_EXPIRY_BATCH);
    total += deleted;
    if (deleted < HELP_CHAT_EXPIRY_BATCH) break;
  }
  return total;
}

/**
 * The daily deletion: the conversations past their 12 months, then those whose account is gone (an account closed by a release
 * that does not know the saved conversations leaves them behind until this runs). One line with the two counts, never a word of a
 * conversation.
 */
export async function expireHelpChats(
  repository: Pick<PostgresHelpChatRepository, "expireDue" | "eraseOrphans">,
  log: (line: string) => void
): Promise<Readonly<{ expired: number; orphaned: number }>> {
  const expired = await inBatches((limit) => repository.expireDue(limit));
  const orphaned = await inBatches((limit) => repository.eraseOrphans(limit));
  log(`[HELP_CHAT_EXPIRY] expired=${expired} orphaned=${orphaned}`);
  return Object.freeze({ expired, orphaned });
}
