// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { PrivateCopyDebateSchema, PrivateCopyPageSchema, PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * A person's private copy of a public debate, on the pages: the box "Keep this dig private" on the public page's Dig press (only for a person
 * the server offers it to, unticked every time, nothing of it when the offer read answers 404 or for a visitor), what a kept-private Start
 * sends and where it takes the person, and the copy's own page in every state the stand-in seeds (tools/v4-mock-api/private-copy-seed.ts):
 * the one mark, Delete, the digs' states where they were dug, Try again, the stray, the copy closed for a review and the page taken down.
 * A Dig press inside the copy is never sent as a public dig. The one ask hook is stood in (its own sentences are tested in
 * v4-private-copy-ask.test.tsx); the copy's reads come from the stand-in's own routes.
 */
const lane = vi.hoisted(() => ({
  session: true as boolean,
  push: vi.fn(),
  submit: vi.fn(),
  offer: vi.fn(async (): Promise<unknown> => ({ offered: true })),
  ownCopy: vi.fn(async (): Promise<unknown> => { throw new Error("none"); }),
  readRun: vi.fn(async () => ({ state: "RUNNING", hold_until: null })),
  readRunAnswer: vi.fn(async () => { throw new Error("not settled"); }),
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  planTier: "premium" as "free" | "premium"
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: lane.push, refresh: vi.fn() }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => { if (!lane.session) throw new Error("no session"); },
  contractClient: {
    readPrivateCopyOffer: (...args: unknown[]) => lane.offer(...(args as [])),
    readPrivateCopy: (...args: unknown[]) => lane.ownCopy(...(args as [])),
    readOwnPublicDebate: async () => ({ run_id: null }),
    readPublicDebate: async () => { throw new Error("unused"); },
    readRun: (...args: unknown[]) => lane.readRun(...(args as [])),
    readRunAnswer: (...args: unknown[]) => lane.readRunAnswer(...(args as [])),
    digBrief: (...args: unknown[]) => lane.digBrief(...(args as [])),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: lane.planTier, room: null, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null,
    flagsCrisis: () => false, ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { PrivateCopyPageClient } from "../../apps/ui/app/public/debate/[id]/private-copy/PrivateCopyPageClient.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { privateCopyHref } from "../../apps/ui/lib/v4/privateCopy.js";
import { PUBLIC_REF, PUBLIC_UPDATE_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";
import { COPY_DIG_REFS, COPY_RUNS, createPrivateCopyMock, type PrivateCopyScene } from "../../tools/v4-mock-api/private-copy-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const HOME = messages("home");
const CHROME = messages("chrome");
const AUTH = messages("auth");
const LANE = { catalog: V4, homeCatalog: HOME, newDebateCatalog: {}, locale: "en", crisisCountryHint: null };
const seedPage = () => seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!;
const debate = (): PublicDebate => {
  const { reading_level: _level, ...rest } = PublicDebateSchema.parse(seedPage());
  return rest;
};
const STARTED = { kind: "STARTED", runId: "f6100000-0000-4000-8000-0000000000aa", onPrivateCopy: true };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
/** The signed-in part of the lane is fetched on its own (V4PublicLaneSignedInLazy): a few real turns let it arrive. */
const arrive = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    if (vi.isFakeTimers()) await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    else await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await flush();
  }
};
async function mount(node: ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  await arrive();
  return host;
}
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.click(); }); await flush(); };
const panel = (): HTMLElement => host!.querySelector<HTMLElement>("[data-public-panel]")!;
async function openPlace(place: string): Promise<HTMLElement> {
  const card = host!.querySelector<HTMLElement>(`[data-row="${place}"], [data-row^="${place}@"]`);
  if (card === null) throw new Error(`no card for ${place}`);
  await click(card);
  return panel();
}
/** The map card of the path a dig found, by the words of its line. */
async function openSubSaying(words: string): Promise<HTMLElement> {
  const card = [...host!.querySelectorAll<HTMLElement>("[data-row^='sub:']")].find((one) => (one.textContent ?? "").includes(words));
  if (card === undefined) throw new Error(`no dig path saying ${words}`);
  await click(card);
  return panel();
}
const digOpen = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!;
const startButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>("button[data-dig-brief-start]")!;
const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };
const everyPrivateTrace = (): Element[] => [...host!.querySelectorAll("[data-private-copy-box], [data-private-copy-keep], [data-private-copy-line], [data-private-copy-dig-terms], [data-private-copy-only-you], [data-private-copy-always]")];

