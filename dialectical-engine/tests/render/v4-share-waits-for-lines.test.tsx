// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { warmCrisisCheck, type StartCheckEvent, type StartListsEvent, type StartMergeResponse } from "@debateai/contract";

/*
 * The end game, stage 1: the share beside Start is said for the lines Start would send now. An answer that asks for a thing makes the
 * debate take more, so ticking one reads the room again with `wants_thing`; until that read answers, no share is shown (never the lower
 * one read before the tick), and a read that fails shows none either. The paths, the card and Start stay as they are all the while.
 * The page, its hooks, the card and the bar are the real ones; only the session, the consent and the server are stood in. Every text
 * and figure is made up.
 */
type RoomRead = { answer: (room: unknown) => void; fail: () => void };
const server = vi.hoisted(() => ({
  /** The reads that said `wants_thing`, still waiting for their answer. */
  thingReads: [] as RoomRead[],
  /** Reads that did not say it: answered at once, or never while held. */
  holdPlain: false,
  /** Reads of a thorough look fail. */
  failThorough: false,
  /** Start is refused: one question already waits. */
  waits: false,
  onCheck: null as ((event: unknown) => void) | null,
  onLists: null as ((event: unknown) => void) | null,
  answerMerge: null as ((response: unknown) => void) | null
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: async () => {
    if (!server.waits) return { id: "11111111-1111-4111-8111-111111111111" };
    const { ContractHttpError } = await import("@debateai/contract");
    throw new ContractHttpError("UNPROCESSABLE", 422, "ASK_ALREADY_WAITING", "ASK_ALREADY_WAITING", null, { runRef: "r1", waitsUntil: "2099-01-01T08:00:00.000Z" });
  },
  contractClient: {
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    getAskRoom: (query: Record<string, unknown>) => {
      if (query["wants_thing"] === "1") return new Promise((answer, reject) => {
        server.thingReads.push({ answer, fail: () => reject(new Error("the read failed")) });
      });
      if (query["depth"] === 2) return server.failThorough ? Promise.reject(new Error("the read failed")) : Promise.resolve(roomOf(2));
      return server.holdPlain ? new Promise(() => undefined) : Promise.resolve(roomOf(1));
    },
    clarifyAsk: async () => ({ source: "AI", outcome: OUTCOME, questions: [{ text: "Which region?", answers: ["The north.", "The south."] }] }),
    startPathCheck: (_input: unknown, onEvent: (event: unknown) => void) => new Promise<void>(() => { server.onCheck = onEvent; }),
    startPathLists: (_input: unknown, onEvent: (event: unknown) => void) => new Promise<void>(() => { server.onLists = onEvent; }),
    startPathMerge: () => new Promise((answer) => { server.answerMerge = answer; })
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const THING = "A plan Romania could follow";
const VERDICT = "A clear verdict with the reasons";
/** The assumed answer asks for no thing, so step 2 opens on the plain share. */
const OUTCOME = {
  text: "What should the answer give you?",
  answers: [THING, VERDICT],
  sentences: ["What I want to get is: a plan Romania could follow.", "What I want to get is: a clear verdict with the reasons."],
  briefs: ["Every step of the plan, with its year and its cost.", null],
  assumed: 2
};

/** A room whose typical share is `times` 1% of the month a path, and whose debate of five paths is ready in `times` times 5 to 9 minutes. */
function roomOf(times: number): unknown {
  const typical = [1, 2, 3, 4, 5, 6, 7].map((paths) => ({ month_permille: 10 * paths * times, month_high_permille: 12 * paths * times,
    month_low_permille: 8 * paths * times, day_permille: 20 * paths * times, day_high_permille: 24 * paths * times,
    day_low_permille: 16 * paths * times, basis: "MEASURED" }));
  return { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS",
    start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [2, 4, 6, 8, 10, 12, 14].map((share) => share * times),
      typical_share_by_paths: typical, ready_minutes_by_paths: [1, 2, 3, 4, 5, 6, 7].map((paths) => ({ low: paths * times, high: (paths + 4) * times })) } };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  server.thingReads = [];
  server.holdPlain = false;
  server.failThorough = false;
  server.waits = false;
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
  }
}
async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}
async function doing(work: () => void): Promise<void> {
  await act(async () => { work(); });
  await settle();
}
const buttonNamed = (name: string): HTMLButtonElement =>
  [...host!.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name)!;
const share = (): string | null => host!.querySelector(".a4StartBarShare")?.textContent ?? null;
const bar = (): string => host!.querySelector(".a4StartBarInfo")!.textContent ?? "";
// The meter as drawn. While its read is on its way the bar keeps its room (flicker pass, Jan 2027): the same boxes, unseen and
// with no words in the page's text, so the bar does not shrink and grow again.
const meter = (): Element | null => host!.querySelector(".a4StartBarInfo .a4Meter:not(.a4ImpactHeld)");
const meterRoom = (): Element | null => host!.querySelector(".a4StartBarInfo .a4Meter.a4ImpactHeld");
const rows = (): number => host!.querySelectorAll(".pk-num").length;
const start = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const PLAIN_SHARE = "Usually about 5.0% of this month (10% of today), rarely more than 6.0%.";
const THING_SHARE = "Usually about 15% of this month (30% of today), rarely more than 18%.";

const READY = (low: number, high: number): string => `Usually ready in ${low} to ${high} minutes.`;
const UNKNOWN_TIME = CATALOG["v4.start.ready.unknown"]!;

/** Step 2 with its five paths written, on the plain share. */
async function ready(): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={messages("billing")}
      locale="en" crisisCountryHint={null} initialQuestion={START_FIXTURE_QUESTION} initialLevel="plain" />
  ));
  await settle();
  await click(host.querySelector(".a4AskActions .a4StartBarNext")!);
  const check: StartCheckEvent[] = [{ event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } },
    { event: "end", data: { reason: "DONE" } }];
  await doing(() => { for (const event of check) server.onCheck!(event); });
  await click(buttonNamed("Show me the paths"));
  const lists: StartListsEvent[] = [{ event: "list", data: { list: signedList(1) } }, { event: "cut", data: { lists_in: 1 } }];
  await doing(() => { for (const event of lists) server.onLists!(event); });
  const merged: StartMergeResponse = { source: "AI", menu: signedMenu(NUCLEAR_MENU) };
  await doing(() => { server.answerMerge!(merged); });
  expect(rows()).toBe(5);
  expect(share()).toBe(PLAIN_SHARE);
  expect(meter()).not.toBeNull();
}

