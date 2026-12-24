// tests/unit/cleaned-version-page.test.ts
// A cleaned version put into the copy that would go public (apps/api cleaned-version/page.ts). Every name and place is made up.
import { describe, expect, it } from "vitest";
import type { CleanPlace, CleanedVersion } from "../../packages/judgement/src/cleaned-version.js";
import { cleanInputPageOf, cleanedCopyOf, markOf, mayHoldADetail, shownChangesOf } from "../../apps/api/src/cleaned-version/page.js";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

const NAME = "Ilinca Vrabiescu";
const detail = { id: "d1", reason: "PRIVATE_PERSON" as const, role: "TENANT" as const, forms: [NAME] };
const base = publicReadsDebate();
function withClaims(texts: readonly string[], more: Partial<PublicDebate> = {}): PublicDebate {
  const debate = structuredClone(base) as PublicDebate;
  texts.forEach((text, at) => { debate.answer.nodes![at]!.claim = text; });
  return { ...debate, ...more };
}
const rewritten = (ref: string, pointer: string, before: string, after: string): CleanPlace =>
  ({ ref, pointer, kind: "ARGUMENTS", reason: "PRIVATE_PERSON", before, action: "REWRITTEN", after, changes: [] }) as unknown as CleanPlace;
const takenOut = (ref: string, pointer: string, before: string): CleanPlace =>
  ({ ref, pointer, kind: "ARGUMENTS", reason: "PRIVATE_PERSON", before, action: "TAKEN_OUT" }) as unknown as CleanPlace;
const version = (places: readonly CleanPlace[], over: Partial<CleanedVersion> = {}): CleanedVersion =>
  ({ outcome: "READY", places, droppedSources: [], details: [detail], calls: 3, ...over }) as unknown as CleanedVersion;

describe("the cleaned copy", () => {
  it("has the new words where the old ones stood, a point taken out keeps its place, and nothing else moves", () => {
    const debate = withClaims([`${NAME} runs the bakery at the corner.`, `${NAME} owes her brother money.`]);
    const cleaned = cleanedCopyOf(debate, version([rewritten("1", "/answer/nodes/0/claim", debate.answer.nodes![0]!.claim, "A baker runs the shop at the corner."),
      takenOut("2", "/answer/nodes/1/claim", debate.answer.nodes![1]!.claim)]))!;
    expect(cleaned.answer.nodes!.map((node) => node.claim)).toEqual(["A baker runs the shop at the corner.", "This sentence is taken out.", ...debate.answer.nodes!.slice(2).map((node) => node.claim)]);
    expect(JSON.stringify(cleaned)).not.toContain("Vrabiescu");
    const back = structuredClone(cleaned) as PublicDebate;
    back.answer.nodes![0]!.claim = debate.answer.nodes![0]!.claim;
    back.answer.nodes![1]!.claim = debate.answer.nodes![1]!.claim;
    expect(back).toEqual(debate);
    expect(debate.answer.nodes![0]!.claim).toContain(NAME);
  });

  it("in Romanian says so in Romanian, and in a language with no sentence of its own shows the sign of an omission", () => {
    const say = (language: string) => { const debate = withClaims([`${NAME} runs it.`], { language });
      return cleanedCopyOf(debate, version([takenOut("1", "/answer/nodes/0/claim", debate.answer.nodes![0]!.claim)]))!.answer.nodes![0]!.claim; };
    expect([say("ro"), say("de")]).toEqual(["Această propoziție este scoasă.", "[…]"]);
  });

  it("is no copy at all when a detail is left anywhere, in a text nobody named or in the letters of a link", () => {
    const debate = withClaims([`${NAME} runs it.`, `Everybody knows ${NAME}.`]);
    expect(cleanedCopyOf(debate, version([rewritten("1", "/answer/nodes/0/claim", debate.answer.nodes![0]!.claim, "A baker runs it.")]))).toBeNull();
    const linked = withClaims([`${NAME} runs it.`]);
    (linked.answer as { reversal_point: string }).reversal_point = "https://example.org/people/Ilinca%20Vrabiescu";
    expect(cleanedCopyOf(linked, version([rewritten("1", "/answer/nodes/0/claim", linked.answer.nodes![0]!.claim, "A baker runs it.")]))).toBeNull();
  });

  it("is no copy at all when a place is not there, a place is still open, or the version is not ready", () => {
    const debate = withClaims([`${NAME} runs it.`]);
    const good = rewritten("1", "/answer/nodes/0/claim", debate.answer.nodes![0]!.claim, "A baker runs it.");
    expect(cleanedCopyOf(debate, version([good]))).not.toBeNull();
    expect(cleanedCopyOf(debate, version([good, rewritten("2", "/answer/nodes/99/claim", "x", "y")]))).toBeNull();
    expect(cleanedCopyOf(debate, version([good, { ...good, ref: "2", pointer: "/answer/nodes/1/claim", action: "OPEN", why: "NO_USABLE_ANSWER" } as unknown as CleanPlace]))).toBeNull();
    for (const outcome of ["INCOMPLETE", "CANNOT", "NOTHING_TO_CHANGE", "FOR_THE_TEAM"] as const) expect(cleanedCopyOf(debate, version([good], { outcome }))).toBeNull();
    expect(cleanedCopyOf(debate, version([], { droppedSources: [{ ref: "s1", pointer: "/answer/nodes/0/sources/4" }] }))).toBeNull();
  });

  it("shows each change once, and marks places without a word of their text", () => {
    const debate = withClaims([`${NAME} runs it.`, `${NAME} runs it.`, `${NAME} sold it.`]);
    const made = version([0, 1].map((at) => rewritten(String(at), `/answer/nodes/${at}/claim`, debate.answer.nodes![at]!.claim, "A baker runs it."))
      .concat([takenOut("3", "/answer/nodes/2/claim", debate.answer.nodes![2]!.claim)]));
    const shown = shownChangesOf(debate, cleanedCopyOf(debate, made)!, made);
    expect(shown.changes.map(({ before, after }) => [before, after])).toEqual([[`${NAME} runs it.`, "A baker runs it."], [`${NAME} sold it.`, null]]);
    expect(JSON.stringify(markOf(made))).not.toMatch(/Vrabiescu|baker/u);
    expect(markOf(made).places).toHaveLength(3);
  });

  it("knows a text from outside the page that says a detail, or may", () => {
    const debate = withClaims([`${NAME} runs it.`]);
    expect(mayHoldADetail("What would Vrabiescu lose?", [detail], debate)).toBe(true);
    expect(mayHoldADetail("What would the town lose?", [detail], debate)).toBe(false);
    expect(cleanInputPageOf(debate).texts.length).toBeGreaterThan(5);
  });
});
