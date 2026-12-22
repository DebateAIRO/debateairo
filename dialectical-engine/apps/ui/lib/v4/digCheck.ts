import {
  ContractHttpError, DigCheckVersionRequestSchema, type ContractClient, type DigCheckVersionRefused, type DigCheckVersionRequest, type OwnDigCheck,
  type PublicRefusalReason
} from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { signInHasEnded } from "../signInWindow.js";
import { DIG_SEND_GIVE_UP_MS } from "./digUndo.js";
import { refusalWhyKey, type RefusalWhyKey } from "./refusalWords.js";

/*
 * The one check on the person's own dig of a public debate (migration 0250), as the dig's page reads and answers it. When the check
 * refused the dig, it named the texts that cannot be public and offered one version of them: each text rewritten, or taken out where the
 * page can do without it, and the web pages it leaves out whole. The person may send that version as it is, or change any named text into
 * their own words, or take a text out where the server allows it. Own words are a full check and use one of three tries; the version as
 * offered is a small check and uses none. Everything here follows the server's own rules (apps/api/src/dig-check.ts and
 * packages/judgement submittedVersionOf): a named text left as offered is sent as nothing, so the server takes the offer's; own words equal
 * to the offer are the offer's; a removal the offer did not make is the person's.
 */

export type DigCheckProposal = NonNullable<OwnDigCheck["proposal"]>;
export type DigCheckNamedText = DigCheckProposal["texts"][number];
export type DigCheckGuard = NonNullable<DigCheckVersionRefused["guard"]>;

/** What the person chose for one named text: the check's version, their own words, or taking it out. */
export type DigCheckChoice = "OFFER" | "OWN" | "REMOVE";
/** One named text as the person has it on the page: the choice and the words in the own-words box (kept when they choose another way). */
export type DigCheckDraft = Readonly<{ choice: DigCheckChoice; own: string }>;
export type DigCheckDrafts = Readonly<Record<string, DigCheckDraft>>;

/** Whether the check offered something for this text: its own wording, or taking it out. */
export function hasOffer(text: DigCheckNamedText): boolean {
  return text.after !== null || text.remove_offered;
}

/**
 * The choices offered for a named text. With no tries of their own left, only the check's version. Taking a text out is the person's own
 * choice only where the page can do without it and the check did not already offer it (then it is the check's version).
 */
export function choicesFor(text: DigCheckNamedText, ownEditsLeft: number): readonly DigCheckChoice[] {
  const offer: readonly DigCheckChoice[] = hasOffer(text) ? ["OFFER"] : [];
  if (ownEditsLeft < 1) return offer;
  return [...offer, "OWN", ...(text.removable && !text.remove_offered ? ["REMOVE" as const] : [])];
}

/** The page's first drafts: each text as the check offered it; the own-words box starts from the check's wording, or the text as it was. */
export function firstDrafts(proposal: DigCheckProposal): DigCheckDrafts {
  return Object.freeze(Object.fromEntries(proposal.texts.map((text) => [text.pointer,
    Object.freeze({ choice: hasOffer(text) ? "OFFER" as const : "OWN" as const, own: text.after ?? text.before })])));
}

/**
 * The drafts as the page uses them for this read: with no tries of the person's own left (on any read, also one after a refusal that
 * said so), every text is the check's version, whatever was chosen before; what they typed is neither shown nor sent.
 */
export function draftsForRead(read: OwnDigCheck, drafts: DigCheckDrafts): DigCheckDrafts {
  if (read.own_edits_left > 0 || read.proposal === null) return drafts;
  return Object.freeze(Object.fromEntries(read.proposal.texts.map((text) => [text.pointer,
    Object.freeze({ choice: "OFFER" as const, own: drafts[text.pointer]?.own ?? text.after ?? text.before })])));
}

/** The draft of a text, or the check's version when the page has none for it. */
function draftOf(drafts: DigCheckDrafts, text: DigCheckNamedText): DigCheckDraft {
  return drafts[text.pointer] ?? { choice: hasOffer(text) ? "OFFER" : "OWN", own: text.after ?? text.before };
}

/**
 * Whether the version holds anything of the person's own, as the server counts it: own words that are not the check's wording, or a text
 * taken out that the check did not offer to take out. Such a version is a full check and uses a try; the check's version as it is uses none.
 */
export function holdsOwnWords(proposal: DigCheckProposal, drafts: DigCheckDrafts): boolean {
  return proposal.texts.some((text) => {
    const draft = draftOf(drafts, text);
    if (draft.choice === "OWN") return draft.own.trim() !== (text.after ?? "");
    return draft.choice === "REMOVE" && !text.remove_offered;
  });
}

