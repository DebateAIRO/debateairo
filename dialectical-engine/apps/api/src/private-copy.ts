import { DIG_LEVEL_MAX, OwnPrivateCopySchema, PrivateCopyStartRefusedSchema, type DigPick, type OwnPrivateCopy, type PrivateCopyStartRefused, type PublicDebate } from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import { API_DATABASE_POOLS, DIG_PICK_CARRIER, decryptContentForRun, encryptAttestedContentForRun, withRunContentLease, type Pool } from "@debateai/db";
import {
  HELD_COPY_ANSWER_CARRIER, HELD_COPY_LINE_CARRIER, HELD_COPY_MATERIAL_CARRIER, PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository,
  type HeldCopyDigForRunner, type HeldCopyPick, type OwnHeldCopy
} from "../../../packages/db/src/held-copy.js";
import type { DigPickAuthor } from "./dig-admission.js";
import { pathCopyOf, publicAnswerCopyOf, publicMaterialOf, type AddedPageUpdate, type PublicCard } from "./public-tree.js";
import type { PublicPageAsOf } from "./publications.js";

/**
 * A DIG KEPT ON THE PERSON'S PRIVATE COPY OF A PUBLIC DEBATE (migration 0256), the API's half at Start.
 *
 * A person on a paid plan may dig on a public debate and keep the dig to themselves (`keep_private` on the public page's dig). Such a dig
 * changes nothing on the public page: it lands on the person's own copy of that debate, made with their first such dig and growing with
 * each one. A dig under a place one of their own private digs found is always private: Start finds that from the server's own rows (the
 * parent run is a dig on their copy), never from what the page sends.
 *
 * What Start decides, before anything is charged: the site offers copies (the server's PRIVATE_COPY_OFFERED, refused while off, never made
 * public instead), the person's plan is paid (decided by the server), the debate is not hidden for a review, the level is not over the
 * limit, and the place has not changed on the page since the copy's moment. A place a public dig found is not offered on the copy yet:
 * 0256's join names that dig by its page row, which no reader of the API's gives (the page names it by its public reference only). After the dig's run is made it joins the copy through 0256's
 * door, which decides again under its locks; a join refused then (only by a change in between) leaves the run the person's own private
 * debate, never a public one.
 *
 * What the dig's AIs read (sealed under the dig's own key in the copy's material): for the copy's first dig, the public page as it is now,
 * as a public dig reads it; for a later dig, the public page as it was at the copy's moment (its changes up to the newest one the copy rests
 * on, the reports recorded by then, today's review corrections) with the copy's own rows on top (each opened under the key of the dig that
 * wrote it, in the shape the page keeps its own copies in). Nothing of the copy is ever sealed under the publication's key or stored apart.
 */

/** The server's switch and the readers and doors a dig on the copy needs at Start. */
export type PrivateCopyPorts = Readonly<{
  /** The server's PRIVATE_COPY_OFFERED. */
  offered: boolean;
  /** The request pool: the person's own doors of the copy, and the sealing under the dig's key. */
  pool: Pool;
  /** Whether a run is a dig on a private copy, and whose and of which page (ids only), on the request pool's system target. */
  digOfRun: (runId: string) => Promise<PrivateCopyDig | null>;
  copies: Readonly<{
    joinDig: PostgresHeldCopyRepository["joinDig"];
    recordPicks: PostgresHeldCopyRepository["recordPicks"];
    recordMaterial: PostgresHeldCopyRepository["recordMaterial"];
    readOwnCopy: PostgresHeldCopyRepository["readOwnCopy"];
  }>;
  /** The public page now, as a public dig reads it. */
  readPublicDebate: (publicationRef: string) => Promise<PublicDebate | null>;
  /** The public page as it was at a moment with rows on top; null when any part of it cannot be read. */
  readPublicDebateAsOf: (publicationRef: string, asOf: PublicPageAsOf, added: readonly AddedPageUpdate[]) => Promise<PublicDebate | null>;
  /** Whether the public debate is hidden for a review now. */
  isUnderReview: (publicationRef: string) => Promise<boolean>;
}>;

