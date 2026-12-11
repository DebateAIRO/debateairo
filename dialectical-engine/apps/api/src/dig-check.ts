import {
  DigCheckVersionAcceptedSchema, DigCheckVersionRefusedSchema, DigCheckVersionRequestSchema, OwnDigCheckSchema, type DigCheckVersionAccepted,
  type DigCheckVersionRefused, type OwnDigCheck
} from "@debateai/contract";
import {
  DIG_CHECK_SUBMISSION_CARRIER, DIG_CHECK_VERDICT_CARRIER, PATH_UPDATE_CARRIER, PostgresDigCheckRepository, PostgresPublicTreeRunnerRepository,
  decryptContentForRun, digCheckSealIdOf, encryptAttestedContentForRun, withRunContentLease, type OwnDigCheckRounds, type Pool
} from "@debateai/db";
import {
  applyDigVersion, digCheckCallsOf, digPublicTextsOf, digTextMaxChars, digVersionOf, isRemovablePointer, isSourcePointer, offerCheckCallsOf, refusedTextsOf,
  submittedVersionOf, type DigPublicTexts, type DigVersion
} from "@debateai/judgement";
import { exhaustive } from "@debateai/kernel";

/**
 * MIGRATION 0250: THE PERSON'S SIDE OF THE ONE CHECK ON THEIR DIG OF A PUBLIC DEBATE. The check refused the dig's texts, named the ones that
 * cannot be public and offered a version of them; the person reads it here (each named text as their dig had it and as offered, and the
 * web sources it drops), and sends a version: each named text as offered, in their own words, or taken out where the page can do without
 * it. Code holds their words to what the check's offer is held to (no new number, address or link, no hidden character, the page's limit
 * for that text) and to no text the check already refused at that place. The version is sealed under the dig's own key and goes to a
 * re-check by the same check, fresh, which the runner runs on the dig's own run; the offer as it was, on a path that did not move, goes
 * public with no re-check. A re-check is a new press: it starts only when the person's month has room and none of their other re-checks is
 * open; otherwise it waits, kept, and starts on the person's next read. Only the dig's owner, inside their own signed-in request, reaches
 * any of it (the database's own question).
 */

export type DigCheckRoutePorts = Readonly<{
  /** The API's request pool, inside the person's own request. */
  pool: Pool;
  ownerRef: string;
  runId: string;
  /** Whether the person's month has room for a new press now (the room read new digs wait on). */
  hasRoom: () => Promise<boolean>;
  /**
   * What one re-check is expected to take of the person's month, in basis points, from what this dig's checks took (`check`), and with the
   * path written again first (`withRewrite`, at most what every rewrite of the dig took); null: unknown.
   */
  recheckShare?: (checkedRounds: number) => Promise<Readonly<{ check: number; withRewrite: number; oneCall: number }> | null>;
}>;

type Opened = Readonly<{ round: number; offer: DigVersion; judged: DigPublicTexts; judgedRow: Readonly<Record<string, unknown>>; problem: readonly string[];
  refused: ReadonlyMap<string, ReadonlySet<string>> }>;

/** The newest refusal of the person's rounds, when a version may be sent for it: its offer opened, the texts it judged, and every refused text. */
async function openRefusal(ports: DigCheckRoutePorts, rounds: OwnDigCheckRounds): Promise<Opened | null> {
  const newest = rounds.verdicts.at(-1);
  if (!rounds.may_send || newest === undefined || newest.verdict !== "REFUSED" || newest.proposal === null || newest.judged_update_id === null) return null;
  const { pool, runId } = ports;
  const offerEnvelope = newest.proposal;
  const line = (await new PostgresPublicTreeRunnerRepository(pool).readLine(rounds.parent_run_id).catch(() => null)) ?? [];
  const openRow = async (updateId: string): Promise<unknown> => {
    const entry = line.find((candidate) => candidate.entry_id?.toLowerCase() === updateId.toLowerCase() && candidate.run_id.toLowerCase() === runId.toLowerCase());
    return entry === undefined || entry.content === null ? null : decryptContentForRun<unknown>(pool, runId, PATH_UPDATE_CARRIER, updateId.toLowerCase(), entry.content, null);
  };
  return withRunContentLease(pool, [runId], async () => {
    const offer = digVersionOf(await decryptContentForRun<unknown>(pool, runId, DIG_CHECK_VERDICT_CARRIER, digCheckSealIdOf(runId, newest.round), offerEnvelope, null));
    const judgedRow = await openRow(newest.judged_update_id!);
    const judged = digPublicTextsOf(judgedRow);
    if (offer === null || judged === null) return null;
    return Object.freeze({ round: newest.round, offer, judged, judgedRow: judgedRow as Readonly<Record<string, unknown>>, problem: newest.problem_pointers,
      refused: await refusedTextsOf(openRow, rounds.verdicts) });
  });
}

