// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvestigationReportsSchema, InvestigationReportVersionSchema, PublicDebateSchema, publicTrustCounts, type InvestigationReportVersion, type PublicDebate
} from "../../packages/contract/src/index.js";
import { CATALOG, click, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap, type MapWidth } from "./v4-debate-harness.js";

const one = vi.hoisted(() => ({ company: false, reports: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => {
  const mocked = (await import("./v4-debate-harness.js")).loadMock(await original()) as Record<string, unknown> & { loadV4: (id: string) => Promise<Record<string, unknown>> };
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
vi.mock("@/lib/v4/publicState", async (original) => ({ ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()), usePublicStage: () => null }));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

import { withCompanyMarks } from "../../apps/api/src/company-marks.js";
import { PublicDebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { CheckedSection, ReportVersion, V4ReportClient } from "../../apps/ui/components/v4/V4ReportClient.js";
import { DigCardWords } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4PathRewrite, V4RewriteCardNote } from "../../apps/ui/components/v4/V4PathRewrite.js";
import { PublicFound, V4PublicPanel } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { V4PublicReportPage } from "../../apps/ui/components/v4/V4PublicReportPage.js";
import { V4TrustBar } from "../../apps/ui/components/v4/V4TrustBar.js";
import { InvestigationReportDocument } from "../../apps/ui/lib/report/InvestigationReportDocument.js";
import { buildInvestigationReportPdfModel } from "../../apps/ui/lib/report/investigationReportModel.js";
import { loadReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { buildReportModel } from "../../apps/ui/lib/report/reportModel.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { howSureKeys, pathHolds } from "../../apps/ui/lib/v4/mapLooks.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { companyLineKey, companyStateOf, stillArguedMeaningKey, type CompanyLinePlace } from "../../apps/ui/lib/v4/oneCompany.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { versionAnswerWord, versionPathWord } from "../../apps/ui/lib/v4/reportPaths.js";
import type { DigView, V4Path } from "../../apps/ui/lib/v4/types.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";

/*
 * A one-company debate whose points were checked, chosen point by point by who checked THIS point: agreed with by the writers' own company
 * (the grey mark, its own group and its own count), disagreed with or not judged by it ("Still argued", with that reason), checked by an AI
 * of another company (the words of every debate), or not checked at all. Said on every surface that shows a point, for a company with one
 * model and with two, and never "sure" of the answer or of a path. Made-up texts.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUBLIC = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/public.json"), "utf8")) as Record<string, string>;
const RUN = "11111111-1111-4111-8111-111111111111";
// The approved words, written out: a change in the catalogue must be seen here.
const MARK = "Checked only by the same company's AI";
const MEANING = "Checked only by the same company's AI: it agreed, but no AI from another company looked.";
const DISAGREED = "The same company's AI disagreed when it checked this.";
const COULD_NOT = "The same company's AI could not tell whether this is right.";
const REASONS = "What the checking AI said:";
const WHY_OPEN = "The same company's AI disagreed with this point, or could not tell. So it is still argued.";
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const html = (element: React.ReactElement): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};
/** The headings of a panel's groups, in order. */
const groupsOf = (host: ParentNode, selector: string): readonly string[] => [...host.querySelectorAll(selector)].map((group) => flat(group.querySelector("button, summary")));

type Seeded = ReturnType<typeof seededAnswer>;
type Models = "ONE_MODEL" | "TWO_MODELS";
type Kind = "AGREED" | "DISAGREED" | "COULD_NOT" | "OTHER_AGREED" | "OTHER_DISAGREED" | "UNCHECKED";
const WRITER = { maker: "OpenAI", model_id: "gpt-5.6-luna" };
const SECOND = { maker: "OpenAI", model_id: "gpt-5.6-sol" };
const ANOTHER = { maker: "Anthropic", model_id: "claude-opus-5-5" };
/** Path "n-renew" holds every kind; the other paths' points were agreed with by the writers' own company, or not checked. */
const KINDS: Readonly<Record<string, Kind>> = {
  "n-renew": "AGREED", "n-renew-cost": "OTHER_AGREED", "n-renew-battery": "COULD_NOT", "n-renew-storage": "DISAGREED", "n-renew-winter": "UNCHECKED",
  "n-mix": "AGREED", "n-mix-firm": "AGREED", "n-mix-cost": "AGREED", "n-mix-land": "UNCHECKED",
  "n-nuclear": "AGREED", "n-nuclear-build": "AGREED", "n-nuclear-clean": "OTHER_DISAGREED", "n-smr": "UNCHECKED", "n-smr-cost": "UNCHECKED"
};
/** One point as its kind says, by the same model that wrote it or by a second model of that company. */
function asKind<Node extends object>(node: Node, kind: Kind, models: Models): Node {
  const outcome = kind === "AGREED" || kind === "OTHER_AGREED" ? "agree" : kind === "COULD_NOT" ? "cannot-assess" : "dispute";
  const by = kind.startsWith("OTHER") ? ANOTHER : models === "ONE_MODEL" ? WRITER : SECOND;
  const was = node as { maker_lineage?: object; review?: object | null };
  return { ...node, maker_lineage: { ...was.maker_lineage, ...WRITER },
    review: kind === "UNCHECKED" ? null : { provenance_ref: "REDACTED_OWNER_ONLY", ...was.review, outcome, reasons: [`A made-up ${kind} reason.`], reviewer_lineage: { ...was.maker_lineage, ...by } } };
}
const oneCompanyAnswer = (models: Models, kinds = KINDS): Seeded => {
  const seeded = seededAnswer(RUN);
  return { ...seeded, nodes: seeded.nodes.map((node) => asKind(node, kinds[node.node_id] ?? "UNCHECKED", models)) } as Seeded;
};

describe("the sentences and the rules behind them", () => {
  it("one function gives each place's line, for a debate of one company; several companies: none", () => {
    const places: readonly CompanyLinePlace[] = ["HEAD_RUNNING", "HEAD_DONE", "REPORT_WORDS", "PDF", "ANSWER"];
    expect(places.map((place) => companyLineKey(companyStateOf(true), place))).toEqual([
      "v4.oneCompany.head.running", "v4.oneCompany.head.done", "v4.report.checkedOneCompany", "public.report.investigation.oneCompany", "v4.oneCompany.trust"]);
    for (const off of [false, undefined]) expect(places.map((place) => companyLineKey(companyStateOf(off), place))).toEqual([null, null, null, null, null]);
  });

  it("how sure: the grey points are counted last, no sentence speaks for all points beside them, and one company's words never say sure", () => {
    const counts = (over: Record<string, number>) => ({ SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0, ...over });
    expect(howSureKeys(counts({}), 0, true, 3)).toEqual(["v4.sure.sameCompany.all"]);
    expect(howSureKeys(counts({}), 2, true, 3)).toEqual(["v4.sure.sameCompany.all", "v4.sure.unchecked"]);
    expect(howSureKeys(counts({ SURE: 5, STILL_ARGUED: 2, DIDNT_HOLD: 1 }), 1, true, 3))
      .toEqual(["v4.sure.argued.some", "v4.sure.fell.one", "v4.sure.unchecked", "v4.sure.sameCompany.some"]);
    expect(howSureKeys(counts({ STILL_ARGUED: 2 }), 0, true, 1)).toEqual(["v4.sure.argued.some", "v4.sure.sameCompany.one"]);
    // Every point checked by another company, and agreed with: nothing to say, never "Sure."; the words that call nothing sure stay.
    expect(howSureKeys(counts({ SURE: 4 }), 0, true)).toEqual([]);
    expect(howSureKeys(counts({ SURE: 4, STILL_ARGUED: 1 }), 0, true)).toEqual(["v4.sure.argued.one"]);
    expect(howSureKeys(counts({ STILL_ARGUED: 3 }), 0, true)).toEqual(howSureKeys(counts({ STILL_ARGUED: 3 }), 0));
    // A debate of several companies: as it was.
    expect(howSureKeys(counts({ SURE: 4, STILL_ARGUED: 1 }), 0)).toEqual(["v4.sure.SURE.most", "v4.sure.argued.one"]);
  });

  it("the bar with nothing to say draws its shades alone and reads nothing out; with grey points it says their number", () => {
    const counts = { SURE: 2, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
    const quiet = html(<V4TrustBar counts={counts} catalog={CATALOG} showCounts oneCompany />);
    expect(flat(quiet)).toBe("");
    expect(quiet.querySelector("[aria-label]")).toBeNull();
    const grey = html(<V4TrustBar counts={counts} catalog={CATALOG} showCounts oneCompany sameCompanyAgreed={4} />);
    expect(grey.querySelector("[aria-label]")!.getAttribute("aria-label")).toContain(`4 ${MARK[0]!.toLowerCase()}${MARK.slice(1)}`);
    expect(flat(html(<V4TrustBar counts={counts} catalog={CATALOG} showCounts oneCompany answerWord="STILL_ARGUED" sameCompanyAgreed={1} />)))
      .toContain("Still argued. 1 checked only by the same company's AI");
  });

  it("a path's and the answer's own words are never sure ones in a one-company debate, and none stands in for the one withheld", () => {
    const path = (trust: string | null, over: object = {}) => ({ line: "A path.", summary: null, fate: "HELD_UP", level: 0, path_id: "b1", trust, points: [], ...over }) as never;
    expect(versionPathWord(path("SURE"))).toBe("SURE");
    expect(versionPathWord(path("SURE"), true)).toBeNull();
    expect(versionPathWord(path("STILL_ARGUED"), true)).toBe("STILL_ARGUED");
    expect(versionAnswerWord([path("SURE")])).toBe("SURE");
    expect(versionAnswerWord([path("SURE")], true)).toBeNull();
    const v4path = { id: "b1", fate: "HELD_UP", line: "A path.", points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, unchecked: 0, open: [] } as unknown as V4Path;
    expect(pathHolds(v4path)).toBe(true);
    expect(pathHolds({ ...v4path, oneCompany: true })).toBe(false);
  });

  it("what \"Still argued\" means follows who checked the points shown", () => {
    const argued = (sameCompany: boolean) => ({ trust: "STILL_ARGUED" as const, ...(sameCompany ? { sameCompany: true as const } : {}) });
    const [OWN, ANY, EITHER] = ["v4.report.word.sameCompany.STILL_ARGUED", "v4.report.word.STILL_ARGUED", "v4.report.word.joined.STILL_ARGUED"];
    expect(stillArguedMeaningKey([argued(true), argued(true)], true)).toBe(OWN);
    expect(stillArguedMeaningKey([argued(true), argued(false)], true)).toBe(EITHER);
    expect(stillArguedMeaningKey([argued(true), argued(false)], false)).toBe(ANY);
    // Another company joined in, and no point says who doubted it.
    expect(stillArguedMeaningKey([], true, "SOME")).toBe(EITHER);
    expect(stillArguedMeaningKey([argued(true)], true, "SOME")).toBe(OWN);
    expect(stillArguedMeaningKey([argued(false)], true)).toBe(ANY);
    expect(stillArguedMeaningKey([], true)).toBe(OWN);
    expect(stillArguedMeaningKey([], false)).toBe(ANY);
  });
});

describe("the mark on a phone", () => {
  it("is a whole sentence, so it may break into lines where the other words stay on one", () => {
    const css = (name: string) => readFileSync(resolve(import.meta.dirname, `../../apps/ui/app/design/${name}`), "utf8");
    expect(css("app.css")).toMatch(/\n\.tw\{[^}]*white-space:nowrap/u);
    expect(css("app.css")).toMatch(/\n\.t-check\{[^}]*white-space:normal\}/u);
    expect(css("screens/22-report.css")).toMatch(/\n\.rp-point \.tag\.line\{height:auto;[^}]*white-space:normal\}/u);
  });
});

describe("the owner's map", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = true;
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
    one.company = false;
  });

  it("the map's model: each point by who checked it; the grey ones counted apart, unchecked only what nobody checked", () => {
    for (const models of ["ONE_MODEL", "TWO_MODELS"] as const) {
      const map = buildV4Map({ runId: RUN, answer: oneCompanyAnswer(models), story: harness.story, oneCompany: true });
      const point = (id: string) => map.points.find((each) => each.id === id)!;
      expect(point("n-renew")).toMatchObject({ trust: null, mark: "SAME_COMPANY_AGREED", sameCompany: true, basis: null });
      expect(point("n-renew-battery")).toMatchObject({ trust: "STILL_ARGUED", basis: "COULD_NOT_CHECK", sameCompany: true });
      expect(point("n-renew-storage")).toMatchObject({ trust: "STILL_ARGUED", basis: "DISPUTED", sameCompany: true });
      expect(["SURE", "SURE_FOR_CASE"]).toContain(point("n-renew-cost").trust);
      expect(point("n-renew-cost").sameCompany).toBeUndefined();
      expect(point("n-renew-winter")).toMatchObject({ trust: null, basis: null });
      expect(point("n-renew-winter").mark).toBeUndefined();
      const path = map.paths.find((each) => each.points.some((held) => held.id === "n-renew-cost"))!;
      expect(path).toMatchObject({ sameCompanyAgreed: 1, unchecked: 1 });
      expect(path.counts.STILL_ARGUED).toBe(2);
      expect(path.counts.SURE + path.counts.SURE_FOR_CASE).toBe(1);
      expect(path.trust ?? null).not.toBe("SURE");
      // Five: the path that fell stands under "Didn't hold", whoever agreed with it.
      expect(map.sameCompanyAgreed).toBe(5);
      expect(point("n-nuclear").trust).toBe("DIDNT_HOLD");
      // An open question for each point still argued, none for a grey one.
      expect(path.open.filter((question) => question.kind === "STILL_ARGUED").map((question) => question.id).sort()).toEqual(["p:n-renew-battery", "p:n-renew-storage"]);
    }
  });

  for (const models of ["ONE_MODEL", "TWO_MODELS"] as const) for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
    it(`a path with every kind of point: the grey group after the words, and each point's own reason (${models}, ${String(width)} px)`, async () => {
      harness.answer = oneCompanyAnswer(models);
      harness.level = "expert";
      await mountMap(width, RUN, "n-renew", "expert");
      const grey = page().querySelector(".m4PanelGroupSAME_COMPANY")!;
      expect(flat(grey.querySelector("button, summary"))).toContain(MARK);
      expect(flat(grey)).toContain("Put the money into renewables and storage");
      // Grey, not a trust word's color, and one mark whichever of the company's models checked it.
      expect(grey.querySelector(".tw")!.className).toBe("tw t-check");
      expect(page().querySelectorAll(".m4PanelGroupSAME_COMPANY")).toHaveLength(1);
      const groups = groupsOf(page(), ".m4PanelGroup");
      expect(groups.at(-1)).toContain(MARK);
      expect(groups.filter((head) => head.startsWith("Sure"))).toHaveLength(1);
      expect(groups.filter((head) => head.includes("Still argued"))).toHaveLength(1);
      const argued = page().querySelector(".m4PanelGroupSTILL_ARGUED")!;
      expect(flat(argued)).toContain(DISAGREED);
      expect(flat(argued)).toContain(COULD_NOT);
      expect(flat(argued)).toContain(REASONS);
      expect(flat(argued)).not.toContain(CATALOG["v4.panel.reasons"]!);
      // Another company's check keeps the words of every debate.
      const sure = page().querySelector(".m4PanelGroupSURE, .m4PanelGroupSURE_FOR_CASE")!;
      expect(flat(sure)).toContain("lowest cost of new electricity");
      expect(flat(sure)).toContain(CATALOG["v4.panel.reasons"]!);
      expect(flat(sure)).not.toContain("same company");
      // The path's bar: how many are grey, and nothing that calls the path sure.
      const said = [...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label")!).filter((label) => label.includes("checked only by"));
      expect(said.length).toBeGreaterThan(0);
      for (const label of said) expect(label).not.toMatch(/: (Mostly )?[Ss]ure/u);
    });
  }

  for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
    it(`the map's legend says what the grey mark means, only on a map that shows one (${String(width)} px)`, async () => {
      const legend = async (kinds: typeof KINDS): Promise<string | null> => {
        harness.answer = oneCompanyAnswer("ONE_MODEL", kinds);
        await mountMap(width, RUN);
        // On a phone the map opens over the page, and its legend is folded under "What the shades mean".
        const map = page().querySelector<HTMLButtonElement>(".m4DebPhoneMap");
        if (map !== null) await click(map);
        const fold = [...page().querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button) === CATALOG["v4.outline.shades"]);
        if (fold !== undefined) await click(fold);
        const line = page().querySelector("[data-legend-same-company]");
        const said = line === null ? null : flat(line);
        await unmountMap();
        return said;
      };
      expect(await legend(KINDS)).toBe(MEANING);
      expect(await legend(Object.fromEntries(Object.keys(KINDS).map((id) => [id, "AGREED"])))).toBe(MEANING);
      expect(await legend(Object.fromEntries(Object.keys(KINDS).map((id) => [id, "OTHER_AGREED"])))).toBeNull();
    });
  }

  it("another company's disagreement keeps the ordinary reason, beside the grey points of the same path", async () => {
    harness.answer = oneCompanyAnswer("TWO_MODELS");
    await mountMap(1600, RUN, "n-nuclear", "expert");
    const argued = page().querySelector(".m4PanelGroupSTILL_ARGUED")!;
    expect(flat(argued)).toContain(CATALOG["v4.basis.DISPUTED"]!);
    expect(flat(argued)).not.toContain(DISAGREED);
    expect(page().querySelector(".m4PanelGroupSAME_COMPANY")).not.toBeNull();
  });

  it("an open question on a point the same company's AI disagreed with says who did", async () => {
    harness.answer = oneCompanyAnswer("ONE_MODEL");
    await mountMap(1600, RUN, "n-renew");
    const row = [...page().querySelectorAll<HTMLButtonElement>("button")].find((button) => flat(button).includes("Batteries and long-distance power lines") && button.closest(".m4PanelGroup") === null);
    expect(row, "the open question's own row").toBeDefined();
    await click(row!);
    expect(flat(page())).toContain(WHY_OPEN);
    expect(flat(page())).not.toContain(CATALOG["v4.panel.whyOpen.STILL_ARGUED"]!);
  });

  for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
    it(`the answer's card and the paths' cards: the number of grey points, no word of the answer (${String(width)} px)`, async () => {
      harness.answer = oneCompanyAnswer("TWO_MODELS");
      await mountMap(width, RUN);
      expect(flat(page().querySelector(".m4AnswerCard .m4AnswerSure"))).toContain("5 checked only by the same company's AI");
      expect(flat(page().querySelector(".m4AnswerCard .m4AnswerSure"))).not.toMatch(/: (Mostly )?[Ss]ure/u);
      expect([...page().querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label")!).join(" | ")).toContain(`${MARK}. ${CATALOG["v4.sure.unchecked"]!}`);
    });
  }

  it("a debate whose every point the same company's AI agreed with: one sentence, one open grey group", async () => {
    harness.answer = oneCompanyAnswer("ONE_MODEL", Object.fromEntries(Object.keys(KINDS).map((id) => [id, "AGREED"])));
    await mountMap(1600, RUN, "n-mix");
    expect(flat(page())).toContain(`${MARK}.`);
    expect(groupsOf(page(), ".m4PanelGroup")).toHaveLength(1);
    // Open at first, so the path never starts on folded headings only.
    expect(flat(page().querySelector(".m4PanelGroupSAME_COMPANY"))).toContain("Do both, in proportion");
    expect(flat(page())).not.toContain(CATALOG["v4.trustCount.none"]!);
  });

  it("while it runs: a finding the same company's AI agreed with stands grey, one it doubted is still argued", async () => {
    harness.run = { run_ref: RUN, question_line: "Should the harbour light the pier?", state: "RUNNING", terminal_reason: null, hold_until: null, one_company: true,
      branches: branchesFixture([branchFixture(1), branchFixture(2)]),
      path_progress: [{ path_id: "b1", step: null, points: [], findings: [{ node_ref: "f1", text: "A made-up doubted finding.", trust: "STILL_ARGUED" }],
        same_company_agreed: [{ node_ref: "f2", text: "A made-up agreed finding." }] }] } as never;
    await mountMap(1600, RUN, "b1");
    const grey = page().querySelector(".m4PanelGroupSAME_COMPANY")!;
    expect(flat(grey)).toContain(MARK);
    expect(flat(grey) + flat(page())).toContain("A made-up agreed finding.");
    expect(flat(page().querySelector(".m4PanelGroupSTILL_ARGUED"))).toContain("A made-up doubted finding.");
  });

  it("at Plain words a running debate says nothing of what a grey point rests on (it may rest on a page); a finished one does", async () => {
    const own = CATALOG["v4.web.ownKnowledgeSameCompany"]!.split(" · ")[0]!;
    harness.level = "plain";
    harness.run = { run_ref: RUN, question_line: "Should the harbour light the pier?", state: "RUNNING", terminal_reason: null, hold_until: null, one_company: true,
      branches: branchesFixture([branchFixture(1), branchFixture(2)]),
      path_progress: [{ path_id: "b1", step: null, points: [], findings: [], same_company_agreed: [{ node_ref: "f2", text: "A made-up agreed finding." }] }] } as never;
    await mountMap(1600, RUN, "b1", "plain");
    expect(flat(page())).toContain("A made-up agreed finding.");
    expect(flat(page())).not.toContain(own);
    await unmountMap();
    resetHarness();
    harness.level = "plain";
    harness.answer = oneCompanyAnswer("ONE_MODEL");
    await mountMap(1600, RUN, "n-mix", "plain");
    expect(flat(page().querySelector(".m4PanelGroupSAME_COMPANY"))).toContain(own);
  });

  it("a dig's points under the path it rewrote: a grey point stands in its own group", () => {
    const base = { basis: null, reasons: [], answeredBy: null, asOf: null, sources: [] };
    const points = [{ ...base, id: "d1", text: "A made-up agreed dig point.", trust: null, mark: "SAME_COMPANY_AGREED", sameCompany: true },
      { ...base, id: "d2", text: "A made-up doubted dig point.", trust: "STILL_ARGUED", basis: "DISPUTED", sameCompany: true }];
    const path = { id: "n-mix", fate: null, line: "A made-up path.", points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, unchecked: 0, open: [],
      rewrites: { original: { line: "A made-up path.", fate: null }, changedBelow: false, history: [{ rewrite_id: "rw-1", dig_run_id: "dig-1", dig_level: 1,
        dig_finished_at: "2026-11-01T10:00:00.000Z", state: "FAILED", failed_at: "2026-11-01T10:05:00.000Z" }] } } as unknown as V4Path;
    const dig = { link: { parentRunId: "p", childRunId: "dig-1", openQuestionIds: [], questions: ["A dig."], mode: "quick", startedAt: null },
      state: "DONE", headline: null, counts: null, points, oneCompany: true } as unknown as DigView;
    const drawn = flat(html(<V4PathRewrite path={path} digs={[dig]} linkLevel={null} catalog={CATALOG} locale="en" />));
    expect(drawn).toContain("A made-up agreed dig point.");
    expect(drawn).toContain(MARK);
    expect(drawn).not.toContain(CATALOG["v4.trust.unchecked"]!);
  });

  it("a dig that changed nothing and that only the same company's AI agreed with: the path did not change, never \"nothing new\" nor confirmed", () => {
    const counts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
    const point = (grey: boolean) => ({ id: "d1", text: "A made-up dig point.", basis: null, reasons: [], answeredBy: null, asOf: null, sources: [],
      trust: grey ? null : "STILL_ARGUED", ...(grey ? { mark: "SAME_COMPANY_AGREED", sameCompany: true } : {}) });
    const rewrite = { rewrite_id: "rw-1", dig_run_id: "dig-1", dig_level: 1, dig_finished_at: "2026-11-01T10:00:00.000Z", state: "READY",
      rewritten_at: "2026-11-01T10:05:00.000Z", changed: false, text: { line: "A made-up path.", summary: "A made-up summary.", fate: null },
      what_changed: ["A made-up sentence."], fate_before: null, view: null, dig_paths: [] };
    const path = { id: "n-mix", fate: null, line: "A made-up path.", points: [], counts, unchecked: 0, open: [], oneCompany: true,
      rewrites: { original: { line: "A made-up path.", fate: null }, changedBelow: false, history: [rewrite] } } as unknown as V4Path;
    const drawn = (grey: boolean) => {
      const dig = { link: { parentRunId: "p", childRunId: "dig-1", openQuestionIds: [], questions: ["A dig."], mode: "quick", startedAt: null },
        state: "DONE", headline: null, counts: null, rewrite, points: [point(grey)], oneCompany: true } as unknown as DigView;
      return {
        panel: flat(html(<V4PathRewrite path={path} digs={[dig]} linkLevel={null} catalog={CATALOG} locale="en" />)),
        pathCard: flat(html(<V4RewriteCardNote path={path} digs={[dig]} catalog={CATALOG} locale="en" />)),
        digCard: flat(html(<DigCardWords dig={dig} catalog={CATALOG} readOnly={false} />))
      };
    };
    const grey = drawn(true);
    expect(grey.panel).toContain("The dig didn't change this path.");
    expect(grey.pathCard).toBe("The dig didn't change this path.");
    expect(grey.digCard).toContain("The dig didn't change this path.");
    for (const said of Object.values(grey)) {
      expect(said).not.toContain("Nothing new");
      expect(said).not.toContain("Confirmed");
    }
    const argued = drawn(false);
    expect(argued.panel).toContain("Nothing new was found. This path stays as it was.");
    expect(argued.pathCard).toBe("Nothing new was found");
    expect(argued.digCard).toContain("Nothing new was found");
  });
});

