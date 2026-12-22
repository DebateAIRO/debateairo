// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { DebateResultSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { V4PublicReportPage } from "../../apps/ui/components/v4/V4PublicReportPage.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import {
  publicReadsDebate, READS_ARGUED_FIRST, READS_ARGUED_POINT, READS_CONFIDENCE, READS_DIG_LINE, READS_RAW_POINT, READS_SHORT_ANSWER,
  READS_UPDATE_PARAGRAPHS, READS_UPDATE_SECOND, READS_WHOLE_SECOND
} from "../support/publicPageReadsFixture.js";

/*
 * The public debate page reads right, on a debate in the live site's shape (tests/support/publicPageReadsFixture.ts):
 *   - "How sure" beside the answer is the debate's own word and the storyteller's sentence, never "Mostly sure" from a count of points
 *     (and the owner's own answer card says the same word);
 *   - a path card a contribution rewrote shows no trust word from before the rewrite;
 *   - a report, on its own page, shows its short answer once on the cover and its whole answer in full under it;
 *   - the updated answer's first block is paragraphs of text, not a heading, and its section keeps one heading;
 *   - a still-argued point is written out once: "Where to dig from here" points to it with its first sentence;
 *   - a dig path's raw arguments are folded, unchanged, under its own line.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const V4 = v4English as Record<string, string>;
const PUBLIC = publicEnglish as Record<string, string>;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

/** The page as a publication review draws it (no lane: nothing to press). */
async function mount(debate: PublicDebate): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />
  ));
  return host;
}

/** How many times `needle` is in `text`. */
const times = (text: string, needle: string): number => text.split(needle).length - 1;
/** An element's text with every closed fold's body left out: what a reader sees before opening anything. */
function shown(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const body of [...copy.querySelectorAll(".fold:not(.open) > .foldB")]) body.remove();
  return copy.textContent ?? "";
}
/** A path's card on the map (the closed card). */
const mapCard = (page: HTMLElement, id: string): HTMLElement => page.querySelector<HTMLElement>(`[data-row="path:${id}"]`)!;
/** A path opened on the map: its side panel. */
async function pathPanel(page: HTMLElement, id: string): Promise<HTMLElement> {
  await act(async () => { mapCard(page, id).click(); });
  return page.querySelector<HTMLElement>("[data-public-panel='path']")!;
}

describe("how sure the answer is, beside the answer", () => {
  it("says the debate's own word with the storyteller's sentence, and no majority line", async () => {
    const page = await mount(publicReadsDebate());
    const side = page.querySelector(".mp-ansR")!;
    expect(side.querySelector("[data-public-how-sure]")!.textContent).toBe("How sure: Still argued.");
    expect(side.querySelector("[data-public-confidence]")!.textContent).toBe(READS_CONFIDENCE);
    expect(side.textContent).not.toContain("Mostly");
    // The bar and its key stay: the points' shares are still shown.
    expect(side.querySelector(".mix")).not.toBeNull();
    expect(side.querySelector(".key")).not.toBeNull();
  });

  it("without a word of its own, the storyteller's sentence still leads, not the count of the points", async () => {
    const page = await mount(publicReadsDebate({ branches: undefined }));
    const side = page.querySelector(".mp-ansR")!;
    expect(side.querySelector("[data-public-how-sure]")).toBeNull();
    expect(side.querySelector("[data-public-confidence]")!.textContent).toBe(READS_CONFIDENCE);
    expect(side.textContent).not.toContain("Mostly");
  });

  it("the owner's answer card says the same word over its bar", () => {
    const { map } = publicMapOf(publicReadsDebate());
    const markup = renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={() => undefined} catalog={V4} locale="en" />
    );
    const card = document.createElement("div");
    card.innerHTML = markup;
    expect(card.querySelector(".m4BarCounts")!.textContent).toBe("How sure: Still argued.");
    expect(card.textContent).not.toContain("Mostly");
  });
});

describe("a path card after a contribution rewrote its path", () => {
  it("shows the new line with no word from before the rewrite; the untouched path keeps its word", async () => {
    const page = await mount(publicReadsDebate());
    const b2 = await pathPanel(page, "b2");
    expect(b2.textContent).toContain("same signals can also come before a collapse");
    expect(mapCard(page, "b2").querySelector(".tw")).toBeNull();
    expect(mapCard(page, "b1").querySelector(".tw")!.textContent).toBe("Still argued");
  });
});

