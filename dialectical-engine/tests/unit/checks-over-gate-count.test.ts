// tests/unit/checks-over-gate-count.test.ts
// The two checks before Start on a site with the gates: every call the site pays is recorded once as its own cost, at the price a person would be
// charged; what a person pays stays what it was; and a call that was never sent, or was refused before it was sent, is nobody's.
import { afterEach, describe, expect, it, vi } from "vitest";
import { languageCheckChargeMicros } from "@debateai/budget";
import type { DigBriefMaterial } from "@debateai/judgement";
import { previewChargedInputTokens, previewModelRow } from "@debateai/providers";
import type { CheckBill, CheckSend } from "../../apps/api/src/check-charge.js";
import { ASK_CLARIFY_MODEL_SETTINGS, askClarifyTransportFor, createAskClarify, type AskClarifyReportLine } from "../../apps/api/src/ask-clarify.js";
import { createDigBrief, digBriefTransportFor } from "../../apps/api/src/dig-brief.js";
import { CHECK_BACKUP_AIS_CHOSEN, createChatCompletionsCheckGateCall } from "../../apps/api/src/publication-check/gate-transport.js";
import { hostedLanguageCheckPrice, reviewedRowCheckPrice } from "../../apps/api/src/question-language/boot.js";
import { framedQuestionLanguageCheck } from "../../apps/api/src/question-language/fast-check.js";
import type { FastCheckUsage } from "../../apps/api/src/question-language/transport.js";
import { TWO_LANGUAGES, VENDOR_COUNTS, checksOverGate, type CheckCall, type Says } from "../support/checks-over-gate.js";

const HAIKU = "claude-haiku-5-5";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const QUESTION = "Should the town build a second pier?";
type Paid = Readonly<{ ref: string; micros: number; input: number; output: number }>;
const FREE_ROW = Object.freeze({ input: 0, output: 0 });
const row = (check: "question" | "language", provider: string, model: string, counts: Readonly<{ inputTokens: number; outputTokens: number }> = VENDOR_COUNTS): Paid => {
  const price = model === HAIKU ? hostedLanguageCheckPrice(FREE_ROW, model, counts.inputTokens) : reviewedRowCheckPrice(FREE_ROW, previewModelRow(model)!, counts.inputTokens);
  return { ref: `${check}-check:${provider}:${model}`, micros: languageCheckChargeMicros(counts, price), input: counts.inputTokens, output: counts.outputTokens };
};
/** The most the gate can have charged for a call: every byte of it as a token, and its whole room for an answer. */
const most = (body: string): Readonly<{ inputTokens: number; outputTokens: number }> => ({ inputTokens: Number(previewChargedInputTokens(Buffer.byteLength(body, "utf8"))),
  outputTokens: (JSON.parse(body) as { max_tokens: number }).max_tokens });

/** The site over gates that say this, with a book of the site's own rows and one of the person's. `takes`: whether the person's quota takes a call. */
async function site(says: (call: CheckCall, nth: number) => Says, options: Readonly<{ backups?: readonly ("deepinfra" | "openai")[]; takes?: boolean; recordFails?: () => Error | null }> = {}) {
  const sites: Paid[] = [];
  const person: CheckSend[] = [];
  const checks = await checksOverGate({ says, backupGates: options.backups ?? [], record: async (_check, entry) => {
    const failure = options.recordFails?.() ?? null;
    if (failure !== null) throw failure;
    sites.push({ ref: entry.providerRef, micros: entry.chargeMicros, input: entry.inputTokens, output: entry.outputTokens });
  } });
  const bill: CheckBill = { count: async (send, site) => { if (options.takes === false) await site(); else person.push(send); } };
  const language = (theirs?: CheckBill) => checks.questionLanguage.decide({ ask: { question_line: TWO_LANGUAGES, site_language: "ro" } as never, ownerScope: "owner:a",
    fastCheckAllowed: true, ...(theirs === undefined ? {} : { bill: theirs }) });
  return { ...checks, sites, person, bill, language };
}
afterEach(() => { vi.useRealTimers(); });

