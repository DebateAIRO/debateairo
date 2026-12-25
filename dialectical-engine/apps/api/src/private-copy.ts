import { readOneCompanyReceipts } from "@debateai/serve";
import {
  DIG_LEVEL_MAX, OwnPrivateCopySchema, publicAddedPathPlaceOf, PUBLIC_OPEN_POINT_PLACE, PrivateCopyDeleteAnswerSchema, PrivateCopyListSchema, PrivateCopyPageSchema, PrivateCopyRetryAnswerSchema,
  PrivateCopyStartRefusedSchema, type DigPick, type OwnPrivateCopy, type PrivateCopyDeleteAnswer, type PrivateCopyList, type PrivateCopyPage, type PrivateCopyRetryAnswer,
  type PrivateCopyStartRefused, type PublicDebate, type PublicEndGamePiece, type PublicMaterial, WEB_CONTRACT_LIMITS
} from "@debateai/contract";
import { createHash, randomUUID } from "node:crypto";
import { hashToken, type AuditContextHasher, type CryptoEnvelope, type PublicationCipher, type RunContentKeyStore } from "@debateai/crypto";
import {
  API_DATABASE_POOLS, DIG_PICK_CARRIER, PostgresPathResultsRepository, PrivateRunErasureCoordinator, decryptContentForRun, encryptAttestedContentForRun, withRunContentLease, type Pool,
  type PrivateRunErasureOutcome, type WebSealed
} from "@debateai/db";
import {
  HELD_COPY_ANSWER_CARRIER, HELD_COPY_FRESH_MATERIAL_CARRIER, HELD_COPY_LINE_CARRIER, HELD_COPY_MATERIAL_CARRIER, PostgresHeldCopyErasureRepository, PostgresHeldCopyRepository,
  PostgresClosedCopyErasureRepository, PostgresCopyNoticeRepository, PostgresHeldCopyRunnerRepository, type HeldCopyDigForRunner, type HeldCopyPick, type HeldCopyReviewFacts,
  type OwnHeldCopy, type OwnHeldPage
} from "../../../packages/db/src/held-copy.js";
import { openTextsOf, type DigPickAuthor } from "./dig-admission.js";
import { cardTextOf, openPointOnPage, pathCopyOf, publicAnswerCopyOf, sealedDigMaterial, versionPieceFrom, type AddedPageUpdate, type PublicCard, type PublicPageForDig } from "./public-tree.js";
import type { PublicPageAsOf, PublicPageView } from "./publications.js";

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
 * limit, and the place has not changed on the page since the copy's moment. The place is decided once, before the run is made, by 0262's
 * reservation under the copy's and the public tree's locks (a place a public dig found is named by the page's public reference of that dig);
 * after the dig's run is made it joins the copy by that reservation, which nothing the person could not see before paying refuses. A copy
 * gone meanwhile keeps the run as a stray of the page, which its owner reads and deletes with the copy's Delete; it is never a public dig.
 *
 * What the dig's AIs read (sealed under the dig's own key in the copy's material): for the copy's first dig, the public page as it is now,
 * as a public dig reads it; for a later dig, the public page as it was at the copy's moment (its changes up to the newest one the copy rests
 * on, the reports recorded by then, today's review corrections) with the copy's own rows on top (each opened under the key of the dig that
 * wrote it, in the shape the page keeps its own copies in). Nothing of the copy is ever sealed under the publication's key or stored apart.
 *
 * A dig's brief inside the copy (POST /v1/asks/dig-brief with `keep_private`): the place is checked as Start would check that dig, the
 * reservation's own checks asked read only (0272, `privateCopyCheck`), and the brief is written from the copy as its page reads it
 * (`privateCopyDebateFrom`), so what a team review hid from the copy never reaches the brief's AI. It is signed for the copy
 * (`privateCopyBriefScopeRead`: its id, version, moment and the page's text revision), and Start takes only such a brief for a dig on a live
 * copy, and only until a review changes what the copy shows.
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
    reserveDig: PostgresHeldCopyRepository["reserveDig"];
    /** 0272: the reservation's checks, read only, for a dig's brief inside the copy. Absent: such a brief is answered as a check that failed. */
    checkDig?: PostgresHeldCopyRepository["checkDig"];
    joinReserved: PostgresHeldCopyRepository["joinReserved"];
    releaseReservation: PostgresHeldCopyRepository["releaseReservation"];
    recordPicks: PostgresHeldCopyRepository["recordPicks"];
    recordMaterial: PostgresHeldCopyRepository["recordMaterial"];
    /** 0265: the material sealed again after a review changed the page. Absent: a "try again" keeps only material never kept before. */
    recordFreshMaterial?: PostgresHeldCopyRepository["recordFreshMaterial"];
    /** 0265: the dig's newest material, for a "try again" after a review to compare with the page as it reads now. */
    readOwnNewestMaterial?: PostgresHeldCopyRepository["readOwnNewestMaterial"];
    /** 0265: the page as it reads now gives the dig's newest material word for word. */
    confirmMaterial?: PostgresHeldCopyRepository["confirmMaterial"];
    /** The page's text revision for the person's own dig, read before the page a material is built from, and kept with that material. */
    readOwnTextRevision: PostgresHeldCopyRepository["readOwnTextRevision"];
    readOwnCopy: PostgresHeldCopyRepository["readOwnCopy"];
    readOwnPage: PostgresHeldCopyRepository["readOwnPage"];
    reopenDig: PostgresHeldCopyRepository["reopenDig"];
    listOwnCopies: PostgresHeldCopyRepository["listOwnCopies"];
    /** 0265: which runs of a page of the person's list are digs of a copy of theirs. Absent: the list marks none. */
    readOwnCopyDigs?: PostgresHeldCopyRepository["readOwnCopyDigs"];
  }>;
  /** The public page now, as a public dig reads it. */
  readPublicDebate: (publicationRef: string) => Promise<PublicDebate | null>;
  /** The public page as it was at a moment with rows on top; null when any part of it cannot be read. */
  readPublicDebateAsOf: (publicationRef: string, asOf: PublicPageAsOf, added: readonly AddedPageUpdate[]) => Promise<PublicDebate | null>;
  /**
   * The page a dig's material is built from: as it is now, or as it was at a moment with rows on top (`view`), with what the dig writes the
   * whole answer again from (./publications.ts `readPublicPageForDig`); null as the two reads above.
   */
  readPublicPageForDig: (publicationRef: string, view?: PublicPageView) => Promise<PublicPageForDig | null>;
  /** Whether the public debate is hidden for a review now. */
  isUnderReview: (publicationRef: string) => Promise<boolean>;
  /** The copy's one Delete on the erasure login (`privateCopyEraseOf`); absent: the Delete answers that it could not be confirmed. */
  erase?: PrivateCopyErase;
}>;

/** The copy's one Delete, for one public debate, under the confirmation given for `runId` (the page's `delete_target`). */
export type PrivateCopyErase = (input: Readonly<{ publicationRef: string; runId: string; userId: string; ownerRef: string; sessionId: string;
  grantTokenHash: string; source: Readonly<{ ip: string; userAgent: string; requestId: string }> }>) => Promise<PrivateRunErasureOutcome>;

/**
 * The copy's one Delete composed for main.ts: the private debate's own erasure (`PrivateRunErasureCoordinator`: each run's key destroyed,
 * its records forgotten, the rest left to the background pass when it cannot finish now) with 0262's prepare in place of the debate's, so
 * one confirmation takes every dig debate of the copy and every stray of the page.
 */
export function privateCopyEraseOf(input: Readonly<{ erasurePool: Pool; auditContext: AuditContextHasher; runKeys: RunContentKeyStore;
  publications: Pick<PublicationCipher, "destroy" | "exists"> | undefined }>): PrivateCopyErase {
  return (erase) => new PrivateRunErasureCoordinator(new PostgresHeldCopyErasureRepository(input.erasurePool, input.auditContext, erase.publicationRef),
    input.runKeys, input.publications).execute({ runId: erase.runId, userId: erase.userId, ownerRef: erase.ownerRef, sessionId: erase.sessionId,
    grantTokenHash: erase.grantTokenHash, source: erase.source });
}

