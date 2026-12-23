import type { AskClarifyResponse } from "@debateai/contract";
import type { FundingBasis } from "@debateai/kernel";
import { STOPPED_READING, type SavedQuestionCaller, type SavedQuestionService, type StoppedReading } from "../saved-questions/service.js";
import type { StartKeeping } from "./keeping.js";
import type { StartStepBinding, StartStepPort } from "./step.js";

/**
 * What a person's Next started is carried to its end also when the server stopped in the middle (a restart, an upload), or when no AI could
 * be reached: the server asks for the answers that had not come, and for those alone, then puts the lists together, with no page asking for
 * it. It counts in the person's allowance as it would have with the page open.
 *
 * Which questions it opens. A reading that has not come to its end has a mark beside its question's key, with a time and no word of the
 * question (SavedQuestionKeyStore.unfinished). A pass reads the marks alone. Only for a marked question that was silent long enough, and
 * only once the account proved active, its consent given, its plan one that reads before Start and its allowance not used up, is that one
 * copy opened. A finished question has no mark, and a deleted one has neither mark nor key.
 *
 * How often. The marks are looked at each minute while there are any; with none, nothing is read at all, except for a while after this
 * process begins to answer, as the one before it may still leave one. A reading is taken up once, by one server; only when no AI could be
 * reached, so nothing was spent, does it get another try, a few times and far apart. The first try of a pass goes alone, and one that
 * reaches no AI ends the pass: the others wait for a later one.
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
  step: Pick<StartStepPort, "resume">;
  clarify(ownerRef: string, line: string, funding: FundingBasis | null): Promise<AskClarifyResponse>;
  keeping: StartKeeping;
  clock(): Date;
  /** One content-free line. */
  report(line: Readonly<Record<string, string | number>>): void;
}>;

/** Readings taken up beside each other, once one of the pass has reached the AIs. */
const RESUMED_AT_ONCE = 4;
/**
 * How long this process also looks for marks it did not make, from when it begins to answer (its first pass, or its first after a pause: the
 * passes run only while this release is the current one).
 */
export const LOOK_FOR_OTHERS = Object.freeze({ forMs: 600_000, pauseMs: 300_000 });

/** The passes of one process: each answers how many readings it took up. One pass at a time. */
export function createStartResume(deps: StartResumeDeps): () => Promise<number> {
  let lastPass: number | null = null;
  let lookUntil = 0;
  let waitUntil = 0;

  /** One reading, from the questions about its account to its end; REACHED: an AI answered, or none was needed. */
  const one = async (stopped: StoppedReading): Promise<"SKIPPED" | "REACHED" | "UNREACHED"> => {
    const { id, ownerRef } = stopped;
    const userId = await deps.userOf(ownerRef);
    if (userId === null) return "SKIPPED";
    const caller = Object.freeze({ ownerRef, userId });
    if (!await deps.mayAsk(caller)) return "SKIPPED";
    const binding = await deps.bindingOf(ownerRef);
    if (binding === null) return "SKIPPED";
    const pool = await deps.readPersonPool(ownerRef, deps.clock());
    if (pool.empty) return "SKIPPED";
    const reading = await deps.savedQuestions.takeUp(caller, binding, id, deps.clock());
    if (reading === null) return "SKIPPED";
    const { readLine, readingLevel, choice } = reading;
    const how = await deps.step.resume({ question_line: readLine, reading_level: readingLevel, ...(choice === null ? {} : { question_language_choice: choice }),
      ownerRef, ...binding, funding: pool.funding, country: null, textGoesPublic: deps.textGoesPublic(binding.planKey) },
    deps.keeping.keeperFor(caller, binding, { readLine, readingLevel }), stopped.tries + 1 >= STOPPED_READING.tries);
    await deps.savedQuestions.takenUp(stopped, how === "UNREACHED" || how === "NOT_NOW" ? "AGAIN" : "OVER", deps.clock());
    if (how === "UNREACHED") return "UNREACHED";
    // Its clarifying questions too, where they had not come: once, and only now that the AIs answer again and it is still kept.
    if (how === "DONE" && reading.clarifyMissing) {
      const clarify = await deps.clarify(ownerRef, readLine, pool.funding);
      if (clarify.source === "AI") await deps.keeping.finish(caller, binding, { kind: "CLARIFY", readLine, clarify });
    }
    return "REACHED";
  };

  return async () => {
    const began = deps.clock().getTime();
    if (lastPass === null || began - lastPass > LOOK_FOR_OTHERS.pauseMs) lookUntil = began + LOOK_FOR_OTHERS.forMs;
    lastPass = began;
    if (began < waitUntil) return 0;
    let taken = 0;
    let reached = false;
    let unreached = false;
    const running = new Set<Promise<void>>();
    try {
      const { due } = await deps.savedQuestions.stopped(deps.clock(), began < lookUntil);
      for (const stopped of [...due].sort((a, b) => a.tries - b.tries)) {
        while (running.size >= (reached ? RESUMED_AT_ONCE : 1)) await Promise.race(running);
        if (unreached) break;
        const work = one(stopped).then((how) => {
          if (how !== "SKIPPED") taken += 1;
          if (how === "REACHED") reached = true;
          if (how === "UNREACHED") unreached = true;
        }, () => { deps.report({ event: "api.start_step.resume_failed" }); }).finally(() => { running.delete(work); });
        running.add(work);
      }
    } catch {
      deps.report({ event: "api.start_step.resume_failed" });
    }
    await Promise.all(running);
    if (unreached) waitUntil = deps.clock().getTime() + STOPPED_READING.againMs;
    if (taken > 0) deps.report({ event: "api.start_step.resumed", readings: taken });
    return taken;
  };
}
