// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvestigationReportsSchema, type CorrectedEndGame, type EndGame, type InvestigationReports } from "../../packages/contract/src/index.js";
import { reportVersionBody } from "../../tools/v4-mock-api/rewrite-seed.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { ADVICE, correctedGame, reasonsCorrectedGame } from "../support/end-game-corrected.js";
import { skipsALevel } from "../support/heading-order.js";
import { CATALOG, harness, resetHarness, seededAnswer, seededStory, settle, unmountMap } from "./v4-debate-harness.js";

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  /** The question's language the page's read carries (undefined: none). */
  language: undefined as string | undefined
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => {
  const base = (await import("./v4-debate-harness.js")).loadMock(await original());
  return {
    ...base,
    loadV4: async (id: string) => {
      const served = await base.loadV4(id);
      if (served.kind !== "SERVED") return served;
      return { ...served, ...(reports.language === undefined ? {} : { language: reports.language }) };
    },
    loadInvestigation: (runId: string) => reports.load(runId)
  };
});
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * The end game on the owner's report page: the thing the person asked for opens the report, whole (a report never folds), then what could
 * still change it, why this version with the report's own text, what was set aside, the paths, the story and the sources. A version whose
 * page the team corrected shows their plain lines and says so; one with no thing but the advice line shows today's report with the warning
 * above its answer; any other version is today's report. Each version is drawn by what it holds itself. Made-up words only.
 */
const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
const HEALTH = END_GAME_SCENES.find((scene) => scene.key === "FREE_HEALTH")!.endGame;
const HEBREW = END_GAME_SCENES.find((scene) => scene.key === "HEBREW")!.endGame;
type Holds = Readonly<{ end_game?: EndGame | CorrectedEndGame; advice_line?: true }>;

