// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DebateResultSchema, InvestigationReportsSchema, type InvestigationReports, type RunProjection, type WebSource
} from "../../packages/contract/src/index.js";
import { RESULT_SCENES } from "../../tools/v4-mock-api/seed.js";
import { CATALOG, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap, type MapWidth } from "./v4-debate-harness.js";

const one = vi.hoisted(() => ({ company: false, reports: null as unknown }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
// The run read's `one_company`, as lib/v4/load.ts carries it to the served debate (`oneCompany`): set by `one.company`.
vi.mock("@/lib/v4/load", async (original) => {
  const mocked = (await import("./v4-debate-harness.js")).loadMock(await original()) as Record<string, unknown> & {
    loadV4: (id: string) => Promise<Record<string, unknown>>;
  };
  return {
    ...mocked,
    loadV4: async (id: string) => {
      const read = await mocked.loadV4(id);
      return one.company && read.kind === "SERVED" ? { ...read, oneCompany: true } : read;
    },
    loadInvestigation: async () => one.reports
  };
});
vi.mock("@/lib/v4/reportWriting", async (original) => ({ ...(await original()), loadRunPublished: async () => false }));
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()),
  usePublicStage: () => null
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4FailedScreen } from "../../apps/ui/components/v4/V4FailedScreen.js";
import { V4PathDots } from "../../apps/ui/components/v4/V4MapTree.js";
import { PublicFound, V4PublicPanel } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { V4SourceList } from "../../apps/ui/components/v4/V4Sources.js";
import { digFailureMessage } from "../../apps/ui/lib/v4/failedRun.js";
import { privateCopyEndReasonKey } from "../../apps/ui/lib/v4/privateCopy.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/*
 * The one-company pages, part 3: the six sentences the owner approved, each shown in a one-company debate in place of today's line, and
 * today's line kept in every other debate (side by side). (a) the one-reader line under a quote; (b) a dig stopped at pickup; (c) "Not
 * checked by a second AI" in the report; (d) the running path's dots note; (e) the running path's panel line; (f) the public fold's heading
 * over fewer than four words. Made-up texts only.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const PUBLIC = messages("public");
const HOME = messages("home");
const A = "Only one AI read this page, and no second AI checked it.";
const B = "When your dig was about to start, only one company's AIs could be reached, so we did not start it. It did not use your quota. Please dig again.";
const C = "Not checked by a second AI";
const D = "A point being argued on this path. You can read it once this path is ready.";
const E = "The AIs are looking into: {title}. Findings show here once this path is ready.";
const F = "What these words mean";
const PICKUP = "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP";

const source = (id: string, extra: Partial<WebSource> = {}): WebSource => ({
  extract_id: id, quote: `A made-up line from page ${id}.`, title: `Made-up report ${id}`, site: "grid-costs.example", link: `https://grid-costs.example/${id}`,
  read_depth: "WHOLE", explanation: { text: `Reader one says what page ${id} is about.`, language: "en" }, published_on: "2025-06-12", ...extra
});
const html = (element: ReactElement): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};
const flags = (node: ParentNode): readonly string[] => [...node.querySelectorAll(".m4SourceFlag, .pd-flag, [data-source-flag]")].map((one) => one.textContent ?? "");

describe("the approved sentences, word for word", () => {
  it("(a) to (f)", () => {
    expect(CATALOG["v4.web.oneReader"]).toBe(A);
    expect(CATALOG["v4.digFailed.reason.oneCompanyAtPickup"]).toBe(B);
    expect(CATALOG["v4.trust.uncheckedOneCompany"]).toBe(C);
    expect(CATALOG["v4.paths.dotsNoteOneCompany"]).toBe(D);
    expect(CATALOG["v4.paths.lookingPanelOneCompany"]).toBe(E);
    expect(CATALOG["v4.public.wordsMeanOneCompany"]).toBe(F);
  });
});

