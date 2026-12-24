// tests/unit/ask-clarify-v5.test.ts
// Intent first (plan 2026-12-21, Task 3): the clarifying call's version 5 asks the outcome question ("What should the answer give
// you?"), each answer with its brief (the one sentence saying what must be written out, or null for a judgement), and marks a
// question where a wrong answer could harm the person (`harm`). The API asks with version 5 only when the page asks for the outcome
// question (`with_outcome: true`) and version 5 is sealed; an older page, which never sends it, gets today's version 4 reply byte for
// byte. Code applies the harm rule: on such a question the assumed answer is never one that asks for a thing to be written out. An
// outcome block code cannot use is dropped and the other questions are kept. Data is made up.
import { describe, expect, it, vi } from "vitest";
import type { AskClarifyChargeEntry, LanguageCheckSpendEntry } from "@debateai/budget";
import { buildApi, type AskApplication } from "@debateai/api";
import { AskClarifyResponseSchema } from "@debateai/contract";
import { debateShapePolicyStartValues, debateShapeStartStepStartValues, withEndGamePolicy, type DebateShapePolicy } from "@debateai/register";
import {
  ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_CONTRACT_ID, ASK_CLARIFY_V4_PROMPT_CONTRACT, ASK_CLARIFY_V5_CONTRACT_ID
} from "@debateai/judgement";
import { readPromptFrame, type PromptContract, type PromptPacket } from "@debateai/providers";
import {
  ASK_CLARIFY_MODEL_SETTINGS, ASK_CLARIFY_V5_MODEL_SETTINGS, askClarifyTransportFor, createAskClarify, outcomeOf, readAskClarifyReply
} from "../../apps/api/src/ask-clarify.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const OWNER = "11111111-1111-4111-8111-111111111111";
const QUESTION = "Should the town build a second pier?";

const PURPOSE = { text: "What do you want the answer for?", answers: ["To vote on it", "To write to the council"],
  sentences: ["I want it to vote on it.", "I want it to write to the council."] };
const WHERE = { text: "Which town?", answers: ["Harbour Town", "Bay Town"], sentences: ["I mean Harbour Town.", "I mean Bay Town."], about_place: true as const };
const OUTCOME = { text: "What should the answer give you?", answers: ["A complete plan", "A judgement with its reasons"],
  sentences: ["What I want to get is: a complete plan.", "What I want to get is: a judgement with its reasons."],
  briefs: ["The plan names every step, in order.", null] };

const WHERE_PHRASES = ["Harbour Town", "Bay Town"];
const PURPOSE_PHRASES = ["so that you can vote on it", "so that you can write to the council"];
const OUTCOME_PHRASES = ["and you want a complete plan", "and you want a judgement with its reasons"];
const SENTENCE = "You want to know whether {1} should build a second pier, {purpose}, {outcome}.";
/** What the AI writes under version 5: version 3's reply, the outcome question with its briefs, phrases and assumed answer. */
const V5_REPLY = {
  questions: [{ ...WHERE, phrases: WHERE_PHRASES, assumed: 1 }],
  purpose: { ...PURPOSE, phrases: PURPOSE_PHRASES, assumed: 1 },
  outcome: { ...OUTCOME, phrases: OUTCOME_PHRASES, assumed: 1 },
  restatement: SENTENCE
};
const restatementAssuming = (outcomeAssumed: number) => ({ parts: [
  { text: "You want to know whether " }, { about: 0, phrases: WHERE_PHRASES, assumed: 0 },
  { text: " should build a second pier, " }, { about: "purpose", phrases: PURPOSE_PHRASES, assumed: 0 },
  { text: ", " }, { about: "outcome", phrases: OUTCOME_PHRASES, assumed: outcomeAssumed }, { text: "." }
] });
/** A version 4 reply: no outcome place in the sentence. */
const V4_SENTENCE = "You want to know whether {1} should build a second pier, {purpose}.";
const V4_RESTATEMENT = { parts: [
  { text: "You want to know whether " }, { about: 0, phrases: WHERE_PHRASES, assumed: 0 },
  { text: " should build a second pier, " }, { about: "purpose", phrases: PURPOSE_PHRASES, assumed: 0 }, { text: "." }
] };
const QUESTIONS_ONLY = { source: "AI", questions: [WHERE], purpose: PURPOSE };

