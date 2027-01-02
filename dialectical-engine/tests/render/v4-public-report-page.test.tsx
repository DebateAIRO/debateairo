// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type CorrectedEndGame, type EndGame, type PublicDebate, type PublicReportVersion, type RunTotals } from "../../packages/contract/src/index.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { ADVICE, correctedGame, reasonsCorrectedGame } from "../support/end-game-corrected.js";
import { skipsALevel } from "../support/heading-order.js";
import { companyHeadKey } from "../../apps/ui/lib/v4/oneCompany.js";

/*
 * The full report of a public debate, for everyone: the newest report in full (the owner's report document: its answer, what would change
 * it, how it went, what is still open, the paths, the sources), its writer only as a reference, the PDF for every visitor (or Print, with
 * the plain line, where the fonts cannot print the language), and the earlier reports listed on this page only, by date, each opening here.
 * A person's own view on a path is named in the third person, as the PDF prints it. The page's server read: as the debate's own public page.
 */
const mocks = vi.hoisted(() => ({ readPublicDebate: vi.fn(), session: null as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => name === "__Host-debateai-session" && mocks.session !== null ? { value: mocks.session } : undefined }),
  headers: async () => new Headers({ "user-agent": "vitest-render-browser", host: "dezbatere.example" })
}));
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: () => ({ readPublicDebate: mocks.readPublicDebate })
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const V4 = v4English as Record<string, string>;
const PUBLIC = publicEnglish as Record<string, string>;
const TOTALS: RunTotals = { ais: 4, calls: 60, searches: 3, pages: 9, digs: 1 };

const seeded = (): PublicDebate => PublicDebateSchema.parse(seedPublicDebates()[0]);
/** A second, newer report whose one path holds the person's own view, which helped, and a path dug later. */
function newer(first: PublicReportVersion): PublicReportVersion {
  return {
    ...first, report_version: 2, written_at: "2026-11-30T10:00:00.000Z", writer: null,
    answer: { segments: ["The newer whole answer."] },
    story: { ...first.story!, short_answer: "The newer short answer." },
    paths: [
      { line: "Better service first", summary: "Service brings riders.", fate: "HELD_UP", level: 0, path_id: "b1", trust: "SURE",
        own: { own_words: ["Buses that come often matter most."], view: { outcome: "HELPED", scope: "PATH", reason: "Studies agree." } } },
      { line: "Small towns too", summary: null, fate: "PARTLY_HELD", level: 1, dig: { picks: ["Small towns?"], own_words: [], view: null, changed: ["Towns covered."] } }
    ]
  };
}
const twoReports = (over: Partial<PublicDebate> = {}): PublicDebate => {
  const page = seeded();
  return { ...page, reports: [page.reports![0]!, newer(page.reports![0]!)], calls: { paths: [], totals: TOTALS }, ...over };
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  mocks.session = null;
  mocks.readPublicDebate.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(element); });
  return host;
}
async function page(debate: PublicDebate, version: number | null = null, pdfOffered = true): Promise<HTMLDivElement> {
  const { V4PublicReportPage } = await import("../../apps/ui/components/v4/V4PublicReportPage.js");
  return mount(<V4PublicReportPage debate={debate} version={version} pdfOffered={pdfOffered} catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />);
}
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
async function openShare(): Promise<string[]> {
  await act(async () => { host!.querySelector<HTMLButtonElement>("[data-report-share-button]")!.click(); });
  return [...host!.querySelectorAll<HTMLButtonElement>("[data-share]")].map((button) => button.getAttribute("data-share")!);
}
async function openMore(): Promise<string[]> {
  await act(async () => { host!.querySelector<HTMLButtonElement>("[data-report-more-button]")!.click(); });
  return [...host!.querySelectorAll<HTMLButtonElement>("[data-report-more] [data-share]")].map((button) => button.getAttribute("data-share")!);
}
const keys = () => [...host!.querySelectorAll<HTMLButtonElement>("[data-report-pdf]")];

