import { createContext, useContext, useEffect, useState } from "react";
import {
  ContractHttpError, PRIVATE_COPY_START_REFUSALS, publicAddedPathPlaceOf, publicAddedPathRefOf, type AskParent, type ContractClient, type PrivateCopyDebate,
  type PrivateCopyDeleteAnswer, type PrivateCopyDigState, type PrivateCopyList, type PrivateCopyPage, type PrivateCopyRetryAnswer, type PublicDebate, type PublicDigParent
} from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { throughSignIn } from "../signInAgain.js";
import { signInHasEnded } from "../signInEnded.js";
import { formatDate } from "../i18n/translate.js";
import { RUN_FAILURE_CODES, RUN_FAILURE_FULL_CODES, runFailureKind, type RunFailureKind } from "../v3/runFailure.js";
import { isOneCompanyAtPickup } from "./oneCompany.js";
import { same } from "./same.js";
import { useOwnListNews } from "./useOwnListNews.js";

/*
 * A person's private copy of a public debate, as the pages read and press it. A dig kept private changes nothing on the public page: it
 * lands on the person's own copy of that debate, which nobody else sees. The copy is shown with the same view as any public debate, its
 * digs where digs show, and marked once, at the top. Every read here is the signed-in person's own, made in the browser (never in the page
 * the server draws, so nothing of it can be kept by a cache; the one exception is whether the reader has a copy, which the public page's
 * own server read tells them in a page no cache keeps), and every read that fails or is not there reads as "nothing": while the site
 * does not offer private copies the server answers 404 to all of them, and the pages then show nothing of the feature at all.
 */

/** The address of the person's private copy of a public debate. */
export function privateCopyHref(publicRef: string): string {
  return `/public/debate/${encodeURIComponent(publicRef)}/private-copy`;
}

/**
 * What the offer read (GET /v1/account/private-copy-offer) answered: ANSWERED with the server's `offered` (the route is there, so the site
 * offers private copies; `offered` says whether this person may keep a new dig private), ABSENT for a 404 or any failure (nothing more of
 * the feature is read for the life of the page). Never throws.
 */
export type PrivateCopyOfferRead = Readonly<{ kind: "ANSWERED"; offered: boolean }> | Readonly<{ kind: "ABSENT" }>;

export async function readPrivateCopyOffer(client: Pick<ContractClient, "readPrivateCopyOffer"> = contractClient): Promise<PrivateCopyOfferRead> {
  try {
    return { kind: "ANSWERED", offered: (await Promise.resolve().then(() => client.readPrivateCopyOffer())).offered === true };
  } catch {
    return { kind: "ABSENT" };
  }
}

/**
 * The offer, read once for this page: only while the website's own switch is on (`on`) and the person is signed in; null until it
 * answers (and while nothing is read). Nothing is kept beyond the page.
 */
export function usePrivateCopyOfferRead(on: boolean, signedIn: boolean | null,
  client: Pick<ContractClient, "readPrivateCopyOffer"> = contractClient): PrivateCopyOfferRead | null {
  const [read, setRead] = useState<PrivateCopyOfferRead | null>(null);
  useEffect(() => {
    if (!on || signedIn !== true) {
      // The next person signed in is not shown what was read for this one.
      setRead(null);
      return undefined;
    }
    let active = true;
    void readPrivateCopyOffer(client).then((answer) => { if (active) setRead(answer); });
    return () => { active = false; };
  }, [on, signedIn, client]);
  return on && signedIn === true ? read : null;
}

/** What reading the person's copy gave: their page of it, nothing kept private there (404), not signed in (401), or a read that failed. */
export type PrivateCopyRead =
  | Readonly<{ kind: "READ"; page: PrivateCopyPage }>
  | Readonly<{ kind: "NONE" }>
  | Readonly<{ kind: "SIGNED_OUT" }>
  | Readonly<{ kind: "FAILED" }>;