/** The card, its paths and Start, as they stood before the tick. */
function pageStands(): void {
  expect(rows()).toBe(5);
  expect(start().disabled).toBe(false);
  expect(host!.querySelector(".a4StartBarGet")!.textContent).toContain("5 paths");
}

describe("the share beside Start waits for the read of the lines Start would send", () => {
  it("ticking an answer that asks for a thing: no share until its own read answers, then that read's", async () => {
    await ready();
    await click(buttonNamed(THING));
    expect(server.thingReads.length).toBeGreaterThan(0);
    expect(share()).toBeNull();
    expect(meter()).toBeNull();
    // Its room is kept meanwhile, hidden from screen readers and saying nothing.
    expect(meterRoom()?.getAttribute("aria-hidden")).toBe("true");
    expect(meterRoom()?.textContent).toBe("");
    // Waiting is not "no estimate": the page does not say that it cannot tell.
    expect(bar()).not.toContain(CATALOG["v4.start.noEstimate"]!);
    pageStands();
    await doing(() => { for (const read of server.thingReads) read.answer(roomOf(3)); });
    expect(share()).toContain(THING_SHARE);
    pageStands();
    // Back to the answer that asks for none: its own read is known, so its share is there at once.
    await click(buttonNamed(VERDICT));
    expect(share()).toContain(PLAIN_SHARE);
    pageStands();
  });

  it("that read fails: no share is shown, never the older one; the paths and Start stay; a later read that answers brings it", async () => {
    await ready();
    await click(buttonNamed(THING));
    await doing(() => { for (const read of server.thingReads.splice(0)) read.fail(); });
    expect(share()).toBeNull();
    expect(meter()).toBeNull();
    // A read that failed brings no meter: no room is kept for one.
    expect(meterRoom()).toBeNull();
    expect(bar()).not.toContain(CATALOG["v4.start.noEstimate"]!);
    pageStands();
    // The page reads the room again when its window gets focus: failing again, then answering.
    await doing(() => { window.dispatchEvent(new Event("focus")); });
    await doing(() => { for (const read of server.thingReads.splice(0)) read.fail(); });
    expect(share()).toBeNull();
    pageStands();
    await doing(() => { window.dispatchEvent(new Event("focus")); });
    await doing(() => { for (const read of server.thingReads.splice(0)) read.answer(roomOf(3)); });
    expect(share()).toContain(THING_SHARE);
    pageStands();
  });

  it("that read fails and the person goes back to the answer before: its share, known already, is there before it is read again", async () => {
    await ready();
    await click(buttonNamed(THING));
    await doing(() => { for (const read of server.thingReads.splice(0)) read.fail(); });
    server.holdPlain = true;
    await click(buttonNamed(VERDICT));
    expect(share()).toContain(PLAIN_SHARE);
    pageStands();
  });

  it("Review Focus 1: after the depth changed and its read failed, neither the other depth's share of the day nor its time is said", async () => {
    server.failThorough = true;
    await ready();
    expect(bar()).toContain(READY(5, 9));
    await click(buttonNamed("Thorough"));
    pageStands();
    expect(share()).toBeNull();
    expect(meter()).toBeNull();
    expect(bar()).not.toContain("% of ");
    expect(bar()).not.toContain(READY(5, 9));
    // Nothing is known of this depth yet, which is not the same as "we cannot tell".
    expect(bar()).not.toContain(UNKNOWN_TIME);
    expect(bar()).not.toContain(CATALOG["v4.start.noEstimate"]!);
    // The page reads the room again when its window gets focus, and this time it answers.
    server.failThorough = false;
    await doing(() => { window.dispatchEvent(new Event("focus")); });
    expect(share()).toContain("Usually about 10% of this month (20% of today), rarely more than 12%.");
    expect(bar()).toContain(READY(10, 18));
    pageStands();
  });

  it("Review Focus 1: a Start of that depth refused because one question already waits: the paths stay, and still no share or time of the other depth is said", async () => {
    server.failThorough = true;
    server.waits = true;
    await ready();
    await click(buttonNamed("Thorough"));
    await click(start());
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(host!.querySelector("[data-room='ALREADY_WAITING']")).not.toBeNull();
    expect(rows()).toBe(5);
    expect(start().disabled).toBe(true);
    expect(share() ?? "").not.toContain("% of ");
    expect(meter()).toBeNull();
    expect(bar()).not.toContain(READY(5, 9));
  });
});
