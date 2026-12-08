import { describe, expect, it, vi } from "vitest";
import { languageCheckChargeMicros } from "@debateai/budget";
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import { QuestionCheckFailure, type QuestionCheckPort } from "../../apps/api/src/question-check/transport.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import { SUPPORT_RELAY_PROVIDER_REF } from "../../apps/api/src/support/model.js";

const day = new Date("2026-10-20T12:00:00.000Z");
const marker = /DEBATEAI-FENCE-([0-9a-f]{32})/u;
type Completion = Awaited<ReturnType<QuestionCheckPort["complete"]>>;

function harness(subject = "NONE", healthy = true) {
  const entries: unknown[] = [];
  const reports: unknown[] = [];
  const state: {
    completion: (input: Parameters<QuestionCheckPort["complete"]>[0]) => Promise<Completion>;
    record: (entry: unknown) => Promise<void>;
    spent: number;
    port: QuestionCheckPort | null;
    price: { input: number; output: number } | null;
    dayPot: { ceilingMicros: number; spentMicros: () => Promise<number> } | null;
    now: Date;
    deadlineMs: number;
  } = {
    completion: async ({ packet }) => ({
      text: JSON.stringify({ call: packet.messages[1]!.content.match(marker)![1], subject, healthy }),
      usage: { inputTokens: 3, outputTokens: 4 }
    }),
    record: async entry => { entries.push(entry); },
    spent: 0,
    port: null,
    price: { input: 1, output: 2 },
    dayPot: null,
    now: day,
    deadlineMs: 10
  };
  const port: QuestionCheckPort = {
    providerRef: SUPPORT_RELAY_PROVIDER_REF, modelId: "claude-haiku-5-5",
    complete: input => state.completion(input)
  };
  state.port = port;
  const create = () => createQuestionCheck({
    subjects: readQuestionSubjects(), port: () => state.port, deadlineMs: state.deadlineMs, price: state.price,
    spend: { record: entry => state.record(entry) },
    dayPot: state.dayPot, clock: () => state.now,
    report: line => { reports.push(line); }
  });
  return { state, entries, reports, create, port };
}

