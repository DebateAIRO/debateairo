// @vitest-environment jsdom

import { act, useCallback, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DigSuggestion, StartCombineRequest, StartCombineResponse, StartPaths } from "../../packages/contract/src/index.js";
import { pathPlanMembersKey, pathPlanRows, type PathPlan } from "../../apps/ui/lib/v4/pathPlan.js";
import { digPickText } from "../../apps/ui/lib/v4/digPathPlan.js";
import { addPick, EMPTY_DRAFT, editPick, ownViewPick, picksMax, removePick, suggestionPick, togglePick, type V4PlanTier } from "../../apps/ui/lib/v4/suggestions.js";
import type { DigTarget, V4DigDraft, V4DigPick, V4Path } from "../../apps/ui/lib/v4/types.js";
import { useDigCards, type DigCards } from "../../apps/ui/lib/v4/useDigCards.js";

const standIn = vi.hoisted(() => ({ combine: null as null | ((input: unknown, signal?: AbortSignal) => Promise<unknown>) }));
vi.mock("@/lib/contractClient", () => ({ contractClient: { startPathCombine: (input: unknown, signal?: AbortSignal) => standIn.combine!(input, signal) } }));

/*
 * A dig's ticked list through random runs of what a person can do (tick, link, take apart, write, type, change a card's wording, tick on
 * the map, add a view, Clear and its Undo, press the dig and undo it), against a stand-in AI that signs its words for the texts of the
 * cards it was asked with, as the server does. What must always hold: what is sent is what the list shows; an AI is asked only by a
 * press or at the send, never twice for the same cards once it answered; its words always go with its signature, and the signature stands
 * for the cards sent; the person's words are never replaced.
 */

const PATH = { id: "b1", line: "Path one", open: [], points: [] } as unknown as V4Path;
const sug = (n: number): DigSuggestion => ({ suggestion_id: `s${n}`, kind: "UNDOCUMENTED", side: null, text: `Question ${n}?`, places: ["path:b1"], points: [`n${Math.floor(n / 2)}`] });
const OFFERED: readonly V4DigPick[] = Array.from({ length: 10 }, (_, n) => suggestionPick("b1", sug(n)));
const signed = (members: readonly Readonly<{ question: string }>[]): string => members.map((member) => member.question).sort().join("&");
const asked = (members: readonly Readonly<{ question: string }>[]): string => members.map((member) => member.question).join("&");

let calls: { input: StartCombineRequest; settle(answer: StartCombineResponse | null): void; done: boolean }[] = [];
type World = { cards: DigCards; draft: V4DigDraft; commit(next: V4DigDraft): void; hold(on: boolean): void };
let world: World;
let root: Root;

function Host({ tier, start, apart }: Readonly<{ tier: V4PlanTier; start: V4DigDraft; apart: boolean }>) {
  const [draft, setDraft] = useState(start);
  const [holding, setHolding] = useState(false);
  const draftRef = useRef(draft);
  const commit = useCallback((next: V4DigDraft): void => { draftRef.current = next; setDraft(next); }, []);
  const cardsOf = useCallback((group: string | null) => (group === "b1" ? OFFERED : []), []);
  const cards = useDigCards({ enabled: true, parentRunId: "r1", planTier: tier, readingLevel: "background", draft, draftRef, commitDraft: commit, holding, shown: "b1", cardsOf, apart });
  world = { cards, get draft() { return draftRef.current; }, commit, hold: setHolding };
  return null;
}
const mount = async (tier: V4PlanTier, start: V4DigDraft = EMPTY_DRAFT, apart = false): Promise<void> => {
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Host tier={tier} start={start} apart={apart} />));
};
const plan = (): PathPlan => world.cards.plan!;
const targetNow = (): DigTarget => ({ kind: "picks", path: PATH, picks: world.draft.picks });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls = [];
  standIn.combine = (input) => new Promise((resolve) => {
    const call = { input: input as StartCombineRequest, done: false, settle(answer: StartCombineResponse | null) { call.done = true; resolve(answer); } };
    calls.push(call);
  });
});
afterEach(async () => { await act(async () => root.unmount()); });

/** A repeatable run of numbers. */
function dice(seed: number): (below: number) => number {
  let state = seed * 2654435761 >>> 0 || 1;
  return (below) => {
    state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    return state % below;
  };
}

async function answer(call: (typeof calls)[number], good: boolean): Promise<void> {
  const members = call.input.members;
  await act(async () => call.settle(good ? { source: "AI", title: `Joined ${asked(members).length}`, question: `All of ${asked(members)}`, combine_ref: signed(members) } : null));
}

