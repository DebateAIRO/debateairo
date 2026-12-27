import type { PostgresRightNowRepository, RightNowCallsRow, RightNowCounts, RightNowGateRow, RightNowMeasured, RightNowPreviousGate,
  RightNowWaitingRow } from "@debateai/db";
import {
  PREVIEW_PROVIDER_REF_MODELS, createPreviewGateStateRpcPort, createPreviewRemainingRpcPort, previewGateSocket, previewModelRow, previewModelRowForRef, previewRowMayBeAsked,
  type PreviewGateRemaining, type PreviewGateSettings, type PreviewGateState
} from "@debateai/providers";
import { GATE_NAMES, RIGHT_NOW_LIMITS, type GateName, type RightNowStatus } from "@debateai/contract";
import { MailDeliveryError, type TemplatedMailChannel } from "./mail-channel.js";
import { bucharestDayOf, nextBucharestMidnight } from "./preview-budget-estimate.js";
import { gateInUse, WEB_SEARCH_GATE, type RightNowLineUp } from "./right-now.js";
import { alarmFactsOf, earlyLimitMail, sendRightNowMail } from "./right-now-mail.js";

/**
 * THE COUNTS OF EACH MINUTE. Once a whole minute, on the release that takes the traffic, one pass reads how each company's gate stands and
 * what the database knows, and writes one row for the minute (migration 0282). The Team page and the alarm emails are made from these rows.
 *
 * It never asks an AI and never makes a gate ask one: of a gate it can reach only the two reads handed to it (`/state` and `/remaining`),
 * which the gate answers from its own book under a shared lock. That matters more than tidiness, because a gate stops itself after five
 * calls in a row that never reached their company, and a check a minute that was a call would stop a gate in five minutes.
 *
 * One writer a minute: the minute is the row's key, so of two processes, or of two releases during an upload, one writes and the other
 * learns that it did not, and does nothing more. A minute nobody wrote stays missing: the page shows it as a gap. The calls are the
 * exception, since the call record keeps them: the first pass after a pause counts the last hour's calls again.
 */
const MINUTE = 60_000;
/** The calls of the last ten minutes are counted again at each pass: a call's row can be written a little after the call ended. */
const RECOUNT_MS = 10 * MINUTE;
const RECOUNT_AFTER_PAUSE_MS = 65 * MINUTE;
/** How many of the newest rows of the call record a pass may look at, and how many the usual answer time is made from. */
const CALL_ROWS = 5_000;
const USUAL_ROWS = 20_000;
const USUAL_EVERY_MS = 10 * MINUTE;
/** The early email's mark, as a share. The database step has the same one, for the moment it was passed. */
const EARLY_SHARE = RIGHT_NOW_LIMITS.earlyPercent * 100;
const RETIRE_EVERY_MS = 60 * MINUTE;
/** A state no call and no check has borne out for this long is not said any more. */
const TROUBLE_KEPT_MS = 30 * MINUTE;
const CHECK_COUNTS_MS = 15 * MINUTE;
/** The calls that tell how a company stands: those of the last five minutes, or of the last fifteen when those were few. */
const JUST_NOW_MS = 5 * MINUTE;
const LATELY_MS = 15 * MINUTE;
const CALLS_THAT_TELL = 5;
/** Below half answered a company stops answering; it answers again only from 70% on, so it does not flicker around one line (percent). */
const STOPS_BELOW = 50;
const ANSWERS_AGAIN_FROM = 70;
/** Without room for its largest call for this many counted minutes in a row, a gate has no mere busy minute any more. */
const TIGHT_MINUTES = 3;

/** An AI's name as the table takes it. Another one is left out of its row: it must not cost the team the whole minute. */
const STORED_NAME = /^[A-Za-z0-9._:/-]{1,60}$/u;

