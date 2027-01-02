// @vitest-environment jsdom

import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { PublicDebateSchema, type CorrectedEndGame, type EndGame, type PublicDebate } from "../../packages/contract/src/index.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { V4PublicReportPage } from "../../apps/ui/components/v4/V4PublicReportPage.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { ADVICE, correctedGame, reasonsCorrectedGame } from "../support/end-game-corrected.js";
import { skipsALevel } from "../support/heading-order.js";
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

// The thing the person asked for is the public page's answer; one the team corrected shows their plain lines; an ordinary answer to a
// question that could harm carries the warning; any other page is today's.
describe("the thing the person asked for, on a public page", () => {
  const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
  type Holds = Readonly<{ end_game?: EndGame | CorrectedEndGame; advice_line?: true }>;
  const debateWith = (holds: Holds, base: PublicDebate = publicReadsDebate()): PublicDebate => PublicDebateSchema.parse({ ...base, ...holds });
  const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
  const rows = (node: ParentNode): HTMLElement[] => [...node.querySelectorAll<HTMLElement>("[data-end-game-row]")];
  const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  /** The page's markup with React's own ids made alike. */
  const markupOf = (debate: PublicDebate): string => renderToStaticMarkup(
    <PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />
  ).replace(/«[^»]*»|:R[0-9a-zA-Z_]*:|:r[0-9a-zA-Z_]*:|_R_[0-9a-zA-Z_]*_/gu, "ID");

  it("a debate that judges, and any other with no such thing, is today's page, mark for mark", () => {
    // TODAY: these two pages' digests from the code before the thing asked for was drawn here. Taken again on 1 Jan 2027 (flicker check):
    // the server's drawing now holds the map's three drawings, and the stylesheet shows the one that fits the width; a path whose line is long carries its "Read it all" from there too,
    // and on a laptop names the window widths at which the line fits without it (V4PathLineFold).
    expect(createHash("sha256").update(markupOf(publicReadsDebate()), "utf8").digest("hex")).toBe("2312eafae0176c1132cd933d1a4797b030ce25a1099d9e563838fb2378de17d7");
    expect(createHash("sha256").update(markupOf(PublicDebateSchema.parse(seedPublicDebates()[0])), "utf8").digest("hex")).toBe("61a570c001fe83d5b9d35c5a30c82ff0404f0cdab49ae4154786cc72e1bdabd3");
  });

  it("takes the answer's place: what was asked for, the thing, what could change it, why, what was set aside, the map, the story", async () => {
    const page = await mount(debateWith({ end_game: RECIPE }));
    const answer = page.querySelector<HTMLElement>("[data-public-answer]")!;
    expect(page.querySelectorAll("[data-public-answer]")).toHaveLength(1);
    expect(skipsALevel(page, 1)).toBe(false);
    expect(answer.querySelector(".m4AnswerCard")).toBeNull();
    const card = answer.querySelector("section[data-end-game]")!;
    expect(flat(answer.querySelector("[data-end-game-asked]"))).toBe("You asked for: a complete recipe you can bake");
    expect(flat(card.querySelector("h2"))).toBe(RECIPE.title);
    expect([...answer.querySelectorAll("[data-end-game-details] h2")].map(flat)).toEqual(["What could still change it", "Why this version", "Set aside, and why"]);
    // How sure the answer is keeps its own word and sentence, in the card.
    expect(flat(card)).toContain(READS_CONFIDENCE);
    // The story of the debate comes after the map, closed until opened.
    const story = page.querySelector("[data-end-game-story]")!;
    expect(follows(page.querySelector("[data-path-card]")!, story)).toBe(true);
    expect(flat(story.querySelector(".foldH"))).toBe(V4["v4.report.fullStoryHeading"]);
    // No visitor's dig wrote it, and the page never folds its card.
    expect(flat(page)).not.toContain(V4["v4.endGame.updatedAfterDig"]);
    expect(card.querySelector(".m4ResultFold")).toBeNull();
    // A long one shows its first lines, and "Show all" opens the rest.
    expect(rows(page)).toHaveLength(15);
    await act(async () => { card.querySelector<HTMLButtonElement>(".m4EndGameAll")!.click(); });
    expect(rows(page)).toHaveLength(31);
  });

  it("one no AI could check says so and nothing of how sure it is, whole, corrected by the team, or not served at all; one company or several", async () => {
    const { main_answer_update: _update, ...once } = publicReadsDebate();
    const sure = { ...once, branches: { ...once.branches!, main_trust: "SURE" } } as PublicDebate;
    const holds = [{ end_game: { ...RECIPE, unchecked: true } }, { end_game: { ...correctedGame(false), unchecked: true } }, {}] as readonly Holds[];
    for (const [at, held] of holds.entries()) {
      for (const oneCompany of [false, true]) {
        const debate = PublicDebateSchema.parse({ ...debateWith(held, sure), answer_unchecked: true, ...(oneCompany ? { one_company: true } : {}) });
        const page = await mount(debate);
        const answer = page.querySelector<HTMLElement>("[data-public-answer]")!;
        const what = `${String(at)} ${String(oneCompany)}`;
        expect([...answer.querySelectorAll("[data-answer-unchecked]")].map(flat), what).toEqual(["No AI could check this answer."]);
        expect(answer.querySelector(".mix, .howSure, .key, [data-public-confidence], [data-one-company-trust]"), what).toBeNull();
        expect(flat(answer), what).not.toMatch(/\bSure\b|How sure/u);
        expect(flat(answer), what).not.toContain(READS_CONFIDENCE);
        await act(async () => root?.unmount());
        page.remove();
      }
    }
    const checked = await mount(debateWith({ end_game: RECIPE }, sure));
    expect(checked.querySelector("[data-answer-unchecked]")).toBeNull();
    expect(flat(checked.querySelector("section[data-end-game]"))).toContain("How sure: Sure.");
  });

  it("one only the same company checked says so over the thing, and calls what that company's AIs agreed on agreed, not settled", async () => {
    const debate = debateWith({ end_game: RECIPE });
    const page = await mount(PublicDebateSchema.parse({ ...debate, one_company: true }));
    const card = page.querySelector("section[data-end-game]")!;
    expect([...page.querySelectorAll("[data-same-company-answer]")].map(flat)).toEqual(["Only the same company's AI checked this whole answer."]);
    expect(card.contains(page.querySelector("[data-same-company-answer]"))).toBe(true);
    const marks = () => [...document.querySelectorAll("[data-end-game-mark]")].map(flat);
    if (RECIPE.open.some((one) => one.mark === "SETTLED_LEFT_OUT")) expect(marks()).toContain("Agreed in the debate, not in the answer");
    expect(marks()).not.toContain("Settled in the debate, not in the answer");
    await act(async () => root?.unmount());
    page.remove();
    // Our team's own words: nothing says that an AI checked them whole.
    const corrected = await mount(PublicDebateSchema.parse({ ...debateWith({ end_game: correctedGame(false) }), one_company: true }));
    expect(corrected.querySelector("[data-same-company-answer]")).toBeNull();
    await act(async () => root?.unmount());
    corrected.remove();
    // Another company's AI checked something in the debate, its answer or not: neither the line nor the word "agreed".
    for (const checked of ["SOME", "ANSWER"] as const) {
      const joined = await mount(PublicDebateSchema.parse({ ...debate, one_company: true, other_company_checked: checked }));
      expect(joined.querySelector("[data-same-company-answer]"), checked).toBeNull();
      expect(marks(), checked).not.toContain("Agreed in the debate, not in the answer");
      expect(joined.querySelectorAll("[data-one-company-trust]"), checked).toHaveLength(1);
      await act(async () => root?.unmount());
      joined.remove();
    }
    expect((await mount(debate)).querySelector("[data-same-company-answer]")).toBeNull();
  });

  // The site is not written in Pashto, so the page around the card, and the language it is told, are the reader's own.
  it("a debate in Pashto read by an English reader: the thing is marked ps and reads right to left, the page's own sentences left to right", async () => {
    const page = await mount(debateWith({ end_game: RECIPE }, { ...publicReadsDebate(), language: "ps" }));
    const card = page.querySelector<HTMLElement>("section[data-end-game]")!;
    expect(card.getAttribute("dir")).toBe("rtl");
    expect(rows(card).length).toBeGreaterThan(0);
    for (const row of rows(card)) expect(row.getAttribute("dir"), flat(row)).toBe("rtl");
    const texts = [...card.querySelectorAll("h2 [data-ai-generated], [data-end-game-row] [data-ai-generated], h3[data-ai-generated]"),
      ...page.querySelectorAll("[data-end-game-details] [data-ai-generated]")];
    expect(texts.length).toBeGreaterThan(rows(card).length);
    for (const text of texts) expect(text.getAttribute("lang"), flat(text)).toBe("ps");
    // The site's own words in the card: English, in the reader's direction, never marked as the debate's.
    const site = [...card.querySelectorAll(".m4EndGameBasis, .m4EndGameSite, [data-end-game-row] > [data-end-game-mark]")];
    expect(site.length).toBeGreaterThan(2);
    for (const words of site) expect([words.getAttribute("dir"), words.getAttribute("lang")], flat(words)).toEqual(["ltr", null]);
    // What stands under the card is the page's: its headings follow the page.
    for (const heading of page.querySelectorAll("[data-end-game-details] h2")) expect(heading.closest("[dir]"), flat(heading)).toBeNull();
  });

  it("Also raised in a debate in Pashto: its points are marked ps and laid out right to left, its heading stays the reader's", async () => {
    const base = publicReadsDebate();
    const raised = ["د کلیو ښوونځي هم مهم دي.", "NATO هم یاده شوه."];
    const also = async (language: string): Promise<HTMLElement> => (await mount({ ...base, language, map_view: { ...base.map_view!, also_raised: raised } }))
      .querySelector<HTMLElement>("section.alsoRaised")!;
    const pashto = await also("ps");
    const list = pashto.querySelector("ul")!;
    expect([list.getAttribute("lang"), list.getAttribute("dir"), list.getAttribute("data-ai-generated")]).toEqual(["ps", "rtl", "true"]);
    expect([...list.querySelectorAll("li p")].map((point) => point.textContent)).toEqual(raised);
    const heading = pashto.querySelector("h2")!.closest("[dir]")!;
    expect([heading.getAttribute("lang"), heading.getAttribute("dir")]).toEqual(["en", "ltr"]);
    await act(async () => root?.unmount());
    host?.remove();
    const unknown = (await also("und")).querySelector("ul")!;
    expect([unknown.getAttribute("lang"), unknown.getAttribute("dir")]).toEqual(["en", "ltr"]);
  });

  it("a debate whose language is not known, or could not be told, keeps the language the page is told", async () => {
    const { language: _language, ...unnamed } = publicReadsDebate();
    for (const base of [unnamed, { ...unnamed, language: "und" }]) {
      const page = await mount(debateWith({ end_game: RECIPE }, base));
      const card = page.querySelector<HTMLElement>("section[data-end-game]")!;
      expect(card.getAttribute("dir")).toBe("ltr");
      for (const text of card.querySelectorAll("[data-end-game-row] [data-ai-generated]")) expect(text.getAttribute("lang")).toBe("en");
      await act(async () => root?.unmount());
      host?.remove();
    }
  });

  it("after a contribution the first answer stays readable under it; the newest one is the thing itself, never read twice", async () => {
    const page = await mount(debateWith({ end_game: RECIPE }));
    const earlier = page.querySelector("[data-public-answer] .m4AnswerEarlier")!;
    expect(flat(earlier.querySelector(".foldH"))).toBe(V4["v4.mainAnswer.earlier"]);
    expect(flat(earlier)).toContain(publicReadsDebate().answer.summary_segments[0]!.text);
    expect(flat(page)).not.toContain(READS_UPDATE_SECOND);
  });

  /** The page's debate with what its first path settled for the thing, in words that stand nowhere else on it. */
  const SETTLED = ["Zanzibar cloves at dusk", "Quince paste rests nine days"];
  const settledDebate = (): PublicDebate => {
    const base = publicReadsDebate();
    return { ...base, branches: { ...base.branches!, paths: base.branches!.paths.map((path, at) => (at === 0 ? { ...path, settled: SETTLED.join("\n") } : path)) } } as PublicDebate;
  };

  // It has no title to be a heading, so it carries one only a screen reader finds, as an ordinary answer with no headline does.
  it("one the team corrected skips no heading level, with an earlier answer under it and with none", async () => {
    const { main_answer_update: _update, ...once } = publicReadsDebate();
    for (const [base, earlier] of [[publicReadsDebate(), 1], [once as PublicDebate, 0]] as const) {
      const page = await mount(debateWith({ end_game: correctedGame(false) }, base));
      expect(page.querySelectorAll(".m4AnswerEarlier h3")).toHaveLength(earlier);
      expect(skipsALevel(page, 1), `${String(earlier)} earlier`).toBe(false);
      expect([...page.querySelectorAll("section[data-end-game] h2")].map((heading) => [heading.className, flat(heading)])).toEqual([["sr", V4["v4.mainAnswer.title"]]]);
      await act(async () => root?.unmount());
      page.remove();
    }
  });

  for (const harm of [true, false]) {
    it(`one the team corrected: their plain lines, "Corrected by our team", never folded, nothing of the structure (harm ${String(harm)})`, async () => {
      const debate = debateWith({ end_game: correctedGame(harm) }, settledDebate());
      const page = await mount(debate);
      expect(rows(page).map(flat)).toEqual(["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"]);
      expect(flat(page)).toContain("Corrected by our team");
      expect(flat(page)).toContain("The lower heat is safer for the middle.");
      expect(flat(page).includes(ADVICE)).toBe(harm);
      const answer = page.querySelector("[data-public-answer]")!;
      expect(flat(answer)).not.toContain(V4["v4.result.ownKnowledge"]);
      expect(answer.querySelector("[data-end-game-asked], [data-end-game-mark], [data-end-game-open], .m4EndGameAll, .m4ResultFold")).toBeNull();
      // The team's words stand among the AI's: the card keeps its one badge, and every line of both texts is marked.
      expect(answer.querySelectorAll("section[data-end-game] .aiBadge")).toHaveLength(1);
      const lines = [...rows(page), ...answer.querySelectorAll("[data-end-game-details] > *")];
      expect(lines).toHaveLength(4);
      for (const line of lines) expect(line.getAttribute("data-ai-generated"), flat(line)).toBe("true");
      // The section still has a heading a screen reader finds, and no level is skipped under the page's own h1 (the debate's head, outside this).
      expect(page.querySelector("[data-public-answer-first] h2")).not.toBeNull();
      expect(skipsALevel(page, 1)).toBe(false);
      // What the paths decide and settled belongs to the thing as it was written, which staff's page does not show: nowhere on the whole page,
      // not on the path's card on the map, and not once that path is opened.
      const first = debate.branches!.paths[0]!.path_id;
      const nothingHeld = (part: Element, where: string) => {
        // The page's own help on the four trust words says "still open" of a word, on every public page; nothing else may.
        const beside = part.cloneNode(true) as Element;
        for (const help of beside.querySelectorAll(".pd-words")) help.remove();
        const text = flat(beside);
        for (const words of ["still open", V4["v4.paths.decides"]!, V4["v4.paths.partSettled"]!, ...SETTLED]) expect(text, `${where}: ${words}`).not.toContain(words);
        expect(beside.querySelector("[data-path-decides], .m4PathSettled, .m4PathSettledList"), where).toBeNull();
      };
      nothingHeld(page, "the page");
      nothingHeld(mapCard(page, first).closest("li")!, "the path's card");
      const panel = await pathPanel(page, first);
      expect(flat(panel.querySelector("h2, h3"))).not.toBe("");
      nothingHeld(panel, "the path's panel");
      nothingHeld(page, "the page with the path open");
    });
  }

  it("only its reasons corrected: the thing as it was written, the shorter reasons", async () => {
    const page = await mount(debateWith({ end_game: reasonsCorrectedGame() }));
    expect(rows(page).map(flat)).toContain("Butter: 180 g");
    expect(flat(page)).toContain("Shorter reasons.");
  });

  // An open page may be handed the debate again, read later: it draws what that read holds, never what the first one held.
  it("the same page handed a later read follows it: the thing, the ordinary answer with its warning, the team's lines, and back", async () => {
    const page = await mount(debateWith({ end_game: RECIPE }));
    const read = (debate: PublicDebate) => act(async () => root!.render(
      <PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />
    ));
    const whole = () => {
      expect(flat(page.querySelector("section[data-end-game] h2"))).toBe(RECIPE.title);
      expect(page.querySelectorAll("[data-end-game-details], [data-end-game-story]")).toHaveLength(2);
      expect(page.querySelector("[data-path-decides]")).not.toBeNull();
      expect(page.querySelector(".m4AnswerCard, [data-advice-line]")).toBeNull();
    };
    whole();
    await read(debateWith({ advice_line: true }));
    expect(page.querySelector("[data-end-game], [data-end-game-row], [data-end-game-details], [data-end-game-story], [data-path-decides]")).toBeNull();
    expect(flat(page.querySelector(".m4AnswerCard [data-advice-line]"))).toBe(ADVICE);
    await read(debateWith({ end_game: RECIPE }));
    whole();
    await read(debateWith({ end_game: correctedGame(false) }));
    expect(rows(page).map(flat)).toEqual(["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"]);
    expect(flat(page)).toContain("Corrected by our team");
    expect(flat(page)).not.toContain(RECIPE.title);
    expect(page.querySelector("[data-path-decides], [data-end-game-open], [data-end-game-asked]")).toBeNull();
    await read(debateWith({ end_game: RECIPE }));
    whole();
    expect(flat(page)).not.toContain("Corrected by our team");
  });

  it("the warning alone, over an ordinary answer: today's page and that one line", async () => {
    const plain = markupOf(debateWith({}));
    const warned = markupOf(debateWith({ advice_line: true }));
    expect(plain).not.toContain(ADVICE);
    const line = `<p class="m4ResultWarn" data-advice-line="">${ADVICE}</p>`;
    expect(warned.split(line)).toHaveLength(2);
    expect(warned.replace(line, "")).toBe(plain);
  });

  it("each path says what it decides and what it settled, on its card and in its panel, with no way to dig from a page anyone can read", async () => {
    const debate = debateWith({ end_game: RECIPE }, settledDebate());
    const first = debate.branches!.paths[0]!;
    const page = await mount(debate);
    const card = page.querySelector(`[data-path-card="${first.path_id}"]`)!;
    expect(flat(card.querySelector("[data-path-decides]"))).toBe(`Decides: ${first.question}`);
    expect([...card.querySelectorAll(".m4PathSettledList li")].map(flat)).toEqual(SETTLED);
    const panel = await pathPanel(page, first.path_id);
    expect([...panel.querySelectorAll("h3")].map(flat)).toEqual(expect.arrayContaining(["Decides:", "What this part settled"]));
    // An ordinary debate's paths say neither.
    expect(markupOf(debateWith({}, settledDebate()))).not.toContain("data-path-decides");
  });
});
