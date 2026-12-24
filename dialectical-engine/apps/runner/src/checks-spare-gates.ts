/**
 * HOW EVERY CHECK OF THE RUNNER READS ITS GATE'S OWN COUNT before it leaves, so that no check is ever the call that closes a gate: a point's
 * review and grade, the check of an answer, a story or a rewritten path, the one check on a dig, and the copy that rescues a broken reply;
 * in a debate, in the work after it, first asked or as somebody's backup.
 *  - Checks leave one after another, `GATE_COUNT.leavesApartMs` apart while the gate counts nothing and `TURN_MS` apart while it counts one, or as soon as the
 *    one before ended. The gate counts calls that were under way together as one failure, and one that leaves between a failure and the news of
 *    it as another: so everything the runner has out, were it lost, never leaves the gate over `GATE_COUNT.leaveAtMost`.
 *  - An answered check brings a count of one back, so an AI in good standing keeps checking beside another of its gate that is away.
 *  - From a count of `GATE_COUNT.checksStopAt` on no check is sent, whoever's it is: the next tries are a person's, of a press in another
 *    process or of a pickup (pickup-checks.ts).
 *    A check of an AI in good standing first waits, up to `COUNT_DROPS_WITHIN_MS` after the last loss, for an answered call to bring the count
 *    back: one that writes, or the gate's own. A loss this process did not hear of counts from when a check here first met the count.
 *  - An AI whose last call was not delivered is asked again only as a try, `TRY_AFTER_MS` after that, later each time, and not at a gate that
 *    counts while another AI behind it is in good standing. The checks that want it within the first minute wait for that try, as each waited
 *    for its own resend before; later ones are not sent, and the next AI is asked. The copy that rescues a broken reply has no next AI, and a
 *    reply already paid for would be lost: it waits a minute for each try.
 *  - A check that was not delivered is sent once more at most, and only as such a try.
 * A gate that cannot be read is counted from what was lost here (gate-book.ts). One that is not open refuses by itself, and counts nothing.
 * Before any of this, and after every wait, it asks whether its debate is still there: a deleted one sends no check and waits for nothing.
 * A check that is not sent ends as this AI's failure (`checkNotSent`), or with the failure it met first: whoever asked moves on to the next AI.
 *
 * Calls that write are sent as before, whatever the count: nobody else can write them, and an answered one is what brings the count
 * back. They only tell what they met. So does a check that a one-company debate holds back by its own stricter rule (own-company-checks.ts,
 * other-company-checkers.ts): it comes marked as such.
 */