/** A dig on a private copy as the server's own rows name it: its owner, the page, its level and the copy's state. */
export type PrivateCopyDig = Pick<HeldCopyDigForRunner, "owner_ref" | "publication_ref" | "dig_level" | "state" | "deleted">;

/**
 * How long Start waits for the run reader (X43): the API's system login's own wait for a connection, the one limit the neighbouring
 * cross-account reads of a request have. Past it the read counts as failed: Start answers as for an unread copy.
 */
export const PRIVATE_COPY_READ_LIMIT_MS = API_DATABASE_POOLS.system.connectionTimeoutMillis;

/** The promise, or a failure once `ms` have passed (the statement itself is left to its pool). */
function withinLimit<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("PRIVATE_COPY_READ_LIMIT")), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** The ports main.ts composes: the person's doors on the request pool, the run's reader on the pool's system target (X43). */
export function privateCopyPortsOf(input: Readonly<{ offered: boolean; pool: Pool; systemTarget: Pool;
  readPublicDebate: PrivateCopyPorts["readPublicDebate"]; readPublicDebateAsOf: PrivateCopyPorts["readPublicDebateAsOf"];
  isUnderReview: PrivateCopyPorts["isUnderReview"] }>): PrivateCopyPorts {
  const copies = new PostgresHeldCopyRepository(input.pool);
  const runs = new PostgresHeldCopyRunnerRepository(input.systemTarget);
  return Object.freeze({
    offered: input.offered, pool: input.pool,
    digOfRun: async (runId: string) => {
      const dig = await withinLimit(runs.readDig(runId), PRIVATE_COPY_READ_LIMIT_MS);
      return dig === null ? null : Object.freeze({ owner_ref: dig.owner_ref, publication_ref: dig.publication_ref, dig_level: dig.dig_level, state: dig.state,
        deleted: dig.deleted });
    },
    copies: Object.freeze({ joinDig: copies.joinDig.bind(copies), recordPicks: copies.recordPicks.bind(copies), recordMaterial: copies.recordMaterial.bind(copies),
      readOwnCopy: copies.readOwnCopy.bind(copies) }),
    readPublicDebate: input.readPublicDebate, readPublicDebateAsOf: input.readPublicDebateAsOf, isUnderReview: input.isUnderReview
  });
}

export type PrivateCopyRefusal = PrivateCopyStartRefused["error"];

/**
 * The plain HTTP answer of each refusal: a plan matter is 403; the copy's reader not answering in time is 503 (try again); the rest are 409
 * (the page may dig publicly, or later).
 */
export function privateCopyRefusedAnswer(code: PrivateCopyRefusal): Readonly<{ status: 403 | 409 | 503; body: PrivateCopyStartRefused }> {
  const status = code === "KEEP_PRIVATE_NEEDS_PAID_PLAN" ? 403 : code === "PRIVATE_COPY_UNAVAILABLE" ? 503 : 409;
  return Object.freeze({ status, body: PrivateCopyStartRefusedSchema.parse({ error: code, message: code }) });
}

/**
 * Whether a dig's parent run is a dig on a private copy, from the server's rows: MINE, a dig on a live copy of the person's (the new dig
 * then goes on that copy); GONE, a dig on anyone else's copy, or on a copy deleted or whose page was taken down (dug as an unknown run
 * would be: its answer may hold text that is no longer anyone's to read); null, a run on no copy (dug as today).
 */
export async function privateCopyParentOf(ports: PrivateCopyPorts, ownerRef: string, parentRunId: string):
  Promise<Readonly<{ kind: "MINE"; dig: PrivateCopyDig }> | Readonly<{ kind: "GONE" }> | null> {
  const dig = await ports.digOfRun(parentRunId);
  if (dig === null) return null;
  if (dig.deleted || dig.state === "TAKEN_DOWN" || dig.owner_ref !== ownerRef) return Object.freeze({ kind: "GONE" });
  return Object.freeze({ kind: "MINE", dig });
}

