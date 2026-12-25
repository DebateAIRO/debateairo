import type { AiProblemLine, AiProblemRow, AiRescuedLine } from "@debateai/contract";
import { t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { formatCount, formatShare, shownStepName } from "./aiCostWords";

/*
 * What the Team page's "AI problems" tab writes: a step's name, a rate, how the problems ended, a cut-off's limit and thinking, a
 * refused reply's rules, a send's tokens. Pure functions, kept beside AiProblemsPanel so the panel only draws. Money, counts,
 * the plan and short ids are written as the AI cost tab writes them (aiCostWords).
 */
const K = "staff.aiProblems";
const ENDINGS = ["asked_again", "repaired", "backup", "not_answered", "unknown"] as const;
/** What the page writes where a number is not known. */
export const NOTHING = "—";

/** A step by its short name, else its plain words, else its code (a step the server has no name for is still shown). */
export function stepName(step: Readonly<{ step: string; name: string | null; words: string | null }>): string {
  return shownStepName(step.name, step.words, step.step);
}

/** "3 of 7 (42.9%)": how many of the step's calls by that AI had this problem. */
export function rateLine(locale: string, catalog: MessageCatalog, count: number, sends: number): string {
  const share = formatShare(locale, count, sends);
  return t(catalog, share === null ? `${K}.rateNoShare` : `${K}.rate`, { count: formatCount(locale, count), sends: formatCount(locale, sends), share: share ?? "" });
}

/** How a line's problems ended, each way that happened once or more, the commonest first as the catalogue orders them. */
export function endedLine(locale: string, catalog: MessageCatalog, ended: AiProblemLine["ended"]): string {
  return ENDINGS.filter((ending) => ended[ending] > 0).map((ending) => t(catalog, `${K}.ended.${ending}`, { count: formatCount(locale, ended[ending]) }))
    .join(" · ");
}

/** A cut-off's limit and how much of it was thinking, from the cut-off whose thinking took the largest share. */
export function cutOffLine(locale: string, catalog: MessageCatalog, cutOff: NonNullable<AiProblemLine["cut_off"]>): string {
  const limit = cutOff.limit === null ? null : t(catalog, `${K}.limit`, { limit: formatCount(locale, cutOff.limit) });
  const most = cutOff.most_thinking;
  const thinking = most === null ? t(catalog, `${K}.thinkingUnknown`)
    : t(catalog, `${K}.thinking`, { share: formatShare(locale, most.thinking_tokens, most.limit) ?? NOTHING,
      thinking: formatCount(locale, most.thinking_tokens), limit: formatCount(locale, most.limit) });
  return limit === null ? thinking : `${limit} · ${thinking}`;
}

/** One broken rule: its code, and where in the reply when the record names a place. */
export function ruleWords(catalog: MessageCatalog, rule: Readonly<{ code: string; path: string | null }>): string {
  return rule.path === null ? rule.code : t(catalog, `${K}.rule`, { code: rule.code, path: rule.path });
}

/** A refused step's most frequent rules, each with how many times, and the refused replies with none on record. */
export function refusedLine(locale: string, catalog: MessageCatalog, refused: NonNullable<AiProblemLine["refused"]>): string {
  const parts = refused.issues.map((rule) => t(catalog, `${K}.ruleTimes`, { rule: ruleWords(catalog, rule), count: formatCount(locale, rule.count) }));
  if (refused.unrecorded > 0) parts.push(t(catalog, `${K}.unrecorded`, { count: formatCount(locale, refused.unrecorded) }));
  return parts.join(" · ");
}

/** What the site put right in a step's replies: each code with how many replies carry it. */
export function rescuedLine(locale: string, catalog: MessageCatalog, line: Pick<AiRescuedLine, "issues">): string {
  return line.issues.map(({ code, count }) => t(catalog, `${K}.ruleTimes`, { rule: code, count: formatCount(locale, count) })).join(" · ");
}

/** One send's rules: each rule, or "not recorded" for a refused reply with none on record. */
export function rowRules(catalog: MessageCatalog, row: Pick<AiProblemRow, "issues" | "kind">): string {
  if (row.issues === null || row.issues.length === 0) return row.kind === "FORM_REFUSED" ? t(catalog, `${K}.notRecorded`) : NOTHING;
  return row.issues.map((rule) => ruleWords(catalog, rule)).join(" · ");
}

/** One send's tokens: in / out / thinking / limit, a dash for a count the vendor or the gateway did not give. */
export function tokensLine(locale: string, row: Pick<AiProblemRow, "input_tokens" | "output_tokens" | "thinking_tokens" | "limit">): string {
  return [row.input_tokens, row.output_tokens, row.thinking_tokens, row.limit].map((value) => value === null ? NOTHING : formatCount(locale, value)).join(" / ");
}
