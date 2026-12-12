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
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { privateCopyHref } from "../../apps/ui/lib/v4/privateCopy.js";
import { PUBLIC_REF, PUBLIC_UPDATE_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { COPY_DIG_REFS, COPY_RUNS, createPrivateCopyMock, type PrivateCopyScene } from "../../tools/v4-mock-api/private-copy-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const HOME = messages("home");
const CHROME = messages("chrome");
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

const publicPage = () => (
  <PublicDebateOverview debate={debate()} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined}
    onRead={() => undefined} lane={LANE} />
);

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
    expect(lane.offer).toHaveBeenCalledTimes(1);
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

  it("unticked: the dig is public, exactly as before", async () => {
    vi.useFakeTimers();
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick" });
    expect(lane.push).not.toHaveBeenCalled();
  });

  it.each([
    ["the offer read answers 404 (the site does not offer private copies)", async () => { throw new ContractHttpError("NOT_FOUND", 404, "x", "NOT_FOUND"); }],
    ["the person is not on a paid plan", async () => ({ offered: false })],
    ["the offer read fails", async () => { throw new Error("lost"); }]
  ])("no box and no trace of it when %s", async (_name, offer) => {
    lane.offer = vi.fn(offer as () => Promise<unknown>);
    await mount(publicPage());
    await openPlace("path:p-fares");
    await click(digOpen());
    expect(everyPrivateTrace()).toEqual([]);
    expect(panel().querySelector("[data-public-dig-terms]")!.textContent).toBe(V4["v4.public.dig.terms"]);
    expect(host!.textContent).not.toContain("private copy");
  });

  it("a visitor who is not signed in: no box, and neither the offer nor the person's copy is read", async () => {
    lane.session = false;
    await mount(<PublicDebatePageClient debate={debate()} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} />);
    await openPlace("path:p-fares");
    expect(everyPrivateTrace()).toEqual([]);
    expect(lane.offer).not.toHaveBeenCalled();
    expect(lane.ownCopy).not.toHaveBeenCalled();
  });
});

describe("the public page's one quiet line to the person's copy", () => {
  it("a person who keeps a copy of it: one line linking to it, from their own read", async () => {
    const mock = createPrivateCopyMock({ runSeconds: 10, publicPage: seedPage });
    mock.setScene("ONE_DIG");
    lane.ownCopy = vi.fn(async () => mock.route("GET", ["private-copies", PUBLIC_REF], null, () => true)!.body);
    await mount(<PublicDebatePageClient debate={debate()} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} />);
    const line = host!.querySelector("[data-private-copy-line]")!;
    expect(line.textContent).toBe("You have a private copy of this debate.Open your private copy");
    expect(line.querySelector("a")!.getAttribute("href")).toBe(privateCopyHref(PUBLIC_REF));
    expect(host!.querySelectorAll("[data-private-copy-line]")).toHaveLength(1);
  });

  it("anyone else, and a site without private copies (404): nothing", async () => {
    await mount(<PublicDebatePageClient debate={debate()} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} />);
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

describe("the copy's page", () => {
  it("the same view as the public debate, marked once at the top, with its Delete and the date it was made from; no Report a problem", async () => {
    await copyPage("ONE_DIG");
    expect(marks()).toHaveLength(1);
    expect(marks()[0]!.textContent).toBe("Private copy · only you see this");
    expect(host!.querySelector("[data-debate-head] [data-private-copy-mark]")).not.toBeNull();
    expect(host!.querySelector("[data-private-copy-delete-open]")!.textContent).toBe("Delete");
    expect(host!.querySelector("[data-private-copy-as-of]")!.textContent).toBe("Made from the public debate as it was on 3 December 2026.");
    expect(host!.querySelector("[data-debate-title]")!.textContent).toBe(debate().question);
    // The private dig's change is where the public debate's path is.
    const path = await openPlace("path:p-service");
    expect(path.textContent).toContain("most of all for night buses");
    expect(host!.querySelector("[data-public-flag]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-strays], [data-private-copy-running]")).toBeNull();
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
    expect(COPY_DIG_REFS.under).toBeTruthy();
  });

  it("a dig still running: the line under the mark, its state where it was dug, and Delete says to wait", async () => {
    await copyPage("RUNNING");
    expect(host!.querySelector("[data-private-copy-running]")!.textContent).toBe("A dig on this copy is still being written.");
    const path = await openPlace("path:p-targeted");
    const state = path.querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    expect(state.getAttribute("data-private-copy-dig-state")).toBe("RUNNING");
    expect(state.textContent).toContain("Your private dig is still being written.");
    expect(state.querySelector("[data-private-copy-retry]")).toBeNull();
    expect(state.querySelector("a")!.getAttribute("href")).toContain(`/debates/${COPY_RUNS.third}`);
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

  it("each answer of Try again but a re-open has its own sentence", async () => {
    for (const key of ["NOT_ENDED", "WRITTEN", "NOT_REOPENABLE", "NO_MORE", "RUNNING", "HIDDEN", "FAILED"]) {
      expect(V4[`v4.privateCopy.retried.${key}`], key).toBeTruthy();
    }
    const client = copyClient("NOT_FINISHED");
    client.retryPrivateCopyDig.mockResolvedValue({ state: "NO_MORE" } as never);
    await mount(<PrivateCopyPageClient publicRef={PUBLIC_REF} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME}
      chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} client={client} rereadMs={3_600_000} />);
    const state = (await openPlace("path:p-targeted")).querySelector(`[data-private-copy-dig='${COPY_RUNS.third}']`)!;
    await click(state.querySelector<HTMLButtonElement>("[data-private-copy-retry]")!);
    expect(state.querySelector("[data-private-copy-retried]")!.textContent).toBe(V4["v4.privateCopy.retried.NO_MORE"]);
  });

  it("a dig that could not join the copy: one plain line near the mark", async () => {
    await copyPage("STRAY");
    expect(host!.querySelector("[data-private-copy-mark-row] [data-private-copy-strays]")!.textContent)
      .toBe("Digs that could not join this copy: 1. They are kept as your own debates, and Delete removes them too.");
  });

  it("under a team review: closed, said plainly, nothing of the copy shown; Delete kept", async () => {
    const client = await copyPage("UNDER_REVIEW");
    expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.underReview"]);
    expect(host!.querySelector("[data-debate-head]")).toBeNull();
    expect(host!.textContent).not.toContain("night buses");
    expect(marks()).toHaveLength(1);
    expect(host!.querySelector("[data-private-copy-delete-open]")).not.toBeNull();
    expect(client.readPrivateCopyDebate).not.toHaveBeenCalled();
  });

  it("the public debate taken down: said plainly, no text, Delete kept", async () => {
    await copyPage("TAKEN_DOWN");
    expect(host!.querySelector("[data-private-copy-closed-line]")!.textContent).toBe(V4["v4.privateCopy.takenDown"]);
    expect(host!.querySelector("[data-debate-head]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-as-of]")).toBeNull();
    expect(host!.querySelector("[data-private-copy-delete-open]")).not.toBeNull();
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