/**
 * Before anything is charged, for a dig with `keep_private` on a public page's place the admission found: the copy is not closed and the
 * place did not change on the page after the copy's moment. Null: go on (no copy yet, so this dig makes it on the page as it is now).
 * The page's changes since the moment are the copies it shows now and did not show then; the place is newer when one of them rewrote the
 * dug path, or when the dig it is dug under reached the page after the moment. 0256's join decides again with the database's own rows.
 */
export async function privateCopyPlaceRefusal(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; publicationRef: string; positionRef: string;
  digRef: string | null }>): Promise<PrivateCopyRefusal | "UNREAD" | null> {
  const copy = await ports.copies.readOwnCopy(input.ownerRef, input.publicationRef);
  if (copy === null) return null;
  if (copy.state !== "OPEN") return "KEEP_PRIVATE_DEBATE_HIDDEN";
  const [then, now] = await Promise.all([ports.readPublicDebateAsOf(input.publicationRef, asOfOf(copy), []), ports.readPublicDebate(input.publicationRef)]);
  if (then === null || now === null) return "UNREAD";
  const shownThen = new Set((then.contributions ?? []).flatMap((contribution) => contribution.update_ref === undefined ? [] : [contribution.update_ref]));
  if (input.digRef !== null && !shownThen.has(input.digRef)) return "KEEP_PRIVATE_PLACE_NEWER";
  const since = (now.contributions ?? []).filter((contribution) => contribution.update_ref === undefined || !shownThen.has(contribution.update_ref));
  return since.some((contribution) => contribution.position_ref === input.positionRef) ? "KEEP_PRIVATE_PLACE_NEWER" : null;
}

/** For a dig under a place the person's own private dig found: the copy is open and the level is within the limit. */
export function privateCopyHeldParentRefusal(parent: PrivateCopyDig): PrivateCopyRefusal | "GONE" | null {
  if (parent.state === "TAKEN_DOWN") return "GONE";
  if (parent.state !== "OPEN") return "KEEP_PRIVATE_DEBATE_HIDDEN";
  return parent.dig_level + 1 > DIG_LEVEL_MAX ? "KEEP_PRIVATE_TOO_DEEP" : null;
}

const asOfOf = (copy: Pick<OwnHeldCopy, "rests_on_seq" | "rests_on_at">): PublicPageAsOf =>
  Object.freeze({ seq: copy.rests_on_seq, at: new Date(copy.rests_on_at).toISOString() });

const openUnder = (pool: Pool, runId: string, carrier: typeof HELD_COPY_LINE_CARRIER | typeof HELD_COPY_ANSWER_CARRIER, id: string, envelope: CryptoEnvelope): Promise<unknown> =>
  withRunContentLease(pool, [runId], () => decryptContentForRun<unknown>(pool, runId, carrier, id, envelope, null));

const written = (state: string): boolean => state === "READY" || state === "READY_WITH_RESERVATION";

/**
 * The copy's own rows as the page's own copies read: each written row of its line, oldest first, opened under the key of the dig that wrote
 * it and put in the shape the page keeps (`pathCopyOf`: a dig's own rewrite under its parent's page row, or under its parent private dig's own
 * rewrite), then its newest main answer. A row that does not open or does not read as a page copy is left out, as the page leaves out its own.
 * Each is numbered after the page change the copy rests on, so it reads after the page as it was then.
 */
