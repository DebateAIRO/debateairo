// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerIndex } from "@debateai/contract";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import type { DigTarget, V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * "My questions": a dig the person made on someone else's public debate that its check (or a review) kept private is shown apart, after
 * the list, under its own heading, marked in plain words with why and with the debate it was made on; it opens its own short page. A dig
 * on a public page, one still being checked, and one whose answer cannot be read stay in the list as before. The answer list and each
 * dig's own answer are stood in with the server's shapes (made-up ids and texts).
 */
const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ON_PAGE = id(11);
const REFUSED = id(12);
const BY_REVIEW = id(13);
const CHECKING = id(14);
const UNREADABLE = id(15);
const PAGE = "f1000000-0000-4000-8000-000000000001";
const PUBLIC_QUESTION = "Should cities make public transport free?";

const path = { id: "n-free", line: "Free fares: did not hold. Buses fill with people who used to walk." } as unknown as V4Path;
const pickOn = (text: string) => digQuestion({ kind: "picks", path, picks: [{ kind: "OWN_VIEW", key: "own:n-free:1", group: "n-free", text }] } as DigTarget,
  PUBLIC_QUESTION, EN, "en");

const reads = vi.hoisted(() => ({ index: null as unknown, answers: {} as Record<string, unknown>, answerReads: [] as string[],
  /** While set, each answer read waits for what it returns. */
  gate: null as null | (() => Promise<void>) }));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: async () => undefined,
  contractClient: {
    readAnswerIndex: async () => reads.index,
    readDigLinks: async () => ({ parent: null, children: [] }),
    listSavedQuestions: async () => ({ questions: [] }),
    readRunAnswer: async (runId: string) => {
      reads.answerReads.push(runId);
      if (reads.gate !== null) await reads.gate();
      const answer = reads.answers[runId];
      if (answer === undefined) throw new Error("not readable");
      return answer;
    }
  }
}));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => React.ReactNode }) => children("cookie-session") }));

import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";

const row = (runRef: string, seq: number, pick: string, extra: Record<string, unknown> = {}) => ({
  answer_id: `a${runRef.slice(1)}`, run_ref: runRef, answer_version: 1, question_line: pickOn(pick), verdict_state: null, abstention: null,
  serve_state: "COMPOSED", staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: seq, dug_on_public: true, dig_pick: pick, ...extra
});
const told = (state: string, extra: Record<string, unknown> = {}) => ({ contribution: { public_ref: PAGE, state, ...extra } });

let root: Root | null = null;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  reads.answerReads = [];
  reads.gate = null;
  reads.index = {
    items: [
      row(ON_PAGE, 50, "Cars pollute city air", { dig_public_ref: PAGE, dig_public_place: "n-free" }),
      row(REFUSED, 40, "Fares pay the drivers"),
      row(BY_REVIEW, 30, "Night buses run empty"),
      row(CHECKING, 20, "Tourists pay twice"),
      row(UNREADABLE, 10, "Students ride free already")
    ],
    open_runs: [], limit: 32, offset: 0, total: 5
  } as unknown as AnswerIndex;
  reads.answers = {
    [REFUSED]: told("KEPT_PRIVATE", { refusal: { certainty: "REFUSED", grounds: ["PERSONAL_DATA"] } }),
    [BY_REVIEW]: told("KEPT_PRIVATE_BY_REVIEW"),
    [CHECKING]: told("CHECKING")
  };
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mount(): Promise<void> {
  const main = document.createElement("main");
  document.body.append(main);
  root = createRoot(main);
  await act(async () => root!.render(<V4AllMaps catalog={EN} newDebateCatalog={{}} locale="en" />));
  await act(async () => { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); });
}

const titles = (within: Element): string[] => [...within.querySelectorAll<HTMLElement>(".mq-card a.cardLink")].map((link) => link.textContent ?? "");