/**
 * What the page refuses before sending, beside each text: own words left empty (the server would quietly take the check's version, or
 * refuse a text with none), or longer than that text may be. Empty: nothing to fix.
 */
export function draftProblems(proposal: DigCheckProposal, drafts: DigCheckDrafts): ReadonlyMap<string, "EMPTY_TEXT" | "TOO_LONG"> {
  const problems = new Map<string, "EMPTY_TEXT" | "TOO_LONG">();
  for (const text of proposal.texts) {
    const draft = draftOf(drafts, text);
    if (draft.choice !== "OWN") continue;
    const words = draft.own.trim();
    if (words.length === 0) problems.set(text.pointer, "EMPTY_TEXT");
    else if (words.length > text.max_chars) problems.set(text.pointer, "TOO_LONG");
  }
  return problems;
}

/** The round a version answers: the one after the newest refusal (the server's own rule), or after the read's round when it lists none. */
export function nextRound(read: OwnDigCheck): number {
  return (read.rounds.at(-1)?.round ?? read.round) + 1;
}

/**
 * The version as the server takes it: own words for each text the person wrote, each text they took out, and nothing for a text left as
 * the check offered it (the server then takes the check's version). Null when it would not pass the contract (too many words in all).
 */
export function versionRequestOf(read: OwnDigCheck, drafts: DigCheckDrafts): DigCheckVersionRequest | null {
  const proposal = read.proposal;
  if (proposal === null) return null;
  const used = draftsForRead(read, drafts);
  const texts: Array<{ pointer: string; text: string }> = [];
  const remove: string[] = [];
  for (const text of proposal.texts) {
    const draft = draftOf(used, text);
    if (draft.choice === "OWN") texts.push({ pointer: text.pointer, text: draft.own.trim() });
    else if (draft.choice === "REMOVE") remove.push(text.pointer);
  }
  const parsed = DigCheckVersionRequestSchema.safeParse({ round: nextRound(read), texts, ...(remove.length === 0 ? {} : { remove }) });
  return parsed.success ? parsed.data : null;
}

/**
 * The share of the month the press is expected to take, in basis points: the full check's for a version with the person's own words, the
 * small check's for the check's version as it is. Null when the server cannot say.
 */
export function pressBasisPoints(read: OwnDigCheck, ownWords: boolean): number | null {
  return (ownWords ? read.recheck_month_basis_points : read.offer_check_month_basis_points) ?? null;
}

/** The newest refusal's reason in the words every refusal on the site uses (lib/v4/refusalWords.ts); null when it names none. */
export function digCheckWhyKey(read: OwnDigCheck): RefusalWhyKey | null {
  const newest = read.rounds.at(-1);
  if (newest === undefined || newest.verdict !== "REFUSED" || newest.reason === null) return null;
  const reasons: Readonly<Record<NonNullable<typeof newest.reason>, PublicRefusalReason>> = {
    CONTENT: { grounds: ["CONTENT"], certainty: "REFUSED" },
    PERSONAL: { grounds: ["PERSONAL_DATA"], certainty: "REFUSED" },
    OFF_TOPIC: { grounds: ["OFF_TOPIC"], certainty: "REFUSED" },
    UNSURE: { grounds: [], certainty: "DOUBTED" }
  };
  return refusalWhyKey(reasons[newest.reason]);
}

/**
 * Whether the dig went public with no AI check: the server recorded that nothing new came into it (the person typed nothing of their own
 * and it read no web page), so its only round is NOTHING_NEW. A dig with no round yet, or with any round the check judged, is not one.
 */
export function wentPublicWithNoCheck(read: OwnDigCheck): boolean {
  return read.rounds.length > 0 && read.rounds.every((round) => round.verdict === "NOTHING_NEW");
}

/** Whether the newest round is a version the person sent (round 1 is the check after the dig ran). */
export function versionWasSent(read: OwnDigCheck): boolean {
  return read.round > 1 || read.rounds.some((round) => round.round > 1);
}

/** What reading the check gave: the read, nothing to show (not the person's dig on a public debate: 404), or a read that failed. */
export type DigCheckRead = Readonly<{ kind: "READ"; read: OwnDigCheck }> | Readonly<{ kind: "NONE" }> | Readonly<{ kind: "FAILED" }>;

/** GET /v1/runs/{id}/dig-check through the typed client. Never throws. */
export async function readDigCheck(runId: string, client: Pick<ContractClient, "readOwnDigCheck"> = contractClient): Promise<DigCheckRead> {
  try {
    return { kind: "READ", read: await Promise.resolve().then(() => client.readOwnDigCheck(runId)) };
  } catch (failure) {
    return failure instanceof ContractHttpError && failure.status === 404 ? { kind: "NONE" } : { kind: "FAILED" };
  }
}

