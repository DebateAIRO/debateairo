// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvestigationReportVersionSchema, InvestigationReportsSchema, type InvestigationReports, type InvestigationReportVersion
} from "../../packages/contract/src/index.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import {
  CATALOG, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap, type MapWidth
} from "./v4-debate-harness.js";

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
import { CheckedSection, ReportVersion } from "../../apps/ui/components/v4/V4ReportClient.js";
import { V4TrustBar } from "../../apps/ui/components/v4/V4TrustBar.js";
import { MapLegendItems, V4PathCard } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4Outline } from "../../apps/ui/components/v4/V4Outline.js";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { PublicHowSure } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { buildV4RunMap, stillArgued } from "../../apps/ui/lib/v4/mapModel.js";
import { stillArguedUnder } from "../../apps/ui/lib/v4/publicMap.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { buildInvestigationReportPdfModel } from "../../apps/ui/lib/report/investigationReportModel.js";
import { loadReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { howSureKeys } from "../../apps/ui/lib/v4/mapLooks.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { oneCompanyMap, oneCompanyWord, pointsOfNodes, wordsOfMap } from "../../apps/ui/lib/v4/trust.js";
import type { V4Map, V4Path } from "../../apps/ui/lib/v4/types.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";
import type { PublicDebate } from "../../packages/contract/src/index.js";

/*
 * A debate in which only AIs from one company took part (the run read's or the public read's `one_company`) and checked its points: no "Sure"
 * and no "Sure, for the case named" anywhere on the owner's map, the public page, the private copy's body, the report and the PDF, for a
 * point the same company's AI agreed with, a path or the answer; "Nothing here was checked by a second AI" said without "yet"; no "Add to researched"; and "How this was checked"
 * explaining only the words shown. Every check is made on the same debate without the fact too, whose page stays as it was. Made-up texts.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const PUBLIC = messages("public");
const SURE = CATALOG["v4.trust.SURE"]!;
const FOR_CASE = CATALOG["v4.trust.SURE_FOR_CASE"]!;
const NONE_YET = CATALOG["v4.sure.none"]!;
const NONE = CATALOG["v4.trustCount.none"]!;
/** "Sure" as a word of its own, capital first, as the trust words are written (never inside "Surely" or "unsure"). */
const SURE_WORD = /\bSure\b/u;

/** Every piece of text on the page, one text node at a time (so "Sure" is found even where two words touch in the markup). */
function textsOf(node: Node): readonly string[] {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  for (let at = walker.nextNode(); at !== null; at = walker.nextNode()) texts.push(at.textContent ?? "");
  return texts;
}
const saysSure = (node: Node): boolean => textsOf(node).some((text) => SURE_WORD.test(text));

/** Every trust word a map holds, the points', the paths' (and their rewrites') and the answer's. */
function wordsHeld(map: V4Map): readonly string[] {
  return [...map.points.map((point) => point.trust), ...map.paths.flatMap((path) => [path.trust ?? null, path.branch?.trust ?? null,
    ...path.points.map((point) => point.trust)]), map.mainTrust ?? null].filter((word): word is NonNullable<typeof word> => word !== null);
}

/** The seeded answer with every point agreed, fresh and looked up with the checked flag: as "Sure" as the rule allows. */
function sureAnswer(runId: string): ReturnType<typeof seededAnswer> {
  const answer = seededAnswer(runId);
  return { ...answer, nodes: answer.nodes.map((node) => ({ ...node, review: { outcome: "agree", reasons: ["Made-up reason."] },
    staleness_state: "FRESH", way_of_knowing: "LOOKED_UP", looked_up_checked: true })) } as typeof answer;
}

const shadesIn = (node: ParentNode): readonly string[] => [...node.querySelectorAll(".key i, .m4MapLegend i")]
  .map((mark) => mark.className.split(" ").find((name) => name.startsWith("sh-")) ?? "").filter((name) => name !== "");

/** The public debate as one company's, every point checked by a second AI of that company. */
const oneCompanyPublic = (): PublicDebate => sameCompanyBody("TWO_MODELS", publicReadsDebate({ one_company: true }), () => undefined) as PublicDebate;

/** The seeded answer with no point reviewed. */
function uncheckedAnswer(runId: string): ReturnType<typeof seededAnswer> {
  const answer = seededAnswer(runId);
  return { ...answer, nodes: answer.nodes.map((node) => ({ ...node, review: null })) } as typeof answer;
}

describe("the rule (lib/v4/trust.ts, mapLooks.ts)", () => {
  it("a point the same company's AI agreed with has no trust word and no basis in a one-company debate, one another company checked the usual word", () => {
    const node = { node_id: "n1", claim: "A made-up point.", way_of_knowing: "LOOKED_UP", staleness_state: "FRESH", relevant_as_of: null, sources: [],
      looked_up_checked: true, review: { outcome: "agree", reasons: [] } } as never;
    expect(pointsOfNodes([node], { free: false, fell: new Set() }).get("n1")).toMatchObject({ trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" });
    expect(pointsOfNodes([node], { free: false, fell: new Set(), oneCompany: true }).get("n1")).toMatchObject({ trust: null, basis: null });
    const byAnother = { ...(node as Record<string, unknown>), maker_lineage: { maker: "DeepSeek" },
      review: { outcome: "agree", reasons: [], reviewer_lineage: { maker: "Anthropic" } } } as never;
    expect(pointsOfNodes([byAnother], { free: false, fell: new Set(), oneCompany: true }).get("n1")).toMatchObject({ trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" });
    expect(oneCompanyWord("SURE")).toBeNull();
    expect(oneCompanyWord("SURE_FOR_CASE")).toBeNull();
    expect(oneCompanyWord("STILL_ARGUED")).toBe("STILL_ARGUED");
    expect(oneCompanyWord("DIDNT_HOLD")).toBe("DIDNT_HOLD");
    expect(oneCompanyWord(null)).toBeNull();
  });

  it("nothing checked: the same words without \"yet\" in a one-company debate; anything checked: as always", () => {
    const none = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
    expect(howSureKeys(none, 3)).toEqual(["v4.sure.none"]);
    expect(howSureKeys(none, 3, true)).toEqual(["v4.trustCount.none"]);
    expect(howSureKeys({ ...none, DIDNT_HOLD: 1 }, 2, true)).toEqual(howSureKeys({ ...none, DIDNT_HOLD: 1 }, 2));
    expect(NONE).toBe("Nothing here was checked by a second AI");
  });

  it("the owner's map: no \"Sure\" word anywhere with the fact, the same map without it; a point its own company agreed with is no open question", () => {
    const answer = sureAnswer("r-1");
    const plain = buildV4Map({ runId: "r-1", answer, story: null });
    const capped = buildV4Map({ runId: "r-1", answer, story: null, oneCompany: true });
    expect(wordsHeld(plain).some((word) => word === "SURE" || word === "SURE_FOR_CASE")).toBe(true);
    expect(wordsHeld(capped).filter((word) => word === "SURE" || word === "SURE_FOR_CASE")).toEqual([]);
    expect(capped.counts.SURE + capped.counts.SURE_FOR_CASE).toBe(0);
    expect(capped.oneCompany).toBe(true);
    expect(capped.paths.every((path) => path.oneCompany === true)).toBe(true);
    // No point was disputed: none of them becomes an open question "a second AI disagreed".
    expect([...capped.open, ...capped.paths.flatMap((path) => path.open)].filter((question) => question.kind === "STILL_ARGUED")).toEqual([]);
    // Without the fact: exactly the map as it was built before the fact existed.
    expect(buildV4Map({ runId: "r-1", answer, story: null, oneCompany: false })).toEqual(plain);
    expect(plain).not.toHaveProperty("oneCompany");
  });

  it("the public page's map: the same, from the public read", () => {
    const plain = publicMapOf(publicReadsDebate()).map;
    const capped = publicMapOf(oneCompanyPublic()).map;
    expect(wordsHeld(plain).some((word) => word === "SURE_FOR_CASE")).toBe(true);
    expect(wordsHeld(capped).filter((word) => word === "SURE" || word === "SURE_FOR_CASE")).toEqual([]);
    expect(capped.oneCompany).toBe(true);
    expect(plain).not.toHaveProperty("oneCompany");
    // The points it agreed with are counted apart, one for each word they would have had.
    expect(capped.sameCompanyAgreed).toBe(plain.counts.SURE + plain.counts.SURE_FOR_CASE);
    expect(capped.counts).toEqual({ ...plain.counts, SURE: 0, SURE_FOR_CASE: 0 });
  });
});

describe("the owner's map page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = false;
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
    it(`whatever the marks say, no "Sure" on the page with the fact; the same debate without it shows them (${width} px)`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = sureAnswer(runId);
      await mountMap(width, runId, "n-nuclear");
      expect(saysSure(page())).toBe(true);
      await unmountMap();
      one.company = true;
      await mountMap(width, runId, "n-nuclear");
      expect(textsOf(page()).filter((text) => SURE_WORD.test(text))).toEqual([]);
      expect(page().textContent).not.toContain(FOR_CASE);
      for (const label of [...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label") ?? "")) {
        expect(label, "a spoken label").not.toMatch(SURE_WORD);
      }
    });

    it(`nothing checked: the answer and every path bar say it without "yet" with the fact; with "yet" without it (${width} px)`, async () => {
      const runId = crypto.randomUUID();
      harness.answer = uncheckedAnswer(runId);
      await mountMap(width, runId);
      const spoken = (): string => [...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label") ?? "").join(" | ");
      expect(`${page().textContent ?? ""} ${spoken()}`).toContain(NONE_YET);
      await unmountMap();
      one.company = true;
      await mountMap(width, runId);
      const all = `${page().textContent ?? ""} ${spoken()}`;
      expect(all).not.toContain(NONE_YET);
      expect(all).toContain(NONE);
    });
  }

  it("no \"Add to researched\" and no hint in a one-company debate; the same path offers it otherwise", async () => {
    const addButton = (): HTMLButtonElement | null => page().querySelector<HTMLButtonElement>(".m4DebPanelCol .m4OtherPageAdd");
    const runId = crypto.randomUUID();
    await mountMap(1600, runId, "n-nuclear");
    expect(addButton()).not.toBeNull();
    expect(page().textContent).toContain(CATALOG["v4.web.addResearchedHint"]);
    await unmountMap();
    one.company = true;
    await mountMap(1600, runId, "n-nuclear");
    expect(page().querySelector(".m4OtherPageAdd")).toBeNull();
    expect(page().textContent).not.toContain(CATALOG["v4.web.addResearchedHint"]);
    expect(page().textContent).not.toContain(CATALOG["v4.web.addResearched"]);
  });
});

describe("the public page and the private copy's body (PublicDebateOverview)", () => {
  const body = (oneCompany: boolean): HTMLElement => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <PublicDebateOverview debate={oneCompany ? oneCompanyPublic() : publicReadsDebate()} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en"
        locale="en" onDetails={() => undefined} onRead={() => undefined} />
    );
    return host;
  };

  it("no \"Sure, for the case named\" and no explanation of it with the fact; the page without the fact shows and explains it", () => {
    const plain = body(false);
    const fact = body(true);
    expect(plain.textContent).toContain(FOR_CASE);
    expect([...plain.querySelectorAll("[data-public-words-mean] dt")].map((node) => node.textContent)).toEqual(
      ["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"].map((word) => CATALOG[`v4.trust.${word}`]));
    expect(textsOf(fact).filter((text) => SURE_WORD.test(text))).toEqual([]);
    expect(fact.textContent).not.toContain(FOR_CASE);
    for (const node of fact.querySelectorAll("[data-public-words-mean] dt")) expect(["Still argued", "Didn't hold"]).toContain(node.textContent);
  });
});

describe("the report", () => {
  const point = (trust: string) => ({ text: `A made-up ${trust} point.`, trust, side: "for", sources: [] });
  const version = InvestigationReportVersionSchema.parse({
    report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false,
    paths: [{ line: "A made-up path.", summary: null, fate: "HELD_UP", level: 0, path_id: "b1", trust: "SURE",
      points: [point("SURE"), point("SURE_FOR_CASE"), point("STILL_ARGUED")] }]
  }) as InvestigationReportVersion;
  const checkedInHouse = sameCompanyBody("TWO_MODELS", version, () => undefined) as InvestigationReportVersion;
  const drawn = (oneCompany: boolean): HTMLElement => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <ReportVersion version={(oneCompany ? checkedInHouse : version) as never} isCurrent webNote={null} question="Should the harbour light the pier?" mapHref="/debates/r-1" locale="en"
        language="en" catalog={CATALOG} actions={null} after={null} oneCompany={oneCompany} />
    );
    return host;
  };

  it("a version whose points its own company checked shows the grey mark and no \"Sure\"; a several-company one, as stored", () => {
    expect(drawn(false).querySelector("[data-report-word-chip='SURE']")).not.toBeNull();
    const fact = drawn(true);
    expect(fact.querySelector("[data-report-word-chip='SURE'], [data-report-word-chip='SURE_FOR_CASE']")).toBeNull();
    expect(textsOf(fact).filter((text) => SURE_WORD.test(text))).toEqual([]);
    expect(fact.querySelector("[data-report-word-chip='STILL_ARGUED']")).not.toBeNull();
    // Its bar says how many carry the grey mark, after the one still argued.
    expect(fact.querySelector("[data-report-path-line]")?.closest("li")?.querySelector("[data-report-bar]")?.textContent)
      .toBe("How solid this is: One point is still argued. 2 checked only by the same company's AI");
  });

  it("\"How this was checked\" explains only the words shown with the fact (none shown: no list); without it all four, as before", () => {
    const words = (node: Element) => [...node.querySelectorAll("[data-report-word]")].map((one) => one.getAttribute("data-report-word"));
    const host = (element: React.ReactElement): HTMLElement => {
      const div = document.createElement("div");
      div.innerHTML = renderToStaticMarkup(element);
      return div;
    };
    const plain = host(<CheckedSection free={false} catalog={CATALOG} />);
    expect(words(plain)).toEqual(["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"]);
    expect(host(<CheckedSection free={false} shown={new Set(["DIDNT_HOLD"] as const)} catalog={CATALOG} />).innerHTML).toBe(plain.innerHTML);
    const fell = host(<CheckedSection free={false} oneCompany shown={new Set(["DIDNT_HOLD"] as const)} catalog={CATALOG} />);
    expect(words(fell)).toEqual(["DIDNT_HOLD"]);
    expect(fell.textContent).toContain(CATALOG["v4.report.checkedWordsIntroFree"]);
    expect(fell.textContent).not.toContain(CATALOG["v4.report.word.SURE_FOR_CASE"]);
    const none = host(<CheckedSection free={false} oneCompany shown={new Set()} catalog={CATALOG} />);
    expect(none.querySelector("[data-report-words]")).toBeNull();
    expect(none.querySelector("[data-report-one-company]")).not.toBeNull();
  });

  it("the report page from the run read: no \"Sure\", and the checked section lists only what it shows", async () => {
    vi.useFakeTimers();
    resetHarness();
    const runId = crypto.randomUUID();
    harness.answer = sureAnswer(runId);
    one.reports = InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: runId, state: "CLOSED", digs: 0,
      versions: [checkedInHouse], current: 1 }) as InvestigationReports;
    one.company = true;
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const host = document.createElement("div");
    document.body.append(host);
    let root: Root | null = createRoot(host);
    await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="expert" catalog={CATALOG} newDebateCatalog={{}} />));
    await settle();
    expect(textsOf(host).filter((text) => SURE_WORD.test(text))).toEqual([]);
    // Only the words the page shows are explained: here the version's "Still argued" point and the first answer's path that did not hold.
    expect([...host.querySelectorAll("[data-report-word]")].map((node) => node.getAttribute("data-report-word")))
      .toEqual(["STILL_ARGUED", "DIDNT_HOLD"]);
    await act(async () => root?.unmount());
    host.remove();
    root = null;
    one.company = false;
    vi.useRealTimers();
  });

  it("the PDF: no \"Sure\" word with the fact; without it, as stored", async () => {
    const catalogs = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: (locale, namespace) => loadNamespace(locale as never, namespace) });
    const printed = (oneCompany: boolean) => JSON.stringify(buildInvestigationReportPdfModel({ question: "Q?",
      version: (oneCompany ? checkedInHouse : version) as never, catalogs, oneCompany }));
    expect(printed(false)).toContain(`"${PUBLIC["public.report.trust.SURE"]}"`);
    expect(printed(true)).not.toMatch(SURE_WORD);
  });
});