function versionOf(version: number, holds: Holds, at = "2026-12-20T18:40:00.000Z"): Record<string, unknown> {
  return { ...reportVersionBody({ version, closedAt: at, writtenAt: at }), ...holds };
}
function investigation(runId: string, ...versions: readonly Holds[]): InvestigationReports {
  return InvestigationReportsSchema.parse({
    investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: runId, state: "CLOSED", digs: 0, current: versions.length,
    versions: versions.map((holds, at) => versionOf(at + 1, holds))
  });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function mountReport(runId: string): Promise<HTMLDivElement> {
  const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />));
  await settle();
  return host;
}
/** The current version of a debate's report, as the owner's page draws it. */
async function report(...versions: readonly Holds[]): Promise<HTMLElement> {
  await unmountReport();
  const runId = crypto.randomUUID();
  reports.load = vi.fn(async () => investigation(runId, ...versions));
  return (await mountReport(runId)).querySelector<HTMLElement>("[data-report-version-body]")!;
}
async function unmountReport(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const rows = (within: ParentNode): HTMLElement[] => [...within.querySelectorAll<HTMLElement>("[data-end-game-row]")];
const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
/** React's own ids differ from one mount to the next; the run id is the test's. */
const still = (markup: string, runId: string): string => markup.replaceAll(runId, "RUN").replace(/«r[0-9a-z]+»|:r[0-9a-z]+:|_r_[0-9a-z]+_/gu, "ID");
/** The report's parts by name, in the order the page holds them. */
function sectionOrder(body: HTMLElement): string[] {
  const parts: [string, Element][] = [];
  const add = (name: string, element: Element | null) => { if (element !== null) parts.push([name, element]); };
  add("You asked for", body.querySelector("[data-end-game-asked]"));
  add("end game", body.querySelector("section[data-end-game]"));
  for (const heading of body.querySelectorAll("[data-end-game-details] h2")) add(flat(heading), heading);
  add("paths", body.querySelector("#rp-paths"));
  add("story", body.querySelector("#rp-story"));
  add("sources", body.querySelector("#rp-sources"));
  return parts.sort(([, a], [, b]) => (follows(a, b) ? -1 : 1)).map(([name]) => name);
}
const openItem = (body: HTMLElement, words: string): string =>
  flat([...body.querySelectorAll("[data-end-game-open]")].find((one) => flat(one).startsWith(words)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T09:00:00.000Z"));
  resetHarness();
  reports.language = undefined;
  reports.load = async () => null;
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await unmountReport();
  await unmountMap().catch(() => undefined);
  vi.useRealTimers();
});

describe("a report whose answer is the thing asked for", () => {
  it("opens with it, in the debate page's order, whole: no fold and no \"Show all\"", async () => {
    const body = await report({ end_game: RECIPE });
    expect(sectionOrder(body)).toEqual(["You asked for", "end game", "What could still change it", "Why this version", "Set aside, and why", "paths", "story", "sources"]);
    const card = body.querySelector("section[data-end-game]")!;
    expect(rows(card)).toHaveLength(31);
    expect([...body.querySelectorAll("button")].map(flat)).not.toContain("Show all");
    expect(card.querySelector("button")).toBeNull();
    // Under the question, in the cover, where the short answer stood.
    expect(card.closest(".rp-cov")).toBe(body.querySelector("section#rp-answer .rp-cov"));
    expect(follows(body.querySelector("#v4-report-title")!, body.querySelector("[data-end-game-asked]")!)).toBe(true);
    expect(flat(card.querySelector("h2"))).toBe(RECIPE.title);
    expect(card.textContent).not.toContain(ADVICE);
    // No report says that a dig of its reader wrote it.
    expect(flat(body)).not.toContain(CATALOG["v4.endGame.updatedAfterDig"]);
    expect(skipsALevel(body)).toBe(false);
  });

  it("the report's own text stands with \"Why this version\", its short answer with the story after the paths", async () => {
    const body = await report({ end_game: RECIPE });
    const why = [...body.querySelectorAll("[data-end-game-details] section")].find((one) => flat(one.querySelector("h2")) === "Why this version")!;
    const own = reportVersionBody({ version: 1, closedAt: "2026-12-20T18:40:00.000Z", writtenAt: "2026-12-20T18:40:00.000Z" }) as
      { answer: { segments: string[] }; story: { short_answer: string } };
    expect(flat(why)).toContain(RECIPE.reasons.why_this_version);
    expect(flat(why.querySelector("[data-report-answer-text]"))).toContain(own.answer.segments[0]);
    expect(body.querySelectorAll("[data-report-answer-text]")).toHaveLength(1);
    const story = body.querySelector("#rp-story")!;
    expect(flat(story.querySelector("h2"))).toBe(CATALOG["v4.report.fullStoryHeading"]);
    expect(flat(story)).toContain(own.story.short_answer);
    expect(flat(body.querySelector(".rp-cov"))).not.toContain(own.story.short_answer);
    expect(follows(story, body.querySelector("#rp-change")!)).toBe(true);
  });

  it("each open point keeps its label, also one the answer left out", async () => {
    const body = await report({ end_game: RECIPE });
    expect(openItem(body, "A starter gives a longer shelf life")).toContain("Settled in the debate, not in the answer");
    expect(openItem(body, "A glaze of almonds")).toContain("Found in the debate, not used in the answer");
    expect(openItem(body, "Whether a hand mixer")).toContain("Not checked in this debate");
  });

  it("the page's own list of parts names them, each with its place", async () => {
    const body = await report({ end_game: RECIPE });
    const links = [...body.ownerDocument.querySelectorAll<HTMLAnchorElement>("nav.rp-toc a")];
    expect(links.slice(0, 6).map(flat)).toEqual([CATALOG["v4.investigation.heading.answer"], "What could still change it", "Why this version", "Set aside, and why",
      CATALOG["v4.investigation.heading.paths"], CATALOG["v4.report.fullStoryHeading"]]);
    for (const link of links) expect(document.getElementById(link.getAttribute("href")!.slice(1)), link.href).not.toBeNull();
  });

  it("the list of parts names \"Set aside, and why\" also when only the long debate's line stands there, and not when nothing does", async () => {
    const asideLink = (body: HTMLElement): HTMLAnchorElement | undefined =>
      [...body.ownerDocument.querySelectorAll<HTMLAnchorElement>("nav.rp-toc a")].find((one) => flat(one) === "Set aside, and why");
    const long = asideLink(await report({ end_game: { ...RECIPE, set_aside: [], shortened: true } }));
    expect(long).toBeDefined();
    expect(flat(document.getElementById(long!.getAttribute("href")!.slice(1))!.querySelector("h2"))).toBe("Set aside, and why");
    expect(asideLink(await report({ end_game: { ...RECIPE, set_aside: [] } }))).toBeUndefined();
  });

  it("a question that could harm opens with the warning", async () => {
    const card = (await report({ end_game: HEALTH })).querySelector("section[data-end-game]")!;
    expect(flat(card.firstElementChild)).toBe(ADVICE);
    expect(flat(card)).toContain(CATALOG["v4.result.ownKnowledge"]);
  });

  it("Hebrew: every line in the debate's language, read right to left, `500 g` one left-to-right piece", async () => {
    reports.language = "he";
    const card = (await report({ end_game: HEBREW })).querySelector("section[data-end-game]")!;
    const lines = [...card.querySelectorAll("li.m4ResultLine")];
    expect(lines).toHaveLength(HEBREW.parts.flatMap((part) => part.lines).length);
    for (const line of lines) expect(line.getAttribute("dir")).toBe("rtl");
    expect(flat(lines[0])).toBe("500 g קמח");
    expect([...lines[0]!.querySelectorAll("bdi[dir=ltr]")].map((piece) => piece.textContent)).toEqual(["500 g"]);
    expect(lines[0]!.querySelector("[data-ai-generated]")!.getAttribute("lang")).toBe("he");
  });
});

describe("what stage 2 added, on a report", () => {
  const LONG_LINE = "This debate was very long, so the AI that wrote this answer did not read every argument and every quote from a web page. It did read everything the paths settled, and every objection made straight against an answer.";
  it("what a point would change, twelve things set aside whole with the long debate's line last, and no mark of anybody's dig", async () => {
    const lines = RECIPE.parts[0]!.lines.map((line, at) => (at === 0 ? { ...line, changed: true as const } : line));
    const body = await report({ end_game: { ...RECIPE, parts: [{ ...RECIPE.parts[0]!, lines }], shortened: true,
      open: [{ text: "Which flour", mark: "NOT_CHECKED", would_change: "The crumb would be richer." }, { text: "Which oven", mark: "STILL_OPEN", would_change: null }],
      set_aside: Array.from({ length: 12 }, (_, at) => ({ what: `Idea ${String(at + 1)}`, why: "It dries out.", reason: null })) } });
    expect(openItem(body, "Which flour")).toBe("Which flour Not checked in this debate The crumb would be richer.");
    expect(openItem(body, "Which oven")).toBe("Which oven still open");
    const aside = [...body.querySelectorAll("[data-end-game-details] section")].find((one) => flat(one.querySelector("h2")) === "Set aside, and why")!;
    expect(aside.querySelectorAll("li")).toHaveLength(12);
    expect(aside.querySelector("button")).toBeNull();
    expect(flat(aside.lastElementChild)).toBe(LONG_LINE);
    expect(flat(body)).not.toMatch(/changed after your dig|Updated after your dig/u);
    expect(flat(await report({ end_game: RECIPE }))).not.toContain(LONG_LINE);
  });
});

describe("a report of a public debate whose page the team corrected", () => {
  for (const harm of [true, false]) {
    it(`shows their plain lines and says so, nothing of the structure (harm ${String(harm)})`, async () => {
      const body = await report({ end_game: correctedGame(harm) });
      const card = body.querySelector("section[data-end-game]")!;
      expect(rows(card).map(flat)).toEqual(["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"]);
      expect(flat(card)).toContain("Corrected by our team");
      expect(flat(card).includes(ADVICE)).toBe(harm);
      expect(flat(body)).toContain("The lower heat is safer for the middle.");
      expect(body.querySelector("[data-end-game-asked], [data-end-game-mark], [data-end-game-open], [data-end-game-note]")).toBeNull();
      // The report has its own part "What is still open"; the thing's card and what stands under it say nothing of the kind.
      expect([...body.querySelectorAll("[data-end-game], .rp-endGame")].map(flat).join(" ")).not.toContain("still open");
      expect(flat(body)).not.toContain(CATALOG["v4.result.ownKnowledge"]);
      expect(card.querySelector("button")).toBeNull();
      // The team's words stand among the AI's: the card keeps its one badge, and every line of both texts is marked.
      expect(card.querySelectorAll(".aiBadge")).toHaveLength(1);
      const lines = [...rows(card), ...body.querySelectorAll("[data-end-game-details] > *")];
      expect(lines).toHaveLength(4);
      for (const line of lines) expect(line.getAttribute("data-ai-generated"), flat(line)).toBe("true");
      // The report's own text keeps its heading, then the paths and the story; no heading level is skipped.
      expect(flat(body.querySelector("[data-report-answer-text] h3"))).toBe(CATALOG["v4.report.answerHeading"]);
      expect(sectionOrder(body)).toEqual(["end game", "paths", "story", "sources"]);
      expect(skipsALevel(body)).toBe(false);
      // The report's own heading stands over the card, which has none: no second one, and nothing says "as it stands now" of a kept version.
      expect(card.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
      expect(flat(body)).not.toContain(CATALOG["v4.mainAnswer.title"]);
    });
  }

  it("only its reasons corrected: the thing as it was written, the shorter reasons", async () => {
    const body = await report({ end_game: reasonsCorrectedGame() });
    expect(rows(body).map(flat)).toContain("Butter: 180 g");
    expect(flat(body.querySelector("[data-end-game-details]"))).toBe("Shorter reasons.");
  });

  it("each version by what it holds: a private one whole, the public one after it as corrected", async () => {
    const body = await report({ end_game: RECIPE }, { end_game: correctedGame(false) });
    expect(flat(body)).toContain("Corrected by our team");
    expect(flat(body)).not.toContain(RECIPE.title);
    const first = [...document.querySelectorAll<HTMLElement>(".rp-vers button, .rp-vers a")].find((one) => flat(one).includes("Version 1"))!;
    await act(async () => { first.click(); });
    await settle();
    const earlier = document.querySelector<HTMLElement>("[data-report-version-body]")!;
    expect(rows(earlier)).toHaveLength(31);
    expect(flat(earlier)).not.toContain("Corrected by our team");
  });
});

describe("a report whose answer no AI could check", () => {
  const LINE = "No AI could check this answer.";
  it("says so over the thing, whole or as the team corrected it, and its cover says nothing of how sure it is; a checked one as before", async () => {
    const checked = await report({ end_game: RECIPE });
    expect(checked.querySelector("[data-answer-unchecked]")).toBeNull();
    expect(checked.querySelector(".rp-covFoot .howSure")).not.toBeNull();
    for (const game of [RECIPE, correctedGame(false)]) {
      const cover = (await report({ end_game: { ...game, unchecked: true } })).querySelector<HTMLElement>(".rp-cov")!;
      expect([...cover.querySelectorAll("section[data-end-game] [data-answer-unchecked]")].map(flat)).toEqual([LINE]);
      expect(cover.querySelector(".howSure, .key, .mix, [data-one-company-trust]")).toBeNull();
      expect(flat(cover)).not.toMatch(/\bSure\b/u);
    }
  });

  it("each version by its own mark: the older one keeps the line, the one written after a dig has none", async () => {
    const body = await report({ end_game: { ...RECIPE, unchecked: true } }, { end_game: RECIPE });
    expect(body.querySelector("[data-answer-unchecked]")).toBeNull();
    const first = [...document.querySelectorAll<HTMLElement>(".rp-vers button, .rp-vers a")].find((one) => flat(one).includes("Version 1"))!;
    await act(async () => { first.click(); });
    await settle();
    expect(flat(document.querySelector("[data-report-version-body] [data-answer-unchecked]"))).toBe(LINE);
  });

  it("before a report is written, the first answer says it too, in place of how sure it is", async () => {
    for (const unchecked of [false, true]) {
      await unmountReport();
      const runId = crypto.randomUUID();
      harness.answer = { ...seededAnswer(runId), end_game: { ...RECIPE, ...(unchecked ? { unchecked: true } : {}) } } as typeof harness.answer;
      harness.story = seededStory();
      const first = (await mountReport(runId)).querySelector("[data-report-first-answer]")!;
      expect(first.querySelector("[data-answer-unchecked]") !== null).toBe(unchecked);
      expect(first.querySelector("[data-report-confidence]") !== null).toBe(!unchecked);
    }
  });
});

describe("a report of a debate one company wrote", () => {
  const LINE = "Only the same company's AI checked this whole answer.";
  it("says over the thing that only that company checked it, and calls a point it leaves out agreed; neither once another company's AI checked anything", async () => {
    const { ReportVersion } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    type Version = Parameters<typeof ReportVersion>[0];
    const { paths: _paths, ...held } = investigation(crypto.randomUUID(), { end_game: RECIPE }).versions[0]!;
    const drawn = (extra: Partial<Version>): string => {
      const body = document.createElement("div");
      body.innerHTML = renderToStaticMarkup(<ReportVersion version={held as Version["version"]} isCurrent webNote={null} question="Q?" mapHref="/" locale="en"
        language={null} catalog={CATALOG} actions={null} after={null} {...extra} />);
      const marks = [...body.querySelectorAll("[data-end-game-mark]")].map(flat);
      const agreed = marks.includes("Agreed in the debate, not in the answer");
      expect(marks.includes("Settled in the debate, not in the answer")).toBe(!agreed);
      const lines = [...body.querySelectorAll("[data-same-company-answer]")].map(flat);
      expect(lines).toEqual(agreed ? [LINE] : []);
      return agreed ? "ONLY" : "NOT ONLY";
    };
    expect(drawn({ oneCompany: true })).toBe("ONLY");
    for (const otherChecked of ["SOME", "ANSWER"] as const) expect(drawn({ oneCompany: true, otherChecked }), otherChecked).toBe("NOT ONLY");
    // A debate of several companies whose main answer a dig of one company wrote again: that version's own check decides.
    expect(drawn({ answerOneCompany: true })).toBe("ONLY");
    expect(drawn({ answerOneCompany: true, answerOtherChecked: true })).toBe("NOT ONLY");
    expect(drawn({})).toBe("NOT ONLY");
  });
});

describe("a report with no such thing", () => {
  it("with the advice line: today's report and that one line, above its answer", async () => {
    const plain = await report({});
    const id = (host!.querySelector<HTMLAnchorElement>("[data-report-back]")!.getAttribute("href") ?? "").split("/").at(-1)!;
    expect(flat(plain)).not.toContain(ADVICE);
    expect(plain.querySelector("[data-end-game], [data-advice-line]")).toBeNull();
    const today = still(plain.innerHTML, id);
    const body = await report({ advice_line: true });
    const nextId = (host!.querySelector<HTMLAnchorElement>("[data-report-back]")!.getAttribute("href") ?? "").split("/").at(-1)!;
    const line = body.querySelector("[data-advice-line]")!;
    expect(flat(line)).toBe(ADVICE);
    expect(line.closest(".rp-cov")).not.toBeNull();
    expect(follows(line, body.querySelector(".rp-covH")!)).toBe(true);
    line.remove();
    expect(still(body.innerHTML, nextId)).toBe(today);
  });
});

describe("the report page before a report is written", () => {
  it("the first answer of a question that could harm carries the warning, however the read says it; another's none", async () => {
    for (const [holds, warned] of [[{ advice_line: true }, true], [{ end_game: HEALTH }, true], [{ end_game: RECIPE }, false], [{}, false]] as const) {
      await unmountReport();
      const runId = crypto.randomUUID();
      harness.answer = { ...seededAnswer(runId), ...holds } as typeof harness.answer;
      const node = await mountReport(runId);
      const first = node.querySelector("[data-report-first-answer]")!;
      expect(flat(first).includes(ADVICE), JSON.stringify(Object.keys(holds))).toBe(warned);
    }
  });
});
