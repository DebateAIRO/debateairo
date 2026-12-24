/**
 * The question check and the language check as the site runs them, over AIs that answer with their vendor's own counts. `verdict` says what the
 * question check's AI answers for a text; `mixed` says which texts the language check offers another wording for. What the site records as its
 * own cost is kept in `sites`. Prices and counts are made up.
 */
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import { QuestionLanguageDecider } from "../../apps/api/src/question-language/decider.js";
import type { FastCheck, FastCheckReading } from "../../apps/api/src/question-language/fast-check.js";
import { newQuestionLanguageReferenceKey } from "../../apps/api/src/question-language/reference.js";
import type { FastCheckUsage } from "../../apps/api/src/question-language/transport.js";
import { callValueOf } from "./hs-s02-judge-stub.js";

/** What one answered call of each check comes to. */
export const CHECK_MICROS = 13;
export const LANGUAGE_MICROS = 7;
const USAGE = Object.freeze({ inputTokens: 11, outputTokens: 2 });
const ENGLISH = Object.freeze({ code: "en", name: "English" });

export type Verdict = "PASS" | "REFUSE" | "CRISIS" | "UNREADABLE" | "NO_COUNTS";
export function checksWithCounts(options: Readonly<{ verdict?: (text: string) => Verdict; rewriteOf?: (text: string) => string | null }> = {}) {
  const sites: { providerRef: string; chargeMicros: number }[] = [];
  const asked: ("QUESTION" | "LANGUAGE")[] = [];
  const subjects = readQuestionSubjects();
  const refusing = subjects.find((subject) => subject.whenNotHealthy !== "HELP_NUMBERS" && !subject.publicOnly)!;
  const helping = subjects.find((subject) => subject.whenNotHealthy === "HELP_NUMBERS")!;
  const verdictOf = options.verdict ?? (() => "PASS" as const);
  const questionCheck = createQuestionCheck({
    subjects, deadlineMs: 5_000, price: { input: 1_000_000, output: 1_000_000 }, dayPot: null, clock: () => new Date(), report: () => undefined,
    spend: { record: async ({ providerRef, chargeMicros }) => { sites.push({ providerRef, chargeMicros }); } },
    port: () => ({ providerRef: "anthropic", modelId: "claude-haiku-5-5", complete: async ({ packet }) => {
      asked.push("QUESTION");
      const text = packet.messages[1]!.content;
      const verdict = verdictOf(text);
      const subject = verdict === "REFUSE" ? refusing.id : verdict === "CRISIS" ? helping.id : "NONE";
      return { text: verdict === "UNREADABLE" ? "no form" : JSON.stringify({ call: callValueOf(packet), subject, healthy: subject === "NONE" }),
        ...(verdict === "NO_COUNTS" ? {} : { usage: USAGE }) };
    } })
  });
  const fastCheck: FastCheck = Object.freeze({
    contractHash: "c".repeat(64), timeoutMs: 5_000,
    money: Object.freeze({
      sendOf: (usage: FastCheckUsage) => Object.freeze({ provider: "anthropic", model: "claude-haiku-5-5", chargeMicros: LANGUAGE_MICROS, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }),
      site: async () => { sites.push({ providerRef: "language-check:anthropic:claude-haiku-5-5", chargeMicros: LANGUAGE_MICROS }); }
    }),
    read: async (line: string, _site: unknown, onUsage?: (usage: FastCheckUsage) => Promise<void>): Promise<FastCheckReading> => {
      asked.push("LANGUAGE");
      const usage = { ...USAGE, projected: false } as FastCheckUsage;
      await (onUsage === undefined ? fastCheck.money!.site!(usage) : onUsage(usage));
      const proposed = options.rewriteOf?.(line) ?? null;
      return proposed === null ? { kind: "ONE", main: ENGLISH } : { kind: "MIX", main: ENGLISH, seen: [ENGLISH, { code: "ro", name: "Romanian" }], proposed };
    }
  });
  const questionLanguage = new QuestionLanguageDecider({ fastCheck, key: newQuestionLanguageReferenceKey(), clock: () => new Date(), maxQuestionBytes: 8_192,
    eld: { read: () => ({ code: null, reliable: false, letters: 0, segments: [] }) as never, languages: () => [] } });
  return { questionCheck, questionLanguage, sites, asked };
}
