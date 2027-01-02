/*
 * WHOSE THIS OPEN PAGE IS, and the one door every request of a page goes through (lib/contractClient.ts). The browser sends the same cookies
 * from every tab, so a page left open by one person would go on asking and sending as whoever signs in later, in this tab or another: a press,
 * a timer, a poll. Nothing of a page leaves while the browser is signed in with another account than the page's own, or with one the page
 * cannot tell from its own.
 *
 * A page is tied to the session it was opened with, by the readable session cookie beside the HttpOnly one: the API makes a new value for each
 * session. While that value stays, every request goes out at once. When it has changed, the server is asked once who is signed in
 * (GET /v1/session): the same account goes on, and any other is refused here, with the refusal an ended sign-in gets, so a press asks for the
 * page's own account again (lib/signInAgain.ts). When the session changes once more under that question, a request goes on only if the server
 * named the page's own person for the session it was pressed with: who pressed is who was signed in then, not who is by the time the answer
 * comes. An answer that names nobody says nothing of it, however often the server is asked.
 *
 * A page opened with nobody signed in belongs to the person who then signs in on this browser. Kept in this page's memory only, from one full
 * load to the next.
 */

type PageOf = Readonly<{ cookie: string | null; account: string | null }>;

let page: PageOf = { cookie: null, account: null };
/** The cookie value the server said is another account's. */
let others: string | null = null;
/** A page where one signs in: it is nobody's, and holds nothing of anyone. */
let anyones = false;
/** The server was asked whose the page is and could not say: that its session is over by the next answer does not make it nobody's. */
let notSaid = false;
let heldNow: () => string | null = () => null;
let asking: Readonly<{ cookie: string; answer: Promise<string | null> }> | null = null;

const SIGN_IN_PAGES = /^\/(?:login|sign-up|social|recover|recover-authenticator|reset-password|enroll-mfa|verify-email|verify-backup-email|verify-recovery-email)(?:\/|$)/u;
/** What signs a person in or out, and the question who is signed in: these must reach the server whoever that is. */
const SAYS_WHO = /^\/v1\/(?:session|auth\/login(?:\/.+)?|auth\/passkeys\/login\/.+|auth\/logout)$/u;
/** The security checks: a passed one gives the same person a new session, and with it a new cookie value. */
const RENEWS_THE_SESSION = /\/step-up(?:\/|$)/u;

/** This page was loaded: it is tied to the session the browser holds now. `held` reads the readable cookie's value. */
export function pageLoaded(held: () => string | null, path: string): void {
  heldNow = held;
  page = { cookie: held(), account: null };
  others = null;
  asking = null;
  notSaid = false;
  anyones = SIGN_IN_PAGES.test(path);
}

/** The page's own account, as the server named it; null when not known (yet), or when it is nobody's. */
export function accountOfPage(): string | null {
  return page.account;
}

/** Whether the server said that the session held now is another account's than the page's. */
export function pageIsAnothers(): boolean {
  return others !== null && others === heldNow();
}

/** Whether the browser holds a session the server has not named since, on a page whose own account is known. */
export function pageIsInDoubt(): boolean {
  const cookie = heldNow();
  return !anyones && page.account !== null && cookie !== null && cookie !== page.cookie && cookie !== others;
}

/** Whether this is a page where one signs in: it has the sign-in form itself. */
export function pageIsForSigningIn(): boolean {
  return anyones;
}

/** Whether the page has an owner the server has not named yet, though it still could. */
export function pageOwnerIsOpen(): boolean {
  return page.account === null && page.cookie !== null && page.cookie === heldNow();
}

/**
 * Whether the browser holds another session than the one the page was opened with, and the server never said whose that one was. Nothing can
 * tell the page's person from whoever signed in since, also not that person themself, so nothing leaves this page any more (`mayGo`).
 */
export function pageCannotBeTold(): boolean {
  const cookie = heldNow();
  return !anyones && page.account === null && page.cookie !== null && cookie !== null && cookie !== page.cookie;
}

/** Whether a request may go with this cookie; null: the server must say first who that is. */
function mayGo(cookie: string | null): boolean | null {
  if (cookie === null) return true;
  if (anyones || page.cookie === null) {
    if (page.cookie !== cookie) page = { cookie, account: null };
    return true;
  }
  if (cookie === others) return false;
  if (cookie === page.cookie) return true;
  // Whose the page is was never said, and its session is over: nothing can tell the two apart any more.
  return page.account === null ? false : null;
}

/**
 * The server said who is signed in with the cookie that was held before it was asked and is still held: `account`, or null when it said nobody.
 */
export function sessionNamed(cookie: string | null, account: string | null): void {
  if (cookie === null) return;
  if (account === null) {
    // The page was opened with a session that was over already, so it shows nothing of anyone's.
    if (cookie === page.cookie && page.account === null && !notSaid) page = { cookie: null, account: null };
    return;
  }
  if (anyones || page.cookie === null || (page.account === null && page.cookie === cookie)) page = { cookie, account };
  else if (page.account === null) return;
  else if (page.account === account) {
    page = { cookie, account };
    if (others === cookie) others = null;
  } else others = cookie;
}

/** The server was asked who is signed in with `cookie`, and the answer was lost or was no answer. */
export function sessionNotSaid(cookie: string | null): void {
  if (cookie !== null && cookie === page.cookie && page.account === null) notSaid = true;
}