describe("the check of the question, on a site with the gates", () => {
  it("a question it refuses is the site's, once, at the price a person would be charged; one that passed is the person's alone", async () => {
    const refused = await site(() => "REFUSE");
    expect(await refused.questionCheck.check(QUESTION, { bill: refused.bill })).toMatchObject({ outcome: "REFUSE" });
    expect([refused.sites, refused.person]).toEqual([[row("question", "anthropic", HAIKU)], []]);
    const passed = await site(() => "PASS");
    expect(await passed.questionCheck.check(QUESTION, { bill: passed.bill })).toEqual({ outcome: "PASS" });
    expect(passed.sites).toEqual([]);
    expect(passed.person).toEqual([{ provider: "anthropic", model: HAIKU, ...VENDOR_COUNTS, chargeMicros: refused.sites[0]!.micros }]);
  });

  it("nobody signed in, or a quota that does not take the call: the site's", async () => {
    const nobody = await site(() => "PASS");
    expect(await nobody.questionCheck.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(nobody.sites).toEqual([row("question", "anthropic", HAIKU)]);
    const none = await site(() => "PASS", { takes: false });
    expect(await none.questionCheck.check(QUESTION, { bill: none.bill })).toEqual({ outcome: "PASS" });
    expect([none.sites, none.person]).toEqual([[row("question", "anthropic", HAIKU)], []]);
  });

  it("before a try that passed: a reply whose text could not be read is the person's, as it was; one cut off, with no text to read, is the site's", async () => {
    const unread = await site((_call, nth) => (nth === 1 ? "NOT_JSON" : "PASS"));
    expect(await unread.questionCheck.check(QUESTION, { bill: unread.bill })).toEqual({ outcome: "PASS" });
    expect([unread.sites, unread.person.length]).toEqual([[], 2]);
    const cut = await site(({ gate }) => (gate === "anthropic" ? "HALTED" : gate === "deepinfra" ? "CUT_OFF" : "PASS"), { backups: ["deepinfra", "openai"] });
    expect(await cut.questionCheck.check(QUESTION, { bill: cut.bill })).toEqual({ outcome: "PASS" });
    expect(cut.sites).toEqual([row("question", "deepinfra", DEEPSEEK)]);
    expect(cut.person.map((send) => send.provider)).toEqual(["openai"]);
  });

  it("a vendor that declined to answer was paid too: the site's, once, and nothing starts", async () => {
    const one = await site(() => "DECLINED");
    expect(await one.questionCheck.check(QUESTION, { bill: one.bill })).toMatchObject({ outcome: "UNAVAILABLE" });
    expect([one.calls.length, one.sites, one.person]).toEqual([1, [row("question", "anthropic", HAIKU)], []]);
  });

  it("no AI could check it: each paid try of the first AI and of the backup is the site's, each at its own price", async () => {
    const one = await site(({ gate }) => (gate === "anthropic" ? "NOT_JSON" : "CUT_OFF"), { backups: ["deepinfra"] });
    expect(await one.questionCheck.check(QUESTION, { bill: one.bill })).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(one.sites).toEqual([row("question", "anthropic", HAIKU), row("question", "anthropic", HAIKU), row("question", "deepinfra", DEEPSEEK)]);
    expect(one.person).toEqual([]);
  });

  it("a call refused before it was sent costs nobody anything", async () => {
    for (const says of ["HALTED", "UNREACHED"] as const) {
      const one = await site(() => says, { backups: ["deepinfra"] });
      expect(await one.questionCheck.check(QUESTION, { bill: one.bill })).toMatchObject({ outcome: "UNAVAILABLE" });
      expect(one.calls.length).toBeGreaterThan(1);
      expect([one.sites, one.person]).toEqual([[], []]);
    }
  });

  it("a call the gate says it charged its most for, and an answer that named no counts, are the site's at that most", async () => {
    const booked = await site(({ gate }, nth) => (gate === "deepinfra" ? "PASS" : nth === 1 ? "BOOKED" : "HALTED"), { backups: ["deepinfra"] });
    expect(await booked.questionCheck.check(QUESTION, { bill: booked.bill })).toEqual({ outcome: "PASS" });
    expect(booked.sites).toEqual([row("question", "anthropic", HAIKU, most(booked.calls[0]!.body))]);
    expect(booked.person.map((send) => send.provider)).toEqual(["deepinfra"]);
    const backup = await site(({ gate }) => (gate === "deepinfra" ? "BOOKED" : "HALTED"), { backups: ["deepinfra"] });
    await backup.questionCheck.check(QUESTION, { bill: backup.bill });
    expect(backup.sites).toEqual([row("question", "deepinfra", DEEPSEEK, most(backup.calls[1]!.body))]);
    const uncounted = await site(() => "NO_COUNTS");
    expect(await uncounted.questionCheck.check(QUESTION, { bill: uncounted.bill })).toEqual({ outcome: "PASS" });
    expect([uncounted.sites, uncounted.person]).toEqual([[row("question", "anthropic", HAIKU, most(uncounted.calls[0]!.body))], []]);
  });

  it("an answer that comes after the person was told no AI could check it is the site's, once, when it comes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (const [late, gate, model] of [["anthropic", "anthropic", HAIKU], ["deepinfra", "deepinfra", DEEPSEEK]] as const) {
      const one = await site((call) => (call.gate === late ? "LATE" : "HALTED"), { backups: ["deepinfra"] });
      const answer = one.questionCheck.check(QUESTION, { bill: one.bill });
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(await answer).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
      expect(one.sites).toEqual([]);
      await one.lateAnswersCome();
      expect([one.sites, one.person]).toEqual([[row("question", gate, model)], []]);
    }
    const booked = await site(() => "LATE_BOOKED");
    const answer = booked.questionCheck.check(QUESTION, { bill: booked.bill });
    await vi.advanceTimersByTimeAsync(3_600_000);
    await answer;
    await booked.lateAnswersCome();
    expect(booked.sites).toEqual([row("question", "anthropic", HAIKU, most(booked.calls[0]!.body))]);
  });

  it("a backup whose reply cannot be read, in time or after the check gave up, was paid all the same: told once, at the most it can come to", async () => {
    const packet = framedQuestionLanguageCheck("Made up.", QUESTION, { code: "en", name: "English" });
    for (const late of [false, true]) {
      const told: FastCheckUsage[] = [];
      const controller = new AbortController();
      let come = (): void => undefined;
      let sent = "";
      const call = createChatCompletionsCheckGateCall({ ai: CHECK_BACKUP_AIS_CHOSEN[0]!, handSignalToFetch: false, fetch: async (_url, init) => {
        sent = String(init?.body);
        if (late) await new Promise<void>((resolve) => { come = resolve; });
        return new Response("not a reply");
      } });
      const answer = call({ packet, signal: controller.signal, paid: async (usage) => { told.push(usage); } }).catch((failure: unknown) => String(failure));
      if (late) controller.abort();
      await answer;
      expect(told).toHaveLength(late ? 0 : 1);
      come();
      await expect.poll(() => told).toEqual([{ ...most(sent), projected: true }]);
    }
  });

  it("a record that fails is said by its code and never closes the check: people go on asking", async () => {
    let down = true;
    const one = await site(() => "PASS", { recordFails: () => (down ? Object.assign(new Error("made up"), { code: "42501" }) : null) });
    for (let ask = 0; ask < 4; ask += 1) expect(await one.questionCheck.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(one.reports).toEqual(Array.from({ length: 4 }, () => ({ event: "api.question_check.spend_unrecorded", code: "QUESTION_CHECK_SPEND_RECORD_DOWN" })));
    down = false;
    await one.questionCheck.check(QUESTION);
    expect(one.sites).toHaveLength(1);
  });
});