/** GET /v1/account/private-copies/{id} through the typed client. Never throws. */
export async function readPrivateCopyPage(publicRef: string, client: Pick<ContractClient, "readPrivateCopy"> = contractClient): Promise<PrivateCopyRead> {
  try {
    return { kind: "READ", page: await Promise.resolve().then(() => client.readPrivateCopy(publicRef)) };
  } catch (failure) {
    if (failure instanceof ContractHttpError && failure.status === 404) return { kind: "NONE" };
    if (failure instanceof ContractHttpError && failure.status === 401) return { kind: "SIGNED_OUT" };
    return { kind: "FAILED" };
  }
}

/** What reading the copy as a debate gave: the debate, closed while its public debate is under review (409), not there (404), or failed. */
export type PrivateCopyDebateRead =
  | Readonly<{ kind: "READ"; read: PrivateCopyDebate }>
  | Readonly<{ kind: "UNDER_REVIEW" }>
  | Readonly<{ kind: "NONE" }>
  | Readonly<{ kind: "FAILED" }>;

/** GET /v1/account/private-copies/{id}/debate through the typed client. Never throws. */
export async function readPrivateCopyDebate(publicRef: string, client: Pick<ContractClient, "readPrivateCopyDebate"> = contractClient):
  Promise<PrivateCopyDebateRead> {
  try {
    return { kind: "READ", read: await Promise.resolve().then(() => client.readPrivateCopyDebate(publicRef)) };
  } catch (failure) {
    if (failure instanceof ContractHttpError && failure.status === 409 && failure.serverCode === "PRIVATE_COPY_UNDER_REVIEW") return { kind: "UNDER_REVIEW" };
    if (failure instanceof ContractHttpError && failure.status === 404) return { kind: "NONE" };
    return { kind: "FAILED" };
  }
}

/**
 * Whether the signed-in person keeps something private on this public debate (their own read answered): the public page's one quiet line
 * to it. Read only once the offer route answered (`offer` ANSWERED, whatever it said: a person whose plan ended still has their copy);
 * false for a visitor, while it is read, after an ABSENT offer, and for any read that does not answer with their copy. `round`: read again
 * each time it changes (a dig kept private was started from the page).
 */
export function useHasPrivateCopy(publicRef: string, offer: PrivateCopyOfferRead | null, round = 0,
  client: Pick<ContractClient, "readPrivateCopy"> = contractClient): boolean {
  const answered = offer?.kind === "ANSWERED";
  const [has, setHas] = useState<Readonly<{ publicRef: string; has: boolean }> | null>(null);
  useEffect(() => {
    if (!answered) {
      setHas(null);
      return undefined;
    }
    let active = true;
    void readPrivateCopyPage(publicRef, client).then((read) => { if (active) setHas({ publicRef, has: read.kind === "READ" }); });
    return () => { active = false; };
  }, [publicRef, answered, round, client]);
  return answered && has !== null && has.publicRef === publicRef && has.has;
}

/**
 * What reading the person's list of private copies gave: the list, nothing (404: the API does not offer them; 401: the session ended, so
 * nothing of them is shown), or a read that failed.
 */
export type PrivateCopyListRead = Readonly<{ kind: "READ"; list: PrivateCopyList }> | Readonly<{ kind: "ABSENT" }> | Readonly<{ kind: "FAILED" }>;

/** GET /v1/account/private-copies through the typed client. Never throws. */
export async function readPrivateCopyList(client: Pick<ContractClient, "readPrivateCopies"> = contractClient): Promise<PrivateCopyListRead> {
  try {
    return { kind: "READ", list: await Promise.resolve().then(() => client.readPrivateCopies()) };
  } catch (failure) {
    return failure instanceof ContractHttpError && (failure.status === 404 || failure.status === 401) ? { kind: "ABSENT" } : { kind: "FAILED" };
  }
}

/**
 * The person's list of private copies for "My questions": read once (and again on `retry`, and by itself after a change made elsewhere) only
 * while the website's switch is on (`on`); null while it is read and while nothing is read.
 */
