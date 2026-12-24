// tests/unit/cleaned-version-page.test.ts
// A cleaned version put into the copy that would go public (apps/api cleaned-version/page.ts). Every name and place is made up.
import { describe, expect, it } from "vitest";
import type { CleanPlace, CleanedVersion } from "../../packages/judgement/src/cleaned-version.js";
import { cleanInputPageOf, cleanedCopyOf, markOf, mayHoldADetail, shownChangesOf } from "../../apps/api/src/cleaned-version/page.js";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { briefSourceOfPublic, digBriefMaterialOf } from "../../apps/api/src/dig-brief-material.js";
import { openQuestionTextsOfPage } from "../../apps/api/src/open-question-picks.js";
import { extractCheckedText, packJudgeCalls } from "../../apps/api/src/publication-check/material.js";
import { admitPublicDig, publicDigResultsOf, textPiecesOf, type PublicDigAdmission } from "../../apps/api/src/public-tree.js";
import { buildPublicDebatePresentation } from "../../apps/ui/lib/publicDebatePresentation.js";
import { STORY_FIXTURE_ANSWER } from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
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

/*
 * The cards under the main question are named by number, and the author's own map counts their own answer's list while everything else counts
 * the page's: with one taken out, each number must still name the same objection in both.
 */
describe("an objection taken out of the page", () => {
  const OBJECTIONS = ["Fares pay for repairs.", "The driver on line 4 should be thrown under his own bus.", "Buses fill up at rush hour.", "Night trains would help more."] as const;
  const RUDE = OBJECTIONS[1];
  const withObjections = (objections: readonly string[]): PublicDebate => ({ ...base, answer: { ...base.answer, residual_objections: [...objections] } }) as PublicDebate;
  const without = (at: number, objections: readonly string[] = OBJECTIONS): PublicDebate =>
    cleanedCopyOf(withObjections(objections), version([takenOut("1", `/answer/residual_objections/${at}`, objections[at]!)], { details: [] }))!;
  const page = without(1);
  const cardsOn = (map: Readonly<{ open: readonly Readonly<{ id: string; text: string }>[] }>) => map.open.filter(({ id }) => id.startsWith("o:")).map(({ id, text }) => [id, text]);
  const digOn = (places: readonly string[], linkedCards = false): Promise<PublicDigAdmission> => admitPublicDig({ parent: { public_ref: page.public_ref, places: [...places], mode: "quick" }, free: false }, {
    readPublicDebate: async () => page, linkedCards, tree: { readDigParent: async () => ({ root_run_id: page.public_ref, parent_run_id: page.public_ref, level: 1, writing: false }),
      readCards: async () => ({ taken: new Map(), arriving: new Set<string>(), joined: new Map() }) } });

  it("leaves its number empty, so every other one keeps its own", () => {
    expect(page.answer.residual_objections).toEqual([OBJECTIONS[0], "", OBJECTIONS[2], OBJECTIONS[3]]);
    expect(JSON.stringify(page)).not.toContain(RUDE);
    // The same version of the same copy is the same page each time: the yes is for these very words.
    expect(without(1)).toEqual(page);
  });

  it("the author's map and the public page name every card left by the same number, and the page does not draw the one that went", () => {
    const own = cardsOn(buildV4Map({ runId: "r", answer: { ...STORY_FIXTURE_ANSWER, residual_objections: [...OBJECTIONS] }, story: null }));
    expect(own).toEqual(OBJECTIONS.map((text, at) => [`o:${at}`, text]));
    const { map } = publicMapOf(page);
    expect(cardsOn(map)).toEqual(own.filter(([, text]) => text !== RUDE));
    // The report's and the PDF's list of the objections still standing.
    expect(map.objections).toEqual([OBJECTIONS[0], OBJECTIONS[2], OBJECTIONS[3]]);
  });

  it("a dig on a card of the author's map digs that card, the last one too; the one that went is not there, alone or linked", async () => {
    for (const at of [0, 2, 3]) expect(await digOn([`o:${at}`])).toMatchObject({ kind: "ADMIT", positionRef: `added:o:${at}`, card: { place: `o:${at}`, text: OBJECTIONS[at] } });
    expect(await digOn(["o:1"])).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
    expect(await digOn(["o:3", "o:2"], true)).toMatchObject({ kind: "ADMIT", positionRef: "added:o:2", card: { place: "o:2", text: OBJECTIONS[2], linked: [{ place: "o:3", text: OBJECTIONS[3] }] } });
    expect(await digOn(["o:1", "o:2"], true)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  });

  it("once a dig took one, that card is the dug one and the rest are open, each at its number", () => {
    const { dug_cards, open_now } = publicDigResultsOf(page, [{ position_ref: "added:o:2", added_path: true, own_rewrite: true, result: "NARROWED", line: "A line.", summary: "A summary.", fate: "PARTLY_HELD",
      contributor: null, contributed_on: "2026-12-24", what_changed: [] } as unknown as Parameters<typeof publicDigResultsOf>[1][number]]);
    expect(dug_cards!.map(({ place }) => place)).toEqual(["o:2"]);
    expect(open_now!.flatMap((item) => (item.kind === "CARD" && item.place.startsWith("o:") ? [[item.place, item.text]] : []))).toEqual([["o:0", OBJECTIONS[0]], ["o:3", OBJECTIONS[3]]]);
  });

  it("nothing that reads the page's objections shows or sends an empty one", () => {
    expect([...openQuestionTextsOfPage(page)].filter(([id]) => id.startsWith("o-"))).toEqual([["o-0", OBJECTIONS[0]], ["o-2", OBJECTIONS[2]], ["o-3", OBJECTIONS[3]]]);
    const source = briefSourceOfPublic(page, null, new Date("2026-12-24T12:00:00.000Z"))!;
    expect(digBriefMaterialOf(source, "o:1", "English")).toBeNull();
    const brief = digBriefMaterialOf(source, "o:2", "English")!;
    expect(brief.point).toMatchObject({ kind: "OBJECTION", text: OBJECTIONS[2] });
    expect("other_points" in brief.beside && brief.beside.other_points.filter(({ kind }) => kind === "OBJECTION").map(({ text }) => text)).toEqual([OBJECTIONS[0], OBJECTIONS[3]]);
    // Staff's page lists no empty row, so nobody writes words into the place of a card that went.
    expect(textPiecesOf(page).filter(({ pointer }) => pointer.startsWith("/answer/residual_objections/")).map(({ pointer }) => pointer)).toEqual([0, 2, 3].map((at) => `/answer/residual_objections/${at}`));
    // The last check reads the page's own list, and no call of it is empty.
    expect(extractCheckedText(page).map(({ text }) => text)).toEqual(expect.arrayContaining([OBJECTIONS[0], OBJECTIONS[2], OBJECTIONS[3]]));
    expect(packJudgeCalls(extractCheckedText(page)).every(({ fields }) => fields.every(({ content }) => content.trim() !== ""))).toBe(true);
    const gone = without(0, [RUDE, OBJECTIONS[2]]), all = without(0, [RUDE]);
    expect(buildPublicDebatePresentation(gone).caveat).toBe(OBJECTIONS[2]);
    expect(buildPublicDebatePresentation(all).caveat).toBe(all.answer.reversal_point);
    expect(publicMapOf(all).map.objections).toEqual([]);
  });

  it("a point also raised, or a sentence of what a path changed, still goes away whole: nothing names those by number, and none is left empty", () => {
    const debate = structuredClone(base) as PublicDebate & { branches: NonNullable<PublicDebate["branches"]> };
    debate.branches.also_raised = ["One more point.", RUDE, "Another point."];
    debate.map_view = { positions: [], also_raised: ["One more point.", RUDE, "Another point."] };
    debate.branches.paths[0]!.outcome!.what_changed = ["The first change.", RUDE, "The last change."];
    const pointers = ["/branches/also_raised/1", "/map_view/also_raised/1", "/branches/paths/0/outcome/what_changed/1"];
    const cleaned = cleanedCopyOf(debate, version(pointers.map((pointer, at) => takenOut(String(at), pointer, RUDE)), { details: [] }))!;
    expect([cleaned.branches!.also_raised, cleaned.map_view!.also_raised, cleaned.branches!.paths[0]!.outcome!.what_changed])
      .toEqual([["One more point.", "Another point."], ["One more point.", "Another point."], ["The first change.", "The last change."]]);
  });
});
