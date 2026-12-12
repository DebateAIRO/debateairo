import { createContext, useContext, useEffect, useState } from "react";
import {
  ContractHttpError, PRIVATE_COPY_START_REFUSALS, publicAddedPathRefOf, type AskParent, type ContractClient, type PrivateCopyDebate,
  type PrivateCopyDeleteAnswer, type PrivateCopyDigState, type PrivateCopyPage, type PrivateCopyRetryAnswer, type PublicDigParent
} from "@debateai/contract";
import { contractClient } from "../contractClient.js";

/*
 * A person's private copy of a public debate, as the pages read and press it. A dig kept private changes nothing on the public page: it
 * lands on the person's own copy of that debate, which nobody else sees. The copy is shown with the same view as any public debate, its
 * digs where digs show, and marked once, at the top. Every read here is the signed-in person's own, made in the browser (never in the page
 * the server draws, so nothing of it can be kept by a cache), and every read that fails or is not there reads as "nothing": while the site
 * does not offer private copies the server answers 404 to all of them, and the pages then show nothing of the feature at all.
 */

/** The address of the person's private copy of a public debate. */
export function privateCopyHref(publicRef: string): string {
  return `/public/debate/${encodeURIComponent(publicRef)}/private-copy`;
}

/**
 * Whether the signed-in person may keep a dig on a public debate private, as the server says it: the site offers it and their plan is paid.
 * A 404 (the site does not offer it), a person not signed in, and any read that fails are all "no". Never throws.
 */
export async function readPrivateCopyOffered(client: Pick<ContractClient, "readPrivateCopyOffer"> = contractClient): Promise<boolean> {
  try {
    return (await Promise.resolve().then(() => client.readPrivateCopyOffer())).offered === true;
  } catch {
    return false;
  }
}

/** The offer, read once for this page and person: null until it answers (and for a visitor not signed in, false). Nothing is kept. */
export function usePrivateCopyOffered(signedIn: boolean | null, client: Pick<ContractClient, "readPrivateCopyOffer"> = contractClient): boolean | null {
  const [offered, setOffered] = useState<boolean | null>(null);
  useEffect(() => {
    if (signedIn !== true) return undefined;
    let active = true;
    void readPrivateCopyOffered(client).then((answer) => { if (active) setOffered(answer); });
    return () => { active = false; };
  }, [signedIn, client]);
  if (signedIn === false) return false;
  return signedIn === true ? offered : null;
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
 * to it. False for a visitor, while it is read, and for any read that does not answer with their copy.
 */
export function useHasPrivateCopy(publicRef: string, signedIn: boolean | null, client: Pick<ContractClient, "readPrivateCopy"> = contractClient): boolean {
  const [has, setHas] = useState<Readonly<{ publicRef: string; has: boolean }> | null>(null);
  useEffect(() => {
    if (signedIn !== true) return undefined;
    let active = true;
    void readPrivateCopyPage(publicRef, client).then((read) => { if (active) setHas({ publicRef, has: read.kind === "READ" }); });
    return () => { active = false; };
  }, [publicRef, signedIn, client]);
  return signedIn === true && has !== null && has.publicRef === publicRef && has.has;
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

/** The digs that have something to say where they show: still running, or not finished. A written dig shows as its changes. */
export function digNeedsAWord(dig: PrivateCopyDigState): boolean {
  return dig.state !== "WRITTEN";
}

/** What a press of Try again came to: the server's answer, or a press whose outcome is not known. */
export type CopyRetried = PrivateCopyRetryAnswer["state"] | "FAILED";

/** POST …/digs/{run}/retry once. Never throws. */
export async function retryPrivateCopyDig(publicRef: string, runId: string, client: Pick<ContractClient, "retryPrivateCopyDig"> = contractClient):
  Promise<CopyRetried> {
  try {
    return (await Promise.resolve().then(() => client.retryPrivateCopyDig(publicRef, runId))).state;
  } catch {
    return "FAILED";
  }
}

/** What the copy's Delete came to: the server's answer, or a send whose outcome is not known. */
export type CopyDeleted = PrivateCopyDeleteAnswer["state"] | "UNCONFIRMED" | "NOT_ACCEPTED";

/** DELETE /v1/account/private-copies/{id} once with the confirmation. Never throws. */
export async function deletePrivateCopy(publicRef: string, grant: string, client: Pick<ContractClient, "deletePrivateCopy"> = contractClient):
  Promise<CopyDeleted> {
  try {
    return (await Promise.resolve().then(() => client.deletePrivateCopy(publicRef, grant))).state;
  } catch (failure) {
    // A session or permission refusal is said by the route's policy before its handler runs: nothing was deleted.
    if (failure instanceof ContractHttpError && (failure.status === 401 || failure.status === 403)) return "NOT_ACCEPTED";
    return "UNCONFIRMED";
  }
}

/**
 * The page is the person's private copy: what a dig box on it needs. `open`: digs may start (the copy is open). `digs`: its digs' states and
 * places. `runOfDigRef`: the run of their private dig behind a place's dig reference. `retry`: Try again on a dig. `onStarted`: a dig was
 * started from a box on it (the page reads the copy again).
 */
export type PrivateCopyLane = Readonly<{
  publicRef: string;
  open: boolean;
  digs: readonly PrivateCopyDigState[];
  runOfDigRef: (digRef: string) => string | null;
  retry: (runId: string) => Promise<CopyRetried>;
  onStarted: () => void;
}>;

const PrivateCopyContext = createContext<PrivateCopyLane | null>(null);

/** Held around a debate's view only on the person's private copy of it. */
export const PrivateCopyProvider = PrivateCopyContext.Provider;

/** The private copy this view is, or null on any other page (the public page itself, a publication review). */
export function usePrivateCopyLane(): PrivateCopyLane | null {
  return useContext(PrivateCopyContext);
}