export function usePrivateCopyList(on: boolean, client: Pick<ContractClient, "readPrivateCopies"> = contractClient):
  Readonly<{ read: PrivateCopyListRead | null; retry: () => void }> {
  const [read, setRead] = useState<PrivateCopyListRead | null>(null);
  const [round, setRound] = useState(0);
  const { sent, stands } = useOwnListNews<PrivateCopyListRead>({
    on,
    read: async () => {
      const answer = await readPrivateCopyList(client);
      // What is shown stays, and the read is tried again.
      if (answer.kind === "FAILED") throw new Error("PRIVATE_COPIES_NOT_READ");
      return answer;
    },
    same: (next) => same(read, next),
    draw: setRead
  });
  useEffect(() => {
    if (!on) return undefined;
    let active = true;
    const mine = sent();
    void readPrivateCopyList(client).then((answer) => { if (active && stands(mine)) setRead(answer); });
    return () => { active = false; };
  }, [on, client, round, sent, stands]);
  return { read: on ? read : null, retry: () => { setRead(null); setRound((at) => at + 1); } };
}

/** The catalogue key of the sentence for a Start refused while keeping a dig private (each code has its own); null for any other failure. */
export function privateCopyRefusalKey(failure: unknown): string | null {
  if (!(failure instanceof ContractHttpError) || failure.serverCode === null) return null;
  return (PRIVATE_COPY_START_REFUSALS as readonly string[]).includes(failure.serverCode) ? `v4.privateCopy.refused.${failure.serverCode}` : null;
}

/** A public page's dig with the box "Keep this dig private" ticked: the same dig, asked to go on the person's copy. */
export function keptPrivate(parent: PublicDigParent): PublicDigParent {
  return { ...parent, keep_private: true };
}

/**
 * What a dig started inside the person's copy sends, never a public dig. Under a place one of their own private digs found (the place's dig
 * is one of theirs on the copy): a dig of that dig's own debate, at the same places, which the server always keeps private. On any other
 * place of the copy (the public debate's own paths, cards and points, and what public digs found): the public page's dig asked to be kept
 * private. A place whose dig cannot be told is sent as kept private too, which the server refuses rather than make public.
 */
export function copyDigParent(parent: PublicDigParent, runOfDigRef: (digRef: string) => string | null): PublicDigParent | AskParent {
  const run = parent.dig_ref === undefined ? null : runOfDigRef(parent.dig_ref);
  if (run === null) return keptPrivate(parent);
  return { parent_run_id: run, places: parent.places, mode: parent.mode, ...(parent.picks === undefined ? {} : { picks: parent.picks }) };
}

/** The run of the person's own private dig whose rewrite this reference names on their copy, from their page of it; null when none. */
export function runOfDigRefIn(page: PrivateCopyPage | null): (digRef: string) => string | null {
  const runs = new Map((page?.digs ?? []).flatMap((dig) => (dig.dig_ref === undefined ? [] : [[dig.dig_ref.toLowerCase(), dig.run_ref] as const])));
  return (digRef) => runs.get(digRef.toLowerCase()) ?? null;
}

/** One place a dig box stands for on the page: the dig whose path it is (null: the debate's own), and its path, card or point. */
export type CopyPlace = Readonly<{ ref: string; digRef: string | null; card?: Readonly<{ place: string }>; point?: unknown }>;

/**
 * Whether a dig of the copy was dug at this place: the same dig above it, and the same path (a card's dig lands on the path it adds). A
 * point's dig lands on its path, so it is shown at the path's own box, not at the point's.
 */
export function digIsAt(dig: PrivateCopyDigState, place: CopyPlace): boolean {
  if (dig.position_ref === undefined || dig.under_ref === undefined || (dig.under_ref ?? null) !== place.digRef) return false;
  if (place.point !== undefined) return false;
  if (place.card !== undefined) return publicAddedPathRefOf(place.card.place) === dig.position_ref;
  return place.ref === dig.position_ref;
}

/**
 * Where a dig's state is drawn on the copy's view. EXACT: in the dig box of the place it was dug on (`digIsAt`), which the view draws.
 * PATH: its place cannot be matched to a drawn box (no `under_ref`, a dig above it the view does not draw, or a card whose path the view
 * draws without a box), so it shows in the box of the debate's own path its place hangs under. ROOT: not even that, so at the question's
 * panel.
 */