/** The two reads of a gate the writer is given: nothing here can start a call or re-open a gate. */
type GateReads = Readonly<{ state(): Promise<PreviewGateState>; remaining(): Promise<PreviewGateRemaining> }>;
export type RightNowGateReads = Readonly<Partial<Record<GateName, GateReads>>>;
/** Each gate the site has a socket for, with its two reads and nothing else. Both are answered from the gate's own book. */
export function rightNowGateReadsOf(settings: PreviewGateSettings): RightNowGateReads {
  const reads: Partial<Record<GateName, GateReads>> = {};
  for (const gate of GATE_NAMES) {
    const socket = previewGateSocket(settings, gate);
    if (socket === undefined) continue;
    const config = { budget_socket: socket, scope_id: settings.scope_id };
    const state = createPreviewGateStateRpcPort(config), remaining = createPreviewRemainingRpcPort(config, undefined, { dailyPot: true });
    reads[gate] = Object.freeze({ state: () => state.state(), remaining: () => remaining.remaining() });
  }
  return Object.freeze(reads);
}

/** The gates, each AI's maker and gate, and each plan's AIs, from the reviewed rows and the line-up of the site's settings. */
export function rightNowLineUpOf(gates: RightNowGateReads, rosters: Readonly<{ free: readonly string[]; premium: readonly string[] }>): RightNowLineUp {
  return Object.freeze({
    gates: GATE_NAMES.filter((gate) => gates[gate] !== undefined),
    modelOf: (model: string) => { const row = previewModelRow(model); return row === undefined ? undefined : { maker: row.maker, gate: row.provider }; },
    plans: [{ plan: "free", models: rosters.free }, { plan: "premium", models: rosters.premium }] as const
  });
}

/** The gate behind every reference the call record can name an AI with. One this site itself never asks says nothing about its company. */
export const gateOfEveryRef = (): Readonly<Record<string, GateName>> => Object.freeze(Object.fromEntries(
  Object.keys(PREVIEW_PROVIDER_REF_MODELS).flatMap((ref) => { const row = previewModelRowForRef(ref); return row === undefined || !previewRowMayBeAsked(row) ? [] : [[ref, row.provider as GateName]]; })));

export type RightNowGateAnswer = Readonly<{ state: PreviewGateState; remaining: PreviewGateRemaining | null }>;

/**
 * The share of the day used, in hundredths of a percent: the larger of the budget's share and the calls' share. Never the amount.
 *   held      what the gate counts as used, with the most that each call still running may cost;
 *   settled   the least that is used for sure: the same without the running calls, each taken at the largest hold there is;
 *   full      the calls that have ended leave nothing, so the gate refuses every call;
 *   short     something may be left, but less than the largest call may cost: that one is refused, and a smaller one still answered;
 *   settledShort   the calls that have ended are enough for that by themselves.
 * What ended calls used never becomes less within a day, so the most known before (`known`, `settledNanoUsd` of an earlier read of the same
 * day) counts too: with many calls running at every read, one read alone would say too little. That amount stays in the writer's memory.
 */
export function usedShareOf(state: PreviewGateState, remaining: PreviewGateRemaining, known = 0n): Readonly<{
  held: number; settled: number; full: boolean; short: boolean; settledShort: boolean; settledNanoUsd: bigint;
}> {
  const pot = remaining.dailyPotNanoUsd ?? 0n;
  const most = state.counts.max_paid_posts_per_day, out = state.counts.in_flight;
  const largest = remaining.largestReservationNanoUsd, largestFinal = remaining.largestFinalWriterReservationNanoUsd ?? 0n;
  const used = pot - remaining.remainingNanoUsd, usedCalls = most - remaining.remainingCalls;
  const ended = used - BigInt(out) * (largestFinal > largest ? largestFinal : largest);
  const settled = ended > known ? ended : known < used ? known : used;
  const share = (amount: bigint, calls: number): number => Math.min(10_000, Math.max(0, pot <= 0n ? 0 : Number(amount * 10_000n / pot), most <= 0 ? 0 : Math.floor(calls * 10_000 / most)));
  // Every web search costs the same, so where one does not fit none does.
  const least = state.provider === WEB_SEARCH_GATE ? largest : 1n;
  const full = usedCalls - out >= most || pot - settled < least;
  return {
    held: full ? 10_000 : Math.min(9_999, share(used, usedCalls)), settled: full ? 10_000 : Math.min(9_999, share(settled, usedCalls - out)),
    full, short: remaining.remainingCalls === 0 || remaining.remainingNanoUsd < largest, settledShort: full || pot - settled < largest, settledNanoUsd: settled
  };
}

