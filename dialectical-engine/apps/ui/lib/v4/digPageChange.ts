import { ContractHttpError, PublicDigRefusalCauseSchema, type PublicDigRefusalCause } from "@debateai/contract";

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

const CARD_TAKEN = ["PUBLIC_DIG_CARD_DIGGING", "PUBLIC_DIG_CARD_DUG"];

/**
 * Whether the refusal means the page on screen is out of date. On a public page a refusal that names no cause (an older server's 404 or
 * "needs a path") counts too: the page only offers what it shows, so something it shows is gone. On the owner's own map those two say
 * nothing sure (a 404 may be a private dig's, and several cards picked together need a path however fresh the map is).
 */
export function digPageChangeOf(failure: unknown, where: "MAP" | "PUBLIC"): DigPageChange | null {
  if (!(failure instanceof ContractHttpError)) return null;
  const cause = publicDigRefusalCauseOf(failure);
  if (cause !== null) return Object.freeze({ cause });
  const taken = failure.status === 409 && CARD_TAKEN.includes(failure.serverCode ?? "");
  const gone = where === "PUBLIC" && (failure.status === 404 || (failure.status === 400 && failure.serverCode === "PUBLIC_DIG_NEEDS_A_PATH"));
  return taken || gone ? Object.freeze({ cause: null }) : null;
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
