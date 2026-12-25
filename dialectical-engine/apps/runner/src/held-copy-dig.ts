import { randomUUID } from "node:crypto";
import { PublicMaterialSchema, isPublicAddedPathRef, readingLevelOf, type PublicMaterial, type PublicMaterialPath, type StoryFate } from "@debateai/contract";
import {
  PATH_RESULT_CARRIERS, PostgresDigPicksRunnerRepository, PostgresPathResultsRepository, RunRepository, decryptContentForRun, encryptAttestedContentForRun, withRunContentLease, type MainAnswerUpdateRead, type PathLineEntry,
  type Pool, type WebSealed
} from "@debateai/db";
import { TypedDomainError, teamAlarm } from "@debateai/kernel";
import type { StoryWriteInput } from "@debateai/story";
import {
  HELD_COPY_ANSWER_CARRIER, HELD_COPY_FRESH_MATERIAL_CARRIER, HELD_COPY_INPUT_CARRIER, HELD_COPY_LINE_CARRIER, HELD_COPY_MATERIAL_CARRIER, PostgresHeldCopyRunnerRepository,
  type HeldCopyDigForRunner, type HeldCopyLineEntry
} from "../../../packages/db/src/held-copy.js";
import { MAIN_ANSWER_COPY_OUTDATED } from "./dig-retry.js";
import type { CopyDigFacts } from "./empty-dig.js";
import { settlesOpenPoint } from "./end-game-after-dig.js";
import type { InvestigationCloseInput } from "./investigation-close.js";
import type { DossierDig, DossierSource } from "./investigation-dossier.js";
import { DIG_RESULT_RETRY, climbFrom, writePublicDigLevel, type MainAnswerContent, type TreeUpdatePorts, type TreeUpdateSettings } from "./path-climb.js";
import { childStatementOf, type PathRewriteDigPath, type PathRewriteParentPath } from "./path-rewrite-material.js";
import { digPathsOf, holdDigPassages, type PathRewriteContent, type PathRewriteDig, type PathRewriteRunnerSettings, type StepLease } from "./path-rewrite.js";
import { digPathsForStore, postgresPathRewriteSources, storedDigPathsOf, storedResultDigPathsOf } from "./path-rewrite-sources.js";
import { releaseRunPassages } from "./passage-record.js";
import type { PublicTreeRunnerSettings } from "./public-contribution.js";
import { readPublicDigChecked, readPublicDigSources } from "./public-dig-sources.js";
import { noOwnPages, ownFindingsOf, publicEndGameBasisOf, publicItemsBeforeOf, publicPointDugOf, sealedPartsOf, settlesMemberOf, versionPartsOf, type StoredPathRewriteText, type VersionFound } from "./public-end-game.js";
import {
  addedCardPathOf, dossierFromMaterial, extractsOfPath, pageAnswerOf, pointsOfPath, publicEndGameInputOf, publicLanguageOf, publicPathOf, rootPathOf, segmentsOf, textOfContent,
  withReadingLevel, type NewerTexts, type RowText
} from "./public-tree-sources.js";
import { DIG_PAGE_WAIT_MS, digEndGameOfAskContract, wishOf, type DigWish } from "./result-debate.js";
import type { ReviewSeen } from "./review-look.js";
import { readReplayBook, readTrySubjects, waiveRedoneCalls } from "./run-replay.js";

/**
 * A DIG KEPT PRIVATE ON A PUBLIC DEBATE (migration 0256): the person's own copy of the debate. Start joined the dig to the copy and sealed,
 * under the dig's key, what its AIs read (`held_copy.material`: the page as of the copy's moment, with the copy's own rows in it). Once the
 * dig's own debate settles, this branch does on the copy what a public dig does on the page, with today's code and new ports:
 *  1. the dig's rewrite of the path it dug (`writePublicDigLevel`, step 0 of the copy's line);
 *  2. the climb through every path above it ON THE COPY, through earlier private digs too (`climbFrom`);
 *  3. the copy's main answer.
 * Each row is written through 0256's runner doors onto the copy's own line, sealed under the dig's key, on the copy's newest text: the
 * copy's newest finished row of that path, else the page as of the copy's moment (the line's front, as 0138's rule gives it on the page).
 *
 * WHAT IT NEVER DOES: take a turn on a shared line, write under the debate owner's key or into the page's own main-answer rows, make or settle a
 * public contribution, run the one check, or touch anything the page, its list, its card states or its counts read. Every port below reads
 * the dig's own material and the copy's own rows, and writes only through `held_copy`.
 *
 * MONEY: every call names the dig's run, on the same never-walled seams a public dig's rewrite, climb and main answer use (PATH_CLIMB and
 * ANSWER_UPDATE); no check is asked, so none is paid. A runner that stops goes on from the rows already there: a row written is walked free,
 * and each call already answered is replayed from the record, free (path-climb.ts "RESUMING").
 *
 * HIDDEN FOR A REVIEW (0265): no work goes on for the copy. The copy's doors answer HIDDEN and write nothing, and the dig waits, with no
 * give-up clock and no end, until the review ends; then it goes on from the rows already there. When the review changed what the dig's AIs
 * read (a sentence corrected, a dig removed or put back, a report hidden) after its material was sealed, it never goes on with the old
 * material: its round is closed with HELD_COPY_PAGE_REVIEWED, and its owner's "try again" seals new material from the page as it reads now.
 *
 * CLOSED: once the page is closed for good (taken down, or kept hidden by the team's decision), the dig is closed cleanly (0265's close: a
 * FAILED row for each turn left with no row, its round's end and its end mark, code HELD_COPY_PAGE_CLOSED), so the copy's Delete is never
 * held up by it; once the copy was deleted nothing more is written.
 *
 * ONE RUNNER PER DIG (0265): a dig is advanced only under a hold of the database's, taken before it is advanced and given back after; a hold
 * left by a runner that stopped ends by itself. A runner that does not get the hold does nothing for that dig this time. It never rejects;
 * logs codes and ids only.
 */

const BARE_STEP: StepLease = (use) => use();
const LOG_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
function codeOf(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/u.test(code)) return `DATABASE:${code}`;
  return error instanceof Error && LOG_ERROR_NAME.test(error.name) ? error.name : "UNTYPED";
}
const unread = (what: string): never => { throw new TypedDomainError("HELD_COPY_SOURCE_UNREAD", what); };
/** The code a copy's door answers HIDDEN with (0265): the debate is hidden for a review, so the dig waits; never a failure. */
export const HELD_COPY_UNDER_REVIEW = "HELD_COPY_UNDER_REVIEW" as const;
const underReview = (): never => { throw new TypedDomainError(HELD_COPY_UNDER_REVIEW, "The public debate is hidden for a review: the dig waits"); };
/**
 * The code a copy's door answers REVIEWED with (0265): a review changed the public debate after the material the write was built from, so
 * nothing is written and the round ends as reviewed.
 */
export const HELD_COPY_MATERIAL_REVIEWED = "HELD_COPY_MATERIAL_REVIEWED" as const;
const reviewed = (): never => { throw new TypedDomainError(HELD_COPY_MATERIAL_REVIEWED, "A review changed the page after the dig's material"); };
/** What a look between a turn's calls hands on (./review-look.ts): the very error the copy's door would leave the pass with. */
const leaves = (door: () => never): ReviewSeen => {
  try { return door(); } catch (error) { return Object.freeze({ kind: "LEAVES" as const, error: error as Error }); }
};
/** How many attempts a step of a copy's dig may have: its first round and six re-opens (0265: the rounds a page ended use up no retry). */
const HELD_COPY_STEP_ATTEMPTS = 7;
const same = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase();
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const finished = (state: string): boolean => state === "READY" || state === "READY_WITH_RESERVATION";

/**
 * What the dig's AIs read, as Start sealed it under the dig's key, or as its owner's "try again" sealed it again after a review (0265's
 * newest): NONE when the copy holds none (deleted, taken down, or never written), MALFORMED when what is there is not of the page's material
 * shape (no later try reads it otherwise). `reviewed`: a review changed the public debate after it was sealed, so it is not to be read. A
 * store that cannot be read throws.
 */
export async function readHeldMaterial(pool: Pool, digRunId: string):
  Promise<Readonly<{ kind: "READ"; material: PublicMaterial; reviewed: boolean }> | Readonly<{ kind: "NONE" | "MALFORMED" | "DROPPED" }>> {
  const row = await new PostgresHeldCopyRunnerRepository(pool).readNewestMaterial(digRunId);
  if (row === null) return Object.freeze({ kind: "NONE" as const });
  // Its page text was deleted after a review or a closure (0269): out of date, as a reviewed material is.
  if (row.material_id === null) return Object.freeze({ kind: "DROPPED" as const });
  const carrier = row.fresh ? HELD_COPY_FRESH_MATERIAL_CARRIER : HELD_COPY_MATERIAL_CARRIER;
  const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, carrier, row.material_id, row.content, null));
  const parsed = PublicMaterialSchema.safeParse(opened);
  return parsed.success ? Object.freeze({ kind: "READ" as const, material: parsed.data, reviewed: row.reviewed }) : Object.freeze({ kind: "MALFORMED" as const });
}
/**
 * What the page such a dig was started on was asked for (the end game, stage 2, Task 20), and nothing else of the copy. No wish when the
 * material is not to be read (a review changed the page after it, or its text was deleted since) or is not of the page's form: no later look
 * would find one.
 */
