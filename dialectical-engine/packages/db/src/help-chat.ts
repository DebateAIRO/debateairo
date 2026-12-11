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

  /** Saves one exchange. START_NEW: the conversation can take no more (gone, another account's, past its 12 months, or full). */
  async append(exchange: HelpChatExchange): Promise<"STORED" | "START_NEW"> {
    const person = Buffer.from(exchange.personContent);
    const helper = Buffer.from(exchange.helperContent);
    const wrapped = exchange.wrappedKey === undefined ? null : Buffer.from(exchange.wrappedKey);
    try {
      const outcome = await bounded(this.pool, async (client) => (await client.query<{ outcome: string }>(
        "SELECT support_chat.append($1::uuid,$2,$3::uuid,$4,$5,$6,$7::uuid,$8,$9::uuid,$10) AS outcome",
        [exchange.conversationId, exchange.tokenSha256, exchange.ownerRef, exchange.language, wrapped, exchange.outcome,
          exchange.personTurnId, person, exchange.helperTurnId, helper])).rows[0]?.outcome);
      if (outcome !== "STORED" && outcome !== "START_NEW") throw new TypeError("HELP_CHAT_APPEND_ANSWER_INVALID");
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
}

/**
 * The daily deletion of conversations past their 12 months: batches until one deletes fewer than a whole batch, or the pass's own
 * bound. One line with the count, never a word of a conversation.
 */
export async function expireHelpChats(
  repository: Pick<PostgresHelpChatRepository, "expireDue">,
  log: (line: string) => void
): Promise<number> {
  let total = 0;
  for (let batch = 0; batch < HELP_CHAT_EXPIRY_MAX_BATCHES; batch += 1) {
    const deleted = await repository.expireDue(HELP_CHAT_EXPIRY_BATCH);
    total += deleted;
    if (deleted < HELP_CHAT_EXPIRY_BATCH) break;
  }
  log(`[HELP_CHAT_EXPIRY] deleted=${total}`);
  return total;
}