/** The picks sent, numbered as the server numbers them, and each path sent beside its row on the list. */
function checkSent(target: DigTarget, paths: StartPaths, rows: ReturnType<typeof pathPlanRows>): void {
  if (target.kind !== "picks") throw new Error("a dig of cards");
  const texts = target.picks.map(digPickText);
  expect(paths.paths).toHaveLength(rows.length);
  expect(paths.width).toBe(rows.length);
  const numbers = paths.paths.flatMap((path) => path.members.map((member) => ("pick_no" in member ? member.pick_no! : -1)));
  expect([...numbers].sort((a, b) => a - b)).toEqual(texts.map((_text, at) => at + 1));
  paths.paths.forEach((path, at) => {
    const row = rows[at]!;
    const members = path.members.map((member) => ({ question: texts[(member as { pick_no: number }).pick_no - 1]! }));
    expect(members.map((member) => member.question)).toEqual(row.path.viewpoints.map((viewpoint) => viewpoint.question));
    if (path.combine_ref !== undefined) expect(path.combine_ref).toBe(signed(members));
  });
}

async function run(seed: number, tier: V4PlanTier): Promise<Readonly<{ starts: number; signed: number; unsigned: number }>> {
  const roll = dice(seed);
  let own = 0;
  let starts = 0;
  let withRef = 0;
  let withoutRef = 0;
  calls = [];
  await mount(tier);
  /** The questions of each good answer, by the cards asked: none may be bought twice. */
  const bought = new Map<string, number>();
  const land = async (at: number, good: boolean): Promise<void> => {
    const call = calls[at]!;
    if (call.done) return;
    if (good) bought.set(asked(call.input.members), (bought.get(asked(call.input.members)) ?? 0) + 1);
    await answer(call, good);
  };
  for (let step = 0; step < 30; step += 1) {
    const rows = pathPlanRows(plan());
    const any = rows[roll(rows.length)]!;
    const linked = rows.filter((row) => row.kind === "LINKED");
    const link = linked[roll(Math.max(1, linked.length))];
    const before = calls.length;
    const what = roll(16);
    let mayAsk = false;
    if (what <= 2) await act(async () => { world.cards.dispatch({ type: any.n === null ? "TICK" : "UNTICK", key: any.key, max: world.cards.max } as never); });
    else if (what <= 6) {
      const other = rows[roll(rows.length)]!;
      if (world.cards.canLink(any.key, other.key)) await act(async () => { world.cards.dispatch({ type: "LINK", key: any.key, withKey: other.key }); });
    } else if (what === 7 && link !== undefined) {
      const inside = link.kind === "LINKED" ? link.from[roll(link.from.length)]!.key : link.key;
      await act(async () => { world.cards.dispatch(roll(2) === 0 ? { type: "TAKE_OUT", key: inside } : { type: "TAKE_APART", key: link.key }); });
    } else if (what === 8 && link !== undefined) {
      mayAsk = true;
      await act(async () => { world.cards.dispatch({ type: "WRITE_JOINED", key: link.key }); });
    } else if (what === 9 && link !== undefined && link.path.wording !== "WRITING") {
      await act(async () => { world.cards.dispatch({ type: "SET_JOINED_WORDS", key: link.key, title: `Mine ${step}`, question: `My words ${seed}.${step}` }); });
    } else if (what === 10) await act(async () => { world.cards.dispatch({ type: "UNDO" }); });
    else if (what === 11) {
      const picks = world.draft.picks.filter((pick) => pick.kind === "SUGGESTION");
      const pick = picks[roll(Math.max(1, picks.length))];
      if (pick !== undefined) await act(async () => { world.commit(editPick(world.draft, pick.key, `Reworded ${seed}.${step}?`, true).draft); });
    } else if (what === 12) {
      const pick = OFFERED[roll(OFFERED.length)]!;
      const ticked = world.draft.picks.some((one) => one.key === pick.key);
      if (ticked || world.cards.newPickRefusal === null) await act(async () => { world.commit(togglePick(world.draft, pick, tier, true).draft); });
    } else if (what === 13 && world.cards.newPickRefusal === null) {
      own += 1;
      await act(async () => { world.commit(addPick(world.draft, ownViewPick("b1", `View ${own}`, own), tier, true).draft); });
    } else if (what === 14) {
      const was = world.draft;
      const shape = JSON.stringify(pathPlanRows(plan()));
      await act(async () => { world.commit(EMPTY_DRAFT); world.hold(true); });
      await act(async () => { world.commit(was); world.hold(false); });
      expect(JSON.stringify(pathPlanRows(plan()))).toBe(shape);
    } else if (calls.length > 0) await land(roll(calls.length), roll(3) > 0);
    if (!mayAsk) expect(calls.length, `step ${step} (${what}) asked an AI`).toBe(before);
    else expect(calls.length - before).toBeLessThanOrEqual(1);
    // The page's picks are the ticked cards, never more than a dig takes, in the words the list shows.
    const now = pathPlanRows(plan()).filter((row) => row.n !== null);
    const shown = now.flatMap((row) => row.path.viewpoints.map((viewpoint) => [viewpoint.key, viewpoint.question].join(":")));
    expect([...shown].sort()).toEqual(world.draft.picks.map((pick) => [pick.key, digPickText(pick)].join(":")).sort());
    expect(shown.length).toBeLessThanOrEqual(picksMax(tier));
    if (world.cards.over > 0 || now.length === 0 || roll(6) !== 0) continue;

    // The dig is pressed. Until its Undo time is over nothing is asked; half the time the person undoes it.
    const pressed = pathPlanRows(plan()).filter((row) => row.n !== null);
    const goes = world.cards.sent(targetNow())!;
    const quiet = calls.length;
    checkSent(goes.target, goes.paths!, pressed);
    goes.paths!.paths.forEach((path, at) => {
      const row = pressed[at]!;
      expect([path.title, path.question]).toEqual([row.path.title, row.path.question]);
    });
    expect(goes.writes).toBe(pressed.some((row) => row.kind === "LINKED" && (row.path.wording === "FALLBACK" || row.path.wording === "WRITING")));
    if (roll(2) === 0) continue;
    starts += 1;
    const said = world.cards.toWrite;
    let settled: StartPaths | null = null;
    await act(async () => { void Promise.resolve(world.cards.settled(goes.paths!)).then((paths) => { settled = paths; }); });
    expect(calls.length - quiet, "asks as many as the page said").toBe(said);
    // Words here already (their asking was undone) go at once; words to come are waited for.
    if (said > 0) expect(settled).toBeNull();
    for (let at = 0; at < calls.length; at += 1) await land(at, roll(4) > 0);
    expect(settled).not.toBeNull();
    const sent = settled as unknown as StartPaths;
    checkSent(goes.target, sent, pressed);
    sent.paths.forEach((path, at) => {
      const row = pressed[at]!;
      if (row.path.wording === "PERSON" || row.path.wording === "AI") expect([path.title, path.question]).toEqual([row.path.title, row.path.question]);
      if (row.kind === "LINKED" && path.question.startsWith("All of")) path.combine_ref === undefined ? withoutRef += 1 : withRef += 1;
      if (row.kind === "LINKED" && row.path.wording === "COMBINED") expect(path.combine_ref).toBeDefined();
      if (row.path.wording === "PERSON" && row.kind === "LINKED") expect(path.combine_ref).toBeUndefined();
    });
    // The very same dig sent again (with one company): the same words, and nobody is asked again.
    const paid = calls.length;
    let again: StartPaths | null = null;
    await act(async () => { void Promise.resolve(world.cards.settled(goes.paths!)).then((paths) => { again = paths; }); });
    expect(again).toEqual(sent);
    expect(calls.length).toBe(paid);
    if (roll(2) === 0) {
      await act(async () => {
        world.cards.started(goes.target);
        world.commit(goes.target.kind === "picks" ? goes.target.picks.reduce((left, pick) => removePick(left, pick.key), world.draft) : world.draft);
      });
      expect(pathPlanRows(plan()).every((row) => row.n === null)).toBe(true);
      expect(plan().undo).toHaveLength(0);
    }
  }
  for (const [members, times] of bought) expect(times, members).toBe(1);
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  return { starts, signed: withRef, unsigned: withoutRef };
}