/** A dig on a private copy as the server's own rows name it: its owner, the page, its level and the copy's state. */
export type PrivateCopyDig = Pick<HeldCopyDigForRunner, "owner_ref" | "publication_ref" | "dig_level" | "state" | "deleted" | "hidden_by_review">;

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
  readPublicPageForDig: PrivateCopyPorts["readPublicPageForDig"];
  isUnderReview: PrivateCopyPorts["isUnderReview"]; erase?: PrivateCopyErase }>): PrivateCopyPorts {
  const copies = new PostgresHeldCopyRepository(input.pool);
  const runs = new PostgresHeldCopyRunnerRepository(input.systemTarget);
  return Object.freeze({
    offered: input.offered, pool: input.pool,
    digOfRun: async (runId: string) => {
      const dig = await withinLimit(runs.readDig(runId), PRIVATE_COPY_READ_LIMIT_MS);
      return dig === null ? null : Object.freeze({ owner_ref: dig.owner_ref, publication_ref: dig.publication_ref, dig_level: dig.dig_level, state: dig.state,
        deleted: dig.deleted, hidden_by_review: dig.hidden_by_review === true });
    },
    copies: Object.freeze({ reserveDig: copies.reserveDig.bind(copies), checkDig: copies.checkDig.bind(copies), joinReserved: copies.joinReserved.bind(copies),
      releaseReservation: copies.releaseReservation.bind(copies), recordPicks: copies.recordPicks.bind(copies),
      recordMaterial: copies.recordMaterial.bind(copies), recordFreshMaterial: copies.recordFreshMaterial.bind(copies),
      readOwnNewestMaterial: copies.readOwnNewestMaterial.bind(copies), confirmMaterial: copies.confirmMaterial.bind(copies),
      readOwnTextRevision: copies.readOwnTextRevision.bind(copies), readOwnCopy: copies.readOwnCopy.bind(copies), readOwnPage: copies.readOwnPage.bind(copies),
      reopenDig: copies.reopenDig.bind(copies), listOwnCopies: copies.listOwnCopies.bind(copies),
      readOwnCopyDigs: copies.readOwnCopyDigs.bind(copies) }),
    readPublicDebate: input.readPublicDebate, readPublicDebateAsOf: input.readPublicDebateAsOf, readPublicPageForDig: input.readPublicPageForDig, isUnderReview: input.isUnderReview,
    ...(input.erase === undefined ? {} : { erase: input.erase })
  });
}

/** How many copies one pass of the site's deletion of copies closed for good looks at. */
const CLOSED_COPY_ERASURES_PER_PASS = 20;
/** How many candidates one call looks at, and one pass at most, so copies that cannot be acted on now never fill a pass. */
const CLOSED_COPY_CANDIDATES_PER_CALL = 50;
const CLOSED_COPY_CANDIDATES_PER_PASS = 200;
/** How often a state of the site's deletion that lasts is logged again. */
const CLOSED_COPY_LOG_EVERY_MS = 60 * 60_000;

/**
 * The site's deletion of the private copies whose public debate stayed closed for good past their keep days (0269), on the erasure
 * login, for the API's erasure loop. A copy that could not be taken now (busy, running, failed) stays due and is tried on the next pass;
 * each such answer is logged with its code and nothing else.
 */
export function closedCopyErasureOf(erasurePool: Pool, log: (line: string) => void = (line) => console.error(line),
  now: () => number = () => Date.now()): Readonly<{ run: () => Promise<number> }> {
  const repository = new PostgresClosedCopyErasureRepository(erasurePool);
  // Kept from one pass to the next, so a pass starts where the last one stopped and wraps at the end: candidates that cannot be acted on
  // never keep the newer ones waiting.
  let after: Readonly<{ at: string; noticeId: string }> | null = null;
  // Each state is logged when it starts, then at most once an hour while it lasts, not on every pass.
  const lastSaid = new Map<string, number>();
  const say = (key: string, line: string) => {
    const at = lastSaid.get(key);
    if (at !== undefined && now() - at < CLOSED_COPY_LOG_EVERY_MS) return;
    lastSaid.set(key, now());
    log(line);
  };
  return Object.freeze({
    run: async () => {
      // Each call deletes at most one copy and holds only its locks; each line names the site's reason, so support tells these from the
      // check's own deletions.
      let prepared = 0;
      let looked = 0;
      let wrapped = false;
      let whole = false;
      const fromTop = after === null;
      const seen = new Set<string>();
      while (prepared < CLOSED_COPY_ERASURES_PER_PASS && looked < CLOSED_COPY_CANDIDATES_PER_PASS) {
        const outcomes = await repository.prepare(CLOSED_COPY_CANDIDATES_PER_CALL, after);
        const candidates = outcomes.filter((found) => found.cursor !== null);
        for (const found of outcomes) {
          if (found.outcome === "PREPARED") prepared += 1;
          // Runs the site could not take, left where they are: said once, with how many and why, also when nothing else was there to
          // delete (GONE), which is the only trace such a pass leaves.
          if ((found.outcome === "PREPARED" || found.outcome === "GONE") && found.failureCode !== null) {
            log(`[CLOSED_COPY_ERASURE_LEFT_BEHIND] SITE_CLOSED_FOR_GOOD ${found.failureCode}`);
          }
          if (found.outcome === "PREPARED" || found.outcome === "ENDED" || found.outcome === "GONE" || found.outcome === "NOT_DUE") continue;
          const key = `${found.outcome}:${found.failureCode ?? ""}:${found.copyId ?? found.cursor?.noticeId ?? ""}`;
          seen.add(key);
          say(key, `[CLOSED_COPY_ERASURE_${found.outcome}] SITE_CLOSED_FOR_GOOD${found.failureCode === null ? "" : ` ${found.failureCode}`}`);
        }
        if (candidates.length === 0) {
          // The end: back to the oldest, once a pass. Reaching it having looked at every candidate since the top means the pass saw them all.
          if (fromTop || wrapped || after === null) { whole = true; break; }
          after = null;
          wrapped = true;
          continue;
        }
        looked += candidates.length;
        after = candidates[candidates.length - 1]!.cursor;
      }
      // A state not seen again by a pass that saw every candidate has ended: said once, and forgotten.
      for (const key of [...lastSaid.keys()]) {
        if (whole && !seen.has(key)) {
          lastSaid.delete(key);
          log(`[CLOSED_COPY_ERASURE_${key.split(":")[0]}_ENDED] SITE_CLOSED_FOR_GOOD`);
        }
      }
      if (prepared > 0) log(`[CLOSED_COPY_ERASURE_PREPARED] SITE_CLOSED_FOR_GOOD ${prepared}`);
      return prepared;
    }
  });
}

/** The API's mail loop's reads of the notices to copy owners (0269), on the API's system login. */
export const copyNoticeRepositoryOf = (pool: Pool): PostgresCopyNoticeRepository => new PostgresCopyNoticeRepository(pool);

export type PrivateCopyRefusal = PrivateCopyStartRefused["error"];

/**
 * The plain HTTP answer of each refusal: a plan matter is 403; a request that asks to keep private a dig with no copy to go on is 400; the
 * copy's reader not answering in time is 503 (try again); the rest are 409 (the page may dig publicly, or later).
 */
