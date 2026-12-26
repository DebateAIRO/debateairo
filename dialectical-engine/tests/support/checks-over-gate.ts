/**
 * The question check and the language check as main.ts composes them on a site with the gates: the real guarded fetch, the real transports and
 * prices, and stand-ins for the gates behind it that say, call by call, what became of the call. What the site records as its own cost goes to
 * `record`, by which check paid. Questions, counts and answers are made up.
 */
import {
  createPreviewGuardedFetch, parsePreviewProviderTestConfig, PreviewChargeBookedMax, PreviewGateUnavailable, PreviewGateUnsent, readPromptFrame,
  type PreviewBudgetExecution, type PreviewBudgetPort, type PreviewProviderName, type PromptPacket
} from "@debateai/providers";
import type { LanguageCheckSpendEntry } from "@debateai/budget";
import { composeQuestionCheck } from "../../apps/api/src/question-check/compose.js";
import { judgeCallValue } from "../../apps/api/src/publication-check/verdict.js";
import type { QuestionCheckSpendEntry } from "../../apps/api/src/question-check/check.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import { composeQuestionLanguage, questionLanguageSiteRoute } from "../../apps/api/src/question-language/boot.js";
import { QUESTION_LANGUAGE_CHECK_CONTRACT_ID } from "../../apps/api/src/question-language/fast-check.js";
import { newQuestionLanguageReferenceKey } from "../../apps/api/src/question-language/reference.js";

const HAIKU = "claude-haiku-5-5";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const LINE_UP = [HAIKU, "zai-org/GLM-5.3-Flash", "Qwen/Qwen3.8-Flash", DEEPSEEK, "XiaomiMiMo/MiMo-V2.6-Pro"];
/** The gates' part of a site's setup. */
export const GATE = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", requested_thinking_level: "high", scope_id: "checks-over-gate-fixture",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: LINE_UP.slice(0, 2), premium_model_ids: LINE_UP
}))!;
/** What the vendor counts of every answered call. */
export const VENDOR_COUNTS = Object.freeze({ inputTokens: 700, outputTokens: 20 });
/** A question written in two languages, which only the language check's AI can settle. */
export const TWO_LANGUAGES = "Ar trebui România să adopte euro, or should it wait until wages catch up?";

/**
 * What became of one call. Answered and settled by the vendor's counts: PASS, REFUSE (the question's subject is refused), NOT_JSON, CUT_OFF, DECLINED
 * and EMPTY; NO_COUNTS, answered with none named. BOOKED: sent, never answered, and the gate says that it charged its most. HALTED and
 * UNREACHED: refused before anything was sent. LATE: answered (PASS) only when `lateAnswersCome` is called.
 */
export type Says = "PASS" | "REFUSE" | "NOT_JSON" | "CUT_OFF" | "DECLINED" | "EMPTY" | "NO_COUNTS" | "BOOKED" | "HALTED" | "UNREACHED" | "LATE" | "LATE_BOOKED";
export type CheckCall = Readonly<{ check: "QUESTION" | "LANGUAGE"; gate: "anthropic" | "deepinfra" | "openai"; body: string }>;

type Text = string | readonly Readonly<{ text: string }>[];
const textOf = (text: Text): string => (typeof text === "string" ? text : text.map((part) => part.text).join(""));
/** The call's own mark, which its answer must give back: read through the frame, the instruction first (apart from the messages on one of the wires). */
function callOf(body: string): string {
  const { system, messages } = JSON.parse(body) as { system?: Text; messages: { role: string; content: Text }[] };
  const packet = { messages: [...(system === undefined ? [] : [{ role: "system", content: system }]), ...messages].map((one) => ({ role: one.role, content: textOf(one.content) })) };
  return judgeCallValue(readPromptFrame(packet as PromptPacket).fence);
}