describe("(a) the one-reader line under a quote", () => {
  const marked = [source("S1-1"), source("S1-2", { fewer_readers: true })];

  it("the owner's quotes (V4SourceList): one-company says it, any other debate keeps \"Fewer AIs read this page than planned.\"", () => {
    const plain = html(<V4SourceList sources={marked} catalog={CATALOG} locale="en" />);
    const fact = html(<V4SourceList sources={marked} catalog={CATALOG} locale="en" oneCompany />);
    expect(plain.textContent).toContain(CATALOG["v4.web.fewerReaders"]);
    expect(plain.textContent).not.toContain(A);
    expect(fact.textContent).toContain(A);
    expect(fact.textContent).not.toContain(CATALOG["v4.web.fewerReaders"]);
    // Only a quote with the mark says it.
    expect(fact.querySelectorAll("li.m4Source")[0]!.textContent).not.toContain(A);
  });

  it("the public page's quotes (PublicFound, from the public read's fact)", () => {
    const point = { id: "n1", text: "A made-up point.", trust: "STILL_ARGUED", basis: null, reasons: [], answeredBy: null, asOf: null, sources: marked } as const;
    const found = (oneCompany: boolean) => html(<PublicFound points={[point]} level="background" catalog={CATALOG} locale="en" oneCompany={oneCompany} />).textContent ?? "";
    expect(found(false)).toContain(CATALOG["v4.web.fewerReaders"]);
    expect(found(true)).toContain(A);
    expect(found(true)).not.toContain(CATALOG["v4.web.fewerReaders"]);
    // And the public panel hands it the public read's fact.
    for (const oneCompany of [false, true]) {
      const debate = publicReadsDebate(oneCompany ? { one_company: true } : {});
      const withMarks = { ...debate, answer: { ...debate.answer, nodes: (debate.answer.nodes ?? []).map((node) => ({ ...node, sources: marked })) } } as typeof debate;
      const { map, views, subs, subById } = publicMapOf(withMarks);
      const path = map.paths.find((one2) => one2.points.some((candidate) => candidate.trust !== null))!;
      const panel = html(<V4PublicPanel debate={withMarks} map={map} views={views} subs={subs} subById={subById} selected={`path:${path.id}`}
        onSelect={() => undefined} words catalog={CATALOG} publicCatalog={PUBLIC} storyLocale="en" locale="en" actions={null} headingRef={{ current: null }} />);
      expect(panel.textContent).toContain(oneCompany ? A : CATALOG["v4.web.fewerReaders"]);
      expect(panel.textContent).not.toContain(oneCompany ? CATALOG["v4.web.fewerReaders"] : A);
    }
  });
});

describe("(b) a dig stopped at pickup", () => {
  it("its own sentence wherever a dig's reason is said; every other set-aside keeps the update's sentence", () => {
    for (const reason of [PICKUP, `RUNNER_EXECUTION_FAILED:${PICKUP}`]) {
      expect(digFailureMessage(reason, CATALOG)).toBe(B);
      expect(digFailureMessage(reason, CATALOG, true)).toBe(B);
      expect(privateCopyEndReasonKey(reason)).toBe("v4.digFailed.reason.oneCompanyAtPickup");
    }
    expect(digFailureMessage("RUN_SET_ASIDE:BACKSTOP", CATALOG)).toBe(CATALOG["v4.digFailed.reason.SET_ASIDE"]);
    expect(privateCopyEndReasonKey("RUN_SET_ASIDE:BACKSTOP")).toBe("v4.digFailed.reason.SET_ASIDE");
  });

  it("a dig's own stopped page says it, never the update's line", () => {
    const run = (reason: string): RunProjection => ({ run_ref: "d-1", question_line: "A dig's question.", state: "FAILED", terminal_reason: reason,
      hold_until: null, quota_used: "NONE" } as RunProjection);
    const screen = (reason: string) => html(<V4FailedScreen run={run(reason)} askAgainHref="/x" askHref="/debates" dig={{ backHref: "/debates/p-1" }}
      catalog={CATALOG} homeCatalog={HOME} />).textContent ?? "";
    expect(screen(PICKUP)).toContain(B);
    expect(screen(PICKUP)).not.toContain(CATALOG["v4.digFailed.reason.SET_ASIDE"]);
    expect(screen("RUN_SET_ASIDE:BACKSTOP")).toContain(CATALOG["v4.digFailed.reason.SET_ASIDE"]);
  });
});