export function privateCopyRefusedAnswer(code: PrivateCopyRefusal): Readonly<{ status: 400 | 403 | 409 | 503; body: PrivateCopyStartRefused }> {
  const status = code === "KEEP_PRIVATE_NEEDS_PAID_PLAN" ? 403 : code === "KEEP_PRIVATE_PLACE_INVALID" ? 400 : code === "PRIVATE_COPY_UNAVAILABLE" ? 503 : 409;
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

/** What Start does with a reservation: the reservation to join after the run is made, or the refusal to answer now (nothing charged). */
export type PrivateCopyReserved = Readonly<{ kind: "RESERVED"; reservationId: string }>
  | Readonly<{ kind: "REFUSED"; answer: Readonly<{ status: 400 | 403 | 404 | 409 | 503; body: Readonly<Record<string, unknown>> }> }>;

/**
 * The dig's place on the person's copy, decided once before the run is made (0262's reservation): the debate public and not hidden, the
 * place not newer than the copy, the parent known, the level within the limit. Each refusal is answered before anything is charged: the
 * page closed or the parent unknown as an unknown run (404), the rest with the copy's own codes; a reservation that cannot be made, or too
 * many waiting, as "try again" (503).
 */
export async function privateCopyReserve(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; publicationRef: string; parentRunId: string;
  parentRef: string | null; positionRef: string; runId: string }>): Promise<PrivateCopyReserved> {
  let reserved: Awaited<ReturnType<PrivateCopyPorts["copies"]["reserveDig"]>>;
  try {
    reserved = await ports.copies.reserveDig(input);
  } catch {
    return Object.freeze({ kind: "REFUSED" as const, answer: privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE") });
  }
  if (reserved.outcome === "RESERVED" && reserved.reservationId !== null) return Object.freeze({ kind: "RESERVED" as const, reservationId: reserved.reservationId });
  return Object.freeze({ kind: "REFUSED" as const, answer: placeRefusedAnswer(reserved.outcome) });
}

/** How Start answers a place the copy's reservation (or its read-only check, 0272) refuses: the same answer from either. */
function placeRefusedAnswer(outcome: string): PrivateCopyRefusedAt {
  const code: PrivateCopyRefusal | null = outcome === "HIDDEN" ? "KEEP_PRIVATE_DEBATE_HIDDEN" : outcome === "NEWER_THAN_COPY" ? "KEEP_PRIVATE_PLACE_NEWER"
    : outcome === "TOO_DEEP" ? "KEEP_PRIVATE_TOO_DEEP"
    // A dig under one of the person's own digs a team review hid (HIDDEN_BY_REVIEW): the page never shows that dig, so its place is not
    // found, as for a parent that is unknown; nothing was reserved.
    : outcome === "NOT_PUBLIC" || outcome === "PARENT_UNKNOWN" || outcome === "HIDDEN_BY_REVIEW" ? null
    : "PRIVATE_COPY_UNAVAILABLE";
  return code === null ? Object.freeze({ status: 404 as const, body: { error: "RUN_NOT_FOUND" } }) : privateCopyRefusedAnswer(code);
}

type PrivateCopyRefusedAt = Readonly<{ status: 400 | 403 | 404 | 409 | 503; body: Readonly<Record<string, unknown>> }>;

/**
 * Whether a dig could go on the person's copy at this place, as Start's reservation would decide it now, with nothing reserved (0272's read-
 * only check): for a dig's brief, so no brief is written for a dig Start would refuse. A refusal is Start's own answer for it; a check
 * that cannot be made (or a site whose ports have none) is "try again" (503), as a reservation that cannot be made is.
 */
export async function privateCopyCheck(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; publicationRef: string; parentRunId: string;
  parentRef: string | null; positionRef: string }>): Promise<Readonly<{ kind: "ALLOWED" }> | Readonly<{ kind: "REFUSED"; answer: PrivateCopyRefusedAt }>> {
  const check = ports.copies.checkDig;
  let checked: Awaited<ReturnType<NonNullable<typeof check>>>;
  try {
    if (check === undefined) throw new Error("PRIVATE_COPY_CHECK_ABSENT");
    checked = await check(input);
  } catch {
    return Object.freeze({ kind: "REFUSED" as const, answer: privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE") });
  }
  return checked.outcome === "ALLOWED" ? Object.freeze({ kind: "ALLOWED" as const })
    : Object.freeze({ kind: "REFUSED" as const, answer: placeRefusedAnswer(checked.outcome) });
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
 * it and put in the shape the page keeps (`pathCopyOf`: a dig's own rewrite under its parent's page row, named by that row's public reference
 * as the page names it, or under its parent private dig's own rewrite), then its newest main answer. A row that does not open or does not
 * read as a page copy is left out, as the page leaves out its own; so is a dig's own rewrite whose parent page row has no public reference,
 * since the page shows no row it could hang under (the row's own id is the server's, and never leaves it).
 * Each is numbered after the page change the copy rests on, so it reads after the page as it was then.
 */
export async function privateCopyRowsOf(pool: Pool, copy: OwnHeldCopy): Promise<readonly AddedPageUpdate[]> {
  const digs = new Map(copy.digs.map((dig) => [dig.dig_run_id, dig]));
  const rows = copy.line.filter((entry) => written(entry.state) && entry.content !== null && entry.recorded_at !== null)
    .sort((a, b) => Date.parse(a.recorded_at!) - Date.parse(b.recorded_at!) || a.update_id.localeCompare(b.update_id));
  // Each private dig's own rewrite, the reference a dig under one of its places names as its parent row.
  const ownRow = new Map<string, string>();
  for (const entry of rows) if (entry.kind === "DIG") ownRow.set(entry.run_id, entry.update_id);
  const answer = [...copy.answers].reverse().find((version) => written(version.outcome) && version.content !== null);
  // The person's own digs' facts, from their own receipts, as the page's copies carry them (the later-dig rule reads them): one query for
  // every row. A read that fails marks every row, the cautious way (no "Clear answer" or "Sure" over a row unread), with one log line.
  const receipts = [...rows.map((entry) => entry.run_id), ...(answer === undefined ? [] : [answer.run_id])];
  const oneCompany = await readOneCompanyReceipts(pool, receipts).catch((error: unknown): ReadonlySet<string> => {
    console.error(JSON.stringify({ event: "api.private_copy.receipts_unread", diagnostic: error instanceof Error ? error.name : "UNKNOWN" }));
    return new Set(receipts.map((runId) => runId.toLowerCase()));
  });
  const ofOne = (runId: string): boolean => oneCompany.has(runId.toLowerCase());
  const added: AddedPageUpdate[] = [];
  let seq = copy.rests_on_seq;
  for (const entry of rows) {
    let opened: unknown;
    try { opened = await openUnder(pool, entry.run_id, HELD_COPY_LINE_CARRIER, entry.update_id, entry.content!); } catch { continue; }
    const dig = digs.get(entry.run_id);
    const own = entry.kind === "DIG";
    if (own && dig !== undefined && dig.parent_kind === "PUBLIC" && dig.parent_update_id !== null && dig.parent_public_ref === null) continue;
    const onRef = !own || dig === undefined ? null : dig.parent_kind === "PUBLIC" ? dig.parent_public_ref : ownRow.get(dig.parent_run_id) ?? null;
    const at = new Date(entry.recorded_at!).toISOString();
    const copied = pathCopyOf(opened, { ownRewrite: own, writtenAt: at, onRef, positionRef: entry.position_ref });
    if (copied === null) continue;
    const value = ofOne(entry.run_id) ? { ...copied, one_company: true as const } : copied;
    seq += 1;
    added.push(Object.freeze({ update: Object.freeze({ update_seq: seq, update_id: entry.update_id, kind: "PATH" as const, position_ref: entry.position_ref,
      recorded_at: at, contributed_at: at, contributor: null }), value }));
  }
  if (answer !== undefined) {
    try {
      const at = new Date(answer.recorded_at).toISOString();
      const copied = publicAnswerCopyOf(await openUnder(pool, answer.run_id, HELD_COPY_ANSWER_CARRIER, answer.update_id, answer.content!), at);
      const value = copied !== null && ofOne(answer.run_id) ? { ...copied, one_company: true as const } : copied;
      if (value !== null) {
        const piece = await versionPieceOf(pool, answer.run_id, answer.update_id);
        added.push(Object.freeze({ ...(piece === null ? {} : { piece }), update: Object.freeze({ update_seq: seq + 1, update_id: answer.update_id, kind: "MAIN_ANSWER" as const, position_ref: null,
          recorded_at: at, contributed_at: null, contributor: null }), value }));
      }
    } catch { /* A version that does not open is left out: the page's own answer of the moment stands. */ }
  }
  return Object.freeze(added);
}

/**
 * The end game and the notebook of a version of the copy's answer, kept with the dig that wrote it, as the piece a page's own version has. Null:
 * there is none, or it cannot be read now; the version is then served as its two texts, with the advice line of the page.
 */
async function versionPieceOf(pool: Pool, runId: string, version: string): Promise<PublicEndGamePiece | null> {
  try {
    const parts = new PostgresPathResultsRepository(pool);
    const endGame = await parts.readEndGame(runId, version);
    const notebook = endGame === null ? null : await parts.readNotebook(runId, version);
    return endGame === null || notebook === null ? null : versionPieceFrom(endGame, notebook);
  } catch (error) {
    console.error(JSON.stringify({ event: "api.private_copy.end_game_unread", diagnostic: error instanceof Error ? error.name : "UNKNOWN" }));
    return null;
  }
}

/** One pick as the copy keeps it: its author and words, and its suggestion id. */
export type PrivateCopyPickStored = Readonly<{ author: DigPickAuthor; text: string; suggestionId: string | null }>;

export type PrivateCopyJoin =
  | Readonly<{ outcome: "JOINED" | "ALREADY"; copy: OwnPrivateCopy }>
  | Readonly<{ outcome: "STRAYED" | "NOT_JOINED"; code: string }>;

/**
 * After the dig's run is made: it joins the person's copy by the reservation Start made before (the copy made now when there is none), its
 * material is sealed under its own key, and its picks are kept with Start's decision that nothing was typed. That decision is never kept for
 * a dig that holds private text (the copy had rows when it joined): 0256 refuses it, and so does this, before asking. Never throws. The join
 * is asked once more when the first ask fails. A run that cannot join its copy is kept as a stray of the page (STRAYED), which its owner
 * reads and deletes. A join that could not be asked answers NOT_JOINED: the reservation still names the run, and the runner's sweep finishes
 * the join (or keeps the stray) from it. Either way the run is never public; a later step that fails is logged by its code and the dig stays
 * on the copy.
 */
export async function joinPrivateCopyAtStart(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; childRunId: string; publicationRef: string;
  reservationId: string; picks: readonly DigPick[]; kept: readonly PrivateCopyPickStored[];
  nothingTyped: boolean; card?: PublicCard; openPoint?: PublicMaterial["open_point"]; now: Date; log?: (line: string) => void }>): Promise<PrivateCopyJoin> {
  const log = input.log ?? ((line: string) => console.error(line));
  const say = (code: string): void => { log(JSON.stringify({ kind: "DEBATEAI_PRIVATE_COPY_DIG", code })); };
  let joined: Awaited<ReturnType<PrivateCopyPorts["copies"]["joinReserved"]>>;
  try {
    joined = await ports.copies.joinReserved(input.ownerRef, input.reservationId, input.childRunId)
      .catch(() => ports.copies.joinReserved(input.ownerRef, input.reservationId, input.childRunId));
  } catch {
    say("PRIVATE_COPY_NOT_JOINED");
    return Object.freeze({ outcome: "NOT_JOINED", code: "PRIVATE_COPY_NOT_JOINED" });
  }
  if (joined.outcome !== "JOINED" && joined.outcome !== "ALREADY") {
    say(`PRIVATE_COPY_${joined.outcome}`);
    return Object.freeze({ outcome: joined.outcome === "STRAYED" ? "STRAYED" : "NOT_JOINED", code: `PRIVATE_COPY_${joined.outcome}` });
  }
  let copy: OwnHeldCopy | null = null;
  try {
    copy = await ports.copies.readOwnCopy(input.ownerRef, input.publicationRef);
    if (copy === null) throw new Error("PRIVATE_COPY_UNREAD");
    // The page's text revision first, then the page: a review step that lands after it makes the material out of date at once.
    const revision = await ports.copies.readOwnTextRevision(input.ownerRef, input.childRunId);
    if (revision === null) throw new Error("PRIVATE_COPY_UNREAD");
    // The copy's first dig reads the page as it is now; a later one the page as of the copy's moment with the copy's rows on top.
    const page = joined.digOrder === 1 ? await ports.readPublicPageForDig(input.publicationRef)
      : await ports.readPublicPageForDig(input.publicationRef, { asOf: asOfOf(copy), added: await privateCopyRowsOf(ports.pool, copy) });
    if (page === null) say("PRIVATE_COPY_PAGE_UNREAD");
    else {
      // The runner opens it as `PublicMaterialSchema` under the id the database gives back for the row (a uuid, in lower case).
      const materialId = input.childRunId.toLowerCase();
      // The card's text from the same read as the rest of the material (the admission read the page a moment before). A card that page no
      // longer shows (a whole review ran meanwhile) is left out, so the dig ends with its final reason before any AI call on the copy.
      const card = input.card === undefined ? undefined : await cardNowOf(page.debate, input.card) ?? undefined;
      const openPoint = openPointOnPage(page.debate, input.openPoint);
      const sealed = await sealedDigMaterial({ page, now: input.now, ...(card === undefined ? {} : { card }), ...(openPoint === undefined ? {} : { openPoint }), log,
        seal: materialSealer(ports.pool, input.childRunId, HELD_COPY_MATERIAL_CARRIER, materialId) });
      if (sealed === null) say("PRIVATE_COPY_NOT_SEALED");
      else {
        const recorded = await ports.copies.recordMaterial(input.ownerRef, materialId, input.childRunId, sealed.sealed, revision);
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
    ...(copy === null ? {} : { as_of: new Date(copy.rests_on_at).toISOString() }),
    ...(copy === null || shownDigsOf(copy).length === 0 ? {} : { dig_count: shownDigsOf(copy).length }),
    ...(state === undefined ? {} : { state }) }) });
}

/* ------------------------------------------------------------------------------------------------ the owner's reads and presses */

/**
 * Where each dig sits on the copy's debate, by its run, while the copy is open (ids and places only, never text): the place it was dug on,
 * the reference of the dig whose path that is, and its own rewrite's reference once written. Nothing while the copy is closed or gone.
 * `under_ref` is null on the debate's own paths, and a private parent's own rewrite once written. Under a public dig's path it is that row's
 * public reference as the page names it (`parent_public_ref`), never the row's internal id, which must never reach the browser; left out
 * when the reference is not known (the page then shows the dig on the debate's own path its place names).
 */
function digPlacesOf(copy: OwnHeldCopy | null): (runId: string) => Readonly<{ position_ref?: string; under_ref?: string | null; dig_ref?: string }> {
  if (copy === null || copy.state !== "OPEN") return () => ({});
  const ownRow = new Map<string, string>();
  for (const entry of copy.line) if (entry.kind === "DIG" && written(entry.state)) ownRow.set(entry.run_id.toLowerCase(), entry.update_id);
  const digs = new Map(copy.digs.map((dig) => [dig.dig_run_id.toLowerCase(), dig]));
  return (runId) => {
    const dig = digs.get(runId.toLowerCase());
    const own = ownRow.get(runId.toLowerCase());
    if (dig === undefined) return own === undefined ? {} : { dig_ref: own };
    // Under a public dig's row: the page's public reference of that row (0264), never its internal id; left out while it is not known.
    const under = dig.parent_kind === "PUBLIC" ? (dig.parent_update_id === null ? null : dig.parent_public_ref ?? undefined) : ownRow.get(dig.parent_run_id.toLowerCase());
    return { position_ref: dig.position_ref, ...(under === undefined ? {} : { under_ref: under }), ...(own === undefined ? {} : { dig_ref: own }) };
  };
}

/**
 * What a team review did to a copy, as its owner's reads give it (0269): how many of its digs are hidden, whether a text-changing review
 * ended after its oldest dig, and for a page closed for good when it was seen closed and the day it is due to be deleted. Only what the read
 * said; nothing for a read from before.
 */
function reviewFactsOf(facts: Readonly<{ hidden_by_review?: number; changed_by_review?: boolean; closed_at?: string; delete_on?: string }> | null) {
  if (facts === null) return {};
  return { ...(facts.hidden_by_review === undefined ? {} : { hidden_by_review: facts.hidden_by_review }),
    ...(facts.changed_by_review === undefined ? {} : { changed_by_review: facts.changed_by_review }),
    ...(facts.closed_at === undefined ? {} : { closed_at: new Date(facts.closed_at).toISOString() }),
    ...(facts.delete_on === undefined ? {} : { delete_on: facts.delete_on }) };
}

/** The closure facts a page with no copy carries itself: only those two, as nothing of a copy is left to count. */
const closureFactsOf = (page: OwnHeldPage): HeldCopyReviewFacts => ({ ...(page.closed_at === undefined ? {} : { closed_at: page.closed_at }),
  ...(page.delete_on === undefined ? {} : { delete_on: page.delete_on }) });

/** The digs of a copy a team review did not hide: the only ones its owner's page draws or counts. */
const shownDigsOf = (copy: OwnHeldCopy): OwnHeldCopy["digs"] => copy.digs.filter((dig) => dig.hidden_by_review !== true);

/** The copy's own state as its owner reads it: its moment, OPEN or UNDER_REVIEW and how many digs; none once its page is taken down. */
function ownPrivateCopyOf(copy: OwnHeldCopy | null): OwnPrivateCopy | null {
  if (copy === null || copy.state === "TAKEN_DOWN") return null;
  const shown = shownDigsOf(copy).length;
  const { closed_at: _closed, delete_on: _delete, ...open } = reviewFactsOf(copy);
  return OwnPrivateCopySchema.parse({ private_copy: true, public_ref: copy.publication_ref, as_of: new Date(copy.rests_on_at).toISOString(), state: copy.state,
    ...(shown === 0 ? {} : { dig_count: shown }), ...open });
}

/**
 * Everything the person keeps private on one public debate, for them only: "this debate is your private copy" (its moment and state), each
 * dig's state on it with whether it may be tried again, the strays, and the debate the Delete's confirmation names. Null when they keep
 * nothing there, so the answer is the same as for a debate nobody keeps a copy of.
 */
export async function privateCopyPageOf(ports: PrivateCopyPorts, ownerRef: string, publicationRef: string): Promise<PrivateCopyPage | null> {
  const page = await ports.copies.readOwnPage(ownerRef, publicationRef);
  if (page === null) return null;
  const copy = ownPrivateCopyOf(page.copy);
  // A copy whose public debate was taken down shows nothing of it, but is still there to delete: its state, its digs' states, the target.
  if (page.copy === null && page.strays.length === 0 && page.delete_target === null) return null;
  const stateOf = (outcome: string | null): PrivateCopyPage["digs"][number]["state"] =>
    outcome === "WRITTEN" ? "WRITTEN" : outcome === "PARTLY" ? "PARTLY" : "NOT_WRITTEN";
  const placeOf = digPlacesOf(page.copy);
  return PrivateCopyPageSchema.parse({ page_state: page.page_state, copy,
    // A dig a review hid is left out: no page draws it, and only `hidden_by_review` counts it.
    digs: page.copy === null ? [] : page.ends.filter((end) => end.hidden_by_review !== true).map((end) => ({ run_ref: end.run_id,
      state: end.ended ? stateOf(end.outcome) : "RUNNING",
      ...(end.ended && end.failure_code !== null ? { code: end.failure_code } : {}), can_retry: end.reopenable && copy?.state === "OPEN",
      ...placeOf(end.run_id) })),
    strays: page.strays.map((stray) => ({ run_ref: stray.run_id })), waiting: page.reserved, delete_target: page.delete_target,
    // With no copy left (only digs kept apart, or one being reserved), the closure's moment and deletion day are the page's own.
    ...reviewFactsOf(page.copy ?? closureFactsOf(page)) });
}

/** The most run ids 0265's read of the person's copy digs takes at once (held_copy.read_own_copy_digs refuses more). */
const PRIVATE_COPY_DIGS_READ_MAX = 1000;

/**
 * Of the run ids of one page of the person's own list, those that are digs of a copy of theirs (or reserved for one), each with the public
 * debate it belongs to (0265), so the list draws such a dig as part of its copy, never as a debate of its own. One read for the page, only
 * while the site offers copies; nothing is read for an empty page. A page past the read's bound, a read that fails, or one that answers null
 * (the request no longer the person's) is null: the rows go without the mark, a code is logged, and the caller knows nothing was read.
 */
export async function privateCopyDigsOf(ports: PrivateCopyPorts | undefined, ownerRef: string, runIds: readonly string[]): Promise<ReadonlyMap<string, string> | null> {
  const read = ports?.copies.readOwnCopyDigs;
  if (ports === undefined || !ports.offered || read === undefined || runIds.length === 0) return new Map();
  if (runIds.length > PRIVATE_COPY_DIGS_READ_MAX) {
    console.error(JSON.stringify({ event: "api.answers.private_copy_digs_unread", code: "PRIVATE_COPY_DIGS_TOO_MANY" }));
    return null;
  }
  try {
    const found = await read(ownerRef, runIds);
    if (found !== null) return found;
    console.error(JSON.stringify({ event: "api.answers.private_copy_digs_unread", code: "PRIVATE_COPY_DIGS_NOT_OWNER" }));
  } catch (error) {
    console.error(JSON.stringify({ event: "api.answers.private_copy_digs_unread", code: error instanceof Error && /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.message) ? error.message : "UNREAD" }));
  }
  return null;
}

/**
 * Of the run ids of one page of the person's own list, the digs of their copy that a review hid (lower case), which the list leaves out:
 * no page shows such a dig, and its row's line may be the line of the path it was dug on. Only the rows `named` says are digs of a copy
 * are asked; when that read could not be made (null), every row is, LIST_READS_AT_ONCE at a time, so a hidden dig is never listed because
 * a read failed. A check that fails fails the list, as it fails every other read of the dig's run. Only while the site offers copies.
 */
export async function hiddenCopyDigsOf(ports: PrivateCopyPorts | undefined, runIds: readonly string[],
  named: ReadonlyMap<string, string> | null): Promise<ReadonlySet<string>> {
  const hidden = new Set<string>();
  if (ports === undefined || !ports.offered) return hidden;
  const asked = [...new Set(runIds.map((runId) => runId.toLowerCase()))].filter((runId) => named === null || named.has(runId));
  let next = 0;
  const reader = async (): Promise<void> => {
    while (next < asked.length) {
      const runId = asked[next]!;
      next += 1;
      if ((await ports.digOfRun(runId))?.hidden_by_review === true) hidden.add(runId);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIST_READS_AT_ONCE, asked.length) }, reader));
  return hidden;
}