export async function privateCopyRowsOf(pool: Pool, copy: OwnHeldCopy): Promise<readonly AddedPageUpdate[]> {
  const digs = new Map(copy.digs.map((dig) => [dig.dig_run_id, dig]));
  const rows = copy.line.filter((entry) => written(entry.state) && entry.content !== null && entry.recorded_at !== null)
    .sort((a, b) => Date.parse(a.recorded_at!) - Date.parse(b.recorded_at!) || a.update_id.localeCompare(b.update_id));
  // Each private dig's own rewrite, the reference a dig under one of its places names as its parent row.
  const ownRow = new Map<string, string>();
  for (const entry of rows) if (entry.kind === "DIG") ownRow.set(entry.run_id, entry.update_id);
  const added: AddedPageUpdate[] = [];
  let seq = copy.rests_on_seq;
  for (const entry of rows) {
    let opened: unknown;
    try { opened = await openUnder(pool, entry.run_id, HELD_COPY_LINE_CARRIER, entry.update_id, entry.content!); } catch { continue; }
    const dig = digs.get(entry.run_id);
    const own = entry.kind === "DIG";
    const onRef = !own || dig === undefined ? null : dig.parent_kind === "PUBLIC" ? dig.parent_update_id : ownRow.get(dig.parent_run_id) ?? null;
    const at = new Date(entry.recorded_at!).toISOString();
    const value = pathCopyOf(opened, { ownRewrite: own, writtenAt: at, onRef, positionRef: entry.position_ref });
    if (value === null) continue;
    seq += 1;
    added.push(Object.freeze({ update: Object.freeze({ update_seq: seq, update_id: entry.update_id, kind: "PATH" as const, position_ref: entry.position_ref,
      recorded_at: at, contributed_at: at, contributor: null }), value }));
  }
  const answer = [...copy.answers].reverse().find((version) => written(version.outcome) && version.content !== null);
  if (answer !== undefined) {
    try {
      const at = new Date(answer.recorded_at).toISOString();
      const value = publicAnswerCopyOf(await openUnder(pool, answer.run_id, HELD_COPY_ANSWER_CARRIER, answer.update_id, answer.content!), at);
      if (value !== null) {
        added.push(Object.freeze({ update: Object.freeze({ update_seq: seq + 1, update_id: answer.update_id, kind: "MAIN_ANSWER" as const, position_ref: null,
          recorded_at: at, contributed_at: null, contributor: null }), value }));
      }
    } catch { /* A version that does not open is left out: the page's own answer of the moment stands. */ }
  }
  return Object.freeze(added);
}

/** One pick as the copy keeps it: its author and words, and its suggestion id. */
export type PrivateCopyPickStored = Readonly<{ author: DigPickAuthor; text: string; suggestionId: string | null }>;

export type PrivateCopyJoin =
  | Readonly<{ outcome: "JOINED" | "ALREADY"; copy: OwnPrivateCopy }>
  | Readonly<{ outcome: "NOT_JOINED"; code: string }>;

/**
 * After the dig's run is made: it joins the person's copy (made now when there is none), its material is sealed under its own key, and its
 * picks are kept with Start's decision that nothing was typed. That decision is never kept for a dig that holds private text (the copy had
 * rows when it joined): 0256 refuses it, and so does this, before asking. Never throws. A join that does not take answers NOT_JOINED (the run
 * stays the person's own private debate); a later step that fails is logged by its code and the dig stays on the copy.
 */