export async function heldDigWish(pool: Pool, digRunId: string): Promise<DigWish> {
  const read = await readHeldMaterial(pool, digRunId);
  if (read.kind === "NONE") return "NOT_JOINED_YET";
  return Object.freeze({ wish: read.kind === "READ" && !read.reviewed ? wishOf(read.material) : null });
}
/** What the dig's AIs read; null when there is none to read (`readHeldMaterial`'s NONE or MALFORMED). */
export async function openHeldMaterial(pool: Pool, digRunId: string): Promise<PublicMaterial | null> {
  const read = await readHeldMaterial(pool, digRunId);
  return read.kind === "READ" ? read.material : null;
}

/** A dig's own paths as its settled run stored them on the copy, under its own key; null when none is stored. */
export async function readHeldInput(pool: Pool, digRunId: string): Promise<Readonly<{ workItemId: string; digPaths: readonly PathRewriteDigPath[] }> | null> {
  const row = await new PostgresHeldCopyRunnerRepository(pool).readInput(digRunId);
  if (row === null) return null;
  const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, HELD_COPY_INPUT_CARRIER, digRunId.toLowerCase(), row.content, null));
  const own = postgresPathRewriteSources(pool);
  const stored = storedDigPathsOf(opened);
  const extracts = own.digExtractsOf === undefined ? new Map() : await own.digExtractsOf(digRunId, stored.flatMap((path) => path.points.map((point) => point.id)));
  return Object.freeze({ workItemId: row.work_item_id, digPaths: storedDigPathsOf(opened, extracts) });
}

/**
 * A dig's own paths for its rewrite: as its settled run stored them on the copy, else rebuilt from what its run stored of its result (a
 * runner that stopped, or a read that failed, before the after-settle branch stored them). NOT_YET: none yet while one of its paths is
 * answered (ours, for a later try). NOTHING: nothing stored and nothing answered (its own debate failed, or found no path): there is
 * nothing to write from, now or later.
 */
export async function heldOwnInputOf(pool: Pool, digRunId: string): Promise<Readonly<{ kind: "PATHS"; digPaths: readonly PathRewriteDigPath[] }>
  | Readonly<{ kind: "NOT_YET" | "NOTHING" }>> {
  const stored = await readHeldInput(pool, digRunId);
  if (stored !== null && stored.digPaths.length > 0) return Object.freeze({ kind: "PATHS" as const, digPaths: stored.digPaths });
  const rebuilt = await storedResultDigPathsOf(pool, digRunId);
  if (rebuilt.digPaths.length > 0) return Object.freeze({ kind: "PATHS" as const, digPaths: rebuilt.digPaths });
  return Object.freeze({ kind: rebuilt.answered ? "NOT_YET" as const : "NOTHING" as const });
}

/** A row of the copy's line in the shape of the page's line, so today's climb reads it as it reads a path's turn. */
function lineEntryOf(entry: HeldCopyLineEntry): PathLineEntry {
  return Object.freeze({ position_ref: entry.position_ref, source: "PATH_UPDATE" as const, entry_id: entry.update_id, run_id: entry.run_id, taken_at: entry.taken_at,
    state: entry.state, changed: entry.changed, held: false, hidden: false, kind: entry.kind === "DIG" ? "PUBLIC_DIG" as const : "CLIMB" as const,
    climb_step: entry.climb_step, cause_kind: entry.cause_kind, cause_id: entry.cause_id, fate_before: entry.fate_before as PathLineEntry["fate_before"],
    fate_after: entry.fate_after as PathLineEntry["fate_after"], failure_code: entry.failure_code, recorded_at: entry.recorded_at, content: entry.content });
}