describe("a path's \"How sure\" follows one rule, closed and opened", () => {
  it("a path with its own word says that word inside too, never the count over its points", async () => {
    const page = await mount(publicReadsDebate());
    expect(mapCard(page, "b1").querySelector(".tw")!.textContent).toBe("Still argued");
    const b1 = await pathPanel(page, "b1");
    expect(b1.querySelector("[data-public-how-sure]")!.textContent).toBe("How sure: Still argued.");
    expect(b1.textContent).not.toContain("Mostly");
  });

  it("a path a dig rewrote says what the dig came to, in the story's fate words, and no word or bar sentence from before", async () => {
    const page = await mount(publicReadsDebate());
    expect(mapCard(page, "b2").querySelector(".tw")).toBeNull();
    const sure = (await pathPanel(page, "b2")).querySelector<HTMLElement>("[data-public-path-fate]")!.closest("section")!;
    expect(sure.querySelector("[data-public-how-sure]")).toBeNull();
    expect(sure.querySelector("[data-public-path-fate]")!.textContent).toBe(`How sure: ${PUBLIC["public.story.fate.partlyHeld"]}`);
    expect(sure.querySelector("[data-public-path-fate] .mix")).toBeNull();
    for (const key of ["v4.sure.SURE_FOR_CASE.all", "v4.sure.SURE_FOR_CASE.most", "v4.sure.argued.one", "v4.sure.argued.some"]) {
      if (V4[key] !== undefined) expect(sure.textContent).not.toContain(V4[key]);
    }
  });
});

/** The report's own page, for everyone (the debate's page offers it through its one report button). */
async function mountReport(debate: PublicDebate): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4PublicReportPage debate={debate} version={null} pdfOffered catalog={V4} publicCatalog={PUBLIC} storyLocale="en" locale="en" />
  ));
  return host;
}

describe("a report's answer, on the report's own page", () => {
  it("shows the short answer once on the cover, and the whole answer in full under it, open", async () => {
    const page = await mountReport(publicReadsDebate());
    const report = page.querySelector("[data-report-version-body][data-version='1']")!;
    expect(report.querySelector(".rp-covH")!.textContent).toBe(READS_SHORT_ANSWER);
    expect(times(report.querySelector(".rp-cov")!.textContent ?? "", READS_SHORT_ANSWER)).toBe(1);
    expect(shown(report.querySelector("[data-report-answer-text]")!)).toContain(READS_WHOLE_SECOND);
  });

  it("with no story, the whole answer stands in, in the open", async () => {
    const debate = publicReadsDebate();
    const page = await mountReport({ ...debate, reports: debate.reports!.map((report) => ({ ...report, story: null })) });
    const report = page.querySelector("[data-report-version-body][data-version='1']")!;
    expect(report.querySelector("[data-report-no-story]")!.textContent).toBe(V4["v4.investigation.noStory"]);
    expect(shown(report)).toContain(READS_WHOLE_SECOND);
  });
});

describe("the updated answer", () => {
  it("is paragraphs of text, not a heading; its section keeps one heading of its own", async () => {
    const page = await mount(publicReadsDebate());
    const update = page.querySelector("[data-public-answer] [data-answer-update]")!;
    const headings = [...update.querySelectorAll("h1, h2, h3, h4, h5, h6")];
    expect(headings.map((heading) => [heading.tagName, heading.textContent])).toEqual([["H2", V4["v4.mainAnswer.title"]]]);
    // V 2026-12-18: on a wide window these paragraphs are an index and a page, and the page sets a paragraph's first sentence a
    // second time, hidden from a screen reader. The words of each paragraph are the ones read out: once, and whole.
    const wordsOf = (paragraph: Element) => {
      const copy = paragraph.cloneNode(true) as Element;
      for (const drawnOnly of [...copy.querySelectorAll("[aria-hidden='true']")]) drawnOnly.remove();
      return (copy.textContent ?? "").replace(/\s+/gu, " ").trim();
    };
    expect([...update.querySelectorAll("p.lead")].map(wordsOf)).toEqual([...READS_UPDATE_PARAGRAPHS, READS_UPDATE_SECOND]);
    for (const heading of [...page.querySelectorAll("h1, h2, h3, h4, h5, h6")]) expect(heading.textContent).not.toContain(READS_UPDATE_PARAGRAPHS[0]);
  });
});

