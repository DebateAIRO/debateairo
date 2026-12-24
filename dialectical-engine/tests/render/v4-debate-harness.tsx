import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import type { AskRoom, AskRoomQuery } from "../../apps/ui/lib/billing/room.js";
import type { ContinueOutcome, RunShareRead } from "../../apps/ui/lib/v4/money.js";
import { resetDigBoxIds } from "../../apps/ui/lib/v4/beforeStartId.js";
import { resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { freshTab } from "../support/v4-tab-kept.js";
import type { DigTrail, V4Load } from "../../apps/ui/lib/v4/load.js";
import type { DigProgressRead } from "../../apps/ui/lib/v4/digProgress.js";
import type { DigLink, DigView, ReadingLevel, SeenSnapshot } from "../../apps/ui/lib/v4/types.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { useWordsKept } from "../../apps/ui/lib/v4/wordsInBoxes.js";
import { detectCrisis, type Answer, type AnswerStory, type AskParent, type DigLinks, type InvestigationReports, type RunProjection, type UsageBorrow } from "../../packages/contract/src/index.js";
import { createSeed } from "../../tools/v4-mock-api/seed.js";

/*
 * Perplexity plan W3-4: the V4 map page (V4DebateClient) in jsdom, for the dig-flow click tests. The page's own code
 * runs (map builder, tree, outline, panel, tray, dig choice, money lines, Undo timer); only its reads and the ask are
 * stand-ins, set per test on `harness`. The seeded answer is the mock API's (tools/v4-mock-api): four paths with dig
 * suggestions of every kind. Each test mounts its own run id, because the page keeps the digs started in this visit in
 * module memory (Decision A: never in the browser).
 *
 * The test files register these stand-ins with vi.mock (vi.mock must sit in the test file itself):
 *   vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
 *   … see tests/render/v4-dig-suggestions.test.tsx.
 * W4-6: the answer read again for rewrites (`loadAnswer`: `harness.fresh`, else the served one), the answers above a dig
 * for its trail (`harness.ancestors`, by run id), each dig's read (`harness.digView`), and the account's last visit.
 */

export const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

const seed = createSeed(fixture);
const ANSWER_ID = "aaaa1111-1111-4111-8111-111111111111";

/** `web`: the answer's web part as the stand-in seeds it ("FREE": a debate that ran on Free, which searches nothing). */
export function seededAnswer(runId: string, extra: Partial<Answer> = {}, web: "PAID" | "FREE" = "PAID"): Answer {
  return {
    ...(seed.answer({
      answerId: ANSWER_ID, runRef: runId,
      question: "Should countries build new nuclear power, or put the money into renewables and storage?",
      askedAt: "2026-10-27T15:12:00.000Z", servedAt: "2026-10-27T15:40:00.000Z", web
    }) as Answer),
    ...extra
  };
}

export const seededStory = (): AnswerStory => seed.story(ANSWER_ID, "READY", "2026-10-27T15:41:00.000Z") as AnswerStory;

/** The answer's `dig` part at `level` (a dig of a path of `parentRunId`). */
export function digPart(parentRunId: string, level: number): Answer["dig"] {
  return { parent_run_id: parentRunId, position_ref: "n-mix", places: ["path:n-mix"], level, picks: [], rewrite: null };
}

type Submit = (questionLine: string, mode: string, origin?: string, parent?: AskParent | null, purposeLines?: unknown,
  about?: ReactNode) => Promise<V4AskOutcome>;

export const harness = {
  planTier: "premium" as "free" | "premium",
  room: null as AskRoom | null,
  submit: vi.fn<Submit>(),
  /** The one-time data consent's answer at a dig's press. */
  ensureConsent: vi.fn<() => Promise<boolean>>(),
  /** Every `dig` the page handed useV4Ask (its room read), newest last. */
  digRooms: [] as unknown[],
  /** What the page does with a refusal that names the typed texts details were found in (handed to useV4Ask). */
  onTypedTexts: null as null | ((typedTexts: readonly Readonly<{ ref: string; rewrite?: string }>[]) => void),
  answer: null as Answer | null,
  story: null as AnswerStory | null,
  /** Set: the page reads a running (not yet served) debate. */
  run: null as RunProjection | null,
  records: { parent: null, children: [] } as DigLinks,
  borrowed: [] as UsageBorrow[],
  continueRun: vi.fn<(runId: string) => Promise<ContinueOutcome>>(),
  /** W4-6: what reading the answer again returns (null: the served one). */
  fresh: null as Answer | null,
  /** W4-6: the answers above a dig, by run id (a missing one cannot be read). */
  ancestors: {} as Record<string, Answer>,
  /** W4-6: how each dig reads (null: done, with a headline and one sure point, as before). */
  digView: null as ((link: DigLink) => DigView) | null,
  /** dig-d1 B: what the open dig's progress read gives (null: none, as today's API: the one calm line). */
  digProgress: null as ((runId: string) => DigProgressRead) | null,
  lastVisit: null as SeenSnapshot | null,
  /** R22 W5-1: the investigation's report versions (null: not readable, the first answer stays). */
  investigation: null as InvestigationReports | null,
  /** While set, the investigation reads wait for it (a page whose first report check has not answered yet). */
  investigationGate: null as Promise<void> | null,
  loadStory: vi.fn(),
  loadAnswer: vi.fn(),
  /** W4-4: "Add to researched"'s press. */
  addToResearched: vi.fn<(runId: string, pathId: string, pageRef: string) => Promise<"READING" | "WAITS_FOR_RESET" | "TRY_AGAIN">>(),
  /** V4 screen review: the page's address after `/debates/<id>` when it is mounted ("?path=…&pick=…"; "" none). */
  search: "",
  /** True: the page follows the browser's own session (tests/render/own-debate-live.test.tsx), which the test then stands in for. */
  followsSession: false,
  /** wait-f1: what reading the debate throws (null: it reads as above). */
  loadError: null as unknown,
  /** map-f6: the debate's read never answers (the page shows its outline). */
  loadPending: false,
  /** How many times the page read the debate itself (its first read and its polls). */
  loadV4Reads: 0,
  /** map-f6: the account's reading level (null: none kept); a promise that never settles keeps it unknown. */
  accountLevel: null as Promise<ReadingLevel | null> | null,
  /**
   * V4 start step, Task 75c (owner answer Q15, 5 Nov): the level the debate was asked at, as its run read says (null: asked
   * without one). The map page shows it; its links carry none (Tasks 76l, 76n); "background", as the address's level was before.
   */
  level: "background" as ReadingLevel | null,
  /**
   * Owner's screen review (3 Nov, dig-f5): the share the second room read says for a whole dig while picks wait (null:
   * none); every query it was asked with, newest last.
   */
  wholeShare: null as number | null,
  digShareReads: [] as unknown[],
  /** dig-f11 / map-f9: what the dig's room read says when it is read again after a quota moment (null: the read fails). */
  roomAgain: null as AskRoom | null,
  /** How many times the dig's room read was asked again (each quota moment, each return to the tab). */
  roomAgainReads: 0,
  /** Set: what the dig's room read says for the query it is asked with, in place of `roomAgain` (a dig at another depth). */
  roomFor: null as ((query: AskRoomQuery) => AskRoom | null) | null,
  /**
   * What the finished run's read says of its share (lib/v4/money.ts readRunShare): the whole, its own work's and the figure stored at
   * Start. Null (the default): the page's own read, as before.
   */
  runShare: null as RunShareRead | null,
  /**
   * dig-f9: useV4Ask's crisis check, run at a dig's press on its own views (true: the help screen opened). By default
   * the real patterns decide, as useV4Ask's own check does.
   */
  offerCrisisHelp: vi.fn<(words: readonly string[]) => boolean>(),
  /** dig-f26: the server named the plan Free, so the debate is public (useV4Ask's freePublicNotice). */
  freePublicNotice: false,
  /**
   * The dig brief (lib/v4/digBrief.ts, through `digBriefMock`): null, no brief is offered, so "Dig here" starts the dig at once as the
   * flow's own tests read it; "AI", the server's brief (HARNESS_BRIEF); "NONE", no brief could be made. Every request asked, newest last.
   */
  brief: null as "AI" | "AI_WIDE" | "NONE" | null,
  briefRequests: [] as unknown[]
};

/**
 * `V4_DIG_BRIEF=NONE` runs a flow suite the way production runs a dig of one point when no brief can be made: "Dig here" shows the brief's
 * fallback, and the harness's `click` presses its Start at once, as a person who leaves the point's words as they are does. Unset: no brief.
 */
const BRIEF_SCENE_FROM_ENV: "NONE" | null = process.env.V4_DIG_BRIEF === "NONE" ? "NONE" : null;

/** The brief the harness's server answers with: one question to the person, and a point that needs facts. */
export const HARNESS_BRIEF = Object.freeze({
  goal_question: "Which kind of storage could cover a windless week, how likely is each to be built in time, and what follows from each?",
  candidates: ["Batteries", "Pumped hydro", "Neither in time"],
  done_when: "Each kind has a likelihood with a reason.",
  already_found: ["Renewables are cheaper per unit of energy."],
  questions: [{ text: "Which week do you mean?", answers: ["A winter week", "Any week"] }],
  needs_facts: true,
  note_for_debaters: "Already found: renewables are cheaper per unit of energy. Weigh batteries, pumped hydro and neither in time against each other."
});

/** The note a brief writes for a dig of one path for each candidate. */
export const HARNESS_PER_CANDIDATE_NOTE = "Argue how likely your path's kind of storage is to cover a windless week in time, and what would follow from it.";

/** lib/v4/digBrief.ts with the harness's server: no brief unless a test asks for one. */
export function digBriefMock(original: Record<string, unknown>) {
  const real = original as unknown as typeof import("../../apps/ui/lib/v4/digBrief.js");
  return {
    ...original,
    briefPlaceOf: (target: Parameters<typeof real.briefPlaceOf>[0]) => (harness.brief === null ? null : real.briefPlaceOf(target)),
    useDigBrief: (request: Parameters<typeof real.useDigBrief>[0], read?: Parameters<typeof real.useDigBrief>[1],
      ...rest: readonly unknown[]) => (real.useDigBrief as (...given: readonly unknown[]) => ReturnType<typeof real.useDigBrief>)(request,
      read ?? (async (asked) => {
        harness.briefRequests.push(asked);
        if (harness.brief === "AI_WIDE") {
          // One path for each candidate offered: the note for such a dig, and each candidate signed as a path of its own.
          return { source: "AI" as const, brief: { ...HARNESS_BRIEF, note_per_candidate: HARNESS_PER_CANDIDATE_NOTE },
            candidate_paths: HARNESS_BRIEF.candidates.map((question, at) => ({ title: question, question, ref: `cand${String(at)}.sig${String(at)}` })) };
        }
        return harness.brief === "AI" ? { source: "AI" as const, brief: HARNESS_BRIEF } : { source: "NONE" as const };
      }), ...rest)
  };
}

export function resetHarness(): void {
  // dig-d3: the waiting digs live in the page's memory across pages; each test starts with none.
  resetDigUndo();
  resetDigBoxIds();
  // So do the dig boxes this tab keeps over a reload.
  resetDigKept();
  freshTab();
  harness.planTier = "premium";
  harness.room = null;
  harness.submit = vi.fn<Submit>(async () => ({ kind: "STARTED", runId: crypto.randomUUID() }));
  harness.ensureConsent = vi.fn(async () => true);
  harness.digRooms = [];
  harness.brief = BRIEF_SCENE_FROM_ENV;
  harness.briefRequests = [];
  harness.answer = null;
  harness.story = seededStory();
  harness.run = null;
  harness.records = { parent: null, children: [] };
  harness.borrowed = [];
  harness.continueRun = vi.fn(async () => ({ kind: "CONTINUING" as const }));
  harness.fresh = null;
  harness.ancestors = {};
  harness.digView = null;
  harness.digProgress = null;
  harness.lastVisit = null;
  harness.investigation = null;
  harness.investigationGate = null;
  harness.loadStory = vi.fn(async () => harness.story);
  harness.loadAnswer = vi.fn(async (runId: string) => harness.fresh ?? harness.answer ?? seededAnswer(runId));
  harness.addToResearched = vi.fn(async () => "READING" as const);
  harness.search = "";
  harness.followsSession = false;
  harness.loadError = null;
  harness.loadPending = false;
  harness.loadV4Reads = 0;
  harness.accountLevel = null;
  harness.level = "background";
  harness.wholeShare = null;
  harness.digShareReads = [];
  harness.roomAgain = null;
  harness.roomAgainReads = 0;
  harness.roomFor = null;
  harness.runShare = null;
  harness.offerCrisisHelp = vi.fn((words: readonly string[]) => words.some((text) => detectCrisis(text).crisis));
  harness.freePublicNotice = false;
}
resetHarness();

// ── The stand-ins (each test file registers them with vi.mock) ────────────────────────────────────────────────────
export const authGateMock = {
  AuthGate: ({ children }: { children: (token: string) => ReactNode }) => children("token")
};
/** Whom the gate let in stays signed in, for as long as the page is open (`mountMap` registers it by itself). */
export const ownDebateSessionMock = {
  V4OwnDebateSession: function SignedInAllAlong({ children }: { children: (page: { afresh: boolean; wordsKept: ReturnType<typeof useWordsKept> }) => ReactNode }) {
    return children({ afresh: false, wordsKept: useWordsKept() });
  }
};
export const headerMock = {
  // `after` (the report strip, after the account button in the real header) follows the extras, as there. The marker
  // stands where the real header draws its account button, so a test can see that the strip comes after it (the wave-2
  // checks, P4: the map's own wiring of `after`, not only V4Header's).
  V4Header: ({ children, after }: { children?: ReactNode; after?: ReactNode }) => (
    <header className="v4StandInHeader">{children}<span data-stand-in-account="" />{after}</header>
  )
};
export const roomNoticeMock = { RoomNotice: () => null };
export const useV4AskMock = {
  useV4Ask: (input: { dig?: unknown; onTypedTexts?: typeof harness.onTypedTexts }) => {
    harness.digRooms.push(input.dig ?? null);
    harness.onTypedTexts = input.onTypedTexts ?? null;
    return {
      planTier: harness.planTier,
      submit: (...args: Parameters<Submit>) => harness.submit(...args),
      // The one-time data consent, asked at a dig's press (lib/v4/useDigQueue.tsx): given, unless a test says otherwise.
      ensureConsent: () => harness.ensureConsent(),
      offerCrisisHelp: (words: readonly string[]) => harness.offerCrisisHelp(words),
      freePublicNotice: harness.freePublicNotice,
      flagsCrisis: () => false,
      room: harness.room,
      submitting: false,
      dialogs: null
    };
  }
};
export function loadMock(original: Record<string, unknown>) {
  return {
    ...original,
    loadV4: async (id: string) => {
      harness.loadV4Reads += 1;
      if (harness.loadPending) return new Promise(() => undefined);
      if (harness.loadError !== null) throw harness.loadError;
      // Task 75c: the debate's own level comes with the run read, and loadV4 carries it to the served answer.
      const level = harness.level;
      return harness.run !== null
        ? { kind: "RUN", runId: id, run: level === null ? harness.run : { ...harness.run, reading_level: level } }
        : { kind: "SERVED", runId: id, answer: harness.answer ?? seededAnswer(id), story: harness.story, ...(level === null ? {} : { level }) };
    },
    loadStory: (...args: unknown[]) => harness.loadStory(...args),
    loadAnswer: (runId: string) => harness.loadAnswer(runId),
    addToResearched: (runId: string, pathId: string, pageRef: string) => harness.addToResearched(runId, pathId, pageRef),
    loadInvestigation: async () => {
      if (harness.investigationGate !== null) await harness.investigationGate;
      return harness.investigation;
    },
    // The trail's own walk up the answers runs; only its reads are the harness's.
    loadDigTrail: (dig: Answer["dig"]) => (original.loadDigTrail as (dig: unknown, client: unknown) => Promise<DigTrail>)(dig, {
      readRunAnswer: async (runId: string) => {
        const above = harness.ancestors[runId];
        if (above === undefined) throw new Error("not readable");
        return above;
      }
    }),
    loadDigView: async (link: DigLink): Promise<DigView> => harness.digView?.(link) ?? ({
      link, state: "DONE", headline: "The dig's short answer.", counts: { SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }
    }),
    // dig-d1 B: the open dig's progress read; none by default, as today's API (the page never reads the network here).
    loadDigProgress: async (runId: string): Promise<DigProgressRead> => harness.digProgress?.(runId) ?? { kind: "ABSENT" }
  };
}
export function digIndexMock(original: Record<string, unknown>) {
  return { ...original, readQuestionIndex: async () => [] };
}
export function accountMemoryMock(original: Record<string, unknown>) {
  return {
    ...original,
    readDigRecords: async () => harness.records,
    readAccountLevel: () => harness.accountLevel ?? Promise.resolve(null),
    saveAccountLevel: async () => true,
    readLastVisit: async () => harness.lastVisit,
    recordLastVisit: async () => true,
    recordDig: async () => true
  };
}
export function moneyMock(original: Record<string, unknown>) {
  return {
    ...original,
    readBorrowed: async () => harness.borrowed,
    continueRun: (runId: string) => harness.continueRun(runId),
    readDigShare: async (query: unknown) => {
      harness.digShareReads.push(query);
      return harness.wholeShare;
    },
    readDigRoom: async (query: AskRoomQuery) => {
      harness.roomAgainReads += 1;
      return harness.roomFor === null ? harness.roomAgain : harness.roomFor(query);
    },
    readRunShare: (runId: string) => harness.runShare === null
      ? (original.readRunShare as (runId: string) => Promise<unknown>)(runId)
      : Promise.resolve({ ...harness.runShare, final: true })
  };
}

// ── Mounting ──────────────────────────────────────────────────────────────────────────────────────────────────────
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

/**
 * The page's layout queries: phone (< 768 px), tablet (768-1099 px), laptop (1100-1439 px, map-d3: only the opened path
 * unfolds) or the wide desktop (the whole tree, as before map-d3).
 */
export type MapWidth = 375 | 800 | 1280 | 1600;

export function stubWidth(width: MapWidth): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => {
      const max = Number(/max-width:\s*(\d+)px/u.exec(query)?.[1] ?? "0");
      return { matches: width <= max, media: query, addEventListener() {}, removeEventListener() {} };
    }
  });
}

