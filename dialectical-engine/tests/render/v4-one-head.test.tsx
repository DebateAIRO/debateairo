// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnswerSchema, PublicDebateSchema, RunProjectionSchema, type Answer, type AnswerBranches, type InvestigationReports, type PublicDebate, type RunProjection
} from "../../packages/contract/src/index.js";
import { addDig, DIG_UNDO_MS, type DigUndoResult } from "../../apps/ui/lib/v4/digUndo.js";
import { resetKeptPages } from "../../apps/ui/lib/v4/keptPage.js";
import { snapshotItems } from "../../apps/ui/lib/v4/changes.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import type { V4Path } from "../../apps/ui/lib/v4/types.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import { DIG_RUNS, PATH_REWRITES } from "../../tools/v4-mock-api/rewrite-seed.js";
import { createSeed, END_GAME_SCENES, endGameAnswerOf } from "../../tools/v4-mock-api/seed.js";
import { advance, CATALOG, harness, mountMap, page, resetHarness, seededAnswer, seededStory, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * One head for a debate at both of its addresses: the owner's own page and its public page draw the same head, from each page's own reads,
 * and the owner's page draws it while the debate still runs. The owner, signed in at the public address, also sees their own controls there
 * (the Public mark, what their digs did since their last visit as the page shows it, the line while a dig is at work); a visitor and any other
 * signed-in person see none of them. "Copy link" and "Report a problem" are every reader's.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const RUN = DIG_RUNS.root;
const TOTALS = { ais: 4, calls: 65, searches: 0, pages: 0, digs: 2 };
const QUESTION = "Should countries build new nuclear power, or put the money into renewables and storage?";
const DIG_NO_REWRITE = "d9000000-0000-4000-8000-000000000009";

type Stage = "PUBLIC" | "PRIVATE" | "PENDING" | "WILL_BE_PUBLIC";

/** Who the session is, what the visibility read and the public read say, and what the owner's reads give. */
const scene = vi.hoisted(() => ({
  session: "OWNER" as "OWNER" | "OTHER" | "OUT", ownReads: [] as string[], stage: "PUBLIC" as string,
  /** Migration 0206: the person's own reports on the page its check kept off it, as their own read lists them. */
  keptOff: [] as unknown[],
  debate: null as unknown, publicRead: "OK" as "OK" | "FAIL" | "HIDDEN" | "PENDING", publicReads: 0,
  answer: null as unknown, digAnswers: {} as Record<string, unknown>, running: [] as string[], answerReads: 0
}));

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
        return { run_id: scene.session === "OWNER" && ref === REF ? RUN : null, ...(scene.keptOff.length === 0 ? {} : { kept_off_reports: scene.keptOff }) };
      },
      readPublicDebate: async () => {
        scene.publicReads += 1;
        if (scene.publicRead === "PENDING") return new Promise(() => undefined);
        if (scene.publicRead === "HIDDEN") throw new (await import("@debateai/contract")).ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW", "DEBATE_UNDER_REVIEW");
        if (scene.publicRead === "FAIL") throw new Error("DEBATE_UNDER_REVIEW");
        return scene.debate;
      },
      readRunAnswer: async (runId: string) => {
        if (runId === RUN) {
          scene.answerReads += 1;
          return scene.answer;
        }
        if (scene.digAnswers[runId] === undefined) throw new Error("not readable");
        return scene.digAnswers[runId];
      },
      readRun: async (runId: string) => ({ run_ref: runId, question_line: "A dig", state: scene.running.includes(runId) ? "RUNNING" : "SETTLED",
        terminal_reason: null, hold_until: null })
    }
  };
});
// The debate's stage as the visibility read says it (PENDING: the read has not answered); its totals are the same at both addresses.
vi.mock("@/lib/v4/publicState", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/publicState.js")>();
  return {
    ...real,
    usePublicStage: (runId: string | null) => {
      if (runId === null || scene.stage === "PRIVATE") return null;
      if (scene.stage === "PENDING") return undefined;
      return scene.stage === "PUBLIC" ? { kind: "PUBLIC" as const, publicRef: REF } : { kind: scene.stage };
    }
  };
});
vi.mock("@/lib/v4/runCalls", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/runCalls.js")>();
  return { ...real, useRunCalls: (runId: string | null, ready: boolean) => (runId !== null && ready ? { paths: [], totals: TOTALS } : null) };
});

const REPORT_COPY = { report_version: 1, written_at: "2026-11-21T08:00:00.000Z", writer: null, answer: { segments: ["The report's answer."] }, story: null,
  sources: [], shortened: false };
