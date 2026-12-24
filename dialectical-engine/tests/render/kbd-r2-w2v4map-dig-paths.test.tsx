// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOCUS_GUARD_SETTLE_MS } from "../../apps/ui/lib/focusGuard.js";
import { AnswerSchema, type Answer, type AnswerBranch, type DigSuggestion, type PathOutcome } from "../../packages/contract/src/index.js";
import { pressByKeyboard, startFocusGuard } from "./kbd-guard-harness.js";
import { advance, click, harness, mountMap, page, panel, PATHS, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * A dig's ticked list on a path debate's map (V4DigCards), by keyboard, with the site's focus guard running
 * (tests/render/kbd-guard-harness.ts): focus is never lost when Undo goes after the last undo, nor when cards are linked or taken apart.
 * Every text is made up.
 */

let stopGuard: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  stopGuard = startFocusGuard();
});

afterEach(async () => {
  stopGuard();
  await unmountMap();
  vi.useRealTimers();
});

async function press(button: HTMLElement): Promise<void> {
  pressByKeyboard(button);
  await settle();
  await advance(FOCUS_GUARD_SETTLE_MS + 20);
  await settle();
}

const ROOTS = ["n-mix", "n-renew", "n-nuclear", "n-smr"] as const;
const ready = (line: string): PathOutcome => ({
  state: "READY", text: { line, summary: `Summary of ${line}`, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: []
} as PathOutcome);
function v2Answer(runId: string): Answer {
  const seeded = seededAnswer(runId);
  const pathOf = (ref: string): string => {
    const at = ROOTS.indexOf(ref as (typeof ROOTS)[number]);
    return at < 0 ? ref : `b${at + 1}`;
  };
  const web = seeded.web === undefined || seeded.web === null ? seeded.web : {
    ...seeded.web,
    paths: seeded.web.paths.map((path) => ({
      ...path,
      position_ref: pathOf(path.position_ref),
      suggestions: path.suggestions.map((suggestion) => ({
        ...suggestion, places: suggestion.places.map((place) => (place.startsWith("path:") ? `path:${pathOf(place.slice(5))}` : place))
      }))
    }))
  };
  return AnswerSchema.parse({
    ...seeded,
    web,
    branches: {
      source: "MENU", width: 5,
      paths: ROOTS.map((root, index): AnswerBranch => ({
        path_id: `b${index + 1}`, order: index + 1, title: `Path ${index + 1}`, question: `What about path ${index + 1}?`, author: "AI_SUGGESTION",
        viewpoints: [{ title: `Path ${index + 1}`, question: `What about path ${index + 1}?`, own: false }],
        state: "ARGUED", root_node_id: root, outcome: ready(`Line of path ${index + 1}.`)
      })),
      more: [], also_raised: [], main_trust: "SURE", carry_on_to_report: false
    }
  });
}
const B2 = "b2";
const sug = (id: string, text: string, points?: readonly string[]): DigSuggestion => ({
  suggestion_id: id, kind: "UNDOCUMENTED", side: null, text, places: [`path:${B2}`], ...(points === undefined ? {} : { points: [...points] })
});
const COST = sug("s-cost", "What does storage cost?", ["n-renew-cost"]);
const LAND = sug("s-land", "How much land is needed?");

async function mountV2(suggestions: readonly DigSuggestion[]): Promise<void> {
  const runId = crypto.randomUUID();
  const answer = v2Answer(runId);
  harness.answer = AnswerSchema.parse({
    ...answer, web: { ...answer.web!, paths: answer.web!.paths.map((path) => (path.position_ref !== B2 ? path : { ...path, suggestions: [...suggestions] })) }
  });
  await mountMap(1600, runId);
  page().id = "main-content";
  await click(page().querySelector<HTMLButtonElement>(`[data-path-card="b${String(PATHS.renew + 1)}"] .m4PathCardMain`)!);
}
async function pickInPanel(count: number): Promise<void> {
  for (let n = 0; n < count; n += 1) await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]:not(:checked)")!);
}
const boxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>("[data-pick-box]")];
const undo = (): HTMLButtonElement | null => panel().querySelector<HTMLButtonElement>("[data-dig-cards-undo]");
const act1 = (name: string): HTMLElement => panel().querySelector<HTMLElement>(`[data-pick-act="${name}"]`)!;

describe("V4C-2: the ticked list's Undo after the last undo", () => {
  it("Undo stays under the focus while there is more to undo, then goes and gives it to the list's first box", async () => {
    await mountV2([LAND, COST]);
    await pickInPanel(2);
    await press(undo()!);
    expect(document.activeElement).toBe(undo());
    await press(undo()!);
    expect(undo()).toBeNull();
    expect(boxes().some((box) => box.checked)).toBe(false);
    expect(document.activeElement).toBe(boxes()[0]);
  });
});

describe("V4C-3: linking two cards by keyboard", () => {
  it("Link goes to a card that can be linked, the link takes the focus, and Take apart gives it back to a card", async () => {
    await mountV2([LAND, COST]);
    await pickInPanel(2);
    await press(act1("link"));
    expect(document.activeElement?.hasAttribute("data-pick-target")).toBe(true);
    await press(document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(panel().querySelector("[data-pick-band]"));
    await press(act1("apart"));
    expect(panel().querySelector("[data-pick-band]")).toBeNull();
    expect(document.activeElement?.closest("[data-pick-row]")).not.toBeNull();
  });
});
