// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";

/*
 * "My questions" and the person's private copies (GET /v1/account/private-copies), from the stand-in's own list scenes: one small group at
 * the top, each copy a card like a question's with the public debate's question as its title (a plain title when the list has none), the
 * copy's one mark, what state it is in when it is not open, the working mark while a dig of it runs; it opens the copy's page. Older ones
 * are named by one quiet line; a failed read leaves the questions as they are, with one quiet line and Try again. With the website's switch
 * off nothing is read at all.
 */
const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const reads = vi.hoisted(() => ({ copies: vi.fn(async (): Promise<unknown> => ({ copies: [], more: false })),
  index: { items: [] as unknown[], open_runs: [], limit: 32, offset: 0, total: 0 } }));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: async () => undefined,
  contractClient: {
    readAnswerIndex: async () => reads.index,
    readDigLinks: async () => ({ parent: null, children: [] }),
    listSavedQuestions: async () => ({ questions: [] }),
    readPrivateCopies: (...args: unknown[]) => reads.copies(...(args as []))
  }
}));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => React.ReactNode }) => children("cookie-session") }));

import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";
import { privateCopyHref } from "../../apps/ui/lib/v4/privateCopy.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { createPrivateCopyMock, type PrivateCopyListScene } from "../../tools/v4-mock-api/private-copy-seed.js";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
/** The stand-in's list in a scene, as the API answers it. */
function listIn(scene: PrivateCopyListScene) {
  const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: () => seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF) });
  mock.setScene("ONE_DIG");
  mock.setList(scene);
  return async () => {
    const answer = mock.route("GET", ["private-copies"], null, () => true)!;
    if (answer.status !== 200) throw new ContractHttpError("SERVER_FAILURE", answer.status, "x", (answer.body as { error: string }).error);
    return answer.body;
  };
}
async function mount(on = true): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<V4AllMaps catalog={EN} newDebateCatalog={{}} locale="en" privateCopyOn={on} />));
  await flush();
  return host;
}
const cards = () => [...host!.querySelectorAll<HTMLElement>("[data-private-copy-card]")];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  reads.copies = vi.fn(async (): Promise<unknown> => ({ copies: [], more: false }));
  reads.index = { items: [], open_runs: [], limit: 32, offset: 0, total: 0 };
});
/** One question of the person's own, as the answer list names it. */
const OWN_QUESTION = { answer_id: "a0000000-0000-4000-8000-000000000001", run_ref: "00000000-0000-4000-8000-000000000001", answer_version: 1,
  question_line: "Should our town build a second ferry pier?", verdict_state: null, abstention: null, serve_state: "COMPOSED", staleness_state: "FRESH",
  builds_on_previous: false, created_at_sequence: 10 };
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("the person's private copies in My questions", () => {
  it("two copies: a card each, at the top, the public debate's question as its title, the one mark, and it opens the copy's page", async () => {
    reads.copies = vi.fn(listIn("TWO"));
    await mount();
    expect(cards()).toHaveLength(2);
    const first = cards()[0]!;
    expect(first.querySelector("[data-private-copy-card-link]")!.textContent).toBe("Should cities make public transport free?");
    expect(first.querySelector("[data-private-copy-card-link]")!.getAttribute("href")).toBe(privateCopyHref(PUBLIC_REF));
    expect(first.querySelector("[data-private-copy-mark]")!.textContent).toBe("Private copy · only you see this");
    expect(first.classList.contains("mq-card")).toBe(true);
    expect(first.querySelector("[data-private-copy-card-state]")).toBeNull();
    expect(host!.querySelector("[data-private-copies-more]")).toBeNull();
    expect(reads.copies).toHaveBeenCalledTimes(1);
  });

  it("a dig still being written: the working mark the other cards use", async () => {
    reads.copies = vi.fn(listIn("RUNNING"));
    await mount();
    expect(cards()[0]!.querySelector("[data-state='WORKING']")).not.toBeNull();
  });

  it("under review, with no question: a plain title and the copy page's own sentence for that state", async () => {
    reads.copies = vi.fn(listIn("UNDER_REVIEW"));
    await mount();
    expect(cards()[0]!.querySelector("[data-private-copy-card-link]")!.textContent).toBe(EN["v4.privateCopy.listTitle"]);
    expect(cards()[0]!.querySelector("[data-private-copy-card-state]")!.textContent).toBe(EN["v4.privateCopy.underReview"]);
  });

  it("no copy left, only digs kept apart: the card says something of it is left, and still opens the copy's page", async () => {
    reads.copies = vi.fn(listIn("GONE"));
    await mount();
    expect(cards()[0]!.querySelector("[data-private-copy-card-state]")!.textContent).toBe(EN["v4.privateCopy.listGone"]);
    expect(cards()[0]!.querySelector("a")!.getAttribute("href")).toBe(privateCopyHref(PUBLIC_REF));
  });

  it("older ones: one quiet line", async () => {
    reads.copies = vi.fn(listIn("MORE"));
    await mount();
    expect(host!.querySelector("[data-private-copies-more]")!.textContent).toBe(EN["v4.privateCopy.listMore"]);
  });

  it("none: nothing", async () => {
    reads.copies = vi.fn(listIn("NONE"));
    await mount();
    expect(host!.querySelector("[data-private-copies], [data-private-copies-failed]")).toBeNull();
  });

  it("a failed read: the questions as always, one quiet line with Try again, which reads again", async () => {
    reads.copies = vi.fn(listIn("FAILED"));
    await mount();
    const failed = host!.querySelector("[data-private-copies-failed]")!;
    expect(failed.textContent).toContain(EN["v4.privateCopy.listFailed"]);
    expect(host!.querySelector("h1")!.textContent).toBe(EN["v4.maps.title"]);
    reads.copies = vi.fn(listIn("TWO"));
    await act(async () => { failed.querySelector("button")!.click(); });
    await flush();
    expect(cards()).toHaveLength(2);
  });

  it("a person who HAS questions: the copies' list is read exactly once, and the cards stay as the questions arrive", async () => {
    reads.index = { items: [OWN_QUESTION], open_runs: [], limit: 32, offset: 0, total: 1 };
    reads.copies = vi.fn(listIn("TWO"));
    await mount();
    expect(host!.textContent).toContain("Should our town build a second ferry pier?");
    expect(cards()).toHaveLength(2);
    expect(reads.copies).toHaveBeenCalledTimes(1);
  });

  it("copies but no question of their own: the way to ask stays, without saying they have nothing", async () => {
    reads.copies = vi.fn(listIn("TWO"));
    await mount();
    expect(cards()).toHaveLength(2);
    expect(host!.textContent).not.toContain(EN["v4.maps.empty"]);
    expect(host!.querySelector("[data-maps-ask-only] a")!.textContent).toBe(EN["v4.maps.ask"]);
  });

  it("no copies and no questions: the page's own empty statement, as today", async () => {
    await mount();
    expect(host!.textContent).toContain(EN["v4.maps.empty"]);
  });

  it("a list read that finds the session ended (401): nothing of the copies, no Try again", async () => {
    reads.copies = vi.fn(async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); });
    await mount();
    expect(host!.querySelector("[data-private-copies], [data-private-copies-failed]")).toBeNull();
  });

  it("no questions and the copies' read still on its way: no empty statement until it answers, then the cards; a failed read lets it show", async () => {
    let answer: (list: unknown) => void = () => undefined;
    reads.copies = vi.fn(() => new Promise<unknown>((resolve) => { answer = resolve; }));
    await mount();
    expect(host!.textContent).not.toContain(EN["v4.maps.empty"]);
    await act(async () => { answer(await listIn("TWO")()); });
    await flush();
    expect(cards()).toHaveLength(2);
    expect(host!.textContent).not.toContain(EN["v4.maps.empty"]);
    await act(async () => root!.unmount());
    host!.remove();
    reads.copies = vi.fn(async () => { throw new Error("lost"); });
    await mount();
    expect(host!.textContent).toContain(EN["v4.maps.empty"]);
  });

  it("a dig of a private copy has no card of its own: the copy's card stands for it; other rows keep theirs", async () => {
    reads.index = { items: [{ ...OWN_QUESTION, answer_id: "a0000000-0000-4000-8000-000000000009", run_ref: "00000000-0000-4000-8000-000000000009",
      question_line: "Look deeper into this part of the answer: Night buses.", private_copy_of: PUBLIC_REF }, OWN_QUESTION],
      open_runs: [], limit: 32, offset: 0, total: 2 };
    reads.copies = vi.fn(listIn("TWO"));
    await mount();
    expect(host!.textContent).toContain("Should our town build a second ferry pier?");
    expect(host!.textContent).not.toContain("Night buses");
    expect(host!.querySelectorAll("[data-maps-list] > li")).toHaveLength(1);
    expect(cards()).toHaveLength(2);
  });

  it("only digs of private copies, the copies' list failing: not told they have nothing; the way to ask stays", async () => {
    reads.index = { items: [{ ...OWN_QUESTION, question_line: "Look deeper into this part of the answer: Night buses.", private_copy_of: PUBLIC_REF }],
      open_runs: [], limit: 32, offset: 0, total: 1 };
    reads.copies = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 500, "x", "SERVER_FAILURE"); });
    await mount();
    expect(host!.textContent).not.toContain("Night buses");
    expect(host!.textContent).not.toContain(EN["v4.maps.empty"]);
    expect(host!.querySelector("[data-maps-ask-only] a")!.textContent).toBe(EN["v4.maps.ask"]);
  });

  it("the website's switch off, no questions: the empty statement at once, as today", async () => {
    await mount(false);
    expect(host!.textContent).toContain(EN["v4.maps.empty"]);
  });

  it("a closed card says the day it is deleted; a card a review changed says so; each card one state line at most", async () => {
    reads.copies = vi.fn(listIn("CLOSED_AND_CHANGED"));
    await mount();
    const lines = cards().map((card) => [...card.querySelectorAll("[data-private-copy-card-state]")].map((line) => line.textContent));
    expect(lines).toEqual([["Closed. It will be deleted on 31 January 2027."], ["Part of the public debate changed after a review."]]);
  });

  it("closed for good and changed by a review: the closed line alone; a card with neither: no state line", async () => {
    reads.copies = vi.fn(async () => {
      const listed = await listIn("CLOSED_AND_CHANGED")() as { copies: Record<string, unknown>[]; more: boolean };
      return { ...listed, copies: [{ ...listed.copies[0], changed_by_review: true }, { ...listed.copies[1], changed_by_review: undefined }] };
    });
    await mount();
    const lines = cards().map((card) => [...card.querySelectorAll("[data-private-copy-card-state]")].map((line) => line.textContent));
    expect(lines).toEqual([["Closed. It will be deleted on 31 January 2027."], []]);
  });

  it("closed for good without a day: one short closed line, not the page's long sentence", async () => {
    reads.copies = vi.fn(async () => {
      const listed = await listIn("CLOSED_AND_CHANGED")() as { copies: Record<string, unknown>[]; more: boolean };
      const { delete_on: _day, closed_at: _at, ...closed } = listed.copies[0]!;
      return { ...listed, copies: [closed] };
    });
    await mount();
    // One short line on the card, never the closed page's long sentence.
    expect(cards()[0]!.querySelector("[data-private-copy-card-state]")!.textContent).toBe("Closed. The public debate was taken off the site.");
    expect(cards()[0]!.textContent).not.toContain(EN["v4.privateCopy.takenDown"]);
  });

  it("the website's switch off: no request, no line, the page as today", async () => {
    reads.copies = vi.fn(listIn("TWO"));
    await mount(false);
    expect(reads.copies).not.toHaveBeenCalled();
    expect(host!.querySelector("[data-private-copies], [data-private-copies-failed], [data-private-copy-card]")).toBeNull();
  });
});