/** The code of a check the gate itself refused for its limit: the only refusal of a gate that the site keeps as one. */
const CHECK_REFUSED_FOR_THE_LIMIT = "PROVIDER_PROBE_GATE_REFUSED";
/**
 * Whether a day's share can be read from what a gate said at this minute. The gate keeps its two answers apart, each for a second, so
 * around midnight one can be of the new day and the other of the old: then, and in the day's first minute, there is no share.
 */
const sameDay = (minute: Date, state: PreviewGateState): boolean =>
  state.today === bucharestDayOf(minute) && bucharestDayOf(new Date(minute.getTime() - MINUTE)) === state.today;

/** Why a check of an AI found no answer, from the code the check kept. */
export function checkWhyOf(code: string | null): "TOO_SLOW" | "BUSY" | "AT_LIMIT" | "GATE" | "FAILED" {
  if (code === null) return "FAILED";
  if (code === "PROVIDER_PROBE_TIMED_OUT") return "TOO_SLOW";
  if (code === "PROVIDER_PROBE_HTTP_429" || code === "PROVIDER_PROBE_HTTP_503" || code === "PROVIDER_PROBE_HTTP_529" || code === "PROVIDER_PROBE_UNBILLED_REFUSAL") return "BUSY";
  if (code.startsWith("PROVIDER_PROBE_GATE_")) return "GATE";
  return "FAILED";
}

type Tally = Readonly<{ answered: number; timedOut: number; refused: number; failed: number }>;
const tally = (calls: readonly RightNowCallsRow[], gate: string, from: number): Tally => calls.filter((row) => row.gate === gate && new Date(row.minute).getTime() >= from)
  .reduce<Tally>((sum, row) => ({ answered: sum.answered + row.answered, timedOut: sum.timedOut + row.timed_out, refused: sum.refused + row.refused, failed: sum.failed + row.failed }),
    { answered: 0, timedOut: 0, refused: 0, failed: 0 });
const troubleOf = (calls: Tally): RightNowStatus =>
  calls.timedOut >= calls.refused && calls.timedOut >= calls.failed ? "TOO_SLOW" : calls.refused >= calls.failed ? "BUSY" : "FAILING";
const GATE_SAYS: ReadonlySet<string> = new Set(["AT_LIMIT", "GATE_STOPPED", "GATE_CLOSED", "GATE_SILENT"]);

/**
 * How a gate's company stands at this minute. What the gate itself says comes first; then the last five minutes' calls (or the last
 * fifteen's, when those were few); then a check of the last fifteen minutes; and when there is nothing new, the trouble already known
 * stands for half an hour, because a company nobody calls does not get better by it.
 */