describe("the check of the question's language, on a site with the gates", () => {
  const paid = row("language", "anthropic", HAIKU);
  it("counts on the person where the quota takes it, else on the site, once", async () => {
    const theirs = await site(() => "PASS");
    await theirs.language(theirs.bill);
    expect([theirs.sites, theirs.person.length]).toEqual([[], 1]);
    const ours = await site(() => "PASS", { takes: false });
    await ours.language(ours.bill);
    expect([ours.sites, ours.person]).toEqual([[paid], []]);
    const nobody = await site(() => "DECLINED");
    await nobody.language();
    expect(nobody.sites).toEqual([paid]);
  });

  it("a call refused before it was sent costs nothing; one the gate charged its most for is the site's at that most", async () => {
    for (const says of ["HALTED", "UNREACHED"] as const) {
      const one = await site(() => says);
      await one.language(one.bill);
      await one.language();
      expect([one.calls.length, one.sites, one.person]).toEqual([2, [], []]);
    }
    const booked = await site(() => "BOOKED");
    await booked.language(booked.bill);
    expect([booked.sites, booked.person]).toEqual([[row("language", "anthropic", HAIKU, most(booked.calls[0]!.body))], []]);
  });

  it("an answer that comes after the check was given up is the site's, once, when it comes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (const billed of [true, false]) {
      const one = await site(() => "LATE");
      const lock = one.language(billed ? one.bill : undefined);
      await vi.advanceTimersByTimeAsync(60_000);
      await lock;
      expect(one.sites).toEqual([]);
      await one.lateAnswersCome();
      expect([one.sites, one.person]).toEqual([[paid], []]);
    }
  });

  it("a record that fails is said by its code and never closes the check", async () => {
    const one = await site(() => "PASS", { recordFails: () => Object.assign(new Error("made up"), { code: "42501" }) });
    for (let ask = 0; ask < 4; ask += 1) await one.language();
    expect(one.calls).toHaveLength(4);
    expect(one.reports).toEqual(Array.from({ length: 4 }, () => ({ event: "api.question_language.spend_unrecorded", code: "42501" })));
  });
});