function gateway(replies: readonly (string | Error | Promise<string>)[], sealed?: readonly PromptContract[]) {
  const packets: PromptPacket[] = [];
  const reports: string[] = [];
  const left = [...replies];
  const port = createAskClarify({ recordSite: async () => undefined, limits: { perHour: 11, perDay: 22 },
    transportFor: () => async ({ packet }) => {
      packets.push(packet);
      const next = left.shift();
      if (next === undefined) throw new Error("no scripted reply");
      if (next instanceof Error) throw next;
      return next;
    },
    reserve: async () => undefined,
    record: async () => undefined,
    clock: () => new Date("2026-12-21T10:00:00.000Z"),
    report: (line) => reports.push(`${line.event}:${line.code}`),
    ...(sealed === undefined ? {} : { sealed })
  });
  return { port, packets, reports };
}

const IDENTITY = testHttpIdentity("ask-clarify-v5");
const headers = testSessionHeaders(IDENTITY, true);
const application = { submit: async () => { throw new Error("not reached"); } } as unknown as AskApplication;
/** Settings under which a debate writes the thing a person asks for, and the same from before that: the outcome question is asked under the first alone. */
const BEFORE_END_GAME: DebateShapePolicy = { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() };
const WRITES_END_GAME: DebateShapePolicy = withEndGamePolicy(BEFORE_END_GAME);
function apiOver(aiReplies: readonly unknown[], sealed?: readonly PromptContract[], policy: DebateShapePolicy | "UNREADABLE" | null = WRITES_END_GAME) {
  const sessions = { ...testSessionApplication([IDENTITY]), readSensitiveDataConsent: async () => "given" };
  const reader = gateway(aiReplies.map((reply) => typeof reply === "string" || reply instanceof Promise ? reply : JSON.stringify(reply)), sealed);
  return { api: buildApi({ application, sessions, allowedOrigin: TEST_APP_ORIGIN, askClarify: reader.port,
    admissionView: async () => {
      if (policy === "UNREADABLE") throw new Error("the settings could not be read");
      return Object.freeze({ registerVersion: 1, modelScorecardInForce: false, ...(policy === null ? {} : { debateShapePolicy: policy }) });
    } } as never), ...reader };
}
const post = (api: ReturnType<typeof buildApi>, withOutcome: boolean) => api.inject({ method: "POST", url: "/v1/asks/clarify", headers,
  payload: { question_line: QUESTION, ...(withOutcome ? { with_outcome: true } : {}) } });