function answerText(check: CheckCall["check"], body: string, says: Says): string {
  if (says === "EMPTY" || says === "DECLINED") return "";
  if (says === "NOT_JSON") return "no form";
  // Any other step's call (the clarifying questions, the dig's question) gets a reply that is not in its form.
  if (check === "QUESTION" && !body.includes("question.start-check.")) return "no form";
  if (check === "LANGUAGE") return JSON.stringify({ main_language: "ro", languages_seen: ["ro", "en"], is_real_mix: false, proposed_question: null });
  return JSON.stringify({ call: callOf(body), subject: says === "REFUSE" ? "DRUGS" : "NONE", healthy: says !== "REFUSE" });
}
function vendorReply(gate: CheckCall["gate"], check: CheckCall["check"], body: string, says: Says): string {
  const text = answerText(check, body, says);
  const counts = VENDOR_COUNTS;
  if (gate !== "anthropic") {
    return JSON.stringify({ id: "c", object: "chat.completion", model: (JSON.parse(body) as { model: string }).model, choices: [{ index: 0, message: { role: "assistant", content: text },
      finish_reason: says === "CUT_OFF" ? "length" : says === "DECLINED" ? "content_filter" : "stop" }],
      ...(says === "NO_COUNTS" ? {} : { usage: { prompt_tokens: counts.inputTokens, completion_tokens: counts.outputTokens } }) });
  }
  return JSON.stringify({ id: "m", type: "message", role: "assistant", model: HAIKU, content: text === "" ? [] : [{ type: "text", text }],
    stop_reason: says === "CUT_OFF" ? "max_tokens" : says === "DECLINED" ? "refusal" : "end_turn",
    ...(says === "NO_COUNTS" ? {} : { usage: { input_tokens: counts.inputTokens, output_tokens: counts.outputTokens } }) });
}

export async function checksOverGate(options: Readonly<{
  /** What becomes of the `nth` call (from 1) of its check. */
  says: (call: CheckCall, nth: number) => Says;
  record: (check: CheckCall["check"], entry: QuestionCheckSpendEntry | LanguageCheckSpendEntry) => Promise<void>;
  backupGates?: readonly PreviewProviderName[];
}>) {
  const calls: CheckCall[] = [];
  const reports: { event: string; code: string }[] = [];
  let late: (() => void)[] = [];
  const port = (gate: CheckCall["gate"]): PreviewBudgetPort => ({
    async execute({ requestBody: body }: PreviewBudgetExecution) {
      const check = body.includes(QUESTION_LANGUAGE_CHECK_CONTRACT_ID) ? "LANGUAGE" as const : "QUESTION" as const;
      const call: CheckCall = Object.freeze({ check, gate, body });
      calls.push(call);
      const says = options.says(call, calls.filter((one) => one.check === check).length);
      if (says === "HALTED") throw new PreviewGateUnavailable();
      if (says === "UNREACHED") throw new PreviewGateUnsent();
      if (says === "BOOKED") throw new PreviewChargeBookedMax();
      if (says === "LATE" || says === "LATE_BOOKED") await new Promise<void>((resolve) => { late.push(resolve); });
      if (says === "LATE_BOOKED") throw new PreviewChargeBookedMax();
      return { status: 200, body: vendorReply(gate, check, body, says === "LATE" ? "PASS" : says) };
    }
  });
  const fetch = createPreviewGuardedFetch({ anthropic: port("anthropic"), deepinfra: port("deepinfra"), openai: port("openai") });
  const report = (line: Readonly<{ event: string; code: string }>): void => { reports.push({ event: line.event, code: line.code }); };
  const questionCheck = await composeQuestionCheck({
    mode: "hosted", apiPort: 3101, target: undefined, readAuthorizationHeader: () => { throw new Error("no key on a site with the gates"); },
    reportDiagnostic: () => undefined, policy: { deadlineMs: 5_000 }, subjects: readQuestionSubjects(),
    spend: { writerPresent: async () => true, record: (entry) => options.record("QUESTION", entry) },
    dayPot: { ceilingMicros: 0, spentMicros: async () => { throw new Error("the day pot is not asked on a site with the gates"); } },
    clock: () => new Date(), report,
    preview: { fetch, anthropicSocket: GATE.anthropic_budget_socket, backupGates: options.backupGates ?? [] }
  });
  const questionLanguage = await composeQuestionLanguage({
    policy: null, clock: () => new Date(), maxQuestionBytes: 8_192, referenceKey: newQuestionLanguageReferenceKey(),
    route: await questionLanguageSiteRoute({
      mode: "hosted", policy: null, dayCeilingMicros: 0, previewGate: GATE, previewFetch: fetch,
      readCredential: () => { throw new Error("no key on a site with the gates"); },
      spend: { writerPresent: async () => true, record: (entry) => options.record("LANGUAGE", entry) },
      daySpentMicros: async () => { throw new Error("the day pot is not asked on a site with the gates"); },
      siteHeldMicros: async () => 0, ownerBudget: () => ({ allowed: false, reason: "LIMIT" }), report
    })
  });
  return {
    questionCheck, questionLanguage, fetch, calls, reports,
    /** The answers that were held come now, and everything they set going has ended. */
    lateAnswersCome: async (): Promise<void> => {
      const coming = late;
      late = [];
      for (const come of coming) come();
      for (let turn = 0; turn < 20; turn += 1) await new Promise<void>((resolve) => { setImmediate(resolve); });
    }
  };
}