describe("the trust bar's spoken words (V4TrustBar)", () => {
  it("says nothing checked without \"yet\" only when told the debate is one company's", () => {
    const counts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
    const label = (oneCompany?: boolean) => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(<V4TrustBar counts={counts} unchecked={2} catalog={CATALOG} {...(oneCompany === undefined ? {} : { oneCompany })} />);
      return host.querySelector("[role='img']")!.getAttribute("aria-label")!;
    };
    expect(label()).toContain(NONE_YET);
    expect(label(false)).toBe(label());
    expect(label(true)).toContain(NONE);
    expect(label(true)).not.toContain(NONE_YET);
    expect(wordsOfMap({ points: [], paths: [], mainTrust: "DIDNT_HOLD" } as unknown as V4Map)).toEqual(new Set(["DIDNT_HOLD"]));
  });
});

describe("a path debate's words (its answer's word and a chosen path's card)", () => {
  it("the answer's own word and a chosen path's word are withheld where they would be sure; a several-company map keeps them", () => {
    const path: V4Path = { id: "b1", positionRef: "b1", fate: null, line: "A made-up path.", points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
      unchecked: 2, open: [], trust: "SURE",
      branch: { order: 1, title: "A made-up path", question: "Q?", author: "AI_SUGGESTION", tag: null, viewpoints: [], state: "ARGUED", answerSoFar: null,
        summary: null, whatChanged: [], view: null, trust: "SURE_FOR_CASE", progress: null } };
    const map = { points: [], paths: [path], counts: path.counts, unchecked: 2, mainTrust: "SURE" } as unknown as V4Map;
    const capped = oneCompanyMap(map);
    expect(capped.mainTrust).toBeNull();
    expect(capped.paths[0]).toMatchObject({ trust: null, branch: { trust: null }, oneCompany: true });
    // A word that calls nothing sure stays.
    expect(oneCompanyMap({ ...map, mainTrust: "DIDNT_HOLD" }).mainTrust).toBe("DIDNT_HOLD");
    expect(map.mainTrust).toBe("SURE");
  });

  it("a chosen path's card says nothing checked without \"yet\" in a one-company debate, with it otherwise", () => {
    const path: V4Path = { id: "b1", positionRef: "b1", fate: null, line: "A made-up path.", points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
      unchecked: 2, open: [], trust: null };
    const card = (oneCompany: boolean) => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(<V4PathCard path={oneCompany ? { ...path, oneCompany: true } : path} selected={false} changed={false} phase="ANSWER"
        running={false} compact={false} onSelect={() => undefined} catalog={CATALOG} locale="en" />);
      return [...host.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label")).join(" | ");
    };
    expect(card(false)).toContain(NONE_YET);
    expect(card(true)).not.toContain(NONE_YET);
    expect(card(true)).toContain(NONE);
  });
});

