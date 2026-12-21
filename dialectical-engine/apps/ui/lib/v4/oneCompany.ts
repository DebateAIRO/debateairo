import { ContractHttpError } from "@debateai/contract";
import type { createDebate } from "../askApi.js";

/*
 * A debate in which only AIs from one company take part, as the pages tell it.
 *  - At the ask: when only one company's AIs can be reached, the API answers an ask that does not carry the person's sign that they saw
 *    the notice with 409 ASK_ONE_COMPANY_NOTICE_REQUIRED. Nothing has started and nothing was used. The page shows the notice; "Start with
 *    one company" sends the very same ask again, with `one_company_notice: true` as its only difference (OneCompanyAsk holds what was
 *    sent); "Try again later" leaves the page as it was before Start.
 *  - At the first pickup: a debate admitted with several companies that finds only one left is stopped before any AI call, its quota
 *    given back, as the set-aside RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP. Its page says so in its own sentence, never the update's one, and
 *    offers no Continue: the person asks again.
 */

/** The API's refusal of an ask whose admitted panel is one company, sent without the notice's sign. */
export const ASK_ONE_COMPANY_NOTICE_REQUIRED = "ASK_ONE_COMPANY_NOTICE_REQUIRED" as const;

/** The failure code of a debate stopped at its first pickup because only one company's AIs could be reached. */
export const ONE_COMPANY_AT_PICKUP = "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP" as const;

/** The runner stores a failure thrown out of a work item wrapped in this; both forms are read the same way (lib/v3/runFailure.ts). */
const RUNNER_WRAPPER = "RUNNER_EXECUTION_FAILED:";

/** Whether an ask was refused for the one-company notice (409 ASK_ONE_COMPANY_NOTICE_REQUIRED). Nothing started, nothing was used. */
export function isOneCompanyNoticeRequired(error: unknown): boolean {
  return error instanceof ContractHttpError && error.status === 409 && error.serverCode === ASK_ONE_COMPANY_NOTICE_REQUIRED;
}

/** Whether a failed run was stopped at its first pickup because only one company's AIs could be reached. Only the exact code counts. */
export function isOneCompanyAtPickup(reason: string | null | undefined): boolean {
  if (typeof reason !== "string") return false;
  const code = reason.trim();
  return (code.startsWith(RUNNER_WRAPPER) ? code.slice(RUNNER_WRAPPER.length) : code) === ONE_COMPANY_AT_PICKUP;
}

/**
 * The ask the API held for the notice, exactly as it was sent (createDebate's arguments), so "Start with one company" sends the same
 * question, settings, choices and date again, with only the notice's sign added. Kept in the page's memory only, never stored.
 */
export type OneCompanyAsk = Readonly<{ args: Parameters<typeof createDebate> }>;

/** The same ask with the notice's sign: `oneCompanyNotice` added to its lane, every other argument as it was sent. */
export function withOneCompanyNotice(args: Parameters<typeof createDebate>): Parameters<typeof createDebate> {
  const [line, config, token, client, language, parent, purposeLines, lane, startLane] = args;
  const noticed = { ...(lane ?? {}), oneCompanyNotice: true as const };
  return startLane === undefined
    ? [line, config, token, client, language, parent, purposeLines, noticed]
    : [line, config, token, client, language, parent, purposeLines, noticed, startLane];
}