/**
 * The one code line for a check of whether a run is a dig a review hid that could not be made: the failure's own code when it is one (as
 * PRIVATE_COPY_READ_LIMIT when the read ran past its limit), else UNREAD, never the failure's text.
 */
export function logHiddenDigUnread(error: unknown): void {
  const code = error instanceof Error && /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.message) ? error.message : "UNREAD";
  console.error(JSON.stringify({ event: "api.private_copy.hidden_dig_unread", code }));
}

/** How many public debates' questions the list reads at once, as the public list of debates reads its pages. */
const LIST_READS_AT_ONCE = 4;

const isoOf = (value: string): string => new Date(value).toISOString();

/**
 * The person's private copies for "My questions" (0264's list): one line per public debate they keep something private on, newest
 * activity first, at most WEB_CONTRACT_LIMITS.privateCopyListMax. Each line whose public debate anyone can read right now is titled with its question, read
 * by the public read itself (which serves nothing of a page under review or taken down, and applies a review's corrections), at most
 * LIST_READS_AT_ONCE at a time and all within PRIVATE_COPY_READ_LIMIT_MS: a question not read by then, or whose read fails, is
 * left out and the line is still listed. No read is started once that limit has passed; one already started may still finish, unseen. A
 * list that cannot be read throws, and so does a null list: the database answers an empty list for a person with nothing, so null means
 * the request was no longer the person's.
 */