describe("POST /v1/asks/clarify: the page asks for the outcome question", () => {
  it("with `with_outcome: true`: asks with version 5; the reply carries the outcome question with its briefs and assumed answer", async () => {
    const { api, packets, reports } = apiOver([V5_REPLY]);
    const response = await post(api, true);
    expect(response.statusCode).toBe(200);
    expect(packets).toHaveLength(1);
    expect(readPromptFrame(packets[0]!).contractId).toBe(ASK_CLARIFY_V5_CONTRACT_ID);
    expect(response.json()).toEqual({ ...QUESTIONS_ONLY, outcome: { ...OUTCOME, assumed: 1 }, restatement: restatementAssuming(0) });
    expect(AskClarifyResponseSchema.safeParse(response.json()).success).toBe(true);
    // The phrases live in the sentence's part only, as for every other question.
    expect(response.json().outcome).not.toHaveProperty("phrases");
    expect(response.json()).not.toHaveProperty("harm");
    expect(reports).toEqual(["api.ask_clarify.answered:AI"]);
    await api.close();
  });

  it("a page that comes back hears that same reading, outcome question and all: while the AI still writes it, and after; nothing new is asked", async () => {
    let write = (_reply: string): void => undefined;
    const { api, packets } = apiOver([new Promise<string>((resolve) => { write = resolve; })]);
    const comesBack = () => api.inject({ method: "POST", url: "/v1/asks/clarify", headers, payload: { question_line: QUESTION, with_outcome: true, join_only: true } });
    const first = post(api, true);
    await vi.waitFor(() => { expect(packets).toHaveLength(1); });
    const during = comesBack();
    // Long enough for that request to be in: one that listened for another reading would have been told "none" by now.
    expect(await Promise.race([during.then(() => "ANSWERED"), new Promise((resolve) => { setTimeout(() => { resolve("WAITING"); }, 200); })])).toBe("WAITING");
    write(JSON.stringify(V5_REPLY));
    const { body } = await first;
    expect(JSON.parse(body)).toHaveProperty("outcome");
    expect((await during).body).toBe(body);
    expect((await comesBack()).body).toBe(body);
    expect(packets).toHaveLength(1);
    await api.close();
  });

  it("without it: asks with version 4, and the reply is byte for byte today's for the same AI reply, outcome and harm unread", async () => {
    const aiReply = { ...V5_REPLY, harm: true, restatement: V4_SENTENCE };
    const today = apiOver([aiReply], [ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_PROMPT_CONTRACT]);
    const now = apiOver([aiReply]);
    const before = await post(today.api, false);
    const after = await post(now.api, false);
    expect(readPromptFrame(now.packets[0]!).contractId).toBe(ASK_CLARIFY_V4_CONTRACT_ID);
    expect(readPromptFrame(today.packets[0]!).contractId).toBe(ASK_CLARIFY_V4_CONTRACT_ID);
    expect(after.statusCode).toBe(200);
    expect(after.body).toBe(before.body);
    expect(after.json()).toEqual({ ...QUESTIONS_ONLY, restatement: V4_RESTATEMENT });
    expect(after.json()).not.toHaveProperty("outcome");
    expect(after.json()).not.toHaveProperty("harm");
    await today.api.close();
    await now.api.close();
  });

  it.each([["from before the end game", BEFORE_END_GAME], ["with the owner's switch off", { ...WRITES_END_GAME, endGame: false as const }],
    ["with no debate shape", null], ["that cannot be read", "UNREADABLE" as const]] as const)(
    "with `with_outcome: true` under settings %s: the outcome question is not asked, and the call and the reply are an older page's, byte for byte", async (_name, policy) => {
      const aiReply = { ...V5_REPLY, harm: true, restatement: V4_SENTENCE };
      const off = apiOver([aiReply], undefined, policy);
      const older = apiOver([aiReply]);
      const asked = await post(off.api, true);
      const before = await post(older.api, false);
      expect(asked.statusCode).toBe(200);
      expect(off.packets).toHaveLength(1);
      // The same call but for its own marks, which are new for every call.
      const marksOff = (packets: readonly PromptPacket[]) => JSON.stringify(packets).replace(/DEBATEAI-FENCE-[0-9a-f]+|DBAI-CANARY-[0-9a-f]+/gu, "MARK");
      expect(marksOff(off.packets)).toBe(marksOff(older.packets));
      expect(readPromptFrame(off.packets[0]!).contractId).toBe(ASK_CLARIFY_V4_CONTRACT_ID);
      expect(asked.body).toBe(before.body);
      expect(asked.json()).not.toHaveProperty("outcome");
      // A page that came back hears the same reading, and asks for nothing new.
      const back = await off.api.inject({ method: "POST", url: "/v1/asks/clarify", headers, payload: { question_line: QUESTION, with_outcome: true, join_only: true } });
      expect(back.body).toBe(asked.body);
      expect(off.packets).toHaveLength(1);
      await off.api.close();
      await older.api.close();
    });

  it("with `with_outcome: true` but version 5 not on the sealed list: asks with version 4 and writes no outcome", async () => {
    const { api, packets } = apiOver([{ ...V5_REPLY, restatement: V4_SENTENCE }],
      [ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_PROMPT_CONTRACT]);
    const response = await post(api, true);
    expect(readPromptFrame(packets[0]!).contractId).toBe(ASK_CLARIFY_V4_CONTRACT_ID);
    expect(response.json()).toEqual({ ...QUESTIONS_ONLY, restatement: V4_RESTATEMENT });
    await api.close();
    // Task 10 (carried from Task 3's re-review): and it is sent with version 4's reply limit, 2 000 tokens.
    const sent: unknown[] = [];
    const transportFor = askClarifyTransportFor({ kind: "PREVIEW",
      fetch: (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); throw new Error("refused"); }) as typeof fetch })!;
    const port = createAskClarify({ recordSite: async () => undefined, limits: { perHour: 11, perDay: 22 }, transportFor, reserve: async () => undefined, record: async () => undefined,
      clock: () => new Date("2026-12-21T10:00:00.000Z"), report: () => undefined,
      sealed: [ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_PROMPT_CONTRACT] });
    await port.read(OWNER, QUESTION, null, { tryRef: null }, null, true);
    expect(sent).toEqual([expect.objectContaining({ max_tokens: 2_000 })]);
  });

  it("harm, and the assumed answer asks for a thing to be written out: the assumed answer moves to the first judgement, in the sentence too", async () => {
    const { api } = apiOver([{ ...V5_REPLY, harm: true }]);
    const response = await post(api, true);
    expect(response.json()).toEqual({ ...QUESTIONS_ONLY, outcome: { ...OUTCOME, assumed: 2 }, harm: true, restatement: restatementAssuming(1) });
    expect(AskClarifyResponseSchema.safeParse(response.json()).success).toBe(true);
    await api.close();
  });

  it("harm, and every answer asks for a thing to be written out: no answer is assumed, and a sentence with a place for it is dropped", async () => {
    const outcome = { ...OUTCOME, briefs: ["The plan names every step, in order.", "The judgement names its three main reasons."] };
    const { api, reports } = apiOver([{ ...V5_REPLY, outcome: { ...outcome, phrases: OUTCOME_PHRASES, assumed: 1 }, harm: true }]);
    const response = await post(api, true);
    expect(response.json()).toEqual({ ...QUESTIONS_ONLY, outcome, harm: true });
    expect(response.json().outcome).not.toHaveProperty("assumed");
    expect(reports).toEqual(["api.ask_clarify.restatement_none:RESTATEMENT_UNUSABLE", "api.ask_clarify.answered:AI"]);
    await api.close();
  });

  it("an outcome block code cannot use (one brief fewer than the answers): the other questions and their sentence are kept, with no outcome", async () => {
    const { api, packets } = apiOver([{ ...V5_REPLY, outcome: { ...V5_REPLY.outcome, briefs: [OUTCOME.briefs[0]] }, restatement: V4_SENTENCE }]);
    const response = await post(api, true);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ...QUESTIONS_ONLY, restatement: V4_RESTATEMENT });
    // A missing or broken outcome question is no slip: it is never asked for again.
    expect(packets).toHaveLength(1);
    await api.close();
  });

  it("an outcome block code cannot use, under a sentence with a place for it: the whole sentence is dropped, the questions kept", async () => {
    const { api, reports } = apiOver([{ ...V5_REPLY, outcome: { ...V5_REPLY.outcome, briefs: [OUTCOME.briefs[0]] } }]);
    const response = await post(api, true);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(QUESTIONS_ONLY);
    expect(reports).toEqual(["api.ask_clarify.restatement_none:RESTATEMENT_UNUSABLE", "api.ask_clarify.answered:AI"]);
    await api.close();
  });

  it("a second identical request within the cache's time makes no call; the same line asked the other way is a reading of its own", async () => {
    const { api, packets } = apiOver([V5_REPLY, { ...V5_REPLY, restatement: V4_SENTENCE }]);
    const first = await post(api, true);
    const second = await post(api, true);
    expect(packets).toHaveLength(1);
    expect(second.body).toBe(first.body);
    const older = await post(api, false);
    expect(packets).toHaveLength(2);
    expect(readPromptFrame(packets[1]!).contractId).toBe(ASK_CLARIFY_V4_CONTRACT_ID);
    expect(older.json()).not.toHaveProperty("outcome");
    expect((await post(api, false)).body).toBe(older.body);
    expect(packets).toHaveLength(2);
    await api.close();
  });
});