describe("a dig's ticked cards through random runs", () => {
  it.each(["premium", "free"] as const)("%s: what is sent is what is shown, and nothing is asked for twice", async (tier) => {
    let starts = 0;
    let withRef = 0;
    let withoutRef = 0;
    for (let seed = 1; seed <= 250; seed += 1) {
      const did = await run(seed, tier);
      starts += did.starts;
      withRef += did.signed;
      withoutRef += did.unsigned;
    }
    console.info(`${tier}: ${starts} digs sent, ${withRef} joined paths with the AI's signature, ${withoutRef} without it`);
    expect(starts).toBeGreaterThan(100);
    expect(withRef).toBeGreaterThan(20);
    expect(withoutRef).toBe(0);
  }, 240_000);

  it("a page that comes back with its ticks alone has asked nobody, and its cards are ticked and not linked", async () => {
    await mount("premium", { group: "b1", picks: OFFERED.slice(0, 3) });
    expect(calls).toHaveLength(0);
    expect(pathPlanRows(plan()).filter((row) => row.n !== null).map((row) => row.kind)).toEqual(["PATH", "PATH", "PATH"]);
    expect(plan().undo).toHaveLength(0);
    expect(plan().paths.map(pathPlanMembersKey)).toHaveLength(3);
  });

  it("on a public debate cards that are not linked go as picks alone; once two are linked, the dig names its paths", async () => {
    await mount("premium", { group: "b1", picks: OFFERED.slice(0, 3) }, true);
    const apart = world.cards.sent(targetNow())!;
    expect(apart.paths).toBeUndefined();
    expect(apart.target.kind === "picks" ? apart.target.picks : []).toEqual(OFFERED.slice(0, 3));
    const [one, other] = pathPlanRows(plan());
    await act(async () => { world.cards.dispatch({ type: "LINK", key: one!.key, withKey: other!.key }); });
    expect(world.cards.sent(targetNow())!.paths?.paths.map((path) => path.members.length)).toEqual([2, 1]);
  });
});