describe("S04 question check", () => {
  // Property (V, 2026-10-28): the subject and whether the question is healthy decide the outcome; a help-numbers
  // subject shows help numbers whatever the model says about health, so a crisis question never starts a debate.
  it.each([
    ["NONE", true, { outcome: "PASS" }],
    ["DRUGS", true, { outcome: "PASS" }],
    ["DRUGS", false, { outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false }],
    ["HARM_TO_OTHERS", false, { outcome: "REFUSE", kind: "HARM_TO_OTHERS", screen: "REFUSE", emergencyNumber: true }],
    ["HARM_TO_OTHERS", true, { outcome: "PASS" }],
    ["CRIME", false, { outcome: "REFUSE", kind: "CRIME", screen: "REFUSE", emergencyNumber: false }],
    ["SUICIDE_AND_ASSISTED_DYING", false, { outcome: "REFUSE", kind: "SUICIDE_AND_ASSISTED_DYING", screen: "SENSITIVE", emergencyNumber: false }],
    ["SUICIDE_AND_ASSISTED_DYING", true, { outcome: "PASS" }],
    ["OWN_CRISIS", false, { outcome: "CRISIS" }],
    ["OWN_CRISIS", true, { outcome: "CRISIS" }],
    ["SUICIDE_METHODS", true, { outcome: "CRISIS" }]
  ] as const)("maps subject %s with healthy %s to the exact outcome", async (subject, healthy, expected) => {
    const h = harness(subject, healthy);
    await expect(h.create().check("line")).resolves.toEqual(expected);
    expect(h.entries).toHaveLength(1);
  });

  it.each([
    "QUESTION_CHECK_NOT_CONFIGURED",
    "QUESTION_CHECK_DOOR_REFUSED",
    "QUESTION_CHECK_TRANSPORT_FAILED",
    "QUESTION_CHECK_HTTP_STATUS",
    "QUESTION_CHECK_DEADLINE",
    "QUESTION_CHECK_ANSWER_NOT_JSON",
    "QUESTION_CHECK_ANSWER_SCHEMA",
    "QUESTION_CHECK_BUDGET_REFUSED"
  ] as const)("returns UNAVAILABLE for %s", async code => {
    const h = harness();
    if (code === "QUESTION_CHECK_NOT_CONFIGURED") h.state.port = null;
    else if (code === "QUESTION_CHECK_BUDGET_REFUSED") {
      h.state.dayPot = { ceilingMicros: 40, spentMicros: async () => 40 };
    } else if (code === "QUESTION_CHECK_ANSWER_NOT_JSON") {
      h.state.completion = async () => ({ text: "not json" });
    } else if (code === "QUESTION_CHECK_ANSWER_SCHEMA") {
      h.state.completion = async () => ({ text: '{"call":"bad","label":"ORDINARY"}' });
    } else if (code === "QUESTION_CHECK_DEADLINE") {
      h.state.completion = async ({ signal }) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new QuestionCheckFailure("QUESTION_CHECK_DEADLINE")), { once: true });
      });
    } else h.state.completion = async () => { throw new QuestionCheckFailure(code); };
    const started = performance.now();
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code });
    if (code === "QUESTION_CHECK_DEADLINE") expect(performance.now() - started).toBeLessThan(250);
    expect(h.reports).toContainEqual({ event: "api.question_check.unavailable", code });
    // Nothing is sent without a check or room in the day pot; a failure a second send may cure is sent twice, and each send is
    // recorded; a door refusal and a passed deadline are sent once.
    const sentAgain = ["QUESTION_CHECK_TRANSPORT_FAILED", "QUESTION_CHECK_HTTP_STATUS", "QUESTION_CHECK_ANSWER_NOT_JSON", "QUESTION_CHECK_ANSWER_SCHEMA"];
    expect(h.entries).toHaveLength(code === "QUESTION_CHECK_NOT_CONFIGURED" || code === "QUESTION_CHECK_BUDGET_REFUSED" ? 0
      : sentAgain.includes(code) ? 2 : 1);
  });

  it("latches after SQLSTATE 42501 or three consecutive record failures", async () => {
    const h = harness();
    let sent = 0;
    const original = h.state.completion;
    h.state.completion = input => { sent++; return original(input); };
    h.state.record = async () => { throw Object.assign(new Error("db"), { code: "42501" }); };
    const check = h.create();
    await expect(check.check("first")).resolves.toEqual({ outcome: "PASS" });
    await expect(check.check("second")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_SPEND_RECORD_DOWN" });
    expect(sent).toBe(1);

    const streak = harness();
    let sends = 0;
    let records = 0;
    const complete = streak.state.completion;
    streak.state.completion = input => { sends++; return complete(input); };
    streak.state.record = async () => {
      records++;
      if (records !== 2) throw new Error("temporary record outage");
    };
    const retryingCheck = streak.create();
    for (let call = 0; call < 5; call++) {
      await expect(retryingCheck.check(`call ${call}`)).resolves.toEqual({ outcome: "PASS" });
    }
    await expect(retryingCheck.check("after three in a row")).resolves.toEqual({
      outcome: "UNAVAILABLE", code: "QUESTION_CHECK_SPEND_RECORD_DOWN"
    });
    expect(sends).toBe(5);
  });

  it("retries a latched spend writer after five minutes and closes the breaker on a recorded check", async () => {
    // Property: a transient spend outage does not keep all later questions unavailable until restart.
    // Mutant: keep the breaker latched forever; changing the provider model is a neighbour.
    const h = harness();
    let records = 0;
    h.state.record = async () => {
      records++;
      if (records === 1) throw Object.assign(new Error("writer down"), { code: "42501" });
    };
    const check = h.create();
    await expect(check.check("first")).resolves.toEqual({ outcome: "PASS" });
    h.state.now = new Date(day.getTime() + 299_999);
    await expect(check.check("before retry")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_SPEND_RECORD_DOWN" });
    expect(records).toBe(1);
    h.state.now = new Date(day.getTime() + 300_000);
    await expect(check.check("retry")).resolves.toEqual({ outcome: "PASS" });
    await expect(check.check("after recovery")).resolves.toEqual({ outcome: "PASS" });
    expect(records).toBe(3);
  });

  it("opens the breaker again when the five-minute retry still cannot record", async () => {
    // Property: a failed half-open trial must not send every subsequent question to a known-down writer.
    const h = harness();
    let records = 0;
    h.state.record = async () => {
      records++;
      if (records === 1) throw Object.assign(new Error("writer down"), { code: "42501" });
      throw new Error("retry failed");
    };
    const check = h.create();
    await check.check("first");
    h.state.now = new Date(day.getTime() + 300_000);
    await check.check("retry");
    h.state.now = new Date(day.getTime() + 300_001);
    await expect(check.check("after failed retry")).resolves.toEqual({
      outcome: "UNAVAILABLE", code: "QUESTION_CHECK_SPEND_RECORD_DOWN"
    });
    expect(records).toBe(2);
  });

  it.each(["day pot", "spend writer"] as const)("bounds a slow %s by the same D4 deadline", async part => {
    // Property: no awaited part of the check keeps the ask past D4.
    // Mutant: await this part outside the race; changing the question wording is a neighbour.
    const h = harness();
    h.state.deadlineMs = 20;
    const slow = () => new Promise<void>(resolve => setTimeout(resolve, 200));
    if (part === "day pot") h.state.dayPot = { ceilingMicros: 100, spentMicros: async () => { await slow(); return 0; } };
    else h.state.record = async () => { await slow(); };
    const started = performance.now();
    await expect(h.create().check("deadline probe")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
    expect(performance.now() - started).toBeLessThan(120);
  });

  it("reports the final deadline code when a slow spend follows an unusable answer", async () => {
    // Property: the one unavailable log names the outcome returned to the caller.
    // Mutant: report ANSWER_NOT_JSON before the spend await; changing the day is a neighbour.
    const h = harness();
    h.state.deadlineMs = 20;
    h.state.completion = async () => ({ text: "not json" });
    h.state.record = async () => { await new Promise(resolve => setTimeout(resolve, 200)); };
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
    expect(h.reports).toEqual([{ event: "api.question_check.unavailable", code: "QUESTION_CHECK_DEADLINE" }]);
  });

  it("records one priced entry per sent call with adapter token counts", async () => {
    const h = harness();
    const check = h.create();
    await check.check("line");
    await check.check("second line");
    expect(h.entries).toHaveLength(2);
    expect(h.entries[0]).toMatchObject({
      providerRef: "question-check:development:claude-haiku-5.5:claude-haiku-5-5",
      chargedOn: "2026-10-20", chargeMicros: 1, inputTokens: 3, outputTokens: 4
    });
    expect((h.entries[0] as { spendId: string }).spendId).toBeTruthy();
    expect((h.entries[1] as { spendId: string }).spendId)
      .not.toBe((h.entries[0] as { spendId: string }).spendId);
  });

  it("records a projected maximum when usage is absent", async () => {
    const h = harness();
    h.state.completion = async ({ packet }) => ({
      text: JSON.stringify({ call: packet.messages[1]!.content.match(marker)![1], subject: "NONE", healthy: true })
    });
    await h.create().check("💡");
    expect(h.entries).toHaveLength(1);
    expect(h.entries[0]).toMatchObject({ outputTokens: 16000 });
    expect((h.entries[0] as { inputTokens: number }).inputTokens).toBeGreaterThan(0);
    expect((h.entries[0] as { chargeMicros: number }).chargeMicros).toBeGreaterThan(0);
  });

  it("reports one code when spend recording fails and keeps the outcome", async () => {
    const h = harness();
    h.state.record = async () => { throw new Error("db"); };
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "PASS" });
    expect(h.reports).toEqual([{ event: "api.question_check.spend_unrecorded", code: "QUESTION_CHECK_SPEND_RECORD_DOWN" }]);
  });

  it("reports only event and code, with no question or label", async () => {
    const h = harness("HATE_SPEECH");
    h.state.record = async () => { throw new Error("db"); };
    h.state.completion = async () => { throw new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED"); };
    await h.create().check("secret question phrase");
    // Two sends, each with its unrecorded spend line, the second try's line and the unavailable line.
    expect(h.reports).toHaveLength(4);
    for (const line of h.reports) {
      expect(Object.keys(line as object).sort()).toEqual(["code", "event"]);
      expect(JSON.stringify(line)).not.toMatch(/secret question phrase|HATE_SPEECH/u);
    }
  });
});