describe("the newest report, in full, for everyone", () => {
  it("the owner's report document: the question, the version and its writer as a reference, the short answer, the whole answer, every part", async () => {
    const node = await page(twoReports());
    expect(node.querySelector("[data-public-report-page]")!.getAttribute("data-public-report-page")).toBe("NEWEST");
    expect(flat(node.querySelector("#v4-report-title"))).toBe(`${V4["v4.report.titlePrefix"]} ${seeded().question}`);
    expect(flat(node.querySelector("[data-report-version-line]"))).toBe("Version 2, written 30 November 2026");
    // The name went: "a contributor", never a name.
    expect(flat(node.querySelector("[data-public-report-writer]"))).toBe("Report written by a contributor");
    expect(flat(node.querySelector(".rp-covH"))).toBe("The newer short answer.");
    expect(flat(node.querySelector("[data-report-answer-text]"))).toContain("The newer whole answer.");
    for (const id of ["rp-change", "rp-went", "rp-open", "rp-paths", "rp-sources", "rp-checked"]) expect(node.querySelector(`#${id}`), id).not.toBeNull();
    // The totals line of now: only on the newest report.
    expect(node.querySelector(".rp-totals")).not.toBeNull();
    // The way back is to the debate's public page; a path card opens its map there.
    expect(node.querySelector("[data-report-back]")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}`);
    expect(node.querySelector("[data-report-path-line]")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}?view=map`);
    // AI text is marked, the question is not.
    expect(node.querySelector(".rp-covH")!.getAttribute("data-ai-generated")).toBe("true");
    expect(node.querySelector("#v4-report-title [data-ai-generated]")).toBeNull();
  });

  it("0259: a report whose story was served not checked says so right under its short answer, in our own words; a checked one says nothing", async () => {
    const page2 = twoReports();
    const marked = { ...page2, reports: [page2.reports![0]!, { ...page2.reports![1]!, story_not_checked: true as const }] };
    const node = await page(PublicDebateSchema.parse(marked));
    const line = node.querySelector("[data-report-story-not-checked]");
    expect(flat(line)).toBe(V4["v4.story.notChecked"]);
    expect(V4["v4.story.notChecked"]).toBe("A second AI could not check this summary.");
    // Under the short answer, and not marked as AI text.
    expect(line!.previousElementSibling).toBe(node.querySelector(".rp-covH"));
    expect(line!.getAttribute("data-ai-generated")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    const plain = await page(twoReports());
    expect(plain.querySelector("[data-report-story-not-checked]")).toBeNull();
  });

  it("a person's own view is named in the third person, as the PDF prints it; a dig that updated a path, by no one's \"your\"", async () => {
    const node = await page(twoReports());
    const view = node.querySelector("[data-report-view]")!;
    expect(flat(view.querySelector("h4"))).toBe(PUBLIC["public.report.investigation.ownView"]);
    expect(flat(view.querySelector("[data-report-verdict]"))).toBe(PUBLIC["public.report.investigation.viewHelped"]);
    expect(flat(view)).toContain(V4["v4.publicReport.asTheirs"]);
    expect(flat(node.querySelector(".rp-dugFold .foldH"))).toBe(V4["v4.publicReport.updatedByDig"]);
    const words = flat(node.querySelector("[data-public-report-page]"));
    for (const own of [V4["v4.view.heading"], V4["v4.view.asYours"], V4["v4.investigation.updatedByDig"], V4["v4.view.HELPED.PATH"]]) {
      expect(words).not.toContain(own);
    }
  });

  it("the cover offers the PDF to every visitor, made inside the page from the public address; Share says anyone can see it, More prints", async () => {
    const fetches: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      fetches.push(url);
      return new Response("%PDF-", { status: 200, headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="report.pdf"' } });
    }));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:report", revokeObjectURL: () => undefined }));
    await page(twoReports());
    // The link is the report's own page; the owner-only link is the owner's, never offered here.
    expect(await openShare()).toEqual(["copy"]);
    expect(flat(host!.querySelector("[data-report-who]"))).toContain(V4["v4.report.whoPublicNote"]);
    expect(await openMore()).toEqual(["print"]);
    expect(keys().map((key) => [key.getAttribute("aria-label"), key.closest(".rp-cov") !== null])).toEqual([["Download PDF", true], ["Download PDF", false]]);
    await act(async () => { keys()[0]!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(fetches).toEqual([`/public/debate/${PUBLIC_REF}/report/pdf`]);
  });

  it("a language the fonts cannot print yet: no PDF, the plain line, and Print", async () => {
    await page(twoReports(), null, false);
    expect(keys()).toHaveLength(0);
    expect(await openMore()).toEqual(["print"]);
    expect(host!.textContent).toContain(V4["v4.investigation.pdfUnavailable"]);
  });

  it("the newest report older than the debate says so; a current one says nothing more", async () => {
    let node = await page(twoReports({ report_older: true }));
    expect(flat(node.querySelector("[data-public-report-older]"))).toBe(V4["v4.public.report.older"]);
    await act(async () => root?.unmount());
    host?.remove();
    node = await page(twoReports());
    expect(node.querySelector("[data-public-report-older]")).toBeNull();
  });
});

describe("a report whose answer is the thing the person asked for", () => {
  const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
  type Holds = Readonly<{ end_game?: EndGame | CorrectedEndGame; advice_line?: true }>;
  const holding = (holds: Holds): PublicDebate => {
    const debate = twoReports();
    return PublicDebateSchema.parse({ ...debate, reports: [debate.reports![0]!, { ...debate.reports![1]!, ...holds }] });
  };
  const again = async (holds: Holds, version: number | null = null) => {
    await act(async () => root?.unmount());
    host?.remove();
    return page(holding(holds), version);
  };
  const rows = (node: ParentNode) => [...node.querySelectorAll("[data-end-game-row]")].map(flat);

  it("opens with it, whole, as the owner's report does: no \"Show all\", nothing about a dig of the reader's", async () => {
    const node = await again({ end_game: RECIPE });
    expect(rows(node)).toHaveLength(31);
    expect([...node.querySelectorAll("button")].map(flat)).not.toContain("Show all");
    expect(flat(node.querySelector("[data-end-game-asked]"))).toContain(RECIPE.asked_for);
    expect([...node.querySelectorAll("[data-end-game-details] h2")].map(flat)).toEqual(["What could still change it", "Why this version", "Set aside, and why"]);
    expect(flat(node)).not.toContain(V4["v4.endGame.updatedAfterDig"]);
    expect(node.querySelector("section[data-end-game]")!.closest(".rp-cov")).not.toBeNull();
    // The version before it is its own: an ordinary report.
    expect((await again({ end_game: RECIPE }, 1)).querySelector("[data-end-game]")).toBeNull();
  });

  for (const harm of [true, false]) {
    it(`corrected by the team: their plain lines and the line that says so, nothing of the structure (harm ${String(harm)})`, async () => {
      const node = await again({ end_game: correctedGame(harm) });
      expect(rows(node)).toEqual(["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"]);
      expect(flat(node)).toContain("Corrected by our team");
      expect(flat(node)).toContain("The lower heat is safer for the middle.");
      expect(flat(node).includes(ADVICE)).toBe(harm);
      // The report has its own part "What is still open"; the thing's card and what stands under it say nothing of the kind.
      expect([...node.querySelectorAll("[data-end-game], .rp-endGame")].map(flat).join(" ")).not.toContain("still open");
      expect(node.querySelector("[data-end-game-asked], [data-end-game-mark], [data-end-game-open]")).toBeNull();
      // The report's own heading stands over the card, which has none: no second one, and nothing says "as it stands now" of a kept version.
      expect(node.querySelector("section[data-end-game]")!.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
      expect(flat(node)).not.toContain(V4["v4.mainAnswer.title"]);
      // The report skips no heading level (the list of earlier reports stands beside it, before its h1, on every public report that has one).
      expect(skipsALevel(node.querySelector("article[data-public-report-page]")!)).toBe(false);
    });
  }

  it("only its reasons corrected: the thing as it was written, the shorter reasons", async () => {
    const node = await again({ end_game: reasonsCorrectedGame() });
    expect(rows(node)).toContain("Butter: 180 g");
    expect(flat(node)).toContain("Shorter reasons.");
  });

  it("the warning alone, over an ordinary answer; a report with neither says nothing", async () => {
    const node = await again({ advice_line: true });
    expect(flat(node.querySelector(".rp-cov [data-advice-line]"))).toBe(ADVICE);
    expect(node.querySelector("[data-end-game]")).toBeNull();
    expect(flat(await again({}))).not.toContain(ADVICE);
  });

  it("no AI could check it: said over the thing, or over the ordinary answer where the page may not serve it, and nothing of how sure it is", async () => {
    const { V4PublicReportPage } = await import("../../apps/ui/components/v4/V4PublicReportPage.js");
    // Its points carry their words, so a checked one's cover draws how sure it is.
    const paths = [{ line: "A made-up path.", summary: null, fate: "HELD_UP" as const, level: 0, path_id: "b1", trust: "SURE" as const,
      points: [{ text: "A made-up point.", trust: "SURE" as const, side: "for" as const, sources: [] }] }];
    const measured = (holds: Holds) => { const debate = holding(holds); return { ...debate, reports: debate.reports!.map((report) => ({ ...report, paths })) }; };
    const read = async (holds: Holds, unchecked: boolean): Promise<HTMLElement> => {
      const node = await again(holds);
      await act(async () => root!.render(<V4PublicReportPage debate={PublicDebateSchema.parse({ ...measured(holds), ...(unchecked ? { answer_unchecked: true } : {}) })}
        version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />));
      return node.querySelector<HTMLElement>(".rp-cov")!;
    };
    for (const holds of [{}, { advice_line: true }, { end_game: { ...RECIPE, unchecked: true } }] as readonly Holds[]) {
      const cover = await read(holds, true);
      expect([...cover.querySelectorAll("[data-answer-unchecked]")].map(flat)).toEqual(["No AI could check this answer."]);
      expect(cover.querySelector(".howSure, .key, .mix, [data-one-company-trust]")).toBeNull();
    }
    // One company's debate, its points checked by a second AI of that company: the cover says who took part. Where another company's AI checked
    // points of it, that would be untrue: no line.
    const alone = PublicDebateSchema.parse({ ...(sameCompanyBody("TWO_MODELS", holding({}), () => undefined) as PublicDebate), one_company: true, answer_unchecked: true });
    const joined = PublicDebateSchema.parse({ ...holding({}), one_company: true, other_company_checked: "SOME", answer_unchecked: true });
    const node = await again({});
    for (const [debate, line] of [[alone, V4[companyHeadKey("ONE", "HEAD_DONE", true)!]], [joined, null]] as const) {
      await act(async () => root!.render(<V4PublicReportPage debate={debate} version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />));
      expect([...node.querySelectorAll(".rp-cov [data-report-one-company]")].map(flat)).toEqual(line === null ? [] : [line]);
    }
    const checked = await read({}, false);
    expect(checked.querySelector("[data-answer-unchecked]")).toBeNull();
    expect(checked.querySelector(".howSure")).not.toBeNull();
  });

  // The page may be handed the debate again, read later: its report is drawn from that read, never from the first one.
  it("the same page handed a later read follows it: the thing, the ordinary answer with its warning, the team's lines", async () => {
    const node = await again({ end_game: RECIPE });
    const { V4PublicReportPage } = await import("../../apps/ui/components/v4/V4PublicReportPage.js");
    const read = (holds: Holds) => act(async () => root!.render(
      <V4PublicReportPage debate={holding(holds)} version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />
    ));
    expect(rows(node)).toHaveLength(31);
    await read({ advice_line: true });
    expect(node.querySelector("[data-end-game], [data-end-game-row], [data-end-game-details]")).toBeNull();
    expect(flat(node.querySelector(".rp-cov [data-advice-line]"))).toBe(ADVICE);
    await read({ end_game: RECIPE });
    expect(rows(node)).toHaveLength(31);
    expect(node.querySelector("[data-advice-line]")).toBeNull();
    await read({ end_game: correctedGame(false) });
    expect(rows(node)).toEqual(["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"]);
    expect(flat(node)).toContain("Corrected by our team");
    expect(flat(node)).not.toContain(RECIPE.title);
  });

  it("a report with neither is today's, mark for mark", async () => {
    const { V4PublicReportPage } = await import("../../apps/ui/components/v4/V4PublicReportPage.js");
    const markup = renderToStaticMarkup(<V4PublicReportPage debate={seeded()} version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />)
      .replace(/«[^»]*»|:R[0-9a-zA-Z_]*:|:r[0-9a-zA-Z_]*:|_R_[0-9a-zA-Z_]*_/gu, "ID");
    // TODAY: this page's digest from the code before the thing asked for was drawn on it.
    // 31 Dec 2026: the product's name on the page became DebateFirst (owner's order); nothing else moved.
    // 1 Jan 2027, the screen flicker check: the line that says "Making your PDF…" aloud carries the screen-reader class while it has
    // nothing to show (in the column's flow it opened a 12px gap under the buttons for the length of a press); nothing else moved.
    expect(createHash("sha256").update(markup, "utf8").digest("hex")).toBe("9b91026ade30ded151f1ebe7d76b60f458781350d9500a4805d058694ef3bcfe");
  });
});

describe("what the report says of its own limits, for every reader", () => {
  /** A Free debate: its paths made AI calls and no web call, its totals name no search, and its report lists no source. */
  const freeDebate = (report: Partial<PublicReportVersion> = {}): PublicDebate => {
    const debate = seeded();
    return { ...debate, reports: [{ ...debate.reports![0]!, sources: [], ...report }],
      calls: { paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 3, retries: 0 }] }], totals: { ...TOTALS, searches: 0, pages: 0 } },
      answer: { ...debate.answer, nodes: (debate.answer.nodes ?? []).map((node) => ({ ...node, sources: [] })) } } as PublicDebate;
  };

  it("a copy that kept a reservation says it under the answer; one that did not, or an earlier copy, says nothing of it", async () => {
    const debate = seeded();
    let node = await page({ ...debate, reports: [{ ...debate.reports![0]!, state: "READY_WITH_RESERVATION" }] });
    expect(flat(node.querySelector("[data-report-answer-text]"))).toContain(V4["v4.story.reservation"]);
    await act(async () => root?.unmount());
    host?.remove();
    node = await page(debate);
    expect(flat(node.querySelector("[data-report-answer-text]"))).not.toContain(V4["v4.story.reservation"]);
  });

  it("a debate that looked nothing up says so on the cover, and the legend uses Free's words; a debate that looked things up does not", async () => {
    for (const debate of [freeDebate(), freeDebate({ web_checked: false })]) {
      const node = await page(debate);
      expect(node.querySelector("[data-report-web]")).not.toBeNull();
      expect(flat(node.querySelector("#rp-checked"))).toContain(V4["v4.report.checkedWordsIntroFree"]);
      await act(async () => root?.unmount());
      host?.remove();
    }
    const node = await page(freeDebate({ web_checked: true }));
    expect(node.querySelector("[data-report-web]")).toBeNull();
    expect(flat(node.querySelector("#rp-checked"))).toContain(V4["v4.report.checkedWordsIntro"]);
  });
});

