// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, type Answer, type AnswerBranch, type AskParent, type OwnerPublicChanges } from "@debateai/contract";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { advance, click, harness, mountMap, page, panel, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { resetDigBoxIds } from "../../apps/ui/lib/v4/beforeStartId.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/*
 * Cards the person linked on the map of their public debate, brought back by a reload onto a page that offers no linking any more: every card
 * still goes once, and the words typed for the link stand on the page to be copied. The page's own code runs; its reads, the ask and the
 * AI's call are stand-ins; every text is made up.
 */
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const stage = vi.hoisted(() => ({ public: true, offered: false, changes: null as unknown, who: null as string | null, combine: null as null | ((request: unknown) => Promise<unknown>) }));
vi.mock("@/lib/v4/publicState", async (original) => ({ ...(await original<Record<string, unknown>>()),
  usePublicStage: (runId: string | null) => (runId !== null && stage.public ? { kind: "PUBLIC" as const, publicRef: "f1000000-0000-4000-8000-000000000001" } : null) }));
vi.mock("@/lib/v4/privateCopy", async (original) => ({ ...(await original<Record<string, unknown>>()),
  usePrivateCopyOfferRead: (on: boolean) => (on ? { kind: "ANSWERED", offered: stage.offered } : null) }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/contractClient.js")>();
  return { ...real, contractClient: new Proxy(real.contractClient, { get: (target, name, self) => {
    if (name === "readAnswerIndex") return async () => ({ items: [], open_runs: [], limit: 30, offset: 0, total: 0 });
    if (name === "readOwnerPublicChanges") return async () => stage.changes;
    if (name === "readSession" && stage.who !== null) return async () => ({ asker_id: stage.who });
    if (name === "startPathCombine") return (request: unknown) => stage.combine!(request);
    return Reflect.get(target, name, self) as unknown;
  } }) };
});