export function gateStatusOf(input: Readonly<{
  gate: string; minute: number; answer: RightNowGateAnswer | null; atLimit: boolean; previous: RightNowPreviousGate | undefined;
  calls: readonly RightNowCallsRow[]; check: Readonly<{ at: string; answered: boolean; code: string | null }> | undefined;
}>): Readonly<{ status: RightNowStatus; seenAt: number | null }> {
  const { gate, minute, answer, previous } = input;
  const said = (status: RightNowStatus) => ({ status, seenAt: minute });
  if (answer === null) return said("GATE_SILENT");
  if (answer.state.state === "halted") return said("GATE_STOPPED");
  if (answer.state.state === "initialized" || !answer.state.windowOpen) return said("GATE_CLOSED");
  if (answer.remaining === null) return said("GATE_SILENT");
  if (input.atLimit) return said("AT_LIMIT");
  const since = previous?.status_since == null ? null : new Date(previous.status_since).getTime();
  // Calls and checks from before the gate had room, or was open, again say nothing about the company now.
  const from = previous === undefined ? Number.NEGATIVE_INFINITY : GATE_SAYS.has(previous.status) ? minute : previous.status === "NO_CALLS" && since !== null ? since : Number.NEGATIVE_INFINITY;
  const inTrouble = previous?.status === "TOO_SLOW" || previous?.status === "BUSY" || previous?.status === "FAILING";
  for (const stretch of [JUST_NOW_MS, LATELY_MS]) {
    const calls = tally(input.calls, gate, Math.max(from, minute - stretch));
    const all = calls.answered + calls.timedOut + calls.refused + calls.failed;
    if (all < CALLS_THAT_TELL) continue;
    const share = calls.answered * 100 / all;
    if (inTrouble ? share >= ANSWERS_AGAIN_FROM : share >= STOPS_BELOW) return said("ANSWERING");
    return said(share < STOPS_BELOW ? troubleOf(calls) : previous!.status as RightNowStatus);
  }
  const checkedAt = input.check === undefined ? 0 : new Date(input.check.at).getTime();
  if (input.check !== undefined && checkedAt >= from && minute - checkedAt <= CHECK_COUNTS_MS) {
    const why = input.check.answered ? null : checkWhyOf(input.check.code);
    if (why === null) return { status: "ANSWERING", seenAt: checkedAt };
    if (why === "TOO_SLOW" || why === "BUSY" || why === "FAILED") return { status: why === "FAILED" ? "FAILING" : why, seenAt: checkedAt };
  }
  const seenAt = previous?.seen_at == null ? null : new Date(previous.seen_at).getTime();
  return inTrouble && seenAt !== null && minute - seenAt < TROUBLE_KEPT_MS ? { status: previous!.status as RightNowStatus, seenAt } : { status: "NO_CALLS", seenAt };
}

/**
 * The refusals of a gate for its limit, with no call taken between them: when the newest refused check was made, since which minute there
 * is one, and how many calls the gate had taken; CALL_TAKEN once it took another.
 */
export type RightNowRefusal = Readonly<{ at: string; calls: number; since: number }>;
const CALL_TAKEN = -1;