/**
 * How many calls the small check makes for the offer as it was, as the runner builds them (`offerCheckCallsOf` on the row the offer
 * makes): one for each kind the offer rewrote, a kind something was taken out of read whole; the full check's count when the runner
 * would fall back to it.
 */
function offerCheckCallCountOf(opened: Opened): number {
  const held = submittedVersionOf({ judged: opened.judged, problem: opened.problem, offer: opened.offer, submitted: { texts: [], remove: [] }, refused: opened.refused });
  if ("problem" in held) return 1;
  const applied = digPublicTextsOf(applyDigVersion(opened.judgedRow, held.version, held.edits));
  if (applied === null) return 1;
  return Math.max(1, (offerCheckCallsOf(applied, opened.offer) ?? digCheckCallsOf(applied)).length);
}

/** The state of the person's dig as their page says it. */
function stateOf(rounds: OwnDigCheckRounds): OwnDigCheck["state"] {
  // A version that waits but that the dig can no longer take (the debate is no longer public, the dig was taken out) says so.
  if (rounds.submissions.some((submission) => submission.opened_at === null)) return rounds.may_send ? "WAITING_FOR_ROOM" : "CANNOT_SEND";
  const outcome = rounds.outcome;
  switch (outcome) {
    case null: return "CHECKING";
    case "ALLOWED": return "ON_THE_PAGE";
    case "REFUSED": return "KEPT_PRIVATE";
    case "UNAVAILABLE": return "UNAVAILABLE";
    default: return exhaustive(outcome);
  }
}

/**
 * GET /v1/runs/{id}/dig-check: the person's own dig's rounds, and the newest refusal's offer while a version may be sent. A version that
 * waits for room is opened here once the person's month has it. Null: not their dig on a public debate.
 */
export async function readOwnDigCheck(ports: DigCheckRoutePorts): Promise<OwnDigCheck | null> {
  const repository = new PostgresDigCheckRepository(ports.pool);
  let rounds = await repository.readOwnRounds(ports.ownerRef, ports.runId);
  if (rounds === null) return null;
  if (rounds.submissions.some((submission) => submission.opened_at === null) && rounds.may_send && await ports.hasRoom()) {
    await repository.openOwnWaiting(ports.ownerRef, ports.runId);
    rounds = await repository.readOwnRounds(ports.ownerRef, ports.runId);
    if (rounds === null) return null;
  }
  const opened = stateOf(rounds) === "KEPT_PRIVATE" ? await openRefusal(ports, rounds).catch(() => null) : null;
  const proposal = opened === null ? null : (() => {
    const textOf = new Map(opened.judged.texts.map((text) => [text.pointer, text.text]));
    const sourceOf = new Map(opened.judged.sources.map((source) => [source.pointer, source.source]));
    const offered = new Map(opened.offer.texts.map((entry) => [entry.pointer, entry.text]));
    return {
      texts: opened.problem.filter((pointer) => !isSourcePointer(pointer) && textOf.has(pointer)).map((pointer) => ({
        pointer, before: textOf.get(pointer)!, after: offered.get(pointer) ?? null, remove_offered: opened.offer.remove_texts.includes(pointer),
        removable: isRemovablePointer(pointer), max_chars: digTextMaxChars(pointer) })),
      drop_sources: opened.problem.filter((pointer) => sourceOf.has(pointer)).map((pointer) => {
        const source = sourceOf.get(pointer);
        return { pointer, title: typeof source?.title === "string" ? source.title : null, site: typeof source?.site === "string" ? source.site : "" };
      })
    };
  })();
  const checked = rounds.verdicts.filter((verdict) => verdict.verdict === "ALLOWED" || verdict.verdict === "REFUSED" || verdict.verdict === "OFFER_CHECKED").length;
  const share = proposal === null || ports.recheckShare === undefined ? null : await ports.recheckShare(Math.max(1, checked)).catch(() => null);
  const read = {
    state: stateOf(rounds), round: rounds.round,
    rounds: rounds.verdicts.map((verdict) => ({ round: verdict.round, verdict: verdict.verdict, reason: verdict.reason, recorded_at: new Date(verdict.recorded_at).toISOString() })),
    proposal, may_send: proposal !== null, own_edits_left: Math.max(0, Math.min(3, rounds.own_edits_left)),
    // A version with the person's own words is a full check, and a path that moved is written again first. The offer as it was, on a path
    // that did not move, is read by the small check alone: as many calls as it makes for this offer, each at what one call of this
    // dig's checks took on average.
    ...(share === null ? {} : { recheck_month_basis_points: rounds.path_moved ? share.withRewrite : share.check,
      offer_check_month_basis_points: rounds.path_moved ? share.withRewrite : share.oneCall * (opened === null ? 1 : offerCheckCallCountOf(opened)) }),
    ...(proposal === null ? {} : { recheck_rewrites: rounds.path_moved })
  };
  // What was stored never makes the read fail: a refusal whose offer the page cannot show is told without it, and no version is offered.
  const parsed = OwnDigCheckSchema.safeParse(read);
  if (parsed.success) return parsed.data;
  console.error(JSON.stringify({ event: "api.dig_check.read_unshowable", issues: parsed.error.issues.length }));
  return OwnDigCheckSchema.parse({ ...read, proposal: null, may_send: false });
}