describe("(d) the running path's dots note", () => {
  it("one-company: readable once the path is ready; any other debate: once it is checked", () => {
    const dots = (oneCompany: boolean) => html(<V4PathDots pathId="b1" dots={["PUT_FORWARD", "PUT_FORWARD"]} running catalog={CATALOG}
      {...(oneCompany ? { oneCompany: true } : {})} />).textContent ?? "";
    expect(dots(false)).toContain(CATALOG["v4.paths.dotsNote"]);
    expect(dots(true)).toContain(D);
    expect(dots(true)).not.toContain(CATALOG["v4.paths.dotsNote"]);
  });
});

describe("(f) the public fold's heading", () => {
  const fold = (oneCompany: boolean) => html(<PublicDebateOverview debate={publicReadsDebate(oneCompany ? { one_company: true } : {})} catalog={PUBLIC}
    storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />).querySelector(".pd-words");

  it("one-company over fewer than four words: \"What these words mean\"; any other debate: \"What the four words mean\"", () => {
    expect(fold(false)?.textContent).toContain(CATALOG["v4.public.wordsMean"]);
    const fact = fold(true);
    expect(fact).not.toBeNull();
    expect(fact!.querySelectorAll("[data-public-words-mean] dt").length).toBeLessThan(4);
    expect(fact!.textContent).toContain(F);
    expect(fact!.textContent).not.toContain(CATALOG["v4.public.wordsMean"]);
  });
});

