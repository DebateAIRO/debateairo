// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { PublicationRefusalStatement } from "../../packages/contract/src/index.js";
import { judgeParts } from "../../apps/api/src/publication-check/check.js";
import { PublicationStatement } from "../../apps/ui/components/PublicationControl.js";
import english from "../../apps/ui/messages/en/public.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/public.json" with { type: "json" };
import { createPartJudgeStub } from "../support/hs-s02-judge-stub.js";

/*
 * The older debate page's statement of reasons (PublicationStatement), for a refusal that names personal details: every sentence true
 * for every statement the publication check can send. Each pair of answers the judge can give on two parts (the question and the
 * arguments) is run through the check itself (judgeParts), and what the statement draws is held against what each answer really said,
 * in English and in Romanian.
 */

type Rule = 1 | 2 | "PERSONAL";
type JudgeAnswer = Readonly<{ verdict: "ALLOW" | "BLOCK" | "UNSURE"; rules: readonly Rule[]; possibly_illegal: boolean }>;
const ANSWERS: readonly JudgeAnswer[] = [
  { verdict: "ALLOW", rules: [], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1], possibly_illegal: true },
  { verdict: "BLOCK", rules: ["PERSONAL"], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1, "PERSONAL"], possibly_illegal: false },
  { verdict: "UNSURE", rules: [], possibly_illegal: false },
  { verdict: "UNSURE", rules: ["PERSONAL"], possibly_illegal: false },
  { verdict: "UNSURE", rules: [1, "PERSONAL"], possibly_illegal: false }
];
const PARTS = [["question", "QUESTION", "part.question"], ["arguments", "ARGUMENTS", "part.arguments"]] as const;
const P = "public.publication.contentCheck.";
const LOCALES = [["en", english as Record<string, string>, /refused/u], ["ro", romanian as Record<string, string>, /refuz/u]] as const;

const personalOf = (answer: JudgeAnswer) => answer.verdict !== "ALLOW" && answer.rules.includes("PERSONAL");
const contentOf = (answer: JudgeAnswer) => answer.verdict !== "ALLOW" && (answer.rules.length === 0 || answer.rules.some((rule) => rule !== "PERSONAL"));

type Drawn = Readonly<{ text: string; lines: readonly string[]; personal: readonly string[] | null; other: readonly string[] | null }>;

async function drawn(statement: PublicationRefusalStatement, catalog: Record<string, string>): Promise<Drawn> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PublicationStatement statement={statement} catalog={catalog} />));
  const list = (which: string) => {
    const found = host.querySelector(`[data-publication-parts="${which}"]`);
    return found === null ? null : [...found.children].map((item) => item.textContent ?? "");
  };
  const result = { text: host.textContent ?? "", lines: [...host.querySelectorAll("p")].map((line) => line.textContent ?? ""),
    personal: list("personal"), other: list("other") };
  await act(async () => root.unmount());
  host.remove();
  return result;
}

describe("the older page's statement, for every pair of answers the check can combine", () => {
  const pairs = ANSWERS.flatMap((question) => ANSWERS.map((args) => [question, args] as const))
    .filter(([question, args]) => question.verdict !== "ALLOW" || args.verdict !== "ALLOW");
  const cases = LOCALES.flatMap(([locale, catalog, refusedWord]) => pairs.map((pair) =>
    [locale, JSON.stringify(pair[0]), JSON.stringify(pair[1]), catalog, refusedWord, pair] as const));
  it.each(cases)("%s: question %s, arguments %s", async (_locale, _q, _a, catalog, refusedWord, pair) => {
    const answers = { QUESTION: pair[0], ARGUMENTS: pair[1] } as const;
    const judge = createPartJudgeStub(Object.fromEntries(PARTS.map(([field, kind]) =>
      [field, JSON.stringify({ ...answers[kind], parts: answers[kind].verdict === "ALLOW" ? [] : [field] })])));
    const judged = await judgeParts({ judge, deadlineMs: 5_000 }, PARTS.map(([, kind]) => ({ kind, text: kind === "QUESTION" ? "q" : "a" })));
    const result = judged.result as { outcome: string; statement?: PublicationRefusalStatement };
    const { text, lines, personal, other } = await drawn(result.statement!, catalog);
    const line = (key: string) => catalog[P + key]!;
    const label = (kind: string) => line(PARTS.find(([, part]) => part === kind)![2]);
    const anyBlock = Object.values(answers).some((answer) => answer.verdict === "BLOCK");
    const personalParts = PARTS.filter(([, kind]) => personalOf(answers[kind])).map(([, kind]) => kind);
    const contentParts = PARTS.filter(([, kind]) => contentOf(answers[kind])).map(([, kind]) => kind);

    // With no refusal anywhere, no sentence says anything was refused.
    if (!anyBlock) expect(text).not.toMatch(refusedWord);

    if (personalParts.length === 0) {
      // No personal details: the statement is the one it always was.
      expect(personal).toBeNull();
      expect(lines).not.toContain(line("groundPersonal"));
      expect(lines).toContain(line("partsIntro"));
      return;
    }
    // Personal details: exactly the parts that rule refused or doubted, under the outcome's own words, and the rule.
    expect(personal).toEqual(personalParts.map(label));
    expect(lines).toContain(line(anyBlock ? "personalPartsBlock" : "personalPartsUnsure"));
    expect(lines).not.toContain(line(anyBlock ? "personalPartsUnsure" : "personalPartsBlock"));
    expect(lines).toContain(line("groundPersonal"));
    expect(text).not.toMatch(/other people/u);

    // Content rules: every part named under them was refused or doubted under them; every such part that is not also a
    // personal-details part is named; "some of the parts above" only when one of them was; the Terms line only with them.
    for (const kind of PARTS.map(([, part]) => part)) if (other?.includes(label(kind))) expect(contentParts).toContain(kind);
    for (const kind of contentParts.filter((kind) => !personalParts.includes(kind))) expect(other).toContain(label(kind));
    const some = lines.includes(line("contentSomeBlock")) || lines.includes(line("contentSomeUnsure"));
    if (some) expect(contentParts.some((kind) => personalParts.includes(kind))).toBe(true);
    expect(other !== null || some).toBe(contentParts.length > 0);
    expect(lines.includes(line("groundTerms"))).toBe(contentParts.length > 0);
    if (other !== null) expect(lines).toContain(line(anyBlock ? "contentPartsBlock" : "contentPartsUnsure"));
    expect(lines).not.toContain(line("partsIntro"));
  });
});

describe("the words of the personal-details statement", () => {
  const keys = ["personalPartsBlock", "personalPartsUnsure", "contentPartsBlock", "contentPartsUnsure", "contentSomeBlock", "contentSomeUnsure", "groundPersonal"];
  it("says the rule as the check applies it: any private person, the reader included, with no Terms sentence", () => {
    const en = english as Record<string, string>;
    expect(en[P + "groundPersonal"]).toBe("The rule: a public debate must not contain details that could identify a private person, you included.");
    expect(en[P + "personalPartsBlock"]).toBe("Because of details that could identify a person, the check refused these parts, or could not confirm them:");
    expect(keys.map((key) => en[P + key]).join(" ")).not.toMatch(/other people|Terms|section/u);
  });
  it("has each line in Romanian, translated", () => {
    for (const key of keys) {
      expect((romanian as Record<string, string>)[P + key], key).toBeTypeOf("string");
      expect((romanian as Record<string, string>)[P + key], key).not.toBe((english as Record<string, string>)[P + key]);
    }
  });
});