describe("a report served from the page's stored copy, which keeps neither its state nor its web flag", () => {
  /**
   * The page as the API serves it after the sweep stored this sealed report's copy (`publicReportCopyOf`), read back by `mergedPublicDebate`,
   * over a debate whose counts show no web call.
   */
  async function served(sealed: Readonly<Record<string, unknown>>,
    reportOutcomes?: readonly Readonly<{ report_version: number; outcome: "READY" | "READY_WITH_RESERVATION" }>[]): Promise<PublicDebate> {
    const { mergedPublicDebate, publicReportCopyOf } = await import("../../apps/api/src/public-tree.js");
    const { reports: _reports, ...snapshot } = seeded();
    const copy = publicReportCopyOf(sealed);
    expect(Object.keys(copy!)).not.toContain("state");
    expect(Object.keys(copy!)).not.toContain("web_checked");
    return mergedPublicDebate({ ...snapshot, calls: { paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 3, retries: 0 }] }], totals: { ...TOTALS, searches: 0, pages: 0 } },
      answer: { ...snapshot.answer, nodes: (snapshot.answer.nodes ?? []).map((node) => ({ ...node, sources: [] })) } } as PublicDebate, {
      updates: [], reports: [{ report_version: 1, recorded_at: "2026-11-30T10:00:00.000Z", requested_at: "2026-11-30T09:50:00.000Z", writer: null, content: copy as never }],
      open: (content) => content, ...(reportOutcomes === undefined ? {} : { reportOutcomes }) });
  }
  const sealedOf = (report: PublicReportVersion, sources: PublicReportVersion["sources"]) => ({ v: 1, answer: report.answer, story: report.story, sources,
    paths: report.paths ?? [], shortened: false, state: "READY_WITH_RESERVATION", web_checked: sources.length > 0 });

  it("a report that lists the pages it rests on reads as checked on the web; one that lists none says it was not", async () => {
    const report = seeded().reports![0]!;
    const checked = await served(sealedOf(report, report.sources));
    expect(checked.reports![0]!.web_checked).toBe(true);
    let node = await page(checked);
    expect(node.querySelector("[data-report-web]")).toBeNull();
    expect(flat(node.querySelector("#rp-checked"))).toContain(V4["v4.report.checkedWordsIntro"]);
    await act(async () => root?.unmount());
    host?.remove();
    const unchecked = await served(sealedOf(report, []));
    expect(unchecked.reports![0]!.web_checked).toBe(false);
    node = await page(unchecked);
    expect(node.querySelector("[data-report-web]")).not.toBeNull();
    expect(flat(node.querySelector("#rp-checked"))).toContain(V4["v4.report.checkedWordsIntroFree"]);
  });

  // Migration 0206: the outcome the runner recorded on the report's row is read beside the copy, so the page says the reservation the copy does not keep.
  it("with the report's recorded outcome, the page says the reservation under the answer; a READY outcome says nothing of it", async () => {
    const report = seeded().reports![0]!;
    const reserved = await served(sealedOf(report, report.sources), [{ report_version: 1, outcome: "READY_WITH_RESERVATION" }]);
    expect(reserved.reports![0]!.state).toBe("READY_WITH_RESERVATION");
    let node = await page(reserved);
    expect(flat(node.querySelector("[data-report-answer-text]"))).toContain(V4["v4.story.reservation"]);
    await act(async () => root?.unmount());
    host?.remove();
    const ready = await served(sealedOf(report, report.sources), [{ report_version: 1, outcome: "READY" }]);
    expect(ready.reports![0]!.state).toBe("READY");
    node = await page(ready);
    expect(flat(node.querySelector("[data-report-answer-text]"))).not.toContain(V4["v4.story.reservation"]);
  });

  it("without the outcome (an API that sends none, or a read that failed), the reservation the runner sealed is not in the copy, so the page says nothing of it", async () => {
    const report = seeded().reports![0]!;
    const debate = await served(sealedOf(report, report.sources));
    expect(debate.reports![0]).not.toHaveProperty("state");
    const node = await page(debate);
    expect(flat(node.querySelector("[data-report-answer-text]"))).not.toContain(V4["v4.story.reservation"]);
  });
});