const BASE = {
  public_ref: REF, author_pseudonym: "Quiet Heron", question: QUESTION, published_at: "2026-11-20T08:00:00.000Z", language: "en", vote_count: 7,
  answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate", summary_segments: [{ text: "A made-up summary." }],
    badges: [], residual_objections: [], reversal_point: "A made-up turn.", as_of: "2026-11-20T08:00:00.000Z" },
  calls: { paths: [], totals: TOTALS }
};
const debateWith = (extra: Record<string, unknown>): PublicDebate => PublicDebateSchema.parse({ ...BASE, ...extra });
const DEBATE: PublicDebate = debateWith({ reports: [REPORT_COPY] });

const finished = { report_version: 1, closed_at: "2026-11-21T07:00:00.000Z", state: "READY", written_at: "2026-11-21T08:00:00.000Z",
  answer: { segments: ["The report's answer."] }, story: null, sources: [], shortened: false };
/** The owner's own report: none yet, or one finished version (the public page shows its copy). */
function ownReports(state: "OPEN" | "CLOSED", versions: readonly unknown[], digs = 0): InvestigationReports {
  return { investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: RUN, state, digs, versions,
    current: versions.length === 0 ? null : 1 } as unknown as InvestigationReports;
}

let publicRoot: Root | null = null;
let publicHost: HTMLElement | null = null;

async function mountPublic(debate: PublicDebate = DEBATE): Promise<HTMLElement> {
  const { PublicDebatePageClient } = await import("../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js");
  window.history.replaceState(null, "", `/public/debate/${REF}`);
  publicHost = document.createElement("main");
  document.body.append(publicHost);
  publicRoot = createRoot(publicHost);
  await act(async () => publicRoot!.render(
    <PublicDebatePageClient debate={debate} locale="en" storyLocale="en" storyCatalog={publicEnglish} publicCatalog={publicEnglish}
      homeCatalog={homeEnglish} v4Catalog={CATALOG} />
  ));
  await settle();
  await settle();
  return publicHost;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  resetKeptPages();
  scene.session = "OWNER";
  scene.ownReads = [];
  scene.stage = "PUBLIC";
  scene.debate = DEBATE;
  scene.publicRead = "OK";
  scene.publicReads = 0;
  scene.answer = { ...seededAnswer(RUN), path_rewrites: PATH_REWRITES[RUN] } as Answer;
  scene.digAnswers = {};
  scene.running = [];
  scene.answerReads = 0;
});

afterEach(async () => {
  await unmountMap();
  if (publicRoot !== null) await act(async () => publicRoot!.unmount());
  publicRoot = null;
  publicHost?.remove();
  publicHost = null;
  vi.useRealTimers();
});