describe("part 2, round 2", () => {
  const html = (element: React.ReactElement): HTMLElement => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(element);
    return host;
  };

  it("a running one-company map: a finding its own company agreed with stands grey, one another company checked keeps its word", () => {
    const run = {
      run_ref: "11111111-1111-4111-8111-111111111111", question_line: "Should Harbour Town light the pier at night?", state: "RUNNING",
      terminal_reason: null, hold_until: null, branches: branchesFixture([branchFixture(1)]),
      path_progress: [{ path_id: "b1", step: null, points: [], findings: [{ node_ref: "n-1", text: "A made-up finding.", trust: "SURE" }] }]
    } as never;
    const plain = buildV4RunMap({ runId: "r", run })!;
    const byAnother = buildV4RunMap({ runId: "r", run: { ...(run as object), one_company: true } as never })!;
    const inHouse = buildV4RunMap({ runId: "r", run: sameCompanyBody("TWO_MODELS", { ...(run as object), one_company: true }, () => undefined) as never })!;
    expect(plain.points.map((point) => point.trust)).toEqual(["SURE"]);
    expect(byAnother.points.map((point) => point.trust)).toEqual(["SURE"]);
    expect(byAnother.oneCompany).toBe(true);
    for (const points of [inHouse.points, inHouse.paths.flatMap((path) => path.points)]) {
      expect(points.map((point) => [point.id, point.trust, point.mark])).toEqual([["n-1", null, "SAME_COMPANY_AGREED"]]);
    }
    expect(inHouse.paths[0]).toMatchObject({ sameCompanyAgreed: 1, unchecked: 0 });
    expect(plain).not.toHaveProperty("oneCompany");
  });

  it("the public page's how-sure: nothing checked said without \"yet\" for a one-company path, with it otherwise", () => {
    const counts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
    expect(html(<PublicHowSure of={{ counts, unchecked: 3 }} catalog={CATALOG} />).textContent).toContain(NONE_YET);
    const fact = html(<PublicHowSure of={{ counts, unchecked: 3, oneCompany: true }} catalog={CATALOG} />).textContent ?? "";
    expect(fact).toContain(NONE);
    expect(fact).not.toContain(NONE_YET);
  });

  it("a several-company debate showing fewer than four words keeps today's full key, legend, list and fold", () => {
    // The seeded answer with no point checked: its map shows one word at most ("Didn't hold" on a path that fell).
    const map = buildV4Map({ runId: "r-1", answer: uncheckedAnswer("r-1"), story: null });
    expect(wordsOfMap(map).size).toBeLessThan(4);
    const card = html(<V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={() => undefined} catalog={CATALOG} locale="en" />);
    expect(shadesIn(card.querySelector(".mp-ansR")!)).toEqual(["sh-sure", "sh-case", "sh-argued", "sh-fell"]);
    expect(shadesIn(html(<ul className="m4MapLegend"><MapLegendItems catalog={CATALOG} /></ul>))).toHaveLength(4);
    expect([...html(<CheckedSection free={false} catalog={CATALOG} />).querySelectorAll("[data-report-word]")]).toHaveLength(4);
    // The public fold, on a several-company public debate that shows two of the four words: all four explained, under its own heading.
    const body = html(<PublicDebateOverview debate={publicReadsDebate()} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en"
      onDetails={() => undefined} onRead={() => undefined} />);
    expect(wordsOfMap(publicMapOf(publicReadsDebate()).map).size).toBeLessThan(4);
    expect(body.querySelectorAll("[data-public-words-mean] dt")).toHaveLength(4);
    expect(body.querySelector(".pd-words")?.textContent).toContain(CATALOG["v4.public.wordsMean"]);
    expect(shadesIn(body.querySelector("[data-public-answer]")!).slice(0, 4)).toEqual(["sh-sure", "sh-case", "sh-argued", "sh-fell"]);
    // With the fact, the same card and legend show only what the map shows.
    const capped = buildV4Map({ runId: "r-1", answer: uncheckedAnswer("r-1"), story: null, oneCompany: true });
    const cappedCard = html(<V4AnswerCard map={capped} mainAnswer={null} answeredAt={null} folded={false} onUnfold={() => undefined} catalog={CATALOG} locale="en" />);
    expect(shadesIn(cappedCard.querySelector(".mp-ansR")!).length).toBe(wordsOfMap(capped).size);
  });

  it("the outline: no \"What the shades mean\" fold on a one-company page that shows no word; the fold as always otherwise", () => {
    const outline = (map: V4Map) => html(<V4Outline map={map} digs={[]} selected="root" changed={new Set()} picked={new Set()} onSelect={() => undefined}
      onTogglePick={() => undefined} catalog={CATALOG} locale="en" readOnly />);
    const plain = buildV4Map({ runId: "r-1", answer: uncheckedAnswer("r-1"), story: null });
    const capped = buildV4Map({ runId: "r-1", answer: uncheckedAnswer("r-1"), story: null, oneCompany: true });
    expect(wordsOfMap(plain).size).toBe(0);
    expect(outline(plain).querySelector(".m4Out")).not.toBeNull();
    expect(outline(plain).querySelector(".m4OutShades")).not.toBeNull();
    expect(outline(capped).querySelector(".m4Out")).not.toBeNull();
    expect(outline(capped).querySelector(".m4OutShades")).toBeNull();
    // A one-company page that shows a word keeps the fold, with only that word's shade.
    const fell = { ...capped, paths: [{ ...capped.paths[0] ?? { id: "x", fate: null, line: "x", points: [], counts: capped.counts, unchecked: 0, open: [] },
      trust: "DIDNT_HOLD" as const }] } as V4Map;
    expect(shadesIn(outline(fell).querySelector(".m4OutShades")!)).toEqual(["sh-fell"]);
  });

  it("a \"Still argued\" point is an open question, with a reason line or without; one its own company agreed with is none (owner's map and public page)", () => {
    const unbased = { id: "n1", text: "A made-up point.", trust: "STILL_ARGUED", basis: null, reasons: [], answeredBy: null, asOf: null } as const;
    const disputed = { ...unbased, id: "n2", basis: "DISPUTED" } as const;
    for (const rule of [stillArgued, stillArguedUnder]) {
      expect(rule([unbased, disputed], "b1").map((question) => question.id)).toEqual(["p:n1", "p:n2"]);
      expect(rule([{ ...unbased, trust: null, mark: "SAME_COMPANY_AGREED" }, disputed], "b1").map((question) => question.id)).toEqual(["p:n2"]);
    }
    const open = (map: V4Map) => [...map.open, ...map.paths.flatMap((path) => path.open)].filter((question) => question.kind === "STILL_ARGUED").length;
    expect(open(buildV4Map({ runId: "r-1", answer: sureAnswer("r-1"), story: null, oneCompany: true }))).toBe(0);
  });
});

