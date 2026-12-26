import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { digsTheDraft, privateDigWaits, privatePlaceOf, withPrivateChoice } from "../../apps/ui/lib/v4/digPrivate.js";
import { addDig, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { addressPicksOf, draftsTogether } from "../../apps/ui/lib/v4/questionAddress.js";
import type { DigTarget, V4DigDraft, V4DigPick, V4OpenQuestion, V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * The choice "Keep this dig private" and the ticked cards it is for, as pure rules: when the choice goes on with the cards after a change, and
 * which dig is theirs. The page itself: tests/render/v4-private-choice-kept.test.tsx.
 */
const PATH = { id: "b2" } as V4Path;
const question = (id: string, pathId: string | null): V4OpenQuestion => ({ id, pathId, text: `Question ${id}?` }) as V4OpenQuestion;
const open = (id: string, group: string | null): V4DigPick => ({ kind: "OPEN", key: `open:${id}`, group, question: question(id, group), text: `Question ${id}?` }) as unknown as V4DigPick;
const draft = (group: string | null, ids: readonly string[], keepPrivate?: true): V4DigDraft =>
  ({ group, picks: ids.map((id) => open(id, group)), ...(keepPrivate === undefined ? {} : { keepPrivate }) });
const isPrivate = (one: V4DigDraft): boolean => one.keepPrivate === true;

beforeEach(() => { vi.useFakeTimers(); resetDigKept(); resetDigUndo(); });
afterEach(() => { resetDigUndo(); vi.useRealTimers(); });

describe("the choice after the ticked cards change", () => {
  it.each([
    ["the main question: one more card", draft(null, ["a"], true), draft(null, ["a", "b"]), false, true],
    ["the main question: one card less", draft(null, ["a", "b"], true), draft(null, ["b"]), false, true],
    ["the main question: none left", draft(null, ["a"], true), draft(null, []), false, false],
    ["a path: the same cards, reworded", draft("b2", ["a", "b"], true), draft("b2", ["b", "a"]), false, true],
    ["a path: another card", draft("b2", ["a"], true), draft("b2", ["a", "b"]), false, false],
    ["a path: another card, while the private dig of the first waits", draft("b2", ["a"], true), draft("b2", ["a", "b"]), true, true],
    ["another path", draft("b2", ["a"], true), draft("b3", ["a"]), true, false],
    ["no choice was made", draft(null, ["a"]), draft(null, ["a", "b"]), true, false],
    ["the cards come back with their choice", draft(null, []), draft(null, ["a"], true), false, true]
  ] as const)("%s", (_name, before, next, waits, stays) => {
    expect(isPrivate(withPrivateChoice(before, next, waits))).toBe(stays);
  });
});

it("cards this tab had kept join the ones picked meanwhile: private when either was", () => {
  for (const [now, kept, both] of [[undefined, undefined, false], [true, undefined, true], [undefined, true, true]] as const) {
    expect(isPrivate(draftsTogether(draft(null, ["a"], now), draft(null, ["b"], kept), "premium")!)).toBe(both);
  }
});

it("an address names the ticked cards only without the choice", () => {
  expect(addressPicksOf(draft(null, ["a"]))).toHaveLength(1);
  expect(addressPicksOf(draft(null, ["a"], true))).toHaveLength(0);
});

it("only a private dig of this debate that is on its way keeps the choice of what it digs", () => {
  const target: DigTarget = { kind: "path", path: PATH };
  const wait = (runId: string, keepPrivate?: true): void => {
    addDig({ parentRunId: runId, runIds: [], dig: { target, mode: "quick", sendsAt: Date.now() + 4_000, ...(keepPrivate === undefined ? {} : { keepPrivate }) },
      sharePercent: null, showMode: true, send: async () => ({ kind: "STOPPED" }), failedLine: "x" });
  };
  wait("run-1");
  wait("run-2", true);
  expect(privateDigWaits("run-1", () => true)).toBe(false);
  expect(privateDigWaits("run-2", () => true)).toBe(true);
  expect(privateDigWaits("run-2", (one) => one.kind !== "path")).toBe(false);
});

describe("whose choice a dig's box shows", () => {
  const picks = (ids: readonly string[], more: Partial<Extract<DigTarget, { kind: "picks" }>> = {}): DigTarget => ({ kind: "picks", path: null, picks: ids.map((id) => open(id, null)), ...more });

  it("the ticked cards': all of them, in any order, or the one ticked, also named as its own question", () => {
    expect(digsTheDraft(picks(["b", "a"]), draft(null, ["a", "b"]), true)).toBe(true);
    expect(digsTheDraft(picks(["a"]), draft(null, ["a", "b"]), true)).toBe(false);
    expect(digsTheDraft({ kind: "open", questions: [question("a", null)] }, draft(null, ["a"]), true)).toBe(true);
    expect(digsTheDraft({ kind: "open", questions: [question("a", null)] }, draft(null, ["a", "b"]), true)).toBe(false);
    expect(digsTheDraft(picks([]), draft(null, []), true)).toBe(false);
  });

  it("a path's cards are theirs even when the path is not on the map any more", () => {
    expect(digsTheDraft(picks(["a"], { path: PATH }), draft("b2", ["a"]), true)).toBe(true);
    expect(digsTheDraft(picks(["a"]), draft("b2", ["a"]), true)).toBe(true);
  });

  it("a point is one place, whichever of its angles are ticked, and never the ticked cards'", () => {
    const point = (ids: readonly string[]): DigTarget => picks(ids, { path: PATH, ofPoint: true });
    expect(privatePlaceOf(point(["p:x", "s1"]))).toBe(privatePlaceOf({ kind: "open", questions: [question("p:x", "b2")] }));
    expect(privatePlaceOf(point(["p:x", "s1"]))).toBe(privatePlaceOf(point(["p:x", "s2"])));
    expect(digsTheDraft(point(["a"]), draft("b2", ["a"]), true)).toBe(false);
    expect(privatePlaceOf({ kind: "path", path: PATH })).not.toBe(privatePlaceOf(point(["p:x"])));
  });
});
