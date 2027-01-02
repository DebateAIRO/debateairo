import type { Pool, PoolClient, QueryConfig } from "pg";
import { TypedDomainError } from "@debateai/kernel";
import type { AttemptProjection, ProviderCallRequest } from "@debateai/providers";
import type { StepLease } from "./path-rewrite.js";

/**
 * ONE RUNNER PROGRAM AT A TIME WORKS ON A DIG OR A REPORT. During an update two run side by side, the old release and the new one, and each
 * one's sweeps find what the other is at work on; the in-flight set is one program's own, so without this both would buy the same writer and
 * the same checker, on the person's month. `work` runs while this program holds the claim on `what` (a dig's run id, or `report:` and the
 * report's id); null, with nothing done, when another copy holds it, or when no connection was free to ask on: it waits for a later pass. A
 * program that dies loses its claims at once. `mine` turns false when the claim was lost in the middle: another program may be at work on it
 * from then on.
 */
export type ProgramClaim = <T>(what: string, work: (mine: () => boolean) => Promise<T>) => Promise<T | null>;

export const claimLost = (): TypedDomainError => new TypedDomainError("RUNNER_CLAIM_LOST", "Another runner program may be at work on this");
/**
 * The lease of a step under a claim: once the claim is lost nothing more is asked of an AI. What was answered until then is in the record, and
 * the program that takes the dig over has it from there, free.
 */
export const leaseWhile = (mine: () => boolean, within: StepLease = (use) => use()): StepLease => Object.assign(<T>(use: () => Promise<T>): Promise<T> =>
  mine() ? within(use) : Promise.reject(claimLost()), { mine });
/** `request` as it is sent under `lease`: a claim lost while the call is out refuses every later send of it too (a repair of its reply). */
export const requestUnder = ({ mine }: StepLease, request: ProviderCallRequest): ProviderCallRequest => mine === undefined ? request
  : { ...request, admitAttempt: async (attempt: AttemptProjection): Promise<void> => {
    if (!mine()) throw claimLost();
    await request.admitAttempt?.(attempt);
  } };
/** `store`, whose `writes` are refused once the claim is lost: a text cut short by the loss is never kept as the dig's. */
export function writtenWhile<S extends object>(store: S, mine: () => boolean, writes: ReadonlyArray<keyof S & string>): S {
  // Over an object that inherits from the store: a proxy of a frozen store itself may answer with nothing but its own members.
  return new Proxy(Object.create(store) as S, { get: (_target, key) => {
    const value: unknown = Reflect.get(store, key, store);
    if (typeof value !== "function") return value;
    return (...args: unknown[]): unknown => {
      if (!mine() && (writes as readonly string[]).includes(String(key))) throw claimLost();
      return (value as (...args: unknown[]) => unknown).apply(store, args);
    };
  } });
}

/**
 * THE CLAIMS OF ONE RUNNER PROGRAM in PostgreSQL. A claim is a session advisory lock, so it goes with a
 * program that dies, and two programs never hold one at once. All the claims of a program stand on ONE connection of its pool, taken with
 * the first and given back with the last: however many digs and reports it works on, they cost it one connection (packages/db
 * pool-budget.ts). Only the lock and the unlock of a claim are ever sent on it, so none waits behind another's work.
 */

const LOCK = "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS yes";
const UNLOCK = "SELECT pg_advisory_unlock(hashtextextended($1,0)) AS yes";
/** An answer that takes longer counts as a broken connection: no claim waits on one that will never answer. */
const CLAIM_DEFAULTS = Object.freeze({ answerWithinMs: 10_000 });

/** The connection the claims stand on. Once it is over (broken, or given back) every claim on it is gone, and the next claim opens another. */
class ClaimConnection {
  readonly #client: Promise<PoolClient>;
  #giveBack: (() => void) | null = null;
  #users = 0;
  #broken: Error | undefined;
  #over = false;

