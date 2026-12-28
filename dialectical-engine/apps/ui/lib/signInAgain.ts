import { ContractHttpError, type AuthMethodsResponse, type ContractClient, type Session } from "@debateai/contract";
import { holdCodesCard, oweCodesCard } from "./codesCardLater.js";
import { contractClient, heldSessionCookie, holdsNoSession } from "./contractClient.js";
import { accountOfPage, pageIsAnothers, pageIsForSigningIn, pageIsInDoubt, pageMustLoadAnew, pageOwnerIsOpen, pageTakenOver, sessionNamed } from "./pageAccount.js";
import { signInHasEnded } from "./signInEnded.js";
import { signInDialogIsOver, signInDialogOpens } from "./signInMoment.js";
import { goesByItself, leaveOnSignInTrip, signInTripBack, signInTripFor, signInTripIsOff, type SignInTripAsk, type SignInTripRequest } from "./signInTrip.js";

export { GOES_BY_ITSELF_MS, goesByItself } from "./signInTrip.js";

/*
 * A request whose sign-in ended asks the person to sign in again over the page they are on (components/SignInAgainHost.tsx draws the one
 * dialog), and goes on by itself once the page's own account is signed in. The page is never left, so everything typed on it stays.
 *
 * Which account is signed in is always the server's word (GET /v1/session), compared with the one it named when the page opened: never a
 * read of the page's debate, which is also refused to its own person once the debate is gone. With another account nothing is sent, by a
 * press or by anything else on the page (lib/pageAccount.ts), and the page is taken out of the document while that account is there.
 *
 * What goes on by itself is only what the page's own person pressed (`pressNow`). The request goes out with the session of whoever signs in, so
 * what somebody else pressed on their page would be done as them, under their account.
 *
 * An account that signs in only with Google leaves the page for it in the same tab, and lib/signInTrip.ts puts the page back.
 *
 * Only a press asks. Nothing here is kept outside this page's memory.
 */

/**
 * How the asking ended: signed in with the page's own account, and the request may go; signed in, but the person presses again (too long
 * after the press, it was not theirs, or the page's account is not known); not signed in (the person closed the dialog, or left the page);
 * the dialog could not be shown, so whoever asked says the refusal in its own words; or somebody else had pressed what is only confirmed next,
 * and the page's own person is here already: they pressed nothing, so no dialog opened, and whoever asked ends without a word.
 */
export type SignInAnswer = "GO_ON" | "PRESS_AGAIN" | "CLOSED" | "CANNOT_ASK" | "NOT_THEIRS";

/** What goes on after the sign-in, for the dialog's last sentence (`v4.signInAgain.after.*`); CONFIRM: what the person confirms once more. */
export type SignInPurpose = "VERSION" | "START" | "DIG" | "CONFIRM" | "REQUEST";

/** The dialog: sign in; another account is signed in; signed in, but the request does not go by itself. */
export type SignInAgainStep = "SIGNED_OUT" | "OTHER_ACCOUNT" | "PRESS_AGAIN";

export type SignInAgainView = Readonly<{
  step: SignInAgainStep;
  purpose: SignInPurpose;
  /** Whether what was pressed goes on by itself after the sign-in; false: the dialog does not say so, and the person presses again. */
  goesOn: boolean;
  /** Whether the page's account has a passkey: false only when the account itself said it has none. */
  mayHavePasskey: boolean;
  /** Whether it has a password, by its own word; null when it could not say. */
  password: boolean | null;
  /** The address it signs in with, read while it was signed in; null when not known. */
  email: string | null;
  /** Whether the page can be left for Google and put back as it is; `words`: what was pressed sends words of the page. Null: it cannot. */
  trip: Readonly<{ words: boolean }> | null;
  /** A sign-in page, where another account came back than the one whose page was left. */
  onSignInPage?: true;
  /** The control focus goes back to when the pressed one cannot take it. */
  returnFocus: Readonly<{ current: HTMLElement | null }> | undefined;
}>;