describe("earlier reports: on this page only, by date, each opening here", () => {
  it("lists every report newest first, the one shown marked; the newest has the plain address", async () => {
    const node = await page(twoReports());
    const links = [...node.querySelectorAll<HTMLAnchorElement>("[data-public-report-versions] a")];
    expect(links.map((link) => [link.getAttribute("aria-label"), link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      ["Version 2 · 30 November 2026 (current)", `/public/debate/${PUBLIC_REF}/report`, "page"],
      ["Version 1 · 30 October 2026", `/public/debate/${PUBLIC_REF}/report?version=1`, null]
    ]);
    expect(flat(node.querySelector("#public-report-versions"))).toBe(V4["v4.publicReport.earlier"]);
  });

  it("an earlier report, opened here: says it is earlier with the way to the newest; no totals of now; no PDF, which is the newest report's (owner, 16 Dec 2026)", async () => {
    const fetches: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { fetches.push(url); return new Response("no", { status: 503 }); }));
    const node = await page(twoReports({ report_older: true }), 1);
    expect(node.querySelector("[data-public-report-page]")!.getAttribute("data-public-report-page")).toBe("EARLIER");
    expect(flat(node.querySelector("[data-public-report-earlier]"))).toBe(`${V4["v4.publicReport.earlierNote"]} ${V4["v4.publicReport.readNewest"]}`);
    expect(node.querySelector("[data-public-report-earlier] a")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}/report`);
    // The older-than-the-debate line is about the newest report only.
    expect(node.querySelector("[data-public-report-older]")).toBeNull();
    expect(node.querySelector(".rp-totals")).toBeNull();
    expect(flat(node.querySelector("[data-public-report-writer]"))).toBe("Report written by Quiet Heron");
    expect(keys()).toHaveLength(0);
    expect(node.querySelector("[data-report-take]")).toBeNull();
    expect(await openShare()).toEqual(["copy"]);
    expect(await openMore()).toEqual(["print"]);
    expect(fetches).toEqual([]);
  });

  it("a version the debate does not show: the newest, with a line that says so", async () => {
    const node = await page(twoReports(), 9);
    expect(flat(node.querySelector("[data-public-report-missing]"))).toBe(V4["v4.publicReport.versionMissing"]);
    expect(flat(node.querySelector(".rp-covH"))).toBe("The newer short answer.");
  });

  it("one report: no list at all", async () => {
    const node = await page(seeded());
    expect(node.querySelector("[data-public-report-versions]")).toBeNull();
    expect(node.querySelector("[data-public-report-versions-cover]")).toBeNull();
  });

  it("the screen flicker check (1 Jan 2027): the list is in the page the server sends in both places, and the sheet shows one by the screen's width", async () => {
    // A hook that asked the browser its width drew the list in the side column until the page's script ran: on a phone it stood above
    // the cover first, then moved under it, and the cover jumped 100px. The server's own page now holds it under the cover too.
    const { V4PublicReportPage } = await import("../../apps/ui/components/v4/V4PublicReportPage.js");
    const sent = document.createElement("div");
    sent.innerHTML = renderToStaticMarkup(<V4PublicReportPage debate={twoReports()} version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />);
    const side = sent.querySelector(".rp-aside .rp-versWide [data-public-report-versions]")!;
    const under = sent.querySelector(".rp-open > .rp-versPhone [data-public-report-versions-cover]")!;
    expect(sent.querySelector(".rp-cov")!.compareDocumentPosition(under) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rows = (list: Element) => [...list.querySelectorAll("a")].map((link) => [link.getAttribute("aria-label"), link.getAttribute("href"), link.getAttribute("aria-current")]);
    expect(rows(under)).toEqual(rows(side));
    expect(rows(under)).toHaveLength(2);
    // Two lists, one of them hidden at any width: each is named by its own heading.
    expect(under.getAttribute("aria-labelledby")).not.toBe(side.getAttribute("aria-labelledby"));
    expect(flat(sent.querySelector(`#${under.getAttribute("aria-labelledby")}`))).toBe(V4["v4.publicReport.earlier"]);
  });

  it("no report yet: says so, with the way back to the debate where one is written; no PDF", async () => {
    const { reports: _reports, ...none } = seeded();
    const node = await page(none);
    expect(flat(node.querySelector("[data-public-report-none]"))).toBe(V4["v4.publicReport.none"]);
    expect(node.querySelector("[data-report-share-button]")).not.toBeNull();
    expect(await openShare()).toEqual(["copy"]);
  });
});