describe("'My questions' shows a dig kept off a public page apart", () => {
  it("after the list, under its own heading, each with why and the debate it was made on; it opens its own short page", async () => {
    await mount();
    const list = document.querySelector("[data-maps-list]")!;
    expect(titles(list)).toEqual(["Dig: Cars pollute city air", "Dig: Tourists pay twice", "Dig: Students ride free already"]);
    const apart = document.querySelector<HTMLElement>("[data-maps-kept-off]")!;
    expect(apart.querySelector("h2")!.textContent).toBe("Digs kept off public pages");
    expect(apart.getAttribute("aria-labelledby")).toBe(apart.querySelector("h2")!.id);
    expect(titles(apart)).toEqual(["Dig: Fares pay the drivers", "Dig: Night buses run empty"]);
    // The list comes first, then the digs kept apart.
    expect(list.compareDocumentPosition(apart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const [refused, byReview] = [...apart.querySelectorAll<HTMLElement>(".mq-card")];
    expect(refused!.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/debates/${REFUSED}`);
    expect(refused!.querySelector("[data-shelf-dig-on]")!.textContent).toBe(`On the public debate: ${PUBLIC_QUESTION}`);
    expect(refused!.querySelector("[data-shelf-kept-off]")!.textContent)
      .toBe("Kept with you: the check found details that could identify a person, so the public page is unchanged.");
    expect(byReview!.querySelector("[data-shelf-kept-off]")!.textContent).toBe(EN["v4.public.digCard.keptByReview"]);
    expect(byReview!.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/debates/${BY_REVIEW}`);
  });

  it("asks only about finished public digs that are not on a public page, once each", async () => {
    await mount();
    expect([...reads.answerReads].sort()).toEqual([REFUSED, BY_REVIEW, CHECKING, UNREADABLE].sort());
  });

  it("draws the list at once, reads at most three answers at once, each once, and moves a card apart when its answer says so", async () => {
    const many = Array.from({ length: 8 }, (_, at) => id(100 + at));
    reads.index = { items: many.map((runRef, at) => row(runRef, 100 - at, `Pick number ${at}`)), open_runs: [], limit: 32, offset: 0, total: many.length } as unknown as AnswerIndex;
    reads.answers = Object.fromEntries(many.map((runRef, at) => [runRef, told(at % 2 === 0 ? "KEPT_PRIVATE" : "CHECKING")]));
    let open = 0;
    let most = 0;
    const waiting: Array<() => void> = [];
    reads.gate = () => new Promise<void>((resolve) => {
      open += 1;
      most = Math.max(most, open);
      waiting.push(() => { open -= 1; resolve(); });
    });
    await mount();
    // No answer read has come back, and the whole list is there already, in its order; nothing apart yet.
    expect(waiting).toHaveLength(3);
    expect(titles(document.querySelector("[data-maps-list]")!)).toEqual(many.map((_, at) => `Dig: Pick number ${at}`));
    expect(document.querySelector("[data-maps-kept-off]")).toBeNull();
    // The first answer (a refused dig) comes: that card moves apart; the others stay where they were.
    await act(async () => { waiting.shift()!(); for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); });
    expect(titles(document.querySelector("[data-maps-kept-off]")!)).toEqual(["Dig: Pick number 0"]);
    expect(titles(document.querySelector("[data-maps-list]")!)).toEqual(many.slice(1).map((_, at) => `Dig: Pick number ${at + 1}`));
    while (waiting.length > 0) {
      await act(async () => { waiting.shift()!(); for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); });
    }
    await act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });
    expect(most).toBe(3);
    expect([...reads.answerReads].sort()).toEqual([...many].sort());
    expect(titles(document.querySelector("[data-maps-list]")!)).toHaveLength(4);
    expect(titles(document.querySelector("[data-maps-kept-off]")!)).toHaveLength(4);
    reads.gate = null;
  });

  it("starts no further read once the page is left", async () => {
    const many = Array.from({ length: 8 }, (_, at) => id(200 + at));
    reads.index = { items: many.map((runRef, at) => row(runRef, 100 - at, `Pick number ${at}`)), open_runs: [], limit: 32, offset: 0, total: many.length } as unknown as AnswerIndex;
    reads.answers = Object.fromEntries(many.map((runRef) => [runRef, told("KEPT_PRIVATE")]));
    const waiting: Array<() => void> = [];
    reads.gate = () => new Promise<void>((resolve) => { waiting.push(resolve); });
    await mount();
    expect(reads.answerReads).toHaveLength(3);
    await act(async () => root!.unmount());
    root = null;
    for (const resolve of waiting.splice(0)) resolve();
    await act(async () => { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); });
    expect(reads.answerReads).toHaveLength(3);
    reads.gate = null;
  });

  it("with no dig kept off, no heading", async () => {
    reads.answers = {};
    await mount();
    expect(document.querySelector("[data-maps-kept-off]")).toBeNull();
    expect(titles(document.querySelector("[data-maps-list]")!)).toHaveLength(5);
  });
});
