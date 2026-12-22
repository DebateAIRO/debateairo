import type { AskClarifyResponse } from "@debateai/contract";
import type { FundingBasis } from "@debateai/kernel";
import type { SavedQuestionCaller, SavedQuestionService } from "../saved-questions/service.js";
import type { StartKeeping } from "./keeping.js";
import type { StartStepBinding, StartStepPort } from "./step.js";

/**
 * What a person's Next started is carried to its end also when the server stopped in the middle (a restart, an upload): the next process
 * asks for the answers that had not come, and for those alone, then puts the lists together, with no page asking for it. It counts in the
 * person's allowance as it would have with the page open.
 *
 * Only for a question the account still keeps, whose check had passed (no copy is made before that); once ever for a reading, written into
 * the copy before anything is asked, so a server that keeps stopping never asks again and again; only while the person's consent, plan and
 * allowance let them ask now. What cannot be finished stays as it was, and the person's own Next asks for the rest.
 */
export type StartResumeDeps = Readonly<{
  /** The accounts that keep a question. */
  owners(): Promise<readonly string[]>;
  /** The active account behind an owner_ref; null: closed, frozen or gone. */
  userOf(ownerRef: string): Promise<string | null>;
  savedQuestions: Pick<SavedQuestionService, "interrupted" | "takeUp">;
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

/** Readings taken up beside each other. */
const RESUMED_AT_ONCE = 4;

/** One pass over the kept questions: how many readings it took up. */
export async function resumeStoppedReadings(deps: StartResumeDeps): Promise<number> {
  let taken = 0;
  const running = new Set<Promise<void>>();
  const one = async (caller: SavedQuestionCaller, id: string): Promise<void> => {
    try {
      const binding = await deps.bindingOf(caller.ownerRef);
      const pool = binding === null ? null : await deps.readPersonPool(caller.ownerRef, deps.clock());
      if (binding === null || pool === null || pool.empty) return;
      const reading = await deps.savedQuestions.takeUp(caller, binding, id, deps.clock());
      if (reading === null) return;
      taken += 1;
      const { readLine, readingLevel, choice } = reading;
      await Promise.all([
        deps.step.resume({ question_line: readLine, reading_level: readingLevel, ...(choice === null ? {} : { question_language_choice: choice }),
          ownerRef: caller.ownerRef, ...binding, funding: pool.funding, country: null, textGoesPublic: deps.textGoesPublic(binding.planKey) },
        deps.keeping.keeperFor(caller, binding, { readLine, readingLevel })),
        reading.clarifyMissing ? deps.clarify(caller.ownerRef, readLine, pool.funding).then((clarify) =>
          clarify.source === "AI" ? deps.keeping.finish(caller, binding, { kind: "CLARIFY", readLine, clarify }) : undefined) : null
      ]);
    } catch {
      deps.report({ event: "api.start_step.resume_failed" });
    }
  };
  for (const ownerRef of await deps.owners()) {
    try {
      const userId = await deps.userOf(ownerRef);
      if (userId === null) continue;
      const caller = Object.freeze({ ownerRef, userId });
      const stopped = await deps.savedQuestions.interrupted(caller, deps.clock());
      if (stopped.length === 0 || !await deps.mayAsk(caller)) continue;
      for (const id of stopped) {
        while (running.size >= RESUMED_AT_ONCE) await Promise.race(running);
        const work = one(caller, id).finally(() => { running.delete(work); });
        running.add(work);
      }
    } catch {
      deps.report({ event: "api.start_step.resume_failed" });
    }
  }
  await Promise.all(running);
  if (taken > 0) deps.report({ event: "api.start_step.resumed", readings: taken });
  return taken;
}