export type WhoIsSignedIn = "SAME" | "OTHER" | "NOBODY" | "SOMEBODY" | "UNKNOWN";
export type SignInAgainClient = Pick<ContractClient, "readSession"> & Partial<Pick<ContractClient, "authMethods" | "readAccountEmail">>;
/** What the part of the page that draws the dialog hands in (components/SignInAgainHost.tsx). */
export type SignInAgainHosting = Readonly<{
  client: SignInAgainClient;
  /** Calls `listener` when a sign-in or sign-out is announced, in this tab or another; returns the canceller. */
  onSignInChange: (listener: () => void) => () => void;
  /** Calls `look` once more after a while, or as the page is seen or the network is back; returns the canceller. */
  later: (look: () => void, tries: number) => () => void;
  /** Loads the page again for whoever is signed in now. */
  loadAnew: () => void;
}>;

/** Who is signed in on this browser, as the server says it; SOMEBODY when the page's own account is not known. */
export async function whoIsSignedIn(readSession: () => Promise<Pick<Session, "asker_id">>, pageAccount: string | null): Promise<WhoIsSignedIn> {
  if (holdsNoSession()) return "NOBODY";
  try {
    const { asker_id: account } = await readSession();
    if (pageAccount === null) return "SOMEBODY";
    return account === pageAccount ? "SAME" : "OTHER";
  } catch (failure) {
    return signInHasEnded(failure) ? "NOBODY" : "UNKNOWN";
  }
}

/**
 * Whose a press was, as far as the page can tell when it is made. `theirs`: the page's own person's, also when nobody is signed in any more; not
 * theirs; or null: the browser holds a session (`cookie`) the server has not named yet, and only its answer about that very session tells.
 */
export type Press = Readonly<{ atMs: number; cookie: string | null; theirs: boolean | null }>;

/** Whether the session held now is the page's own account's, by the server's word. */
const heldIsThePages = (): boolean => accountOfPage() !== null && !pageIsAnothers() && !pageIsInDoubt();

/** Whose the press made at this moment is. Taken before anything is sent or waited for: by the refusal somebody else may be signed in. */
export function pressNow(): Press {
  const cookie = heldSessionCookie();
  return { atMs: Date.now(), cookie, theirs: heldIsThePages() ? true : cookie === null || pageIsAnothers() ? false : null };
}

/** The same press, with what the server has said since of the session it was made with. */
const pressToldSince = (press: Press): Press => (press.theirs === null && press.cookie === heldSessionCookie() && heldIsThePages() ? { ...press, theirs: true } : press);

/**
 * `account`: the page's own when the person pressed; null: not known, and then nothing goes by itself, whoever signs in. `presses`: all that this
 * asking answers. `goesOn`: whether every one of them is the page's own person's; null until the server was first asked who is signed in, and
 * settled then, before the dialog says what follows the sign-in.
 */
type Asked = SignInTripAsk & Readonly<{ promise: Promise<SignInAnswer>; returnFocus: SignInAgainView["returnFocus"]; answer: (how: SignInAnswer) => void }>
  & { presses: readonly Press[]; goesOn: boolean | null };

let hosting: SignInAgainHosting | null = null;
/** One more on every page opened, so that an answer for the page before says nothing. */
let opened = 0;
/** Who the server last named on a page whose own account is not known, and with which cookie. */
let somebody: Readonly<{ cookie: string | null; account: string }> | null = null;
/** The last account read, and what it said of how it signs in (null: not known). */
let ways: { account: string; passkey: boolean | null; password: boolean | null; email: string | null } | null = null;
let asked: Asked | null = null;
let view: SignInAgainView | null = null;
/** When the person last closed the dialog, or was told to press again: presses made before that are over too. */
let endedAtMs = Number.NEGATIVE_INFINITY;
/** When what was pressed last went on by itself after a sign-in in the dialog. */
let wentOnAtMs = Number.NEGATIVE_INFINITY;
/** A sign-in was made in the dialog, so the reminder that follows a sign-in is owed (lib/codesCardLater.ts). */
let signedInHere = false;
let stopReading: () => void = () => undefined;
let stopLooking: (() => void) | null = null;
let stopAsking: () => void = () => undefined;
let lookNow: () => void = () => undefined;
const listeners = new Set<() => void>();
/** The askings the person closed, or left with the page. */
const closed = new WeakSet<Asked>();

