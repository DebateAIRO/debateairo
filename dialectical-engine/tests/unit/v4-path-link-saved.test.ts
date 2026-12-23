import { describe, expect, it } from "vitest";
import { SavedQuestionDocSchema, savedQuestionDocFits, type SavedQuestionDoc } from "@debateai/contract";

import {
  pathPlanFromMenu, pathPlanReduce, pathPlanRows, pathPlanToStartPaths, type PathPlan, type PathPlanAction, type PlanPath
} from "../../apps/ui/lib/v4/pathPlan.js";
import { createSavedQuestionService } from "../../apps/api/src/saved-questions/service.js";
import { MemorySavedQuestionKeyStore, generateDek } from "../../packages/crypto/src/index.js";
import { boxOf } from "../../apps/ui/lib/v4/questionBox.js";
import { keptOfSaved, savedDocOf } from "../../apps/ui/lib/v4/savedQuestion.js";
import { startKeptOf, type V4StartKept } from "../../apps/ui/lib/v4/startKept.js";
import {
  FakeSavedQuestionStore, MemoryUserDekStore, SAVED_CRISIS, newSavedPerson, newStartStepKey, savedDocOf as accountDocOf, savedScopeOf, savedSigner
} from "../support/saved-questions.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION as Q, signedMenu } from "../support/v4-start-menu.js";

/*
 * Linked paths in a kept question, which a page of one release may write and a page of another read: what a linked path was made
 * of comes back whole through the account's copy and the tab's; a plan kept by a release that knew no linking reads here, a path
 * it combined shown as its points; and a plan with linked paths is, for such a release, a plan of combined paths. Texts are made up.
 */

const reduced = (plan: PathPlan, ...actions: PathPlanAction[]): PathPlan => actions.reduce((held, action) => pathPlanReduce(held, action).plan, plan);
const START = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
const linkedKey = (plan: PathPlan): string => pathPlanRows(plan).find((row) => row.kind === "LINKED")!.key;
const LINKED = reduced(START, { type: "LINK", key: "kp02", withKey: "kp04" });
const KEY = linkedKey(LINKED);
const WRITTEN = reduced(LINKED, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_WRITTEN", key: KEY, title: "Hard weeks", question: "How to get through the hardest weeks?", combineRef: "cmb.sig" });
const MINE = reduced(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, title: "My weeks", question: "Will my flat stay warm?" });
const MINE_OLD = reduced(MINE, { type: "LINK", key: "kp05", withKey: KEY });
const FAILED = reduced(LINKED, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_FAILED", key: KEY });
const PLANS = { "linked, no words": LINKED, "being written": reduced(LINKED, { type: "WRITE_JOINED", key: KEY }), "the AI's words": WRITTEN,
  "the person's words": MINE, "the person's words, out of date": MINE_OLD, "a writing that failed": FAILED } as const;

function docOf(plan: PathPlan): SavedQuestionDoc {
  const kept: V4StartKept = {
    v: 1, readLine: Q, box: boxOf(Q), sentGoal: { answers: [], matters: "" }, clarify: { source: "AI", questions: [{ text: "Until when?", answers: ["Up to 2030.", "Up to 2050."] }] }, check: { ref: "chk.sig" },
    menu: signedMenu(NUCLEAR_MENU), lists: [], lateLists: [], end: "READY", plan, width: plan.width, mode: "thorough", carryOn: true
  };
  return savedDocOf({ kept, reading: {
    check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU), lateLists: [], end: "READY", checkedLine: Q, readingLevel: "background",
    language: { code: "en", name: "English" }, seats: 4, listsAsked: true, listsFor: null
  } });
}
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("a linked path in a kept question", () => {
  it.each(Object.entries(PLANS))("%s: the account's copy passes the contract and gives back the same plan, Undo steps too", (_name, plan) => {
    const doc = docOf(plan);
    const read = SavedQuestionDocSchema.safeParse(wire(doc));
    expect(read.error?.issues).toBeUndefined();
    // The contract lets the page's part through as it is: nothing of a linked path is dropped on the way.
    expect(read.data).toEqual(wire(doc));
    expect(savedQuestionDocFits(doc)).toBe("FITS");
    const back = keptOfSaved(read.data!)!.plan;
    expect(back).toEqual(wire(plan));
    expect(pathPlanRows(back)).toEqual(pathPlanRows(plan));
    expect(pathPlanReduce(back, { type: "TAKE_APART", key: linkedKey(back) }).plan.paths).toEqual(START.paths);
  });

  it("the tab's own copy gives it back too", () => {
    const kept = keptOfSaved(wire(docOf(MINE_OLD)))!;
    expect(startKeptOf(wire(kept))?.plan).toEqual(wire(MINE_OLD));
  });
});

describe("the server that keeps the question", () => {
  const ANA = newSavedPerson();
  const KEY_OF_SERVER = newStartStepKey();
  const gate = { teamAdmits: true, consentGiven: async () => true, bindingOf: async () => ({ ownerScope: savedScopeOf(ANA), planKey: "premium" as const }) };
  const docWith = (plan: PathPlan) => accountDocOf(savedSigner(KEY_OF_SERVER, ANA), { plan: wire(plan) as never });
  const server = async () => {
    const users = new MemoryUserDekStore();
    await users.store(ANA.userId, generateDek());
    return createSavedQuestionService({ store: new FakeSavedQuestionStore(), keys: new MemorySavedQuestionKeyStore(users), key: KEY_OF_SERVER, report: () => undefined });
  };

  it.each(Object.entries(PLANS))("%s: kept and given back as the page sent it", async (_name, plan) => {
    const service = await server();
    const doc = docWith(plan);
    const { id } = await service.create(ANA, { doc }, gate);
    expect((await service.read(ANA, id, gate))!.doc).toEqual(doc);
  });

  it.each([
    ["the joined words the person wrote", reduced(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, title: "My weeks", question: SAVED_CRISIS })],
    ["a linked path the person had rewritten", reduced(START, { type: "REWRITE", key: "kp04", title: "Mine", question: SAVED_CRISIS }, { type: "LINK", key: "kp02", withKey: "kp04" })],
    ["the person's words while an AI writes in their place", reduced(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, title: "My weeks", question: SAVED_CRISIS },
      { type: "LINK", key: "kp05", withKey: KEY }, { type: "WRITE_JOINED", key: KEY })]
  ])("%s: words of someone in danger there are still seen, as everywhere they type", async (_name, plan) => {
    await expect((await server()).create(ANA, { doc: docWith(plan) }, gate)).rejects.toMatchObject({ name: "SavedQuestionRefused", code: "CRISIS_SUPPORT_OFFERED" });
  });
});