describe("the port: `withOutcome`", () => {
  it("frames an earlier wording under version 5 too", async () => {
    const { port, packets } = gateway([JSON.stringify(V5_REPLY)]);
    const earlier = { questions: [{ text: WHERE.text, answers: [...WHERE.answers] }], answers: [{ question: WHERE.text, answer: "Bay Town" }] };
    await port.read(OWNER, QUESTION, null, { tryRef: null }, earlier, true);
    const frame = readPromptFrame(packets[0]!);
    expect(frame.contractId).toBe(ASK_CLARIFY_V5_CONTRACT_ID);
    expect(frame.fields.map((field) => field.name)).toEqual(["question", "earlier"]);
  });

  it("an outcome question alone is a reading; harm is carried with it", async () => {
    const { port, packets } = gateway([JSON.stringify({ outcome: V5_REPLY.outcome, harm: true }), JSON.stringify({ outcome: V5_REPLY.outcome, harm: true })]);
    // No purpose question: asked again once, and the second reply, no better, stands.
    expect(await port.read(OWNER, QUESTION, null, { tryRef: null }, null, true)).toEqual({ source: "AI", questions: [], outcome: { ...OUTCOME, assumed: 2 }, harm: true });
    expect(packets).toHaveLength(2);
  });

  it("the room for the reply grows for version 5 alone; the limit (the setting's start value), the model and the price stay", () => {
    expect(ASK_CLARIFY_MODEL_SETTINGS.maxOutputTokens).toBe(2_000);
    expect(ASK_CLARIFY_V5_MODEL_SETTINGS).toEqual({ ...ASK_CLARIFY_MODEL_SETTINGS, maxOutputTokens: 2_800 });
    expect(ASK_CLARIFY_V5_MODEL_SETTINGS.timeoutMs).toBe(120_000);
    expect(Object.isFrozen(ASK_CLARIFY_V5_MODEL_SETTINGS)).toBe(true);
  });

  it("hosted: a version 4 call is sent with room for 2 000 tokens and costs at most that; a version 5 call, 2 800", async () => {
    const sent: unknown[] = [];
    // The send fails after it began: it may have cost the projected maximum, the call's whole output bound. Nobody had an answer, so it is the site's (Task 4a).
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); throw new Error("connection reset"); });
    try {
      const entries: AskClarifyChargeEntry[] = [];
      const sites: LanguageCheckSpendEntry[] = [];
      const transportFor = askClarifyTransportFor({ kind: "HOSTED", credential: "sk-ant-api03-ABCDEFGH12345678", recordSpend: async () => undefined,
        beforeSend: async () => null })!;
      const port = createAskClarify({ recordSite: async (entry) => { sites.push(entry); }, limits: { perHour: 11, perDay: 22 }, transportFor, reserve: async () => undefined,
        record: async (entry) => { entries.push(entry); }, clock: () => new Date("2026-12-21T10:00:00.000Z"), report: () => undefined });
      expect(await port.read(OWNER, QUESTION, null, { tryRef: null })).toEqual({ source: "NONE" });
      expect(await port.read(OWNER, QUESTION, null, { tryRef: null }, null, true)).toEqual({ source: "NONE" });
      expect(sent).toEqual([expect.objectContaining({ max_tokens: 2_000 }), expect.objectContaining({ max_tokens: 2_800 })]);
      expect(sites.map((entry) => entry.outputTokens)).toEqual([2_000, 2_800]);
      expect(entries).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preview: the same bounds go to the gate", async () => {
    const sent: unknown[] = [];
    const transportFor = askClarifyTransportFor({ kind: "PREVIEW",
      fetch: (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); throw new Error("refused"); }) as typeof fetch })!;
    const port = createAskClarify({ recordSite: async () => undefined, limits: { perHour: 11, perDay: 22 }, transportFor, reserve: async () => undefined, record: async () => undefined,
      clock: () => new Date("2026-12-21T10:00:00.000Z"), report: () => undefined });
    await port.read(OWNER, QUESTION, null, { tryRef: null });
    await port.read(OWNER, QUESTION, null, { tryRef: null }, null, true);
    expect(sent).toEqual([expect.objectContaining({ max_tokens: 2_000 }), expect.objectContaining({ max_tokens: 2_800 })]);
  });
});

