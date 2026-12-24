/**
 * ONE MORE TRY BEFORE THE SAME COMPANY CHECKS. When the last other company a one-company debate could ask has just missed a call, the
 * debate waits up to a minute and asks it once more. Only then does the writers' own company check. This stands over the runner's one book
 * of other companies' AIs (other-company-checkers.ts), which keeps every rule on what may leave for a gate:
 *  - ONCE FOR EACH DEBATE, its later steps included: after that a miss passes the check on at once.
 *  - ONLY FOR A CALL THAT NEVER GOT TO WORK (its gate could not deliver it, or the company turned it away unbilled). One that was sent and
 *    not answered has already taken its minutes, and may be billed.
 *  - ONLY WHEN NOBODY ELSE of another company can be asked now: otherwise that one checks, without a wait.
 *  - The debate's other checks by that AI wait for the same try. Answered, they are asked; missed again, the company has dropped out of the
 *    debate and its own company checks.
 *  - The try reads the gate like any call. It leaves only when the gate counts at most the one call that was missed, so the tries of many
 *    debates bring no gate past two undelivered calls in a row.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { PreviewVendorRefusedUnbilled, ProviderCallFailedError, ProviderContentUnacceptedError, providerCallGateUnavailable, providerCallGateUnsent,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { TypedDomainError } from "@debateai/kernel";
import { companyMissed, OTHER_COMPANY_NOT_ASKED, type OtherCompanyBook, type OtherCompanyCheckers } from "./other-company-checkers.js";
import type { ReturnedAi, WhoIsBack } from "./returning-companies.js";

/** When the try leaves. A gate gives up on a company that does not answer after 15 seconds, so the debate knows within the minute. */
export const ONE_MORE_TRY_AFTER_MS = 45 * 1_000;

/** The call never got to work at the company, and nothing was billed for it. */
function neverGotToWork(error: unknown): boolean {
  return providerCallGateUnsent(error) || providerCallGateUnavailable(error)
    || (error instanceof ProviderCallFailedError && error.cause instanceof PreviewVendorRefusedUnbilled);
}

export function withOneMoreTry(book: OtherCompanyBook, input: Readonly<{
  back: Pick<WhoIsBack, "droppedOut">;
  /** Whether a debate still has its private content: nothing is sent again for one its person deleted. */
  stays: (runId: string) => Promise<boolean>;
  pause?: (ms: number) => Promise<unknown>;
}>): OtherCompanyCheckers {
  const pause = input.pause ?? sleep;
  /** The debates that have had their wait, for as long as this runner lives. */
  const waited = new Set<string>();
  /** By the name a debate or a step of it asks under: the AI being tried again, and whether it answered. */
  const underWay = new Map<string, Readonly<{ ai: ReturnedAi; answered: Promise<boolean> }>>();
  // A step done after its run ended asks under its run's id and a mark of its own (final-step-backups.ts).
  const debateOf = (name: string): string => name.split(":")[0]!;

  const askableNow = (name: string): readonly ReturnedAi[] => {
    const now = book.askableNow(name);
    const tried = underWay.get(name)?.ai;
    return tried === undefined || now.some((ai) => ai.providerRef === tried.providerRef) ? now : Object.freeze([tried, ...now]);
  };

  const guarded = (name: string, providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      const before = underWay.get(name);
      if (before?.ai.providerRef === providerRef) await before.answered;
      const ai = book.askableNow(name).find((candidate) => candidate.providerRef === providerRef);
      let again: Promise<ProviderCallResult> | null = null;
      let decided: Promise<boolean> | null = null;
      let others: Promise<boolean> | null = null;
      let left = false;
      const notMade = (second: unknown): boolean => !left || (second instanceof TypedDomainError && second.code === OTHER_COMPANY_NOT_ASKED);
      const tryAgain = async (): Promise<ProviderCallResult> => {
        await pause(ONE_MORE_TRY_AFTER_MS);
        if (!await input.stays(debateOf(name))) throw new Error("the debate was deleted while it waited");
        left = true;
        return book.guarded(name, providerRef, provider, { afterOneMiss: true }).call(request);
      };
      /** Told of a miss while it is still being handled, so that two that miss together start one try. True: the company stays in for it. */
      const keeps = (error: unknown): boolean => {
        if (ai === undefined || !neverGotToWork(error)) return false;
        const tried = underWay.get(name);
        if (tried !== undefined) {
          if (tried.ai.providerRef === providerRef) others = tried.answered;
          return others !== null;
        }
        if (waited.has(debateOf(name)) || book.askableNow(name).some((other) => other.maker !== ai.maker)) return false;
        waited.add(debateOf(name));
        again = tryAgain();
        const answered = again.then(() => true, (second: unknown) => !notMade(second) && !companyMissed(second)).then((stillIn) => {
          if (!stillIn) input.back.droppedOut(name, providerRef);
          underWay.delete(name);
          return stillIn;
        });
        underWay.set(name, Object.freeze({ ai, answered }));
        decided = answered;
        return true;
      };
      try {
        return await book.guarded(name, providerRef, provider, { keeps }).call(request);
      } catch (error) {
        const [mine, mineDecided, theirs] = [again, decided, others] as readonly [Promise<ProviderCallResult> | null, Promise<boolean> | null, Promise<boolean> | null];
        if (mine !== null) {
          // Whether the company is still in the debate is known before the check goes on.
          await mineDecided;
          return await mine.catch((second: unknown) => {
            // A try that was not made leaves the first miss as what happened.
            throw notMade(second) ? error : second;
          });
        }
        if (theirs !== null && await theirs) return book.guarded(name, providerRef, provider).call(request);
        throw error;
      }
    }
  });
  return Object.freeze({ askableNow, guarded, inTurn: book.inTurn });
}
