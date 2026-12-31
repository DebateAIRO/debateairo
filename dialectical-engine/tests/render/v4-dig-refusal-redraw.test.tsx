// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import type { DigPageChange } from "../../apps/ui/lib/v4/digPageChange.js";

/*
 * A dig on a public page that cannot start because the page is out of date: the page reads the debate again and draws it in place, and only
 * then says why. What the person typed is kept: in its box while its place still exists, otherwise in the site's note, to be copied. A read
 * that fails leaves the page as it was, with the plain reason. Nobody is asked to reload, and nothing says that nothing was used.
 */
const lane = vi.hoisted(() => ({
  signedIn: true,
  submit: vi.fn(),
  refresh: vi.fn(),
  readPublicDebate: vi.fn(),
  own: vi.fn(async (): Promise<unknown> => ({ run_id: null })),
  readRun: vi.fn(async (): Promise<unknown> => ({ state: "RUNNING", hold_until: null })),
  readRunAnswer: vi.fn(async (): Promise<unknown> => { throw new Error("not settled"); }),
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  flag: vi.fn(async (): Promise<unknown> => ({ state: "WITH_A_PERSON" }))
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: lane.refresh }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
const client = vi.hoisted(() => ({
  readOwnPublicDebate: () => lane.own(),
  readPublicDebate: (...args: unknown[]) => lane.readPublicDebate(...args),
  readRun: () => lane.readRun(),
  readRunAnswer: () => lane.readRunAnswer(),
  readOwnDigCheck: async () => { throw new Error("not read"); },
  digBrief: () => lane.digBrief(),
  flagPublicDebate: () => lane.flag(),
  // What is left of the day's three: unread here, so a stopped report says its one line.
  readFlagToTeam: async () => { throw new Error("not read"); },
  readReadingLevel: async () => ({ reading_level: "plain" }),
  saveReadingLevel: async () => ({ reading_level: "plain" })
}));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client }));
vi.mock("@/lib/api", async (original) => ({ ...await original<Record<string, unknown>>(), validateSession: async () => { if (!lane.signedIn) throw new Error("no session"); }, contractClient: client }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", room: null, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null,
    flagsCrisis: () => false, ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { askSignInAgain, closeSignInAgain, hostSignInAgain } from "../../apps/ui/lib/signInAgain.js";
import { DIG_REDRAW_WAIT_MS } from "../../apps/ui/lib/v4/digPageChange.js";
import { DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { PUBLIC_REF, PUBLIC_REF_FOUR_DAY, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { stalePageOf } from "../../tools/v4-mock-api/stale-page.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const [PUBLIC, HOME, CHROME] = [messages("public"), messages("home"), messages("chrome")] as const;
const page = (): PublicDebate => PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!));
const NEW_QUESTION = "Should cities make public transport free everywhere?";
/** The debate as the read finds it now: its question says something the page drawn before did not. */
const changed = (): PublicDebate => ({ ...page(), question: NEW_QUESTION });
const GONE = "path:p-fares";
/** The same, with the path the box was on no longer there. */
const withoutThePath = (): PublicDebate => stalePageOf(changed(), "PLACE_GONE", { public_ref: PUBLIC_REF, places: [GONE] }) as PublicDebate;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
const arrive = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flush();
  }
};
const drawn = (debate: PublicDebate) => <PublicDebatePageClient debate={debate} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC}
  homeCatalog={HOME} chromeCatalog={CHROME} v4Catalog={V4} newDebateCatalog={{}} />;
async function mount(debate = page()): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(drawn(debate)));
  await arrive();
}
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.click(); }); await flush(); };
const text = (): string => host!.textContent ?? "";
const box = (): HTMLElement | null => host!.querySelector("[data-public-dig]");
const view = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>("[data-public-dig] textarea[aria-describedby$='-public']")!;
const note = (): HTMLElement | null => host!.querySelector(".m4Undo");
const kept = (): string[] => [...host!.querySelectorAll<HTMLTextAreaElement>("[data-dig-typed-kept] textarea")].map((field) => field.value);
async function openBox(): Promise<void> {
  await click(host!.querySelector<HTMLElement>(`[data-row="${GONE}"], [data-row^="${GONE}@"]`)!);
  await click(host!.querySelector<HTMLElement>("[data-public-panel] [data-public-dig-open]")!);
}
async function write(value: string): Promise<void> {
  const field = view();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const start = async (): Promise<void> => click(host!.querySelector<HTMLElement>("button[data-dig-brief-start]")!);
const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };
const refusedWith = (key: string, change: DigPageChange): void => {
  lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4[key]!, pageChanged: change }));
};
const typed = "Rural towns differ.";