export type CopyDigHome = Readonly<{ kind: "EXACT" }> | Readonly<{ kind: "PATH"; ref: string }> | Readonly<{ kind: "ROOT" }>;

/** Each dig's home on the copy's view, from its place and the debate as the copy reads it. */
export function copyDigHomes(digs: readonly PrivateCopyDigState[], debate: PublicDebate | null): ReadonlyMap<string, CopyDigHome> {
  const own = new Set((debate?.story_short?.paths ?? []).map((path) => path.position_ref));
  const contributions = debate?.contributions ?? [];
  const byRef = new Map(contributions.flatMap((one) => (one.update_ref === undefined ? [] : [[one.update_ref.toLowerCase(), one] as const])));
  const topOf = (one: (typeof contributions)[number], depth = 0): string | null => {
    if (one.on_ref === null || one.on_ref === undefined) return one.position_ref;
    const above = byRef.get(one.on_ref.toLowerCase());
    return above === undefined || depth > 20 ? null : topOf(above, depth + 1);
  };
  // Every place the view draws, by the debate's own path it hangs under.
  const top = new Map<string, string>();
  for (const one of contributions) {
    const at = topOf(one);
    if (at === null) continue;
    if (!top.has(one.position_ref)) top.set(one.position_ref, at);
    for (const found of one.dig_paths ?? []) if (!top.has(found.position_ref)) top.set(found.position_ref, at);
  }
  const homes = new Map<string, CopyDigHome>();
  for (const dig of digs) {
    const place = dig.position_ref;
    const card = place === undefined ? null : publicAddedPathPlaceOf(place);
    const drawn = place !== undefined && dig.under_ref !== undefined && (dig.under_ref === null
      // A card's dig shows at the card while the path it adds is not on the view (then the card leads to that path, which has no box).
      ? (card !== null ? !top.has(place) : own.has(place))
      : (byRef.get(dig.under_ref.toLowerCase())?.dig_paths ?? []).some((found) => found.position_ref === place));
    if (drawn) { homes.set(dig.run_ref, { kind: "EXACT" }); continue; }
    const path = place === undefined ? undefined : own.has(place) ? place : top.get(place);
    homes.set(dig.run_ref, path !== undefined && own.has(path) ? { kind: "PATH", ref: path } : { kind: "ROOT" });
  }
  return homes;
}

/** Whether a dig's state is drawn in this dig box, by its home. */
export function digShowsAt(dig: PrivateCopyDigState, home: CopyDigHome | undefined, place: CopyPlace): boolean {
  if (home === undefined || home.kind === "ROOT") return false;
  if (home.kind === "EXACT") return digIsAt(dig, place);
  return place.digRef === null && place.card === undefined && place.point === undefined && place.ref === home.ref;
}

/** Digs on the copy that did not finish (nothing, or only part, of them is on the copy). */
export function unfinishedDigs(page: PrivateCopyPage): number {
  return page.digs.filter((dig) => dig.state === "PARTLY" || dig.state === "NOT_WRITTEN").length;
}

/** The dig box open at `place` (its `data-public-dig-place`), or null. */
export function digBoxAt(place: string, root: ParentNode = document): Element | null {
  return [...root.querySelectorAll("[data-public-dig]")].find((box) => box.getAttribute("data-public-dig-place") === place) ?? null;
}

/**
 * Whether the person is typing in another dig box than the one a dig was sent from (`origin`, the box's `data-public-dig-place`): a box on
 * the page with words in one of its own-words fields (`data-own-words`). Then a dig kept private does not take them away to the copy's page.
 */
export function typingInAnotherDigBox(origin: string, root: ParentNode = document): boolean {
  // Only the person's own-words fields count (they start empty): a field the page fills in itself, such as the brief's question, never does.
  return [...root.querySelectorAll<HTMLElement>("[data-public-dig]")].some((box) => box.getAttribute("data-public-dig-place") !== origin
    && [...box.querySelectorAll<HTMLTextAreaElement>("textarea[data-own-words]")].some((field) => field.value.trim() !== ""));
}