/** An answer to "who is signed in", asked while the browser held `cookie`. Answers whom it named; null: nobody, or it could not be read. */
export async function noteSessionAnswer(cookie: string | null, response: Response): Promise<string | null> {
  if (cookie === null || response.status === 401) return null;
  const said = response.ok ? await response.clone().json().catch(() => null) as { asker_id?: unknown } | null : null;
  if (typeof said?.asker_id !== "string") {
    sessionNotSaid(cookie);
    return null;
  }
  if (heldNow() === cookie) sessionNamed(cookie, said.asker_id);
  return said.asker_id;
}

/** The person read that somebody is signed in, on a page whose own account cannot be known any more, and goes on with it: it is theirs now. */
export function pageTakenOver(cookie: string | null, account: string): void {
  if (cookie === null || cookie !== heldNow() || page.account !== null) return;
  page = { cookie, account };
  others = null;
}

/**
 * The person moved to another page without a full load, so what the pages before held is still in memory. True when it must not be: the
 * browser is signed in with another account by now, or the new page is one where somebody signs in.
 */
export async function pageMustLoadAnew(path: string, readAccount: () => Promise<string>): Promise<boolean> {
  const before = anyones;
  const cookie = heldNow();
  const owned = !before && page.cookie !== null;
  anyones = SIGN_IN_PAGES.test(path);
  if (before && !anyones) page = { cookie, account: page.cookie === cookie ? page.account : null };
  if (anyones) return owned;
  if (mayGo(cookie) !== null) return mayGo(cookie) === false;
  try {
    const account = await readAccount();
    if (heldNow() === cookie) sessionNamed(cookie, account);
  } catch {
    // Not known: the door asks again before anything leaves.
  }
  return mayGo(heldNow()) === false;
}

function refusedHere(): Response {
  return new Response(JSON.stringify({ error: "SESSION_REQUIRED" }), { status: 401, headers: { "content-type": "application/json" } });
}

/**
 * Nobody can say any more who asked for this, and somebody else may be here by now. It is not the refusal of an ended sign-in, nor one that the
 * contract client answers with the browser's newer security code, nor a lost connection: each of those is sent once more by itself, and would
 * go out as whoever is here. To the page it is a request that was not accepted.
 */
function refusedForGood(): Response {
  return new Response(JSON.stringify({ error: "SESSION_CHANGED_MEANWHILE" }), { status: 403, headers: { "content-type": "application/json" } });
}

/** One question to the server at a time for one cookie, however many requests wait for its answer. Answers whom the server named. */
function askWho(cookie: string, readSession: () => Promise<Response>): Promise<string | null> {
  if (asking?.cookie === cookie) return asking.answer;
  const answer = (async () => {
    const said = await readSession();
    if (said.status !== 401 && !said.ok) throw new TypeError("Failed to fetch");
    return noteSessionAnswer(cookie, said);
  })();
  const mine = { cookie, answer };
  asking = mine;
  const over = (): void => { if (asking === mine) asking = null; };
  answer.then(over, over);
  return answer;
}

/**
 * Sends a request of this page, or answers it here with the refusal of an ended sign-in. `readSession` asks who is signed in; when that cannot
 * be read the request fails as one the network lost, and nothing was sent.
 */
export function sendAsThisPage(path: string, readSession: () => Promise<Response>, send: () => Promise<Response>): Promise<Response> {
  if (typeof document === "undefined" || SAYS_WHO.test(path)) return send();
  const pressedWith = heldNow();
  const now = mayGo(pressedWith);
  // Once the cookie has changed, a page whose person was never named could not tell them from anyone else: it learns who they are before.
  const nameFirst = now === true && RENEWS_THE_SESSION.test(path) && pageOwnerIsOpen();
  if (now !== null && !nameFirst) return now ? send() : Promise.resolve(refusedHere());
  return (async () => {
    // Whether the server has named the page's own person for the session this was pressed with.
    let theirs = false;
    const ask = async (cookie: string): Promise<void> => {
      const named = await askWho(cookie, readSession);
      if (cookie === pressedWith && named !== null && named === page.account) theirs = true;
    };
    if (nameFirst) await ask(heldNow()!).catch(() => undefined);
    // Asked again when the cookie changed while the answer was on its way.
    for (let tries = 0; tries < 3; tries += 1) {
      const cookie = heldNow();
      const may = mayGo(cookie);
      if (may !== null) return may ? send() : refusedHere();
      await ask(cookie!);
      const held = heldNow();
      // Another session came while the server was asked about the one this was pressed with. It goes on only as the page's own person's: an
      // answer about that first session still tells whose it was. With no session left it goes as nobody's, as it would have.
      if (!theirs && held !== null && held !== pressedWith) return refusedForGood();
    }
    return mayGo(heldNow()) === true ? send() : refusedHere();
  })();
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "/api";

/** A `fetch` whose requests go through the same door as the client's. */
export function throughPageDoor(fetchImplementation: typeof fetch): (input: string, init?: RequestInit) => Promise<Response> {
  return (input, init) => {
    const path = input.split(/[?#]/u)[0]!;
    return sendAsThisPage(path.startsWith(`${API_BASE}/`) ? path.slice(API_BASE.length) : path,
      () => fetchImplementation(`${API_BASE}/v1/session`, { cache: "no-store", credentials: "same-origin" }), () => fetchImplementation(input, init));
  };
}

/**
 * `fetch` for a part of a page that asks this site without the client (a file to save, the helper). No page sends a request of its own in any
 * other way (tests/architecture/one-door-for-requests.test.ts). `fetch` is looked up at each request.
 */
export const pageFetch = (input: string, init?: RequestInit): Promise<Response> => throughPageDoor(fetch)(input, init);