/**
 * Why the server did not take a version, as the page says it (each has its own sentence). SIGNED_OUT and NOT_ACCEPTED are the route's
 * policy refusing before its handler runs (no session; a security check such as the request's CSRF pair): nothing was taken. TOO_MUCH: the
 * body passed what the route reads.
 */
export type DigCheckRefusal = "INVALID" | "NO_OWN_EDITS_LEFT" | "NO_PROPOSAL" | "ALREADY_SENT" | "NOT_SAVED" | "NOT_FOUND" | "TOO_MANY" | "SIGNED_OUT"
  | "NOT_ACCEPTED" | "TOO_MUCH" | "NOT_CONFIRMED";

export type DigCheckSent =
  /** Taken: its check starts now (CHECKING) or waits for room in the person's month (WAITING_FOR_ROOM). */
  | Readonly<{ kind: "ACCEPTED"; state: "CHECKING" | "WAITING_FOR_ROOM" }>
  /** A text of the person's own did not pass one of code's guards: which text and which guard. */
  | Readonly<{ kind: "TEXT_REFUSED"; pointer: string; guard: DigCheckGuard }>
  | Readonly<{ kind: "REFUSED"; why: DigCheckRefusal }>;

/** Each refusal code the POST answers with, to the page's reason (DIG_CHECK_VERSION_INVALID with no text named is INVALID). */
const REFUSAL_OF_CODE: Readonly<Record<string, DigCheckRefusal>> = Object.freeze({
  MALFORMED_REQUEST: "INVALID",
  DIG_CHECK_VERSION_INVALID: "INVALID",
  DIG_CHECK_NO_OWN_EDITS_LEFT: "NO_OWN_EDITS_LEFT",
  DIG_CHECK_NO_PROPOSAL: "NO_PROPOSAL",
  DIG_CHECK_VERSION_SENT: "ALREADY_SENT",
  DIG_CHECK_NOT_SEALED: "NOT_SAVED",
  RUN_NOT_FOUND: "NOT_FOUND",
  ADMISSION_RATE_LIMITED: "TOO_MANY"
});

/** How long a send may go unanswered before the page stops waiting for it: the dig send's own limit (lib/v4/digUndo.ts). */
export const DIG_CHECK_SEND_GIVE_UP_MS = DIG_SEND_GIVE_UP_MS;

/**
 * POST /v1/runs/{id}/dig-check once, through the typed client; every answer named. A lost answer, a server failure, any other refusal, and
 * no answer within `giveUpMs` are NOT_CONFIRMED: the page cannot tell whether the version was taken, so it reads the check again (an answer
 * that comes later is not waited for; the read shows whether it was taken). Never throws.
 */
export async function sendDigCheckVersion(runId: string, version: DigCheckVersionRequest,
  client: Pick<ContractClient, "sendDigCheckVersion"> = contractClient, giveUpMs: number = DIG_CHECK_SEND_GIVE_UP_MS): Promise<DigCheckSent> {
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"SLOW">((resolve) => { watchdog = setTimeout(() => resolve("SLOW"), giveUpMs); });
  const sent = Promise.resolve().then(() => client.sendDigCheckVersion(runId, version));
  // A late answer, once the page stopped waiting, is dropped here (never an unhandled refusal).
  sent.catch(() => undefined);
  try {
    const answer = await Promise.race([sent, slow]);
    if (answer === "SLOW") return { kind: "REFUSED", why: "NOT_CONFIRMED" };
    if ("state" in answer) return { kind: "ACCEPTED", state: answer.state };
    if (answer.pointer !== undefined && answer.guard !== undefined) return { kind: "TEXT_REFUSED", pointer: answer.pointer, guard: answer.guard };
    return { kind: "REFUSED", why: "INVALID" };
  } catch (failure) {
    if (!(failure instanceof ContractHttpError)) return { kind: "REFUSED", why: "NOT_CONFIRMED" };
    // The route's policy answers these before its handler runs, so nothing was taken whatever the code says.
    if (failure.status === 401 || signInHasEnded(failure)) return { kind: "REFUSED", why: "SIGNED_OUT" };
    if (failure.status === 403) return { kind: "REFUSED", why: "NOT_ACCEPTED" };
    if (failure.status === 413) return { kind: "REFUSED", why: "TOO_MUCH" };
    const known = failure.serverCode === null ? undefined : REFUSAL_OF_CODE[failure.serverCode];
    if (known !== undefined) return { kind: "REFUSED", why: known };
    if (failure.status === 404) return { kind: "REFUSED", why: "NOT_FOUND" };
    if (failure.status === 429) return { kind: "REFUSED", why: "TOO_MANY" };
    return { kind: "REFUSED", why: "NOT_CONFIRMED" };
  } finally {
    clearTimeout(watchdog);
  }
}