/**
 * The codes a dig of the copy can end with that say something of the dig itself, by the reason group whose sentence the site already shows
 * for a dig that did not finish (`v4.digFailed.reason.*`): its own debate gave nothing to write (it stopped partway).
 */
const COPY_END_GROUPS: Readonly<Record<string, RunFailureKind>> = Object.freeze({ HELD_COPY_DIG_INPUT_EMPTY: "STOPPED", PATH_REWRITE_INPUT_EMPTY: "STOPPED" });

/**
 * The ends the public debate itself caused, each with its own sentence: HELD_COPY_PAGE_REVIEWED, a review changed the page while the dig
 * waited; HELD_COPY_PAGE_CLOSED, the dig stopped while the page was closed (seen once it is open again). Where Try again is offered the
 * sentence says to press it; elsewhere its first sentence alone.
 */
const PAGE_ENDS: Readonly<Record<string, string>> = Object.freeze({
  HELD_COPY_PAGE_REVIEWED: "v4.privateCopy.end.PAGE_REVIEWED", HELD_COPY_PAGE_CLOSED: "v4.privateCopy.end.PAGE_CLOSED"
});

/** The sentence of an end the public debate caused (PAGE_ENDS), or null for any other end. */
export function privateCopyPageEndKey(code: string | undefined, canRetry: boolean): string | null {
  if (code === undefined || !Object.hasOwn(PAGE_ENDS, code)) return null;
  return canRetry ? PAGE_ENDS[code]! : `${PAGE_ENDS[code]!}_FINAL`;
}

/**
 * The catalogue key of the plain reason for a dig of the copy that did not finish, from its end code; never the code. A code of the dig's
 * own debate the site already names (lib/v3/runFailure.ts) gets that group's dig sentence; every other code, the copy's own problems (what
 * the dig read could not be kept or read, its rewrite, a path above or the main answer could not be written, the dig waited too long, it
 * was taken up again by a new release) and an unknown or absent code, gets the one sentence that a problem on our side kept it off the copy
 * and nothing written is lost.
 */
export function privateCopyEndReasonKey(code: string | undefined, canRetry = true): string {
  const pageEnd = privateCopyPageEndKey(code, canRetry);
  if (pageEnd !== null) return pageEnd;
  if (code !== undefined) {
    // A dig stopped just before it started because only one company's AIs could be reached: its own sentence.
    if (isOneCompanyAtPickup(code)) return "v4.digFailed.reason.oneCompanyAtPickup";
    if (Object.hasOwn(COPY_END_GROUPS, code)) return `v4.digFailed.reason.${COPY_END_GROUPS[code]!}`;
    const unwrapped = code.startsWith("RUNNER_EXECUTION_FAILED:") ? code.slice("RUNNER_EXECUTION_FAILED:".length) : code;
    if (Object.hasOwn(RUN_FAILURE_FULL_CODES, unwrapped) || Object.hasOwn(RUN_FAILURE_CODES, unwrapped.split(":", 1)[0]!)) {
      return `v4.digFailed.reason.${runFailureKind(code)}`;
    }
  }
  return "v4.privateCopy.notWritten";
}

/** The digs that have something to say where they show: still running, or not finished. A written dig shows as its changes. */
export function digNeedsAWord(dig: PrivateCopyDigState): boolean {
  return dig.state !== "WRITTEN";
}

/**
 * What a press of Try again came to: the server's answer, NOT_FOUND when nothing of the copy (or that dig) is there any more (deleted
 * elsewhere), UNAVAILABLE when the server could not get the dig ready just now (503 PRIVATE_COPY_UNAVAILABLE: nothing re-opened, nothing
 * used up), or FAILED for a press whose outcome is not known.
 */
export type CopyRetried = PrivateCopyRetryAnswer["state"] | "NOT_FOUND" | "UNAVAILABLE" | "FAILED";

