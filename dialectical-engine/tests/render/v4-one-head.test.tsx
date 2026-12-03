// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type Answer, type InvestigationReports, type PublicDebate } from "../../packages/contract/src/index.js";
import { addDig, type DigUndoResult } from "../../apps/ui/lib/v4/digUndo.js";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import type { V4Path } from "../../apps/ui/lib/v4/types.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { DIG_RUNS, PATH_REWRITES } from "../../tools/v4-mock-api/rewrite-seed.js";
import { CATALOG, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * One head for a debate at both of its addresses (the owner's design of 2 December, sections 2 and 4): the owner's own page and its public
 * page draw the same head, from each page's own reads; the owner, signed in at the public address, also sees their own controls there (the
 * Public mark with "Copy link", what their digs did since their last visit, the line while a dig is at work, the queue of digs waiting to start
 * with Undo); a visitor and any other signed-in person see none of them.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const RUN = DIG_RUNS.root;
const TOTALS = { ais: 4, calls: 65, searches: 0, pages: 0, digs: 2 };
const QUESTION = "Should countries build new nuclear power, or put the money into renewables and storage?";

/** Who the session is: the page's owner, another signed-in person, or nobody. */
const scene = vi.hoisted(() => ({ session: "OWNER" as "OWNER" | "OTHER" | "OUT", ownReads: [] as string[], debate: null as unknown, answer: null as unknown,
  running: [] as string[] }));

vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  return {
    ...real,
    validateSession: async () => {
      if (scene.session === "OUT") throw new Error("signed out");
    },
    contractClient: {
      ...real.contractClient,
      readOwnPublicDebate: async (ref: string) => {
        scene.ownReads.push(ref);
        if (scene.session === "OUT") throw new Error("SESSION_REQUIRED");
        return { run_id: scene.session === "OWNER" && ref === REF ? RUN : null };
      },
      readPublicDebate: async () => scene.debate,
      readRunAnswer: async () => scene.answer,
      readRun: async (runId: string) => ({ run_ref: runId, question_line: "A dig", state: scene.running.includes(runId) ? "RUNNING" : "SETTLED",
        terminal_reason: null, hold_until: null }),
      readRunVisibility: async () => ({ state: "PUBLISHED", public_ref: REF })
    }
  };
});
// The debate is public (its stage, for the owner's mark), and its totals are the same at both addresses.
vi.mock("@/lib/v4/publicState", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/publicState.js")>();
  return { ...real, usePublicStage: (runId: string | null) => (runId === null ? null : { kind: "PUBLIC" as const, publicRef: REF }) };
});
vi.mock("@/lib/v4/runCalls", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/runCalls.js")>();
  return { ...real, useRunCalls: (runId: string | null, ready: boolean) => (runId !== null && ready ? { paths: [], totals: TOTALS } : null) };
});

const DEBATE: PublicDebate = PublicDebateSchema.parse({
  public_ref: REF, author_pseudonym: "Quiet Heron", question: QUESTION, published_at: "2026-11-20T08:00:00.000Z", language: "en", vote_count: 7,
  answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate", summary_segments: [{ text: "A made-up summary." }],
    badges: [], residual_objections: [], reversal_point: "A made-up turn.", as_of: "2026-11-20T08:00:00.000Z" },
  calls: { paths: [], totals: TOTALS },
  reports: [{ report_version: 1, written_at: "2026-11-21T08:00:00.000Z", writer: null, answer: { segments: ["The report's answer."] }, story: null, sources: [], shortened: false }]
});

/** The owner's own report: one finished version, current (the public page shows its copy). */
function currentReport(runId: string): InvestigationReports {
  return { investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: runId, state: "CLOSED", digs: 0, current: 1,
    versions: [{ report_version: 1, closed_at: "2026-11-21T07:00:00.000Z", state: "READY", written_at: "2026-11-21T08:00:00.000Z",
      answer: { segments: ["The report's answer."] }, story: null, sources: [], shortened: false }] } as unknown as InvestigationReports;
}

let publicRoot: Root | null = null;
let publicHost: HTMLElement | null = null;

async function mountPublic(): Promise<HTMLElement> {
  const { PublicDebatePageClient } = await import("../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js");
  window.history.replaceState(null, "", `/public/debate/${REF}`);
  publicHost = document.createElement("main");
  document.body.append(publicHost);
  publicRoot = createRoot(publicHost);
  await act(async () => publicRoot!.render(
    <PublicDebatePageClient debate={DEBATE} locale="en" storyLocale="en" storyCatalog={publicEnglish} publicCatalog={publicEnglish}
      homeCatalog={homeEnglish} v4Catalog={CATALOG} />
  ));
  await settle();
  await settle();
  return publicHost;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  scene.session = "OWNER";
  scene.ownReads = [];
  scene.debate = DEBATE;
  scene.answer = { ...seededAnswer(RUN), path_rewrites: PATH_REWRITES[RUN] } as Answer;
  scene.running = [];
});

afterEach(async () => {
  await unmountMap();
  if (publicRoot !== null) await act(async () => publicRoot!.unmount());
  publicRoot = null;
  publicHost?.remove();
  publicHost = null;
  vi.useRealTimers();
});

/**
 * The head as a reader sees it, for a comparison: the report's slot as its visible words (each address presses its own report: the owner's
 * report, or the page's), and the owner's "See its page", which the public page leaves out because it is that page.
 */