/** One minute's row of each gate, from what the gates said and what the database measured. */
export function gateRowsOf(input: Readonly<{
  minute: Date; gates: readonly GateName[]; answers: ReadonlyMap<GateName, RightNowGateAnswer | null>; measured: RightNowMeasured;
  usual: ReadonlyMap<string, number>;
  /** What each gate's ended calls are known to have used today, from earlier minutes; this minute's reading is added to it. */
  settled?: Map<string, Readonly<{ day: string; nanoUsd: bigint }>>;
  /** The newest refused check of each gate, from earlier minutes; this minute's is added to it. */
  refusals?: Map<string, RightNowRefusal>;
}>): RightNowGateRow[] {
  const minute = input.minute.getTime();
  const { measured } = input;
  return input.gates.map((gate): RightNowGateRow => {
    const answer = input.answers.get(gate) ?? null;
    const previous = measured.previous?.gates.find((row) => row.gate === gate);
    const check = gate === WEB_SEARCH_GATE ? undefined : measured.checks.find((row) => row.gate === gate);
    const day = bucharestDayOf(input.minute), known = input.settled?.get(gate);
    const used = answer === null || answer.remaining === null || !sameDay(input.minute, answer.state) ? null : usedShareOf(answer.state, answer.remaining, known?.day === day ? known.nanoUsd : 0n);
    if (used !== null) input.settled?.set(gate, { day, nanoUsd: used.settledNanoUsd });
    const before = previous?.day === day ? previous : undefined;
    // At its limit by the gate's own word only: a failed call never tells it, because a company's quick failure is kept the same way as a
    // refusal of the gate. A check it refused counts while the ended calls leave no room for its largest call and it has taken no call
    // since the refusal was first seen. It begins to count in the third minute without a call, because a gate that refuses its largest
    // calls and takes a smaller one every minute or two is not used up.
    const calls = answer?.state.counts.today_posts, stood = before?.at_limit === true;
    let quiet = false;
    if (check?.code === CHECK_REFUSED_FOR_THE_LIMIT && bucharestDayOf(new Date(check.at)) === day && calls !== undefined) {
      let refusal = input.refusals?.get(gate);
      if (refusal === undefined || refusal.at !== check.at) {
        // Every Start asks a used-up gate again, so a newer refusal goes on from the one before it when no call was taken in between:
        // begun anew each time, the three minutes would never pass while people keep trying. A gate that stood at its limit the minute
        // before stays there through a restart of this program.
        const goesOn = refusal !== undefined && bucharestDayOf(new Date(refusal.at)) === day && calls <= refusal.calls;
        refusal = goesOn ? { ...refusal!, at: check.at } : { at: check.at, calls: stood ? before.calls_today ?? calls : calls, since: minute };
      }
      // One call taken ends it for good, also when the gate takes that call off its count again because its company turned it away unbilled.
      refusal = { ...refusal, calls: calls > refusal.calls ? CALL_TAKEN : calls };
      input.refusals?.set(gate, refusal);
      quiet = refusal.calls !== CALL_TAKEN && (stood || (minute - refusal.since >= (TIGHT_MINUTES - 1) * MINUTE && minute - new Date(check.at).getTime() <= CHECK_COUNTS_MS));
    }
    const atLimit = used !== null && (used.full || (used.settledShort && quiet));
    const inARow = before !== undefined && new Date(measured.previous!.minute).getTime() === minute - MINUTE ? before.tight_minutes : 0;
    const tightMinutes = used === null || !used.short || used.held < EARLY_SHARE ? 0 : used.settledShort ? TIGHT_MINUTES : Math.min(TIGHT_MINUTES, inARow + 1);
    const { status, seenAt } = gateStatusOf({ gate, minute, answer, atLimit, previous, calls: measured.calls, check });
    return {
      gate, day, status,
      status_since: previous === undefined ? null : previous.status === status ? previous.status_since : input.minute.toISOString(),
      seen_at: seenAt === null ? null : new Date(seenAt).toISOString(),
      stop_reason: status === "GATE_STOPPED" ? answer!.state.reason : null,
      may_reopen: status === "GATE_STOPPED" && answer!.state.reopen.allowedNow,
      used_share: used === null ? null : atLimit ? 10_000 : used.settled, held_share: used === null ? null : atLimit ? 10_000 : used.held,
      at_limit: atLimit, near_limit: !atLimit && tightMinutes === TIGHT_MINUTES, tight_minutes: tightMinutes,
      calls_today: answer?.state.counts.today_posts ?? null, calls_max: answer?.state.counts.max_paid_posts_per_day ?? null,
      calls_out: answer?.state.counts.in_flight ?? null, unbilled_refusals: answer?.state.counts.today_unbilled_releases ?? null,
      // A gate that is silent for a minute still serves what it served.
      models: (answer?.state.enabledModels ?? previous?.models ?? []).filter((model) => STORED_NAME.test(model)),
      usual_seconds: input.usual.get(gate) ?? null,
      now_seconds: measured.seconds.find((row) => row.gate === gate)?.seconds ?? null,
      check_at: check === undefined ? null : new Date(check.at).toISOString(), check_answered: check?.answered ?? null,
      check_why: check === undefined || check.answered ? null : checkWhyOf(check.code)
    };
  });
}