function branch(n: number, root: string): AnswerBranch {
  return { path_id: `b${n}`, order: n, title: `Path ${n}`, question: `Question of path ${n}?`, author: "AI_SUGGESTION",
    viewpoints: [{ title: `Path ${n}`, question: `Question of path ${n}?`, own: false }], state: "ARGUED", root_node_id: root,
    outcome: { state: "READY", text: { line: `Line ${n}.`, summary: `Summary ${n}.`, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: [] } } as AnswerBranch;
}
const MORE = ["Falling prices", "Building delays", "Water use", "Grid balance", "Old plants"]
  .map((title, at) => ({ more_id: `more-kp0${String(at + 1)}`, title, question: `What about ${title.toLowerCase()}?`, is_new: false }));
const [M1, M2] = MORE.map((more) => more.more_id) as [string, string];
const QUESTION = (place: string): string => MORE.find((more) => more.more_id === place)!.question;
function ownAnswer(runId: string): Answer {
  return AnswerSchema.parse({ ...seededAnswer(runId), branches: { source: "MENU", width: 3, paths: [branch(1, "n-mix"), branch(2, "n-renew"), branch(3, "n-nuclear")],
    more: MORE, also_raised: [], main_trust: "SURE", carry_on_to_report: false } });
}
const changes = (more: Partial<OwnerPublicChanges> = {}): OwnerPublicChanges => ({ public_ref: PUBLIC_REF, added_paths: [], cards_link: true, ...more });

/** A card's pick box by its place on the public page. */
const key = (place: string): string => (place.startsWith("more-") ? `more:${place}` : `open:${place}`);
const box = (place: string): HTMLInputElement | null => panel().querySelector<HTMLInputElement>(`[data-pick-box="${key(place)}"]`);
const row = (place: string): HTMLElement => panel().querySelector<HTMLElement>(`[data-pick-row="${key(place)}"]`)!;
const tick = async (...places: readonly string[]): Promise<void> => { for (const place of places) await click(box(place)!); };
const act_ = (scope: ParentNode, name: string): HTMLButtonElement => scope.querySelector<HTMLButtonElement>(`[data-pick-act="${name}"]`)!;
const link = async (place: string, other: string): Promise<void> => {
  await click(act_(row(place), "link"));
  await click(panel().querySelector<HTMLElement>(`[data-pick-target="${key(other)}"]`)!);
};
const group = (): HTMLElement | null => panel().querySelector<HTMLElement>("[data-pick-group]");
const field = (name: "TITLE" | "QUESTION"): HTMLTextAreaElement | null => panel().querySelector<HTMLTextAreaElement>(`[data-pick-field="${name}"]`);
const type = async (at: HTMLTextAreaElement, text: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(at, text);
    at.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
const undoRunsOut = async (): Promise<void> => { await advance(DIG_UNDO_MS + 100); await settle(); };
/** What each dig was sent with: its cards, and the one path a link's dig carries. */
const sent = () => harness.submit.mock.calls.map((call) => ({ places: (call[3] as AskParent).places, picks: (call[3] as AskParent).picks?.map((pick) => pick.place),
  paths: ((call as unknown[])[6] as { startPaths?: { paths: unknown[]; width: number } } | undefined)?.startPaths }));
const [AI_TITLE, AI_QUESTION, REF] = ["Prices and delays", "Do prices and delays change the answer?", "cmb.sig"];
const linked = (title: string, question: string, ref: string | null, members = [1, 2]) => ({ source: "DIG_PICKS", width: 1, chosen_by: "PERSON",
  paths: [{ title, question, members: members.map((pick_no) => ({ pick_no })), ...(ref === null ? {} : { combine_ref: ref }) }] });

async function mount(width: 1600 | 375 = 1600, more: Readonly<{ privateCopyOn?: boolean }> = {}): Promise<string> {
  const runId = crypto.randomUUID();
  harness.answer = ownAnswer(runId);
  await mountMap(width, runId, null, "background", null, undefined, more);
  await settle();
  return runId;
}

let combine: ReturnType<typeof vi.fn<(request: unknown) => Promise<unknown>>>;
beforeEach(() => {
  vi.useFakeTimers();
  holdSessionCookies();
  resetHarness();
  combine = vi.fn(async () => ({ source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }));
  for (const forgets of [resetDigKept, resetTabKept, resetDigBoxIds]) forgets();
  window.sessionStorage.clear();
  Object.assign(stage, { who: null, public: true, offered: false, changes: changes(), combine: (request: unknown) => combine(request) });
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("a kept link on a page that then stands still, or offers no linking any more", () => {
  const again = async (runId: string, holds: boolean, links = false): Promise<void> => {
    await advance(400);
    await unmountMap();
    for (const forgets of [resetDigKept, resetTabKept, resetDigBoxIds]) forgets();
    harness.answer = { ...ownAnswer(runId), ...(holds ? { holds_private_dig: true } : {}) };
    stage.changes = changes(links ? {} : { cards_link: undefined });
    await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true });
    await settle();
    await advance(400);
  };
  const parents = () => harness.submit.mock.calls.map((call) => call[3] as AskParent & { stays_private?: boolean });
  it("the page holds a private dig after the reload: each card goes once, every one as a private dig, never as a public link", async () => {
    stage.who = "maria";
    const runId = await mount();
    await tick(M2);
    await link(M2, M1);
    await again(runId, true);
    await click(digButton());
    await undoRunsOut();
    expect(parents().flatMap((parent) => parent.picks?.map((pick) => pick.place) ?? []).sort()).toEqual([M1, M2]);
    expect(parents().every((parent) => parent.stays_private === true)).toBe(true);
  });
  const typedForALink = async (): Promise<string> => {
    stage.who = "maria";
    const runId = await mount();
    await tick(M2);
    await link(M2, M1);
    await click(act_(group()!, "write"));
    await settle();
    await type(field("QUESTION")!, "My own way to say it?");
    return runId;
  };
  const toCopy = (): string[] => [...document.querySelectorAll<HTMLTextAreaElement>("[data-words-kept] textarea")].map((one) => one.value);
  for (const [name, holds] of [["the page holds a private dig", true], ["the server offers no linking", false]] as const) {
    it(`${name}: words typed for a link stand on the page to be copied, once`, async () => {
      await again(await typedForALink(), holds);
      expect(toCopy()).toEqual(["My own way to say it?"]);
    });
  }
  it("linking is still offered: they come back in their own box, and are not said a second time", async () => {
    await again(await typedForALink(), false, true);
    expect(field("QUESTION")!.value).toBe("My own way to say it?");
    expect(toCopy()).toEqual([]);
  });
});