function drawnHead(root: ParentNode): string {
  const head = root.querySelector<HTMLElement>("[data-debate-head]");
  if (head === null) throw new Error("no head");
  const copy = head.cloneNode(true) as HTMLElement;
  const report = copy.querySelector<HTMLElement>("[data-debate-report]")!;
  report.textContent = (report.textContent ?? "").replace(/\s+/gu, " ").trim();
  copy.querySelector(`[data-public-stage] a[href="/public/debate/${REF}"]`)?.remove();
  // React's own ids (a dialog's aria-controls) count the components drawn before, so they differ from page to page.
  return copy.outerHTML.replace(/>\s+</gu, "><").replace(/_r_[0-9a-z]+_/gu, "_r_id_");
}

describe("one head for both addresses", () => {
  it("the same public debate draws the same head at the owner's address and at the public address for its owner", async () => {
    harness.investigation = currentReport(RUN);
    await mountMap(1600, RUN);
    await settle();
    const owners = drawnHead(page());
    const publicPage = await mountPublic();
    const publics = drawnHead(publicPage);
    expect(publics).toBe(owners);
    // In the design's order: the title, the byline with its upvotes, the owner's mark, the totals line, the report; "Report a problem" at the end.
    const head = publicPage.querySelector<HTMLElement>("[data-debate-head]")!;
    const parts = [...head.querySelectorAll("[data-debate-title], [data-public-byline], [data-public-votes], [data-public-stage], [data-v4-totals], [data-debate-report], [data-public-acts]")]
      .map((part) => [...part.attributes].map((attribute) => attribute.name).find((name) => name.startsWith("data-")));
    expect(parts).toEqual(["data-debate-title", "data-public-byline", "data-public-votes", "data-public-stage", "data-v4-totals", "data-debate-report", "data-public-acts"]);
    expect(head.querySelector("h1")!.textContent).toBe(QUESTION);
    expect(head.querySelector("[data-public-byline]")!.textContent).toContain("Quiet Heron");
    expect(head.querySelector("[data-debate-report]")!.textContent).toContain(CATALOG["v4.reportButton.read"]);
    // The owner's address shows the debate's own answer under the head, never the report's words in its place.
    expect(page().querySelector(".m4AnswerCard")!.textContent).not.toContain("The report's answer.");
  });

  it("a debate that is not public draws the owner's own byline and no public parts", async () => {
    scene.debate = null;
    await mountMap(1600, crypto.randomUUID());
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(head.querySelector("[data-public-byline]")!.textContent).toBe(
      CATALOG["v4.head.askedByYou"]!.replace("{date}", formatDate("en", "2026-10-27T15:40:00.000Z", { dateStyle: "long" })));
    expect(head.querySelector("[data-public-votes], [data-public-acts]")).toBeNull();
    // One page heading: the head's title.
    expect([...page().querySelectorAll("h1")].map((heading) => heading.textContent)).toEqual([QUESTION]);
  });
});

describe("the owner's controls on the public address", () => {
  const path = { id: "n-smr", line: "Small modular reactors could be ready in time." } as unknown as V4Path;
  const waitingDig = (): void => {
    addDig({ parentRunId: RUN, runIds: [RUN], dig: { target: { kind: "path", path }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS },
      sharePercent: null, showMode: true, send: async (): Promise<DigUndoResult> => ({ kind: "STOPPED" }), failedLine: "Not started.", alive: () => true });
  };

  it("the owner sees each of them: the mark with Copy link, what their digs did since their last visit, a dig at work, the queue with Undo", async () => {
    harness.lastVisit = { at: "2026-10-28T00:00:00.000Z", items: {} };
    const child = "d9000000-0000-4000-8000-000000000009";
    harness.records = { parent: null, children: [{ parent_run_id: RUN, child_run_id: child, places: ["path:n-smr"], mode: "quick", created_at: "2026-12-03T08:00:00.000Z" }] };
    scene.running = [child];
    waitingDig();
    const main = await mountPublic();
    expect(scene.ownReads).toEqual([REF]);
    const owner = main.querySelector<HTMLElement>("[data-debate-head] [data-debate-owner]")!;
    expect(owner.querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
    expect(owner.querySelector("[data-public-copy-link]")!.textContent).toBe(CATALOG["v4.publicMark.copyLink"]);
    // "See its page" would lead to this very page.
    expect(owner.querySelector(`a[href="/public/debate/${REF}"]`)).toBeNull();
    const notes = main.querySelector<HTMLElement>("[data-owner-notes]")!;
    expect(notes.querySelector(".m4DigsDid")!.textContent).toContain(CATALOG["v4.changes.sinceLastVisit"]);
    expect(notes.querySelector("[data-dig-progress]")!.textContent).toContain(CATALOG["v4.rail.digsRunning.one"]);
    // Between the answer and the map, where the owner's own page has them.
    expect(main.querySelector("[data-public-answer]")!.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notes.compareDocumentPosition(main.querySelector("[data-public-map]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...main.querySelectorAll(".m4Undo button")].some((button) => button.textContent === CATALOG["v4.dig.undo"])).toBe(true);
  });

  for (const who of ["OUT", "OTHER"] as const) {
    it(`${who === "OUT" ? "a visitor" : "another signed-in person"} sees none of them`, async () => {
      scene.session = who;
      harness.lastVisit = { at: "2026-10-28T00:00:00.000Z", items: {} };
      const main = await mountPublic();
      // A visitor's page never asks; another person's asks and is told nothing.
      expect(scene.ownReads).toEqual(who === "OUT" ? [] : [REF]);
      expect(main.querySelector("[data-debate-owner], [data-public-stage], [data-public-copy-link], [data-owner-notes], .m4DigsDid, [data-dig-progress], .m4QuestionShare")).toBeNull();
      expect(main.querySelector(".m4Undo")).toBeNull();
      // Votes and "Report a problem" stay, for everyone.
      expect(main.querySelector("[data-debate-head] [data-public-votes]")).not.toBeNull();
      expect(main.querySelector("[data-debate-head] [data-public-acts]")).not.toBeNull();
    });
  }
});