/** Lets the page's reads land (fake timers: their promises, then any timer up to `ms`). */
export async function settle(ms = 1): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(round === 0 ? ms : 1);
    });
  }
}

/** Moves the fake clock on by `ms`, inside act (the Undo countdown and the send are timers). */
export async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/**
 * Mounts the map page of a fresh run id at `width` (the wide desktop by default); returns the run id. W4-6: `initialPath`
 * as `?path=` names it; map-f6: `initialLevel` is the level the address carries.
 */
export async function mountMap(width: MapWidth = 1600, runId: string = crypto.randomUUID(), initialPath: string | null = null,
  initialLevel: ReadingLevel | null = "background", initialLoad: V4Load | null = null,
  leavePage?: (href: string) => void,
  /** More of the page's own props (the website's private-copy switch, where it goes after a dig kept private). */
  more: Readonly<{ privateCopyOn?: boolean; goTo?: (href: string) => void;
    /** The page read again where it stands: its address and what this tab keeps stay (a reload). */
    reload?: true }> = {}): Promise<string> {
  stubWidth(width);
  // The page reads (and writes) its question and picks in the address: each test starts from its own page address.
  const query = harness.search !== "" ? harness.search : initialPath === null ? "" : `?path=${encodeURIComponent(initialPath)}`;
  if (more.reload !== true) window.history.replaceState(null, "", `/debates/${runId}${query}`);
  // The person the gate let in (`authGateMock`) stays signed in, but for the test that follows the session itself.
  if (harness.followsSession) vi.doUnmock("../../apps/ui/components/v4/V4OwnDebateSession.js");
  else vi.doMock("../../apps/ui/components/v4/V4OwnDebateSession.js", () => ownDebateSessionMock);
  const { V4DebateClient } = await import("../../apps/ui/components/v4/V4DebateClient.js");
  host = document.createElement("div");
  startBriefsAsTheyShow(host);
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(
    <V4DebateClient id={runId} initialPath={initialPath} initialLevel={initialLevel} catalog={CATALOG} homeCatalog={{}} newDebateCatalog={{}}
      billingCatalog={{}} locale="en" crisisCountryHint={null} initialLoad={initialLoad} {...(leavePage === undefined ? {} : { leavePage })} {...more} />
  ));
  await settle();
  return runId;
}