beforeEach(() => {
  resetDigKept();
  freshTab();
  resetDigUndo();
  resetPublicDigs();
  lane.session = true;
  lane.push = vi.fn();
  lane.planTier = "premium";
  lane.submit = vi.fn(async () => STARTED);
  lane.offer = vi.fn(async (): Promise<unknown> => ({ offered: true }));
  lane.ownCopy = vi.fn(async (): Promise<unknown> => { throw new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"); });
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  resetDigUndo();
  resetPublicDigs();
  vi.useRealTimers();
});

/** The public page as its server page draws it, with the website's own switch for private copies (on unless said). */
const publicPage = (privateCopyOn = true) => (
  <PublicDebatePageClient debate={debate()} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
    chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} privateCopyOn={privateCopyOn} />
);
/** Every private-copy request the page made. */
const privateCopyRequests = (): number => lane.offer.mock.calls.length + lane.ownCopy.mock.calls.length;

describe("the box \"Keep this dig private\" on the public page's Dig press", () => {
  it("offered: unticked, and unticked again every time the box opens; ticked, the dig's lines say who sees it", async () => {
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    const keep = () => panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!;
    expect(panel().querySelector("[data-private-copy-box]")!.textContent).toBe("Keep this dig private");
    expect(keep().checked).toBe(false);
    expect(panel().querySelector("[data-public-dig-terms]")).not.toBeNull();
    await click(keep());
    expect(keep().checked).toBe(true);
    expect(panel().querySelector("[data-public-dig-terms]")).toBeNull();
    expect(panel().querySelector("[data-private-copy-dig-terms]")!.textContent).toBe(V4["v4.privateCopy.dig.terms"]);
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    // Cancel, then open again: unticked, never remembered.
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-cancel]")!);
    await click(digOpen());
    expect(keep().checked).toBe(false);
    expect(panel().querySelector("[data-public-dig-terms]")).not.toBeNull();
    // The offer is read once for the page; the brief on the public page is asked as before, and asked again as the copy's while the box is
    // ticked (the dig then goes on the copy, whose brief is the only one Start takes for it), then as the page's once it is unticked.
    expect(lane.offer).toHaveBeenCalledTimes(1);
    expect(lane.digBrief.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      { public_ref: PUBLIC_REF, place: "path:p-fares", reads_words_ref: true, before_start_id: expect.any(String) },
      { public_ref: PUBLIC_REF, place: "path:p-fares", keep_private: true, reads_words_ref: true, before_start_id: expect.any(String) },
      { public_ref: PUBLIC_REF, place: "path:p-fares", reads_words_ref: true, before_start_id: expect.any(String) }
    ]);
  });

  it("ticked: Start sends the page's dig with keep_private, takes the person to their copy, and keeps no public dig card", async () => {
    vi.useFakeTimers();
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![2]).toBe("dig");
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", keep_private: true });
    expect(lane.push).toHaveBeenCalledWith(privateCopyHref(PUBLIC_REF));
    expect(host!.querySelector("[data-public-dig-card]")).toBeNull();
  });

  it("ticked, and the dig kept apart from the copy (no on_private_copy): the person still goes to their copy's page", async () => {
    vi.useFakeTimers();
    lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: STARTED.runId, privateCopyNotJoined: true }));
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await click(startButton());
    await undoRunsOut();
    expect(lane.push).toHaveBeenCalledWith(privateCopyHref(PUBLIC_REF));
  });

  /** Starts a ticked dig on "Free fares for everyone", then opens the dig box of "Better service first" while the Undo window counts. */
  async function startThenOpenAnother(): Promise<HTMLTextAreaElement> {
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await click(startButton());
    await openPlace("path:p-service");
    await click(digOpen());
    // A real box, its brief in the no-brief state: the brief's question field is filled in by the page.
    expect(panel().querySelector("[data-public-dig]")!.getAttribute("data-public-dig-place")).toBe("|path:p-service");
    return panel().querySelector<HTMLTextAreaElement>("[data-public-dig] textarea[data-own-words]")!;
  }

  it("ticked, while the person types their own words in another dig box: no move away; the site's note offers the way to the copy", async () => {
    vi.useFakeTimers();
    await mount(publicPage());
    const view = await startThenOpenAnother();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(view, "Half written.");
      view.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect(lane.push).not.toHaveBeenCalled();
    const link = host!.querySelector<HTMLAnchorElement>("[data-private-copy-note-link]")!;
    expect(link.getAttribute("href")).toBe(privateCopyHref(PUBLIC_REF));
    expect(link.closest(".m4Undo, .pd-notes")!.textContent).toContain(V4["v4.privateCopy.startedNote"]);
  });

  it("ticked, with another dig box open but nothing of the person's in it (its brief's words are the page's): the person goes to the copy", async () => {
    vi.useFakeTimers();
    await mount(publicPage());
    const view = await startThenOpenAnother();
    // In the no-brief state the brief's question editor is open, filled by the page with the place's own words: not the person typing.
    expect(panel().querySelector("[data-dig-brief-none]")).not.toBeNull();
    expect(panel().querySelector<HTMLTextAreaElement>("[data-public-dig] textarea[data-dig-brief-edit]")!.value.trim()).not.toBe("");
    expect(view.value).toBe("");
    await undoRunsOut();
    expect(lane.push).toHaveBeenCalledWith(privateCopyHref(PUBLIC_REF));
  });

  it("no copy when the page loaded, then a kept-private Start: the quiet line to the copy shows", async () => {
    vi.useFakeTimers();
    const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: seedPage });
    mock.setScene("ONE_DIG");
    lane.ownCopy = vi.fn()
      .mockRejectedValueOnce(new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"))
      .mockResolvedValue(mock.route("GET", ["private-copies", PUBLIC_REF], null, () => true)!.body) as typeof lane.ownCopy;
    await mount(publicPage());
    expect(host!.querySelector("[data-private-copy-line]")).toBeNull();
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(lane.ownCopy).toHaveBeenCalledTimes(2);
    expect(host!.querySelector("[data-private-copy-line]")).not.toBeNull();
  });

  it("unticked: the dig is public, exactly as before", async () => {
    vi.useFakeTimers();
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toStrictEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick" });
    expect(lane.push).not.toHaveBeenCalled();
  });

  it.each([
    ["the person is not on a paid plan", async () => ({ offered: false }), 2],
    ["the offer read answers 404 (the API does not offer private copies): exactly one request, nothing more", async () => { throw new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"); }, 1],
    ["the offer read fails: nothing more is read", async () => { throw new Error("lost"); }, 1]
  ])("no box and no trace of it when %s", async (_name, offer, requests) => {
    lane.offer = vi.fn(offer as () => Promise<unknown>);
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(everyPrivateTrace()).toEqual([]);
    expect(panel().querySelector("[data-public-dig-terms]")!.textContent).toBe(V4["v4.public.dig.terms"]);
    expect(host!.textContent).not.toContain("private copy");
    expect(privateCopyRequests()).toBe(requests);
  });

  it("the website's switch off: a signed-in person's page makes no private-copy request at all, and shows nothing of it", async () => {
    await mount(publicPage(false));
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(everyPrivateTrace()).toEqual([]);
    expect(privateCopyRequests()).toBe(0);
  });

  it("a visitor who is not signed in: no box, and neither the offer nor the person's copy is read", async () => {
    lane.session = false;
    await mount(publicPage());
    await openPlace("path:p-fares");
    expect(everyPrivateTrace()).toEqual([]);
    expect(privateCopyRequests()).toBe(0);
  });
});

describe("the public page's one quiet line to the person's copy", () => {
  it("a person who keeps a copy of it: one line linking to it, read only after the offer route answered", async () => {
    const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: seedPage });
    mock.setScene("ONE_DIG");
    // A plan that ended: not offered a new private dig, yet the copy is still theirs.
    lane.offer = vi.fn(async (): Promise<unknown> => ({ offered: false }));
    lane.ownCopy = vi.fn(async () => mock.route("GET", ["private-copies", PUBLIC_REF], null, () => true)!.body);
    await mount(publicPage());
    const line = host!.querySelector("[data-private-copy-line]")!;
    // After the answer and the page's buttons, never between the question and the answer.
    expect(line.previousElementSibling).toBe(host!.querySelector("[data-debate-under-answer]"));
    expect(line.textContent).toBe("You have a private copy of this debate.Open your private copy");
    expect(line.querySelector("a")!.getAttribute("href")).toBe(privateCopyHref(PUBLIC_REF));
    expect(host!.querySelectorAll("[data-private-copy-line]")).toHaveLength(1);
  });

  it("anyone else: the own read answers 404 and nothing is drawn", async () => {
    await mount(publicPage());
    expect(lane.ownCopy).toHaveBeenCalledTimes(1);
    expect(host!.querySelector("[data-private-copy-line]")).toBeNull();
  });
});

/** The copy's reads, answered by the stand-in's own routes, parsed as the real client parses them. */
function copyClient(scene: PrivateCopyScene) {
  const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: seedPage });
  mock.setScene(scene);
  const yes = () => true;
  const answered = (answer: ReturnType<typeof mock.route>) => {
    if (answer === null || answer.status >= 400) {
      const body = answer?.body as { error?: string } | undefined;
      throw new ContractHttpError("HTTP_ERROR" as never, answer?.status ?? 404, "x", body?.error ?? null);
    }
    return answer.body;
  };
  return {
    mock,
    readPrivateCopy: vi.fn(async (ref: string) => PrivateCopyPageSchema.parse(answered(mock.route("GET", ["private-copies", ref], null, yes)))),
    readPrivateCopyDebate: vi.fn(async (ref: string) => PrivateCopyDebateSchema.parse(answered(mock.route("GET", ["private-copies", ref, "debate"], null, yes)))),
    retryPrivateCopyDig: vi.fn(async (ref: string, run: string) => mock.route("POST", ["private-copies", ref, "digs", run, "retry"], null, yes)!.body as never),
    deletePrivateCopy: vi.fn(async (ref: string) => mock.route("DELETE", ["private-copies", ref], { step_up_grant: "g" }, yes)!.body as never)
  };
}

