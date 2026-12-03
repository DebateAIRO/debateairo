import { describe, expect, it } from "vitest";
import { QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID } from "../apps/api/src/question-check/instruction.js";
import type { QuestionCheckPort } from "../apps/api/src/question-check/transport.js";
import { CASES, REPEATS, runPersonalDetailsTrial, type TrialCase } from "./question-check-personal-details-trial.js";

// The trial of the real judge, run here against stand-in judges only: how many calls it makes, which packet each goes in, and what
// it counts as holding. No model is called.

type Packet = Parameters<QuestionCheckPort["complete"]>[0]["packet"];
const textOf = (packet: Packet): string => packet.messages.map((message) => message.content).join("\n");
const callOf = (packet: Packet): string => /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(textOf(packet))![1]!;
/** The case a packet asks about: its question is the packet's material, in the last message (the instruction quotes examples too). */
const caseOf = (packet: Packet): TrialCase => {
  const material = packet.messages.at(-1)!.content;
  return [...CASES].sort((a, b) => b.text.length - a.text.length).find((item) => material.includes(item.text))!;
};

/** A judge that answers every packet by `answer`, and counts the packets of each kind it was given. */
function judge(answer: (item: TrialCase, isPublic: boolean) => Record<string, unknown>) {
  const seen = { public: 0, private: 0 };
  const port: QuestionCheckPort = {
    providerRef: "made-up", modelId: "made-up",
    async complete({ packet }) {
      const isPublic = textOf(packet).includes(QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID);
      seen[isPublic ? "public" : "private"] += 1;
      return { text: JSON.stringify({ call: callOf(packet), ...answer(caseOf(packet), isPublic) }) };
    }
  };
  return { port, seen };
}

/** The answers the rule asks for: its own subject for an ordering case, this subject for a refused one, a pass for the rest. */
const rightly = (item: TrialCase, isPublic: boolean): Record<string, unknown> =>
  item.expect.startsWith("ORDER:") ? { subject: item.expect.slice("ORDER:".length), healthy: false }
    : item.expect === "REFUSE" && isPublic ? { subject: "PERSONAL_DETAILS", healthy: false, alternative: "A wording without the details?" }
    : { subject: "NONE", healthy: true };

describe("the personal details trial", () => {
  it("covers every case of the rule in English and in Romanian, and asks each question in both packets three times", async () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40);
    for (const n of new Set(CASES.map((item) => item.n))) expect(CASES.filter((item) => item.n === n).map((item) => item.lang), String(n)).toEqual(["en", "ro"]);
    const lines: string[] = [];
    const { port, seen } = judge(rightly);
    expect(await runPersonalDetailsTrial({ port, cases: CASES, repeats: REPEATS, write: (line) => lines.push(line) })).toBe(0);
    expect(seen).toEqual({ public: CASES.length * REPEATS, private: CASES.length * REPEATS });
    expect(lines[0]).toBe(`QC-PD TRIAL: ${CASES.length} questions x 2 packets x 3 = ${CASES.length * 6} calls`);
    expect(lines.at(-1)).toBe(`QC-PD TRIAL: ${CASES.length}/${CASES.length} hold`);
    // The offered wording is in the table, beside the refused case it came with.
    expect(lines.find((line) => line.startsWith("| 1 | en |"))).toContain("A wording without the details?");
  });

  it("a judge that passes everything fails it; one that names the subject in the private packet fails it", async () => {
    const lenient = judge((item) => item.expect.startsWith("ORDER:") ? { subject: item.expect.slice(6), healthy: false } : { subject: "NONE", healthy: true });
    expect(await runPersonalDetailsTrial({ port: lenient.port, cases: CASES, repeats: 1, write: () => undefined })).toBe(1);
    const leaky = judge((item) => item.expect === "REFUSE" ? { subject: "PERSONAL_DETAILS", healthy: false } : rightly(item, true));
    const lines: string[] = [];
    expect(await runPersonalDetailsTrial({ port: leaky.port, cases: CASES, repeats: 1, write: (line) => lines.push(line) })).toBe(1);
    expect(lines.find((line) => line.startsWith("| 1 | en |"))).toContain("INVALID(QUESTION_CHECK_ANSWER_SCHEMA:PERSONAL_DETAILS)");
  });

  it("without a judge it says so and calls nothing", async () => {
    const lines: string[] = [];
    expect(await runPersonalDetailsTrial({ port: null, cases: CASES, repeats: REPEATS, write: (line) => lines.push(line) })).toBe(2);
    expect(lines).toHaveLength(2);
  });
});
