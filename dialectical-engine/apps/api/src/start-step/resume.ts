import type { AskClarifyResponse } from "@debateai/contract";
import type { FundingBasis } from "@debateai/kernel";
import { START_STEP_HAIKU_MODEL } from "@debateai/map";
import { ASK_CLARIFY_MODEL_SETTINGS } from "../ask-clarify.js";
import { STOPPED_READING, SavedQuestionUnwritableError, type SavedQuestionCaller, type SavedQuestionService, type StoppedReading } from "../saved-questions/service.js";
import type { StartGates, StartPassGates } from "./gates.js";
import type { StartKeeping } from "./keeping.js";
import type { StartStepBinding, StartStepPort } from "./step.js";

/**
 * What a person's Next started is carried to its end also when the server stopped in the middle (a restart, an upload), or when no AI could
 * be reached: the server asks for the answers that had not come, and for those alone, then puts the lists together, with no page asking for
 * it. It counts in the person's allowance as it would have with the page open.
 *
 * Which questions it opens. A reading that has not come to its end has a mark beside its question's key, with a time and no word of the
 * question (SavedQuestionKeyStore.unfinished). A pass reads the marks alone. Only for a marked question that was silent long enough, and
 * only once the account proved active, its consent given, its plan one that reads before Start, the gates of the AIs it needs open (gates.ts)
 * and its allowance not used up, is that one copy opened, and no other of the account. A finished question has no mark, and a deleted one
 * has neither mark nor key.
 *
 * How often. The marks are looked at each minute while there are any; with none, nothing is read at all, except for a while after this
 * process begins to answer, as the one before it may still leave one. A reading is taken up once, by one server; only when an AI could not be
 * reached does it get another try, a few times and far apart. The first call that is not answered ends the pass, whosever question it was
 * for, and a question whose gates let nothing of ours through waits unopened, with no try used. Of all the site's servers one makes a pass
 * at a time (`oneAtATime`). Questions go one after another, and one pass begins none after `ONE_PASS.beginsForMs`, so that a release that is
 * no longer the current one soon stops. The person's own Next in the middle of one takes it over, with whatever has come (step.ts takeOver).
 */
export type StartResumeDeps = Readonly<{
  /** The active account behind an owner_ref; null: closed, frozen or gone. */
  userOf(ownerRef: string): Promise<string | null>;
  savedQuestions: Pick<SavedQuestionService, "stopped" | "takeUp" | "takenUp">;
  /** Whether this account may ask now: the site's own rule on who may, and the data consent. */
  mayAsk(caller: SavedQuestionCaller): Promise<boolean>;
  bindingOf(ownerRef: string): Promise<StartStepBinding | null>;
  readPersonPool(ownerRef: string, now: Date): Promise<Readonly<{ empty: boolean; funding: FundingBasis | null }>>;
  textGoesPublic(planKey: StartStepBinding["planKey"]): boolean;
  step: Pick<StartStepPort, "resume" | "asks">;
  gates: StartGates;
  /** Runs `pass` unless another server is making one (null). `mine`: whether it still is this one's turn. */
  oneAtATime<T>(pass: (mine: () => boolean) => Promise<T>): Promise<T | null>;
  /** `made`: which question the call is made for, as its copy says: the page's own id of it (null: none kept), and its signed check. */
  clarify(ownerRef: string, line: string, funding: FundingBasis | null, made: Readonly<{ beforeStartId: string | null; checkRef: string }>): Promise<AskClarifyResponse>;
  keeping: StartKeeping;
  clock(): Date;
  /** One content-free line. */
  report(line: Readonly<Record<string, string | number>>): void;
}>;

/**
 * How long this process also looks for marks it did not make, from when it begins to answer (its first pass, or its first after a pause: the
 * passes run only while this release is the current one).
 */
export const LOOK_FOR_OTHERS = Object.freeze({ forMs: 600_000, pauseMs: 300_000 });
/** A pass begins no further question this long after it began; the next pass goes on with them. */
export const ONE_PASS = Object.freeze({ beginsForMs: 60_000 });
/** After a pass that could write nothing: how long none begins, twice as long each time in a row, up to the most. */
export const CANNOT_WRITE = Object.freeze({ firstMs: 120_000, mostMs: 3_600_000 });

