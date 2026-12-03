// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import { judgeParts } from "../../apps/api/src/publication-check/check.js";
import { V4PublishRefusal } from "../../apps/ui/components/v4/V4MakePublic.js";
import english from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { createPartJudgeStub } from "../support/hs-s02-judge-stub.js";

/*
 * The statement of reasons a refused "Make public" shows: every sentence true for every statement the publication check can send. Each
 * pair of answers the judge can give on two parts (the question and the arguments) is run through the check itself (judgeParts), and what
 * the page draws from the statement is held against what each answer really said: refused or doubted, under which rules, possibly illegal.
 */

type Rule = 1 | 2 | "PERSONAL";
type JudgeAnswer = Readonly<{ verdict: "ALLOW" | "BLOCK" | "UNSURE"; rules: readonly Rule[]; possibly_illegal: boolean }>;
const ANSWERS: readonly JudgeAnswer[] = [
  { verdict: "ALLOW", rules: [], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1], possibly_illegal: true },
  { verdict: "BLOCK", rules: [2], possibly_illegal: false },
  { verdict: "BLOCK", rules: ["PERSONAL"], possibly_illegal: false },
  { verdict: "BLOCK", rules: ["PERSONAL"], possibly_illegal: true },
  { verdict: "BLOCK", rules: [1, "PERSONAL"], possibly_illegal: false },
  { verdict: "UNSURE", rules: [], possibly_illegal: false },
  { verdict: "UNSURE", rules: [1], possibly_illegal: false },
  { verdict: "UNSURE", rules: ["PERSONAL"], possibly_illegal: false },
  { verdict: "UNSURE", rules: [1, "PERSONAL"], possibly_illegal: false }
];
const PARTS = [["question", "QUESTION", "the question"], ["arguments", "ARGUMENTS", "the arguments"]] as const;
const C = english as Record<string, string>;

const personalOf = (answer: JudgeAnswer) => answer.verdict !== "ALLOW" && answer.rules.includes("PERSONAL");
const contentOf = (answer: JudgeAnswer) => answer.verdict !== "ALLOW" && (answer.rules.length === 0 || answer.rules.some((rule) => rule !== "PERSONAL"));

async function drawn(statement: PublicationRefusalStatement): Promise<Map<string, string>> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<V4PublishRefusal statement={statement} privateNow catalog={C} />));
  const lines = new Map([...host.querySelectorAll<HTMLElement>("[data-refusal-line]")].map((line) => [line.dataset.refusalLine!, line.textContent ?? ""]));
  const all = host.textContent ?? "";
  await act(async () => root.unmount());
  host.remove();
  lines.set("*", all);
  return lines;
}

/** The parts a line names. */
const named = (text: string | undefined) => PARTS.filter(([, , words]) => text?.includes(words) === true).map(([, kind]) => kind);

describe("the statement of reasons, for every pair of answers the check can combine", () => {
  const pairs = ANSWERS.flatMap((question) => ANSWERS.map((args) => [question, args] as const))
    .filter(([question, args]) => question.verdict !== "ALLOW" || args.verdict !== "ALLOW");
  it.each(pairs.map((pair) => [JSON.stringify(pair[0]), JSON.stringify(pair[1]), pair] as const))("question %s, arguments %s", async (_q, _a, pair) => {
    const answers = { QUESTION: pair[0], ARGUMENTS: pair[1] } as const;
    const judge = createPartJudgeStub(Object.fromEntries(PARTS.map(([field, kind]) =>
      [field, JSON.stringify({ ...answers[kind], parts: answers[kind].verdict === "ALLOW" ? [] : [field] })])));
    const judged = await judgeParts({ judge, deadlineMs: 5_000 }, PARTS.map(([, kind]) => ({ kind, text: kind === "QUESTION" ? "q" : "a" })));
    const result = judged.result as { outcome: string; statement?: PublicationRefusalStatement };
    expect(["BLOCK", "UNSURE"]).toContain(result.outcome);
    const lines = await drawn(result.statement!);
    const all = Object.values(answers);
    const anyBlock = all.some((answer) => answer.verdict === "BLOCK");

    // One sentence for the whole outcome: a refusal when any answer refused, else a doubt.
    expect(lines.get("outcome")).toBe(C[`v4.makePublic.refused.outcome.${anyBlock ? "BLOCK" : "UNSURE"}`]);
    // With no refusal anywhere, no sentence says anything was refused.
    if (!anyBlock) for (const [key, text] of lines) if (key !== "*" && key !== "appeal" && key !== "onlyNow") expect(text, key).not.toMatch(/refused/u);

    // Personal details: exactly the parts the personal-details rule refused or doubted.
    const personal = PARTS.filter(([, kind]) => personalOf(answers[kind])).map(([, kind]) => kind);
    expect(named(lines.get("personal"))).toEqual(personal);
    expect(lines.has("groundPersonal")).toBe(personal.length > 0);

    // Content rules: every part named was refused or doubted under them; every such part that is not also a personal-details part is
    // named; "some of the parts above" only when one of them was.
    const content = PARTS.filter(([, kind]) => contentOf(answers[kind])).map(([, kind]) => kind);
    for (const kind of named(lines.get("content"))) expect(content).toContain(kind);
    for (const kind of content.filter((kind) => !personal.includes(kind))) expect(named(lines.get("content"))).toContain(kind);
    if (lines.has("contentSome")) expect(content.some((kind) => personal.includes(kind))).toBe(true);
    expect(lines.has("content") || lines.has("contentSome")).toBe(content.length > 0);
    expect(lines.has("groundTerms")).toBe(content.length > 0);

    // "May be illegal" only when an answer that refused said so.
    if (lines.has("groundIllegal")) expect(all.some((answer) => answer.verdict === "BLOCK" && answer.possibly_illegal)).toBe(true);

    // The rule is about any private person, the owner included; nothing says "found" (a doubt finds nothing).
    expect(lines.get("*")).not.toMatch(/other people|found/u);
    for (const key of ["automated", "onlyNow", "appeal"]) expect(lines.has(key), key).toBe(true);
  });
});

describe("the words of the statement", () => {
  it("each refusal line has its Romanian, with the same places to fill", () => {
    const ro = romanian as Record<string, string>;
    for (const [key, text] of Object.entries(C).filter(([key]) => key.startsWith("v4.makePublic."))) {
      expect(ro[key], key).toBeTypeOf("string");
      expect(ro[key]!.match(/\{\w+\}/gu) ?? [], key).toEqual(text.match(/\{\w+\}/gu) ?? []);
    }
  });

  it("the personal-details rule is said as the check applies it: any private person, the owner included", () => {
    expect(C["v4.makePublic.refused.groundPersonal"]).toBe("The rule: a public debate must not contain details that could identify a private person, you included.");
    expect(Object.entries(C).filter(([key]) => key.startsWith("v4.makePublic.")).map(([, text]) => text).join(" ")).not.toMatch(/other people/u);
  });
});