describe("the call that writes the questions, on a site with the gates", () => {
  it("is told what was paid and nothing else: a late answer's counts, the gate's most; never a call that was not sent", async () => {
    const told: FastCheckUsage[] = [];
    const press = async (says: Says) => {
      const one = await site(() => says);
      const controller = new AbortController();
      const send = askClarifyTransportFor({ kind: "PREVIEW", fetch: one.fetch })!(async (usage) => { told.push(usage); });
      const packet = framedQuestionLanguageCheck("Made up.", QUESTION, { code: "en", name: "English" });
      const answer = send({ packet, signal: controller.signal }).catch(() => undefined);
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      controller.abort();
      await answer;
      const before = told.length;
      await one.lateAnswersCome();
      return { before, body: one.calls[0]!.body };
    };
    await press("HALTED");
    await press("UNREACHED");
    expect(told).toEqual([]);
    const { body } = await press("BOOKED");
    expect(told).toEqual([{ ...most(body), projected: true, countOnly: true }]);
    expect(most(body).outputTokens).toBe(ASK_CLARIFY_MODEL_SETTINGS.maxOutputTokens);
    expect((await press("LATE")).before).toBe(1);
    expect(told.slice(1)).toEqual([{ ...VENDOR_COUNTS, projected: false, countOnly: true }]);
  });
});

describe("a count that cannot be written never stops what people asked for", () => {
  const MATERIAL: DigBriefMaterial = { question: QUESTION, language: "English", point: { kind: "WOULD_CHANGE", text: "The cost of the pier.", under: null },
    beside: { under: "MAIN_QUESTION", main_answer: "It depends on the cost.", paths: [], other_points: [] } };
  /** The clarifying questions and the dig's question over the real sender, with a site's book that refuses every write; each ask is another person's. */
  async function step(which: "CLARIFY" | "DIG", says: () => Says, book: () => string | null = () => "42501") {
    const one = await site(says);
    const lines: AskClarifyReportLine[] = [];
    const deps = { limits: { perHour: 9, perDay: 9 }, reserve: async () => undefined, record: async () => undefined, clock: () => new Date(),
      report: (line: AskClarifyReportLine) => { lines.push(line); }, recordSite: async () => {
        const refusal = book();
        if (refusal !== null) throw Object.assign(new Error("refused"), { code: refusal });
      } };
    const route = { kind: "PREVIEW", fetch: one.fetch } as const;
    const clarify = createAskClarify({ ...deps, transportFor: askClarifyTransportFor(route) });
    const dig = createDigBrief({ ...deps, transportFor: digBriefTransportFor(route) });
    const ask = async (nth: number): Promise<void> => {
      const answer = which === "CLARIFY" ? clarify.read(`person-${String(nth)}`, QUESTION, null, { tryRef: null }) : dig.read(`person-${String(nth)}`, MATERIAL, null, { tryRef: null });
      await vi.advanceTimersByTimeAsync(3_600_000);
      await answer;
      await one.lateAnswersCome();
    };
    return { ...one, lines, ask };
  }

  it.each([["CLARIFY", "BOOKED"], ["CLARIFY", "NO_COUNTS"], ["CLARIFY", "LATE"], ["DIG", "BOOKED"], ["DIG", "NO_COUNTS"], ["DIG", "LATE"]] as const)(
    "%s, a call that ended as %s: each failure is one line, and the next people's calls go", async (which, says) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const one = await step(which, () => says);
      for (const nth of [1, 2, 3, 4]) {
        const before = one.calls.length;
        await one.ask(nth);
        expect(one.calls.length).toBeGreaterThan(before);
      }
      expect(one.lines.filter((line) => line.event.endsWith(".charge_unrecorded"))).toHaveLength(one.calls.length);
      expect(one.lines.filter((line) => line.event.endsWith(".none") && line.code === "RECORD_DOWN")).toEqual([]);
    });

  it.each(["CLARIFY", "DIG"] as const)("%s: a cost of the site that was always written still stops the calls when it cannot be", async (which) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const one = await step(which, () => "PASS");
    await one.ask(1);
    const sent = one.calls.length;
    await one.ask(2);
    expect([sent > 0, one.calls.length]).toEqual([true, sent]);
  });

  it.each(["CLARIFY", "DIG"] as const)("%s: a count that is written does not start the stop's own count again", async (which) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let says: Says = "PASS";
    let refusal: string | null = "57014";
    const one = await step(which, () => says, () => refusal);
    // Two replies that could not be read, two costs that were always written, and neither can be; then a call that is only counted, and is.
    await one.ask(1);
    expect(one.calls).toHaveLength(2);
    [says, refusal] = ["BOOKED", null];
    await one.ask(2);
    [says, refusal] = ["PASS", "57014"];
    await one.ask(3);
    const sent = one.calls.length;
    await one.ask(4);
    expect(one.calls).toHaveLength(sent);
  });
});
