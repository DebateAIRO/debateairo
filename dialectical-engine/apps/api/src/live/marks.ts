import type { Pool } from "pg";

/** A mark is a digest of rows, compared as a whole. It says THAT something moved, never what. */
export type LivePublicMark = Readonly<{ publicationRef: string; state: "SHOWN" | "HELD"; mark: string;
  /** 0294: which of its cards are being dug, a mark of its own: a page says it beside what the page's own mark covers. */
  cards: string }>;
export type LiveDebateMark = Readonly<{ ownerRef: string; runId: string; publicationRef: string | null; mark: string }>;
export type LiveSession = Readonly<{ tokenHash: string; sessionId: string; userId: string; ownerRef: string; csrfTokenHash: string }>;

/** A read that takes this long is given up: what waits on it asks again, and nothing is lost, because marks are compared and not counted. */
const LIVE_READ_LIMIT_MS = 10_000;

/** pg takes a limit for one statement; its types leave the member out. */
const limited = (text: string, values: unknown[]): { text: string; values: unknown[] } =>
  ({ text, values, query_timeout: LIVE_READ_LIMIT_MS }) as { text: string; values: unknown[] };

/**
 * Mark functions a later database step adds beside 0276's, each of 0276's shape: `list` takes the accounts and gives (owner_ref, mark), `debate`
 * takes the pairs and gives (owner_ref, run_id, mark). One gives a row only where it has something to say: whoever it says nothing of keeps
 * the mark, and so the token, it had.
 */
export type LiveMarksBeside = Readonly<{ list?: readonly string[]; debate?: readonly string[] }>;
/** The base mark, joined with those beside it: one mark still, so neither the token nor an event tells that there are several. */
const joined = (names: readonly string[] = [], asked: string, keys: string): Readonly<{ mark: string; from: string }> => {
  for (const name of names) if (!/^[a-z_]+\.[a-z0-9_]+$/u.test(name)) throw new TypeError("LIVE_MARK_FUNCTION_INVALID");
  return Object.freeze({
    mark: names.length === 0 ? "base.mark" : `concat_ws('.',base.mark,${names.map((_, index) => `m${index}.mark`).join(",")})`,
    from: names.map((name, index) => ` LEFT JOIN ${name}(${asked}) AS m${index} USING (${keys})`).join("")
  });
};

/**
 * The marks of 0276, with 0294's of a public page's cards, read across accounts, so on the API's system login only. One statement for each kind, however many are asked at once.
 */
export class PostgresLiveMarksRepository {
  readonly #list: string;
  readonly #debate: string;

  constructor(private readonly pool: Pick<Pool, "query">, beside: LiveMarksBeside = {}) {
    const [list, debate] = [joined(beside.list, "$1::uuid[]", "owner_ref"), joined(beside.debate, "$1::uuid[],$2::uuid[]", "owner_ref,run_id")];
    this.#list = `SELECT owner_ref,${list.mark} AS mark FROM identity.read_live_own_marks($1::uuid[]) AS base${list.from}`;
    this.#debate = `SELECT owner_ref,run_id,base.publication_ref,${debate.mark} AS mark FROM identity.read_live_debate_marks($1::uuid[],$2::uuid[]) AS base${debate.from}`;
  }

  /** A row for each debate that is public now under that reference; the others are left out, all alike. */
  async publicMarks(publicationRefs: readonly string[]): Promise<readonly LivePublicMark[]> {
    if (publicationRefs.length === 0) return [];
    const result = await this.pool.query<{ publication_ref: string; state: "SHOWN" | "HELD"; mark: string; cards: string }>(
      limited(`SELECT publication_ref,page.state,page.mark,cards.mark AS cards FROM identity.read_live_public_marks($1::uuid[]) AS page
        JOIN identity.read_live_card_marks($1::uuid[]) AS cards USING (publication_ref)`, [[...publicationRefs]]));
    return result.rows.map((row) => Object.freeze({ publicationRef: row.publication_ref, state: row.state, mark: row.mark, cards: row.cards }));
  }

  async ownMarks(ownerRefs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (ownerRefs.length === 0) return new Map();
    const result = await this.pool.query<{ owner_ref: string; mark: string }>(
      limited(this.#list, [[...ownerRefs]]));
    return new Map(result.rows.map((row) => [row.owner_ref, row.mark]));
  }

  /** A row for each pair where the account owns the debate. */
  async debateMarks(pairs: readonly Readonly<{ ownerRef: string; runId: string }>[]): Promise<readonly LiveDebateMark[]> {
    if (pairs.length === 0) return [];
    const result = await this.pool.query<{ owner_ref: string; run_id: string; publication_ref: string | null; mark: string }>(
      limited(this.#debate, [pairs.map((pair) => pair.ownerRef), pairs.map((pair) => pair.runId)]));
    return result.rows.map((row) => Object.freeze({
      ownerRef: row.owner_ref, runId: row.run_id, publicationRef: row.publication_ref, mark: row.mark }));
  }
}

/**
 * Which sign-ins are good now (0276), on the login that looks sign-ins up. Unlike a request's own check it is never a use of the session: it
 * writes nothing and moves no end, so a page that stays open keeps nobody signed in.
 */
export class PostgresLiveSessionReader {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async read(tokenHashes: readonly string[]): Promise<ReadonlyMap<string, LiveSession>> {
    if (tokenHashes.length === 0) return new Map();
    const result = await this.pool.query<{ token_hash: string; session_id: string; user_id: string; owner_ref: string; csrf_token_hash: string }>(
      limited("SELECT token_hash,session_id,user_id,owner_ref,csrf_token_hash FROM identity.read_live_sessions($1::text[])", [[...tokenHashes]]));
    return new Map(result.rows.map((row) => [row.token_hash, Object.freeze({
      tokenHash: row.token_hash, sessionId: row.session_id, userId: row.user_id, ownerRef: row.owner_ref, csrfTokenHash: row.csrf_token_hash })]));
  }
}