/** What the climb reads and writes for one dig of a private copy (`climbFrom` and `writePublicDigLevel`'s ports). */
export function heldCopyPortsOf(pool: Pool, digRunId: string): TreeUpdatePorts {
  const held = new PostgresHeldCopyRunnerRepository(pool);
  const picks = new PostgresDigPicksRunnerRepository(pool);
  const runs = new RunRepository(pool);
  let digRead: Promise<HeldCopyDigForRunner> | null = null;
  const theDig = (): Promise<HeldCopyDigForRunner> => digRead ??= held.readDig(digRunId).then((dig) => dig ?? unread("dig"));
  let copy: Promise<PublicMaterial | null> | null = null;
  const material = async (): Promise<PublicMaterial> => {
    copy ??= openHeldMaterial(pool, digRunId);
    return (await copy) ?? unread("material");
  };
  /** The copy's whole line as it stands now (every dig's rows); null once the copy is deleted or its page taken down. */
  const copyLine = async (): Promise<readonly HeldCopyLineEntry[] | null> => held.readLine(digRunId);
  let roundRead: Promise<number> | null = null;
  /** The dig's current round (0262): 0 its first, 1 to 6 after each of its owner's re-opens (0265). */
  const roundOf = (): Promise<number> => roundRead ??= held.readRound(digRunId).then((round) => round?.round ?? 0);
  const inputs = new Map<string, Promise<Readonly<{ digPaths: readonly PathRewriteDigPath[] }> | null>>();
  /** A dig's own paths (stored, else rebuilt from its result): this dig's, or an earlier dig's of the same copy (a place a private dig found). */
  const inputOf = (runId: string) => {
    const key = runId.toLowerCase();
    if (!inputs.has(key)) inputs.set(key, heldOwnInputOf(pool, runId).then((own) => own.kind === "PATHS" ? Object.freeze({ digPaths: own.digPaths }) : null));
    return inputs.get(key)!;
  };
  /** Whether a run is a dig of this same copy (never another person's copy, never another copy of theirs). */
  const ofThisCopy = async (runId: string): Promise<boolean> => {
    if (same(runId, digRunId)) return true;
    const other = await held.readDig(runId);
    return other !== null && same(other.copy_id, (await theDig()).copy_id);
  };
  /** A finished row of the copy's line, opened under the key of the dig that wrote it. */
  const openRow = async (entry: HeldCopyLineEntry): Promise<RowText | null> => textOfContent(await contentOf(entry));
  const contentOf = async (entry: HeldCopyLineEntry): Promise<unknown> => (entry.content === null ? null
    : withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id, HELD_COPY_LINE_CARRIER, entry.update_id, entry.content, null)));
  /** The copy's newest finished main answer, opened under the key of the dig that wrote it; its two parts are that dig's. Null: the page's answer stands. */
  const newestVersion = async (): Promise<VersionFound | null> => {
    const row = ((await held.readAnswers(digRunId)) ?? []).filter((answer) => finished(answer.outcome)).at(-1);
    if (row === undefined || row.content === null) return null;
    const segments = segmentsOf(await withRunContentLease(pool, [row.run_id], () => decryptContentForRun<unknown>(pool, row.run_id, HELD_COPY_ANSWER_CARRIER, row.update_id, row.content, null)));
    return segments === null ? null : Object.freeze({ key: row.update_id, version: row.answer_seq, segments, parts: () => versionPartsOf(pool, row.run_id, row.update_id) });
  };
  const endGameBasisOf = async () => publicEndGameBasisOf({ material: await material(), hasEndGame: async () => new PostgresPathResultsRepository(pool).readHasEndGame((await theDig()).root_run_id), newest: newestVersion });
  /** The newest finished text of each path on the copy's line under one debate (every debate when none is named), by its reference. */
  const newestOnCopy = async (parentRunId: string | null): Promise<NewerTexts> => {
    const newest = new Map<string, RowText & Readonly<{ written_at: string }>>();
    for (const entry of (await copyLine()) ?? []) {
      if ((parentRunId !== null && !same(entry.parent_run_id, parentRunId)) || !finished(entry.state) || entry.recorded_at === null) continue;
      const text = await openRow(entry);
      if (text !== null) newest.set(entry.position_ref.toLowerCase(), { written_at: entry.recorded_at, ...text });
    }
    return newest;
  };
  /** A path of an earlier private dig of this copy, from that dig's own stored paths, in the copy's shape. */
  const heldPathOf = async (parentRunId: string, positionRef: string): Promise<PublicMaterialPath | null> => {
    if (same(parentRunId, digRunId) || !await ofThisCopy(parentRunId)) return null;
    const found = (await inputOf(parentRunId))?.digPaths.find((path) => same(path.positionRef, positionRef));
    return found === undefined ? null : Object.freeze({ ref: found.positionRef, story_line: found.statement, story_fate: "SET_ASIDE" as const, line: found.statement, summary: null,
      fate: "SET_ASIDE" as const, written_at: null, points: found.points.map((point) => ({ id: point.id, text: point.text, on_id: point.onId, side: point.side, disputed: point.disputed })),
      extracts: [] });
  };
  /** The dig's own stored paths as paths of the copy's shape, for a path of its own (as the public lane reads them). */
  const ownPathOf = async (positionRef: string): Promise<PublicMaterialPath | null> => {
    const found = (await inputOf(digRunId))?.digPaths.find((path) => same(path.positionRef, positionRef));
    return found === undefined ? null : Object.freeze({ ref: found.positionRef, story_line: found.statement, story_fate: "SET_ASIDE" as const, line: found.statement, summary: null,
      fate: "SET_ASIDE" as const, written_at: null, points: found.points.map((point) => ({ id: point.id, text: point.text, on_id: point.onId, side: point.side, disputed: point.disputed })),
      extracts: [] });
  };
  /**
   * What a path settles before this dig, for a dig that rewrites it in items (`publicItemsBeforeOf`): the copy's own rows of it up to `upTo` (a row's
   * id, or its NEWEST, or NONE of them), else the page's notebook as of the copy's moment. Nothing written on the page since the copy was made is read.
   */
  const itemsBefore = async (parentRunId: string, positionRef: string, upTo: string): Promise<Pick<PathRewriteParentPath, "settles">> => {
    const line = ((await copyLine()) ?? []).filter((entry) => same(entry.parent_run_id, parentRunId) && same(entry.position_ref, positionRef));
    const at = upTo === "NEWEST" ? line.length - 1 : line.findIndex((entry) => same(entry.update_id, upTo));
    // A row that is not on the copy's line any more: what the path settled there is not known, so a text only.
    const rewrites: StoredPathRewriteText[] = at === -1 && upTo !== "NEWEST" && upTo !== "NONE" ? ["LATER"] : [];
    for (const entry of line.slice(0, at + 1).filter((one) => finished(one.state)).reverse()) {
      const content = await contentOf(entry);
      rewrites.push(isRecord(content) ? content : "LATER");
      if (!isRecord(content) || content.settles !== undefined) break;
    }
    return settlesMemberOf(publicItemsBeforeOf(await material(), positionRef, rewrites, same(parentRunId, (await theDig()).root_run_id)));
  };
  /**
   * The path's text on the copy as the turn found it: the copy's own row it is written on (`baseUpdateId`), else the page as of the copy's
   * moment. Its points and sources: the page's, or an earlier private dig's own paths for a place that dig found. With `items`, what it settles too.
   */
  const parentPathOf = async (input: Readonly<{ parentRunId: string; positionRef: string; baseRewriteId: string | null; baseUpdateId?: string | null; items?: true }>): Promise<PathRewriteParentPath> => {
    const { parentRunId, positionRef } = input;
    const page = await material();
    const known = await heldPathOf(parentRunId, positionRef) ?? publicPathOf(page, positionRef) ?? await ownPathOf(positionRef);
    const path = known ?? (isPublicAddedPathRef(positionRef) ? addedCardPathOf(page, positionRef) : null) ?? unread("copy path");
    let base: Readonly<{ line: string; summary: string; fate: StoryFate }> | null = null;
    if (input.baseUpdateId !== undefined && input.baseUpdateId !== null) {
      const entry = ((await copyLine()) ?? []).find((candidate) => same(candidate.update_id, input.baseUpdateId!));
      base = entry === undefined ? null : await openRow(entry);
      if (base === null) unread("copy row");
    }
    return Object.freeze({ positionRef, answerVersion: 1, line: base?.line ?? path.line, summary: base === null ? path.summary : base.summary, fate: base?.fate ?? path.fate,
      points: pointsOfPath(path), extracts: extractsOfPath(path), ...(known === null && base === null ? { newPath: true as const } : {}),
      // A turn with no base: the copy's rows after it, if any, are not what it is written on.
      ...(input.items !== true ? {} : await itemsBefore(parentRunId, positionRef, input.baseUpdateId ?? "NONE")) });
  };
  const ownDossierSources = async (paths: readonly PathRewriteDigPath[]): Promise<readonly DossierSource[]> => {
    const listed = await readPublicDigSources(pool, digRunId, paths).catch(() => new Map<string, never>());
    return Object.freeze(paths.flatMap((path) => (listed.get(path.positionRef) ?? []).flatMap((source) => source.cited_by.flatMap((place) => {
      const point = path.points[place - 1];
      return point === undefined ? [] : [Object.freeze({ pointId: point.id, site: source.site, link: source.link, title: source.title, quote: source.quote,
        line: source.explanation?.text ?? null, code: source.extract_id })];
    }))));
  };
  // Every text is sealed under the dig's own key: the copy is the person's, and their dig wrote it.
  const sealUnder = (carrier: typeof HELD_COPY_LINE_CARRIER | typeof HELD_COPY_ANSWER_CARRIER | typeof PATH_RESULT_CARRIERS.part, id: string, content: unknown, failure: string): Promise<WebSealed> =>
    withRunContentLease(pool, [digRunId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, digRunId, carrier, id, content);
      if (sealed === null) throw new TypedDomainError(failure, "Kept only under its dig's run key");
      return sealed;
    });
  const readClimbNext: TreeUpdatePorts["tree"]["readClimbNext"] = async (runId) => {
    const dig = await theDig();
    // The debate itself: the copy's main answer is next.
    if (same(runId, dig.root_run_id)) return null;
    const next = await held.readClimbNext(runId);
    // Only a dig of this copy or a dig on the page leads further up; anything else is no place of this copy.
    if (next === null || !same(next.root_run_id, dig.root_run_id) || (next.kind === "HELD" && !await ofThisCopy(runId))) return unread("climb");
    return Object.freeze({ parent_run_id: next.parent_run_id, root_run_id: next.root_run_id, position_ref: next.position_ref });
  };
  const closed = (outcome: string): outcome is "DELETED" | "TAKEN_DOWN" => outcome === "DELETED" || outcome === "TAKEN_DOWN";
  return Object.freeze({
    tree: Object.freeze({
      takeTurn: async (input) => {
        if (input.causeKind === "PATH_REWRITE" || !same(input.runId, digRunId)) return unread("turn");
        // The copy numbers a step's turns itself (0256): the turn already taken under this id keeps its number; a new one is the next after
        // this dig's turns of that step that ended FAILED. A re-opened round asks for a later attempt even at a step it never reached.
        const line = (await copyLine()) ?? [];
        const taken_ = line.find((entry) => same(entry.update_id, input.updateId));
        const attempt = taken_?.attempt ?? line.filter((entry) => same(entry.run_id, digRunId) && entry.climb_step === input.climbStep && entry.state === "FAILED").length + 1;
        const taken = await held.takeTurn({ updateId: input.updateId, runId: digRunId, parentRunId: input.parentRunId, positionRef: input.positionRef,
          kind: input.kind === "PUBLIC_DIG" ? "DIG" : "CLIMB", climbStep: input.climbStep, causeKind: input.causeKind, causeId: input.causeId, attempt });
        // Hidden for a review meanwhile: nothing is composed; the dig waits until the review ends.
        if (taken === "HIDDEN") return underReview();
        if (taken === "REVIEWED") return reviewed();
        // A copy deleted or a page taken down meanwhile: nothing more is written, as for a root that is no longer live.
        return closed(taken) ? "NOT_LIVE" as const : taken;
      },
      readTurn: async (updateId) => {
        const turn = await held.readTurn(updateId);
        if (turn === null) return null;
        return Object.freeze({ update_id: turn.update_id, parent_run_id: turn.parent_run_id, position_ref: turn.position_ref, kind: turn.kind === "DIG" ? "PUBLIC_DIG" as const : "CLIMB" as const,
          climb_step: turn.climb_step, cause_kind: turn.cause_kind, cause_id: turn.cause_id, state: turn.state, waiting_for: turn.waiting_for,
          // The copy's own row it is written on; none: the page as of the copy's moment.
          base_kind: turn.base_kind === "HELD" ? "PATH_UPDATE" as const : null, base_id: turn.base_kind === "HELD" ? turn.base_id : null });
      },
      record: async (record) => {
        if (record.basedOn !== null && record.basedOn.kind !== "PATH_UPDATE") return "BASE_MOVED" as const;
        const stored = await held.recordUpdate({ updateId: record.updateId, basedOnKind: record.basedOn === null ? "PAGE" : "HELD", basedOnId: record.basedOn?.id ?? null,
          outcome: record.outcome, failureCode: record.failureCode, changed: record.changed, fateBefore: record.fateBefore, fateAfter: record.fateAfter,
          writerLineage: record.writerLineage, checkerLineage: record.checkerLineage, rounds: record.rounds, artifactRefs: record.artifactRefs, content: record.content,
          // 0265: a dig's own rewrite whose checker could never be asked is kept, marked, as on the public page (0260).
          notChecked: record.notChecked ?? null });
        // Hidden for a review meanwhile: the row is not written; it is made again once the review ends, from what is already paid for when
        // nothing the dig read changed.
        if (stored === "HIDDEN") return underReview();
        if (stored === "REVIEWED") return reviewed();
        return closed(stored) ? "NOT_LIVE" as const : stored;
      },
      readLine: async (runId) => {
        const line = await copyLine();
        return line === null ? null : Object.freeze(line.filter((entry) => same(entry.parent_run_id, runId)).map(lineEntryOf));
      },
      readClimbNext,
      // The copy's own end mark is held_copy.finished (written by `advanceHeldDig`); the private tree's mark is never asked here.
      markDigSettled: async () => undefined,
      readMainAnswers: async (rootRunId) => {
        if (!same(rootRunId, (await theDig()).root_run_id)) return unread("main answer");
        const answers = await held.readAnswers(digRunId);
        return answers === null ? null : Object.freeze(answers.map((answer): MainAnswerUpdateRead => Object.freeze({ update_id: answer.update_id, answer_seq: answer.answer_seq,
          based_on_update_id: answer.based_on_update_id, trigger_kind: answer.trigger_kind, trigger_id: answer.trigger_id, trigger_run_id: answer.run_id,
          paid_by_owner_ref: null, outcome: answer.outcome, failure_code: answer.failure_code, recorded_at: answer.recorded_at, content: answer.content })));
      },
      recordMainAnswer: async (record) => {
        if (record.triggerKind !== "PATH_UPDATE" || !same(record.triggerRunId, digRunId) || !same(record.rootRunId, (await theDig()).root_run_id)) return unread("main answer");
        // A version always names the dig's own changed row on a path of the debate (0256): a later attempt's trigger is that row.
        const rootRunId = (await theDig()).root_run_id;
        const line = (await copyLine()) ?? [];
        const triggerId = line.some((entry) => same(entry.update_id, record.triggerId)) ? record.triggerId
          : line.filter((entry) => same(entry.run_id, digRunId) && same(entry.parent_run_id, rootRunId) && entry.changed === true && finished(entry.state)).at(-1)?.update_id
            ?? record.triggerId;
        const stored = await held.recordAnswer({ updateId: record.updateId, runId: digRunId, basedOnUpdateId: record.basedOnUpdateId, triggerId,
          outcome: record.outcome, failureCode: record.failureCode, writerLineage: record.writerLineage, checkerLineage: record.checkerLineage, rounds: record.rounds,
          artifactRefs: record.artifactRefs, spentMicros: record.spentMicros, content: record.content,
          ...(record.endGameParts === undefined ? {} : { endGameParts: record.endGameParts }) });
        if (stored.outcome === "HIDDEN") return underReview();
        if (stored.outcome === "REVIEWED") return reviewed();
        const outcome = stored.outcome === "RECORDED" || stored.outcome === "ALREADY" || stored.outcome === "BASE_MOVED" ? stored.outcome : "NOT_LIVE" as const;
        return Object.freeze({ outcome, answerSeq: stored.answerSeq });
      }
    }) satisfies TreeUpdatePorts["tree"],
    // Each re-open of the dig's owner (0262) is one more attempt at the step that stopped it; steps already written are walked, free.
    attemptOf: async () => Object.freeze({ attempt: 1 + Math.min(await roundOf(), HELD_COPY_STEP_ATTEMPTS - 1), writerRef: null, checkerRef: null }),
    // Between the calls of a turn: what the doors above answer before one and as it is stored, by the same two reads a pass begins with.
    reviewSeen: async () => {
      const now = await held.readDig(digRunId);
      if (now === null || now.deleted || now.state === "TAKEN_DOWN") return Object.freeze({ kind: "ENDS" as const, failureCode: "HELD_COPY_PAGE_CLOSED" });
      if (now.state === "UNDER_REVIEW") return leaves(underReview);
      const read = await held.readNewestMaterial(digRunId);
      if (read === null) return unread("material");
      return read.reviewed || read.material_id === null ? leaves(reviewed) : null;
    },
    digOf: async (runId: string): Promise<PathRewriteDig | null> => {
      if (!same(runId, digRunId)) return null;
      const dig = await theDig();
      const [ask, kept, page] = [await runs.readStoredAsk(runId), await picks.read(runId), await material()];
      if (ask === null) return unread("ask");
      return Object.freeze({ parentRunId: dig.parent_run_id, positionRef: dig.position_ref, level: dig.dig_level, free: ask.planTier === "free",
        question: Object.freeze({ line: page.question, place: null, time: null, purpose: null, readingLevel: readingLevelOf(ask.depthParams), language: publicLanguageOf(page) }),
        picks: Object.freeze((kept?.picks ?? []).map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), picksRead: kept !== null, digQuestion: ask.questionLine,
        // The end game, stage 2: the mark of a dig in a debate with an end game. Which entry of the page's notebook it was started from is not known here.
        ...(digEndGameOfAskContract(ask.askContract) === null ? {} : { endGame: Object.freeze({ dug: null }) }) });
    },
    ownRewriteOf: async () => null,
    parentPathOf,
    childOf: async (runId: string, items?: true) => {
      if (same(runId, digRunId)) {
        const kept = await picks.read(runId);
        // Stored, else rebuilt from the dig's stored result; none yet while a path of it is answered is ours, for a later try (null). A dig the
        // runner placed on its copy (its Start stopped before keeping its picks) has no pick set: it goes on with no picks, read as typed
        // (`digOf`'s picksRead false), never as "nothing typed".
        const own = await heldOwnInputOf(pool, runId);
        if (own.kind === "NOT_YET") return null;
        return Object.freeze({ picks: Object.freeze((kept?.picks ?? []).map((pick) => Object.freeze({ text: pick.text, by: pick.author }))),
          digPaths: own.kind === "PATHS" ? own.digPaths : Object.freeze([]) });
      }
      // A debate above the dig, each of its paths at the copy's newest text: an earlier private dig's own paths, or the debate's or a page dig's
      // from the material. Only paths and points, as on the public lane: the words a person typed for it went into its own rewrite.
      const newer = await newestOnCopy(runId);
      const settledOf = async (positionRef: string) => (items === true ? itemsBefore(runId, positionRef, "NEWEST") : {});
      const statementOf = async (path: PublicMaterialPath): Promise<string> => {
        const { line, summary } = newer.get(path.ref.toLowerCase()) ?? path;
        return childStatementOf({ line, summary, ...await settledOf(path.ref) });
      };
      if (await ofThisCopy(runId)) {
        const stored = await inputOf(runId);
        if (stored === null) return null;
        return Object.freeze({ picks: Object.freeze([]), digPaths: Object.freeze(await Promise.all(stored.digPaths.map(async (path) => {
          const after = newer.get(path.positionRef.toLowerCase());
          return after === undefined ? path : Object.freeze({ ...path, statement: childStatementOf({ line: after.line, summary: after.summary, ...await settledOf(path.positionRef) }) });
        }))) });
      }
      const page = await material();
      const dig = await theDig();
      const paths = same(runId, dig.root_run_id) ? page.paths : page.digs.find((candidate) => candidate.paths.some((path) => newer.has(path.ref.toLowerCase())))?.paths;
      if (paths === undefined) return null;
      return Object.freeze({ picks: Object.freeze([]), digPaths: Object.freeze(await Promise.all(paths.map(async (path) => Object.freeze({ positionRef: path.ref, statement: await statementOf(path),
        points: pointsOfPath(path), extracts: extractsOfPath(path) })))) });
    },
    digSourcesOf: (runId: string, digPaths: readonly PathRewriteDigPath[]) => readPublicDigSources(pool, runId, digPaths),
    digCheckedOf: (runId: string, free: boolean, digPaths: readonly PathRewriteDigPath[]) => readPublicDigChecked(pool, runId, free, digPaths),
    sealUpdate: async (runId: string, updateId: string, content: PathRewriteContent) => same(runId, digRunId)
      ? sealUnder(HELD_COPY_LINE_CARRIER, updateId, content, "PATH_CLIMB_ENCRYPTION_REQUIRED") : unread("seal"),
    sealMainAnswer: async (_rootRunId: string, updateId: string, content: MainAnswerContent) => sealUnder(HELD_COPY_ANSWER_CARRIER, updateId, content, "MAIN_ANSWER_ENCRYPTION_REQUIRED"),
    // A version of the copy's main answer, opened under the key of the dig that wrote it.
    openMainAnswer: async (_rootRunId, row) => {
      if (row.content === null) return null;
      return segmentsOf(await withRunContentLease(pool, [row.trigger_run_id], () => decryptContentForRun<unknown>(pool, row.trigger_run_id, HELD_COPY_ANSWER_CARRIER, row.update_id, row.content, null)));
    },
    // Its structure and its notebook, under the same key and with the same run.
    sealEndGameParts: async (_rootRunId, updateId, parts) => sealedPartsOf(updateId, parts, (carrier, id, content) => sealUnder(carrier, id, content, "MAIN_ANSWER_ENCRYPTION_REQUIRED")),
    pagesOf: noOwnPages,
    settlesDugPoint: async (content) => {
      const dig = await theDig();
      const stored = await inputOf(digRunId);
      const again = stored === null || !same(dig.parent_run_id, dig.root_run_id) ? null : await endGameBasisOf().catch((error: unknown) => {
        // Material without the end game its debate has: no answer is ever written from it. The dig's own text is stored all the same.
        if (codeOf(error) === MAIN_ANSWER_COPY_OUTDATED) return null;
        throw error;
      });
      if (again === null) return false;
      return settlesOpenPoint(publicPointDugOf(await material(), again.basis, { rootPath: dig.position_ref, onRoot: true, picks: (await picks.read(digRunId))?.picks ?? [] },
        ownFindingsOf(content, stored!.digPaths).result?.settled ?? null));
    },
    answerInputOf: async (rootRunId, earlier): Promise<InvestigationCloseInput | null> => {
      const page = await material();
      const dig = await theDig();
      const ask = await runs.readStoredAsk(digRunId);
      if (ask === null) return null;
      const again = await endGameBasisOf();
      if (again !== null) {
        const line = ((await copyLine()) ?? []).filter((entry) => finished(entry.state) && entry.recorded_at !== null);
        const rows = (await Promise.all(line.filter((entry) => same(entry.parent_run_id, rootRunId)).map(async (entry) => ({ entry, text: await openRow(entry) }))))
          .flatMap(({ entry, text }) => (text === null ? [] : [{ ref: entry.position_ref, written_at: entry.recorded_at!, ...text }]));
        const ownRow = line.filter((entry) => same(entry.run_id, digRunId) && entry.climb_step === 0).at(-1);
        const stored = await inputOf(digRunId);
        return publicEndGameInputOf({ page, again, ask, rootRunId, rows, own: stored === null || ownRow === undefined ? null
          : { runId: digRunId, rootPath: await rootPathOf(readClimbNext, digRunId), onRoot: same(dig.parent_run_id, rootRunId), level: dig.dig_level, finishedAt: ownRow.recorded_at!,
            picks: (await picks.read(digRunId))?.picks ?? [], digPaths: stored.digPaths, content: await contentOf(ownRow), sources: await ownDossierSources(stored.digPaths) } });
      }
      // Everything the copy's digs wrote, each path at its newest text on the copy.
      const newer = await newestOnCopy(null);
      const stored = await inputOf(digRunId);
      const kept = await picks.read(digRunId);
      const own: DossierDig | undefined = stored === null || !newer.has(dig.position_ref.toLowerCase()) ? undefined : Object.freeze({
        runId: digRunId, parentRunId: page.publication_ref, positionRef: dig.position_ref, level: dig.dig_level, finishedAt: newer.get(dig.position_ref.toLowerCase())!.written_at,
        picks: Object.freeze((kept?.picks ?? []).map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), rewrite: null,
        ownMaterial: Object.freeze({ answer: Object.freeze([]), paths: stored.digPaths, sources: await ownDossierSources(stored.digPaths) }) });
      // The copy's newest main-answer version, else the page's as of the copy's moment.
      const input = dossierFromMaterial(page, { newer, ...(own === undefined ? {} : { own }),
        earlier: earlier ?? pageAnswerOf(page) });
      // The debate never had an end game: the ordinary answer update writes its next version.
      return Object.freeze({ input: withReadingLevel(input, readingLevelOf(ask.depthParams)), free: ask.planTier === "free", questionLine: page.question,
        endGame: null });
    },
    payerOf: async (runId: string) => {
      const asker = (await runs.readStoredAsk(runId))?.askerId;
      return asker?.startsWith("owner:") === true ? asker.slice("owner:".length) : null;
    },
    answerSpentMicros: async (runId: string) => Number((await pool.query<{ spent: string | null }>(
      `SELECT COALESCE(sum(charge_micros), 0)::text AS spent FROM ledger.model_spend WHERE run_id = $1 AND spend_source = 'ANSWER_UPDATE'`, [runId])).rows[0]?.spent ?? 0),
    replayBookOf: (runId: string, subjectItemId: string | readonly string[]) => readReplayBook(pool, runId, subjectItemId),
    trySubjectsOf: (runId: string, base: string) => readTrySubjects(pool, runId, base),
    // A step bought again because what it reads changed (a review corrected the page): the earlier round's paid call is the site's (0165's
    // waiver), so the person pays for each step once.
    waiveCalls: (runId: string, attemptIds: readonly string[]) => waiveRedoneCalls(pool, runId, attemptIds).then(() => undefined),
    // A step's give-up clock counts from no earlier than the current round's opening (a turn the next round takes up again keeps its first
    // moment) and never counts the time a review of the page took (the page's newest REPUBLISH), both as read_round gives them.
    clockFloorOf: async () => {
      const round = await held.readRound(digRunId);
      const moments = [round?.reopened_at ?? null, round?.review_ended_at ?? null].filter((at): at is string => at !== null).map((at) => Date.parse(at));
      return moments.length === 0 ? null : Math.max(...moments);
    }
  });
}