async function copyPage(scene: PrivateCopyScene) {
  const client = copyClient(scene);
  await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
    chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
  return client;
}
const marks = () => [...host!.querySelectorAll("[data-private-copy-mark]")];
/** The tab comes back to the front: the copy is read again. */
const visible = async (): Promise<void> => { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); await arrive(); };

describe("the copy's page", () => {
  it("the same view as the public debate, marked once at the top, with its Delete and the date it was made from under the answer; no Report a problem", async () => {
    await copyPage("ONE_DIG");
    expect(marks()).toHaveLength(1);
    expect(marks()[0]!.textContent).toBe("Private copy · only you see this");
    expect(host!.querySelector("[data-debate-head] [data-private-copy-mark]")).not.toBeNull();
    expect(host!.querySelector("[data-private-copy-delete-open]")!.textContent).toBe("Delete");
    expect(host!.querySelector("[data-private-copy-as-of]")!.textContent).toBe("Made from the public debate as it was on 3 December 2026.");
    // The way back to the public debate, on the line beside its date.
    expect(host!.querySelector("[data-private-copy-mark-row] [data-private-copy-back]")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}`);
    expect(host!.querySelector("[data-debate-title]")!.textContent).toBe(debate().question);
    // The private dig's change is where the public debate's path is.
    const path = await openPlace("path:p-service");
    expect(path.textContent).toContain("most of all for night buses");
    expect(host!.querySelector("[data-public-flag]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-strays], [data-private-copy-running]")).toBeNull();
  });

  it("the head says it is private and never that it is public; the answer stands right under it and the AI notice, then the copy's own block", async () => {
    await copyPage("ONE_DIG");
    const head = host!.querySelector<HTMLElement>("[data-debate-head]")!;
    // Not the public page's line ("Public debate, by ..., published ..."), nor its globe's place, nor the name of the public debate's author.
    expect(head.textContent).toBe(`${debate().question}Private copy · only you see this`);
    expect(head.querySelector("[data-public-byline], [data-public-votes]")).toBeNull();
    const parts = [...host!.querySelectorAll("[data-debate-title], [data-private-copy-mark], .aiNotice, .m4AnswerCard, [data-private-copy-delete-open], [data-private-copy-as-of], .mp-map")]
      .map((part) => part.matches(".aiNotice") ? "AI notice" : part.matches(".m4AnswerCard") ? "answer" : part.matches(".mp-map") ? "map"
        : [...part.attributes].map((attribute) => attribute.name).find((name) => name.startsWith("data-")));
    expect(parts).toEqual(["data-debate-title", "data-private-copy-mark", "AI notice", "answer", "data-private-copy-delete-open", "data-private-copy-as-of", "map"]);
    // Right after the answer, nothing between the two.
    expect(host!.querySelector("[data-debate-under-answer]")!.previousElementSibling).toBe(host!.querySelector("[data-public-answer]"));
  });

  it("a Dig press inside the copy says it is private, shows no box, and never says it will be public", async () => {
    await copyPage("ONE_DIG");
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(panel().querySelector("[data-private-copy-always]")!.textContent).toBe("Digs on your private copy are always private.");
    expect(panel().querySelector("[data-private-copy-keep]")).toBeNull();
    expect(panel().querySelector("[data-public-dig-terms]")).toBeNull();
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    expect(lane.offer).not.toHaveBeenCalled();
    // The copy's own brief is asked: marked as for the copy, so the server writes it from the copy's text and signs it for the copy.
    expect(lane.digBrief.mock.calls.map((call) => (call as unknown[])[0])).toEqual([{ public_ref: PUBLIC_REF, place: "path:p-fares", keep_private: true,
      reads_words_ref: true, before_start_id: expect.any(String) }]);
    expect(panel().querySelector("[data-dig-brief-start]")).not.toBeNull();
  });

  it("is never sent as a public dig: on the debate's own path, on a public dig's path, and under the person's private finding", async () => {
    vi.useFakeTimers();
    const client = await copyPage("UNDER_FINDING");
    // The debate's own path: the page's dig asked to be kept private.
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(startButton());
    await undoRunsOut();
    // A path a public dig found: kept private, named by that public dig.
    await openSubSaying("Small towns behave like large cities");
    await click(digOpen());
    await click(startButton());
    await undoRunsOut();
    // A path the person's own private dig found: a dig of that private dig's own debate, at the same place.
    await openSubSaying("Night buses every 15 minutes");
    expect(panel().textContent).toContain("Lit, staffed stops bring night riders");
    await click(digOpen());
    await click(startButton());
    await undoRunsOut();
    const sent = lane.submit.mock.calls.map((call) => call[3]);
    expect(sent).toEqual([
      { public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", keep_private: true },
      { public_ref: PUBLIC_REF, dig_ref: PUBLIC_UPDATE_REF, places: ["path:p-towns"], mode: "quick", keep_private: true },
      { parent_run_id: COPY_RUNS.under, places: ["path:p-stops"], mode: "quick" }
    ]);
    for (const parent of sent as Array<Record<string, unknown>>) expect(parent.keep_private === true || typeof parent.parent_run_id === "string").toBe(true);
    // The page reads the copy again after each Start, and stays.
    expect(client.readPrivateCopy.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(lane.push).not.toHaveBeenCalled();
    // Each place's brief was the copy's: on the debate's own path, on the public dig's path (named by that public dig), and under the person's
    // private finding (named by that dig's own row on the copy). None was ever asked as the public page's.
    expect(lane.digBrief.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      { public_ref: PUBLIC_REF, place: "path:p-fares", keep_private: true, reads_words_ref: true, before_start_id: expect.any(String) },
      { public_ref: PUBLIC_REF, dig_ref: PUBLIC_UPDATE_REF, place: "path:p-towns", keep_private: true, reads_words_ref: true, before_start_id: expect.any(String) },
      { public_ref: PUBLIC_REF, dig_ref: COPY_DIG_REFS.under, place: "path:p-stops", keep_private: true, reads_words_ref: true, before_start_id: expect.any(String) }
    ]);
  });

  it("the copy's brief: shown in the Dig press as on any page, and its signed lines go with the dig, which is still never public", async () => {
    vi.useFakeTimers();
    const brief = { goal_question: "Which night routes would people actually ride?", candidates: ["The hospital route", "The station route"],
      done_when: "Each route has a reason it would or would not be ridden.", already_found: [], questions: [], needs_facts: false,
      note_for_debaters: "Weigh the two routes against each other." };
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief, words_ref: "copy-brief-words.signed" }));
    await copyPage("ONE_DIG");
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(panel().querySelector("[data-dig-brief-goal]")!.textContent).toBe(brief.goal_question);
    await click(startButton());
    await undoRunsOut();
    const [question, , kind, parent, , , startLane] = lane.submit.mock.calls[0] as unknown[];
    expect(kind).toBe("dig");
    expect(parent).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", keep_private: true });
    expect(String(question)).toContain(brief.goal_question);
    expect(startLane).toMatchObject({ digBriefRef: "copy-brief-words.signed" });
  });

  const AGAIN_BRIEF = { goal_question: "Which night routes would people actually ride?", candidates: ["The hospital route", "The station route"],
    done_when: "Each route has a reason it would or would not be ridden.", already_found: [], questions: [], needs_facts: false,
    note_for_debaters: "Weigh the two routes against each other." };
  const PREPARED_AGAIN = V4["v4.digBrief.preparedAgain"]!;
  const againLine = (): string | null => panel().querySelector("[data-dig-brief-again]")?.textContent ?? null;
  /** Opens the copy's (or the page's) dig box on "Free fares", its brief shown, and presses Start: Start finds the brief out of date. */
  async function staleOnce(page: () => Promise<unknown>): Promise<void> {
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.dig.failed"], startPathsStale: true }));
    await page();
    await openPlace("path:p-fares");
    await click(digOpen());
    await arrive();
    expect(lane.digBrief).toHaveBeenCalledTimes(1);
    await click(startButton());
    await undoRunsOut();
  }

  it("Start finds the copy's brief out of date: asked again once; the new line only once the fresh brief is shown; a second refusal does not loop", async () => {
    vi.useFakeTimers();
    let arrived: ((value: unknown) => void) | null = null;
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief: AGAIN_BRIEF, words_ref: "copy-brief-words.signed" }));
    lane.digBrief.mockImplementationOnce(async () => ({ source: "AI", brief: AGAIN_BRIEF, words_ref: "copy-brief-words.signed" }))
      .mockImplementationOnce(() => new Promise((resolve) => { arrived = resolve; }));
    await staleOnce(() => copyPage("ONE_DIG"));
    // Asked again with the same request; nothing started; while it is asked, the usual waiting line and nothing about pressing Start.
    expect(lane.submit).toHaveBeenCalledTimes(1);
    expect(lane.digBrief).toHaveBeenCalledTimes(2);
    expect((lane.digBrief.mock.calls as unknown[][]).map((call) => call[0])).toEqual([0, 1].map(() => ({ public_ref: PUBLIC_REF, place: "path:p-fares",
      keep_private: true, reads_words_ref: true, before_start_id: expect.any(String) })));
    expect(panel().querySelector("[data-dig-brief-waiting]")).not.toBeNull();
    expect(panel().textContent).not.toContain(PREPARED_AGAIN);
    expect(panel().querySelector("[data-public-dig] .err")).toBeNull();
    // The fresh brief arrives and is shown: now the line says it was prepared again.
    await act(async () => { arrived!({ source: "AI", brief: AGAIN_BRIEF, words_ref: "copy-brief-words.fresh" }); });
    await arrive();
    expect(panel().querySelector("[data-dig-brief-goal]")!.textContent).toBe(AGAIN_BRIEF.goal_question);
    expect(againLine()).toBe(PREPARED_AGAIN);
    // Refused the same way with the fresh brief: the plain line, the brief not asked a third time, and its line gone.
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(lane.submit).toHaveBeenCalledTimes(2);
    expect(lane.digBrief).toHaveBeenCalledTimes(2);
    expect(againLine()).toBeNull();
    expect(panel().querySelector("[data-public-dig] .err")!.textContent).toBe(V4["v4.dig.failed"]);
    expect(panel().textContent).not.toContain(PREPARED_AGAIN);
    expect(lane.push).not.toHaveBeenCalled();
  });

  it("the brief asked again is refused (the place changed after the copy was made): that refusal's own sentence, and nothing says to press Start", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief: AGAIN_BRIEF }));
    lane.digBrief.mockImplementationOnce(async () => ({ source: "AI", brief: AGAIN_BRIEF }))
      .mockImplementationOnce(async () => { throw new ContractHttpError("CONFLICT" as never, 409, "KEEP_PRIVATE_PLACE_NEWER", "KEEP_PRIVATE_PLACE_NEWER"); });
    await staleOnce(() => copyPage("ONE_DIG"));
    await arrive();
    expect(panel().querySelector("[data-dig-brief-refused]")!.textContent).toBe(V4["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_NEWER"]);
    expect(againLine()).toBeNull();
    expect(panel().querySelector("[data-dig-brief-start]")).toBeNull();
    expect(panel().textContent).not.toContain("press “Start the dig” again");
  });

  it("the brief asked again comes back with no brief: the plain line beside the point's own words, never \"press “Start the dig” again\"", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief: AGAIN_BRIEF }));
    lane.digBrief.mockImplementationOnce(async () => ({ source: "AI", brief: AGAIN_BRIEF })).mockImplementationOnce(async () => ({ source: "NONE" }));
    await staleOnce(() => copyPage("ONE_DIG"));
    await arrive();
    expect(panel().querySelector("[data-dig-brief-none]")).not.toBeNull();
    expect(againLine()).toBe(V4["v4.dig.failed"]);
    expect(panel().textContent).not.toContain("press “Start the dig” again");
  });

  it("any other refusal of a dig pressed from its brief keeps the brief: it is not asked again", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief: AGAIN_BRIEF }));
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_NEWER"] }));
    await copyPage("ONE_DIG");
    await openPlace("path:p-fares");
    await click(digOpen());
    await arrive();
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(lane.digBrief).toHaveBeenCalledTimes(1);
    expect(panel().querySelector("[data-public-dig] .err")!.textContent).toBe(V4["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_NEWER"]);
    expect(againLine()).toBeNull();
  });

  it("with the website's switch off, a public dig's brief found out of date: asked again once, the plain line, and never the copy's sentence", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief: AGAIN_BRIEF }));
    const never = (): void => { expect(document.body.textContent).not.toContain(PREPARED_AGAIN); };
    lane.submit = vi.fn(async () => {
      never();
      return { kind: "REFUSED", message: V4["v4.dig.failed"], startPathsStale: true };
    });
    await mount(publicPage(false));
    await openPlace("path:p-fares");
    await click(digOpen());
    await arrive();
    never();
    expect(lane.offer).not.toHaveBeenCalled();
    await click(startButton());
    await undoRunsOut();
    never();
    await arrive();
    expect(lane.digBrief).toHaveBeenCalledTimes(2);
    expect(lane.digBrief.mock.calls.every((call) => !("keep_private" in ((call as unknown[])[0] as object)))).toBe(true);
    expect(againLine()).toBe(V4["v4.dig.failed"]);
    never();
    // Refused the same way again: the plain line, no third ask, and still never the copy's sentence.
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(lane.digBrief).toHaveBeenCalledTimes(2);
    expect(panel().querySelector("[data-public-dig] .err")!.textContent).toBe(V4["v4.dig.failed"]);
    never();
  });

  it("on the public page with the box ticked (the dig going on her copy), the copy's sentence once the fresh brief is shown", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "AI", brief: AGAIN_BRIEF }));
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.dig.failed"], startPathsStale: true }));
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(panel().querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await arrive();
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(againLine()).toBe(PREPARED_AGAIN);
  });

  it("a copy's brief Start would refuse (the place changed after the copy was made): said at once in Start's own words, and nothing can start", async () => {
    lane.digBrief = vi.fn(async (): Promise<unknown> => {
      throw new ContractHttpError("CONFLICT" as never, 409, "KEEP_PRIVATE_PLACE_NEWER", "KEEP_PRIVATE_PLACE_NEWER");
    });
    await copyPage("ONE_DIG");
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(panel().querySelector("[data-dig-brief-refused]")!.textContent).toBe(V4["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_NEWER"]);
    expect(panel().querySelector("[data-dig-brief-start]")).toBeNull();
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("a copy's brief that could not be made just now: no brief, and the point's own words to dig with, as on any page", async () => {
    lane.digBrief = vi.fn(async (): Promise<unknown> => {
      throw new ContractHttpError("UNAVAILABLE" as never, 503, "PRIVATE_COPY_UNAVAILABLE", "PRIVATE_COPY_UNAVAILABLE");
    });
    await copyPage("ONE_DIG");
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(panel().querySelector("[data-dig-brief-none]")).not.toBeNull();
    expect(panel().querySelector("[data-dig-brief-start]")).not.toBeNull();
  });

  it("a dig still running: the line under the mark, its state where it was dug, and Delete says to wait", async () => {
    await copyPage("RUNNING");
    expect(host!.querySelector("[data-private-copy-running]")!.textContent).toBe("A dig on this copy is still being written.");
    const path = await openPlace("path:p-targeted");
    const state = path.querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state.getAttribute("data-private-copy-dig-state")).toBe("RUNNING");
    expect(state.textContent).toContain("Your private dig is still being written.");
    expect(state.querySelector("[data-private-copy-retry]")).toBeNull();
    // A private dig has no page of its own: nothing to open from its state.
    expect(state.querySelector("a")).toBeNull();
    await click(host!.querySelector<HTMLButtonElement>("[data-private-copy-delete-open]")!);
    expect(document.querySelector("[data-private-copy-delete-running]")!.textContent).toBe(V4["v4.privateCopy.delete.digRunning"]);
    expect(document.querySelector("[data-private-copy-delete-press]")).toBeNull();
  });

  it("a dig that did not finish and can be tried again: Try again re-opens it, and the page reads it running", async () => {
    const client = await copyPage("NOT_FINISHED");
    const path = await openPlace("path:p-targeted");
    const state = () => panel().querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state().textContent).toContain("This private dig did not finish.");
    await click(state().querySelector<HTMLButtonElement>("[data-private-copy-retry]")!);
    await arrive();
    expect(client.retryPrivateCopyDig).toHaveBeenCalledWith(PUBLIC_REF, COPY_RUNS.third);
    expect(state().getAttribute("data-private-copy-dig-state")).toBe("RUNNING");
    expect(path.isConnected).toBe(true);
  });

  it("a dig that did not finish and cannot be tried again: says so, with no Try again", async () => {
    await copyPage("CANNOT_RETRY");
    const state = (await openPlace("path:p-targeted")).querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state.querySelector("[data-private-copy-dig-final]")!.textContent).toBe("It cannot be tried again.");
    expect(state.querySelector("[data-private-copy-retry]")).toBeNull();
  });

  it("a dig that did not finish says why in plain words, never its code, and has no link to a page of its own", async () => {
    await copyPage("NOT_FINISHED");
    const state = (await openPlace("path:p-targeted")).querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state.querySelector("[data-private-copy-dig-why]")!.textContent).toBe(V4["v4.privateCopy.notWritten"]);
    expect(state.textContent).not.toContain("HELD_COPY");
    expect(state.querySelector("a")).toBeNull();
  });

  it("a rewrite kept with the mark \"not checked\" on the copy shows the same mark the public page shows for such a row", async () => {
    const client = copyClient("ONE_DIG");
    const plain = client.readPrivateCopyDebate.getMockImplementation()!;
    client.readPrivateCopyDebate.mockImplementation(async (ref: string) => {
      const read = await plain(ref);
      return PrivateCopyDebateSchema.parse({ ...read, debate: { ...read.debate, contributions: read.debate.contributions.map((row) => ({ ...row, not_checked: true })) } });
    });
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    const path = await openPlace("path:p-service");
    expect(path.querySelector("[data-rewrite-not-checked]")!.textContent).toBe(V4["v4.answer.notChecked"]);
    await act(async () => root?.unmount());
    host?.remove();
    await copyPage("ONE_DIG");
    expect((await openPlace("path:p-service")).querySelector("[data-rewrite-not-checked]")).toBeNull();
  });

  it("the private copy of a page with an unchecked answer shows the sentence too", async () => {
    const thing = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
    for (const unchecked of [true, false]) {
      const client = copyClient("ONE_DIG");
      const plain = client.readPrivateCopyDebate.getMockImplementation()!;
      client.readPrivateCopyDebate.mockImplementation(async (ref: string) => {
        const read = await plain(ref);
        return PrivateCopyDebateSchema.parse({ ...read, debate: { ...read.debate, end_game: { ...thing, ...(unchecked ? { unchecked: true } : {}) } } });
      });
      await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
        chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
      const card = host!.querySelector("[data-public-answer] section[data-end-game]")!;
      expect(card.textContent).toContain(thing.title);
      expect([...host!.querySelectorAll("[data-answer-unchecked]")].map((line) => line.textContent)).toEqual(unchecked ? [V4["v4.answer.uncheckedByAny"]] : []);
      await act(async () => root?.unmount());
      host?.remove();
    }
  });

  it("on the copy, the person's own digs are named as their private digs; public digs keep their makers' names", async () => {
    await copyPage("UNDER_FINDING");
    const path = await openPlace("path:p-service");
    expect(path.querySelector("[data-private-copy-own-added]")!.textContent).toBe("Your private dig added to this on 4 December");
    expect(path.textContent).not.toContain("A contributor added");
    expect([...host!.querySelectorAll("[data-public-dig-from]")].map((one) => one.textContent)).toContain("From your private dig");
    const sub = await openSubSaying("Night buses every 15 minutes");
    expect(sub.querySelector("[data-public-dig-from]")!.textContent).toBe("From your private dig");
    const towns = await openSubSaying("Small towns behave like large cities");
    expect(towns.querySelector("[data-public-dig-from]")!.textContent).toBe("From Quiet Heron's dig");
  });

  it.each([["NOT_ENDED"], ["WRITTEN"], ["NOT_REOPENABLE"], ["NO_MORE"], ["RUNNING"], ["HIDDEN"], ["UNAVAILABLE"], ["FAILED"]] as const)(
    "Try again answered %s: its own sentence where the dig shows; the copy is read again unless nothing could have changed", async (answer) => {
      const client = copyClient("NOT_FINISHED");
      client.retryPrivateCopyDig.mockImplementation(async () => {
        if (answer === "FAILED") throw new Error("lost");
        if (answer === "UNAVAILABLE") throw new ContractHttpError("SERVER_FAILURE", 503, "x", "PRIVATE_COPY_UNAVAILABLE");
        return { state: answer } as never;
      });
      await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
        chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
      const reads = client.readPrivateCopy.mock.calls.length;
      await openPlace("path:p-targeted");
      const state = () => panel().querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
      await click(state().querySelector<HTMLButtonElement>("[data-private-copy-retry]")!);
      await arrive();
      expect(state().querySelector("[data-private-copy-retried]")!.textContent).toBe(V4[`v4.privateCopy.retried.${answer}`]);
      expect(client.readPrivateCopy.mock.calls.length).toBe(answer === "FAILED" || answer === "UNAVAILABLE" ? reads : reads + 1);
    });

  it("Try again that could not get the dig ready (503): its own sentence, not the lost one, and the button can be pressed again", async () => {
    const client = copyClient("NOT_FINISHED");
    client.retryPrivateCopyDig.mockImplementationOnce(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "x", "PRIVATE_COPY_UNAVAILABLE"); });
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    await openPlace("path:p-targeted");
    const state = () => panel().querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    await click(state().querySelector<HTMLButtonElement>("[data-private-copy-retry]")!);
    await arrive();
    expect(state().querySelector("[data-private-copy-retried]")!.textContent)
      .toBe("We could not get your dig ready just now. Nothing was used up. Please try again in a moment.");
    expect(V4["v4.privateCopy.retried.UNAVAILABLE"]).not.toBe(V4["v4.privateCopy.retried.FAILED"]);
    const button = state().querySelector<HTMLButtonElement>("[data-private-copy-retry]")!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-busy")).toBeNull();
    await click(button);
    await arrive();
    expect(client.retryPrivateCopyDig).toHaveBeenCalledTimes(2);
  });

  describe("after a team review", () => {
    const changed = () => host!.querySelector("[data-debate-head] [data-private-copy-changed-by-review]");
    const hidden = () => host!.querySelector("[data-debate-head] [data-private-copy-hidden-by-review]");
    const CHANGED = "Our team reviewed the public debate, and part of it changed. Your copy shows the debate as it is now. Your digs were made before that.";
    const HIDDEN_TWO = "Digs of yours that are hidden because the part they were made on was removed: 2. What they changed above them, the main answer included, is hidden with them. They come back if that part is put back.";

    it("a review that changed the public debate after the digs: its one line at the mark, and no hidden line", async () => {
      await copyPage("REVIEW_CHANGED");
      expect(changed()!.textContent).toBe(CHANGED);
      expect(hidden()).toBeNull();
    });

    it("two digs hidden by a review: the line counting them, and no changed line", async () => {
      await copyPage("REVIEW_HIDDEN");
      expect(hidden()!.textContent).toBe(HIDDEN_TWO);
      expect(changed()).toBeNull();
    });

    it("both: both lines, the change first", async () => {
      await copyPage("REVIEW_BOTH");
      const lines = [...host!.querySelectorAll("[data-debate-head] [data-private-copy-changed-by-review], [data-debate-head] [data-private-copy-hidden-by-review]")];
      expect(lines.map((line) => line.textContent)).toEqual([CHANGED, HIDDEN_TWO]);
    });

    it("nothing a review did: neither line", async () => {
      await copyPage("ONE_DIG");
      expect([changed(), hidden()]).toEqual([null, null]);
    });

    it("closed for good with the day it is deleted: the sentence with that day (a month's end); without the day, today's sentence", async () => {
      await copyPage("CLOSED_DATED");
      expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent)
        .toBe("The public debate was taken off the site because it contained content our Terms don't allow. Your private copy is built on that debate, so it is closed too. This is about the public debate, not about anything you wrote. We will delete your copy, with every dig on it, on 31 January 2027. You can delete it sooner.");
      await act(async () => root?.unmount());
      host?.remove();
      await copyPage("TAKEN_DOWN");
      expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.takenDown"]);
    });

    it("Try again on a dig a review hid meanwhile: its sentence at the mark, the copy read again, the dig gone and counted as hidden", async () => {
      const client = await copyPage("RETRY_HIDDEN");
      await openPlace("path:p-targeted");
      const state = () => panel().querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`);
      await click(state()!.querySelector<HTMLButtonElement>("[data-private-copy-retry]")!);
      await arrive();
      await arrive();
      expect(host!.querySelector("[data-private-copy-retried-hidden]")!.textContent)
        .toBe("This dig is hidden because the part it was made on was removed after a review. Nothing was started.");
      expect(client.readPrivateCopy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(host!.querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)).toBeNull();
      expect(hidden()!.textContent).toContain(": 1.");
    });
  });

  it("digs that did not finish: one count line at the mark", async () => {
    await copyPage("NOT_FINISHED");
    expect(host!.querySelector("[data-private-copy-mark-row] [data-private-copy-unfinished]")!.textContent)
      .toBe("Digs on this copy that did not finish: 1. Each one says so where it was dug.");
    await act(async () => root?.unmount());
    host?.remove();
    await copyPage("ONE_DIG");
    expect(host!.querySelector("[data-private-copy-unfinished]")).toBeNull();
  });

  it("a dig under a public dig's path, named by that public dig: it shows in that path's own box, not in the path above it", async () => {
    await copyPage("UNDER_PUBLIC");
    const sub = await openSubSaying("Small towns behave like large cities");
    const state = sub.querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state.getAttribute("data-private-copy-dig-state")).toBe("NOT_WRITTEN");
    expect(state.querySelector("[data-private-copy-retry]")).not.toBeNull();
    expect((await openPlace("path:p-fares")).querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)).toBeNull();
  });

  it("the same dig when the dig above it cannot be named: it shows in the box of the debate's own path it hangs under", async () => {
    const client = copyClient("UNDER_PUBLIC");
    const read = client.readPrivateCopy.getMockImplementation()!;
    client.readPrivateCopy.mockImplementation(async (ref: string) => {
      const page = await read(ref);
      return { ...page, digs: page.digs.map(({ under_ref: _under, ...dig }) => dig) };
    });
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    const state = (await openPlace("path:p-fares")).querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state.getAttribute("data-private-copy-dig-state")).toBe("NOT_WRITTEN");
  });

  it("a dig whose place the view does not draw at all: it shows at the question's panel", async () => {
    const client = copyClient("NOT_FINISHED");
    const read = client.readPrivateCopy.getMockImplementation()!;
    client.readPrivateCopy.mockImplementation(async (ref: string) => {
      const page = await read(ref);
      return { ...page, digs: page.digs.map((dig) => (dig.run_ref === COPY_RUNS.third ? { run_ref: dig.run_ref, state: dig.state, can_retry: true, position_ref: "p-nowhere" } : dig)) };
    });
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    const question = host!.querySelector<HTMLElement>(".m4MapRoot [data-row], [data-row='root']");
    if (question !== null && panel().getAttribute("data-public-panel") !== "root") await click(question);
    expect(panel().getAttribute("data-public-panel")).toBe("root");
    expect(panel().querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)).not.toBeNull();
    expect(panel().querySelector(`[data-private-copy-dig='${COPY_RUNS.third}'] a`)).toBeNull();
    expect((await openPlace("path:p-targeted")).querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)).toBeNull();
  });

  it("a re-read that fails keeps the copy and what the person typed on screen, and the next re-read shows the copy as it is then", async () => {
    const client = await copyPage("RUNNING");
    await openPlace("path:p-fares");
    await click(digOpen());
    const view = () => panel().querySelector<HTMLTextAreaElement>("[data-public-dig] textarea[data-own-words]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(view(), "My half-written view.");
      view().dispatchEvent(new Event("input", { bubbles: true }));
    });
    client.readPrivateCopy.mockRejectedValueOnce(new Error("lost"));
    await visible();
    expect(host!.querySelector("[data-private-copy-note]")).toBeNull();
    expect(marks()).toHaveLength(1);
    expect(view().value).toBe("My half-written view.");
    // Nothing stays stopped: the next read shows what the copy is now (here, a dig kept apart with it).
    client.mock.setScene("STRAY");
    const before = client.readPrivateCopy.mock.calls.length;
    await visible();
    expect(client.readPrivateCopy.mock.calls.length).toBe(before + 1);
    expect(host!.querySelector("[data-private-copy-strays]")).not.toBeNull();
  });

  it("a re-read that finds the session ended hides the copy behind the sign-in note; signed in again, the next read shows it", async () => {
    const client = await copyPage("ONE_DIG");
    client.readPrivateCopy.mockRejectedValueOnce(new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"));
    await visible();
    expect(host!.querySelector("[data-private-copy-note='signed-out']")!.textContent).toContain(V4["v4.privateCopy.signedOut"]);
    expect(marks()).toEqual([]);
    expect(host!.textContent).not.toContain("night buses");
    await visible();
    expect(marks()).toHaveLength(1);
  });

  it("Try again on a copy deleted elsewhere (404): the page reads again and says there is none", async () => {
    const client = await copyPage("NOT_FINISHED");
    await openPlace("path:p-targeted");
    client.retryPrivateCopyDig.mockRejectedValueOnce(new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"));
    client.mock.setScene("OFFERED");
    await click(panel().querySelector<HTMLButtonElement>(`[data-private-copy-dig='${COPY_RUNS.third}'] [data-private-copy-retry]`)!);
    await arrive();
    expect(host!.querySelector("[data-private-copy-note='none']")).not.toBeNull();
  });

  it("only digs kept apart, and no copy (a first kept-private dig that could not join): their line and Delete, no sentence about a copy", async () => {
    const client = copyClient("STRAY");
    client.readPrivateCopy.mockImplementation(async () => ({ page_state: "OPEN" as const, copy: null, digs: [], strays: [{ run_ref: COPY_RUNS.stray }],
      waiting: false, delete_target: COPY_RUNS.stray }));
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    expect(host!.querySelector("[data-private-copy-closed-line]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-strays]")!.textContent).toContain("Digs that could not join this copy: 1.");
    expect(host!.querySelector("[data-private-copy-delete-open]")).not.toBeNull();
    expect(host!.textContent).not.toContain("no longer there");
    expect(client.readPrivateCopyDebate).not.toHaveBeenCalled();
  });

  it("only digs kept apart, or a dig being reserved, on a debate closed for good: the day they are deleted is said, with their line and Delete", async () => {
    for (const left of [{ strays: [{ run_ref: COPY_RUNS.stray }], waiting: false }, { strays: [], waiting: true }]) {
      const client = copyClient("STRAY");
      client.readPrivateCopy.mockImplementation(async () => ({ page_state: "TAKEN_DOWN" as const, copy: null, digs: [], ...left,
        delete_target: COPY_RUNS.stray, closed_at: "2027-01-01T08:00:00.000Z", delete_on: "2027-01-31" }));
      await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
        chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
      expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent)
        .toBe("The public debate was taken off the site because it contained content our Terms don't allow. Your private copy is built on that debate, so it is closed too. This is about the public debate, not about anything you wrote. We will delete your copy, with every dig on it, on 31 January 2027. You can delete it sooner.");
      expect(host!.querySelector("[data-private-copy-strays]") !== null).toBe(left.strays.length > 0);
      expect(host!.querySelector("[data-private-copy-delete-open]")).not.toBeNull();
      expect(client.readPrivateCopyDebate).not.toHaveBeenCalled();
      await act(async () => root?.unmount());
      host?.remove();
    }
  });

  /** The page's Delete, pressed through the security check (a password and code), with the stand-in's sign-in pieces. */
  async function deleteThroughPage(client: ReturnType<typeof copyClient>): Promise<void> {
    Object.assign(client, {
      authMethods: vi.fn(async () => ({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] })),
      stepUp: vi.fn(async () => ({ status: "step_up_complete", csrf_token: "c".repeat(43),
        step_up_grant: { action: "DELETE_PRIVATE_DEBATE", target_run_id: COPY_RUNS.first, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } }))
    });
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    await click(host!.querySelector<HTMLButtonElement>("[data-private-copy-delete-open]")!);
    await click(document.querySelector<HTMLInputElement>("[data-private-copy-delete-ack]")!);
    await click(document.querySelector<HTMLButtonElement>("[data-private-copy-delete-press]")!);
    const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((one) => one.textContent === words)!;
    await click(button(AUTH["auth.security.passwordMethod"]!.split(/\s+·\s+/u).join(", ")));
    for (const [name, value] of [["security-password", "test-password"], ["security-code", "123456"]] as const) {
      const field = document.querySelector<HTMLInputElement>(`[name=${name}]`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await arrive();
  }

  it("Delete that deletes: the page says so, with focus on that sentence", async () => {
    await deleteThroughPage(copyClient("ONE_DIG"));
    const note = host!.querySelector("[data-private-copy-note='deleted']")!;
    expect(note.textContent).toContain(V4["v4.privateCopy.delete.DELETED"]);
    expect(document.activeElement).toBe(note.querySelector("h1"));
  });

  it("Delete that finds nothing to delete (deleted elsewhere): the page says the copy was deleted, with focus on that sentence", async () => {
    const client = copyClient("ONE_DIG");
    client.deletePrivateCopy.mockImplementation(async () => { client.mock.setScene("OFFERED"); return { state: "NOT_FOUND", dig_count: 0 } as never; });
    await deleteThroughPage(client);
    const note = host!.querySelector("[data-private-copy-note='deleted']")!;
    expect(note.textContent).toContain(V4["v4.privateCopy.delete.DELETED"]);
    expect(document.activeElement).toBe(note.querySelector("h1"));
  });

  it("Delete refused because a review began after the page was read: the page reads again and shows the review's closed state", async () => {
    const client = copyClient("ONE_DIG");
    client.deletePrivateCopy.mockImplementation(async () => { client.mock.setScene("UNDER_REVIEW"); return { state: "WAIT_REVIEW", dig_count: 0 } as never; });
    await deleteThroughPage(client);
    await arrive();
    expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.underReview"]);
    expect(host!.querySelector("[data-private-copy-delete-open]")).toBeNull();
  });

  it("a dig that could not join the copy: one plain line near the mark", async () => {
    await copyPage("STRAY");
    expect(host!.querySelector("[data-private-copy-mark-row] [data-private-copy-strays]")!.textContent)
      .toBe("Digs that could not join this copy: 1. They are kept as your own debates, and Delete removes them too.");
  });

  it("under a team review: closed, said plainly, nothing of the copy shown, and no Delete", async () => {
    const client = await copyPage("UNDER_REVIEW");
    expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.underReview"]);
    expect(host!.querySelector("[data-debate-head]")).toBeNull();
    expect(host!.textContent).not.toContain("night buses");
    expect(marks()).toHaveLength(1);
    expect(host!.querySelector("[data-private-copy-delete], [data-private-copy-delete-open]")).toBeNull();
    expect(client.readPrivateCopyDebate).not.toHaveBeenCalled();
  });

  it("the copy's debate read answers that a review began (409): the same sentence, and no Delete", async () => {
    const client = copyClient("ONE_DIG");
    client.readPrivateCopyDebate.mockRejectedValue(new ContractHttpError("HTTP_ERROR" as never, 409, "x", "PRIVATE_COPY_UNDER_REVIEW"));
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.underReview"]);
    expect(host!.querySelector("[data-private-copy-delete-open]")).toBeNull();
  });

  it("the public debate taken down: said plainly, no text, Delete kept", async () => {
    await copyPage("TAKEN_DOWN");
    expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.takenDown"]);
    expect(host!.querySelector("[data-debate-head]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-as-of]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-delete-open]")).not.toBeNull();
    // The public debate is gone: no way back to it is offered.
    expect(host!.querySelector("[data-private-copy-to-public], [data-private-copy-back]")).toBeNull();
  });

  it("nothing kept private there, or a site without private copies (404): one sentence and the way to the public debate", async () => {
    for (const scene of ["OFF", "OFFERED"] as const) {
      await copyPage(scene);
      expect(host!.querySelector("[data-private-copy-note='none']")!.textContent).toContain(V4["v4.privateCopy.none"]);
      expect(host!.querySelector("[data-private-copy-to-public]")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}`);
      expect(marks()).toEqual([]);
      await act(async () => root?.unmount());
      host?.remove();
    }
    root = null;
  });

  it("a visitor who is not signed in: asked to log in, and nothing is read", async () => {
    lane.session = false;
    const client = await copyPage("ONE_DIG");
    expect(host!.querySelector("[data-private-copy-note='signed-out']")!.textContent).toContain(V4["v4.privateCopy.signedOut"]);
    expect(client.readPrivateCopy).not.toHaveBeenCalled();
  });

  it("a read that fails: says so, with Try again, which reads again", async () => {
    const client = copyClient("ONE_DIG");
    client.readPrivateCopy.mockRejectedValueOnce(new Error("lost"));
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    expect(host!.querySelector("[data-private-copy-note='could-not-load']")!.textContent).toContain(V4["v4.privateCopy.couldNotLoad"]);
    await click(host!.querySelector<HTMLButtonElement>("[data-private-copy-reload]")!);
    await arrive();
    expect(marks()).toHaveLength(1);
  });
});

describe("only AIs from one company took part (the public read's one_company)", () => {
  const HEAD_DONE = V4["v4.oneCompany.head.done"]!;
  const TRUST = V4["v4.oneCompany.trust"]!;
  const oneCompanyLine = () => host!.querySelector("[data-debate-head] [data-one-company]");

  it("the public page's head and its answer say so, from the public read, and say nothing without it", async () => {
    await mount(<PublicDebatePageClient debate={{ ...debate(), one_company: true }} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC}
      homeCatalog={HOME} chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} privateCopyOn />);
    expect(oneCompanyLine()?.getAttribute("data-one-company")).toBe("DONE");
    expect(oneCompanyLine()?.textContent).toBe(HEAD_DONE);
    expect(host!.querySelector("[data-public-answer] [data-one-company-trust]")?.textContent).toBe(TRUST);
    await act(async () => root?.unmount());
    host?.remove();
    await mount(publicPage());
    expect(host!.querySelector("[data-one-company]")).toBeNull();
    expect(host!.querySelector("[data-one-company-trust]")).toBeNull();
    expect(host!.textContent).not.toContain(HEAD_DONE);
  });

  it("a public page's dig held for the notice: the site's note shows it, the box adds no line; its Start sends the same dig with the held ask",
    async () => {
      vi.useFakeTimers();
      const held = Object.freeze({ args: ["A dig's question", {}, "cookie"] });
      lane.submit = vi.fn().mockResolvedValueOnce({ kind: "STOPPED", oneCompany: held }).mockResolvedValue({ kind: "STARTED", runId: STARTED.runId });
      await mount(publicPage());
      await openPlace("path:p-fares");
      await click(digOpen());
      await click(startButton());
      await undoRunsOut();
      await arrive();
      expect(lane.submit).toHaveBeenCalledTimes(1);
      const notice = () => host!.querySelector<HTMLElement>("[data-one-company-notice='dig']");
      expect(notice()?.textContent).toContain(V4["v4.oneCompany.dig.body"]);
      // The box keeps the person's words and says nothing of its own: the notice is the one place that says it.
      expect(panel().querySelector(".err")).toBeNull();
      expect(panel().textContent).not.toContain(V4["v4.oneCompany.dig.body"]);
      await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
      await act(async () => { vi.advanceTimersByTime(10); });
      await arrive();
      expect(lane.submit).toHaveBeenCalledTimes(2);
      const [first, second] = lane.submit.mock.calls as unknown[][];
      for (const at of [0, 1, 2, 3, 4, 5]) expect(second![at], `argument ${String(at)}`).toEqual(first![at]);
      expect(second![7]).toEqual({ oneCompany: held });
      expect(notice()).toBeNull();
      expect(host!.querySelector("[data-public-dig-card]")).not.toBeNull();
    });

  it("a public page's dig held for the notice, then \"Wait for the others\": the same dig goes again to wait, and its card says it waits", async () => {
    vi.useFakeTimers();
    const held = Object.freeze({ args: ["q", {}, "cookie"] });
    lane.submit = vi.fn().mockResolvedValueOnce({ kind: "STOPPED", oneCompany: held })
      .mockResolvedValueOnce({ kind: "STARTED", runId: STARTED.runId, waitsForAis: "ONE_COMPANY" });
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(startButton());
    await undoRunsOut();
    await arrive();
    await click(host!.querySelector<HTMLButtonElement>("[data-one-company-notice='dig'] [data-one-company-wait]")!);
    await act(async () => { vi.advanceTimersByTime(10); });
    await arrive();
    expect(lane.submit).toHaveBeenCalledTimes(2);
    expect((lane.submit.mock.calls[1] as unknown[])[7]).toEqual({ oneCompany: held, waitForOthers: true });
    expect(host!.querySelector("[data-one-company-notice]")).toBeNull();
    expect(host!.querySelector(".m4Undo")!.textContent).toContain(V4["v4.wait.ais.dig.oneCompany"]);
    expect(host!.querySelector("[data-public-dig-card]")).not.toBeNull();
  });

  it("the private copy draws the same head and answer from its own public read", async () => {
    const client = copyClient("ONE_DIG");
    const plain = client.readPrivateCopyDebate.getMockImplementation()!;
    client.readPrivateCopyDebate.mockImplementation(async (ref: string) => {
      const read = await plain(ref);
      return PrivateCopyDebateSchema.parse(sameCompanyBody("TWO_MODELS", { ...read, debate: { ...read.debate, one_company: true } }, () => undefined));
    });
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    expect(oneCompanyLine()?.textContent).toBe(HEAD_DONE);
    expect(host!.querySelector("[data-one-company-trust]")?.textContent).toBe(TRUST);
    // Its points were checked by its own company's AIs: no "Sure" and no "Sure, for the case named" anywhere on the copy.
    const walker = document.createTreeWalker(host!, NodeFilter.SHOW_TEXT);
    const sure: string[] = [];
    for (let at = walker.nextNode(); at !== null; at = walker.nextNode()) if (/\bSure\b/u.test(at.textContent ?? "")) sure.push(at.textContent ?? "");
    expect(sure).toEqual([]);
    expect(host!.textContent).toMatch(/\d+ checked only by the same company's AI|Checked only by the same company's AI\./u);
    await act(async () => root?.unmount());
    host?.remove();
    await copyPage("ONE_DIG");
    expect(host!.querySelector("[data-one-company]")).toBeNull();
    expect(host!.querySelector("[data-one-company-trust]")).toBeNull();
  });
});