export async function unmountMap(): Promise<void> {
  briefStarter?.disconnect();
  briefStarter = null;
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}

// ── Finding things on the page ────────────────────────────────────────────────────────────────────────────────────
export function page(): HTMLDivElement {
  if (host === null) throw new Error("not mounted");
  return host;
}

export function text(): string {
  return (page().textContent ?? "").replace(/\s+/g, " ");
}

/**
 * An element's words as they are read out: once each. What is drawn for the eye only (`aria-hidden`) is left out. The answer's
 * paragraphs set their first sentence a second time for the page beside the index (V 2026-12-18), so a test that looks for an
 * answer's text whole reads it this way.
 */
export function readOut(within: Element = page()): string {
  const copy = within.cloneNode(true) as Element;
  for (const drawnOnly of [...copy.querySelectorAll("[aria-hidden='true']")]) drawnOnly.remove();
  return (copy.textContent ?? "").replace(/\s+/g, " ");
}

export function buttonNamed(name: string, within: ParentNode = page()): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].find((button) => button.textContent?.replace(/\s+/g, " ").trim() === name);
  if (found === undefined) throw new Error(`no button "${name}"`);
  return found;
}

export function buttonsNamed(name: string, within: ParentNode = page()): HTMLButtonElement[] {
  return [...within.querySelectorAll("button")].filter((button) => button.textContent?.replace(/\s+/g, " ").trim() === name);
}