function heldTreeSettingsOf(settings: PublicTreeRunnerSettings, digRunId: string): TreeUpdateSettings {
  // No `afterLevel`: a path's suggestions are the page's, and the copy writes nothing beside its own line. A dig's own rewrite whose checker
  // could never be asked is kept, marked not checked (0265 lets the copy's row carry 0260's mark), as the public lane keeps it.
  return Object.freeze({ ports: heldCopyPortsOf(settings.pool, digRunId), roles: settings.roles, writerRoleRef: settings.writerRoleRef, checkerRoleRef: settings.checkerRoleRef,
    ownRewriteNotChecked: true, stepAttemptsMost: HELD_COPY_STEP_ATTEMPTS,
    log: settings.log, ...(settings.tokenCount === undefined ? {} : { tokenCount: settings.tokenCount }), ...(settings.wait === undefined ? {} : { wait: settings.wait }),
    ...(settings.contractHash === undefined ? {} : { contractHash: settings.contractHash }), ...(settings.delays === undefined ? {} : { delays: settings.delays }),
    ...(settings.giveUpMs === undefined ? {} : { giveUpMs: settings.giveUpMs }), ...(settings.now === undefined ? {} : { now: settings.now }) });
}

/**
 * How far a dig of a copy went. NOT_HELD: the run is no dig of a copy. FINISHED: its round of work on the copy has ended, its end written
 * (0262: WRITTEN, or PARTLY when its rewrite is there and a step above it is not). ENDED_UNWRITTEN: it ended with nothing of it on the copy,
 * its end written with the code that stopped it and the team alarmed; its owner may try it again (0262's re-open). LEFT: a step waits or
 * failed on our side; the held sweep goes on from there after its wait. CLOSED: the copy was deleted or its page taken down: nothing more
 * is written for it (on a page taken down, its end mark, which holds no text, is written).
 */