const flat = (node: Node | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

/** The report place's controls as a reader meets them: each link and button with its words, and the words between them, in order. */
function reportControls(slot: Element): string[] {
  const found: string[] = [];
  const walk = (node: Node): void => {
    if (node instanceof Element) {
      if (node.getAttribute("aria-hidden") === "true" || node.classList.contains("sr") || node.getAttribute("role") === "status") return;
      if (node.matches("a, button")) {
        found.push(`${node.tagName.toLowerCase()}: ${flat(node)}`);
        return;
      }
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const words = (node.textContent ?? "").trim();
      if (words.length > 0) found.push(`text: ${words}`);
      return;
    }
    node.childNodes.forEach(walk);
  };
  walk(slot);
  return found;
}

/**
 * The markup of the head and of the block under the answer, for a comparison. Two parts are each address's own by design and are
 * compared apart: the report's place (each address presses its own report and leads to its own report page), given as its controls;
 * and the owner's "See its page", which the public page leaves out because it is that page.
 */
function drawnHead(root: ParentNode): string {
  const head = root.querySelector<HTMLElement>("[data-debate-head]");
  const under = root.querySelector<HTMLElement>("[data-debate-under-answer]");
  if (head === null || under === null) throw new Error("no head, or no block under the answer");
  const copy = document.createElement("div");
  copy.append(head.cloneNode(true), under.cloneNode(true));
  const report = copy.querySelector<HTMLElement>("[data-debate-report]");
  if (report !== null) report.replaceChildren("[the report]");
  copy.querySelector(`[data-public-stage] a[href="/public/debate/${REF}"]`)?.remove();
  // React's own ids (a dialog's aria-controls) count the components drawn before, so they differ from page to page.
  return copy.innerHTML.replace(/>\s+</gu, "><").replace(/_r_[0-9a-z]+_/gu, "_r_id_");
}

/** The page's parts the owner's card orders (C2, 24 Dec 2026), by the names the test gives them, as the document holds them. */
const PARTS = {
  "[data-debate-title]": "question", "[data-public-byline]": "who and when", "[data-public-votes]": "votes", "[data-public-changed]": "review note",
  "[data-one-company]": "one company", ".aiNotice": "AI notice", ".m4AnswerCard": "answer",
  "section[data-end-game]": "the thing asked for", "[data-end-game-details]": "its details", "[data-end-game-history]": "its versions",
  "[data-public-stage]": "owner's line", "[data-v4-totals]": "totals",
  "[data-debate-report]": "report", "[data-public-copy-link]": "Copy link", "[data-public-report]": "Report a problem", ".mp-map": "map"
} as const;
function partsInOrder(root: ParentNode): string[] {
  return [...root.querySelectorAll(Object.keys(PARTS).join(", "))]
    .map((element) => Object.entries(PARTS).find(([selector]) => element.matches(selector))![1]);
}

const TERMS = `text: ${CATALOG["v4.public.report.terms"]}`;

describe("one head for both addresses", () => {
  const cases = [
    {
      name: "a current report: Read the report",
      owner: () => { harness.investigation = ownReports("CLOSED", [finished]); },
      debate: DEBATE,
      controls: [`a: ${CATALOG["v4.reportButton.read"]}`]
    },
    {
      name: "no report yet: Write a report",
      owner: () => { harness.investigation = ownReports("OPEN", []); },
      debate: debateWith({}),
      controls: [`button: ${CATALOG["v4.public.report.write"]}`]
    },
    {
      name: "an older report: its sentence, Read the older report, Write a newer one",
      owner: () => {
        harness.investigation = ownReports("OPEN", [finished], 2);
        harness.answer = { ...seededAnswer(RUN), path_rewrites: PATH_REWRITES[RUN] } as Answer;
      },
      debate: debateWith({ reports: [REPORT_COPY], report_older: true }),
      controls: [`text: ${CATALOG["v4.reportButton.older"]}`, `a: ${CATALOG["v4.reportButton.readOlder"]}`, `button: ${CATALOG["v4.reportButton.writeNewer"]}`]
    }
  ];
  for (const one of cases) {
    it(`the same public debate draws the same head at the owner's address and at the public address for its owner (${one.name})`, async () => {
      one.owner();
      scene.debate = one.debate;
      await mountMap(1600, RUN);
      await settle();
      const owners = drawnHead(page());
      const ownerControls = reportControls(page().querySelector("[data-debate-report]")!);
      const publicPage = await mountPublic(one.debate);
      expect(drawnHead(publicPage)).toBe(owners);
      expect(ownerControls).toEqual(one.controls);
      // The public address says, beside a press that writes a report there, that it uses the presser's quota; the owner's address opens
      // its own short strip first, which says the same before anything is written.
      expect(reportControls(publicPage.querySelector("[data-debate-report]")!).filter((control) => control !== TERMS)).toEqual(one.controls);
    });
  }

  // The owner's card (C2, 24 Dec 2026): "The answer stands right under the question and the AI notice, and the buttons come after it." The
  // order is the document's own, so a screen reader hears it too.
  const ORDER = ["question", "who and when", "votes", "review note", "one company", "AI notice", "answer", "owner's line", "totals", "report", "Copy link",
    "Report a problem", "map"];

  for (const width of [375, 1600] as const) {
    it(`draws the answer right under the question and the AI notice, and one block with the buttons after it, at the owner's address (${width} px)`, async () => {
      harness.investigation = ownReports("CLOSED", [finished]);
      scene.debate = debateWith({ reports: [REPORT_COPY], changed_after_review: true });
      await mountMap(width, RUN);
      await settle();
      // The seeded debate had AIs from several companies; a phone lists the paths in place of the map.
      expect(partsInOrder(page())).toEqual(ORDER.filter((part) => part !== "one company" && (part !== "map" || width === 1600)));
    });
  }

  it("draws the same order at the public address: for its owner, and for a visitor without the owner's line", async () => {
    const shown = debateWith({ reports: [REPORT_COPY], changed_after_review: true, one_company: true });
    // A page shown before is read again before it is seen: the read holds the same debate.
    scene.debate = shown;
    const owners = await mountPublic(shown);
    expect(partsInOrder(owners).slice(0, ORDER.length)).toEqual(ORDER);
    await act(async () => publicRoot!.unmount());
    publicHost?.remove();
    scene.session = "OUT";
    const visitors = ORDER.filter((part) => part !== "owner's line");
    expect(partsInOrder(await mountPublic(shown)).slice(0, visitors.length)).toEqual(visitors);
  });

  // Where the answer is the thing asked for, the block comes after all of it: the thing, what could change it and why, its earlier versions.
  it("draws the block after the whole of an answer that is the thing asked for, at both addresses", async () => {
    const dug = AnswerSchema.parse({ ...endGameAnswerOf(createSeed(storyFixtures), END_GAME_SCENES.find((one) => one.key === "DUG")!), run_ref: RUN });
    const version = dug.main_answer!.current!;
    harness.answer = dug;
    harness.investigation = ownReports("CLOSED", [finished]);
    const shown = debateWith({ reports: [REPORT_COPY], changed_after_review: true, one_company: true, end_game: dug.end_game,
      main_answer_update: { updated_at: "2026-12-22T08:00:00.000Z", segments: version.segments } });
    scene.debate = shown;
    const order = ORDER.flatMap((part) => (part === "answer" ? ["the thing asked for", "its details", "its versions"] : [part]));
    await mountMap(1600, RUN);
    await settle();
    expect(partsInOrder(page())).toEqual(order.filter((part) => part !== "one company"));
    expect(partsInOrder(await mountPublic(shown)).slice(0, order.length)).toEqual(order);
  });

  it("the block under the answer holds the owner's line, the totals, the report, Copy link and Report a problem; the head holds none of them", async () => {
    harness.investigation = ownReports("CLOSED", [finished]);
    await mountMap(1600, RUN);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    const under = page().querySelector<HTMLElement>("[data-debate-under-answer]")!;
    expect(page().querySelectorAll("[data-debate-under-answer]")).toHaveLength(1);
    // Right after the answer: nothing stands between the two.
    expect(under.previousElementSibling).toBe(page().querySelector(".m4AnswerCard"));
    expect(head.querySelector("[data-debate-owner], [data-public-stage], [data-v4-totals], [data-debate-report], [data-public-acts], button[data-public-copy-link]")).toBeNull();
    expect(head.querySelector("h1")!.textContent).toBe(QUESTION);
    expect(flat(under.querySelector("[data-public-acts] [data-public-copy-link]"))).toBe(CATALOG["v4.publicMark.copyLink"]);
    // The owner's mark says the state and leads to the public page; the page's one "Copy link" is at the block's end side.
    expect(page().querySelectorAll("[data-public-copy-link]")).toHaveLength(1);
    expect(under.querySelector(`[data-public-stage='PUBLIC'] a[href="/public/debate/${REF}"]`)).not.toBeNull();
    expect(under.querySelector("[data-public-acts] [data-public-report]")).not.toBeNull();
    // A finished debate has no steps line at either address: its report is the button under the answer.
    expect(page().querySelector(".a4Steps")).toBeNull();
    expect(page().querySelector(".m4AnswerCard")!.textContent).not.toContain("The report's answer.");
  });
});

describe("the owner's address before and after its reads", () => {
  const asked = (): string => CATALOG["v4.head.askedByYou"]!.split("{date}")[0]!.trim();

  it("a private debate: the owner's own line with the date its answer is as of, no public parts, and no public read", async () => {
    scene.stage = "PRIVATE";
    await mountMap(1600, crypto.randomUUID());
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(flat(head.querySelector("[data-public-byline]"))).toBe(
      CATALOG["v4.head.askedByYou"]!.replace("{date}", formatDate("en", "2026-10-27T15:40:00.000Z", { dateStyle: "long" })));
    expect(page().querySelector("[data-public-votes], [data-public-acts], [data-public-stage]:not([data-public-stage='PRIVATE']), [data-debate-byline-held]")).toBeNull();
    expect(scene.publicReads).toBe(0);
    // One page heading: the head's title.
    expect([...page().querySelectorAll("h1")].map((heading) => heading.textContent)).toEqual([QUESTION]);
  });

  it("while the visibility read has not answered: nothing is said private or public, and the byline's and the public buttons' places are kept", async () => {
    scene.stage = "PENDING";
    await mountMap(1600, RUN);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(head.querySelector("[data-debate-byline-held]")?.getAttribute("aria-hidden")).toBe("true");
    expect(page().querySelector("[data-debate-under-answer] [data-public-acts] [data-public-acts-held]")?.getAttribute("aria-hidden")).toBe("true");
    // The kept place is drawn with the real buttons' own classes and marks (design D, 29 Dec 2026), so nothing moves when they arrive.
    const held = [...page().querySelectorAll<HTMLElement>("[data-public-acts-held] > .btn")];
    expect(held.map((one) => one.className)).toEqual(["btn out sm", "btn sm pd-rep"]);
    expect(held.every((one) => one.firstElementChild?.tagName.toLowerCase() === "svg")).toBe(true);
    expect(page().querySelector("[data-public-byline], [data-public-stage]")).toBeNull();
    expect(flat(head)).not.toContain(asked());
    expect(scene.publicReads).toBe(0);
  });

  it("while the public read has not answered: the byline's place is kept, and the end side is the public debate's", async () => {
    scene.publicRead = "PENDING";
    await mountMap(1600, RUN);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(head.querySelector("[data-debate-byline-held]")).not.toBeNull();
    expect(page().querySelector("[data-debate-under-answer] [data-public-acts] [data-public-copy-link]")).not.toBeNull();
    expect(flat(head)).not.toContain(asked());
  });

  it("when the public read fails: the head says the debate is public with what it knows, never the private line", async () => {
    scene.publicRead = "FAIL";
    await mountMap(1600, RUN);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(flat(head.querySelector("[data-public-byline]"))).toBe(CATALOG["v4.head.publicByYou"]);
    expect(page().querySelector("[data-debate-under-answer] [data-public-stage='PUBLIC']")).not.toBeNull();
    expect(page().querySelector("[data-debate-under-answer] [data-public-acts] [data-public-copy-link]")).not.toBeNull();
    expect(page().querySelector("[data-public-votes]")).toBeNull();
    expect(flat(head)).not.toContain(asked());
  });

  it("a public debate's own page that holds a private dig of theirs: who asked and when, never \"public\", and no upvote count", async () => {
    harness.answer = seededAnswer(RUN, { holds_private_dig: true });
    await mountMap(1600, RUN);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(flat(head.querySelector("[data-public-byline]"))).toBe(
      CATALOG["v4.head.askedByYou"]!.replace("{date}", formatDate("en", harness.answer.as_of, { dateStyle: "long" })));
    expect(head.querySelector("[data-public-votes]")).toBeNull();
    expect(page().querySelector("[data-debate-under-answer] [data-public-stage='PUBLIC']")).not.toBeNull();
  });
});

// A path debate still running: its run read draws the map at once.
const LINE = "Should Romania build new nuclear plants?\n\nLooking at Romania. Up to 2050.";
function runningRead(runId: string): RunProjection {
  const titles = ["Keeping the lights on", "Calm winter week", "Security risks"];
  const branches: AnswerBranches = {
    source: "MENU", width: 3, more: [], also_raised: [], main_trust: null, carry_on_to_report: false,
    paths: titles.map((title, at) => ({
      path_id: `b${String(at + 1)}`, order: at + 1, title, question: `What about ${title}?`, author: "AI_SUGGESTION",
      viewpoints: [{ title, question: `What about ${title}?`, own: false }], state: "LOOKING", root_node_id: null, outcome: null
    }))
  } as unknown as AnswerBranches;
  return RunProjectionSchema.parse({ run_ref: runId, question_line: LINE, state: "RUNNING", terminal_reason: null, hold_until: null, branches,
    path_progress: [1, 2, 3].map((n) => ({ path_id: `b${String(n)}`, step: "ARGUING", points: ["PUT_FORWARD"], findings: [] })) });
}

describe("the same head while the debate runs", () => {
  it("a running debate keeps its buttons where they were: the owner's line in the head, and no block under an answer there is not yet", async () => {
    scene.stage = "WILL_BE_PUBLIC";
    const runId = crypto.randomUUID();
    harness.run = runningRead(runId);
    await mountMap(1600, runId);
    await settle();
    expect(page().querySelector("[data-debate-head] [data-debate-owner] [data-public-stage='WILL_BE_PUBLIC']")).not.toBeNull();
    expect(page().querySelector("[data-debate-under-answer], .m4AnswerCard")).toBeNull();
  });

  it("draws the four steps, the question as it was sent, and the line that says the question will be public", async () => {
    scene.stage = "WILL_BE_PUBLIC";
    const runId = crypto.randomUUID();
    harness.run = runningRead(runId);
    await mountMap(1600, runId);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(head.querySelector(".a4Steps")).not.toBeNull();
    expect(flat(head.querySelector("[data-public-stage='WILL_BE_PUBLIC']"))).toBe(CATALOG["v4.publicMark.WILL_BE_PUBLIC"]);
    expect(flat(head.querySelector("[data-debate-title] [aria-hidden='true']"))).toBe("Should Romania build new nuclear plants? Looking at Romania. Up to 2050.");
    expect(flat(head.querySelector("[data-debate-title] .sr"))).toBe("Should Romania build new nuclear plants?");
    expect(head.querySelector("[data-public-acts], [data-debate-report], [data-public-byline]")).toBeNull();
  });

  it("before any path is drawn, the first screen says it too, under the question", async () => {
    scene.stage = "WILL_BE_PUBLIC";
    const runId = crypto.randomUUID();
    harness.run = RunProjectionSchema.parse({ run_ref: runId, question_line: "A question still being asked?", state: "RUNNING", terminal_reason: null, hold_until: null });
    await mountMap(1600, runId);
    await settle();
    expect(flat(page().querySelector(".m4DebFirstCard [data-public-stage='WILL_BE_PUBLIC']"))).toBe(CATALOG["v4.publicMark.WILL_BE_PUBLIC"]);
  });

  it("when it finishes, the steps go and focus that was on them goes to the head's title, in the same head; the owner's line goes under the answer", async () => {
    scene.stage = "WILL_BE_PUBLIC";
    const runId = crypto.randomUUID();
    harness.run = runningRead(runId);
    await mountMap(1600, runId);
    await settle();
    const head = page().querySelector<HTMLElement>("[data-debate-head]")!;
    expect(head.querySelector("[data-debate-owner] [data-public-stage]")).not.toBeNull();
    expect(page().querySelector("[data-debate-under-answer]")).toBeNull();
    const link = head.querySelector<HTMLAnchorElement>(".a4Steps a")!;
    await act(async () => link.focus());
    harness.run = null;
    harness.answer = seededAnswer(runId);
    harness.story = seededStory();
    await advance(5_000);
    await settle();
    expect(page().querySelector("[data-debate-head]")).toBe(head);
    expect(head.querySelector(".a4Steps")).toBeNull();
    expect(document.activeElement).toBe(head.querySelector("h1"));
    expect(head.querySelector("[data-debate-owner], [data-public-stage]")).toBeNull();
    expect(page().querySelectorAll("[data-debate-under-answer] [data-debate-owner] [data-public-stage='WILL_BE_PUBLIC']")).toHaveLength(1);
  });
});

describe("the owner's controls on the public address", () => {
  /** The owner's last visit, as their own page saved it, with every dig of the answer already seen except `fresh`. */
  function visitWithout(fresh: readonly string[]): void {
    const map = buildV4Map({ runId: RUN, answer: scene.answer as Answer, story: seededStory(), storyGaveUp: true });
    const items = Object.fromEntries(Object.entries(snapshotItems(map, [])).filter(([id]) => id.startsWith("dig:") && !fresh.includes(id.slice(4))));
    harness.lastVisit = { at: "2026-10-28T00:00:00.000Z", items };
  }

  it("the owner sees the mark, one Copy link, and a dig at work", async () => {
    visitWithout([]);
    const running = "d8000000-0000-4000-8000-000000000008";
    harness.records = { parent: null, children: [{ parent_run_id: RUN, child_run_id: running, places: ["path:n-smr"], mode: "quick", created_at: "2026-12-03T08:00:00.000Z" }] };
    scene.running = [running];
    const main = await mountPublic();
    expect(scene.ownReads).toEqual([REF]);
    const owner = main.querySelector<HTMLElement>("[data-debate-under-answer] [data-debate-owner]")!;
    expect(owner.querySelector("[data-public-stage='PUBLIC']")).not.toBeNull();
    expect(main.querySelectorAll("[data-public-copy-link]")).toHaveLength(1);
    expect(main.querySelector("[data-debate-under-answer] [data-public-acts] [data-public-copy-link]")).not.toBeNull();
    // "See its page" would lead to this very page.
    expect(owner.querySelector(`a[href="/public/debate/${REF}"]`)).toBeNull();
    const notes = main.querySelector<HTMLElement>("[data-owner-notes]")!;
    expect(flat(notes.querySelector("[data-dig-progress]"))).toContain(CATALOG["v4.rail.digsRunning.one"]);
    // Between the answer and the map, where the owner's own page has them.
    expect(main.querySelector("[data-public-answer]")!.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notes.compareDocumentPosition(main.querySelector("[data-public-map]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a change this page does not show is named apart with where it stands, never as a change of the page; one still checked says so", async () => {
    visitWithout([DIG_RUNS.ownView, DIG_RUNS.levelOne]);
    scene.digAnswers = { [DIG_RUNS.ownView]: { contribution: { public_ref: REF, state: "CHECKING" } } };
    const main = await mountPublic();
    const notes = main.querySelector<HTMLElement>("[data-owner-notes]")!;
    expect(notes.querySelector(".m4DigsDidNews")).toBeNull();
    const lines = [...notes.querySelectorAll<HTMLElement>("[data-owner-elsewhere] li")].map((line) => [line.dataset.standing, flat(line)]);
    expect(lines.map(([standing]) => standing).sort()).toEqual(["CHECKING", "NOT_ON_PAGE"]);
    expect(lines.find(([standing]) => standing === "CHECKING")![1]).toContain(CATALOG["v4.contribution.CHECKING"]);
    expect(lines.find(([standing]) => standing === "NOT_ON_PAGE")![1]).toContain(CATALOG["v4.owner.notOnPage"]);
    // Nor are their paths listed among what the digs did on this page.
    expect(notes.querySelector(".m4DigsDidList")).toBeNull();
  });

  it.each([
    ["the debate is hidden: it leaves the page", "HIDDEN", 1, true], ["only the dig is: the debate stays", "OK", 1, false], ["that cannot be read: the debate stays", "FAIL", 1, false]
  ] as const)("a dig of the owner's is off the page for a review, and the page reads the debate again: %s", async (_name, answer, reads, gone) => {
    visitWithout([DIG_RUNS.ownView]);
    scene.digAnswers = { [DIG_RUNS.ownView]: { contribution: { public_ref: REF, state: "OFF_THE_PAGE_FOR_REVIEW" } } };
    scene.publicRead = answer;
    const main = await mountPublic();
    expect(scene.publicReads).toBe(reads);
    expect(main.querySelector("[data-public-note='under-review']") !== null).toBe(gone);
    expect(flat(main).includes(QUESTION)).toBe(!gone);
  });

  it("a change the page shows is told as the owner's page tells it, and See it opens it with focus on the panel's heading", async () => {
    visitWithout([DIG_RUNS.noChange]);
    const rewrite = PATH_REWRITES[RUN]!.paths.find((path) => path.position_ref === "n-smr")!.history[0]!;
    const shown = debateWith({ reports: [REPORT_COPY], contributions: [{ position_ref: "n-smr", contributor: "Quiet Heron", contributed_on: "2026-10-30",
      line: "text" in rewrite ? rewrite.text.line : "", summary: "In short.", fate: "SET_ASIDE", what_changed: [] }] });
    const main = await mountPublic(shown);
    const notes = main.querySelector<HTMLElement>("[data-owner-notes]")!;
    expect(flat(notes.querySelector(".m4DigsDidNews"))).toContain(CATALOG["v4.changes.sinceLastVisit"]);
    expect(notes.querySelector("[data-owner-elsewhere]")).toBeNull();
    const see = notes.querySelector<HTMLButtonElement>(".m4DebChangesSee")!;
    await act(async () => see.click());
    await advance(10);
    await settle();
    expect(document.activeElement).toBe(main.querySelector("#public-panel h2"));
  });

  it("a dig that finished without rewriting a path is told as the owner's page tells it; Hide this keeps focus in the notes", async () => {
    visitWithout([]);
    harness.records = { parent: null, children: [{ parent_run_id: RUN, child_run_id: DIG_NO_REWRITE, places: ["path:n-smr"], mode: "quick", created_at: "2026-12-03T08:00:00.000Z" }] };
    const shown = debateWith({ reports: [REPORT_COPY], contributions: [{ position_ref: "n-smr", contributor: "Quiet Heron", contributed_on: "2026-10-30",
      line: (() => { const one = PATH_REWRITES[RUN]!.paths.find((path) => path.position_ref === "n-smr")!.history[0]!; return "text" in one ? one.text.line : ""; })(),
      summary: "In short.", fate: "SET_ASIDE", what_changed: [] }] });
    const main = await mountPublic(shown);
    const notes = main.querySelector<HTMLElement>("[data-owner-notes]")!;
    expect(flat(notes.querySelector(".m4DigsDidNews"))).toContain(CATALOG["v4.digsDid.news.ONE_DONE"]);
    const hide = [...notes.querySelectorAll("button")].find((button) => flat(button) === CATALOG["v4.changes.dismiss"])!;
    await act(async () => hide.focus());
    await act(async () => hide.click());
    await settle();
    expect(notes.querySelector(".m4DigsDidNews")).toBeNull();
    expect(document.activeElement).toBe(notes.querySelector("h2"));
  });

  it("draws nothing above the map when the owner has nothing to be told there", async () => {
    visitWithout([]);
    const main = await mountPublic();
    expect(main.querySelector("[data-owner-notes]")).toBeNull();
    expect(main.querySelector("[data-debate-under-answer] [data-debate-owner]")).not.toBeNull();
  });

  it("reads the owner's digs again every 20 s only while one of them waits or runs", async () => {
    visitWithout([]);
    const running = "d8000000-0000-4000-8000-000000000008";
    harness.records = { parent: null, children: [{ parent_run_id: RUN, child_run_id: running, places: ["path:n-smr"], mode: "quick", created_at: "2026-12-03T08:00:00.000Z" }] };
    scene.running = [running];
    await mountPublic();
    const first = scene.answerReads;
    expect(first).toBeGreaterThan(0);
    await advance(20_100);
    await settle();
    expect(scene.answerReads).toBe(first + 1);
    // The dig finishes: one more read sees it, and then the rhythm stops.
    scene.running = [];
    await advance(20_100);
    await settle();
    const settled = scene.answerReads;
    await advance(120_000);
    await settle();
    expect(scene.answerReads).toBe(settled);
  });

  it("with nothing at work, reads again only after a quota moment or when the tab comes back to the front", async () => {
    visitWithout([]);
    await mountPublic();
    const first = scene.answerReads;
    expect(first).toBeGreaterThan(0);
    await advance(120_000);
    await settle();
    expect(scene.answerReads).toBe(first);
    const { quotaChanged } = await import("../../apps/ui/lib/v4/quotaPulse.js");
    await act(async () => quotaChanged());
    await settle();
    expect(scene.answerReads).toBe(first + 1);
    // Behind other tabs nothing is read; coming back to the front reads once.
    const shown = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    try {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      await settle();
      expect(scene.answerReads).toBe(first + 1);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      await settle();
      expect(scene.answerReads).toBe(first + 2);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
      if (shown !== undefined) Object.defineProperty(Document.prototype, "visibilityState", shown);
    }
  });

  for (const who of ["OUT", "OTHER"] as const) {
    it(`${who === "OUT" ? "a visitor" : "another signed-in person"} sees none of them, and keeps Copy link and Report a problem`, async () => {
      scene.session = who;
      visitWithout([DIG_RUNS.noChange]);
      const main = await mountPublic();
      // A visitor's page never asks; another person's asks and is told nothing.
      expect(scene.ownReads).toEqual(who === "OUT" ? [] : [REF]);
      expect(main.querySelector("[data-debate-owner], [data-public-stage], [data-owner-notes], .m4DigsDid, [data-dig-progress], [data-live-share]")).toBeNull();
      expect(main.querySelector("[data-debate-head] [data-public-votes]")).not.toBeNull();
      expect(main.querySelector("[data-debate-under-answer] [data-public-acts] [data-public-copy-link]")).not.toBeNull();
      expect(main.querySelector("[data-debate-under-answer] [data-public-acts] [data-public-report]")).not.toBeNull();
    });
  }

  // Migration 0206: the page's one own read also hands the report bar the person's own reports its check kept off; no second read.
  it("a signed-in person's own report kept off the page is said under the report button, from the same one read", async () => {
    scene.session = "OTHER";
    scene.keptOff = [{ report_version: 9, refusal: { grounds: ["CONTENT"], certainty: "DOUBTED" } }];
    try {
      const main = await mountPublic();
      expect(scene.ownReads).toEqual([REF]);
      expect(main.querySelector("[data-public-report-kept-off='9'] [data-refusal-why]")!.textContent)
        .toBe("Your report, number 9, was not put on this page: the check could not confirm that it keeps to our content rules. The page is unchanged.");
    } finally {
      scene.keptOff = [];
    }
  });

  it("the digs waiting to start, with Undo, are this browser tab's own queue: a dig pressed here shows its Undo to whoever reads", async () => {
    const path = { id: "n-smr", line: "Small modular reactors could be ready in time." } as unknown as V4Path;
    scene.session = "OUT";
    let main = await mountPublic();
    expect(main.querySelector(".m4Undo")).toBeNull();
    await act(async () => publicRoot!.unmount());
    publicRoot = null;
    publicHost?.remove();
    addDig({ parentRunId: RUN, runIds: [RUN], dig: { target: { kind: "path", path }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS },
      sharePercent: null, showMode: true, send: async (): Promise<DigUndoResult> => ({ kind: "STOPPED" }), failedLine: "Not started.", alive: () => true });
    main = await mountPublic();
    expect([...main.querySelectorAll(".m4Undo button")].some((button) => flat(button) === CATALOG["v4.dig.undo"])).toBe(true);
  });
});