export async function privateCopyListOf(ports: PrivateCopyPorts, ownerRef: string): Promise<PrivateCopyList> {
  const list = await ports.copies.listOwnCopies(ownerRef);
  if (list === null) throw new Error("PRIVATE_COPY_LIST_UNREAD");
  const entries = list.copies.slice(0, WEB_CONTRACT_LIMITS.privateCopyListMax);
  const open = entries.filter((entry) => entry.page_state === "OPEN").map((entry) => entry.publication_ref);
  const questions = new Map<string, string>();
  const deadline = Date.now() + PRIVATE_COPY_READ_LIMIT_MS;
  let next = 0;
  const reader = async (): Promise<void> => {
    while (next < open.length) {
      const ref = open[next]!;
      next += 1;
      const left = deadline - Date.now();
      if (left <= 0) return;
      try {
        const debate = await withinLimit(ports.readPublicDebate(ref), left);
        if (debate !== null && debate.public_ref.toLowerCase() === ref.toLowerCase()) questions.set(ref, debate.question);
      } catch {
        // Listed without its question.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIST_READS_AT_ONCE, open.length) }, reader));
  return PrivateCopyListSchema.parse({
    copies: entries.map((entry) => {
      const question = questions.get(entry.publication_ref);
      return { public_ref: entry.publication_ref, page_state: entry.page_state, copy: entry.copy,
        ...(entry.copy === "LIVE" && entry.made_at !== null ? { made_at: isoOf(entry.made_at) } : {}),
        ...(entry.copy === "LIVE" && entry.rests_on_at !== null ? { as_of: isoOf(entry.rests_on_at) } : {}),
        dig_count: entry.dig_count, running: entry.running, waiting: entry.waiting, stray_count: entry.stray_count, left_count: entry.left_count,
        last_activity_at: isoOf(entry.last_activity_at), ...(question === undefined ? {} : { question }), ...reviewFactsOf(entry) };
    }),
    more: list.more || list.copies.length > WEB_CONTRACT_LIMITS.privateCopyListMax
  });
}

/**
 * The copy as a debate, in the public debate's own read shape: the public page as it was at the copy's moment (its changes up to the one the
 * copy rests on, the reports by then, today's review corrections) with the copy's own rows on top. NOT_FOUND: no copy of the person's (or
 * its page taken down); UNDER_REVIEW: the public debate is hidden for a review and the copy is closed, nothing of it shown; UNREAD: a part
 * could not be read just now.
 */
export async function privateCopyDebateOf(ports: PrivateCopyPorts, ownerRef: string, publicationRef: string):
  Promise<Readonly<{ kind: "DEBATE"; copy: OwnPrivateCopy; debate: PublicDebate; ownRefs: readonly string[] }> | Readonly<{ kind: "NOT_FOUND" | "UNDER_REVIEW" | "UNREAD" }>> {
  return privateCopyDebateFrom(ports, await ports.copies.readOwnCopy(ownerRef, publicationRef));
}

/**
 * The copy as a debate (`privateCopyDebateOf`), from the person's copy as already read (`readOwnCopy`). What a team review hid from the copy
 * is in neither part: the public part is read with today's review corrections and rows taken off, and the copy's read leaves out the rows and
 * main-answer versions of the digs a review hid (0269). The copy's page, a later dig's material and a dig's brief inside the copy all read it.
 */
export async function privateCopyDebateFrom(ports: PrivateCopyPorts, copy: OwnHeldCopy | null):
  Promise<Readonly<{ kind: "DEBATE"; copy: OwnPrivateCopy; debate: PublicDebate; ownRefs: readonly string[] }> | Readonly<{ kind: "NOT_FOUND" | "UNDER_REVIEW" | "UNREAD" }>> {
  const facts = ownPrivateCopyOf(copy);
  if (copy === null || facts === null) return Object.freeze({ kind: "NOT_FOUND" as const });
  if (copy.state === "UNDER_REVIEW") return Object.freeze({ kind: "UNDER_REVIEW" as const });
  const rows = await privateCopyRowsOf(ports.pool, copy);
  const debate = await ports.readPublicDebateAsOf(copy.publication_ref, asOfOf(copy), rows);
  // The copy's own path rows, by the reference the debate names them with: the page says they are the person's private digs.
  const ownRefs = Object.freeze(rows.filter((row) => row.update.kind === "PATH").map((row) => row.update.update_id));
  return debate === null ? Object.freeze({ kind: "UNREAD" as const }) : Object.freeze({ kind: "DEBATE" as const, copy: facts, debate, ownRefs });
}

/**
 * An open point of the page's answer, by its words, dug with "Keep this dig private": the person's live copy must show it too, for its answer can
 * be another version than the page's. Null: it does, or there is no live copy (the dig then makes one from the page as it is now), or the copy
 * is closed or under review, which its reservation says. The refusal to send otherwise, before anything is reserved or charged.
 */
export async function privateCopyPointRefusal(ports: PrivateCopyPorts, ownerRef: string, publicationRef: string, text: string): Promise<PrivateCopyRefusal | null> {
  const read = await privateCopyDebateOf(ports, ownerRef, publicationRef).catch(() => Object.freeze({ kind: "UNREAD" as const }));
  if (read.kind === "DEBATE") return openTextsOf(read.debate.end_game).has(text) ? null : "KEEP_PRIVATE_PLACE_NEWER";
  return read.kind === "UNREAD" ? "PRIVATE_COPY_UNAVAILABLE" : null;
}

/**
 * The copy a dig's brief is signed for (./start-step/signing.ts): which copy, its version, the page change it rests on, and the page's text
 * revision (0265's held_copy.text_revision: the newest review step that removed, put back, corrected or hid a report on the public debate).
 * A brief signed for one copy vouches for a dig of that copy only, never for a public dig or another copy of the same page (the person's
 * earlier one, deleted), and only until a review changes what the copy shows: after one, its words may come from text the copy no longer
 * shows, so Start finds it out of date and the page asks again.
 */
export type PrivateCopyBriefScope = Readonly<{ copyId: string; version: number; restsOnSeq: number; textRevision: number }>;
export const privateCopyBriefScopeOf = (copy: Pick<OwnHeldCopy, "copy_id" | "version" | "rests_on_seq">, textRevision: number): PrivateCopyBriefScope =>
  Object.freeze({ copyId: copy.copy_id.toLowerCase(), version: copy.version, restsOnSeq: copy.rests_on_seq, textRevision });

/**
 * The scope of the person's live copy for a dig's brief: the copy as read, with the page's text revision read now through one of the copy's
 * digs (0266's read_own_text_revision answers it for any dig of the person's live copy: it is the page's, not the dig's). The brief reads it
 * before any copy text it is written from, so a review that lands between the two makes the brief out of date, never the other way round.
 * Throws when it cannot be read (a read that fails, or the copy deleted meanwhile): no brief is signed for a copy whose revision is unknown.
 */
export async function privateCopyBriefScopeRead(ports: PrivateCopyPorts, ownerRef: string, copy: OwnHeldCopy): Promise<PrivateCopyBriefScope> {
  // The copy's first dig (dig_order 1). A live copy always has it: 0256 and 0262 make the copy and its first dig in one statement's
  // transaction, the copy names that dig's run (first_run_id, ON DELETE CASCADE) so the copy goes when its run goes, and no door deletes
  // a dig row of a live copy on its own (0256's guard_record). A copy is never made for a reservation that waits, nor for a stray.
  const dig = [...copy.digs].sort((a, b) => a.dig_order - b.dig_order)[0];
  const revision = dig === undefined ? null : await ports.copies.readOwnTextRevision(ownerRef, dig.dig_run_id);
  if (revision === null) throw new Error("PRIVATE_COPY_REVISION_UNREAD");
  return privateCopyBriefScopeOf(copy, revision);
}

/**
 * The person's own private dig whose rewrite a place of the copy names (`dig_ref`, the copy's own row the page names its paths under): its
 * run, as the copy's read gives it, while its rewrite is written and no review hid it; null for any other reference (a public dig's).
 */
export function privateCopyOwnDigOf(copy: OwnHeldCopy, digRef: string): Readonly<{ runId: string; digLevel: number }> | null {
  const row = copy.line.find((entry) => entry.kind === "DIG" && written(entry.state) && entry.update_id.toLowerCase() === digRef.toLowerCase());
  const dig = row === undefined ? undefined : copy.digs.find((one) => one.dig_run_id.toLowerCase() === row.run_id.toLowerCase());
  return dig === undefined || dig.hidden_by_review === true ? null : Object.freeze({ runId: dig.dig_run_id, digLevel: dig.dig_level });
}

/** The reference of the person's own private dig's written rewrite on the copy (the place the page names its paths under); null when none shows. */
export function privateCopyOwnRowOf(copy: OwnHeldCopy, runId: string): string | null {
  const dig = copy.digs.find((one) => one.dig_run_id.toLowerCase() === runId.toLowerCase());
  if (dig === undefined || dig.hidden_by_review === true) return null;
  // The newest written one, as the copy's page names the dig's place (`digPlacesOf`).
  return copy.line.filter((entry) => entry.kind === "DIG" && written(entry.state) && entry.run_id.toLowerCase() === runId.toLowerCase()).at(-1)?.update_id ?? null;
}

/** What a dig's AIs read, the words only: the material with its keys in order and without the moment it was built (`as_of`). */
function materialWordsOf(material: unknown): string {
  const ordered = (value: unknown): unknown => Array.isArray(value) ? value.map(ordered)
    : value !== null && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered((value as Record<string, unknown>)[key])]))
    : value;
  const { as_of: _moment, ...words } = (material !== null && typeof material === "object" ? material : {}) as Record<string, unknown>;
  return createHash("sha256").update(JSON.stringify(ordered(words))).digest("hex");
}