function show(next: SignInAgainView | null): void {
  view = next;
  for (const listener of [...listeners]) listener();
}

/** Whether the page's own account has a passkey; null: not known (yet). Whoever listens (`onSignInAgain`) is told when it is. */
export const pageAccountHasPasskey = (): boolean | null => (ways !== null && ways.account === accountOfPage() ? ways.passkey : null);

export const readSignInAgain = (): SignInAgainView | null => view;
export function onSignInAgain(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether a press made at `pressedAtMs` was already answered with "not now", so the next one in a line of requests does not ask again. */
export function signInWasDeclinedSince(pressedAtMs: number): boolean {
  return pressedAtMs <= endedAtMs;
}

/** Emailed codes are on or off only for an account with a password; without either sign of one, an API that says nothing of them leaves it open. */
function hasPassword({ available_step_up_methods: confirms, email_codes: codes }: AuthMethodsResponse): boolean | null {
  if (confirms.includes("password_totp") || codes === "on" || codes === "off") return true;
  return codes === undefined ? null : false;
}

/** Learns whose the page is, and what the dialog needs to know of that account; asked again by itself until the server has said. */
function readPage(tries = 0): void {
  const here = opened;
  const at = hosting;
  if (at === null || holdsNoSession()) return;
  const held = heldSessionCookie();
  void Promise.resolve().then(() => at.client.readSession()).then((session) => {
    if (opened !== here || hosting !== at || typeof session?.asker_id !== "string") return;
    if (heldSessionCookie() === held) sessionNamed(held, session.asker_id);
    const account = accountOfPage();
    if (account !== session.asker_id || ways?.account === account || at.client.authMethods === undefined) return;
    const known: NonNullable<typeof ways> = { account, passkey: null, password: null, email: null };
    ways = known;
    const { client } = at;
    // Asked while the person is signed in: once the sign-in has ended the account can no longer be asked.
    void client.authMethods!().then((methods) => {
      known.passkey = methods.methods.some((method) => method.type === "passkey");
      known.password = hasPassword(methods);
      for (const listener of [...listeners]) listener();
      if (known.password === false || client.readAccountEmail === undefined) return undefined;
      return client.readAccountEmail().then(({ email }) => { known.email = email; }, () => undefined);
    }, () => { if (ways === known) ways = null; });
  }).catch((failure: unknown) => {
    if (opened !== here || hosting !== at) return;
    if (signInHasEnded(failure)) sessionNamed(held, null);
    else if (pageOwnerIsOpen()) stopReading = at.later(() => { if (pageOwnerIsOpen()) readPage(tries + 1); }, tries);
  });
}

/**
 * The person moved to a page of the site: nothing pressed on the page before goes on. Both are one account's; when the browser is signed in
 * with another by now, the page is loaded anew, so that nothing of the first is left in it.
 */
export function signInAgainPageOpened(path: string): void {
  finish("CLOSED");
  opened += 1;
  stopReading();
  stopAsking();
  const here = opened;
  const at = hosting;
  if (at === null) return;
  void pageMustLoadAnew(path, async () => (await at.client.readSession()).asker_id).then((must) => {
    if (opened !== here || hosting !== at) return;
    if (must) {
      at.loadAnew();
      return;
    }
    askWhoseSignIn();
    if (accountOfPage() === null || ways?.account !== accountOfPage()) readPage();
  });
}

/** The part of every page that draws the dialog is there; without one nothing can ask, and a request fails as it would have. */
export function hostSignInAgain(using: SignInAgainHosting): () => void {
  hosting = using;
  // A page opened by nobody belongs to the person who then signs in on it.
  const stop = using.onSignInChange(() => { if (accountOfPage() === null) readPage(); });
  return () => {
    stop();
    if (hosting !== using) return;
    finish("CLOSED");
    opened += 1;
    stopReading();
    stopAsking();
    hosting = null;
    ways = null;
    endedAtMs = Number.NEGATIVE_INFINITY;
    wentOnAtMs = Number.NEGATIVE_INFINITY;
  };
}

/**
 * The dialog could not be fetched: whoever asked says the refusal as it would have without it. With another account signed in nothing can ask
 * whose the page is, and it must not stay on their screen: it is left to them, loaded anew, as "Close" would.
 */
export function signInAgainCannotShow(): void {
  if (view?.step === "OTHER_ACCOUNT" && hosting !== null) {
    const { loadAnew } = hosting;
    leaveToOtherAccount();
    loadAnew();
    return;
  }
  finish("CANNOT_ASK");
}

function finish(how: SignInAnswer): void {
  const waiting = asked;
  stopLooking?.();
  asked = null;
  if (view !== null) show(null);
  if (waiting === null) return;
  // Cancelled, or signed in meanwhile in another tab: nothing stays put aside.
  signInTripIsOff();
  if (how === "CLOSED") closed.add(waiting);
  if (how === "CLOSED" || how === "PRESS_AGAIN" || how === "NOT_THEIRS") endedAtMs = Date.now();
  if (how === "GO_ON") wentOnAtMs = Date.now();
  if (signedInHere && (how === "GO_ON" || how === "PRESS_AGAIN")) oweCodesCard();
  signedInHere = false;
  waiting.answer(how);
  signInDialogIsOver();
  askWhoseSignIn();
}

function showStep(step: SignInAgainStep): void {
  if (asked === null || view?.step === step) return;
  const known = ways !== null && ways.account === asked.account ? ways : null;
  show({ step, purpose: asked.purpose, goesOn: asked.goesOn === true, returnFocus: asked.returnFocus, mayHavePasskey: known?.passkey !== false, password: known?.password ?? null, email: known?.email ?? null,
    trip: step === "SIGNED_OUT" && asked.goesOn === true ? signInTripFor(asked) : null });
}

/** Settles whether what was pressed goes on by itself. Whose a press was and nobody could say by now is not taken for the page's own person's. */
function settle(asking: Asked): void {
  asking.goesOn = asking.presses.every((press) => pressToldSince(press).theirs === true);
}

/** One more press for an asking that is there already: one that is not the page's own person's keeps all of them from going by themselves. */
function joins(waiting: Asked, press: Press): void {
  waiting.presses = [...waiting.presses, pressToldSince(press)];
  if (waiting.goesOn !== true) return;
  settle(waiting);
  if (view !== null && !waiting.goesOn) show({ ...view, goesOn: false, trip: null });
}

/**
 * Whether a dialog that is not open yet would only speak to the page's own person of a wish that is not theirs, a Delete for example: they are
 * here, or, when that could not be read, another session came since every press.
 */
function speaksOfAnothersWish({ purpose, goesOn, presses }: Asked, who: WhoIsSignedIn): boolean {
  if (view !== null || purpose !== "CONFIRM" || goesOn !== false) return false;
  const held = heldSessionCookie();
  return who === "SAME" || (who === "UNKNOWN" && held !== null && presses.every((press) => press.cookie !== held));
}

/** Acts on who is signed in; false when that could not be read. */
function decide(who: WhoIsSignedIn): boolean {
  if (asked === null) return true;
  if (speaksOfAnothersWish(asked, who)) {
    if (who === "SAME") window.dispatchEvent(new Event("debateai:session-changed"));
    finish("NOT_THEIRS");
    return true;
  }
  if (who === "UNKNOWN") return false;
  // The top bar heard a sign-out made in the dialog, and hears of the way back only from here.
  if (who === "SAME" || who === "SOMEBODY") window.dispatchEvent(new Event("debateai:session-changed"));
  if (who === "SAME" && asked.goesOn === true && goesByItself(asked.pressedAtMs)) finish("GO_ON");
  else if (who === "SAME" || who === "SOMEBODY") {
    stopLooking?.();
    showStep("PRESS_AGAIN");
  } else {
    if (who === "OTHER") signedInHere = false;
    showStep(who === "OTHER" ? "OTHER_ACCOUNT" : "SIGNED_OUT");
  }
  return true;
}

const who = async (): Promise<WhoIsSignedIn> => {
  // The server has said it of this very session, so there is nothing to wait for.
  if (asked !== null && asked.account !== null && pageIsAnothers()) return "OTHER";
  const from = hosting?.client ?? contractClient;
  const held = heldSessionCookie();
  const now = await whoIsSignedIn(async () => {
    const session = await from.readSession();
    if (heldSessionCookie() === held) {
      sessionNamed(held, session.asker_id);
      somebody = { cookie: held, account: session.asker_id };
    }
    return session;
  }, asked?.account ?? null);
  return now === "UNKNOWN" && pageIsAnothers() ? "OTHER" : now;
};

/**
 * No dialog has the page, and the browser holds a sign-in the server has not named (its answer was lost, or the server was gone): it is asked
 * again by itself for as long as that is so, and a page of another account's than the one signed in is left to them, loaded anew.
 */
function askWhoseSignIn(tries = 0): void {
  stopAsking();
  const here = opened;
  const at = hosting;
  if (at === null || asked !== null || !pageIsInDoubt()) return;
  stopAsking = at.later(() => {
    const held = heldSessionCookie();
    void Promise.resolve().then(() => at.client.readSession()).then((session) => {
      if (heldSessionCookie() === held) sessionNamed(held, session.asker_id);
    }).catch(() => undefined).then(() => {
      if (opened !== here || hosting !== at || asked !== null) return;
      if (pageIsAnothers()) at.loadAnew();
      else askWhoseSignIn(tries + 1);
    });
  }, tries);
}

/**
 * While the dialog asks: who is signed in is read again when a sign-in or sign-out is announced (this tab or another) and when the person
 * comes back to this page; an answer that could not be had is asked for again by itself.
 */
function startLooking({ onSignInChange, later }: SignInAgainHosting): void {
  let over = false;
  let tries = 0;
  let stopRecheck: () => void = () => undefined;
  const look = (): void => {
    stopRecheck();
    void who().then((now) => {
      if (over || decide(now)) return;
      stopRecheck();
      stopRecheck = later(look, tries);
      tries += 1;
    });
  };
  const onVisible = (): void => { if (document.visibilityState === "visible") look(); };
  const stopHearing = onSignInChange(look);
  window.addEventListener("focus", look);
  document.addEventListener("visibilitychange", onVisible);
  lookNow = look;
  stopLooking = () => {
    over = true;
    stopLooking = null;
    lookNow = () => undefined;
    stopRecheck();
    stopHearing();
    window.removeEventListener("focus", look);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export type SignInAsk = Readonly<{
  pressedAtMs: number; purpose?: SignInPurpose; returnFocus?: SignInAgainView["returnFocus"];
  /** Whose the press was, taken with `pressNow` as it was made; without it, whoever is signed in as this is asked counts as having pressed. */
  press?: Press;
  /**
   * For a button that itself says it signs in: a sign-in made with that very press (the device's own check), before any dialog. Whatever came
   * of it, the server then says who is signed in, and the dialog opens only for what is left to do.
   */
  first?: () => Promise<unknown>;
  /** The request itself, where it names only what it is about, so that it can be sent after the page was left (lib/signInTrip.ts). */
  again?: SignInTripRequest;
}>;

/**
 * Asks for the sign-in, for a press made at `pressedAtMs`. GO_ON at once, with no dialog, when the page's own account already is signed in
 * (another tab signed in). Never rejects. Asked twice at once, it is one dialog, with the first press's time.
 */
export function askSignInAgain({ pressedAtMs, purpose = "REQUEST", returnFocus, first, again, press = pressNow() }: SignInAsk): Promise<SignInAnswer> {
  if (asked !== null) {
    joins(asked, press);
    return asked.promise;
  }
  const at = hosting;
  // A page with the sign-in form has the same fields by the same names, and may hold the browser's one open passkey request: no dialog over it.
  if (at === null || pageIsForSigningIn()) return Promise.resolve("CANNOT_ASK");
  if (signInWasDeclinedSince(pressedAtMs)) return Promise.resolve("CLOSED");
  let answer: (how: SignInAnswer) => void = () => undefined;
  const promise = new Promise<SignInAnswer>((resolve) => { answer = resolve; });
  stopAsking();
  asked = { account: accountOfPage(), promise, pressedAtMs, purpose, returnFocus, request: again ?? null, answer, presses: [pressToldSince(press)], goesOn: null };
  const mine = asked;
  signInDialogOpens();
  void (first === undefined ? who() : first().catch(() => undefined).then(who)).then((now) => {
    if (asked !== mine) return;
    settle(mine);
    startLooking(at);
    if (decide(now)) return;
    showStep("SIGNED_OUT");
    lookNow();
  });
  return promise;
}

/**
 * Sends `request`; when its sign-in has ended, asks, and sends it once more after the sign-in, never a third time. Only for a request made by
 * a press that the API refuses before its own work, and that holds nothing of the ended sign-in (a confirmation's grant belongs to its
 * session). Anything but a sign-in with the page's own account, after a press of theirs, fails with the refusal the first send got.
 *
 * With `ask.first` the page knows already that the sign-in is over, so nothing is sent before it is made: the request then goes once.
 */
export async function throughSignIn<T>(request: () => Promise<T>, ask: Omit<SignInAsk, "pressedAtMs" | "press"> = {}): Promise<T> {
  const pressedAtMs = Date.now();
  const press = pressNow();
  try {
    if (ask.first !== undefined) throw new ContractHttpError("SESSION_REQUIRED", 401, "The page's sign-in is over.");
    return await request();
  } catch (failure) {
    if (!signInHasEnded(failure)) throw failure;
    // The reminder after a sign-in waits for the request.
    const release = holdCodesCard();
    try {
      if (await askSignInAgain({ pressedAtMs, press, ...ask }) !== "GO_ON") throw failure;
      return await request();
    } finally {
      release();
    }
  }
}

/** Whether words put on the page may be kept in the account of whoever is signed in now: their session is still there, or they are the page's own person's. */
export const wordsAreTheirs = (press: Press): boolean => press.cookie === heldSessionCookie() || pressToldSince(press).theirs === true;

/**
 * Whether what waits since this press may still go. With another session than at the press, only what the page's own person pressed does: it
 * would go out as whoever is here now. Who pressed with nobody signed in cannot be told, so that goes on only after the dialog said it would.
 */
export const pressStillGoes = (press: Press): boolean => wordsAreTheirs(press) && (press.cookie !== null || heldSessionCookie() === null || press.atMs <= wentOnAtMs);

/**
 * The same, asked right before a request that waited (for its Undo, for questions still on their way). Otherwise false, once the dialog has said
 * that nothing was sent; asked again for the same press, it says no more.
 */
export function pressMayGo(press: Press, purpose: SignInPurpose, returnFocus?: SignInAgainView["returnFocus"]): true | Promise<false> {
  if (pressStillGoes(press)) return true;
  return askSignInAgain({ pressedAtMs: press.atMs, press: { ...press, theirs: press.cookie === null ? false : press.theirs }, purpose, returnFocus }).then(() => false as const);
}

/** Cancel, Escape, or "Close" once the person has to press again. With another account signed in the page is not this one's: see the dialog. */
export function closeSignInAgain(): void {
  // The page heard meanwhile that another account is signed in: it says so in place of closing over a page that is not theirs.
  if (asked !== null && asked.account !== null && pageIsAnothers()) {
    decide("OTHER");
    return;
  }
  // They read that somebody is signed in and that nothing was sent, on a page that cannot tell whose it is: what they press now is theirs.
  if (view?.step === "PRESS_AGAIN" && asked?.account === null && somebody !== null) pageTakenOver(somebody.cookie, somebody.account);
  finish(view?.step === "PRESS_AGAIN" ? "PRESS_AGAIN" : "CLOSED");
}

/**
 * The person leaves the page to the other account: what was pressed is over, and the page stays out of the document until it has loaded anew.
 * The dialog still has the page until then (lib/signInMoment.ts).
 */
export function leaveToOtherAccount(): void {
  const waiting = asked;
  stopLooking?.();
  asked = null;
  signedInHere = false;
  endedAtMs = Date.now();
  waiting?.answer("CLOSED");
}

/**
 * Leaves this page for `address`, where Google signs the person in, with everything of it put aside; false: it stays, as it could not be, or
 * what was pressed was not the page's own person's: nothing of that waits anywhere for their sign-in.
 */
export function leaveToSignIn(address: string, go?: (address: string) => void): boolean {
  return asked !== null && asked.goesOn === true && leaveOnSignInTrip(asked, address, go);
}

/** On a page that came back from that trip: the person is signed in, and what they pressed did not go by itself. */
export function sayPressAgain(): void {
  if (asked !== null || hosting === null) return;
  let answer: (how: SignInAnswer) => void = () => undefined;
  const promise = new Promise<SignInAnswer>((resolve) => { answer = resolve; });
  asked = { account: accountOfPage(), promise, pressedAtMs: Date.now(), purpose: "REQUEST", returnFocus: undefined, request: null, answer, presses: [], goesOn: false };
  signInDialogOpens();
  showStep("PRESS_AGAIN");
}

/**
 * After a sign-in on a sign-in page: goes back to the page that was left for it, and answers true. With another account than that page's the
 * dialog says so, over this page, and nothing of the one before is left; its two buttons lead on.
 */
export async function goBackToPageLeft(...given: Parameters<typeof signInTripBack>): Promise<boolean> {
  const how = await signInTripBack(...given);
  if (how !== "OTHER" || hosting === null) return how === "BACK";
  show({ step: "OTHER_ACCOUNT", purpose: "REQUEST", goesOn: false, returnFocus: undefined, mayHavePasskey: false, password: null, email: null, trip: null, onSignInPage: true });
  return true;
}

/** A sign-in was made in the dialog. Who it was is still the server's to say. */
export function signInMadeHere(): void {
  signedInHere = asked !== null;
}

/** For a sign-in that is being sent: whether the person closed the dialog it was typed in since. */
export function dialogOfNow(): Readonly<{ closed: () => boolean; returnFocus: SignInAgainView["returnFocus"] }> {
  const mine = asked;
  return { closed: () => mine !== null && closed.has(mine), returnFocus: mine?.returnFocus };
}

/**
 * Somebody is signed in although the person closed the dialog, and the site could not sign them out: the page says so, in the words for a
 * request that has to be pressed again. Null where no dialog can be drawn, or while one already asks: that one finds out who it is.
 */
export function sayStillSignedIn(returnFocus: SignInAgainView["returnFocus"]): Readonly<{ open: () => boolean; close: () => void }> | null {
  if (hosting === null || asked !== null || view !== null || pageIsForSigningIn()) return null;
  const mine: SignInAgainView = { step: "PRESS_AGAIN", purpose: "REQUEST", goesOn: false, returnFocus, mayHavePasskey: false, password: null, email: null, trip: null };
  show(mine);
  return { open: () => view === mine, close: () => { if (view === mine) show(null); } };
}

/** Reads now who is signed in: after a sign-in whose answer was lost. */
export function lookWhoIsSignedIn(): void {
  lookNow();
}