describe("the report", () => {
  const finished = InvestigationReportVersionSchema.parse({
    report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z", answer: { segments: ["A made-up report answer."] },
    story: null, sources: [], shortened: false,
    paths: [{ line: "A made-up path.", summary: null, fate: "HELD_UP", level: 0, path_id: "b1", trust: "STILL_ARGUED", points: [
      { text: "A grey point.", trust: null, mark: "SAME_COMPANY_AGREED", side: "for", sources: [] }, { text: "A second grey point.", trust: null, mark: "SAME_COMPANY_AGREED", side: "against", sources: [] },
      { text: "A doubted point.", trust: "STILL_ARGUED", side: "for", sources: [] }, { text: "A point another company checked.", trust: "SURE", side: "for", sources: [] },
      { text: "A point nobody checked.", trust: null, side: "for", sources: [] }] },
    // Its word would be a sure one, so the server keeps none.
    { line: "A path with no word.", summary: null, fate: "HELD_UP", level: 0, path_id: "b2", trust: null, points: [
      { text: "Another point another company checked.", trust: "SURE", side: "for", sources: [] }] }]
  }) as InvestigationReportVersion;

  /** The debate's report page, drawn from the harness's debate. */
  async function openReport() {
    window.history.replaceState(null, "", "/");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<V4ReportClient id={RUN} locale="en" initialLevel="expert" catalog={CATALOG} newDebateCatalog={{}} />));
    await settle();
    return { host, close: async () => { await act(async () => root.unmount()); host.remove(); } };
  }

  it("on screen: every point under its own mark at the expert level, the grey ones apart from the unchecked ones", async () => {
    vi.useFakeTimers();
    resetHarness();
    one.company = true;
    harness.answer = oneCompanyAnswer("TWO_MODELS");
    harness.level = "expert";
    one.reports = InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null });
    const { host, close } = await openReport();
    const rows = [...host.querySelectorAll("[data-report-point]")];
    const tags = (kind: string) => rows.filter((row) => row.getAttribute("data-report-point") === kind).map((row) => flat(row.querySelector(".tag")));
    expect(tags("SAME_COMPANY_AGREED")).toEqual(Array.from({ length: 5 }, () => MARK));
    expect(new Set(tags("UNCHECKED"))).toEqual(new Set([CATALOG["v4.trust.uncheckedOneCompany"]]));
    expect(rows.filter((row) => row.getAttribute("data-report-point")!.startsWith("SURE"))).toHaveLength(1);
    // Each path's bar has its grey part.
    expect(host.querySelector("[data-report-path] .mix .sh-same")).not.toBeNull();
    // "Still argued" is explained by who doubted these points: one of them was another company's, the others its own.
    expect(flat(host.querySelector("[data-report-word='STILL_ARGUED'] dd"))).toBe("The AI that checked it disagreed or could not tell, so it is still open.");
    await close();
    vi.useRealTimers();
    one.company = false;
  });

  it("who checked the points is read from the version on the page too: one of its points was another company's, the debate's own were not", async () => {
    vi.useFakeTimers();
    resetHarness();
    one.company = true;
    harness.level = "expert";
    harness.answer = oneCompanyAnswer("ONE_MODEL", Object.fromEntries(Object.keys(KINDS).map((id) => [id, "AGREED"])));
    const lead = async (versions: readonly unknown[]): Promise<string> => {
      one.reports = InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: RUN, state: "OPEN", digs: 0,
        versions, current: versions.length === 0 ? null : 1 });
      const { host, close } = await openReport();
      const said = flat(host.querySelector("#rp-checked .rp-text"));
      await close();
      return said;
    };
    expect(await lead([])).toBe(CATALOG["v4.report.checkedOneCompany"]);
    expect(await lead([finished])).toBe(CATALOG["v4.report.checkedMixed"]);
    vi.useRealTimers();
    one.company = false;
  });

  it("a path whose every point another company agreed with: its points keep their words, the path itself has none in a one-company debate", async () => {
    vi.useFakeTimers();
    resetHarness();
    harness.level = "expert";
    harness.answer = oneCompanyAnswer("TWO_MODELS", { ...KINDS, "n-mix": "OTHER_AGREED", "n-mix-firm": "OTHER_AGREED", "n-mix-cost": "OTHER_AGREED", "n-mix-land": "OTHER_AGREED" });
    one.reports = InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null });
    const wordOf = async (company: boolean): Promise<string | null> => {
      one.company = company;
      const { host, close } = await openReport();
      const card = [...host.querySelectorAll("[data-report-path]")].find((path) => flat(path).includes("Do both, in proportion"))!;
      expect([...card.querySelectorAll("[data-report-point]")].every((point) => point.getAttribute("data-report-point")!.startsWith("SURE"))).toBe(true);
      const word = card.querySelector(".rp-pathFoot [data-report-word-chip]")?.getAttribute("data-report-word-chip") ?? null;
      await close();
      return word;
    };
    expect(await wordOf(false)).toMatch(/^SURE/u);
    expect(await wordOf(true)).toBeNull();
    vi.useRealTimers();
    one.company = false;
  });

  it("a stored version: its bars say how many are grey, and neither its cover nor its path calls anything sure", () => {
    const host = html(<ReportVersion version={finished as never} isCurrent webNote={null} question="Should the harbour light the pier?" mapHref="/debates/r-1" locale="en"
      language="en" catalog={CATALOG} actions={null} after={null} oneCompany />);
    expect(flat(host.querySelector(".rp-covFoot .howSure p"))).toBe(
      `${CATALOG["v4.panel.confidence"]!} Still argued. 2 checked only by the same company's AI`);
    expect(flat(host.querySelector("[data-report-bar]"))).toContain("2 checked only by the same company's AI");
    const foots = [...host.querySelectorAll(".rp-pathFoot")].map((foot) => foot.querySelector("[data-report-word-chip]")?.getAttribute("data-report-word-chip") ?? null);
    expect(foots.filter((word) => word !== null)).toEqual(["STILL_ARGUED"]);
    expect(foots.length).toBeGreaterThanOrEqual(2);
  });

  it("\"How this was checked\" says who doubted the points when it was only the writers' own company", () => {
    const map = buildV4Map({ runId: RUN, answer: oneCompanyAnswer("TWO_MODELS", { ...KINDS, "n-nuclear-clean": "AGREED" }), story: null, oneCompany: true });
    const host = html(<CheckedSection free={false} oneCompany shown={new Set(["STILL_ARGUED"] as const)} points={map.points} catalog={CATALOG} />);
    expect(flat(host.querySelector("[data-report-word='STILL_ARGUED'] dd"))).toBe("The same company's AI disagreed or could not tell, so it is still open.");
  });

  it("the list of words ends with what the grey mark means, only when a point carries it", () => {
    const said = (points: readonly object[]) => html(<CheckedSection free={false} oneCompany shown={new Set()} paths={[{ points }] as never} catalog={CATALOG} />)
      .querySelector("[data-words-same-company]")?.textContent ?? null;
    expect(said([{ text: "x", trust: null, mark: "SAME_COMPANY_AGREED", sources: [] }])).toBe(MEANING);
    expect(said([{ text: "x", trust: null, sources: [] }])).toBeNull();
  });

  it("the PDF prints the grey mark on its points and keeps the other points' words", async () => {
    const catalogs = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: (locale, namespace) => loadNamespace(locale as never, namespace) });
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: finished as never, catalogs, oneCompany: true });
    const path = model.paths!.items[0]!;
    expect(model.paths!.items.map((item) => item.trustWords)).toEqual(["Still argued", null]);
    expect(path.points.map((point) => [point.trustWords, point.markWords ?? null])).toEqual([[null, MARK], [null, MARK], ["Still argued", null], ["Sure", null], [null, null]]);
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node === null || typeof node !== "object" || !("props" in node)) return;
      const element = node as { type: unknown; props: { text?: unknown; children?: unknown } };
      if (typeof element.props.text === "string") texts.push(element.props.text);
      walk(typeof element.type === "function" ? (element.type as (props: unknown) => unknown)(element.props) : element.props.children);
    };
    walk(InvestigationReportDocument({ model }));
    expect(texts.filter((text) => text === MARK).length).toBeGreaterThanOrEqual(2);
  });

  it("the printed report of an older debate names the company's own AI on each point it checked, and another company's as before", async () => {
    const catalogs = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: (locale, namespace) => loadNamespace(locale as never, namespace) });
    resetHarness();
    const said = (models: Models) => JSON.stringify(buildReportModel(oneCompanyAnswer(models) as never, harness.story as never, "2026-11-04T10:00:00.000Z" as never, catalogs, null));
    for (const models of ["ONE_MODEL", "TWO_MODELS"] as const) {
      const printed = said(models);
      expect(printed).toMatch(/An AI model from the same company \([^)]+\) checked it and agreed\./u);
      expect(printed).toMatch(/An AI model from the same company \([^)]+\) checked it and disagreed\./u);
      expect(printed).toMatch(/An AI model from the same company \([^)]+\) checked it and could not tell either way\./u);
      expect(printed).toMatch(/A second AI model \([^)]+\) checked it and agreed\./u);
      expect(printed).toMatch(/A second AI model \([^)]+\) checked it and disagreed\./u);
    }
    // The story's own line follows who checked the story, never who checked the points.
    const story = harness.story as unknown as { storyteller: object | null; checker: object | null };
    const intro = (checker: object) => JSON.stringify(buildReportModel(oneCompanyAnswer("ONE_MODEL") as never,
      { ...story, storyteller: { ...story.storyteller, ...WRITER }, checker: { ...story.checker, ...checker } } as never, "2026-11-04T10:00:00.000Z" as never, catalogs, null));
    expect(intro(SECOND)).toContain("and checked by an AI model from the same company.");
    expect(intro(ANOTHER)).not.toContain("and checked by an AI model from the same company.");
  });
});