/** The page as it reads now, as Start reads it for a dig's material: as of the copy's moment, with the rows of the digs made on the copy before it. */
async function pageNowOf(ports: PrivateCopyPorts, copy: OwnHeldCopy, publicationRef: string, runId: string): Promise<PublicPageForDig | null> {
  const dig = copy.digs.find((one) => one.dig_run_id.toLowerCase() === runId.toLowerCase());
  if (dig === undefined) return null;
  const before = new Set(copy.digs.filter((one) => one.dig_order < dig.dig_order).map((one) => one.dig_run_id.toLowerCase()));
  const earlier: OwnHeldCopy = { ...copy, line: copy.line.filter((entry) => before.has(entry.run_id.toLowerCase())),
    answers: copy.answers.filter((answer) => before.has(answer.run_id.toLowerCase())) };
  return ports.readPublicPageForDig(publicationRef, { asOf: asOfOf(copy), added: dig.dig_order === 1 ? [] : await privateCopyRowsOf(ports.pool, earlier) });
}

/** A dig's material, sealed under its own key and bound to the id of the row that keeps it. */
const materialSealer = (pool: Pool, runId: string, carrier: typeof HELD_COPY_MATERIAL_CARRIER | typeof HELD_COPY_FRESH_MATERIAL_CARRIER, materialId: string) =>
  (material: PublicMaterial): Promise<WebSealed | null> => withRunContentLease(pool, [runId], () => encryptAttestedContentForRun(pool, runId, carrier, materialId, material));

