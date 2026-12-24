import type { FundingBasis } from "@debateai/kernel";
import { outsideRequestScope } from "@debateai/db";
import type { SavedQuestionBinding, SavedQuestionCaller, SavedQuestionFinished, SavedQuestionService } from "../saved-questions/service.js";
import type { StartKeeper } from "./step.js";

/**
 * Each answer an AI gives before Start goes into the copy the account keeps of that question, if there is one, as it comes, so it is there
 * on the person's way back and is not asked, or counted, twice. It runs outside the request that asked: the page, and the person's sign-in,
 * may be gone before the answer comes, and the account is always the one the request was signed in as. It never holds an answer up and never
 * fails one. One person's go in one after another, so that they do not get in each other's way.
 */
export type StartKeeping = Readonly<{
  /**
   * `binding`: whose reading it is, as the call itself was bound; null for the clarifying call, which has none of its own. `id`: the one kept
   * question it is for, where that is known; no other of the account's is then opened. Says whether a kept question took it; a failure took nothing.
   */
  finish(caller: SavedQuestionCaller, binding: SavedQuestionBinding | null, finished: SavedQuestionFinished, id?: string): Promise<"KEPT" | "NOTHING">;
  keeperFor(caller: SavedQuestionCaller, binding: SavedQuestionBinding, line: Readonly<{ readLine: string; readingLevel: string }>, id?: string): StartKeeper;
}>;

export function createStartKeeping(deps: Readonly<{
  savedQuestions: SavedQuestionService | undefined;
  /** Whether this account may be asked for with nobody there: it is active, the site's own rule admits it, and its data consent stands. */
  mayAskAlone(caller: SavedQuestionCaller): Promise<boolean>;
  readPersonPool: ((ownerRef: string, now: Date) => Promise<Readonly<{ empty: boolean; funding: FundingBasis | null }>>) | undefined;
  bindingOf(ownerRef: string): Promise<SavedQuestionBinding | null>;
}>): StartKeeping {
  const running = new Map<string, Promise<unknown>>();
  const keepNow = async (caller: SavedQuestionCaller, binding: SavedQuestionBinding | null, finished: SavedQuestionFinished, id?: string): Promise<"KEPT" | "NOTHING"> => {
    const kept = deps.savedQuestions;
    if (kept?.finish === undefined) return "NOTHING";
    try {
      const bound = binding ?? await deps.bindingOf(caller.ownerRef);
      return bound === null ? "NOTHING" : await kept.finish(caller, bound, finished, id);
    } catch {
      console.error(JSON.stringify(Object.freeze({ event: "api.saved_question.finish_failed" })));
      return "NOTHING";
    }
  };
  const finish: StartKeeping["finish"] = (caller, binding, finished, id) => outsideRequestScope(() => {
    const mine = (running.get(caller.ownerRef) ?? Promise.resolve()).then(() => keepNow(caller, binding, finished, id));
    running.set(caller.ownerRef, mine);
    return mine.then((outcome) => {
      if (running.get(caller.ownerRef) === mine) running.delete(caller.ownerRef);
      return outcome;
    });
  });
  return Object.freeze({
    finish,
    keeperFor: (caller, binding, line, id): StartKeeper => Object.freeze({
      // What is still being written into the copy is waited for, so that a reading never asks for an answer already given.
      kept: (of) => outsideRequestScope(async () => {
        await running.get(caller.ownerRef);
        return await deps.savedQuestions?.keptReading?.(caller, binding, { ...line, of }, id) ?? null;
      }),
      lists: (soFar): void => { void finish(caller, binding, { kind: "LISTS", ...line, ...soFar }, id); },
      menu: (checkRef, menu): void => { void finish(caller, binding, { kind: "MENU", ...line, checkRef, menu }, id); },
      mayAsk: () => outsideRequestScope(async () => await deps.mayAskAlone(caller).catch(() => false) && (deps.readPersonPool === undefined
        || await deps.readPersonPool(caller.ownerRef, new Date()).then((pool) => !pool.empty, () => false)))
    } satisfies StartKeeper)
  });
}