import { MAP_CHECK_CALL_SITE_KEY, STRUCTURE_REPAIR_CALL_SITE_PREFIX, reportFamilyCallOf } from "@debateai/kernel";
import {
  GATE_COUNT, ProviderContentUnacceptedError, previewThinkingStepOf, providerCallGateUnsent,
  type PreviewThinkingStep, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import { leavesWhileTheDebateRuns, type CallSubjectResolver } from "./call-lane-gateway.js";
import type { GateBook } from "./gate-book.js";
import { checkNotSent, debateStillThere } from "./own-company-checks.js";

/** How long after its last undelivered call an AI gets its next try: after the first, the second, and every later one. */
const TRY_AFTER_MS: readonly number[] = Object.freeze([60_000, 300_000, 900_000]);
/**
 * How long after the last loss a check of an AI in good standing waits for the count to drop. A gate nobody writes at clears it by a call of its
 * own, 60 seconds after that loss; it looks every 10 seconds whether that call is due, and the call takes some seconds more.
 */
const COUNT_DROPS_WITHIN_MS = 90_000;
/** Beside a count of undelivered calls, how long a check holds the next one back: a company that refuses connections is known within it. */
const TURN_MS = 7_000;

const CHECKING_STEPS: ReadonlySet<PreviewThinkingStep> = new Set<PreviewThinkingStep>([
  "judge_panel", "reviewer", "answer_checker", "story_checker", "path_rewrite_checker", "dig_check", "slip_fix"]);

/** Whether a call checks or rescues somebody's words, by its call site. */
export function isCheckingCall(request: Readonly<{ callSiteKey: string; lane?: string }>): boolean {
  // The check of a map's answers has the level of the opening, not a step of its own.
  if (request.callSiteKey === MAP_CHECK_CALL_SITE_KEY) return true;
  // The checks of a public debate's report have no step either.
  if (reportFamilyCallOf(request.callSiteKey, request.lane)?.site === "CHECKER") return true;
  const step = previewThinkingStepOf(request);
  return step !== null && CHECKING_STEPS.has(step);
}

/** An AI whose last call was not delivered: when that was heard, and how many times in a row; calls that were under way together are one. */
interface Away { readonly times: number; readonly heardAt: number; readonly moment: number }

/** The wait after a loss: over once, for that loss. */
interface Minute { readonly of: number; readonly over: Promise<void>; isOver: boolean }
const minuteFrom = (of: number, wait: Promise<void>): Minute => {
  const minute: Minute = { of, isOver: false, over: wait.then(() => { minute.isOver = true; }) };
  return minute;
};

export interface ChecksSpareGates {
  /** An AI's gateway, for every call this process makes with it: outside the call policy, so each of its sends is asked for here. */
  gateway(providerRef: string, provider: ProviderGateway): ProviderGateway;
}

export function createChecksSpareGates(input: Readonly<{
  subjects: CallSubjectResolver;
  book: GateBook;
  /** Whether a debate still has its private content: asked before its check reads the gate's count, and again after every wait. */
  stays?: (runId: string) => Promise<boolean>;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
}>): ChecksSpareGates {
  const { book } = input;
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds).unref(); }));

  /** By model, process-wide; forgotten when it answers. */
  const awayByModel = new Map<string, Away>();
  /** The models in good standing, each with its gate: their last call that ended was answered. */
  const answering = new Map<string, string>();
  /**
   * By gate that counts so many that no check is sent: from when the wait for it runs. Another process may have lost those calls, or this one
   * before it was started again: nothing was heard here then, and the first check that meets the count starts the wait, once for them all.
   */
  const countsSince = new Map<string, number>();
  const waitRunsFrom = (gate: string): number => {
    const heardAt = book.lostAt(gate);
    let since = countsSince.get(gate);
    if (since === undefined) countsSince.set(gate, since = heardAt + COUNT_DROPS_WITHIN_MS > now() ? heardAt : now());
    return Math.max(heardAt, since);
  };

  type Next = Readonly<{ place: (() => void) | null }> | Readonly<{ after: Promise<void>; minute?: Readonly<{ of: number; rest: number }> }>;
  /** A place for one check of an AI, once it may leave; null: it is not sent. */
  const placeAt = async (gate: string, model: string, rescues: boolean, stillThere: () => Promise<void>): Promise<(() => void) | null> => {
    /** The loss whose wait this check is in, or has behind it. */
    let waited: Minute | null = null;
    for (;;) {
      await stillThere();
      const next = await book.look(gate, (seen): Next => {
        if (seen.state !== null && (seen.state.state !== "active" || !seen.state.windowOpen)) return { place: () => undefined };
        if (seen.unsettled) return { after: seen.changed };
        /** What is left of the wait after a loss heard at `of`; null: it is over. */
        const restOf = (of: number, wait: number): number | null =>
          of + wait <= now() || (waited?.of === of && waited.isOver) ? null : of + wait - now();
        const away = awayByModel.get(model);
        if (seen.lost < GATE_COUNT.checksStopAt) countsSince.delete(gate);
        else {
          // The gate's answer may be older than an answer just heard; and a call that writes, or the gate's own, may be answered within the wait.
          const answeredAt = book.answeredAt(gate);
          const stale = restOf(answeredAt, GATE_COUNT.settlesMs);
          if (stale !== null) return { after: seen.changed, minute: { of: answeredAt, rest: stale } };
          const lostAt = waitRunsFrom(gate);
          const rest = restOf(lostAt, COUNT_DROPS_WITHIN_MS);
          if ((away === undefined || rescues) && rest !== null) return { after: seen.changed, minute: { of: lostAt, rest } };
          return { place: null };
        }
        if (away !== undefined) {
          const rest = restOf(away.heardAt, TRY_AFTER_MS[rescues ? 0 : Math.min(away.times, TRY_AFTER_MS.length) - 1]!);
          if (rest !== null) return away.times > 1 && !rescues ? { place: null } : { after: seen.changed, minute: { of: away.heardAt, rest } };
        }
        if (away !== undefined && seen.lost > 0 && !rescues && [...answering].some(([other, at]) => at === gate && other !== model)) return { place: null };
        return seen.young > 0 ? { after: seen.changed } : { place: book.take(gate, away !== undefined || seen.lost > 0 ? TURN_MS : GATE_COUNT.leavesApartMs) };
      });
      if ("place" in next) return next.place;
      if (next.minute === undefined) {
        await next.after;
        continue;
      }
      if (waited?.of !== next.minute.of) waited = minuteFrom(next.minute.of, sleep(next.minute.rest));
      await Promise.race([waited.over, next.after]);
    }
  };

  const gateway = (providerRef: string, asked: ProviderGateway): ProviderGateway => {
    const { gate, model } = input.subjects.subjectOf(providerRef);
    if (gate === null) return asked;
    const waitedFor = leavesWhileTheDebateRuns(asked, () => undefined);
    const send = async (provider: ProviderGateway, request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const leftAt = book.tick();
      const answered = (): void => {
        // As the gate counts: any answer, of a call that left before the loss too.
        awayByModel.delete(model);
        answering.set(model, gate);
        book.answered(gate, leftAt);
      };
      try {
        const result = await provider.call(request);
        answered();
        return result;
      } catch (error) {
        if (error instanceof ProviderContentUnacceptedError) answered();
        if (providerCallGateUnsent(error)) {
          answering.delete(model);
          const before = awayByModel.get(model);
          if (before === undefined || before.moment < leftAt) awayByModel.set(model, { times: (before?.times ?? 0) + 1, heardAt: now(), moment: book.tick() });
          book.lost(gate, error);
        }
        throw error;
      }
    };
    return Object.freeze({ call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      if (request.undeliveredOnce === true || request.singleSend === true || !isCheckingCall(request)) return send(asked, request);
      const rescues = request.callSiteKey.startsWith(STRUCTURE_REPAIR_CALL_SITE_PREFIX);
      const once = Object.freeze({ ...request, undeliveredOnce: true as const });
      const { runId } = request;
      const stillThere = (): Promise<void> => debateStillThere(runId === null || input.stays === undefined ? undefined : () => input.stays!(runId), providerRef);
      const sendInPlace = async (failedBefore: unknown): Promise<ProviderCallResult> => {
        const place = await placeAt(gate, model, rescues, stillThere);
        if (place === null) throw failedBefore ?? checkNotSent(providerRef);
        try {
          return await send(waitedFor, once);
        } finally {
          place();
        }
      };
      return sendInPlace(null).catch((error: unknown) => {
        if (!providerCallGateUnsent(error)) throw error;
        return sendInPlace(error);
      });
    } });
  };
  return Object.freeze({ gateway });
}