describe("a plan kept by a release that knew no linking", () => {
  const combined = reduced(START, { type: "SELECT", key: "kp02" }, { type: "SELECT", key: "kp04" }, { type: "COMBINE_SELECTED" });
  const key = combined.paths.find((path) => path.wording === "WRITING")!.key;
  const old = wire(reduced(combined, { type: "COMBINE_WRITTEN", key, title: "Hard weeks", question: "How to get through them?", combineRef: "cmb.old" }));

  it("reads as it is: a combined path shows its points as the linked paths, in date, under the words it has", () => {
    expect(JSON.stringify(old)).not.toMatch(/"linked"|"rows"/u);
    const row = pathPlanRows(old).find((one) => one.kind === "LINKED");
    expect(row).toMatchObject({ kind: "LINKED", key, words: { state: "WRITTEN", by: "AI", title: "Hard weeks", changed: null } });
    expect(row?.kind === "LINKED" && row.from.map((path) => path.title)).toEqual(["A calm winter week", "Using less power first"]);
    expect(pathPlanRows(old).filter((one) => one.n !== null)).toHaveLength(old.paths.length);
  });

  it("every action works on it, and a path the menu's AIs put together stays one path", () => {
    expect(pathPlanRows(old).find((row) => row.key === "kp03")).toMatchObject({ kind: "PATH" });
    const apart = reduced(old, { type: "TAKE_APART", key });
    expect(apart.paths.filter((path) => path.viewpoints.some((point) => point.key === "pt13" || point.key === "pt21"))).toHaveLength(2);
    const more = reduced(old, { type: "LINK", key: "kp01", withKey: key });
    expect(pathPlanRows(more).find((one) => one.key === key)).toMatchObject({ words: { state: "WRITTEN", title: "Hard weeks", changed: { kind: "LINKED", title: "Whole-system costs" } } });
    expect(pathPlanReduce(apart, { type: "UNDO" }).plan.paths).toEqual(old.paths);
  });
});

describe("a plan with linked paths, for a release that knows no linking", () => {
  /** The plan as such a release holds it: the members it does not know carried along unread, or gone if it built the path again. */
  const without = (plan: PathPlan): PathPlan => {
    const bare = ({ linked: _linked, ...path }: PlanPath): PlanPath => path;
    const { rows: _rows, ...rest } = plan;
    return { ...rest, paths: plan.paths.map(bare), more: plan.more.map(bare), undo: plan.undo.map((step) => ({ ...step, paths: step.paths.map(bare), more: step.more.map(bare) })) };
  };

  it.each(Object.entries(PLANS))("%s: every pick is there, and Start sends the same without the new members", (_name, plan) => {
    const older = without(plan);
    expect(pathPlanToStartPaths(older)).toEqual(pathPlanToStartPaths(plan));
    expect(older.paths.flatMap((path) => path.viewpoints.map((point) => point.key)).sort()).toEqual(START.paths.flatMap((path) => path.viewpoints.map((point) => point.key)).sort());
  });

  it("what that release changed is believed: the words it rewrote, and the points it moved", () => {
    const rewritten = reduced(without(WRITTEN), { type: "REWRITE", key: KEY, title: "Theirs", question: "Written there?" });
    const back: PathPlan = { ...rewritten, paths: rewritten.paths.map((path) => path.key === KEY ? { ...path, linked: WRITTEN.paths.find((one) => one.key === KEY)!.linked! } : path) };
    expect(pathPlanRows(back).find((row) => row.key === KEY)).toMatchObject({ words: { state: "WRITTEN", by: "PERSON", title: "Theirs", changed: null }, from: [{ key: "kp02" }, { key: "kp04" }] });
    const grown = reduced(back, { type: "MOVE_CHIP", chipKey: "pt22", toPathKey: KEY });
    const row = pathPlanRows(grown).find((one) => one.key === KEY);
    expect(row?.kind === "LINKED" && row.from.map((path) => path.title)).toEqual([START.paths[1]!.title, START.paths[3]!.title, "Unproven designs"]);
    expect(row?.kind === "LINKED" && row.words).toMatchObject({ by: "PERSON", title: "Theirs" });
  });

  it("a `linked` member that is not one is not believed, and nothing breaks", () => {
    for (const linked of [null, 5, {}, { from: 3, at: "kp02" }, { from: [null], at: "kp02" }, { from: [], at: "kp02", ai: 3, ownFor: [4] }]) {
      const broken = { ...WRITTEN, rows: 7, paths: WRITTEN.paths.map((path) => path.key === KEY ? { ...path, linked } : path) } as unknown as PathPlan;
      expect(pathPlanRows(broken).find((row) => row.key === KEY)).toMatchObject({ kind: "LINKED", words: { title: "Hard weeks" } });
    }
  });
});