export async function joinPrivateCopyAtStart(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; childRunId: string; publicationRef: string;
  parentRunId: string; parentUpdateId: string | null; positionRef: string; picks: readonly DigPick[]; kept: readonly PrivateCopyPickStored[];
  nothingTyped: boolean; card?: PublicCard; now: Date; log?: (line: string) => void }>): Promise<PrivateCopyJoin> {
  const log = input.log ?? ((line: string) => console.error(line));
  const say = (code: string): void => { log(JSON.stringify({ kind: "DEBATEAI_PRIVATE_COPY_DIG", code })); };
  let joined: Awaited<ReturnType<PrivateCopyPorts["copies"]["joinDig"]>>;
  try {
    joined = await ports.copies.joinDig({ ownerRef: input.ownerRef, publicationRef: input.publicationRef, digRunId: input.childRunId,
      parentRunId: input.parentRunId, parentUpdateId: input.parentUpdateId, positionRef: input.positionRef });
  } catch {
    say("PRIVATE_COPY_NOT_JOINED");
    return Object.freeze({ outcome: "NOT_JOINED", code: "PRIVATE_COPY_NOT_JOINED" });
  }
  if (joined.outcome !== "JOINED" && joined.outcome !== "ALREADY") {
    say(`PRIVATE_COPY_${joined.outcome}`);
    return Object.freeze({ outcome: "NOT_JOINED", code: `PRIVATE_COPY_${joined.outcome}` });
  }
  let copy: OwnHeldCopy | null = null;
  try {
    copy = await ports.copies.readOwnCopy(input.ownerRef, input.publicationRef);
    if (copy === null) throw new Error("PRIVATE_COPY_UNREAD");
    // The copy's first dig reads the page as it is now; a later one the page as of the copy's moment with the copy's rows on top.
    const page = joined.digOrder === 1 ? await ports.readPublicDebate(input.publicationRef)
      : await ports.readPublicDebateAsOf(input.publicationRef, asOfOf(copy), await privateCopyRowsOf(ports.pool, copy));
    if (page === null) say("PRIVATE_COPY_PAGE_UNREAD");
    else {
      // The runner opens it as `PublicMaterialSchema` under the id the database gives back for the row (a uuid, in lower case).
      const materialId = input.childRunId.toLowerCase();
      const material = publicMaterialOf(page, { now: input.now, ...(input.card === undefined ? {} : { card: input.card }) });
      const sealed = await withRunContentLease(ports.pool, [input.childRunId], () =>
        encryptAttestedContentForRun(ports.pool, input.childRunId, HELD_COPY_MATERIAL_CARRIER, materialId, material));
      if (sealed === null) say("PRIVATE_COPY_NOT_SEALED");
      else {
        const recorded = await ports.copies.recordMaterial(input.ownerRef, materialId, input.childRunId, sealed);
        if (recorded !== "RECORDED" && recorded !== "ALREADY") say(`PRIVATE_COPY_MATERIAL_${recorded}`);
      }
    }
  } catch {
    say("PRIVATE_COPY_MATERIAL_FAILED");
  }
  try {
    const picks = await withRunContentLease(ports.pool, [input.childRunId], async () => {
      const sealedPicks: HeldCopyPick[] = [];
      for (const [at, pick] of input.picks.entries()) {
        const stored = input.kept[at]!;
        const content = await encryptAttestedContentForRun(ports.pool, input.childRunId, DIG_PICK_CARRIER, String(at + 1), { text: stored.text });
        if (content === null) return null;
        sealedPicks.push({ kind: pick.kind, suggestion_id: stored.suggestionId, place: pick.place, author: stored.author, content: content.envelope,
          attestation: content.attestation.toString("hex") });
      }
      return sealedPicks;
    });
    if (picks === null) say("PRIVATE_COPY_PICKS_NOT_SEALED");
    else {
      // A dig that holds private text may carry words of an earlier private dig no check has read: never "nothing typed".
      const nothingTyped = input.nothingTyped && joined.holdsPrivateText === false;
      const recorded = await ports.copies.recordPicks(input.ownerRef, input.childRunId, picks, nothingTyped).catch(async (error: unknown) => {
        // 0256's own refusal of "nothing typed" (a copy that gained rows in between): kept as typed, never a failure of the Start.
        if (nothingTyped && error instanceof Error && error.message === "HELD_COPY_NOTHING_TYPED_REFUSED") {
          return ports.copies.recordPicks(input.ownerRef, input.childRunId, picks, false);
        }
        throw error;
      });
      if (recorded !== "RECORDED" && recorded !== "ALREADY") say(`PRIVATE_COPY_PICKS_${recorded}`);
    }
  } catch {
    say("PRIVATE_COPY_PICKS_FAILED");
  }
  // Only what the copy's own read said: a copy that could not be read gives the page no moment, state or count rather than made-up ones.
  const state = copy?.state === "OPEN" || copy?.state === "UNDER_REVIEW" ? copy.state : undefined;
  return Object.freeze({ outcome: joined.outcome, copy: OwnPrivateCopySchema.parse({ private_copy: true, public_ref: input.publicationRef,
    ...(copy === null ? {} : { as_of: new Date(copy.rests_on_at).toISOString() }), ...(copy === null || copy.digs.length === 0 ? {} : { dig_count: copy.digs.length }),
    ...(state === undefined ? {} : { state }) }) });
}
