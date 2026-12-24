// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerIndex, DigLinks } from "@debateai/contract";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import type { DigTarget, V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * "My questions" with the person's digs: every dig opens where it belongs, never a page of the dig alone. A dig of the person's own debate hangs under that question's card and opens that debate's map with the dig open;
 * a dig they made on someone else's public debate is a card of its own, marked with that debate's question, and opens the public
 * page at the path it was dug on. The page, its list and the shelf's read are the real ones; only the answer list and the dig links
 * are stood in (made-up ids and texts).
 */
const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const RO = { ...EN, ...JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/ro/v4.json"), "utf8")) as Record<string, string> };

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const QUESTION = id(1);
const OWN_DIG = id(2);
const PUBLIC_DIG = id(3);
const OLD_PUBLIC_DIG = id(4);
const PAGE = "f1000000-0000-4000-8000-000000000001";
const PUBLIC_QUESTION = "Should cities make public transport free?";

const path = { id: "n-free", line: "Free fares: did not hold. Buses fill with people who used to walk." } as unknown as V4Path;
const pickOn = (text: string) => digQuestion({ kind: "picks", path, picks: [{ kind: "OWN_VIEW", key: "own:n-free:1", group: "n-free", text }] } as DigTarget,
  PUBLIC_QUESTION, EN, "en");

const reads = vi.hoisted(() => ({ index: null as unknown, links: {} as Record<string, string> }));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: async () => undefined,
  contractClient: {
    readAnswerIndex: async () => reads.index,
    readDigLinks: async (runId: string): Promise<DigLinks> => ({
      parent: reads.links[runId] === undefined ? null
        : { parent_run_id: reads.links[runId]!, child_run_id: runId, places: [], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" },
      children: []
    }),
    listSavedQuestions: async () => ({ questions: [] })
  }
}));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => React.ReactNode }) => children("cookie-session") }));

import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";

const row = (runRef: string, seq: number, line: string, extra: Record<string, unknown> = {}) => ({
  answer_id: `a${runRef.slice(1)}`, run_ref: runRef, answer_version: 1, question_line: line, verdict_state: null, abstention: null,
  serve_state: "COMPOSED", staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: seq, ...extra
});

let root: Root | null = null;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  reads.links = { [OWN_DIG]: QUESTION };
  reads.index = {
    items: [
      // An answer list from before a public dig's page was named: the card as before, opening the dig's own map.
      row(OLD_PUBLIC_DIG, 40, pickOn("Fares pay the drivers"), { dug_on_public: true, dig_pick: "Fares pay the drivers" }),
      row(PUBLIC_DIG, 30, pickOn("Cars pollute city air"),
        { dug_on_public: true, dig_pick: "Cars pollute city air", dig_public_ref: PAGE, dig_public_place: "n-free" }),
      row(OWN_DIG, 20, "Look deeper into this part of the answer: Shops lose trade.\n\nThis follows from an earlier question: “Should my town close the centre to cars?”",
        { dug_on_public: false }),
      row(QUESTION, 10, "Should my town close the centre to cars?", { dug_on_public: false, dug_from: null,
        totals: { ais: 3, calls: 40, searches: 0, pages: 0, digs: 1, first_searches: 0 } })
    ],
    open_runs: [], limit: 32, offset: 0, total: 4
  } as unknown as AnswerIndex;
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mount(catalog: Record<string, string>, locale: string): Promise<void> {
  const main = document.createElement("main");
  document.body.append(main);
  root = createRoot(main);
  await act(async () => root!.render(<V4AllMaps catalog={catalog} newDebateCatalog={{}} locale={locale} />));
  await act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });
}

const cardOf = (title: string): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>(".mq-card")].find((card) => card.querySelector("a.cardLink")?.textContent === title)!;

describe("'My questions' includes the person's digs, each where it belongs", () => {
  it("a dig of the person's own debate hangs under its question and opens that debate's map with the dig open", async () => {
    await mount(EN, "en");
    const card = cardOf("Should my town close the centre to cars?");
    expect(card.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/debates/${QUESTION}`);
    const dig = card.querySelector<HTMLAnchorElement>(".mq-dig")!;
    expect(dig.querySelector(".mq-digT")!.textContent).toBe("Dig: Shops lose trade.");
    expect(dig.getAttribute("href")).toBe(`/debates/${QUESTION}?dig=${OWN_DIG}`);
    // A screen reader hears the question it belongs to with it.
    expect(document.getElementById(dig.getAttribute("aria-describedby")!)!.textContent).toBe("Should my town close the centre to cars?");
    // It is no card of its own, and no card of the list opens a dig's own page.
    expect(cardOf("Dig: Shops lose trade.")).toBeUndefined();
    expect([...document.querySelectorAll<HTMLAnchorElement>(".mq-card a")].map((link) => link.getAttribute("href")))
      .not.toContain(`/debates/${OWN_DIG}`);
  });

  it("a question's card says its totals line, its digs counted in; a dig's line and a public dig's card say none", async () => {
    await mount(EN, "en");
    const card = cardOf("Should my town close the centre to cars?");
    expect(card.querySelector("[data-v4-totals]")!.textContent!.replace(/\s+/gu, " ").trim())
      .toBe("What went into this answer: 3 AIs, each from a different company · 40 AI calls · not checked on the web · including its dig");
    expect(card.querySelectorAll("[data-v4-totals]")).toHaveLength(1);
    expect(cardOf("Dig: Cars pollute city air").querySelector("[data-v4-totals]")).toBeNull();
  });

  it("a dig on someone else's public debate is marked with that debate's question and opens the public page at the dig", async () => {
    await mount(EN, "en");
    const card = cardOf("Dig: Cars pollute city air");
    expect(card.hasAttribute("data-shelf-public-dig")).toBe(true);
    expect(card.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/public/debate/${PAGE}?at=path%3An-free`);
    expect(card.querySelector("[data-shelf-dig-on]")!.textContent).toBe(`On the public debate: ${PUBLIC_QUESTION}`);
    // The mark is the page author's question, not AI text.
    expect(card.querySelector("[data-shelf-dig-on]")!.hasAttribute("data-ai-generated")).toBe(false);
  });

  it("a row without the page's members: the card still shows its mark and state, and opens the dig's own map as before", async () => {
    await mount(EN, "en");
    const card = cardOf("Dig: Fares pay the drivers");
    expect(card.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/debates/${OLD_PUBLIC_DIG}`);
    expect(card.querySelector("[data-shelf-dig-on]")!.textContent).toBe(`On the public debate: ${PUBLIC_QUESTION}`);
    expect(card.querySelector("[data-state]")!.getAttribute("data-state")).toBe("READY");
  });

  it("says the mark in Romanian", async () => {
    await mount(RO, "ro");
    const card = cardOf("Aprofundare: Cars pollute city air");
    expect(card.querySelector("[data-shelf-dig-on]")!.textContent).toBe(`Din dezbaterea publică: ${PUBLIC_QUESTION}`);
  });
});