export type DigVersionSent =
  | Readonly<{ kind: "ACCEPTED"; body: DigCheckVersionAccepted }>
  | Readonly<{ kind: "REFUSED"; status: 400 | 404 | 409; error: string; pointer?: string; guard?: DigCheckVersionRefused["guard"] }>;

/**
 * POST /v1/runs/{id}/dig-check: the person's version for the round after their newest refusal, held to it (`submittedVersionOf`: only the
 * named texts, each the offer's, their own words or taken out where allowed; the named sources dropped), sealed under the dig's key, then
 * opened for its re-check when their month has room, else kept waiting. Only what the person sent is sealed: the runner holds it to the
 * same refusal again before anything is written from it.
 */
export async function sendDigVersion(ports: DigCheckRoutePorts, body: unknown): Promise<DigVersionSent> {
  const parsed = DigCheckVersionRequestSchema.safeParse(body);
  if (!parsed.success) return Object.freeze({ kind: "REFUSED", status: 400, error: "MALFORMED_REQUEST" });
  const repository = new PostgresDigCheckRepository(ports.pool);
  const rounds = await repository.readOwnRounds(ports.ownerRef, ports.runId);
  if (rounds === null) return Object.freeze({ kind: "REFUSED", status: 404, error: "RUN_NOT_FOUND" });
  const opened = await openRefusal(ports, rounds).catch(() => null);
  if (opened === null || parsed.data.round !== opened.round + 1) return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NO_PROPOSAL" });
  const submitted = { texts: parsed.data.texts, remove: parsed.data.remove ?? [] };
  const held = submittedVersionOf({ judged: opened.judged, problem: opened.problem, offer: opened.offer, submitted, refused: opened.refused });
  if ("problem" in held) {
    // A text of the person's own that does not pass a guard is named, with the guard, for the page to show beside it.
    const guard = DigCheckVersionRefusedSchema.shape.guard.unwrap().safeParse(held.problem);
    return Object.freeze({ kind: "REFUSED", status: 400, error: "DIG_CHECK_VERSION_INVALID",
      ...(held.pointer === undefined || !guard.success ? {} : { pointer: held.pointer, guard: guard.data }) });
  }
  if (held.ownWords && rounds.own_edits_left < 1) return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NO_OWN_EDITS_LEFT" });
  // Sealed as the person sent it, each text trimmed; texts equal to the offer's are the offer's (`edits`), never the person's.
  const own = held.edits.filter((edit) => edit.by === "AUTHOR").map((edit) => edit.pointer);
  const sealedTexts = held.version.texts.filter((entry) => own.includes(entry.pointer)).map((entry) => ({ pointer: entry.pointer, text: entry.text }));
  const sealedRemove = submitted.remove.filter((pointer) => held.version.remove_texts.includes(pointer));
  const sealed = await withRunContentLease(ports.pool, [ports.runId], () => encryptAttestedContentForRun(ports.pool, ports.runId, DIG_CHECK_SUBMISSION_CARRIER,
    digCheckSealIdOf(ports.runId, parsed.data.round), { texts: sealedTexts, remove: sealedRemove }));
  if (sealed === null) return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NOT_SEALED" });
  const open = await ports.hasRoom();
  const outcome = await repository.submit({ ownerRef: ports.ownerRef, runId: ports.runId, round: parsed.data.round, content: sealed, edited: own, open });
  switch (outcome) {
    case "OPENED": return Object.freeze({ kind: "ACCEPTED", body: DigCheckVersionAcceptedSchema.parse({ state: "CHECKING", round: parsed.data.round }) });
    case "WAITING": return Object.freeze({ kind: "ACCEPTED", body: DigCheckVersionAcceptedSchema.parse({ state: "WAITING_FOR_ROOM", round: parsed.data.round }) });
    case "ALREADY": return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_VERSION_SENT" });
    case "NOT_OPEN": return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NO_PROPOSAL" });
    case "NO_OWN_EDITS_LEFT": return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NO_OWN_EDITS_LEFT" });
    case "NOT_FOUND": return Object.freeze({ kind: "REFUSED", status: 404, error: "RUN_NOT_FOUND" });
    default: return exhaustive(outcome);
  }
}
