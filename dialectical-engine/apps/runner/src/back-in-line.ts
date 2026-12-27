import { PROVIDER_PROBE_NOT_ON_REGISTER, gatesClearTheirCounts, modelKeptFromText, type PreviewGateState } from "@debateai/providers";
import { TypedDomainError } from "@debateai/kernel";

/**
 * A DEBATE THAT GOES BACK IN LINE (migration 0294). The line starts a waiting debate when it looks as if enough companies' AIs can be reached.
 * Only the debate's own first look at each AI finds out. When that look finds too few, and the debate asked no AI yet, its job is given up and
 * it has its place in line again: nothing is used, nothing FAILED. The next look at the line starts it again, never this runner by itself, so
 * no debate asks an AI that is away in a loop.
 */
export interface BackInLine {
  /** True: the run is back in its place and its job is gone. False: nothing was written, and the debate is stopped as it always was. */
  returnToLine(job: Readonly<{ runId: string; workItemId: string; workerId: string }>): Promise<boolean>;
}

/**
 * The failures of an AI that does not come back by waiting: no address for it in this release, another model at its address, or a company
 * the public Provider Register does not list, which is never asked.
 */
export const GONE_AT_PICKUP: ReadonlySet<string> = new Set(["CLAIM_GATEWAY_UNRESOLVED", "CLAIM_MODEL_IDENTITY_CHANGED", PROVIDER_PROBE_NOT_ON_REGISTER]);

/**
 * The one failure no later pickup can cure, so the only one a debate is set aside for: the AI's company may not be asked. The other two of
 * GONE_AT_PICKUP can come from a mistake in the server's address list, which correcting the list cures, while a debate set aside is never
 * continued.
 */
export const NEVER_ASKED_AGAIN = PROVIDER_PROBE_NOT_ON_REGISTER;

/** Why an AI this server has no address for is out: it may not be asked at all, or only its address is missing. */
export function unresolvedAtPickup(modelId: string | undefined): string {
  return modelKeptFromText(modelId) ? NEVER_ASKED_AGAIN : "CLAIM_GATEWAY_UNRESOLVED";
}

/** The planned stop of the copy that gave its job up, never a failure of one AI. */
export const RUN_BACK_IN_LINE = "RUN_BACK_IN_LINE" as const;

/** The planned stop of the copy that gave its job up. */
export function backInLineStop(): TypedDomainError {
  return new TypedDomainError(RUN_BACK_IN_LINE, "Too few companies' AIs could be reached at the first pickup: the debate is back in line");
}

export function isBackInLineStop(error: unknown): boolean {
  return error instanceof TypedDomainError && error.code === RUN_BACK_IN_LINE;
}

/**
 * Only where the gates bring their own counts back: the line looks at those counts before it starts a debate again, and where a gate leaves
 * its count standing nothing would ever change it. There the debate is stopped as before, its quota given back.
 */
export function createBackInLine(input: Readonly<{
  gates: readonly string[];
  /** A gate's state, with what it says of its own calls. */
  readGate: (gate: string) => Promise<PreviewGateState>;
  line: Readonly<{ returnToLine(job: Readonly<{ runId: string; workItemId: string; workerId: string; at: Date }>): Promise<boolean> }>;
  clock?: () => Date;
}>): BackInLine {
  return Object.freeze({
    async returnToLine(job: Readonly<{ runId: string; workItemId: string; workerId: string }>): Promise<boolean> {
      const states = await Promise.all(input.gates.map((gate) => input.readGate(gate).catch(() => null)));
      if (gatesClearTheirCounts(states) === "NO") return false;
      return input.line.returnToLine({ ...job, at: (input.clock ?? (() => new Date()))() });
    }
  });
}