export async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await settle();
}

/**
 * V4_DIG_BRIEF=NONE: a brief that came back with nothing is started as soon as it shows, the point's own words left as they are, whatever
 * pressed "Dig here" (a click, a key, the phone's bar), as a person who presses Start at once does.
 */
let briefStarter: MutationObserver | null = null;
function startBriefsAsTheyShow(root: HTMLElement): void {
  if (BRIEF_SCENE_FROM_ENV !== "NONE") return;
  briefStarter = new MutationObserver(() => {
    const start = root.querySelector<HTMLButtonElement>('[data-dig-brief="none"] [data-dig-brief-start]:not([data-auto-pressed])');
    if (start === null) return;
    start.setAttribute("data-auto-pressed", "");
    start.click();
  });
  briefStarter.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-dig-brief"] });
}

/** Types into a textarea the way React hears it. */
export async function typeInto(area: HTMLTextAreaElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The tree's branch of a path (desktop), by the path's position in the answer: n-mix, n-renew, n-nuclear, n-smr. */
export function branch(index: number): HTMLElement {
  const found = page().querySelectorAll<HTMLElement>(".m4MapBranch")[index];
  if (found === undefined) throw new Error(`no branch ${index}`);
  return found;
}

/**
 * map-f22: the tree shows about 12 cards at once and folds the rest behind "+N more" (a visible sign); this unfolds one
 * path's leaves (its open questions, digs and suggestions), as the person would. Nothing happens when nothing is folded.
 */
export async function expandBranch(index: number): Promise<void> {
  const more = branch(index).querySelector<HTMLButtonElement>(":scope > .m4MapLeaves > .m4MapLeafMore > .m4MapMore[aria-expanded=\"false\"]");
  if (more !== null) await click(more);
}

/** Opens a path in the panel by its tree card. */
export async function openPath(index: number): Promise<void> {
  await click(branch(index).querySelector<HTMLButtonElement>(".m4MapPath")!);
}

export function panel(): HTMLElement {
  return page().querySelector<HTMLElement>(".m4Panel")!;
}

export function tray(): HTMLElement | null {
  return page().querySelector<HTMLElement>(".m4DebTray");
}

export const PATHS = Object.freeze({ mix: 0, renew: 1, nuclear: 2, smr: 3 });
