/*
 * The browser's door to the API: the typed contract client over this app's own same-origin /api proxy, the session
 * cookie reads, and the fetch wrappers the client is built from.
 *
 * In a file of its own (phone loading, 7 Dec 2026). The top bar, the account menu and the quota pill are on every page
 * and need only this client. It used to live in lib/api.ts, next to the older debate screens' data functions, so every
 * page also downloaded those screens' adapter, labels and English lines. lib/api.ts still exports everything here, so
 * a file that needs both reads lib/api.ts as before; a file that is on every page reads this one
 * (tests/architecture/every-page-scripts.test.ts).
 *
 * The client's maker, with every route's schemas, is a script of its own that arrives apart from the page
 * (lib/contractClientLate.ts). Until it is here, `contractClient` is a stand-in: each call waits for the maker and then
 * goes out through the real client, so no caller can tell the two apart except by the wait.
 */
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { noteSessionAnswer, pageLoaded, sendAsThisPage, sessionNamed, sessionNotSaid, throughPageDoor } from "./pageAccount.js";
import { clientPartNow, fetchClientPart, fetchClientPartForPage, type ClientPart } from "./contractClientLate.js";
import { sessionForgotten } from "./sessionForgotten.js";
import { noteReleaseHeader, withNewerVersionWatch } from "./v3/releaseWatch.js";
import { fetchWithKnownMarks } from "./v4/knownMarks.js";

/**
 * UI-01 (DR-145): V2's browser data access, swapped onto V3's typed contract
 * client. Same-origin by default — the browser only ever talks to this app's
 * own /api proxy (ACC-01 rev-3 pattern); the acceptance upstream is a
 * server-only concern. Cross-origin-capable bases are rejected loudly at
 * import time.
 */

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "/api";

