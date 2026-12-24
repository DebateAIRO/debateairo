import type { PageRedraw } from "./pageRedraw.js";
import type { CardTaken } from "./severalDigs.js";
import { ContractHttpError, PublicDigRefusalCauseSchema, type OpenNow, type PublicDigRefusalCause } from "@debateai/contract";

/*
 * A dig on a public debate that cannot start because the page changed since it was drawn: the debate went from the page, the dig above, the
 * path or the card did, the open question is another one now, or someone is digging the card or has dug it. The server names the cause beside
 * the code its refusal always had (the contract's PUBLIC_DIG_REFUSAL_CAUSES); a server from before the causes names none, and the page then
 * says its general sentence. Such a refusal also makes the page read itself again, so what it says is what it shows; nobody is ever asked to
 * reload.
 */

/** The cause a refusal names, or null: another failure, or a server from before the causes. */
export function publicDigRefusalCauseOf(failure: unknown): PublicDigRefusalCause | null {
  if (!(failure instanceof ContractHttpError) || failure.serverCode === null) return null;
  // The client joins the answer's `error` and `message` as "CODE: message" (packages/contract/src/client.ts).
  const lead = `${failure.serverCode}: `;
  const cause = PublicDigRefusalCauseSchema.safeParse(failure.message.startsWith(lead) ? failure.message.slice(lead.length) : null);
  return cause.success ? cause.data : null;
}

const CAUSE_KEYS: Readonly<Record<PublicDigRefusalCause, string>> = Object.freeze({
  PUBLIC_DIG_UNDER_REVIEW: "v4.public.refusal.underReview",
  PUBLIC_DIG_NOT_PUBLIC: "v4.public.refusal.notPublic",
  PUBLIC_DIG_PARENT_GONE: "v4.public.refusal.digGone",
  PUBLIC_DIG_PLACE_GONE: "v4.public.refusal.placeGone",
  PUBLIC_DIG_QUESTION_CHANGED: "v4.public.refusal.questionChanged"
});

/** The sentence a cause is said in, the same on the public page and on the owner's own map. It says what is gone, never why. */
export function publicDigCauseKey(cause: PublicDigRefusalCause): string {
  return CAUSE_KEYS[cause];
}

/** What a refusal says of the page: it changed, and why the dig could not start (null: no cause named, or a card taken). */
export type DigPageChange = Readonly<{ cause: PublicDigRefusalCause | null }>;

/** Whether a brief written for the dig's place no longer fits it: another question is open there now. */
export function briefIsOfBefore(change: DigPageChange | undefined): boolean {
  return change?.cause === "PUBLIC_DIG_QUESTION_CHANGED";
}

const CARD_TAKEN: ReadonlyMap<string, CardTaken> = new Map([["PUBLIC_DIG_CARD_DIGGING", "DIGGING"], ["PUBLIC_DIG_CARD_DUG", "DUG"]]);

/** Whether the refusal says that another dig already took the card, and how; null for any other failure. */
export function cardTakenOf(failure: unknown): CardTaken | null {
  if (!(failure instanceof ContractHttpError) || failure.status !== 409) return null;
  return CARD_TAKEN.get(failure.serverCode ?? "") ?? null;
}

/** Of a dig of several linked cards, the place of the one another dig took; null when the refusal names none. */
export function takenCardOf(failure: unknown): string | null {
  return cardTakenOf(failure) === null ? null : (failure as ContractHttpError).takenCard;
}

/**
 * Whether the refusal means the page on screen is out of date. On a public page a refusal that names no cause (an older server's 404 or
 * "needs a path") counts too: the page only offers what it shows, so something it shows is gone. On the owner's own map those two say
 * nothing sure (a 404 may be a private dig's, and several cards picked together need a path however fresh the map is).
 */
export function digPageChangeOf(failure: unknown, where: "MAP" | "PUBLIC"): DigPageChange | null {
  if (!(failure instanceof ContractHttpError)) return null;
  const cause = publicDigRefusalCauseOf(failure);
  if (cause !== null) return Object.freeze({ cause });
  const taken = cardTakenOf(failure) !== null;
  const gone = where === "PUBLIC" && (failure.status === 404 || (failure.status === 400 && failure.serverCode === "PUBLIC_DIG_NEEDS_A_PATH"));
  return taken || gone ? Object.freeze({ cause: null }) : null;
}

/** The places of the narrower points a read says are open now. */
export function openPlacesOf(openNow: OpenNow | null | undefined): readonly string[] {
  return (openNow ?? []).flatMap((item) => (item.kind === "STILL_OPEN" && item.place !== undefined ? [item.place] : []));
}

/**
 * The longer sentence of a cause, which also says what the page shows now; null: the cause's own sentence stands alone. Only once the page was
 * read again and shows it (never while the new version is held), and for a changed question only while the page shows an open one at the place the dig named (`places`): it may have
 * been settled, and then there is no new one.
 */
export function redrawnDigCauseKey(change: DigPageChange, read: PageRedraw, places: readonly string[]): string | null {
  if (read.kind !== "DRAWN" && read.kind !== "SAME") return null;
  if (change.cause === "PUBLIC_DIG_PLACE_GONE") return "v4.public.refusal.placeGoneRedrawn";
  return change.cause === "PUBLIC_DIG_QUESTION_CHANGED" && places.some((place) => read.openPlaces.includes(place)) ? "v4.public.refusal.questionChangedRedrawn" : null;
}

/** The page reads itself again for at most this long before the reason is said on the page as it stands. */
export const DIG_REDRAW_WAIT_MS = 10_000;

/** `read`, but never longer than DIG_REDRAW_WAIT_MS (then it counts as failed). */
export function boundedRead<T>(read: Promise<T>, waitMs = DIG_REDRAW_WAIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([read, new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("PAGE_READ_TOO_SLOW")), waitMs);
  })]).finally(() => clearTimeout(timer));
}