  constructor(pool: Pool) {
    this.#client = pool.connect().then((client) => {
      const breaks = (error?: Error): void => { this.#breaks(error ?? new Error("CLAIM_CONNECTION_ENDED")); };
      const ended = (): void => {
        breaks();
        // Nothing more comes from it: the pool has its place back at once, though work that stood on it may still be ending.
        this.#giveBack?.();
      };
      client.on("error", breaks);
      client.on("end", ended);
      this.#giveBack = () => {
        this.#giveBack = null;
        client.removeListener("error", breaks);
        client.removeListener("end", ended);
        client.release(this.#broken);
      };
      return client;
    });
  }

  get over(): boolean { return this.#over; }

  #breaks(error: Error): void {
    this.#broken ??= error;
    this.#over = true;
  }

  enter(): void { this.#users += 1; }

  /** The last one out gives the connection back. */
  leave(): void {
    this.#users -= 1;
    if (this.#users > 0) return;
    this.#over = true;
    this.#giveBack?.();
  }

  async #asked(text: string, key: string): Promise<boolean> {
    try {
      const query: QueryConfig & Readonly<{ query_timeout: number }> = { text, values: [key], query_timeout: CLAIM_DEFAULTS.answerWithinMs };
      return (await (await this.#client).query<{ yes: boolean }>(query)).rows[0]?.yes === true;
    } catch (error) {
      this.#breaks(error instanceof Error ? error : new Error("CLAIM_CONNECTION_FAILED"));
      throw error;
    }
  }

  lock(key: string): Promise<boolean> { return this.#asked(LOCK, key); }

  /** One that is not confirmed leaves a lock nobody would give back, so the connection is then closed instead. */
  async unlock(key: string): Promise<void> {
    if (this.#over) return;
    const confirmed = await this.#asked(UNLOCK, key).catch(() => false);
    if (!confirmed) this.#breaks(new Error("CLAIM_UNLOCK_FAILED"));
  }
}

/**
 * What a program holds, per pool. `held`: the database gives one connection the same lock again, so two takers inside the program are kept
 * apart here, for as long as the work runs, also when it lost its connection in the middle or had none.
 */
type Claims = { readonly held: Set<string>; connection: ClaimConnection | null };
const CLAIMS = new WeakMap<Pool, Claims>();

function claimsOf(pool: Pool): Claims {
  const found = CLAIMS.get(pool);
  if (found !== undefined) return found;
  const made: Claims = { held: new Set(), connection: null };
  CLAIMS.set(pool, made);
  return made;
}

/** The program's claim connection, opened when it has none; null while the pool has none free, so a claim never stands in front of a debate. */
function connectionOf(pool: Pool, claims: Claims): ClaimConnection | null {
  if (claims.connection !== null && !claims.connection.over) return claims.connection;
  // Callers count as waiting for a moment even when a free connection is about to be theirs.
  if (pool.waitingCount >= pool.idleCount + pool.options.max - pool.totalCount) return null;
  claims.connection = new ClaimConnection(pool);
  return claims.connection;
}

/**
 * `unasked`: what happens to the work when the claim could not be asked for. A sweep leaves it for a later pass (LEAVE); a dig's own copy,
 * which nobody comes back to at once, does it without a claim (GO_ON).
 */
export function programClaimOn(pool: Pool, log?: (event: string, detail: Record<string, unknown>) => void, unasked: "LEAVE" | "GO_ON" = "LEAVE"): ProgramClaim {
  return async <T>(what: string, work: (mine: () => boolean) => Promise<T>): Promise<T | null> => {
    const key = `debateai:swept-dig:v1:${what.toLowerCase()}`;
    const claims = claimsOf(pool);
    if (claims.held.has(key)) return null;
    claims.held.add(key);
    const without = async (): Promise<T | null> => unasked === "GO_ON" ? await work(() => true) : null;
    const connection = connectionOf(pool, claims);
    connection?.enter();
    try {
      if (connection === null) return await without();
      let locked: boolean;
      try {
        locked = await connection.lock(key);
      } catch (error) {
        const code = (error as Readonly<{ code?: unknown }> | null)?.code;
        log?.("DIG_CLAIM_NOT_ASKED", { runId: what, code: typeof code === "string" ? code : "UNTYPED" });
        return await without();
      }
      if (!locked) return null;
      try {
        return await work(() => !connection.over);
      } finally {
        await connection.unlock(key);
      }
    } finally {
      connection?.leave();
      claims.held.delete(key);
    }
  };
}