describe("on the owner's pages", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = false;
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  /** A running path debate: path 1 still being looked into (its dots shown), path 2 argued. */
  const running = (runId: string, over: Partial<RunProjection> = {}): RunProjection => ({
    run_ref: runId, question_line: "Should Harbour Town light the pier at night?", state: "RUNNING", terminal_reason: null, hold_until: null,
    branches: branchesFixture([branchFixture(1, { state: "LOOKING", outcome: null }), branchFixture(2)]),
    path_progress: [{ path_id: "b1", step: "ARGUING", points: ["PUT_FORWARD", "PUT_FORWARD"], findings: [] }, { path_id: "b2", step: null, points: [], findings: [] }],
    ...over
  } as RunProjection);

  for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
    it(`(d) and (e) a running one-company path: its dots note and its panel line; a several-company one keeps today's (${width} px)`, async () => {
      const runId = crypto.randomUUID();
      harness.run = running(runId);
      await mountMap(width, runId, "b1");
      const plain = page().textContent ?? "";
      await unmountMap();
      harness.run = running(runId, { one_company: true });
      await mountMap(width, runId, "b1");
      const fact = page().textContent ?? "";
      const looking = (key: string) => CATALOG[key]!.split("{title}")[1]!;
      if (width === 1600) {
        expect(plain).toContain(CATALOG["v4.paths.dotsNote"]);
        expect(fact).toContain(D);
        expect(fact).not.toContain(CATALOG["v4.paths.dotsNote"]);
      }
      expect(plain).toContain(looking("v4.paths.lookingPanel"));
      expect(fact).toContain(looking("v4.paths.lookingPanelOneCompany"));
      expect(fact).not.toContain(looking("v4.paths.lookingPanel"));
    });
  }

  it("(c) and (a) the report's Expert points: \"Not checked by a second AI\" and the one-reader line with the fact; today's lines without it", async () => {
    const runId = crypto.randomUUID();
    const seeded = seededAnswer(runId);
    harness.answer = { ...seeded, nodes: seeded.nodes.map((node) => ({ ...node, review: null, sources: [source("S1-1", { fewer_readers: true })] })) } as typeof seeded;
    // The report shows each point at Expert, the level the debate was asked at (its run read's).
    harness.level = "expert";
    one.reports = InvestigationReportsSchema.parse({ investigation_id: null, root_run_id: runId, state: "OPEN", digs: 0, versions: [], current: null }) as InvestigationReports;
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const report = async (): Promise<string> => {
      const host = document.createElement("div");
      document.body.append(host);
      const root: Root = createRoot(host);
      await act(async () => root.render(<V4ReportClient id={runId} locale="en" initialLevel="expert" catalog={CATALOG} newDebateCatalog={{}} />));
      await settle();
      const text = [...host.querySelectorAll(".rp-point")].map((point) => point.textContent ?? "").join(" | ");
      await act(async () => root.unmount());
      host.remove();
      return text;
    };
    const plain = await report();
    one.company = true;
    const fact = await report();
    expect(plain).toContain(CATALOG["v4.trust.unchecked"]);
    expect(plain).toContain(CATALOG["v4.web.fewerReaders"]);
    expect(fact).toContain(C);
    expect(fact).not.toContain(CATALOG["v4.trust.unchecked"]);
    expect(fact).toContain(A);
    expect(fact).not.toContain(CATALOG["v4.web.fewerReaders"]);
  });

  it("(a) the owner's map panel: a quote a point rests on says it with the fact, today's line without", async () => {
    const runId = crypto.randomUUID();
    const seeded = seededAnswer(runId);
    harness.answer = { ...seeded, nodes: seeded.nodes.map((node) => ({ ...node, sources: [source("S1-1", { fewer_readers: true })] })) } as typeof seeded;
    await mountMap(1600, runId, "n-nuclear");
    const plain = page().querySelector(".m4DebPanelCol")?.textContent ?? "";
    await unmountMap();
    one.company = true;
    await mountMap(1600, runId, "n-nuclear");
    const fact = page().querySelector(".m4DebPanelCol")?.textContent ?? "";
    expect(plain).toContain(CATALOG["v4.web.fewerReaders"]);
    expect(fact).toContain(A);
    expect(fact).not.toContain(CATALOG["v4.web.fewerReaders"]);
    void flags;
  });

  /*
   * Intent first × one company (integration, fourth joining): a one-company debate that asked for a thing shows its result above the
   * answer (V4ResultBlock, outside the answer card, so the card's index layout never holds it), and the sentences above stand beside it.
   */
  it("beside a result: the block stands before the answer card, the same with the fact, and the panel's quote says (a)", async () => {
    const runId = crypto.randomUUID();
    const seeded = seededAnswer(runId);
    const result = DebateResultSchema.parse(RESULT_SCENES[0].result);
    harness.answer = { ...seeded, result, nodes: seeded.nodes.map((node) => ({ ...node, sources: [source("S1-1", { fewer_readers: true })] })) } as typeof seeded;
    const block = (): Element => {
      const all = page().querySelectorAll("section.m4Result");
      expect(all).toHaveLength(1);
      return all[0]!;
    };
    await mountMap(1600, runId, "n-nuclear");
    const plain = block().textContent;
    await unmountMap();
    one.company = true;
    await mountMap(1600, runId, "n-nuclear");
    expect(plain).toContain(result.parts[0]!.heading);
    expect(block().textContent).toBe(plain);
    const card = page().querySelector(".mp-ans")!;
    expect(card).not.toBeNull();
    expect(card.contains(block())).toBe(false);
    expect(block().compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const panel = page().querySelector(".m4DebPanelCol")?.textContent ?? "";
    expect(panel).toContain(A);
    expect(panel).not.toContain(CATALOG["v4.web.fewerReaders"]);
  });
});