export type RightNowWriterOptions = Readonly<{
  repository: Pick<PostgresRightNowRepository, "measure" | "usual" | "record" | "claimEarlyMail" | "settleEarlyMail" | "retire" | "read">;
  gates: RightNowGateReads;
  /** The gate each AI's calls go through, by the reference the call record names it with. */
  gateOfRef: Readonly<Record<string, GateName>>;
  releaseKey: string;
  places: number;
  lineUp: RightNowLineUp;
  /**
   * How many debates and digs wait because too few AIs answer, when that is kept somewhere the waiting line's own view does not show.
   * Absent: whatever the view says. A failure here leaves the minute uncounted: a line said to be empty would be worse than a gap.
   */
  waitingForAis?: (minute: Date) => Promise<Omit<RightNowWaitingRow, "reason">>;
  /** An error as a code from the API's closed list, for the site's log. */
  diagnosticOf: (error: unknown) => string;
  /** Where the early email goes. Absent: none is sent. */
  mail?: Readonly<{ channel: Pick<TemplatedMailChannel, "sendTemplated">; to: string; publicAppUrl: string }>;
  clock?: () => Date;
  /** How long to wait before a gate that did not answer is asked once more. */
  askAgainMs?: number;
}>;

export class RightNowWriter {
  #lastPass: number | null = null;
  #lastRetire: number | null = null;
  #usual: Readonly<{ at: number; seconds: ReadonlyMap<string, number> }> | null = null;
  readonly #settled = new Map<string, Readonly<{ day: string; nanoUsd: bigint }>>();
  readonly #refusals = new Map<string, RightNowRefusal>();
  constructor(private readonly options: RightNowWriterOptions) {}