describe("a still-argued point", () => {
  it("is written out once under \"What we found\"; \"Where to dig from here\" points to it with its first sentence", async () => {
    const page = await mount(publicReadsDebate());
    const b1 = await pathPanel(page, "b1");
    expect(times(b1.textContent ?? "", READS_ARGUED_POINT)).toBe(1);
    expect(b1.querySelector("[data-public-found]")!.textContent).toContain(READS_ARGUED_POINT);
    expect(b1.querySelector("[data-public-open='p:n3'] [data-public-open-pointer]")!.textContent).toBe(READS_ARGUED_FIRST);
  });
});

describe("a dig path's raw arguments", () => {
  it("are folded, closed and word for word, under the dig path's own line, which stays in view", async () => {
    const page = await mount(publicReadsDebate());
    // The dig's own path hangs under b2 on the map; its panel holds its arguments.
    await act(async () => { page.querySelector<HTMLElement>("[data-row^='sub:'][data-row$='@path:b2']")!.click(); });
    const b2 = page.querySelector<HTMLElement>("[data-public-panel='sub']")!;
    const points = b2.querySelector("[data-public-dig-points]")!;
    expect(points.textContent).toBe(READS_RAW_POINT);
    const fold = points.closest(".fold")!;
    expect(fold.querySelector(".foldH")!.textContent).toBe("The AIs' arguments, word for word");
    expect(fold.querySelector(".foldH")!.getAttribute("aria-expanded")).toBe("false");
    expect(shown(b2)).toContain(READS_DIG_LINE);
    expect(shown(b2)).not.toContain("(S2-16)");
  });
});

// Intent first, part 3b: the thing the person asked for, open, directly under the question and above the answer; none without a result.
describe("the result on a public page", () => {
  const RESULT = DebateResultSchema.parse({
    parts: [{ heading: "A later start, step by step", lines: ["Spring: ask families and staff", "Autumn term: older pupils start at 9:30"] }],
    still_argued: ["Whether younger children should start later too."], not_argued: ["What the new bus times cost."], testing_changed: null,
    unargued_amount_lines: [], builds_on: [{ title: "Later school start times", site: "sleepstudy.example", link: null }], harm: false
  });
  /** The page's markup with React's own ids made alike, so two pages that differ only in a block compare equal around it. */
  const markupOf = (debate: PublicDebate): string => renderToStaticMarkup(
    <PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />
  ).replace(/«[^»]*»|:R[0-9a-zA-Z_]*:|:r[0-9a-zA-Z_]*:/gu, "ID");

  it("is drawn open above the answer card, its labels from the interface's words and the AI's lines marked in the debate's language", async () => {
    const page = await mount({ ...publicReadsDebate(), result: RESULT });
    const block = page.querySelector<HTMLElement>("[data-public-answer-first] > section.m4Result")!;
    expect(block).not.toBeNull();
    const answer = page.querySelector("[data-public-answer]")!;
    expect(block.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(page.querySelectorAll(".m4Result")).toHaveLength(1);
    expect(block.querySelector("h2")!.textContent).toBe(V4["v4.result.heading"]);
    expect(block.querySelector(".m4ResultFold")).toBeNull();
    expect(block.textContent).toContain("Spring: ask families and staff");
    expect(block.textContent).toContain("older pupils start at 9:30");
    // Final review C-M1: "Autumn term: older pupils start at 9:30" is an instruction, not "name: amount": one plain line, no amount column.
    const autumn = [...block.querySelectorAll<HTMLElement>("li.m4ResultLine")].find((one) => one.textContent?.includes("Autumn term"))!;
    expect(autumn.textContent).toBe("Autumn term: older pupils start at 9:30");
    expect(autumn.querySelector(".m4ResultAmount")).toBeNull();
    expect(block.querySelector(".m4ResultRow")).toBeNull();
    expect(block.textContent).toContain(V4["v4.result.stillArgued"]);
    const line = [...block.querySelectorAll<HTMLElement>("[data-ai-generated]")].find((one) => one.textContent?.includes("Spring: ask families"));
    expect(line?.getAttribute("lang")).toBe("en");
  });

  it("without a result the page is today's: no block, and the same markup as the page with one but for its block", () => {
    const without = markupOf(publicReadsDebate());
    expect(without).not.toContain("m4Result");
    const withResult = markupOf({ ...publicReadsDebate(), result: RESULT });
    const start = withResult.indexOf('<section class="m4Result"');
    const end = withResult.indexOf("</section>", start) + "</section>".length;
    expect(start).toBeGreaterThan(0);
    expect(withResult.slice(0, start) + withResult.slice(end)).toBe(without);
  });
});