describe("the public page and its list row", () => {
  /** The public debate of one company: its points of every kind, by their place on the page. */
  const publicOf = (models: Models, kinds: readonly Kind[]): PublicDebate => {
    const base = publicReadsDebate({ one_company: true });
    let at = 0;
    return PublicDebateSchema.parse({ ...base, answer: { ...base.answer, nodes: base.answer.nodes!.map((node) => asKind(node, kinds[at++ % kinds.length]!, models)) } });
  };
  const MIXED: readonly Kind[] = ["AGREED", "DISAGREED", "OTHER_AGREED", "COULD_NOT", "UNCHECKED"];

  it("a point the same company's AI could not judge says so in its panel", () => {
    const debate = publicOf("ONE_MODEL", ["COULD_NOT"]);
    const { map } = publicMapOf(debate);
    const panel = flat(html(<PublicFound points={map.paths[0]!.points} level="expert" catalog={CATALOG} locale="en" oneCompany />));
    expect(panel).toContain(COULD_NOT);
    expect(panel).toContain(REASONS);
    expect(panel).not.toContain(CATALOG["v4.basis.COULD_NOT_CHECK"]!);
  });

  for (const models of ["ONE_MODEL", "TWO_MODELS"] as const) {
    it(`every kind of point in the panels, by who checked it (${models})`, () => {
      const debate = publicOf(models, MIXED);
      const { map, views, subs, subById } = publicMapOf(debate);
      const panels = map.paths.map((path) => html(<V4PublicPanel debate={debate} map={map} views={views} subs={subs} subById={subById} selected={`path:${path.id}`}
        onSelect={() => undefined} words catalog={CATALOG} publicCatalog={PUBLIC} storyLocale="en" locale="en" actions={null} headingRef={{ current: null }} />));
      const all = panels.map((panel) => flat(panel)).join(" ");
      const grey = panels.flatMap((panel) => [...panel.querySelectorAll(".pd-grp-SAME_COMPANY")]);
      expect(grey.length).toBeGreaterThan(0);
      for (const group of grey) expect(flat(group.querySelector("button, summary"))).toContain(MARK);
      expect(all).toContain(DISAGREED);
      expect(panels.some((panel) => panel.querySelector(".pd-grp-SURE, .pd-grp-SURE_FOR_CASE") !== null)).toBe(true);
      // A grey point is no longer listed as unchecked too.
      for (const point of map.points.filter((each) => each.mark !== undefined)) {
        for (const panel of panels) expect([...panel.querySelectorAll("*")].filter((node) => node.children.length === 0 && flat(node) === point.text).length, point.text).toBeLessThanOrEqual(1);
      }
    });
  }

  it("the page's answer says how many points are grey and never that it is sure; the same page without the fact as before", () => {
    const debate = publicOf("TWO_MODELS", MIXED);
    const draw = (given: PublicDebate) => html(<PublicDebateOverview debate={given} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />);
    const { map } = publicMapOf(debate);
    expect(map.sameCompanyAgreed).toBeGreaterThan(0);
    const answer = flat(draw(debate).querySelector("[data-public-answer]"));
    expect(answer).toContain(`${String(map.sameCompanyAgreed)} checked only by the same company's AI`);
    expect(answer).not.toMatch(/: (Mostly )?[Ss]ure/u);
    expect(flat(draw(publicReadsDebate()))).not.toContain("same company");
    // Its list of words ends with what the grey mark means, also where that is all there is to explain.
    expect(flat(draw(debate).querySelector("[data-words-same-company]"))).toBe(MEANING);
    expect(flat(draw(publicOf("ONE_MODEL", ["AGREED"])).querySelector("[data-words-same-company]"))).toBe(MEANING);
    expect(draw(publicReadsDebate()).querySelector("[data-words-same-company]")).toBeNull();
  });

  it("its report says who checked the points from the page's own points", () => {
    const lead = (debate: PublicDebate) => flat(html(<V4PublicReportPage debate={debate} version={null} pdfOffered={false} catalog={CATALOG} publicCatalog={PUBLIC}
      storyLocale="en" locale="en" />).querySelector("#rp-checked .rp-text"));
    expect(lead(publicOf("ONE_MODEL", ["AGREED"]))).toBe(CATALOG["v4.report.checkedOneCompany"]);
    expect(lead(publicOf("ONE_MODEL", MIXED))).toBe(CATALOG["v4.report.checkedMixed"]);
    expect(lead(publicReadsDebate())).toBe(CATALOG["v4.report.checkedSecondAi"]);
  });

  it("the marks alone (withCompanyMarks): the page and its report draw from them what they draw from the companies' names; that every read gives the marks is tests/unit/s8-publication.test.ts's", () => {
    const named = (debate: PublicDebate): PublicDebate => {
      const names = new Map<string, string>();
      const real = ["Anthropic", "Z.AI", "DeepSeek", "OpenAI"];
      const of = <T extends { maker: string; model_id: string }>(lineage: T): T => {
        if (!names.has(lineage.maker)) names.set(lineage.maker, real[names.size]!);
        return { ...lineage, maker: names.get(lineage.maker)!, model_id: `${names.get(lineage.maker)!}-model` };
      };
      return PublicDebateSchema.parse({ ...debate, answer: { ...debate.answer, nodes: debate.answer.nodes!.map((node) => ({ ...node,
        maker_lineage: node.maker_lineage === null ? null : of(node.maker_lineage),
        review: node.review === null ? null : { ...node.review, reviewer_lineage: of(node.review.reviewer_lineage) } })) } });
    };
    const drawn = (debate: PublicDebate): string => {
      const { map, views, subs, subById } = publicMapOf(debate);
      return [
        <PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />,
        ...map.paths.map((path) => <V4PublicPanel debate={debate} map={map} views={views} subs={subs} subById={subById} selected={`path:${path.id}`}
          onSelect={() => undefined} words catalog={CATALOG} publicCatalog={PUBLIC} storyLocale="en" locale="en" actions={null} headingRef={{ current: null }} />),
        <V4PublicReportPage debate={debate} version={null} pdfOffered={false} catalog={CATALOG} publicCatalog={PUBLIC} storyLocale="en" locale="en" />
      ].map((part) => renderToStaticMarkup(part)).join("\n");
    };
    const { one_company: _one, ...several } = publicOf("ONE_MODEL", MIXED);
    const debates = [publicOf("ONE_MODEL", ["AGREED"]), publicOf("ONE_MODEL", MIXED), publicOf("TWO_MODELS", MIXED), PublicDebateSchema.parse(several), publicReadsDebate()];
    for (const [at, debate] of debates.entries()) {
      const before = named(debate);
      const marked = withCompanyMarks(before);
      expect(JSON.stringify(before), String(at)).toContain("Anthropic");
      expect(JSON.stringify(marked), String(at)).not.toMatch(/Anthropic|Z\.AI|DeepSeek|OpenAI/u);
      expect(drawn(marked), String(at)).toBe(drawn(before));
    }
    // The grey mark is among the words a reader sees on the drawn page, so the comparison is of something.
    const read = document.createElement("div");
    read.innerHTML = drawn(withCompanyMarks(named(debates[1]!)));
    expect(flat(read)).toContain(MARK);
  });

  it("the list row: grey points are said in its words and never as sure, even when no other word is there", () => {
    const row = (debate: PublicDebate) => html(<PublicDebatesBuffer debates={[{ public_ref: "33333333-3333-4333-8333-333333333333", author_pseudonym: "Calm Otter", question: "Bikes?",
      published_at: "2026-10-24T08:00:00.000Z", models: [], verdict: "CONTESTED", confidence_band: "moderate", vote_count: 9, trust_counts: publicTrustCounts(debate) } as never]}
      catalog={{}} timeCatalog={{}} locale="en" cardWords={CATALOG} />);
    const all = flat(row(publicOf("ONE_MODEL", ["AGREED"])));
    expect([...row(publicOf("ONE_MODEL", ["AGREED"])).querySelectorAll(".mix > *")].map((part) => part.className)).toEqual(["sh-same"]);
    expect(all).toContain(`${MARK}.`);
    const mixed = flat(row(publicOf("ONE_MODEL", MIXED)));
    expect(mixed).toContain("checked only by the same company's AI");
    expect(mixed).not.toMatch(/: (Mostly )?[Ss]ure/u);
  });
});