describe("version 5's reader", () => {
  const read = (reply: unknown) => readAskClarifyReply(JSON.stringify(reply), "v5")!;

  it("reads version 3's questions and sentence, and the outcome question", () => {
    const reading = read(V5_REPLY);
    expect(reading.questions).toEqual([WHERE]);
    expect(reading.purpose).toEqual(PURPOSE);
    expect(reading.outcome).toEqual({ ...OUTCOME, assumed: 1 });
    expect(reading.harm).toBe(false);
    expect(reading.restatement).toEqual(restatementAssuming(0));
  });

  it("only `harm: true` is the mark", () => {
    for (const harm of [false, "true", 1, null]) expect(read({ ...V5_REPLY, harm }).harm).toBe(false);
    expect(read({ ...V5_REPLY, harm: true }).harm).toBe(true);
  });

  it("harm with an assumed judgement: the assumed answer stays", () => {
    const reading = read({ ...V5_REPLY, outcome: { ...V5_REPLY.outcome, assumed: 2 }, harm: true });
    expect(reading.outcome?.assumed).toBe(2);
    expect(reading.restatement).toEqual(restatementAssuming(1));
  });

  it("an outcome question repeating another question's words goes", () => {
    expect(read({ ...V5_REPLY, outcome: { ...V5_REPLY.outcome, text: "which town?" }, restatement: V4_SENTENCE }).outcome).toBeNull();
    const cares = { text: "What do you care about most?", answers: ["Low fares", "Short queues"] };
    expect(read({ ...V5_REPLY, cares, outcome: { ...V5_REPLY.outcome, text: cares.text }, restatement: V4_SENTENCE }).outcome).toBeNull();
  });

  it("versions 1 to 4 read no outcome question and no mark", () => {
    for (const version of ["v1", "v2", "v3"] as const) {
      const reading = readAskClarifyReply(JSON.stringify({ ...V5_REPLY, harm: true }), version)!;
      expect(reading.outcome).toBeNull();
      expect(reading.harm).toBe(false);
    }
    // An outcome question alone is nothing a version 3 reader can read.
    expect(readAskClarifyReply(JSON.stringify({ outcome: V5_REPLY.outcome }), "v3")).toBeNull();
  });
});