/** The passes of one process: each answers how many readings it took up. One pass at a time. */
export function createStartResume(deps: StartResumeDeps): () => Promise<number> {
  let lastPass: number | null = null;
  let lookUntil = 0;
  let waitUntil = 0;
  let unwritten = 0;

  /** One reading, from the questions about its account to its end. SKIPPED: not opened, or nothing to take up. */
  const one = async (stopped: StoppedReading, gates: StartPassGates): Promise<"SKIPPED" | "TAKEN"> => {
    const { id, ownerRef } = stopped;
    const userId = await deps.userOf(ownerRef);
    if (userId === null) return "SKIPPED";
    const caller = Object.freeze({ ownerRef, userId });
    if (!await deps.mayAsk(caller)) return "SKIPPED";
    const binding = await deps.bindingOf(ownerRef);
    if (binding === null || !await gates.ready(await deps.step.asks(binding))) return "SKIPPED";
    const pool = await deps.readPersonPool(ownerRef, deps.clock());
    if (pool.empty) return "SKIPPED";
    const reading = await deps.savedQuestions.takeUp(caller, binding, id, deps.clock());
    if (reading === null) return "SKIPPED";
    const { readLine, readingLevel, choice } = reading;
    const how = await deps.step.resume({ question_line: readLine, reading_level: readingLevel, ...(choice === null ? {} : { question_language_choice: choice }),
      ...(reading.beforeStartId === null ? {} : { before_start_id: reading.beforeStartId }),
      ownerRef, ...binding, funding: pool.funding, country: null, textGoesPublic: deps.textGoesPublic(binding.planKey) },
    deps.keeping.keeperFor(caller, binding, { readLine, readingLevel }, id), gates);
    await deps.savedQuestions.takenUp(stopped, how === "HELD" ? "HELD" : how === "UNREACHED" || how === "NOT_NOW" ? "AGAIN" : "OVER", deps.clock());
    // Its clarifying questions too, where they had not come: once, and only when the AIs answer and it is still kept.
    if (how === "DONE" && reading.clarifyMissing) {
      const asked = await gates.call(ASK_CLARIFY_MODEL_SETTINGS.model, { queue: false, wanted: () => true, send: async () => {
        const value = await deps.clarify(ownerRef, readLine, pool.funding, { beforeStartId: reading.beforeStartId, checkRef: reading.checkRef });
        return { value, answered: value.source === "AI" ? true : null };
      } });
      if (asked !== "HELD" && asked.value.source === "AI") await deps.keeping.finish(caller, binding, { kind: "CLARIFY", readLine, clarify: asked.value }, id);
    }
    return "TAKEN";
  };

  return async () => {
    const began = deps.clock().getTime();
    if (lastPass === null || began - lastPass > LOOK_FOR_OTHERS.pauseMs) lookUntil = began + LOOK_FOR_OTHERS.forMs;
    lastPass = began;
    if (began < waitUntil) return 0;
    let over = false;
    let taken = 0;
    let cannotWrite = false;
    const failed = (): void => { deps.report({ event: "api.start_step.resume_failed" }); };
    try {
      const { due } = await deps.savedQuestions.stopped(deps.clock(), began < lookUntil);
      if (due.length > 0) await deps.oneAtATime(async (mine) => {
        const gates = deps.gates.pass(mine);
        // Every reading needs the AI that puts its lists together: with that one's gate shut nothing else is asked about anyone.
        if (!await gates.ready([START_STEP_HAIKU_MODEL])) return;
        for (const stopped of [...due].sort((a, b) => a.tries - b.tries)) {
          if (gates.over() || deps.clock().getTime() - began >= ONE_PASS.beginsForMs) break;
          try {
            if (await one(stopped, gates) === "TAKEN") taken += 1;
          } catch (error) {
            failed();
            if (error instanceof SavedQuestionUnwritableError) cannotWrite = true;
          }
        }
        over = gates.over();
      });
    } catch {
      failed();
    }
    if (over) waitUntil = deps.clock().getTime() + STOPPED_READING.againMs;
    if (taken > 0) unwritten = 0;
    else if (cannotWrite) {
      waitUntil = deps.clock().getTime() + Math.min(CANNOT_WRITE.mostMs, CANNOT_WRITE.firstMs * 2 ** unwritten);
      unwritten += 1;
    }
    if (taken > 0) deps.report({ event: "api.start_step.resumed", readings: taken });
    return taken;
  };
}