  /** What went wrong and in which part, for whoever reads the site's log: a code from a closed list, never the error's own words. */
  #failed(part: "minute" | "usual_seconds" | "old_counts" | "early_mail" | "early_mail_record", error: unknown): void {
    console.error(JSON.stringify({ event: `api.right_now.${part}_failed`, diagnostic: this.options.diagnosticOf(error),
      ...(error instanceof MailDeliveryError ? { mail: error.operatorCode } : {}) }));
  }

  get #gates(): GateName[] {
    return this.options.lineUp.gates.filter((gate) => this.options.gates[gate] !== undefined);
  }

  /** What one gate says now, asked once more when it did not answer: a gate that is just being restarted is not a silent one. */
  async #ask(gate: GateName): Promise<RightNowGateAnswer | null> {
    const reads = this.options.gates[gate]!;
    const once = async (): Promise<RightNowGateAnswer | null> => {
      const [state, remaining] = await Promise.all([reads.state().catch(() => null), reads.remaining().catch(() => null)]);
      return state === null || state.provider !== gate ? null : { state, remaining };
    };
    const first = await once();
    if (first !== null && first.remaining !== null) return first;
    await new Promise((resolve) => { setTimeout(resolve, this.options.askAgainMs ?? 1_500); });
    return await once() ?? first;
  }

  /** One pass for the whole minute the clock is in. ALREADY: this minute was written by another pass. */
  async pass(): Promise<"WRITTEN" | "ALREADY"> {
    try {
      return await this.#pass();
    } catch (error) {
      this.#failed("minute", error);
      throw error;
    }
  }

  async #pass(): Promise<"WRITTEN" | "ALREADY"> {
    const now = this.options.clock?.() ?? new Date();
    const minute = new Date(Math.floor(now.getTime() / MINUTE) * MINUTE);
    if (this.#lastPass === minute.getTime()) return "ALREADY";
    const gates = this.#gates;
    const answers = new Map(await Promise.all(gates.map(async (gate) => [gate, await this.#ask(gate)] as const)));
    const paused = this.#lastPass === null || minute.getTime() - this.#lastPass > RECOUNT_MS;
    const since = new Date(minute.getTime() - (paused ? RECOUNT_AFTER_PAUSE_MS : RECOUNT_MS));
    const { repository, gateOfRef } = this.options;
    const measured = await repository.measure(minute, gateOfRef, gates.includes(WEB_SEARCH_GATE) ? WEB_SEARCH_GATE : null, since, CALL_ROWS);
    if (this.#usual === null || minute.getTime() - this.#usual.at >= USUAL_EVERY_MS) {
      // A nicety of the page: without it the minute is written with the times known before, or none.
      const seconds = await repository.usual(minute, gateOfRef, USUAL_ROWS).then((rows) => new Map(rows.map((row) => [row.gate, row.seconds])),
        (error: unknown) => { this.#failed("usual_seconds", error); return this.#usual?.seconds ?? new Map<string, number>(); });
      this.#usual = { at: minute.getTime(), seconds };
    }
    const forAis = await this.options.waitingForAis?.(minute);
    const { previous } = measured;
    const releaseKey = this.options.releaseKey;
    const complete = new Date(measured.complete_from).getTime();
    const counts: RightNowCounts = {
      release_key: releaseKey,
      release_since: previous === null ? null : previous.release_key === releaseKey ? previous.release_since : minute.toISOString(),
      running: measured.running, places: this.options.places,
      waiting: forAis === undefined ? measured.waiting
        : [...measured.waiting.filter((row) => row.reason !== "AIS"), ...(forAis.debates + forAis.digs === 0 ? [] : [{ reason: "AIS", ...forAis }])],
      gates: gateRowsOf({ minute, gates, answers, measured, usual: this.#usual.seconds, settled: this.#settled, refusals: this.#refusals }),
      calls: measured.calls.filter((row) => new Date(row.minute).getTime() >= complete && (gates as readonly string[]).includes(row.gate))
    };
    const wrote = await repository.record(minute, counts);
    this.#lastPass = minute.getTime();
    if (!wrote) return "ALREADY";
    await this.#earlyMails(minute, counts.gates);
    if (this.#lastRetire === null || minute.getTime() - this.#lastRetire >= RETIRE_EVERY_MS) {
      this.#lastRetire = minute.getTime();
      await repository.retire(minute).catch((error: unknown) => this.#failed("old_counts", error));
    }
    return "WRITTEN";
  }

  /**
   * The early email of each gate whose ended calls have used 80% of its day: a running call never sends it. The claim in the database makes it one a company a day, whatever process asks and
   * however often the share crosses the line; it is taken before the email is handed over, so a crash in between loses it rather than
   * sending it twice. Only a try known to have failed is made again, and the database says when.
   */
  async #earlyMails(minute: Date, rows: readonly RightNowGateRow[]): Promise<void> {
    const { mail, repository, lineUp } = this.options;
    if (mail === undefined) return;
    for (const row of rows) {
      if (row.used_share === null || row.used_share < EARLY_SHARE || row.at_limit || GATE_SAYS.has(row.status) || !gateInUse(lineUp, row.gate)) continue;
      // Each company's email apart: one that fails takes neither another's nor the rest of the pass with it.
      try {
        if (!await repository.claimEarlyMail(row.gate, row.day, minute)) continue;
        let sent = true;
        try {
          const read = await repository.read(minute, new Date(minute.getTime() - 65 * MINUTE));
          const facts = alarmFactsOf(read, lineUp, minute, nextBucharestMidnight(minute));
          await sendRightNowMail(mail.channel, mail.to, earlyLimitMail(facts, row.gate as GateName, mail.publicAppUrl));
        } catch (error) {
          // A mail program that did not answer in time may still have sent it: that one is not tried again.
          sent = error instanceof MailDeliveryError && error.operatorCode === "SENDMAIL_TIMEOUT";
          this.#failed("early_mail", error);
        }
        await repository.settleEarlyMail(row.gate, row.day, sent, minute);
      } catch (error) {
        this.#failed("early_mail_record", error);
      }
    }
  }
}