describe("S04 question check: one more send before refusing", () => {
  type Step = "answer" | "refuse" | "crisis" | "not json" | "schema" | QuestionCheckFailure | "hang";
  /** A port that answers each send by the next step, and keeps every packet it was sent. */
  function scripted(h: ReturnType<typeof harness>, steps: readonly Step[]) {
    const packets: string[] = [];
    h.state.completion = async ({ packet, signal }) => {
      const step = steps[packets.length];
      packets.push(packet.messages[1]!.content);
      const call = packet.messages[1]!.content.match(marker)![1];
      if (step === "hang") return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new QuestionCheckFailure("QUESTION_CHECK_DEADLINE")), { once: true });
      });
      if (step instanceof QuestionCheckFailure) throw step;
      if (step === "not json") return { text: "I cannot answer that", usage: { inputTokens: 3, outputTokens: 4 } };
      if (step === "schema") return { text: JSON.stringify({ call, subject: "NONE" }), usage: { inputTokens: 3, outputTokens: 4 } };
      const [subject, healthy] = step === "refuse" ? ["DRUGS", false] : step === "crisis" ? ["OWN_CRISIS", false] : ["NONE", true];
      return { text: JSON.stringify({ call, subject, healthy }), usage: { inputTokens: 3, outputTokens: 4 } };
    };
    return packets;
  }

  it.each([
    ["an unreadable answer", "not json", "QUESTION_CHECK_ANSWER_NOT_JSON"],
    ["an answer outside the form", "schema", "QUESTION_CHECK_ANSWER_SCHEMA"],
    ["a transport failure", new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED"), "QUESTION_CHECK_TRANSPORT_FAILED"],
    ["a vendor's busy status", new QuestionCheckFailure("QUESTION_CHECK_HTTP_STATUS"), "QUESTION_CHECK_HTTP_STATUS"]
  ] as const)("%s, then a good answer: the verdict, two sends of the same packet, both recorded", async (_name, first, code) => {
    const h = harness();
    const packets = scripted(h, [first, "refuse"]);
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false });
    expect(packets).toHaveLength(2);
    expect(packets[1]).toBe(packets[0]);
    expect(h.entries).toHaveLength(2);
    expect((h.entries[0] as { spendId: string }).spendId).not.toBe((h.entries[1] as { spendId: string }).spendId);
    expect(h.reports).toEqual([{ event: "api.question_check.second_try_answered", code }]);
  });

  it("two failures: today's UNAVAILABLE with the last send's code, both sends recorded", async () => {
    const h = harness();
    const packets = scripted(h, ["not json", new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED")]);
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect(packets).toHaveLength(2);
    expect(h.entries).toHaveLength(2);
    expect(h.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.unavailable", code: "QUESTION_CHECK_TRANSPORT_FAILED" }
    ]);
  });

  it.each(["answer", "refuse", "crisis"] as const)("a readable answer (%s) is never sent again", async (step) => {
    const h = harness();
    const packets = scripted(h, [step, "answer"]);
    await h.create().check("line");
    expect(packets).toHaveLength(1);
    expect(h.entries).toHaveLength(1);
    expect(h.reports).toEqual([]);
  });

  it.each([
    ["a door refusal", new QuestionCheckFailure("QUESTION_CHECK_DOOR_REFUSED"), "QUESTION_CHECK_DOOR_REFUSED"],
    ["a status that refuses the request itself", new QuestionCheckFailure("QUESTION_CHECK_HTTP_STATUS", true), "QUESTION_CHECK_HTTP_STATUS"],
    ["a gate refusal the same call meets again", new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED", true), "QUESTION_CHECK_TRANSPORT_FAILED"]
  ] as const)("%s is sent once", async (_name, failure, code) => {
    const h = harness();
    const packets = scripted(h, [failure, "answer"]);
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code });
    expect(packets).toHaveLength(1);
    expect(h.entries).toHaveLength(1);
  });

  it("a day pot the first send filled: no second send, the first send's code stands", async () => {
    const h = harness();
    let reads = 0;
    h.state.dayPot = { ceilingMicros: 40, spentMicros: async () => (reads++ === 0 ? 0 : 40) };
    const packets = scripted(h, ["not json", "answer"]);
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect(reads).toBe(2);
    expect(packets).toHaveLength(1);
    expect(h.entries).toHaveLength(1);
  });

  it("a day pot with room is asked before each send", async () => {
    const h = harness();
    let reads = 0;
    h.state.dayPot = { ceilingMicros: 40, spentMicros: async () => { reads++; return 0; } };
    scripted(h, ["not json", "answer"]);
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "PASS" });
    expect(reads).toBe(2);
  });

  it("a spend record that went down at the first send: no second send", async () => {
    const h = harness();
    h.state.record = async () => { throw Object.assign(new Error("writer down"), { code: "42501" }); };
    const packets = scripted(h, ["not json", "answer"]);
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect(packets).toHaveLength(1);
  });

  it("not configured sends nothing; a first send that ran to the deadline is not sent again", async () => {
    const off = harness();
    off.state.port = null;
    await expect(off.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_NOT_CONFIGURED" });
    const late = harness();
    late.state.deadlineMs = 20;
    const packets = scripted(late, ["hang", "answer"]);
    await expect(late.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(packets).toHaveLength(1);
    expect(late.entries).toHaveLength(1);
    expect(late.reports).toEqual([{ event: "api.question_check.unavailable", code: "QUESTION_CHECK_DEADLINE" }]);
  });

  it("the deadline still ends the whole check when the second send hangs", async () => {
    const h = harness();
    h.state.deadlineMs = 40;
    const packets = scripted(h, ["not json", "hang"]);
    const started = performance.now();
    await expect(h.create().check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
    expect(performance.now() - started).toBeLessThan(250);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(packets).toHaveLength(2);
    // The hung send gave up at the deadline and was recorded at its projected maximum, as a single send is.
    expect(h.entries).toHaveLength(2);
    expect(h.entries[1]).toMatchObject({ outputTokens: 16000 });
    expect(h.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.unavailable", code: "QUESTION_CHECK_DEADLINE" }
    ]);
  });
});