export type HeldAdvance = "NOT_HELD" | "FINISHED" | "ENDED_UNWRITTEN" | "LEFT" | "CLOSED";

/**
 * The alarm for a dig of a copy that ended with nothing of it on the copy (ids and codes only). Its end is also written with the code, so
 * its owner reads it on the copy and may try it again.
 */
export const HELD_COPY_DIG_ENDED_UNWRITTEN = "HELD_COPY_DIG_ENDED_UNWRITTEN" as const;
/** The alarm for a settled run whose being a dig of a copy could not be read at all: its story is written as for any debate. */
export const HELD_COPY_DIG_UNKNOWN_AT_SETTLE = "HELD_COPY_DIG_UNKNOWN_AT_SETTLE" as const;

/** The dig's own rewrite on the copy, step 0, that came out written and changed (any attempt); null when it has none. */
function ownRowOf(line: readonly HeldCopyLineEntry[], digRunId: string): HeldCopyLineEntry | null {
  return line.filter((entry) => same(entry.run_id, digRunId) && entry.kind === "DIG" && finished(entry.state)).at(-1) ?? null;
}

/**
 * How the dig's round left the copy, from the copy's own rows: WRITTEN when its rewrite is there and no step it took above it, nor its main
 * answer, ended FAILED without a later written one; PARTLY with that step's code when one did; UNWRITTEN with the rewrite's own failure code
 * (or `code`, what stopped it outside a step) when its rewrite is not there; PARTLY with `code` when its rewrite is there and something
 * outside a step stopped it after.
 */
async function roundEndOf(held: PostgresHeldCopyRunnerRepository, digRunId: string, code: string | null):
  Promise<Readonly<{ outcome: "WRITTEN" | "PARTLY" | "UNWRITTEN"; code: string | null }> | null> {
  const line = ((await held.readLine(digRunId)) ?? []).filter((entry) => same(entry.run_id, digRunId));
  // Only this round's failures say how it ended (0265): a row an earlier round left, above all one with a page's code, never stands for a
  // failure of ours now; the round's own codes come before a page's, as the database's close orders them. A row belongs to the round it
  // was written in: a turn left with no row is taken up again by the next round and keeps its first moment. A round whose read answers
  // nothing ends nothing (null): without its opening, an earlier round's page code could pass for this round's.
  const round = await held.readRound(digRunId);
  if (round === null) return null;
  const opened = round.reopened_at;
  const at = (entry: HeldCopyLineEntry): number => Date.parse(entry.recorded_at ?? entry.taken_at);
  const ofRound = opened === null ? line : line.filter((entry) => at(entry) >= Date.parse(opened));
  const pageCaused = (entry: HeldCopyLineEntry): boolean => PAGE_CODES.has(entry.failure_code ?? "");
  const ownFirst = (entries: readonly HeldCopyLineEntry[]): readonly HeldCopyLineEntry[] =>
    [...entries.filter((entry) => !pageCaused(entry)), ...entries.filter(pageCaused)];
  if (ownRowOf(line, digRunId) === null) {
    const failed = ownFirst(ofRound.filter((entry) => entry.kind === "DIG" && entry.state === "FAILED").reverse())[0];
    return Object.freeze({ outcome: "UNWRITTEN" as const, code: code ?? failed?.failure_code ?? "HELD_COPY_DIG_NOT_WRITTEN" });
  }
  // Its rewrite is there, and something stopped the round after it.
  if (code !== null) return Object.freeze({ outcome: "PARTLY" as const, code });
  const stuck = ownFirst(ofRound).find((entry) => entry.state === "FAILED"
    && !line.some((later) => later.climb_step === entry.climb_step && finished(later.state) && at(later) >= at(entry)));
  if (stuck !== undefined) return Object.freeze({ outcome: "PARTLY" as const, code: stuck.failure_code ?? "HELD_COPY_STEP_NOT_WRITTEN" });
  const answers = ((await held.readAnswers(digRunId)) ?? []).filter((answer) => same(answer.run_id, digRunId));
  const answerFailed = answers.find((answer) => answer.outcome === "FAILED");
  if (answerFailed !== undefined && !answers.some((answer) => finished(answer.outcome))) {
    return Object.freeze({ outcome: "PARTLY" as const, code: answerFailed.failure_code ?? "MAIN_ANSWER_NOT_WRITTEN" });
  }
  return Object.freeze({ outcome: "WRITTEN" as const, code: null });
}