describe("the report page's server read (/public/debate/{ref}/report)", () => {
  /** The page's own module graph; a failure is built from that graph's error class, so instanceof holds within it. */
  async function serverPage(id: string, version?: string, failure?: (contract: typeof import("@debateai/contract")) => unknown): Promise<ReactElement> {
    vi.resetModules();
    if (failure !== undefined) mocks.readPublicDebate.mockRejectedValue(failure(await import("@debateai/contract")));
    const { default: PublicReportPage } = await import("../../apps/ui/app/public/debate/[id]/report/page.js");
    return await PublicReportPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(version === undefined ? {} : { version }) }) as ReactElement;
  }

  it("a visitor with no session reads the newest report, the version from the address too", async () => {
    mocks.readPublicDebate.mockResolvedValue(twoReports());
    let html = renderToStaticMarkup(await serverPage(PUBLIC_REF));
    expect(mocks.readPublicDebate).toHaveBeenCalledWith(PUBLIC_REF);
    expect(html).toContain('data-public-report-page="NEWEST"');
    html = renderToStaticMarkup(await serverPage(PUBLIC_REF, "1"));
    expect(html).toContain('data-public-report-page="EARLIER"');
  });

  it("a debate hidden while it is reviewed says so, and shows nothing of it; one that does not exist is not found", async () => {
    const html = renderToStaticMarkup(await serverPage(PUBLIC_REF, undefined, ({ ContractHttpError }) => new ContractHttpError("NOT_FOUND", 410, "x", "DEBATE_UNDER_REVIEW")));
    expect(html).toContain('data-public-note="under-review"');
    expect(html).not.toContain(seeded().question);
    await expect(serverPage(PUBLIC_REF, undefined, ({ ContractHttpError }) => new ContractHttpError("NOT_FOUND", 404, "x", "DEBATE_NOT_FOUND")))
      .rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("search engines: the newest report at its plain address, with its canonical link; an earlier, unknown or missing report is kept out", async () => {
    const metadata = async (debate: PublicDebate | null, version?: string) => {
      vi.resetModules();
      if (debate === null) mocks.readPublicDebate.mockRejectedValue(new Error("down"));
      else mocks.readPublicDebate.mockResolvedValue(debate);
      const { generateMetadata } = await import("../../apps/ui/app/public/debate/[id]/report/page.js");
      return generateMetadata({ params: Promise.resolve({ id: PUBLIC_REF }), searchParams: Promise.resolve(version === undefined ? {} : { version }) });
    };
    const newest = await metadata(twoReports());
    expect(newest.alternates?.canonical).toBe(`/public/debate/${PUBLIC_REF}/report`);
    expect(String(newest.metadataBase)).toBe("https://dezbatere.example/");
    expect(newest.robots).toBeUndefined();
    const { reports: _reports, ...none } = seeded();
    for (const [debate, version] of [[twoReports(), "1"], [twoReports(), "9"], [twoReports(), "abc"], [none, undefined], [null, undefined]] as const) {
      const kept = await metadata(debate, version);
      expect(kept.robots, String(version)).toEqual({ index: false });
      expect(kept.alternates?.canonical).toBe(`/public/debate/${PUBLIC_REF}/report`);
    }
  });
});