/** POST …/digs/{run}/retry once. Never throws. */
export async function retryPrivateCopyDig(publicRef: string, runId: string, client: Pick<ContractClient, "retryPrivateCopyDig"> = contractClient):
  Promise<CopyRetried> {
  try {
    return (await throughSignIn(async () => client.retryPrivateCopyDig(publicRef, runId),
      { again: { call: "retryPrivateCopyDig", args: [publicRef, runId] } })).state;
  } catch (failure) {
    if (failure instanceof ContractHttpError && failure.status === 404) return "NOT_FOUND";
    if (failure instanceof ContractHttpError && failure.status === 503 && failure.serverCode === "PRIVATE_COPY_UNAVAILABLE") return "UNAVAILABLE";
    return "FAILED";
  }
}

/**
 * A calendar day as the server sends it (YYYY-MM-DD: the day a closed copy is deleted), in the person's language as the copy's own dates
 * are (day, month, year), never moved to the day before or after by a time zone.
 */
export function calendarDay(locale: string, day: string): string {
  return formatDate(locale, `${day}T12:00:00.000Z`, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** What the copy's Delete came to: the server's answer, a sign-in that ended (nothing was deleted), or a send whose outcome is not known. */
export type CopyDeleted = PrivateCopyDeleteAnswer["state"] | "UNCONFIRMED" | "NOT_ACCEPTED" | "SIGNED_OUT";

/** DELETE /v1/account/private-copies/{id} once with the confirmation. Never throws. */
export async function deletePrivateCopy(publicRef: string, grant: string, client: Pick<ContractClient, "deletePrivateCopy"> = contractClient):
  Promise<CopyDeleted> {
  try {
    return (await Promise.resolve().then(() => client.deletePrivateCopy(publicRef, grant))).state;
  } catch (failure) {
    // A session or permission refusal is said by the route's policy before its handler runs: nothing was deleted.
    if (signInHasEnded(failure)) return "SIGNED_OUT";
    if (failure instanceof ContractHttpError && (failure.status === 401 || failure.status === 403)) return "NOT_ACCEPTED";
    // Every 409 of the route says nothing was deleted; one this page does not know yet (a newer server's) is said as the general one.
    if (failure instanceof ContractHttpError && failure.status === 409) return "NOT_CONFIRMED";
    return "UNCONFIRMED";
  }
}

/**
 * The page is the person's private copy: what a dig box on it needs. `open`: digs may start (the copy is open). `digs`: its digs' states and
 * places; `homes`: where each is drawn. `runOfDigRef`: the run of their private dig behind a place's dig reference. `retry`: Try again on a dig. `onStarted`: a dig was
 * started from a box on it (the page reads the copy again).
 */
export type PrivateCopyLane = Readonly<{
  publicRef: string;
  open: boolean;
  digs: readonly PrivateCopyDigState[];
  /** Where each dig's state is drawn (copyDigHomes). */
  homes: ReadonlyMap<string, CopyDigHome>;
  /** The references of the copy's own rows (its private digs' rewrites and the paths above they changed), lower case: named as the person's. */
  ownRefs: ReadonlySet<string>;
  runOfDigRef: (digRef: string) => string | null;
  retry: (runId: string) => Promise<CopyRetried>;
  onStarted: () => void | Promise<void>;
}>;

const PrivateCopyContext = createContext<PrivateCopyLane | null>(null);

/** Held around a debate's view only on the person's private copy of it. */
export const PrivateCopyProvider = PrivateCopyContext.Provider;

/** The private copy this view is, or null on any other page (the public page itself, a publication review). */
export function usePrivateCopyLane(): PrivateCopyLane | null {
  return useContext(PrivateCopyContext);
}

/** Whether a contribution's reference is one of the person's own private digs' rows on the copy this view is (never on any other page). */
export function useIsOwnPrivateRow(): (ref: string | null | undefined) => boolean {
  const own = usePrivateCopyLane()?.ownRefs ?? null;
  return (ref) => own !== null && typeof ref === "string" && own.has(ref.toLowerCase());
}