/*
 * The end game × one company: a one-company debate that asked for a thing still gives it, as the answer: on the owner's page and the public
 * page (each with the line that one company's AIs wrote it), on the report page and in the PDF. Every one-company rule above holds beside it: no "Sure" anywhere on the page, nothing checked said
 * without "yet", no "Add to researched".
 */
describe("a one-company debate that asked for a thing: it is shown, and the page keeps the one-company rules", () => {
  const GAME = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
  const withEndGame = (answer: ReturnType<typeof seededAnswer>) => ({ ...answer, end_game: GAME }) as typeof answer;
  /** The lines of the owner's page's card, and the card itself (one per page). */
  const gameCard = (): Element | null => page().querySelector("section[data-end-game]");
  const gameLines = (): string[] => [...page().querySelectorAll("[data-end-game-row]")].map((line) => line.textContent ?? "");
  /** The card (V4EndGameCard), one per page. */
  const block = (node: ParentNode): Element | null => {
    const all = node.querySelectorAll("section[data-end-game]");
    expect(all.length).toBeLessThanOrEqual(1);
    return all[0] ?? null;
  };

  describe("the owner's map page", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      resetHarness();
      one.company = false;
    });
    afterEach(async () => {
      await unmountMap();
      one.company = false;
      vi.useRealTimers();
    });

    for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
      it(`the answer card holds the same lines as without the fact, says one company wrote it, and the page says no "Sure" (${width} px)`, async () => {
        const runId = crypto.randomUUID();
        harness.answer = withEndGame(sureAnswer(runId));
        await mountMap(width, runId, "n-nuclear");
        // On a phone with a point selected the card folds to its title; its lines show otherwise.
        const plainLines = gameLines();
        expect(gameCard()?.textContent).toContain(GAME.title);
        expect(plainLines.length > 0).toBe(width === 1600);
        expect(gameCard()?.querySelector("[data-one-company-trust]")).toBeNull();
        // An ordinary debate's card: its four shades, and nothing grey.
        if (width === 1600) expect(shadesIn(gameCard()!)).toEqual(["sh-sure", "sh-case", "sh-argued", "sh-fell"]);
        expect(gameCard()!.querySelector(".sh-same")).toBeNull();
        await unmountMap();
        one.company = true;
        await mountMap(width, runId, "n-nuclear");
        expect(gameLines()).toEqual(plainLines);
        if (width === 1600) expect(gameCard()?.querySelector("[data-one-company-trust]")?.textContent).toBe(CATALOG["v4.oneCompany.trust"]);
        expect(textsOf(page()).filter((text) => SURE_WORD.test(text))).toEqual([]);
        expect(page().textContent).not.toContain(FOR_CASE);
        for (const label of [...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label") ?? "")) {
          expect(label, "a spoken label").not.toMatch(SURE_WORD);
        }
      });

      it(`nothing checked: said without "yet" beside the answer (${width} px)`, async () => {
        const runId = crypto.randomUUID();
        harness.answer = withEndGame(uncheckedAnswer(runId));
        one.company = true;
        await mountMap(width, runId);
        expect(gameCard()).not.toBeNull();
        const spoken = [...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label") ?? "").join(" | ");
        expect(`${page().textContent ?? ""} ${spoken}`).not.toContain(NONE_YET);
        expect(`${page().textContent ?? ""} ${spoken}`).toContain(NONE);
      });
    }

    it("points only the same company agreed with: a grey part in its bar, the grey mark among the shades, and their count", async () => {
      const runId = crypto.randomUUID();
      harness.answer = sameCompanyBody("ONE_MODEL", withEndGame(sureAnswer(runId)), () => undefined) as ReturnType<typeof seededAnswer>;
      one.company = true;
      await mountMap(1600, runId);
      const card = gameCard()!;
      expect(card.querySelector(".m4AnswerSure .sh-same")).not.toBeNull();
      expect(card.querySelector(".m4AnswerSure")!.textContent).toContain(CATALOG["v4.sure.sameCompany.all"]!.replace(/\.$/u, "").replace(/^C/u, "c"));
      expect(shadesIn(card).at(-1)).toBe("sh-same");
      expect(textsOf(page()).filter((text) => SURE_WORD.test(text))).toEqual([]);
    });

    it("no \"Add to researched\" and no hint beside the answer", async () => {
      const runId = crypto.randomUUID();
      harness.answer = withEndGame(sureAnswer(runId));
      one.company = true;
      await mountMap(1600, runId, "n-nuclear");
      expect(gameCard()).not.toBeNull();
      expect(page().querySelector(".m4OtherPageAdd")).toBeNull();
      expect(page().textContent).not.toContain(CATALOG["v4.web.addResearchedHint"]);
      expect(page().textContent).not.toContain(CATALOG["v4.web.addResearched"]);
    });
  });

  const version = InvestigationReportVersionSchema.parse({
    report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false, end_game: GAME,
    paths: [{ line: "A made-up path.", summary: null, fate: "HELD_UP", level: 0, path_id: "b1", trust: "SURE",
      points: [{ text: "A made-up SURE point.", trust: "SURE", side: "for", sources: [] }] }]
  }) as InvestigationReportVersion;

  /** The same version, its points checked by the writer's own company alone, its path still stored as "Sure": the page itself must withhold it. */
  const inHouse = sameCompanyBody("TWO_MODELS", version, () => undefined) as InvestigationReportVersion;
  const checkedInHouse = { ...inHouse, paths: inHouse.paths!.map((path) => ({ ...path, trust: "SURE" as const })) } as InvestigationReportVersion;

  it("the report page from the run read: the version's thing is shown, and no \"Sure\"", async () => {
    vi.useFakeTimers();
    resetHarness();
    const runId = crypto.randomUUID();
    harness.answer = withEndGame(sureAnswer(runId));
    one.reports = InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555ab", root_run_id: runId, state: "CLOSED", digs: 0,
      versions: [checkedInHouse], current: 1 }) as InvestigationReports;
    one.company = true;
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const host = document.createElement("div");
    document.body.append(host);
    let root: Root | null = createRoot(host);
    try {
      await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="expert" catalog={CATALOG} newDebateCatalog={{}} />));
      await settle();
      expect(block(host)).not.toBeNull();
      expect(host.textContent).toContain(GAME.parts[0]!.heading);
      expect(block(host)!.querySelector("[data-same-company-answer]")?.textContent).toBe(CATALOG["v4.oneCompany.answerOnlyChecked"]);
      expect(textsOf(host).filter((text) => SURE_WORD.test(text))).toEqual([]);
    } finally {
      await act(async () => root?.unmount());
      host.remove();
      root = null;
      one.company = false;
      one.reports = null;
      vi.useRealTimers();
    }
  });

  it("the PDF: the thing is printed, and no \"Sure\" word with the fact", async () => {
    const catalogs = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: (locale, namespace) => loadNamespace(locale as never, namespace) });
    const printed = JSON.stringify(buildInvestigationReportPdfModel({ question: "Q?", version: checkedInHouse as never, catalogs, oneCompany: true }));
    expect(printed).toContain(GAME.parts[0]!.heading);
    expect(printed).not.toMatch(SURE_WORD);
  });

  it("the public page: the card holds the same lines as without the fact, says one company wrote it, and no \"Sure\"", () => {
    // One company's page whose paths and answer are still stored as "Sure": the page itself must withhold it.
    const inHouse = oneCompanyPublic();
    const stored = { ...inHouse, end_game: GAME, branches: { ...inHouse.branches!, main_trust: "SURE",
      paths: inHouse.branches!.paths.map((path) => ({ ...path, outcome: { ...path.outcome, trust: "SURE" } })) } } as PublicDebate;
    const body = (oneCompany: boolean): HTMLElement => {
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(
        <PublicDebateOverview debate={oneCompany ? stored : publicReadsDebate({ end_game: GAME })} catalog={PUBLIC}
          storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />
      );
      return host;
    };
    const plain = block(body(false));
    const fact = body(true);
    expect(plain?.textContent).toContain(GAME.parts[0]!.heading);
    const linesOf = (node: Element | null) => [...node!.querySelectorAll("[data-end-game-row]")].map((line) => line.textContent);
    expect(linesOf(block(fact))).toEqual(linesOf(plain));
    expect(plain?.querySelector("[data-one-company-trust]")).toBeNull();
    expect(block(fact)?.querySelector("[data-one-company-trust]")?.textContent).toBe(CATALOG["v4.oneCompany.trust"]);
    expect(block(fact)?.querySelector("[data-same-company-answer]")?.textContent).toBe(CATALOG["v4.oneCompany.answerOnlyChecked"]);
    // The points only its own company agreed with: the bar's grey part, and the grey mark among the shades.
    expect(block(fact)!.querySelector(".howSure .sh-same")).not.toBeNull();
    expect(shadesIn(block(fact)!)).toContain("sh-same");
    expect(textsOf(fact).filter((text) => SURE_WORD.test(text))).toEqual([]);
    expect(fact.textContent).not.toContain(FOR_CASE);
  });
});