function normalizeSameOriginApiPath(apiBase: string): string {
  const normalized = apiBase.trim().replace(/\/+$/, "");
  // Rev-3 advisory A1: the WHATWG URL parser treats "\" as "/" for special
  // schemes, so any backslash form ("/\evil.test") can escape the origin.
  // Refuse every backslash outright, refuse ".." path escapes, then prove the
  // survivor stays on a sentinel origin by round-tripping it.
  if (normalized.length === 0 || normalized.includes("\\")) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  if (!normalized.startsWith("/") || normalized.startsWith("//")) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  if (normalized.includes("?") || normalized.includes("#") || normalized.split("/").some((segment) => {
    let decoded: string;
    try { decoded = decodeURIComponent(segment); } catch { return true; }
    return decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\");
  })) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  let resolved: URL;
  try {
    resolved = new URL(`${normalized}/origin-probe`, "http://sentinel.invalid");
  } catch {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  if (resolved.origin !== "http://sentinel.invalid"
    || resolved.pathname !== `${normalized}/origin-probe`) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  return normalized;
}

/** The readable cookie the API sets beside the HttpOnly session cookie. */
const CSRF_COOKIE_NAME = "__Host-debateai-csrf";

/**
 * True when this browser holds no session it can use. The session cookie is HttpOnly, but the API always sets and
 * clears the readable CSRF cookie together with it, with the same lifetime, and the website removes the readable one
 * when the API says the session it names has ended (`forgetEndedSession`). So a browser without the CSRF cookie has no
 * usable session. False without a document (a server render), where nothing about the browser's cookies is known.
 */
export function holdsNoSession(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie(CSRF_COOKIE_NAME) === null;
}

/**
 * The readable session cookie's value as a request is sent, for `forgetEndedSession` to compare with once the answer is
 * in. Null when the browser holds none, or without a document.
 */
export function heldSessionCookie(): string | null {
  return readBrowserCsrfCookie(CSRF_COOKIE_NAME);
}

/**
 * The API answers 401 SESSION_REQUIRED when the session cookie the browser sent names no session it still accepts: the
 * session expired, was ended from another device or by a password reset, or the account can no longer sign in. The API
 * clears no cookie then, so both stay in the browser, and every later page would send its reads and get the same 401.
 * Each such 401 makes the browser forget the site password it sent at the edge, so each page asked for it again.
 *
 * After that answer the website removes the readable cookie itself: `holdsNoSession` is then true, and the session reads
 * are answered here until the person signs in again. Only when the cookie still holds the value it held as the request
 * was sent (`heldBefore`): a sign-in in another tab meanwhile set a new one, which stays. Answers under /v1/admin/ do
 * not count: there the API gives the same answer when its second look at the session after the work fails, a database
 * failure included, while the session is still good. Any other answer, or one that is not the API's JSON (the edge's
 * own request for the site password), changes nothing.
 */
export async function forgetEndedSession(path: string, response: Response, heldBefore: string | null): Promise<void> {
  if (heldBefore === null || response.status !== 401 || path.startsWith("/v1/admin/")) return;
  let code: unknown = null;
  try {
    const body: unknown = await response.clone().json();
    code = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : null;
  } catch {
    return;
  }
  if (code !== "SESSION_REQUIRED" || heldSessionCookie() !== heldBefore) return;
  if (path === "/v1/session") sessionNamed(heldBefore, null);
  document.cookie = `${CSRF_COOKIE_NAME}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
  sessionForgotten();
}

/**
 * True when this browser holds no team sign-in. The team cookie is HttpOnly, but the API sets the readable team CSRF
 * cookie in the same response, with the same lifetime, and clears neither on its own: they end together. Without it
 * every team-only read is refused (401). False without a document (a server render).
 */
export function holdsNoStaffSession(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie("__Host-debateai-staff-csrf") === null;
}

/**
 * True when this browser holds no password reset in progress. The reset cookie is HttpOnly, but the API's exchange sets
 * the readable reset CSRF cookie in the same response, with the same lifetime, and no route clears either one early:
 * after a completed or cancelled reset both stay until that lifetime ends, so the page can still read how it ended.
 * Without the readable one the status read could only be refused (401). False without a document (a server render).
 */
export function holdsNoPasswordReset(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie("__Host-debateai-password-reset-csrf") === null;
}

/**
 * True when this browser holds no authenticator recovery in progress, by the same rule as a password reset: the API's
 * exchange sets the HttpOnly recovery cookie and the readable recovery CSRF cookie together, with the same lifetime,
 * and clears neither early. False without a document (a server render).
 */
export function holdsNoMfaRecovery(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie("__Host-debateai-mfa-recovery-csrf") === null;
}

/**
 * The fetch the password reset and authenticator recovery pages send their requests through. Their status reads are
 * answered by the server only for a browser that holds that reset (or recovery); without one the API can only refuse
 * them (401), and that refusal makes the browser forget the site password. A browser that holds neither readable cookie
 * gets the API's own refusal from here, without a request, so the page shows what it would have shown. Every other
 * request goes out as before. `fetchImplementation` is looked up at each request when not given.
 */
export function createRecoveryFetch(apiBase: string = API_BASE, fetchImplementation?: typeof fetch): typeof fetch {
  const base = normalizeSameOriginApiPath(apiBase);
  const statusReads: ReadonlyMap<string, Readonly<{ holdsNone: () => boolean; refusal: string }>> = new Map([
    [`${base}/v1/auth/password-reset/status`, { holdsNone: holdsNoPasswordReset, refusal: "PASSWORD_RESET_INVALID" }],
    [`${base}/v1/auth/mfa-recovery/status`, { holdsNone: holdsNoMfaRecovery, refusal: "MFA_RECOVERY_INVALID" }]
  ]);
  return ((input, init) => {
    const read = typeof input === "string" && (init?.method ?? "GET").toUpperCase() === "GET" ? statusReads.get(input) : undefined;
    if (read !== undefined && read.holdsNone()) {
      return Promise.resolve(new Response(JSON.stringify({ error: read.refusal }), {
        status: 401,
        headers: { "content-type": "application/json" }
      }));
    }
    const send = fetchImplementation ?? fetch;
    return typeof input === "string" ? throughPageDoor(send)(input, init) : send(input, init);
  }) as typeof fetch;
}

/**
 * Reads the API can only refuse without a session. A browser holding none answers them itself with the API's own
 * refusal: every 401 a page receives makes the browser forget the site password it sent at the edge, so a refused
 * read on a signed-out page would ask for that password again.
 */
const SESSION_ONLY_READS: ReadonlySet<string> = new Set(["/v1/session", "/v1/asks/room"]);

function sessionRequiredResponse(): Response {
  return new Response(JSON.stringify({ error: "SESSION_REQUIRED" }), {
    status: 401,
    headers: { "content-type": "application/json" }
  });
}

/**
 * How many times a request that may change something has left this page, or has been answered. A read that left before
 * one of those moments may bring back what the change took away, so no later read joins it (`shareInFlightGets`).
 */
let changesHere = 0;

/**
 * Rewrites contract-client URLs onto the same-origin proxy path. Rev-3
 * advisory A4: a Request input would silently drop method, headers, and body
 * under rewriting, so it is refused loudly instead of forwarded wrong.
 * Side-by-side spec §7 (plan C13): every answer's x-debateai-release is read,
 * so a page built by an older release learns that a newer one is out.
 *
 * Every request goes through the page's one door (lib/pageAccount.ts): none leaves while another account is signed in.
 */
export function createSameOriginFetch(
  apiBase: string,
  fetchImplementation: typeof fetch = fetch
): typeof fetch {
  const sameOriginApiPath = normalizeSameOriginApiPath(apiBase);
  return ((input, init) => {
    if (input instanceof Request) {
      return Promise.reject(
        new Error("PROXY_FETCH_REQUEST_INPUT_UNSUPPORTED: pass a URL plus init so method, headers, and body forward faithfully")
      );
    }
    const contractUrl = new URL(String(input));
    if ((init?.method ?? "GET").toUpperCase() === "GET" && SESSION_ONLY_READS.has(contractUrl.pathname) && holdsNoSession()) {
      return Promise.resolve(sessionRequiredResponse());
    }
    const send = (path: string, given: RequestInit | undefined): Promise<Response> => {
      const heldBefore = heldSessionCookie();
      return fetchImplementation(`${sameOriginApiPath}${path}`, given)
        .catch((failure: unknown) => {
          if (contractUrl.pathname === "/v1/session") sessionNotSaid(heldBefore);
          throw failure;
        })
        .then(async (response) => {
          noteReleaseHeader(response.headers.get("x-debateai-release"));
          // Before the caller sees the refusal, so whatever it does next already finds no session here.
          await forgetEndedSession(contractUrl.pathname, response, heldBefore);
          // Every answer that names who is signed in tells the page's door too, so it seldom has to ask for itself.
          if (contractUrl.pathname === "/v1/session") await noteSessionAnswer(heldBefore, response);
          return response;
        });
    };
    return sendAsThisPage(contractUrl.pathname, () => readSessionThrough(fetchImplementation, sameOriginApiPath),
      () => {
        const sent = send(`${contractUrl.pathname}${contractUrl.search}`, init);
        if (["GET", "HEAD"].includes((init?.method ?? "GET").toUpperCase())) return sent;
        changesHere += 1;
        // Counted again before the caller hears of the answer, and when no answer came: the change may have been made.
        return sent.finally(() => { changesHere += 1; });
      });
  }) as typeof fetch;
}

/** Asks who is signed in, in the shape the client's own read has, so that one on its way is shared (`shareInFlightGets`). */
async function readSessionThrough(fetchImplementation: typeof fetch, base: string): Promise<Response> {
  const heldBefore = heldSessionCookie();
  const response = await fetchImplementation(`${base}/v1/session`, { headers: new Headers(), cache: "no-store", credentials: "same-origin" });
  await forgetEndedSession("/v1/session", response, heldBefore);
  return response;
}

/** The request settings a shared read may carry; a request with any other setting is always sent on its own. */
const SHAREABLE_INIT_KEYS: ReadonlySet<string> = new Set(["method", "headers", "cache", "credentials", "mode", "redirect", "body", "signal"]);

/**
 * The key two reads share when they are the same read: the address, every header and the settings that change what is
 * sent, and the session it is sent with: the browser adds that by itself, and an answer to one person is never another's.
 * Null for a request that is never shared: anything but a GET, one with a body or an AbortSignal (its caller may
 * cancel it alone), an event stream (each reader needs its own live connection), or one with any other setting.
 */
function sharedReadKey(input: RequestInfo | URL, init: RequestInit | undefined): string | null {
  if (input instanceof Request) return null;
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return null;
  if (init?.body !== undefined && init.body !== null) return null;
  if (init?.signal !== undefined && init.signal !== null) return null;
  if (init !== undefined && Object.keys(init).some((key) => !SHAREABLE_INIT_KEYS.has(key))) return null;
  const address = String(input);
  const path = address.split(/[?#]/u)[0] ?? "";
  if (path.endsWith("/events")) return null;
  const headers = new Headers(init?.headers);
  if ((headers.get("accept") ?? "").toLowerCase().includes("text/event-stream")) return null;
  return JSON.stringify([
    address, [...headers.entries()], init?.cache ?? null, init?.credentials ?? null, init?.mode ?? null, init?.redirect ?? null, heldSessionCookie()
  ]);
}

/**
 * How long another read may join one that has had no answer. A connection can swallow a request without an answer or an
 * error, and a page that asks again would otherwise only wait for the same silence.
 */
const JOINED_FOR_MS = 15_000;

/** `answer`: the server's to this request, or to a later one of the same read when that came first (`answerWith`). */
type SentRead = {
  readonly answer: Promise<Response>; readonly answerWith: (answer: Response | Promise<Response>) => void;
  readonly at: number; readonly changes: number; state: "ON_ITS_WAY" | "CAME" | "FAILED";
};
/** The requests for one and the same read: the one that left last, and those whose readers have no answer yet, in the order they left. */
type SameRead = { last: SentRead; waiting: SentRead[] };

/** Whether a later read had its answer, or its failure, while others could still join it: a silent one counts as lost after that. */
function heardInTime(read: SentRead): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), Math.max(0, read.at + JOINED_FOR_MS - Date.now()));
    const heard = (): void => { clearTimeout(timer); resolve(true); };
    read.answer.then(heard, heard);
  });
}

/**
 * The answer a caller of `mine` gets. When the same read has left again since, the later one wins: always when this page
 * changed something in between, else once it has come. So no page is set back to what it read before its own change. A
 * later one that stays silent fails the caller, as a lost connection does, and never leaves them waiting without end.
 */
function newestAnswer(same: SameRead, mine: SentRead): Promise<Response> {
  const decide = async (): Promise<Response> => {
    const last = same.last;
    if (last === mine || (last.changes === mine.changes && last.state !== "CAME")) return mine.answer;
    if (await heardInTime(last)) return newestAnswer(same, last);
    throw new TypeError("LATER_READ_HAD_NO_ANSWER");
  };
  return mine.answer.then(decide, decide);
}

/**
 * Parts of one page often ask for the same thing at the same moment (the debate's run read for two different lines, the
 * session for the header and the gate). While a GET is in flight, an identical GET joins it instead of going out again,
 * and every caller gets its own copy of the answer to read. Once the answer (or the failure) is in, a later read goes to
 * the server again, and so does one made after this page sent a change, or had its answer (`changesHere`).
 */
export function shareInFlightGets(fetchImplementation: typeof fetch): typeof fetch {
  const reads = new Map<string, SameRead>();
  return ((input, init) => {
    const key = sharedReadKey(input, init);
    if (key === null) return fetchImplementation(input, init);
    let same = reads.get(key);
    if (same === undefined || same.last.state !== "ON_ITS_WAY" || same.last.changes !== changesHere || Date.now() - same.last.at >= JOINED_FOR_MS) {
      let answerWith!: SentRead["answerWith"];
      const answer = new Promise<Response>((resolve) => { answerWith = resolve; });
      const read: SentRead = { answer, answerWith, at: Date.now(), changes: changesHere, state: "ON_ITS_WAY" };
      if (same === undefined) reads.set(key, same = { last: read, waiting: [] });
      else same.last = read;
      const all = same;
      all.waiting.push(read);
      const sent = Promise.resolve().then(() => fetchImplementation(input, init));
      const settled = (state: "CAME" | "FAILED") => (): void => {
        read.state = state;
        const at = all.waiting.indexOf(read);
        // Its readers have a later answer already.
        if (at < 0) return;
        // An answer that came is also newer than any the reads before it could still bring: a connection may have swallowed those.
        for (const heard of state === "CAME" ? all.waiting.splice(0, at + 1) : all.waiting.splice(at, 1)) heard.answerWith(sent);
        if (all.waiting.length === 0) reads.delete(key);
      };
      sent.then(settled("CAME"), settled("FAILED"));
    }
    // The shared answer itself is never read: each caller reads a copy of it, so no caller can use up another's body.
    return newestAnswer(same, same.last).then((response) => response.clone());
  }) as typeof fetch;
}

/**
 * Every member of the client is a function that answers with a promise, which is what lets a stand-in take its place:
 * a call that waits for the maker's script looks to its caller like a call that waits for the network. A member that
 * answered at once would not survive the wait, so adding one fails here, at build time.
 */
type MembersThatAnswerAtOnce = {
  [Name in keyof ContractClient]: ContractClient[Name] extends (...args: never[]) => Promise<unknown> ? never : Name
}[keyof ContractClient];
const EVERY_MEMBER_ANSWERS_WITH_A_PROMISE: [MembersThatAnswerAtOnce] extends [never] ? true : false = true;
void EVERY_MEMBER_ANSWERS_WITH_A_PROMISE;

/**
 * The client while its maker's script is on its way. Each member is one function, made once, so it keeps one identity
 * for the page's whole life. Called before the script is here, it waits for it and then calls the real client; called
 * after, it calls the real client at once. A script that cannot be fetched fails the call the way the network being
 * down does (NETWORK_FAILURE), and the next call fetches again.
 *
 * It stands over an empty target and refuses writes, as the real client (frozen, under the newer-version watch) does.
 * `then` and symbols are never members, so the stand-in is not taken for a promise.
 */
function lateContractClient(make: (part: ClientPart) => ContractClient): ContractClient {
  let made: ContractClient | null = null;
  const real = (part: ClientPart): ContractClient => (made ??= make(part));
  const members = new Map<string, (...args: unknown[]) => unknown>();
  const call = (client: ContractClient, name: string, args: unknown[]): unknown => {
    const member: unknown = Reflect.get(client, name, client);
    if (typeof member !== "function") throw new TypeError(`contractClient.${name} is not a function`);
    return Reflect.apply(member, client, args);
  };
  const memberOf = (property: PropertyKey): unknown => {
    if (typeof property !== "string" || property === "then") return undefined;
    const part = clientPartNow();
    if (part !== null && typeof Reflect.get(real(part), property) !== "function") return Reflect.get(real(part), property);
    let member = members.get(property);
    if (member === undefined) {
      member = (...args: unknown[]) => {
        const now = clientPartNow();
        if (now !== null) return call(real(now), property, args);
        return fetchClientPart().then(
          (arrived) => call(real(arrived), property, args),
          (failure: unknown) => {
            throw new ContractHttpError("NETWORK_FAILURE", 0, failure instanceof Error ? failure.message : "Network failure");
          }
        );
      };
      members.set(property, member);
    }
    return member;
  };
  return new Proxy({} as ContractClient, {
    get: (_target, property) => memberOf(property),
    has: (_target, property) => {
      const part = clientPartNow();
      return part !== null ? Reflect.has(real(part), property) : typeof property === "string" && property !== "then";
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false
  });
}

export function createBrowserContractClient(
  fetchImplementation: typeof fetch = fetch,
  apiBase: string = API_BASE
): ContractClient {
  const contractOrigin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  const sameOriginFetch = fetchWithKnownMarks(createSameOriginFetch(apiBase, shareInFlightGets(fetchImplementation)));
  // Side-by-side spec §7 (plan C13): an answer this page cannot read, or one a newer release made, also tells the watch.
  const make = (part: ClientPart): ContractClient =>
    withNewerVersionWatch(part.createContractClient(contractOrigin, sameOriginFetch, { mode: "cookie" }));
  const part = clientPartNow();
  return part === null ? lateContractClient(make) : make(part);
}

export const contractClient: ContractClient = createBrowserContractClient();
if (typeof document !== "undefined") pageLoaded(heldSessionCookie, window.location.pathname);

/** Reads only non-HttpOnly CSRF cookies; duplicates or malformed members grant no header. */
export function readBrowserCsrfCookie(
  name: "__Host-debateai-csrf" | "__Host-debateai-staff-csrf" | "__Host-debateai-password-reset-csrf" | "__Host-debateai-mfa-recovery-csrf"
): string | null {
  if (typeof document === "undefined") return null;
  const values = document.cookie.split(";").flatMap((member) => {
    const index = member.indexOf("=");
    if (index < 1 || member.slice(0, index).trim() !== name) return [];
    return [member.slice(index + 1).trim()];
  });
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0]!) ? values[0]! : null;
}

/** What stands where a session token once stood: the session is the browser's HttpOnly cookie. */
export const COOKIE_SESSION_MARKER = "cookie-session";

/** The session a read is made with: the cookie's marker unless a token is handed in; an empty one is refused. */
export function requireToken(token?: string | null): string {
  const resolved = token ?? COOKIE_SESSION_MARKER;
  if (resolved === null || resolved.length === 0) {
    throw new ContractHttpError("SESSION_REQUIRED", 401, "Every V3 read is asker-scoped; sign in first.");
  }
  return resolved;
}

export function isNotFound(failure: unknown): boolean {
  return failure instanceof ContractHttpError && failure.code === "NOT_FOUND";
}

/** readSession proves the browser's HttpOnly cookie names a real asker identity. Answers whose it is. */
export async function validateSession(client: ContractClient = contractClient): Promise<Awaited<ReturnType<ContractClient["readSession"]>>> {
  return client.readSession();
}

// The maker's script for this page: at once when the browser holds a session, else once the page has loaded.
fetchClientPartForPage(!holdsNoSession());
