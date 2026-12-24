import type { StartGates } from "../start-step/gates.js";
import { SynthesisCheckFailure, type SynthesisCheckPort } from "../synthesis-check/transport.js";
import { PublicationJudgeFailure, type PublicationJudgePort } from "./check.js";

/*
 * THE CHECKS' CALLS WHEN NOBODY WAITS AT THE PAGE FOR THEM (publish-request.ts).
 *
 * A gate that counts five calls in a row that never reached its vendor stops until the Owner opens it by hand, and a request the site
 * tries again and again by itself is what could count them. So each of these calls goes by the rules of the calls the server makes by
 * itself (start-step/gates.ts): the gate's own count is asked first, one call of ours at a time is at a gate, and the first call of a
 * check that an AI does not answer is the last one that check sends to that AI. A call that is not sent asks the next AI instead, and
 * with none left the check could not run: the request waits for a later try, and no gate has counted anything.
 */
export type OwnCheckCalls = Readonly<{
  /** The publication check's AIs, each with its own turn through its gate for this one check. */
  publication(ports: readonly PublicationJudgePort[]): readonly PublicationJudgePort[];
  /** The end-of-debate check's AIs, the same way. */
  synthesis(ports: readonly SynthesisCheckPort[]): readonly SynthesisCheckPort[];
  /** Whether any of these AIs' gates would let a call through now; asked before a check starts, so one that cannot run leaves no record. */
  anyOpen(models: readonly string[]): Promise<boolean>;
}>;

type Port<R> = Readonly<{ providerRef: string; modelId: string }> & { complete(input: { packet: never; signal: AbortSignal }): Promise<R> };

export function ownCheckCalls(gates: StartGates, mine: () => boolean): OwnCheckCalls {
  function guarded<P extends Port<unknown>>(port: P, held: () => Error): P {
    const turn = gates.pass(mine);
    return Object.freeze({
      providerRef: port.providerRef,
      modelId: port.modelId,
      async complete(input: Parameters<P["complete"]>[0]) {
        const sent = await turn.call(port.modelId, {
          queue: true,
          wanted: () => !input.signal.aborted,
          send: async () => ({ value: await port.complete(input), answered: true })
        });
        if (sent === "HELD") throw held();
        return sent.value;
      }
    }) as unknown as P;
  }
  return Object.freeze({
    publication: (ports: readonly PublicationJudgePort[]) =>
      ports.map((port) => guarded(port, () => new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true, false, false, true))),
    synthesis: (ports: readonly SynthesisCheckPort[]) =>
      ports.map((port) => guarded(port, () => new SynthesisCheckFailure("TRANSPORT_FAILED", false, true, false, false, true))),
    async anyOpen(models: readonly string[]) {
      const turn = gates.pass(mine);
      for (const model of models) if (await turn.lets(model)) return true;
      return false;
    }
  });
}