/** The codes of a round the page ended (0265): it never had its try, so it uses up none of the person's retries. */
const PAGE_CODES: ReadonlySet<string> = new Set(["HELD_COPY_PAGE_CLOSED", "HELD_COPY_PAGE_REVIEWED"]);

/** One dig of a copy from wherever it stands: its rewrite, the climb on the copy, the copy's main answer. Never rejects. */
export async function advanceHeldDig(settings: PublicTreeRunnerSettings, digRunId: string, lease: StepLease = BARE_STEP): Promise<HeldAdvance> {
  const held = new PostgresHeldCopyRunnerRepository(settings.pool);
  const nowMs = (): number => (settings.now ?? (() => new Date()))().getTime();
  let progress: Progress | null = null;
  try {
    const dig = await held.readDig(digRunId);
    if (dig === null) return "NOT_HELD";
    // A round its owner re-opened (0262) goes on although the first round's end mark is there.
    const round = await held.readRound(digRunId);
    if (dig.finished && round?.open !== true) return "FINISHED";
    if (dig.deleted || dig.state === "TAKEN_DOWN") return await closedOf(settings, held, digRunId, dig.deleted);
    // Hidden for a review: no work goes on for the copy, and the wait is no failure.
    if (dig.state === "UNDER_REVIEW") return await waitsForReview(settings, held, digRunId);
    // What the round has written so far: a pass that writes more is progress, and its give-up clock starts again.
    progress = { before: (await writtenCountOf(held, digRunId)) ?? 0 };
    const tree = heldTreeSettingsOf(settings, digRunId);
    const read = await readHeldMaterial(settings.pool, digRunId);
    // A re-opened round whose material its owner's "try again" is keeping right now (none yet, or the one a review made out of date): a
    // moment's wait, not an end.
    const reopenedJustNow = round !== null && round.round > 0 && round.reopened_at !== null
      && nowMs() - new Date(round.reopened_at).getTime() < HELD_COPY_SWEEP_DEFAULTS.materialWaitMs;
    if ((read.kind === "NONE" || read.kind === "DROPPED" || (read.kind === "READ" && read.reviewed)) && reopenedJustNow) {
      return delayed(settings, digRunId, nowMs(), "HELD_COPY_MATERIAL_NOT_YET", dig, held, progress);
    }
    // Its page text was deleted after a review that changed text (or a closure): the round ends as reviewed, so no retry is used.
    if (read.kind === "DROPPED") return await reviewedOf(settings, held, digRunId);
    if (read.kind !== "READ") return await endUnwritten(settings, held, digRunId, dig, read.kind === "NONE" ? "HELD_COPY_MATERIAL_UNREAD" : "HELD_COPY_MATERIAL_MALFORMED");
    // A review changed the page after the material was sealed: never written from the old text.
    if (read.reviewed) return await reviewedOf(settings, held, digRunId);
    const material = read.material;
    const own = await tree.ports.digOf(digRunId);
    if (own === null || (isPublicAddedPathRef(own.positionRef) && publicPathOf(material, own.positionRef) === null && addedCardPathOf(material, own.positionRef) === null)) {
      // A card's text is not found: nothing to write from, now or later.
      return await endUnwritten(settings, held, digRunId, dig, "HELD_COPY_CARD_UNREAD");
    }
    // Before any turn: with nothing stored and nothing answered (its own debate failed, or found no path) the dig holds no place on the copy.
    const input = await heldOwnInputOf(settings.pool, digRunId);
    if (input.kind === "NOTHING") return await endUnwritten(settings, held, digRunId, dig, "HELD_COPY_DIG_INPUT_EMPTY");
    if (input.kind === "NOT_YET") return delayed(settings, digRunId, nowMs(), "HELD_COPY_DIG_INPUT_NOT_YET", dig, held, progress);
    const written = await writePublicDigLevel(tree, { digRunId, dig: own, lease });
    if (written === "LEFT") return "LEFT";
    if (written === "CHANGED") {
      // The climb from the dig's own row (whichever attempt wrote it): each path above it on the copy, then the copy's main answer.
      const row = ownRowOf((await held.readLine(digRunId)) ?? [], digRunId);
      if (row !== null) {
        const climbed = await climbFrom(tree, { digRunId, debateRunId: own.parentRunId, positionRef: own.positionRef,
          cause: Object.freeze({ kind: "PATH_UPDATE" as const, id: row.update_id }), step: 1 }, lease);
        if (climbed === "LEFT") return "LEFT";
      }
    }
    return await endOf(settings, held, digRunId, dig, null);
  } catch (error) {
    // A door answered HIDDEN mid-pass: the debate was hidden for a review meanwhile; the dig waits, and nothing is a failure.
    if (codeOf(error) === HELD_COPY_UNDER_REVIEW) return waitsForReview(settings, held, digRunId).catch(() => "LEFT" as const);
    // A door answered REVIEWED: a review changed the page after the material this pass read; the round ends as reviewed.
    if (codeOf(error) === HELD_COPY_MATERIAL_REVIEWED) return reviewedOf(settings, held, digRunId).catch(() => "LEFT" as const);
    settings.log("HELD_COPY_DIG_NOT_ADVANCED", { runId: digRunId, code: codeOf(error) });
    const dig = await held.readDig(digRunId).catch(() => null);
    return dig === null ? "LEFT" : delayed(settings, digRunId, nowMs(), codeOf(error), dig, held, progress);
  }
}

/**
 * The public debate is hidden for a review (0265): nothing is written or bought for the dig and it is not ended. Its round's give-up clock is
 * cleared, so the time the review takes never counts towards giving up; the held sweep looks at it again on its next pass.
 */
async function waitsForReview(settings: PublicTreeRunnerSettings, held: PostgresHeldCopyRunnerRepository, digRunId: string): Promise<HeldAdvance> {
  await held.clearTrouble(digRunId).catch(() => false);
  settings.log("HELD_COPY_DIG_WAITS_FOR_REVIEW", { runId: digRunId });
  return "LEFT";
}

/**
 * A review changed the public debate after the dig's material was sealed (0265): its round is closed with HELD_COPY_PAGE_REVIEWED (a FAILED
 * row for each turn left with no row, its end, its end mark), so nothing is written from the old text and the copy's Delete is not held up;
 * its owner's "try again" seals new material from the page as it reads now, and the next round goes on from the rows already there.
 */
async function reviewedOf(settings: PublicTreeRunnerSettings, held: PostgresHeldCopyRunnerRepository, digRunId: string): Promise<HeldAdvance> {
  const closed = await held.closeDig(digRunId);
  settings.log("HELD_COPY_DIG_PAGE_REVIEWED", { runId: digRunId, outcome: closed.outcome, ended: closed.ended });
  settings.delays?.cleared(digRunId);
  if (closed.outcome === "DELETED" || closed.outcome === "NOT_A_DIG") return "CLOSED";
  // Nothing closed (the page hidden or open again, its material up to date) or no end there: the next pass looks at it again.
  if (closed.outcome === "HIDDEN" || closed.outcome === "OPEN" || closed.ended === null) return "LEFT";
  return closed.ended === "UNWRITTEN" ? "ENDED_UNWRITTEN" : "FINISHED";
}

/** The round's written rows when a pass began (its own rows on the copy's line and its main answers). */
type Progress = Readonly<{ before: number }>;
/** A dig with none left its person nothing on the copy. Null: not known (the copy deleted, or its page taken down). */
async function writtenCountOf(held: PostgresHeldCopyRunnerRepository, digRunId: string): Promise<number | null> {
  const [line, answers] = [await held.readLine(digRunId), await held.readAnswers(digRunId)];
  if (line === null || answers === null) return null;
  return line.filter((entry) => same(entry.run_id, digRunId) && finished(entry.state)).length
    + answers.filter((answer) => same(answer.run_id, digRunId) && finished(answer.outcome)).length;
}
/**
 * What the look at digs that gave their person nothing (empty-dig.ts) is told of a dig of a copy, handed to it by the composition: whether it
 * is one, whether it has ended, whether a text of it stands. Yes, no or not known; the copy and its rows stay here. Reads only.
 */
export function copyDigFacts(pool: Pool): CopyDigFacts {
  const held = new PostgresHeldCopyRunnerRepository(pool);
  return Object.freeze({
    isDig: async (runId: string) => await held.readDig(runId) !== null,
    ended: async (runId: string) => {
      const copy = await held.readDig(runId);
      if (copy === null) return null;
      return copy.finished && !copy.deleted && (await held.readRound(runId))?.open === false;
    },
    textStands: async (runId: string) => {
      const written = await writtenCountOf(held, runId);
      return written === null ? null : written > 0;
    }
  });
}
/** Waits that are no failure: the dig's own debate has not stored its result yet, or a re-open's material is being kept. */
const NOT_YET_CODES: ReadonlySet<string> = new Set(["HELD_COPY_DIG_INPUT_NOT_YET", "HELD_COPY_MATERIAL_NOT_YET"]);

