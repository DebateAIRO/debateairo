import {
  DigCheckVersionAcceptedSchema, DigCheckVersionRequestSchema, OwnDigCheckSchema, type DigCheckVersionAccepted, type OwnDigCheck
} from "@debateai/contract";
import {
  DIG_CHECK_SUBMISSION_CARRIER, DIG_CHECK_VERDICT_CARRIER, PATH_UPDATE_CARRIER, PostgresDigCheckRepository, PostgresPublicTreeRunnerRepository,
  decryptContentForRun, digCheckSealIdOf, encryptAttestedContentForRun, withRunContentLease, type OwnDigCheckRounds, type Pool
} from "@debateai/db";
import { digPublicTextsOf, submittedVersionOf, type DigVersion } from "@debateai/judgement";
import { exhaustive } from "@debateai/kernel";

/**
 * MIGRATION 0249: THE PERSON'S SIDE OF THE ONE CHECK ON THEIR DIG OF A PUBLIC DEBATE. The check refused the dig's texts and proposed a
 * version of the ones it named; the person reads it here (each text as their dig had it and as proposed, and the web sources it drops),
 * and sends a version: the proposal as it is, or with their own words in the texts it rewrote, nothing else. The version is sealed under
 * the dig's own key and goes to a re-check by the same check, fresh, which the runner runs on the dig's own run. A re-check is a new
 * press: it starts only when the person's month has room, as a new dig does; otherwise it waits, kept, and starts on the person's next
 * read once the month has room. Only the dig's owner, inside their own request, reaches any of it (the database's own question).
 */

export type DigCheckRoutePorts = Readonly<{
  /** The API's request pool, inside the person's own request. */
  pool: Pool;
  ownerRef: string;
  runId: string;
  /** Whether the person's month has room for a new press now (the room read new digs wait on). */
  hasRoom: () => Promise<boolean>;
  /** What one re-check is expected to take of the person's month, in basis points, from what this dig's checks took; null: unknown. */
  recheckShare?: (checkedRounds: number) => Promise<number | null>;
}>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A sealed proposal or version, each member kept only in its form. */
function versionOf(value: unknown): DigVersion | null {
  if (!isRecord(value) || !Array.isArray(value.texts) || !Array.isArray(value.drop_sources)) return null;
  return Object.freeze({
    texts: Object.freeze(value.texts.flatMap((entry: unknown) => isRecord(entry) && typeof entry.pointer === "string" && typeof entry.text === "string"
      ? [Object.freeze({ pointer: entry.pointer, text: entry.text })] : [])),
    drop_sources: Object.freeze(value.drop_sources.filter((pointer: unknown): pointer is string => typeof pointer === "string"))
  });
}

/** The newest refusal of the person's rounds, when a version may be sent for it: its proposal opened, and the row it judged. */
async function openProposal(ports: DigCheckRoutePorts, rounds: OwnDigCheckRounds): Promise<Readonly<{ round: number; proposal: DigVersion; judged: unknown }> | null> {
  const newest = rounds.verdicts.at(-1);
  if (!rounds.may_send || newest === undefined || newest.verdict !== "REFUSED" || newest.proposal === null || newest.judged_update_id === null) return null;
  const { pool, runId } = ports;
  const proposalEnvelope = newest.proposal;
  const judgedId = newest.judged_update_id.toLowerCase();
  const line = (await new PostgresPublicTreeRunnerRepository(pool).readLine(rounds.parent_run_id).catch(() => null)) ?? [];
  const entry = line.find((candidate) => candidate.entry_id?.toLowerCase() === judgedId && candidate.run_id.toLowerCase() === runId.toLowerCase());
  if (entry === undefined || entry.content === null) return null;
  const entryContent = entry.content;
  return withRunContentLease(pool, [runId], async () => {
    const proposal = versionOf(await decryptContentForRun<unknown>(pool, runId, DIG_CHECK_VERDICT_CARRIER, digCheckSealIdOf(runId, newest.round), proposalEnvelope, null));
    const judged = await decryptContentForRun<unknown>(pool, runId, PATH_UPDATE_CARRIER, judgedId, entryContent, null);
    return proposal === null ? null : Object.freeze({ round: newest.round, proposal, judged });
  });
}