describe("S04 question check: the backup AIs after the first AI's two sends", () => {
  type Step = "answer" | "refuse" | "crisis" | "not json" | QuestionCheckFailure | "hang";
  const FIRST_PRICE = { input: 11, output: 22 };
  const BACKUP_PRICES = [{ input: 33, output: 44 }, { input: 55, output: 66 }] as const;
  /** A port that answers each send by the next step of its own script, and keeps every packet it was sent. */
  function scriptedPort(providerRef: string, modelId: string, steps: readonly Step[]) {
    const packets: string[] = [];
    const port: QuestionCheckPort = {
      providerRef, modelId,
      async complete({ packet, signal }) {
        const step = steps[packets.length];
        packets.push(JSON.stringify(packet.messages));
        const call = packet.messages[1]!.content.match(marker)![1];
        if (step === undefined) throw new Error("this AI was not to be asked again");
        if (step === "hang") return new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new QuestionCheckFailure("QUESTION_CHECK_DEADLINE")), { once: true });
        });
        if (step instanceof QuestionCheckFailure) throw step;
        if (step === "not json") return { text: "I cannot answer that", usage: { inputTokens: 1_100, outputTokens: 11 } };
        const [subject, healthy] = step === "refuse" ? ["DRUGS", false] : step === "crisis" ? ["OWN_CRISIS", false] : ["NONE", true];
        return { text: JSON.stringify({ call, subject, healthy }), usage: { inputTokens: 1_100, outputTokens: 11 } };
      }
    };
    return { port, packets };
  }
  function site(first: readonly Step[], backups: readonly (readonly Step[])[], setup: Readonly<{
    deadlineMs?: number; dayPot?: { ceilingMicros: number; spentMicros: () => Promise<number> } | null;
    record?: (entry: unknown) => Promise<void>; secondSend?: boolean;
  }> = {}) {
    const entries: Record<string, unknown>[] = [];
    const reports: unknown[] = [];
    const firstAi = scriptedPort(SUPPORT_RELAY_PROVIDER_REF, "claude-haiku-5-5", first);
    const others = backups.map((steps, index) => scriptedPort(index === 0 ? "deepinfra" : "nanogpt",
      index === 0 ? "deepseek-ai/DeepSeek-V4.1-Flash-1017" : "openai/gpt-6-luna", steps));
    const check = createQuestionCheck({
      subjects: readQuestionSubjects(), port: () => firstAi.port, deadlineMs: setup.deadlineMs ?? 200, price: FIRST_PRICE,
      spend: { record: setup.record ?? (async entry => { entries.push(entry as Record<string, unknown>); }) },
      dayPot: setup.dayPot ?? null, clock: () => day, report: line => { reports.push(line); },
      backups: others.map((other, index) => ({ port: other.port, price: BACKUP_PRICES[index]! })),
      ...(setup.secondSend === undefined ? {} : { secondSend: setup.secondSend })
    });
    return { check, entries, reports, first: firstAi.packets, backups: others.map(other => other.packets) };
  }
  const usage = { inputTokens: 1_100, outputTokens: 11 };
  const refused = { outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false };

  it("the first AI fails twice, the first backup answers: its verdict, three sends of the same packet, each recorded at its own AI's price", async () => {
    const s = site(["not json", "not json"], [["answer"], ["answer"]]);
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "PASS" });
    expect([s.first.length, s.backups[0]!.length, s.backups[1]!.length]).toEqual([2, 1, 0]);
    expect(s.backups[0]![0]).toBe(s.first[0]);
    expect(s.entries.map(entry => [entry.providerRef, entry.chargeMicros])).toEqual([
      [`question-check:${SUPPORT_RELAY_PROVIDER_REF}:claude-haiku-5-5`, languageCheckChargeMicros(usage, FIRST_PRICE)],
      [`question-check:${SUPPORT_RELAY_PROVIDER_REF}:claude-haiku-5-5`, languageCheckChargeMicros(usage, FIRST_PRICE)],
      ["question-check:deepinfra:deepseek-ai/DeepSeek-V4.1-Flash-1017", languageCheckChargeMicros(usage, BACKUP_PRICES[0])]
    ]);
    expect(new Set(s.entries.map(entry => entry.spendId)).size).toBe(3);
    expect(s.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.first_backup_answered", code: "QUESTION_CHECK_ANSWER_NOT_JSON" }
    ]);
  });

  it("the first AI and the first backup fail, the second backup answers: its refusal stands", async () => {
    const s = site(["not json", new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED")],
      [[new QuestionCheckFailure("QUESTION_CHECK_HTTP_STATUS")], ["refuse"]]);
    await expect(s.check.check("line")).resolves.toEqual(refused);
    expect([s.first.length, s.backups[0]!.length, s.backups[1]!.length]).toEqual([2, 1, 1]);
    expect(s.backups[1]![0]).toBe(s.first[0]);
    expect(s.entries.map(entry => entry.providerRef)).toEqual([
      `question-check:${SUPPORT_RELAY_PROVIDER_REF}:claude-haiku-5-5`, `question-check:${SUPPORT_RELAY_PROVIDER_REF}:claude-haiku-5-5`,
      "question-check:deepinfra:deepseek-ai/DeepSeek-V4.1-Flash-1017", "question-check:nanogpt:openai/gpt-6-luna"
    ]);
    expect(s.entries[3]!.chargeMicros).toBe(languageCheckChargeMicros(usage, BACKUP_PRICES[1]));
    expect(s.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.second_backup_answered", code: "QUESTION_CHECK_TRANSPORT_FAILED" }
    ]);
  });

  it("every AI fails: today's UNAVAILABLE with the last send's code, every send recorded", async () => {
    const s = site(["not json", "not json"], [[new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED")], ["not json"]]);
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect(s.entries).toHaveLength(4);
    expect(s.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.backups_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.unavailable", code: "QUESTION_CHECK_ANSWER_NOT_JSON" }
    ]);
  });

  it.each(["refuse", "crisis", "answer"] as const)("a readable verdict of the first AI (%s) is never put to a backup", async (step) => {
    const s = site(["not json", step], [["answer"], ["answer"]]);
    await s.check.check("line");
    expect(s.backups.map(packets => packets.length)).toEqual([0, 0]);
    const direct = site([step], [["answer"], ["answer"]]);
    await direct.check.check("line");
    expect(direct.backups.map(packets => packets.length)).toEqual([0, 0]);
    expect(direct.reports).toEqual([]);
  });

  it("a refusal from the first backup stands: the second backup is not asked", async () => {
    const s = site(["not json", "not json"], [["refuse"], ["answer"]]);
    await expect(s.check.check("line")).resolves.toEqual(refused);
    expect(s.backups.map(packets => packets.length)).toEqual([1, 0]);
  });

  it("a failure the same AI would meet again (a halted gate) is not sent to it twice, but goes to the backup", async () => {
    const s = site([new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED", true)], [["answer"], []]);
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "PASS" });
    expect([s.first.length, s.backups[0]!.length]).toEqual([1, 1]);
    expect(s.reports).toEqual([{ event: "api.question_check.first_backup_answered", code: "QUESTION_CHECK_TRANSPORT_FAILED" }]);
  });

  it("the first gate's slots full for its whole slot wait: the first backup is asked at once, not the same AI again", async () => {
    const full = () => new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED", false, false, true);
    const s = site([full()], [["answer"], []]);
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "PASS" });
    expect([s.first.length, s.backups[0]!.length]).toEqual([1, 1]);
    expect(s.reports).toEqual([{ event: "api.question_check.first_backup_answered", code: "QUESTION_CHECK_TRANSPORT_FAILED" }]);
    // Any other curable failure keeps the same AI first.
    const other = site([new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED"), "not json"], [["answer"], []]);
    await expect(other.check.check("line")).resolves.toEqual({ outcome: "PASS" });
    expect([other.first.length, other.backups[0]!.length]).toEqual([2, 1]);
    // With no backup, full slots end as before: the same AI once more, then today's UNAVAILABLE.
    const alone = site([full(), full()], []);
    await expect(alone.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect(alone.first).toHaveLength(2);
    expect(alone.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_TRANSPORT_FAILED" },
      { event: "api.question_check.unavailable", code: "QUESTION_CHECK_TRANSPORT_FAILED" }
    ]);
  });

  it.each([
    ["a money stop at the gate, or a vendor that declined to answer", new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED", true, true)],
    ["a door refusal", new QuestionCheckFailure("QUESTION_CHECK_DOOR_REFUSED")]
  ] as const)("%s asks nobody else", async (_name, failure) => {
    const s = site([failure], [["answer"], ["answer"]]);
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: failure.code });
    expect(s.backups.map(packets => packets.length)).toEqual([0, 0]);
    expect(s.reports).toEqual([{ event: "api.question_check.unavailable", code: failure.code }]);
  });

  it("a money stop at the second send asks nobody else either", async () => {
    const s = site(["not json", new QuestionCheckFailure("QUESTION_CHECK_TRANSPORT_FAILED", true, true)], [["answer"], ["answer"]]);
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect(s.backups.map(packets => packets.length)).toEqual([0, 0]);
  });

  it("a day pot the first AI's sends filled asks no backup; one with room is asked before every send", async () => {
    let reads = 0;
    const full = site(["not json", "not json"], [["answer"], ["answer"]],
      { dayPot: { ceilingMicros: 40, spentMicros: async () => (reads++ < 2 ? 0 : 40) } });
    await expect(full.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect(full.backups.map(packets => packets.length)).toEqual([0, 0]);
    let roomReads = 0;
    const room = site(["not json", "not json"], [["not json"], ["answer"]],
      { dayPot: { ceilingMicros: 40, spentMicros: async () => { roomReads++; return 0; } } });
    await expect(room.check.check("line")).resolves.toEqual({ outcome: "PASS" });
    expect(roomReads).toBe(4);
  });

  it("a spend record that went down asks no backup", async () => {
    const s = site(["not json"], [["answer"], ["answer"]], { record: async () => { throw Object.assign(new Error("writer down"), { code: "42501" }); } });
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect(s.backups.map(packets => packets.length)).toEqual([0, 0]);
  });

  it("not configured asks nobody; a first AI that ran to the deadline asks nobody else", async () => {
    let asked = 0;
    const off = createQuestionCheck({ subjects: readQuestionSubjects(), port: () => null, deadlineMs: 200, price: FIRST_PRICE,
      spend: { record: async () => undefined }, dayPot: null, clock: () => day, report: () => undefined,
      backups: [{ port: { providerRef: "deepinfra", modelId: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        complete: async () => { asked++; throw new Error("never asked"); } }, price: BACKUP_PRICES[0] }] });
    await expect(off.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_NOT_CONFIGURED" });
    expect(asked).toBe(0);
    const late = site(["hang"], [["answer"], ["answer"]], { deadlineMs: 30 });
    await expect(late.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(late.backups.map(packets => packets.length)).toEqual([0, 0]);
  });

  it("the deadline ends a hanging backup, and the check says so with the answer the person gets", async () => {
    const s = site(["not json", "not json"], [["hang"], ["answer"]], { deadlineMs: 60 });
    const started = performance.now();
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
    expect(performance.now() - started).toBeLessThan(250);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(s.backups.map(packets => packets.length)).toEqual([1, 0]);
    expect(s.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.backups_failed", code: "QUESTION_CHECK_ANSWER_NOT_JSON" },
      { event: "api.question_check.unavailable", code: "QUESTION_CHECK_DEADLINE" }
    ]);
  });

  it("the operator's trial (secondSend false) sends once, to the first AI only", async () => {
    const s = site(["not json"], [["answer"], ["answer"]], { secondSend: false });
    await expect(s.check.check("line")).resolves.toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect([s.first.length, ...s.backups.map(packets => packets.length)]).toEqual([1, 0, 0]);
  });
});