/** The card a dig's material carries (a dig on a card under the main question), read from that material; undefined for any other dig. */
function cardOfMaterial(material: unknown): PublicCard | undefined {
  const card = material !== null && typeof material === "object" ? (material as { card?: unknown }).card : undefined;
  if (card === null || typeof card !== "object") return undefined;
  const { place, text } = card as { place?: unknown; text?: unknown };
  return typeof place === "string" && typeof text === "string" ? Object.freeze({ place, text }) : undefined;
}

/** The open point of a path a dig's material carries, read from that material; undefined for any other dig. */
function openPointOfMaterial(material: unknown): PublicMaterial["open_point"] {
  const point = material !== null && typeof material === "object" ? (material as { open_point?: unknown }).open_point : undefined;
  const { text, path_id: path } = (point ?? {}) as { text?: unknown; path_id?: unknown };
  return typeof text === "string" && typeof path === "string" ? { text, path_id: path } : undefined;
}

/** Whether the page itself shows a card's text: what would change the answer ("w"), an objection ("o:<n>"), an open point of its answer ("op:<digest>"). */
const onPageItself = (place: string): boolean => place === "w" || place.startsWith("o:") || PUBLIC_OPEN_POINT_PLACE.test(place);

/**
 * A card's text as the page reads now: whatever the page itself shows (`onPageItself`) is read again from it, as a
 * review may have corrected or removed it; a path left out before Start has no public text, so the text kept for it stands. Null: the page no longer
 * shows that card.
 */
async function cardNowOf(page: PublicDebate, card: PublicCard): Promise<PublicCard | null> {
  if (!onPageItself(card.place)) return card;
  const text = await cardTextOf(page, card.place, undefined);
  return text.length === 0 ? null : Object.freeze({ place: card.place, text });
}

/**
 * 0265: before a "try again" re-opens a dig, what its AIs read is brought up to the page as it reads now, only when the database says a
 * review changed the page after the dig's newest material (otherwise nothing is read). The page is then built as Start builds it, with the
 * dig's card as the page reads now (`cardNowOf`; a card the page no longer shows is left out, so the dig ends with its final reason, the card
 * unread), and compared, words only, with that material opened: the same words are
 * confirmed (the next round replays what is already paid for), other words are sealed again as fresh material beside the old. Both are
 * written with the page's text revision the page was read at, so a review step landing meanwhile makes the door refuse (READ_AGAIN). KEPT
 * when nothing was needed or it is done; FAILED when it could not be done (nothing re-opened then, so no retry is used up).
 */
async function materialAfterReview(ports: PrivateCopyPorts, copy: OwnHeldCopy, input: Readonly<{ ownerRef: string; publicationRef: string; runId: string; now: Date;
  log?: (line: string) => void }>): Promise<"KEPT" | "FAILED" | "NONE"> {
  const { readOwnNewestMaterial: readNewest, confirmMaterial: confirm, recordFreshMaterial: recordFresh } = ports.copies;
  if (readNewest === undefined || confirm === undefined || recordFresh === undefined) return "KEPT";
  try {
    const newest = await readNewest(input.ownerRef, input.runId);
    // None left: its page text was deleted after a review or a closure (0269), so it is kept again from the page as it is now.
    if (newest === null) return "NONE";
    if (!newest.reviewed) return "KEPT";
    const page = await pageNowOf(ports, copy, input.publicationRef, input.runId);
    if (page === null) return "FAILED";
    const kept = await withRunContentLease(ports.pool, [input.runId], () => decryptContentForRun<unknown>(ports.pool, input.runId,
      newest.fresh ? HELD_COPY_FRESH_MATERIAL_CARRIER : HELD_COPY_MATERIAL_CARRIER, newest.material_id, newest.content, null));
    const keptCard = cardOfMaterial(kept);
    const card = keptCard === undefined ? null : await cardNowOf(page.debate, keptCard);
    const openPoint = openPointOnPage(page.debate, openPointOfMaterial(kept));
    // Sealed before it is compared: only a sealed copy tells whether it fits, and what is compared is what would be kept.
    const materialId = randomUUID();
    const fresh = await sealedDigMaterial({ page, now: input.now, ...(card === null ? {} : { card }), ...(openPoint === undefined ? {} : { openPoint }), ...(input.log === undefined ? {} : { log: input.log }),
      seal: materialSealer(ports.pool, input.runId, HELD_COPY_FRESH_MATERIAL_CARRIER, materialId) });
    if (fresh === null) return "FAILED";
    if (materialWordsOf(kept) === materialWordsOf(fresh.material)) {
      const confirmed = await confirm(input.ownerRef, input.runId, newest.material_id, newest.text_revision);
      return confirmed === "CONFIRMED" || confirmed === "NOT_REVIEWED" ? "KEPT" : "FAILED";
    }
    const recorded = await recordFresh(input.ownerRef, materialId, input.runId, fresh.sealed, newest.text_revision);
    return recorded === "RECORDED" || recorded === "NOT_REVIEWED" ? "KEPT" : "FAILED";
  } catch {
    return "FAILED";
  }
}