/**
 * A try that failed on our side: the growing wait the public lane uses before the next one, and past its give-up the dig ends unwritten,
 * so it never fills the sweep for ever. The give-up counts from the round's first failed try since it last made progress, as the database
 * keeps it (0262), so a runner that restarts does not start the clock again: a pass that wrote more rows than were there when it began clears
 * the clock first, and a wait that is no failure (its input or its material not there yet) never starts it.
 */
async function delayed(settings: PublicTreeRunnerSettings, digRunId: string, now: number, code: string, dig: HeldCopyDigForRunner,
  held: PostgresHeldCopyRunnerRepository, progress: Progress | null): Promise<HeldAdvance> {
  if (progress !== null && ((await writtenCountOf(held, digRunId).catch(() => progress.before)) ?? 0) > progress.before) {
    await held.clearTrouble(digRunId).catch(() => false);
  }
  const since = NOT_YET_CODES.has(code) ? null : await held.noteTrouble(digRunId).catch(() => null);
  if (since !== null && now - since.getTime() >= (settings.giveUpMs ?? DIG_RESULT_RETRY.giveUpMs)) {
    return endUnwritten(settings, held, digRunId, dig, "HELD_COPY_DIG_GAVE_UP").catch(() => "LEFT" as const);
  }
  const wait = settings.delays?.failed(digRunId, now) ?? null;
  settings.log("HELD_COPY_DIG_DELAYED", { runId: digRunId, code, retryInMs: wait });
  return "LEFT";
}

/**
 * A copy deleted, or a page closed for good: nothing more is written. On a page closed for good the dig is closed cleanly (0265): a FAILED
 * row, code HELD_COPY_PAGE_CLOSED, for each of its turns left with no row, its round's end and its end mark (no text), so its copy's Delete is
 * never held up and its owner reads that it stopped and why.
 */
async function closedOf(settings: PublicTreeRunnerSettings, held: PostgresHeldCopyRunnerRepository, digRunId: string, deleted: boolean): Promise<HeldAdvance> {
  settings.log("HELD_COPY_DIG_CLOSED", { runId: digRunId, deleted });
  settings.delays?.cleared(digRunId);
  if (deleted) return "CLOSED";
  const closed = await held.closeDig(digRunId);
  // A page put back between the read and the close (OPEN), or one hidden again (HIDDEN): nothing was closed, and the next pass looks again.
  return closed.outcome === "CLOSED" || closed.outcome === "ALREADY" || closed.outcome === "DELETED" || closed.outcome === "NOT_A_DIG" ? "CLOSED" : "LEFT";
}

/**
 * `use` under one runner's hold on the dig (0265), taken with a fresh holder id for this pass and given back after; null, with nothing
 * done, when another runner holds it. A run that is no dig of a live copy holds nothing, and `use` says what it is.
 */
async function underHold<T>(settings: PublicTreeRunnerSettings, digRunId: string, use: () => Promise<T>): Promise<T | null> {
  const held = new PostgresHeldCopyRunnerRepository(settings.pool);
  const holder = randomUUID();
  // The hold keeps a second runner from starting on the dig; the writes are not fenced by it, so a pass that outlives its two hours is not
  // stopped by a newer holder (the copy's doors still refuse anything twice).
  const taken = await held.takeDigHold(digRunId, holder);
  if (taken === "HELD") {
    settings.log("HELD_COPY_DIG_HELD_ELSEWHERE", { runId: digRunId });
    return null;
  }
  try {
    return await use();
  } finally {
    if (taken === "TAKEN") await held.releaseDigHold(digRunId, holder).catch(() => false);
  }
}

/**
 * The round's end (0262), unless its copy closed meanwhile: how it left the copy, read from the copy's rows, written with its code. `code`:
 * what stopped a dig that took no turn. A round that left nothing of the dig on the copy is never silent: the team is alarmed too.
 */
async function endOf(settings: PublicTreeRunnerSettings, held: PostgresHeldCopyRunnerRepository, digRunId: string, dig: HeldCopyDigForRunner,
  code: string | null): Promise<HeldAdvance> {
  const now = await held.readDig(digRunId);
  if (now === null) return "CLOSED";
  if (now.deleted || now.state === "TAKEN_DOWN") return closedOf(settings, held, digRunId, now.deleted);
  const end = await roundEndOf(held, digRunId, code);
  if (end === null) {
    // Its round's read answered nothing: nothing is ended now, and the next pass looks again. A read that fails is the pass's own failure
    // (its growing wait and its give-up clock), not this.
    settings.log("HELD_COPY_DIG_ROUND_UNREAD", { runId: digRunId });
    return "LEFT";
  }
  if (end.outcome === "UNWRITTEN") {
    teamAlarm(HELD_COPY_DIG_ENDED_UNWRITTEN, { code: end.code, runId: digRunId, copyId: dig.copy_id });
    settings.log("HELD_COPY_DIG_ENDED_UNWRITTEN", { runId: digRunId, code: end.code });
  } else if (end.outcome === "PARTLY") {
    settings.log("HELD_COPY_DIG_ENDED_PARTLY", { runId: digRunId, code: end.code });
  }
  const recorded = await held.recordEnd(digRunId, end.outcome, end.code);
  settings.delays?.cleared(digRunId);
  if (recorded === "DELETED") return "CLOSED";
  return end.outcome === "UNWRITTEN" ? "ENDED_UNWRITTEN" : "FINISHED";
}

/** A dig that ends with nothing on the copy: its end written with the code, and the team alarmed (ids and codes only). */
async function endUnwritten(settings: PublicTreeRunnerSettings, held: PostgresHeldCopyRunnerRepository, digRunId: string, dig: HeldCopyDigForRunner,
  code: string): Promise<HeldAdvance> {
  return endOf(settings, held, digRunId, dig, code);
}

/**
 * Who reads whether a run is a dig of a copy, for one runner process: each read tried once more when it fails, and the answer kept for the
 * run (a few thousand at most), so a settled run's branches never read it twice. `isDig` throws when both reads failed. `byRow` reads only
 * the dig's own row (0262's held_copy.is_copy_dig), for when the fuller read of the dig fails: only a dig of a copy has that row.
 */
export type CopyDigReader = Readonly<{
  read: (runId: string) => Promise<HeldCopyDigForRunner | null>;
  /** The dig read again past the kept answer (it joined its copy just now). */
  reread: (runId: string) => Promise<HeldCopyDigForRunner | null>;
  isDig: (runId: string) => Promise<boolean>;
  byRow: (runId: string) => Promise<boolean>;
}>;
const KEPT_ANSWERS = 2_000;
export function copyDigReader(pool: Pool): CopyDigReader {
  const held = new PostgresHeldCopyRunnerRepository(pool);
  const kept = new Map<string, boolean>();
  const twice = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch {
      return read();
    }
  };
  const keep = (runId: string, isDig: boolean): void => {
    if (kept.size >= KEPT_ANSWERS) kept.delete(kept.keys().next().value!);
    kept.set(runId.toLowerCase(), isDig);
  };
  const read = async (runId: string): Promise<HeldCopyDigForRunner | null> => {
    const dig = await twice(() => held.readDig(runId));
    keep(runId, dig !== null);
    return dig;
  };
  return Object.freeze({
    read,
    reread: read,
    isDig: async (runId: string) => kept.get(runId.toLowerCase()) ?? (await read(runId)) !== null,
    byRow: async (runId: string) => {
      const known = kept.get(runId.toLowerCase());
      if (known !== undefined) return known;
      const isDig = await twice(() => held.isCopyDig(runId));
      keep(runId, isDig);
      return isDig;
    }
  });
}

/** A run owed a place on a copy, placed at its settle (0262's join_bound, asked once more when it fails): the dig when it joined one. */
async function placeAtSettle(settings: PublicTreeRunnerSettings, reader: CopyDigReader, runId: string): Promise<HeldCopyDigForRunner | null> {
  const held = new PostgresHeldCopyRunnerRepository(settings.pool);
  const placed = await held.joinBound(runId).catch(() => held.joinBound(runId));
  if (placed === "NONE") return null;
  settings.log("HELD_COPY_DIG_PLACED_AT_SETTLE", { runId, outcome: placed });
  return placed === "JOINED" || placed === "ALREADY" ? reader.reread(runId) : null;
}

/**
 * The after-settle branch for a dig of a private copy (`PathRewriteRunnerSettings.publicDig`, asked after the public one): true when the
 * settled run is a dig of a copy, whose work on the copy then ran in the story's place. The dig's own paths are stored first, under its own
 * key, so a runner that stops is built again from the store alone. When the dig cannot be read, its own row alone says whether it is one
 * (only a dig of a copy has it): if so nothing is bought for it now and the held sweep writes it later from its stored result; if not,
 * the story is written as for any debate. When not even that can be read, the story is written too (a debate's story and suggestions are
 * never lost on a guess) and the team is alarmed: a dig of a copy is still written on its copy by the held sweep. Never rejects.
 */