/** The state of the person's dig as their page says it. */
function stateOf(rounds: OwnDigCheckRounds): OwnDigCheck["state"] {
  if (rounds.submissions.some((submission) => submission.opened_at === null)) return "WAITING_FOR_ROOM";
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
 * GET /v1/runs/{id}/dig-check: the person's own dig's rounds, and the newest refusal's proposal while a version may be sent. A version that
 * waits for room is opened here once the person's month has it. Null: not their dig on a public debate.
 */
export async function readOwnDigCheck(ports: DigCheckRoutePorts): Promise<OwnDigCheck | null> {
  const repository = new PostgresDigCheckRepository(ports.pool);
  let rounds = await repository.readOwnRounds(ports.ownerRef, ports.runId);
  if (rounds === null) return null;
  if (rounds.submissions.some((submission) => submission.opened_at === null) && await ports.hasRoom()) {
    await repository.openOwnWaiting(ports.ownerRef, ports.runId);
    rounds = await repository.readOwnRounds(ports.ownerRef, ports.runId);
    if (rounds === null) return null;
  }
  const opened = stateOf(rounds) === "KEPT_PRIVATE" ? await openProposal(ports, rounds).catch(() => null) : null;
  const judged = opened === null ? null : digPublicTextsOf(opened.judged);
  const textOf = new Map((judged?.texts ?? []).map((text) => [text.pointer, text.text]));
  const sourceOf = new Map((judged?.sources ?? []).map((source) => [source.pointer, source.source]));
  const proposal = opened === null || judged === null ? null : {
    texts: opened.proposal.texts.map((entry) => ({ pointer: entry.pointer, before: textOf.get(entry.pointer) ?? "", after: entry.text })),
    drop_sources: opened.proposal.drop_sources.map((pointer) => {
      const source = sourceOf.get(pointer);
      return { pointer, title: typeof source?.title === "string" ? source.title : null, site: typeof source?.site === "string" ? source.site : "" };
    })
  };
  const checked = rounds.verdicts.filter((verdict) => verdict.verdict !== "NOTHING_NEW").length;
  const share = proposal === null || ports.recheckShare === undefined ? null : await ports.recheckShare(Math.max(1, checked)).catch(() => null);
  return OwnDigCheckSchema.parse({
    state: stateOf(rounds), round: rounds.round,
    rounds: rounds.verdicts.map((verdict) => ({ round: verdict.round, verdict: verdict.verdict, reason: verdict.reason, recorded_at: new Date(verdict.recorded_at).toISOString() })),
    proposal, may_send: proposal !== null,
    ...(share === null ? {} : { recheck_month_basis_points: share })
  });
}

export type DigVersionSent =
  | Readonly<{ kind: "ACCEPTED"; body: DigCheckVersionAccepted }>
  | Readonly<{ kind: "REFUSED"; status: 400 | 404 | 409; error: string }>;

/**
 * POST /v1/runs/{id}/dig-check: the person's version for the round after their newest refusal, held to its proposal (only the texts it
 * rewrote may carry their own words; the sources it drops are dropped), sealed under the dig's key, then opened for its re-check when their
 * month has room, else kept waiting.
 */
export async function sendDigVersion(ports: DigCheckRoutePorts, body: unknown): Promise<DigVersionSent> {
  const parsed = DigCheckVersionRequestSchema.safeParse(body);
  if (!parsed.success) return Object.freeze({ kind: "REFUSED", status: 400, error: "MALFORMED_REQUEST" });
  const repository = new PostgresDigCheckRepository(ports.pool);
  const rounds = await repository.readOwnRounds(ports.ownerRef, ports.runId);
  if (rounds === null) return Object.freeze({ kind: "REFUSED", status: 404, error: "RUN_NOT_FOUND" });
  const opened = await openProposal(ports, rounds).catch(() => null);
  if (opened === null || parsed.data.round !== opened.round + 1) return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NO_PROPOSAL" });
  const held = submittedVersionOf(opened.proposal, parsed.data.texts);
  if (held === null) return Object.freeze({ kind: "REFUSED", status: 400, error: "DIG_CHECK_VERSION_INVALID" });
  const texts = held.version.texts.map((entry) => ({ pointer: entry.pointer, text: entry.text }));
  const sealed = await withRunContentLease(ports.pool, [ports.runId], () => encryptAttestedContentForRun(ports.pool, ports.runId, DIG_CHECK_SUBMISSION_CARRIER,
    digCheckSealIdOf(ports.runId, parsed.data.round), { texts }));
  if (sealed === null) return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NOT_SEALED" });
  const open = await ports.hasRoom();
  const outcome = await repository.submit({ ownerRef: ports.ownerRef, runId: ports.runId, round: parsed.data.round, content: sealed,
    edited: held.edits.filter((edit) => edit.by === "AUTHOR").map((edit) => edit.pointer), open });
  switch (outcome) {
    case "OPENED": return Object.freeze({ kind: "ACCEPTED", body: DigCheckVersionAcceptedSchema.parse({ state: "CHECKING", round: parsed.data.round }) });
    case "WAITING": return Object.freeze({ kind: "ACCEPTED", body: DigCheckVersionAcceptedSchema.parse({ state: "WAITING_FOR_ROOM", round: parsed.data.round }) });
    case "ALREADY": return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_VERSION_SENT" });
    case "NOT_OPEN": return Object.freeze({ kind: "REFUSED", status: 409, error: "DIG_CHECK_NO_PROPOSAL" });
    case "NOT_FOUND": return Object.freeze({ kind: "REFUSED", status: 404, error: "RUN_NOT_FOUND" });
    default: return exhaustive(outcome);
  }
}