/**
 * The first material of a dig whose round ended because it was never kept, built and kept before its "try again" re-opens it, as Start
 * builds it: the page's text revision first, then the page, then the card (a dig on a card under the main question): read from the page for
 * what the page itself shows (`onPageItself`), from the debate's owner's own list for a path left out before Start (`leftOutText`, the reader Start uses). KEPT: kept, or
 * nothing to keep (the door decides); FAILED: a read or the seal failed, which may pass (nothing re-opened). A card that can never be read (the
 * page or the owner's list no longer has it) is left out of the material, so the dig ends with its final reason, the card unread. The words of an
 * open point that belongs to a path are not known here and are left out too: the dig is then one on that path.
 */
async function firstMaterial(ports: PrivateCopyPorts, copy: OwnHeldCopy, input: Readonly<{ ownerRef: string; publicationRef: string; runId: string;
  now: Date; leftOutText?: (rootRunId: string, place: string) => Promise<string | null>; log?: (line: string) => void }>): Promise<"KEPT" | "FAILED"> {
  try {
    const revision = await ports.copies.readOwnTextRevision(input.ownerRef, input.runId);
    if (revision === null) return "KEPT";
    const page = await pageNowOf(ports, copy, input.publicationRef, input.runId);
    if (page === null) return "FAILED";
    const dig = copy.digs.find((one) => one.dig_run_id.toLowerCase() === input.runId.toLowerCase());
    const place = dig === undefined ? null : publicAddedPathPlaceOf(dig.position_ref);
    let card: PublicCard | null = null;
    if (place !== null) {
      const text = onPageItself(place) ? await cardTextOf(page.debate, place, undefined)
        : (await input.leftOutText?.(copy.root_run_id, place))?.trim() ?? "";
      card = text.length === 0 ? null : Object.freeze({ place, text });
    }
    // The first material is bound to the dig's own id, as Start binds it.
    const materialId = input.runId.toLowerCase();
    const first = await sealedDigMaterial({ page, now: input.now, ...(card === null ? {} : { card }), ...(input.log === undefined ? {} : { log: input.log }),
      seal: materialSealer(ports.pool, input.runId, HELD_COPY_MATERIAL_CARRIER, materialId) });
    if (first === null) return "FAILED";
    const recorded = await ports.copies.recordMaterial(input.ownerRef, materialId, input.runId, first.sealed, revision);
    return recorded === "NOT_LIVE" ? "FAILED" : "KEPT";
  } catch {
    return "FAILED";
  }
}

/**
 * A dig's "try again", for its owner: re-opened by 0262's door, which decides whether a later try can get past what stopped it (since 0265 a
 * round the page ended uses up none of the person's retries). Before the re-open, what its AIs read is made ready: kept for the first time
 * when it never was (`firstMaterial`), else brought up to the page as it reads now when a review changed it (`materialAfterReview`). When
 * that cannot be done just now, nothing is re-opened, no retry is used, and the answer is UNAVAILABLE (try again in a moment); a page or
 * public read that keeps failing keeps that answer. `leftOutText`: the reader of the debate's owner's own list, as Start's.
 */
export async function privateCopyRetry(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; publicationRef: string; runId: string; now: Date;
  leftOutText?: (rootRunId: string, place: string) => Promise<string | null>; log?: (line: string) => void }>): Promise<PrivateCopyRetryAnswer | "NOT_FOUND" | "UNAVAILABLE"> {
  const page = await ports.copies.readOwnPage(input.ownerRef, input.publicationRef);
  const end = page?.ends.find((one) => one.run_id.toLowerCase() === input.runId.toLowerCase());
  const copy = page?.copy ?? null;
  if (page === null || end === undefined || copy === null) return "NOT_FOUND";
  // A dig a team review hid is never tried again while it is: nothing is built, re-opened or used.
  if (end.hidden_by_review === true) return PrivateCopyRetryAnswerSchema.parse({ state: "HIDDEN_BY_REVIEW" });
  if (end.ended && end.reopenable && copy.state === "OPEN") {
    const reviewed = end.failure_code === "HELD_COPY_MATERIAL_UNREAD" ? "NONE" : await materialAfterReview(ports, copy, input);
    // No material is left (never kept, or its page text was deleted after a review): it is kept now, as Start keeps it.
    const ready = reviewed === "NONE" ? await firstMaterial(ports, copy, input) : reviewed;
    if (ready === "FAILED") {
      (input.log ?? ((line: string) => console.error(line)))(JSON.stringify({ kind: "DEBATEAI_PRIVATE_COPY_DIG", code: "PRIVATE_COPY_MATERIAL_FAILED" }));
      return "UNAVAILABLE";
    }
  }
  const reopened = await ports.copies.reopenDig(input.ownerRef, input.publicationRef, input.runId);
  if (reopened === "NOT_FOUND") return "NOT_FOUND";
  return PrivateCopyRetryAnswerSchema.parse({ state: reopened });
}

/**
 * The copy's one Delete, for its owner, under one confirmation: every dig debate of the copy and every stray of the page go, with every row
 * of the copy. DELETED when all are finished now; DELETING when all are marked and some are left to the background pass (nothing of them can
 * be read); WAIT_RUNNING while a dig of it runs (nothing deleted, the confirmation unused); WAIT_REVIEW while the public debate is hidden for
 * a review (0265: nothing deleted, the confirmation unused, asked before the confirmation is even looked at and refused again by the
 * database); NOT_CONFIRMED when it could not go ahead just now
 * (nothing deleted); NOT_FOUND when nothing of the page is kept private for them. Whether anything is left is read again afterwards, so
 * the answer never says "deleting" for something still there.
 */
export async function privateCopyDelete(ports: PrivateCopyPorts, input: Readonly<{ ownerRef: string; userId: string; sessionId: string;
  publicationRef: string; grantToken: string; source: Readonly<{ ip: string; userAgent: string; requestId: string }> }>): Promise<PrivateCopyDeleteAnswer> {
  const answer = (state: PrivateCopyDeleteAnswer["state"], count: number): PrivateCopyDeleteAnswer => PrivateCopyDeleteAnswerSchema.parse({ state, dig_count: count });
  const page = await ports.copies.readOwnPage(input.ownerRef, input.publicationRef);
  if (page === null || page.delete_target === null) return answer("NOT_FOUND", 0);
  const runs = page.ends.length + page.strays.length;
  if (page.page_state === "UNDER_REVIEW") return answer("WAIT_REVIEW", 0);
  if (ports.erase === undefined) return answer("NOT_CONFIRMED", 0);
  const outcome = await ports.erase({ publicationRef: input.publicationRef, runId: page.delete_target, userId: input.userId, ownerRef: input.ownerRef,
    sessionId: input.sessionId, grantTokenHash: hashToken("step-up-grant", input.grantToken), source: input.source });
  if (outcome === "CLEANED" || outcome === "ERASED") return answer("DELETED", runs);
  if (outcome === "RUNNING") return answer("WAIT_RUNNING", 0);
  if (outcome === "UNDER_REVIEW") return answer("WAIT_REVIEW", 0);
  const left = await ports.copies.readOwnPage(input.ownerRef, input.publicationRef).catch(() => page);
  return left === null ? answer("DELETING", runs) : answer("NOT_CONFIRMED", 0);
}