export function heldDigOnSettle(settings: PublicTreeRunnerSettings, rewrite: () => PathRewriteRunnerSettings, reader: CopyDigReader = copyDigReader(settings.pool)):
  (input: StoryWriteInput, lease: StepLease) => Promise<boolean> {
  return async (input, lease) => {
    const held = new PostgresHeldCopyRunnerRepository(settings.pool);
    let dig: HeldCopyDigForRunner | null;
    try {
      dig = await reader.read(input.runId);
      // Not on a copy (yet): a run made for a reservation whose Start never joined it, or a re-admitted run of a copy's dig, is placed now,
      // on its copy or as a stray of its page, before anything is bought for it.
      if (dig === null) dig = await placeAtSettle(settings, reader, input.runId);
    } catch (error) {
      settings.log("HELD_COPY_DIG_UNREAD", { runId: input.runId, code: codeOf(error) });
      let byRow: boolean;
      try {
        byRow = await reader.byRow(input.runId);
      } catch (again) {
        teamAlarm(HELD_COPY_DIG_UNKNOWN_AT_SETTLE, { code: codeOf(again), runId: input.runId });
        settings.log("HELD_COPY_DIG_UNKNOWN_AT_SETTLE", { runId: input.runId, code: codeOf(again) });
        return false;
      }
      if (byRow) settings.log("HELD_COPY_DIG_LEFT_TO_SWEEP", { runId: input.runId });
      return byRow;
    }
    if (dig === null) return false;
    let release: (() => void) | null = null;
    try {
      if (dig.deleted || dig.state === "TAKEN_DOWN") {
        settings.log("HELD_COPY_DIG_CLOSED", { runId: input.runId, deleted: dig.deleted });
        return true;
      }
      // Hidden for a review (0265): nothing is stored or bought now; once the review ends the held sweep writes it from its stored result.
      if (dig.state === "UNDER_REVIEW") {
        settings.log("HELD_COPY_DIG_WAITS_FOR_REVIEW", { runId: input.runId });
        return true;
      }
      // Held from before its input is stored: the dig's run is already DONE here, so this process's held sweep may list it.
      release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(input.runId);
      const digPaths = await digPathsOf(rewrite(), input, lease);
      await lease(() => withRunContentLease(settings.pool, [input.runId], async () => {
        const sealed = await encryptAttestedContentForRun(settings.pool, input.runId, HELD_COPY_INPUT_CARRIER, input.runId.toLowerCase(), digPathsForStore(digPaths));
        if (sealed !== null) await held.recordInput(input.runId, input.workItemId, sealed);
      }));
      if (release === null) {
        settings.log("HELD_COPY_DIG_ALREADY_RUNNING", { runId: input.runId });
        return true;
      }
      holdDigPassages(input.runId, digPaths);
      try {
        await underHold(settings, input.runId, () => advanceHeldDig(settings, input.runId, lease));
      } finally {
        releaseRunPassages(input.runId);
      }
      return true;
    } catch (error) {
      settings.log("HELD_COPY_DIG_NOT_STARTED", { runId: input.runId, code: codeOf(error) });
      return true;
    } finally {
      release?.();
    }
  };
}

/**
 * `limit`: the digs one pass advances at most. `listed`: how many it reads to find them (0256's most), oldest first, so digs that wait
 * their turn after a failed try never keep a newer one from its turn.
 */
export const HELD_COPY_SWEEP_DEFAULTS = Object.freeze({ staleMs: 20 * 60_000, limit: 50, listed: 500,
  /** How long after its reservation the sweep leaves a run's join to the Start that made it. */
  boundGraceMs: 60_000,
  /** How long a re-opened round waits for the material its owner's "try again" keeps, before it ends without it. */
  materialWaitMs: DIG_PAGE_WAIT_MS,
  /** The pages with live copies settled in one pass after a review or a closure (0269). */
  pages: 20 });

/**
 * THE HELD SWEEP. First the runs owed a place on a copy (0262's list: a Start that stopped before its join, a join that failed, a
 * re-admitted run) are placed, on their copy or as strays. Then a dig of a copy whose runner stopped goes on from the rows already there, as
 * the public tree's sweep does for a public dig: the digs with no end mark whose own debate has ended (0256's list), each only once nothing
 * has worked on it for `staleMs` (no AI call of its run since); then the rounds their owners re-opened (0262's list), at once, each only while
 * nothing has worked on it since its re-open; each delayed one only once its wait has passed. A copy closed for good is remembered in
 * `closed` and not read again by this process. Each dig is advanced only under its hold (0265), so two runner processes never compose the same
 * turn: the one that does not get the hold leaves the dig this time. Last, the digs on pages closed for good still owed their close (0265) are
 * closed. Never rejects.
 */
export async function sweepHeldCopies(settings: PublicTreeRunnerSettings & Readonly<{ staleMs?: number; limit?: number;
  mapRun?: (runId: string) => Promise<void> }>, closed: Set<string> = new Set()): Promise<Readonly<{ listed: number; advanced: number }>> {
  const held = new PostgresHeldCopyRunnerRepository(settings.pool);
  const now = (settings.now ?? (() => new Date()))();
  const before = new Date(now.getTime() - (settings.staleMs ?? HELD_COPY_SWEEP_DEFAULTS.staleMs));
  let listed: readonly string[] = [];
  let advanced = 0;
  try {
    // Pages settled first (0269): the page text a copy keeps is dropped after a review that changed text or a closure, before any dig
    // could read it again, and the copy owners' notices are queued. A failure is logged with its code and the pass goes on.
    try {
      const settled = await held.settleCopyPages(HELD_COPY_SWEEP_DEFAULTS.pages);
      if (settled.pages > 0) settings.log("HELD_COPY_PAGES_SETTLED", { pages: settled.pages, dropped: settled.dropped, queued: settled.queued });
      // A page whose settle threw was rolled back alone; each is logged by its code and tried again on the next pass.
      for (const code of settled.failures ?? []) settings.log("HELD_COPY_PAGE_NOT_SETTLED", { code });
    } catch (error) {
      settings.log("HELD_COPY_PAGES_NOT_SETTLED", { code: codeOf(error) });
    }
    // Runs owed a place (their Start stopped between making the run and joining it, or its join failed, or a re-admission): placed first, on
    // their copy or as strays, once the API has had a minute to join them itself.
    const owed = await held.readBound(new Date(now.getTime() - HELD_COPY_SWEEP_DEFAULTS.boundGraceMs), HELD_COPY_SWEEP_DEFAULTS.listed);
    for (const runId of owed) {
      const placed = await held.joinBound(runId).catch((error: unknown) => `FAILED:${codeOf(error)}`);
      settings.log("HELD_COPY_DIG_PLACED_BY_SWEEP", { runId, outcome: placed });
    }
    const unfinished = await held.readUnfinished(before, HELD_COPY_SWEEP_DEFAULTS.listed);
    // A round its owner re-opened (0262) is listed apart, at once, while it has not ended; a dig closed for good in this process is never in it.
    const reopened = (await held.readReopened(now, HELD_COPY_SWEEP_DEFAULTS.listed)).filter((runId) => !unfinished.some((other) => same(other, runId)));
    listed = [...unfinished, ...reopened];
    const most = settings.limit ?? HELD_COPY_SWEEP_DEFAULTS.limit;
    for (const digRunId of listed) {
      if (advanced >= most) break;
      const key = digRunId.toLowerCase();
      const again = reopened.includes(digRunId);
      if ((!again && closed.has(key)) || settings.delays?.due(digRunId, now.getTime()) === false) continue;
      // Something worked on it lately (its after-settle branch, or another runner's pass): left to that, so nothing is bought twice. For a
      // re-opened round, lately means since its re-open, so the round before it never holds it back.
      const reopenedAt = again ? (await held.readRound(digRunId))?.reopened_at ?? null : null;
      const since = reopenedAt === null ? before : new Date(reopenedAt);
      const lately = (await settings.pool.query<{ lately: boolean }>(`SELECT EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry
          WHERE entry.run_id = $1 AND entry.action_kind = 'MODEL_CALL' AND entry.finished_at >= $2) AS lately`, [digRunId, since])).rows[0]?.lately === true;
      if (lately) continue;
      try {
        await settings.mapRun?.(digRunId);
      } catch (error) {
        settings.log("HELD_COPY_DIG_UNMAPPED", { runId: digRunId, code: codeOf(error) });
        continue;
      }
      const release = settings.inFlight === undefined ? () => undefined : settings.inFlight.begin(digRunId);
      if (release === null) continue;
      try {
        // Only under the dig's hold (0265): another runner process advancing it now keeps it, and this pass does nothing for it.
        const outcome = await underHold(settings, digRunId, () => advanceHeldDig(settings, digRunId));
        if (outcome === null) continue;
        if (!again && (outcome === "CLOSED" || outcome === "ENDED_UNWRITTEN" || outcome === "FINISHED")) closed.add(key);
        advanced += 1;
      } catch (error) {
        settings.log("HELD_COPY_DIG_NOT_HELD", { runId: digRunId, code: codeOf(error) });
      } finally {
        release();
      }
    }
    // Digs on pages closed for good still owed their close (0265), those marked finished before it included: each turn left with no row
    // gets its FAILED row, the round its end, so no copy's Delete waits on them.
    for (const digRunId of await held.readClosedOwed(HELD_COPY_SWEEP_DEFAULTS.listed)) {
      const done = await held.closeDig(digRunId).then((answer) => answer.outcome, (error: unknown) => `FAILED:${codeOf(error)}`);
      settings.log("HELD_COPY_DIG_CLOSED_BY_SWEEP", { runId: digRunId, outcome: done });
    }
  } catch (error) {
    settings.log("HELD_COPY_SWEEP_UNREAD", { code: codeOf(error) });
  }
  return Object.freeze({ listed: listed.length, advanced });
}
