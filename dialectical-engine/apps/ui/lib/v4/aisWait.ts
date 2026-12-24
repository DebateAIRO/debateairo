import { ContractHttpError, type WaitsForAis } from "@debateai/contract";

/*
 * A debate or a dig that waits for its AIs: too few companies' could be reached when it was started. Nothing is taken for it, and it starts
 * by itself. The pages say it in one sentence, the same wherever it is shown.
 */

/** The API's 422 when as many of the person's debates and digs already wait for AIs as may. */
const ASK_WAITING_LIMIT = "ASK_WAITING_LIMIT";

export function isAskWaitingLimit(error: unknown): boolean {
  return error instanceof ContractHttpError && error.status === 422 && error.serverCode === ASK_WAITING_LIMIT;
}

const SENTENCES = Object.freeze({
  debate: Object.freeze({ BUSY: "v4.wait.ais.debate.busy", ONE_COMPANY: "v4.wait.ais.debate.oneCompany" }),
  dig: Object.freeze({ BUSY: "v4.wait.ais.dig.busy", ONE_COMPANY: "v4.wait.ais.dig.oneCompany" }),
  digs: Object.freeze({ BUSY: "v4.wait.ais.digs.busy", ONE_COMPANY: "v4.wait.ais.digs.oneCompany" })
} satisfies Record<"debate" | "dig" | "digs", Record<WaitsForAis, string>>);

/** Why it waits, that it starts by itself, and that the page can be closed. `digs`: several that wait together, said once. */
export function aisWaitKey(waits: WaitsForAis, what: "debate" | "dig" | "digs"): string {
  return SENTENCES[what][waits];
}