beforeEach(() => {
  vi.useFakeTimers();
  resetDigUndo();
  resetPublicDigs();
  // Each test is a page of its own: what a box of the one before kept in this tab is not there.
  freshTab();
  resetDigKept();
  lane.refresh = vi.fn();
  lane.signedIn = true;
  lane.own = vi.fn(async (): Promise<unknown> => ({ run_id: null }));
  lane.readRun = vi.fn(async (): Promise<unknown> => ({ state: "RUNNING", hold_until: null }));
  lane.readRunAnswer = vi.fn(async (): Promise<unknown> => { throw new Error("not settled"); });
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
  lane.readPublicDebate = vi.fn(async () => changed());
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.useRealTimers();
});

describe("Start refused because the page is out of date", () => {
  it.each([
    // The box here is a path's, so the page read again shows no new open question at its place: the sentence does not say that it does.
    ["v4.public.refusal.questionChanged", "v4.public.refusal.questionChanged", { cause: "PUBLIC_DIG_QUESTION_CHANGED" }],
    ["v4.public.refusal.digGone", "v4.public.refusal.digGone", { cause: "PUBLIC_DIG_PARENT_GONE" }],
    ["v4.public.refusal.placeGone", "v4.public.refusal.placeGoneRedrawn", { cause: "PUBLIC_DIG_PLACE_GONE" }],
    ["v4.public.refusal.cardDigging", "v4.public.refusal.cardDigging", { cause: null }],
    ["v4.public.refusal.cardDug", "v4.public.refusal.cardDug", { cause: null }]
  ] as const)("%s: the new page is drawn first, then the box says it, with the words still in it", async (key, said, change) => {
    refusedWith(key, change);
    let answer: (debate: PublicDebate) => void = () => undefined;
    lane.readPublicDebate = vi.fn(() => new Promise<PublicDebate>((done) => { answer = done; }));
    await mount();
    await openBox();
    await write(typed);
    await start();
    await undoRunsOut();
    expect(lane.readPublicDebate).toHaveBeenCalledWith(PUBLIC_REF);
    // The read is still out: neither the new page nor the reason is on screen, and the box still says it is starting.
    expect(text()).not.toContain(V4[key]!);
    expect(text()).not.toContain(NEW_QUESTION);
    await act(async () => { answer(changed()); });
    await flush();
    expect(text()).toContain(NEW_QUESTION);
    expect(box()!.querySelector("[role='alert']")!.textContent).toBe(V4[said]!);
    expect(view().value).toBe(typed);
    expect(view().readOnly).toBe(false);
    // Taken into the box: no second copy in a note, and no reload of any kind.
    expect(note()).toBeNull();
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(text()).not.toMatch(/nothing was used|reload|refresh/iu);
  });

  describe("a narrower point a dig left open", () => {
    const fourDay = (): PublicDebate => PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF_FOUR_DAY)!));
    const OPEN = "open:s:b1@path:b1";
    const NEWER = "Whether the same holds in towns with no evening service.";
    async function digThePoint(next: PublicDebate): Promise<void> {
      refusedWith("v4.public.refusal.questionChanged", { cause: "PUBLIC_DIG_QUESTION_CHANGED" });
      lane.readPublicDebate = vi.fn(async () => next);
      await mount(fourDay());
      await click(host!.querySelector<HTMLElement>(`[data-row="${OPEN}"]`)!);
      await click(host!.querySelector<HTMLElement>("[data-public-panel] [data-public-dig-open]")!);
      await write(typed);
      await start();
      await undoRunsOut();
    }
    it("another one is open there now: the page shows it, and the sentence says so", async () => {
      await digThePoint(stalePageOf(fourDay(), "QUESTION_CHANGED", { public_ref: PUBLIC_REF_FOUR_DAY, places: ["open:b1"] }) as PublicDebate);
      expect(host!.querySelector(`[data-row="${OPEN}"]`)!.textContent).toContain(NEWER);
      expect(box()!.querySelector("[role='alert']")!.textContent).toBe(V4["v4.public.refusal.questionChangedRedrawn"]);
      expect(view().value).toBe(typed);
    });
    it("it was settled and nothing is open there, or the page cannot place the new one: only that it changed", async () => {
      const settled = fourDay();
      const none = { ...settled, open_now: settled.open_now!.filter((item) => item.kind !== "STILL_OPEN") };
      const unplaced = { ...settled, open_now: settled.open_now!.map((item) => (item.kind === "STILL_OPEN" ? { ...item, text: NEWER } : item)) };
      for (const next of [none, unplaced]) {
        await digThePoint(next);
        expect(host!.querySelector(`[data-row="${OPEN}"]`)).toBeNull();
        expect(note()!.textContent).toContain(V4["v4.public.refusal.questionChanged"]!);
        expect(note()!.textContent).not.toContain(V4["v4.public.refusal.questionChangedRedrawn"]!);
        expect(kept()).toEqual([typed]);
        await act(async () => root!.unmount());
        host!.remove();
        resetDigUndo();
      }
    });
  });

  it("the place is gone from the new page: the box goes with it, and the note says why with the typed words to copy", async () => {
    refusedWith("v4.public.refusal.placeGone", { cause: "PUBLIC_DIG_PLACE_GONE" });
    lane.readPublicDebate = vi.fn(async () => withoutThePath());
    await mount();
    await openBox();
    await write(typed);
    await start();
    await undoRunsOut();
    expect(text()).toContain(NEW_QUESTION);
    expect(host!.querySelector(`[data-row="${GONE}"], [data-row^="${GONE}@"]`)).toBeNull();
    expect(box()).toBeNull();
    expect(note()!.textContent).toContain(V4["v4.public.refusal.placeGoneRedrawn"]!);
    expect(kept()).toEqual([typed]);
    const field = host!.querySelector<HTMLTextAreaElement>("[data-dig-typed-kept] textarea")!;
    expect(field.readOnly).toBe(true);
    expect(host!.querySelector(`label[for="${field.id}"]`)!.textContent).toBe(V4["v4.suggest.ownViewLabel"]);
    await act(async () => { field.focus(); });
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, typed.length]);
  });

  it("the person writes somewhere else meanwhile: the reason comes at once and claims nothing of the page, which is drawn anew when they are done", async () => {
    refusedWith("v4.public.refusal.placeGone", { cause: "PUBLIC_DIG_PLACE_GONE" });
    await mount();
    const before = host!.querySelector("h1")!.textContent;
    await openBox();
    await start();
    const elsewhere = document.createElement("textarea");
    elsewhere.value = "A report half written";
    document.body.append(elsewhere);
    await undoRunsOut();
    expect(host!.querySelector("h1")!.textContent).toBe(before);
    expect(box()!.querySelector("[role='alert']")!.textContent).toBe(V4["v4.public.refusal.placeGone"]!);
    elsewhere.remove();
    await click(host!.querySelector<HTMLElement>("[data-dig-brief-cancel]")!);
    await arrive();
    expect(box()).toBeNull();
    expect(text()).toContain(NEW_QUESTION);
  });

  it.each([
    ["rejects", () => { lane.readPublicDebate = vi.fn(async () => { throw new Error("offline"); }); }, 0],
    ["never answers", () => { lane.readPublicDebate = vi.fn(() => new Promise(() => undefined)); }, DIG_REDRAW_WAIT_MS]
  ] as const)("the read %s: the page stays as it was, with the plain reason and the words", async (_name, arrange, wait) => {
    refusedWith("v4.public.refusal.placeGone", { cause: "PUBLIC_DIG_PLACE_GONE" });
    arrange();
    await mount();
    const before = host!.querySelector("h1")!.textContent;
    await openBox();
    await write(typed);
    await start();
    await undoRunsOut();
    if (wait > 0) {
      await act(async () => { await vi.advanceTimersByTimeAsync(wait); });
      await flush();
    }
    expect(host!.querySelector("h1")!.textContent).toBe(before);
    // The page could not be read, so nothing says what it shows now.
    expect(box()!.querySelector("[role='alert']")!.textContent).toBe(V4["v4.public.refusal.placeGone"]!);
    expect(view().value).toBe(typed);
  });

  it("the sign-in ended and the person did not sign in again: the box says that the dig did not start, with the words still in it", async () => {
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.undo.cancelled"]!, signInEnded: true }));
    await mount();
    await openBox();
    await write(typed);
    await start();
    await undoRunsOut();
    expect(lane.readPublicDebate).not.toHaveBeenCalled();
    expect(text()).toContain("Cancelled. Your dig did not start.");
    expect([...kept(), ...(box() === null ? [] : [view().value])]).toEqual([typed]);
  });

  it("the same, once the person has gone to another path: the note keeps the words, to copy", async () => {
    let answer: (outcome: unknown) => void = () => undefined;
    lane.submit = vi.fn(() => new Promise((done) => { answer = done; }));
    await mount();
    await openBox();
    await write(typed);
    await start();
    await undoRunsOut();
    await click(host!.querySelector<HTMLElement>('[data-row="path:p-service"], [data-row^="path:p-service@"]')!);
    expect(box()).toBeNull();
    await act(async () => { answer({ kind: "REFUSED", message: V4["v4.undo.cancelled"]!, signInEnded: true }); });
    await flush();
    expect(note()!.textContent).toContain("Cancelled. Your dig did not start.");
    expect(kept()).toEqual([typed]);
  });

  it("the sign-in was asked for and declined after the press: the dig that waited is not sent, and keeps its words", async () => {
    const unhost = hostSignInAgain({ client: { readSession: async () => { throw new Error("not read"); } }, onSignInChange: () => () => undefined, later: () => () => undefined, loadAnew: () => undefined });
    lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "unused" }));
    // Another request of the page asks as the Undo window ends, and the person closes the dialog.
    const line = vi.fn(() => { void askSignInAgain({ pressedAtMs: Date.now() }); closeSignInAgain(); });
    try {
      await mount();
      await openBox();
      await write(typed);
      const pressedAt = Date.now();
      await start();
      vi.setSystemTime(pressedAt + DIG_UNDO_MS);
      line();
      vi.setSystemTime(pressedAt);
      await undoRunsOut();
      expect(lane.submit).not.toHaveBeenCalled();
      expect(text()).toContain("Cancelled. Your dig did not start.");
      expect([...kept(), ...(box() === null ? [] : [view().value])]).toEqual([typed]);
    } finally {
      unhost();
    }
  });

  it("another refusal reads nothing again", async () => {
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.public.refusal.tooDeep"]! }));
    await mount();
    await openBox();
    await start();
    await undoRunsOut();
    expect(lane.readPublicDebate).not.toHaveBeenCalled();
    expect(box()!.textContent).toContain(V4["v4.public.refusal.tooDeep"]!);
  });

  it("no longer public: nothing of the debate stays on screen; the page says only that, and the typed words stay in the note", async () => {
    refusedWith("v4.public.refusal.notPublic", { cause: "PUBLIC_DIG_NOT_PUBLIC" });
    lane.readPublicDebate = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND: Run not found", "RUN_NOT_FOUND"); });
    await mount();
    const question = page().question;
    expect(text()).toContain(question);
    await openBox();
    await write(typed);
    await start();
    await undoRunsOut();
    expect(host!.querySelector("[data-public-note='no-longer-public'] h1")!.textContent).toBe(V4["v4.public.refusal.notPublic"]);
    expect(host!.querySelector("[data-row]")).toBeNull();
    expect(kept()).toEqual([typed]);
    expect(text()).not.toMatch(/review|taken down|deleted/iu);
  });

  it("under review: the page's own under-review sentence stands in its place", async () => {
    refusedWith("v4.public.refusal.underReview", { cause: "PUBLIC_DIG_UNDER_REVIEW" });
    lane.readPublicDebate = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW: x", "DEBATE_UNDER_REVIEW"); });
    await mount();
    await openBox();
    await start();
    await undoRunsOut();
    expect(host!.querySelector("[data-public-note='under-review']")!.textContent).toContain(V4["v4.public.underReview"]!);
    expect(host!.querySelector("[data-row]")).toBeNull();
    expect(note()!.textContent).toContain(V4["v4.public.refusal.underReview"]!);
  });

  describe("a debate that is hidden leaves the page at once, whatever is open", () => {
    const LINES = page().paths?.map((path) => path.line) ?? [];
    const nothingOfIt = (): void => {
      expect(host!.querySelector("[data-public-note='under-review']")!.textContent).toContain(V4["v4.public.underReview"]!);
      expect(host!.querySelector("[data-row]")).toBeNull();
      expect(text()).not.toContain(page().question);
      for (const line of LINES) expect(text()).not.toContain(line);
    };
    const underReview = () => new ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW: x", "DEBATE_UNDER_REVIEW");
    const report = (part: string): HTMLInputElement | HTMLTextAreaElement => document.querySelector(`[data-public-flag-scrim] ${part}`)!;
    async function put(field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
      await act(async () => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    beforeEach(() => { refusedWith("v4.public.refusal.underReview", { cause: "PUBLIC_DIG_UNDER_REVIEW" }); });

    it.each([
      ["says so too", async () => { throw underReview(); }],
      ["fails", async () => { throw new Error("offline"); }],
      ["finds nothing", async () => { throw new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND: x", "RUN_NOT_FOUND"); }],
      ["never answers", () => new Promise<PublicDebate>(() => undefined)]
    ] as const)("the refusal is enough: the page's own read %s", async (_name, answer) => {
      lane.readPublicDebate = vi.fn(answer);
      await mount();
      await openBox();
      await start();
      await undoRunsOut();
      nothingOfIt();
    });

    describe("a page that waits hears it from its own read", () => {
      const http = (status: number, serverCode: string) => new ContractHttpError(status === 404 ? "NOT_FOUND" : "SERVER_FAILURE", status, `${serverCode}: x`, serverCode);
      /** The page while a report is being written, as the server says it. */
      const waiting = (): PublicDebate => ({ ...page(), report_writing: { report_version: 9, state: "WRITING", started_at: new Date(Date.now() - 5_000).toISOString() } }) as PublicDebate;
      const nextCheck = async (): Promise<void> => {
        for (let left = 20_000; left > 0; left -= 5_000) {
          await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
          await flush();
        }
      };
      const written = (): PublicDebate => ({ ...changed(), reports: [...page().reports ?? [], { ...page().reports![0]!, report_version: 9 }] });
      const onPage = (): string[] => [...host!.querySelectorAll<HTMLTextAreaElement>("[data-words-kept] textarea")].map((field) => field.value);
      const cardIsThere = (): void => { expect(host!.querySelector("[data-public-report-writing]")).not.toBeNull(); };

      it.each([["signed in", true], ["signed out", false]] as const)("waiting for a report, %s: 'under review' takes the debate off at once, and the words of an open box are kept to copy", async (_name, signedIn) => {
        lane.signedIn = signedIn;
        lane.readPublicDebate = vi.fn(async () => waiting());
        await mount(waiting());
        cardIsThere();
        if (signedIn) {
          await openBox();
          await write(typed);
        }
        lane.readPublicDebate = vi.fn(async () => { throw underReview(); });
        await nextCheck();
        nothingOfIt();
        expect(onPage()).toEqual(signedIn ? [typed] : []);
        expect(host!.querySelector("[data-public-report-writing]")).toBeNull();
        // Gone: the card asks no more.
        const reads = lane.readPublicDebate.mock.calls.length;
        await nextCheck();
        expect(lane.readPublicDebate).toHaveBeenCalledTimes(reads);
        expect(lane.refresh).not.toHaveBeenCalled();
      });

      it("waiting for a report: the debate route's own 'not found' says it is no longer public", async () => {
        lane.readPublicDebate = vi.fn(async () => waiting());
        await mount(waiting());
        lane.readPublicDebate = vi.fn(async () => { throw http(404, "DEBATE_NOT_FOUND"); });
        await nextCheck();
        expect(host!.querySelector("[data-public-note='no-longer-public'] h1")!.textContent).toBe(V4["v4.public.refusal.notPublic"]);
        expect(host!.querySelector("[data-row]")).toBeNull();
      });

      it.each([
        ["cannot be read for the moment", () => http(503, "SERVICE_BUSY")],
        ["a 404 not said of the debate", () => http(404, "RUN_NOT_FOUND")],
        ["no connection", () => new Error("offline")]
      ] as const)("waiting for a report: %s leaves the page, which keeps asking", async (_name, failure) => {
        lane.readPublicDebate = vi.fn(async () => waiting());
        await mount(waiting());
        lane.readPublicDebate = vi.fn(async () => { throw failure(); });
        await nextCheck();
        expect(lane.readPublicDebate).toHaveBeenCalled();
        expect(host!.querySelector("[data-public-note]")).toBeNull();
        expect(text()).toContain(page().question);
        cardIsThere();
        lane.readPublicDebate = vi.fn(async () => { throw underReview(); });
        for (let i = 0; i < 4; i += 1) await nextCheck();
        nothingOfIt();
      });

      it("the report is ready: the page draws its new version; while someone writes it is held, with the ready line and the way to the report", async () => {
        const ready = (): string => host!.querySelector("[data-public-report-ready]")!.textContent!;
        lane.readPublicDebate = vi.fn(async () => waiting());
        await mount(waiting());
        await openBox();
        await write(typed);
        lane.readPublicDebate = vi.fn(async () => written());
        await nextCheck();
        expect(ready()).toBe(V4["v4.public.report.ready"]);
        expect(text()).not.toContain(NEW_QUESTION);
        expect(view().value).toBe(typed);
        expect(host!.querySelector("a[data-public-report-read]")!.textContent).toBe(V4["v4.reportButton.read"]);
        await click(host!.querySelector<HTMLElement>("[data-dig-brief-cancel]")!);
        await arrive();
        expect(text()).toContain(NEW_QUESTION);
        expect(ready()).toBe(V4["v4.public.report.ready"]);
        expect(lane.refresh).not.toHaveBeenCalled();
      });

      describe("a dig's own card", () => {
        async function digSays(contribution: Record<string, unknown>): Promise<void> {
          lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
          await mount();
          await openBox();
          await start();
          await undoRunsOut();
          lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
          lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, ...contribution } }));
        }
        const back = async (): Promise<void> => {
          await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
          await flush();
        };
        const onThePage = { state: "ON_THE_PAGE", rewrite: { line: "A new line.", summary: "s", fate: "PARTLY_HELD", what_changed: ["x"] } };
        const seeIt = (): HTMLElement => [...host!.querySelectorAll<HTMLElement>("[data-public-dig-card] button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!;

        it.each([["taken off its page for a review", "OFF_THE_PAGE_FOR_REVIEW"], ["removed after a review", "REMOVED_AFTER_REVIEW"], ["kept private by a review", "KEPT_PRIVATE_BY_REVIEW"]])(
          "its dig was %s: the page asks what it is itself, and the debate leaves when it is hidden", async (_name, state) => {
          await digSays({ state });
          lane.readPublicDebate = vi.fn(async () => { throw underReview(); });
          await back();
          nothingOfIt();
        });
        it("only the dig was taken off: the page draws what it shows now", async () => {
          await digSays({ state: "OFF_THE_PAGE_FOR_REVIEW" });
          lane.readPublicDebate = vi.fn(async () => changed());
          await back();
          expect(host!.querySelector("[data-public-note]")).toBeNull();
          expect(text()).toContain(NEW_QUESTION);
        });
        it("a dig that says nothing of a review asks nothing", async () => {
          await digSays(onThePage);
          await back();
          expect(host!.querySelector("[data-public-dig-card]")!.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
          expect(lane.readPublicDebate).not.toHaveBeenCalled();
        });
        it("\"See it on the page\" of a debate that is hidden meanwhile: it leaves", async () => {
          await digSays(onThePage);
          await back();
          lane.readPublicDebate = vi.fn(async () => { throw underReview(); });
          await click(seeIt());
          await arrive();
          nothingOfIt();
        });
        it("\"See it on the page\" when the page cannot be read: the card says so in the page's own words, the debate stays, and a press that reads it takes the words away", async () => {
          await digSays(onThePage);
          await back();
          const unread = (): string | null => host!.querySelector("[data-public-dig-card] [data-public-dig-page-unread]")?.textContent ?? null;
          expect(unread()).toBeNull();
          lane.readPublicDebate = vi.fn(async () => { throw http(503, "SERVICE_BUSY"); });
          await click(seeIt());
          await arrive();
          expect(unread()).toBe(V4["v4.public.couldNotLoad"]);
          expect(host!.querySelector("[data-public-note]")).toBeNull();
          expect(text()).toContain(page().question);
          lane.readPublicDebate = vi.fn(async () => changed());
          await click(seeIt());
          await arrive();
          expect(unread()).toBeNull();
          expect(text()).toContain(NEW_QUESTION);
        });
        it("\"See it on the page\" while a view is typed elsewhere on it: the page is drawn, and the words are kept, in their box or to copy", async () => {
          await digSays(onThePage);
          await back();
          lane.readPublicDebate = vi.fn(async () => changed());
          await click([...host!.querySelectorAll<HTMLElement>("button")].find((button) => button.textContent?.trim() === V4["v4.public.report"])!);
          await put(report("textarea"), "It names the wrong year.");
          await click(seeIt());
          await arrive();
          expect(text()).toContain(NEW_QUESTION);
          expect([...onPage(), ...[...document.querySelectorAll<HTMLTextAreaElement>("[data-public-flag-scrim] textarea")].map((field) => field.value)]).toContain("It names the wrong year.");
          expect(lane.refresh).not.toHaveBeenCalled();
        });
      });
    });

    describe("the reader's own report hides it", () => {
      const HID = V4["v4.public.flag.HIDDEN"]!;
      const opened = (): Promise<void> => click([...host!.querySelectorAll<HTMLElement>("button")].find((button) => button.textContent?.trim() === V4["v4.public.report"])!);
      async function sendReport(): Promise<void> {
        await opened();
        await put(report("input"), "The second path");
        await put(report("textarea"), "It names the wrong year.");
        await click(report("input[type=checkbox]"));
        await act(async () => { report("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
        await flush();
      }
      const onPage = (): string[] => [...host!.querySelectorAll<HTMLTextAreaElement>("[data-words-kept] textarea")].map((field) => field.value);

      it("at once, without a read: the page says the report's answer, and keeps its words and those of an open box to copy", async () => {
        lane.flag = vi.fn(async () => ({ state: "HIDDEN" }));
        await mount();
        await openBox();
        await write(typed);
        lane.readPublicDebate = vi.fn(() => new Promise<PublicDebate>(() => undefined));
        await sendReport();
        nothingOfIt();
        expect(lane.readPublicDebate).not.toHaveBeenCalled();
        expect(document.querySelector("[data-public-flag-scrim]")).toBeNull();
        expect(host!.querySelector("[role=status][data-public-report-hid-it]")!.textContent).toBe(HID);
        expect(onPage().sort()).toEqual(["It names the wrong year.", "The second path", typed].sort());
        // The dialog held the page behind it: nothing of the note stays covered.
        expect(host!.closest("[inert], [aria-hidden=true]")).toBeNull();
        expect(host!.querySelector("[data-public-note]")!.closest("[inert], [aria-hidden=true]")).toBeNull();
      });

      it("the dialog was closed before the answer came: the same", async () => {
        let answer: (value: unknown) => void = () => undefined;
        lane.flag = vi.fn(() => new Promise((done) => { answer = done; }));
        await mount();
        await sendReport();
        await click(document.querySelector<HTMLElement>(`[data-public-flag-scrim] button[aria-label="${V4["v4.dig.close"]!}"]`)!);
        expect(text()).toContain(page().question);
        await act(async () => { answer({ state: "HIDDEN" }); });
        await flush();
        nothingOfIt();
        expect(text()).toContain(HID);
        expect(onPage()).toEqual(["The second path", "It names the wrong year."]);
      });

      it.each(["WITH_A_PERSON", "NOT_FOUND"])("an answer that hides nothing (%s) leaves the debate and the dialog", async (state) => {
        lane.flag = vi.fn(async () => ({ state }));
        await mount();
        await sendReport();
        expect(host!.querySelector("[data-public-note]")).toBeNull();
        expect(document.querySelector(`[data-public-flag-sent="${state}"]`)).not.toBeNull();
      });
    });

    it("someone else's field is half written: gone all the same, and the report's words are kept under one line, to copy", async () => {
      await mount();
      await openBox();
      await write(typed);
      await start();
      await click([...host!.querySelectorAll<HTMLElement>("button")].find((button) => button.textContent?.trim() === V4["v4.public.report"])!);
      await put(report("input"), "The second path");
      await put(report("textarea"), "It names the wrong year.");
      await undoRunsOut();
      nothingOfIt();
      expect(document.querySelector("[data-public-flag-scrim]")).toBeNull();
      // The dig's view is in its note, the report's words in the page: nothing twice.
      expect(note()!.querySelectorAll("[data-dig-typed-kept] textarea")).toHaveLength(1);
      const onPage = host!.querySelector<HTMLElement>("[data-words-kept]")!;
      expect([...onPage.querySelectorAll("textarea")].map((field) => field.value)).toEqual(["The second path", "It names the wrong year."]);
      expect(onPage.textContent).toContain(V4["v4.wordsKept"]);
      expect(kept()).toHaveLength(3);
      await click([...onPage.querySelectorAll<HTMLElement>("button")].find((button) => button.textContent === V4["v4.dig.close"])!);
      expect(host!.querySelector("[data-words-kept]")).toBeNull();
    });
  });

  it("a refusal without a cause, and the debate route's own 'not found' on the read after it: the debate leaves the page", async () => {
    refusedWith("v4.public.refusal.notFound", { cause: null });
    lane.readPublicDebate = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "DEBATE_NOT_FOUND", "DEBATE_NOT_FOUND"); });
    await mount();
    await openBox();
    await start();
    await undoRunsOut();
    expect(host!.querySelector("[data-public-note]")).not.toBeNull();
    expect(box()).toBeNull();
  });

  it("a 404 of a debate not said to be gone leaves the page: an older server's plain 404 is no proof", async () => {
    refusedWith("v4.public.refusal.notFound", { cause: null });
    lane.readPublicDebate = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND: Run not found", "RUN_NOT_FOUND"); });
    await mount();
    await openBox();
    await start();
    await undoRunsOut();
    expect(host!.querySelector("[data-public-note]")).toBeNull();
    expect(box()!.textContent).toContain(V4["v4.public.refusal.notFound"]!);
  });

  it("the next page the server draws stands over what was read here", async () => {
    refusedWith("v4.public.refusal.questionChanged", { cause: "PUBLIC_DIG_QUESTION_CHANGED" });
    await mount();
    await openBox();
    await start();
    await undoRunsOut();
    expect(text()).toContain(NEW_QUESTION);
    await act(async () => root!.render(drawn({ ...page(), question: "A third wording of the question?" })));
    await flush();
    expect(text()).toContain("A third wording of the question?");
    expect(text()).not.toContain(NEW_QUESTION);
  });
});

describe("the brief refused because the page is out of date", () => {
  const refusal = (cause: string) => new ContractHttpError("NOT_FOUND", 404, `RUN_NOT_FOUND: ${cause}`, "RUN_NOT_FOUND");
  it("the page is drawn again first; the box then says why and has nothing to start", async () => {
    lane.digBrief = vi.fn(async () => { throw refusal("PUBLIC_DIG_PARENT_GONE"); });
    let answer: (debate: PublicDebate) => void = () => undefined;
    lane.readPublicDebate = vi.fn(() => new Promise<PublicDebate>((done) => { answer = done; }));
    await mount();
    await openBox();
    expect(box()!.querySelector("[data-dig-brief]")!.getAttribute("data-dig-brief")).toBe("waiting");
    expect(text()).not.toContain(V4["v4.public.refusal.digGone"]!);
    await act(async () => { answer(changed()); });
    await flush();
    expect(text()).toContain(NEW_QUESTION);
    expect(box()!.querySelector("[data-dig-brief='refused']")!.textContent).toContain(V4["v4.public.refusal.digGone"]!);
    expect(box()!.querySelector("button[data-dig-brief-start]")).toBeNull();
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(1);
  });
  it("the place went from the page meanwhile: the note says why, with the view typed while the brief was read", async () => {
    let refuse: () => void = () => undefined;
    lane.digBrief = vi.fn(() => new Promise((_done, fail) => { refuse = () => fail(refusal("PUBLIC_DIG_PLACE_GONE")); }));
    lane.readPublicDebate = vi.fn(async () => withoutThePath());
    await mount();
    await openBox();
    await write(typed);
    await act(async () => { refuse(); });
    await flush();
    expect(box()).toBeNull();
    expect(note()!.textContent).toContain(V4["v4.public.refusal.placeGoneRedrawn"]!);
    expect(kept()).toEqual([typed]);
    expect(readDigUndo()).toHaveLength(1);
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
  });
  it("the brief is asked again at Start and its place is gone by then: the question the person changed is kept too", async () => {
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.dig.failed"], startPathsStale: true }));
    lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
    lane.readPublicDebate = vi.fn(async () => withoutThePath());
    await mount();
    await openBox();
    await write(typed);
    if (host!.querySelector("[data-dig-brief-edit]") === null) await click(host!.querySelector<HTMLElement>("[data-dig-brief-edit-open]")!);
    const question = host!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(question, "Do free fares last?");
      question.dispatchEvent(new Event("input", { bubbles: true }));
    });
    lane.digBrief = vi.fn(async () => { throw refusal("PUBLIC_DIG_PLACE_GONE"); });
    await start();
    await undoRunsOut();
    await arrive();
    expect(box()).toBeNull();
    expect(note()!.textContent).toContain(V4["v4.public.refusal.placeGoneRedrawn"]!);
    expect(kept()).toEqual([typed, "Do free fares last?"]);
  });
});