describe("outcomeOf", () => {
  it("keeps the answers, sentences, briefs and phrases together; repeats go with their own", () => {
    expect(outcomeOf({ ...OUTCOME, answers: ["A complete plan", "a complete plan", "A judgement with its reasons"],
      sentences: [OUTCOME.sentences[0], "Again.", OUTCOME.sentences[1]], briefs: [OUTCOME.briefs[0], "Again.", null],
      phrases: [OUTCOME_PHRASES[0], "again", OUTCOME_PHRASES[1]], assumed: 3 }))
      .toEqual({ ...OUTCOME, phrases: OUTCOME_PHRASES, assumed: 2 });
  });

  it("a brief with line breaks or runs of spaces becomes one line, as every text of the reply does", () => {
    expect(outcomeOf({ ...OUTCOME, briefs: ["The plan names\n\nevery step,\tin   order.", null] }))
      .toEqual({ ...OUTCOME, briefs: ["The plan names every step, in order.", null] });
  });

  it("an assumed answer that is no kept answer is left out, and the question kept", () => {
    for (const assumed of [0, 3, 1.5, "1", null]) {
      expect(outcomeOf({ ...OUTCOME, phrases: OUTCOME_PHRASES, assumed })).toEqual({ ...OUTCOME, phrases: OUTCOME_PHRASES });
    }
    expect(outcomeOf(OUTCOME)).toEqual(OUTCOME);
  });

  it("phrases that are not one usable line per answer are left out", () => {
    expect(outcomeOf({ ...OUTCOME, phrases: [OUTCOME_PHRASES[0]], assumed: 1 })).toEqual({ ...OUTCOME, assumed: 1 });
    expect(outcomeOf({ ...OUTCOME, phrases: [OUTCOME_PHRASES[0], " "], assumed: 1 })).toEqual({ ...OUTCOME, assumed: 1 });
  });

  const malformed: ReadonlyArray<readonly [string, unknown]> = [
    ["no object", "What should the answer give you?"],
    ["no text", { ...OUTCOME, text: " " }],
    ["a copied placeholder for its text", { ...OUTCOME, text: "<the question about what the answer should give the person>" }],
    ["one answer", { ...OUTCOME, answers: ["A complete plan"], sentences: [OUTCOME.sentences[0]], briefs: [OUTCOME.briefs[0]] }],
    ["no briefs", { text: OUTCOME.text, answers: OUTCOME.answers, sentences: OUTCOME.sentences }],
    ["one brief fewer than the answers", { ...OUTCOME, briefs: [OUTCOME.briefs[0]] }],
    ["one brief more than the answers", { ...OUTCOME, briefs: [...OUTCOME.briefs, null] }],
    ["a brief that is neither a sentence nor null", { ...OUTCOME, briefs: [OUTCOME.briefs[0], false] }],
    ["a brief that is no usable line", { ...OUTCOME, briefs: ["  ", null] }],
    ["a brief that is a copied placeholder", { ...OUTCOME, briefs: ["<the one sentence saying what must be written out>", null] }],
    ["a brief longer than a purpose line holds", { ...OUTCOME, briefs: ["word ".repeat(101), null] }],
    ["no sentences", { text: OUTCOME.text, answers: OUTCOME.answers, briefs: OUTCOME.briefs }],
    ["one sentence fewer than the answers", { ...OUTCOME, sentences: [OUTCOME.sentences[0]] }],
    ["a sentence that is no usable line", { ...OUTCOME, sentences: [OUTCOME.sentences[0], ""] }]
  ];
  it.each(malformed)("%s: the block is dropped", (_name, value) => {
    expect(outcomeOf(value)).toBeNull();
  });

  it("each kept block is one the contract accepts, cut to the contract's answers", () => {
    const answers = ["One", "Two", "Three", "Four", "Five"];
    const read = outcomeOf({ text: OUTCOME.text, answers, sentences: answers.map((answer) => `I want ${answer}.`), briefs: answers.map(() => null), assumed: 5 });
    expect(read?.answers).toEqual(["One", "Two", "Three", "Four"]);
    expect(read?.briefs).toEqual([null, null, null, null]);
    expect(read).not.toHaveProperty("assumed");
    expect(AskClarifyResponseSchema.safeParse({ source: "AI", questions: [], outcome: read }).success).toBe(true);
  });
});
