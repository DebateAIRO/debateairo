import { ContractHttpError, MADE_BY_NEWER_RELEASE } from "@debateai/contract";
import { DEVELOPMENT_CODE_REVISION, LEGACY_RELEASE_KEY, releaseCodePart } from "@debateai/kernel";

/**
 * OLD OPEN PAGES.
 *
 * After an upload, pages built by the old release are still open. This module hears it from the server's answers; what the
 * page then does (load the new version by itself, at a moment that loses nothing) is newVersionLoad.ts's.
 *
 * - NEWER_BUILD: an answer names a release (x-debateai-release, on every API answer) whose code part differs from the
 *   code baked into this build (NEXT_PUBLIC_DEBATEAI_RELEASE_CODE, next.config.mjs): a newer release, or an older one
 *   after a way back. The page still reads its answers, so nothing is urgent. Only the code part is compared: a
 *   settings-only release keeps its code part and does not rebuild the website.
 * - MADE_BY_NEWER: the server says what was asked for was made by a newer release (MADE_BY_NEWER_RELEASE).
 * - UNREADABLE: an answer did not parse (INVALID_RESPONSE: another release's shape; the contract refuses a member it does
 *   not know), or the server refused as MADE_BY_NEWER while another release than this build's serves. The page can no
 *   longer show what it asks for.
 *
 * Nothing is compared when either side does not know its revision: a development build or launcher carries the code
 * DEVELOPMENT_CODE_REVISION, which a hosted release never may (INTERFACE "RELEASE_KEY").
 *
 * The reason is page-wide state, held once per page load; it only ever grows.
 */
export type NewerVersionReason = "NEWER_BUILD" | "MADE_BY_NEWER" | "UNREADABLE";

/** The server's code for "a newer release made this" (plan C14), the contract's own constant. */
export { MADE_BY_NEWER_RELEASE };

let reason: NewerVersionReason | null = null;
const listeners = new Set<(reason: NewerVersionReason) => void>();

/** The release code inlined into this build (next.config.mjs); the development code when the build names none. */
export function bakedReleaseCode(): string {
  // Written out whole so Next inlines it into the browser bundle.
  return process.env.NEXT_PUBLIC_DEBATEAI_RELEASE_CODE ?? DEVELOPMENT_CODE_REVISION;
}

/**
 * Reads one answer's x-debateai-release. A well-formed key whose code part differs from this build's (newer, or older
 * after a way back) announces NEWER_BUILD; a missing or malformed value, `legacy`, the same code part, or an unknown
 * revision on either side is ignored.
 */
export function noteReleaseHeader(value: string | null): void {
  if (value === null || value === LEGACY_RELEASE_KEY) return;
  let code: string;
  try {
    code = releaseCodePart(value);
  } catch {
    return;
  }
  const baked = bakedReleaseCode();
  if (code === DEVELOPMENT_CODE_REVISION || baked === DEVELOPMENT_CODE_REVISION || code === baked) return;
  announceNewerVersion("NEWER_BUILD");
}

/** The address of the page that asked for something a newer release made, and has not said so in its own place. */
let unsaidAt: string | null = null;
const address = (): string => typeof window === "undefined" ? "" : window.location.pathname;

/**
 * Another build serves, and the server refuses what this page asks for as made by a newer one: together, UNREADABLE. `saidInPage`: the
 * page's own content already says that a newer release made it, so no line above the page is to say it again.
 */
export function announceNewerVersion(next: NewerVersionReason, saidInPage = false): void {
  const more = next === "MADE_BY_NEWER" && !saidInPage && unsaidAt !== address();
  if (more) unsaidAt = address();
  if ((reason === next && !more) || reason === "UNREADABLE") return;
  reason = reason === null || reason === next ? next : "UNREADABLE";
  for (const listener of [...listeners]) listener(reason);
}

export function newerVersionReason(): NewerVersionReason | null {
  return reason;
}

/** The page above which the line for something a newer release made is to be drawn; null: none. */
export function madeByNewerUnsaidAt(): string | null {
  return reason === "MADE_BY_NEWER" ? unsaidAt : null;
}

/** Calls `listener` with each new reason; returns the unsubscribe function. */
export function subscribeNewerVersion(listener: (reason: NewerVersionReason) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The reason a refused call tells, or null for every other refusal. A page that catches such a refusal keeps what it
 * shows, with no error banner and no raw code: the new version is on its way (DebatePageClient's re-read and
 * recorded-event replay).
 */
export function newerVersionReasonOf(failure: unknown): NewerVersionReason | null {
  if (!(failure instanceof ContractHttpError)) return null;
  if (failure.code === "INVALID_RESPONSE") return "UNREADABLE";
  if (failure.serverCode === MADE_BY_NEWER_RELEASE) return "MADE_BY_NEWER";
  return null;
}

/**
 * The same client, each of whose calls that rejects with an answer this page cannot read (INVALID_RESPONSE →
 * UNREADABLE) or one a newer release made (MADE_BY_NEWER_RELEASE → MADE_BY_NEWER) also announces it. The rejection is
 * rethrown unchanged, so every caller keeps its own handling; answers and non-function members pass through untouched.
 * The contract client is frozen, and a Proxy may not hand out another value for a frozen member, so the Proxy stands
 * over an empty target and reads every member from the client; each wrapped method is made once, so it keeps one
 * identity. Writes are refused (set, defineProperty, deleteProperty and preventExtensions return false), as they are
 * on the frozen client: without these traps they would land on the mutable empty target and seem to succeed.
 */
export function withNewerVersionWatch<T extends object>(client: T): T {
  const wrapped = new Map<PropertyKey, unknown>();
  const memberOf = (property: PropertyKey): unknown => {
    const member: unknown = Reflect.get(client, property, client);
    if (typeof member !== "function") return member;
    if (!wrapped.has(property)) {
      wrapped.set(property, (...args: unknown[]) => {
        const result: unknown = Reflect.apply(member, client, args);
        if (!(result instanceof Promise)) return result;
        return result.catch((failure: unknown) => {
          const told = newerVersionReasonOf(failure);
          if (told !== null) announceNewerVersion(told);
          throw failure;
        });
      });
    }
    return wrapped.get(property);
  };
  return new Proxy({} as T, {
    get: (_target, property) => memberOf(property),
    has: (_target, property) => Reflect.has(client, property),
    ownKeys: () => Reflect.ownKeys(client),
    getOwnPropertyDescriptor: (_target, property) => {
      const own = Reflect.getOwnPropertyDescriptor(client, property);
      return own === undefined
        ? undefined
        : { value: memberOf(property), writable: false, enumerable: own.enumerable ?? false, configurable: true };
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false
  });
}
