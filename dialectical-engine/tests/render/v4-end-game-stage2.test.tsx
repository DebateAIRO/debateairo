// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, EndGameSchema, PublicDebateSchema, RunProjectionSchema, type Answer, type EndGame, type PublicDebate } from "../../packages/contract/src/index.js";
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4EndGameCard, V4EndGameDetails } from "../../apps/ui/components/v4/V4EndGame.js";
import { v4EndGameOf } from "../../apps/ui/lib/v4/endGameModel.js";
import { PrivateCopyProvider, type PrivateCopyLane } from "../../apps/ui/lib/v4/privateCopy.js";
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import { createSeed, END_GAME_FAILED, END_GAME_SCENES, endGameAnswerOf, endGameFailedRunOf } from "../../tools/v4-mock-api/seed.js";
import { correctedGame } from "../support/end-game-corrected.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";
import { buttonNamed, CATALOG, click, harness, mountMap, page, resetHarness, seededAnswer, text, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * What stage 2 added to the end game on the pages (Task 37a): what an open point would change (L29's text, sent by the server), the mark on a
 * line the person's own dig changed (L31), a path's items with the disputed ones under "Still open" (L34), the line of a debate too long to
 * be read whole (L44), and the long "Set aside, and why" folded on the debate page alone. The markup without any of them is stage 1's,
 * letter for letter. Made-up words only.
 */
const L31 = "changed after your dig";
const L44 = "This debate was very long, so the AI that wrote this answer did not read every argument and every quote from a web page. It did read everything the paths settled, and every objection made straight against an answer.";
const RICHER = "The crumb would be richer.";
const PUBLIC = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/public.json"), "utf8")) as Record<string, string>;
const ROMANIAN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/ro/v4.json"), "utf8")) as Record<string, string>;
const seed = createSeed(storyFixtures);
type SceneKey = (typeof END_GAME_SCENES)[number]["key"];
const scene = (key: SceneKey) => END_GAME_SCENES.find((one) => one.key === key)!;
const RECIPE = scene("RECIPE").endGame;
/** The recipe with a line under its first open point, none under the others. */
const OPEN: EndGame["open"] = [
  { text: "Which flour rises best", mark: "STILL_OPEN", would_change: RICHER },
  { text: "Whether a hand mixer is enough", mark: "STILL_OPEN", would_change: null }
];
const gameOf = (over: Partial<EndGame>, base: EndGame = RECIPE): EndGame => EndGameSchema.parse({ ...base, ...over });
const asideOf = (count: number): EndGame["set_aside"] =>
  Array.from({ length: count }, (_, at) => ({ what: `Idea ${String(at + 1)}`, why: `Reason ${String(at + 1)}`, reason: null }));

const ITEMS = [
  { text: "Salt: 8 g", open: false, other: null },
  { text: "Butter: 180 g", open: true, other: "200 g" },
  { text: "Yeast: 7 g", open: true, other: null }
];
type Items = typeof ITEMS;
const withItems = <P extends { path_id: string }>(paths: readonly P[], id: string, items: Items): P[] =>
  paths.map((path) => (path.path_id === id ? { ...path, settled_items: items } : path));

const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const pathCard = (id: string, within: ParentNode = page()): HTMLElement => within.querySelector<HTMLElement>(`[data-path-card="${id}"]`)!;
const openItem = (words: string, within: ParentNode = page()): HTMLElement =>
  [...within.querySelectorAll<HTMLElement>("[data-end-game-open]")].find((one) => flat(one).startsWith(words))!;
const row = (name: string, within: ParentNode = page()): HTMLElement =>
  [...within.querySelectorAll<HTMLElement>("[data-end-game-row]")].find((one) => flat(one).startsWith(name))!;
/** The lines under a heading of a path's card or panel; null when the heading does not stand there. */
function underHeading(within: ParentNode, heading: string): string[] | null {
  const found = [...within.querySelectorAll("h3, p.b")].find((one) => flat(one) === heading);
  return found === undefined ? null : [...found.parentElement!.querySelectorAll(".m4PathSettledList li")].map(flat);
}
/** The part "Set aside, and why" of a page. */
const aside = (within: ParentNode = page()): HTMLElement =>
  [...within.querySelectorAll<HTMLElement>("[data-end-game-details] section")].find((one) => flat(one.querySelector("h2")) === "Set aside, and why")!;

async function ownPage(key: SceneKey, over: Partial<EndGame> = {}, change: (answer: Answer) => unknown = (answer) => answer): Promise<HTMLElement> {
  await unmountMap().catch(() => undefined);
  const runId = crypto.randomUUID();
  const answer = { ...endGameAnswerOf(seed, scene(key)), run_ref: runId } as Answer;
  harness.answer = AnswerSchema.parse(change({ ...answer, end_game: gameOf(over, answer.end_game) }));
  await mountMap(1600, runId);
  return page();
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function draw(node: ReactNode): Promise<HTMLDivElement> {
  await act(async () => root?.unmount());
  host?.remove();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}
const publicDebate = (over: Record<string, unknown>, items?: Items): PublicDebate => {
  const base = publicReadsDebate();
  const paths = base.branches!.paths.map((path, at) => (at === 0 ? { ...path, settled: "Zanzibar cloves\nQuince paste", ...(items === undefined ? {} : { settled_items: items }) } : path));
  return PublicDebateSchema.parse({ ...base, branches: { ...base.branches!, paths }, ...over });
};
const overview = (debate: PublicDebate): ReactNode =>
  <PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />;
const LANE: PrivateCopyLane = { publicRef: "pub", open: true, digs: [], homes: new Map(), ownRefs: new Set(), runOfDigRef: () => null, retry: async () => "RETRIED" as never, onStarted: () => undefined };
/** The public page, and the person's private copy of it, which draws the same component inside its own lane (PrivateCopyPageClient). */
const PUBLIC_VIEWS = {
  "the public page": (debate: PublicDebate) => draw(overview(debate)),
  "the private copy": (debate: PublicDebate) => draw(<PrivateCopyProvider value={LANE}>{overview(debate)}</PrivateCopyProvider>)
};

beforeEach(() => { vi.useFakeTimers(); resetHarness(); });
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await unmountMap().catch(() => undefined);
  vi.useRealTimers();
});

describe("what an open point would change", () => {
  it("stands under its mark on the debate page; a point the server sends none for ends at its mark", async () => {
    await ownPage("RECIPE", { open: OPEN });
    expect(flat(openItem("Which flour"))).toBe(`Which flour rises best still open ${RICHER}`);
    expect(openItem("Whether a hand mixer").textContent).toBe("Whether a hand mixer is enough still open");
    // The debate's text, marked as such; the way to dig stays on the map.
    const line = openItem("Which flour").querySelector("[data-end-game-would-change]")!;
    expect([line.getAttribute("data-ai-generated"), line.textContent]).toEqual(["true", RICHER]);
    expect(page().querySelectorAll("[data-end-game-would-change]")).toHaveLength(1);
    expect(page().querySelector("[data-end-game-details] section button")).toBeNull();
  });

  for (const [name, view] of Object.entries(PUBLIC_VIEWS)) {
    it(`and on ${name}`, async () => {
      const drawn = await view(publicDebate({ end_game: gameOf({ open: OPEN }) }));
      expect(flat(openItem("Which flour", drawn))).toBe(`Which flour rises best still open ${RICHER}`);
      expect(openItem("Whether a hand mixer", drawn).textContent).toBe("Whether a hand mixer is enough still open");
    });
  }

  it("the site adds nothing to the server's text but the approved mark: no score, threshold, judge or model, in English and Romanian; null is absent", () => {
    for (const catalog of [CATALOG, ROMANIAN]) {
      for (const mark of ["STILL_OPEN", "NOT_CHECKED", "SETTLED_LEFT_OUT", "FOUND_LEFT_OUT"] as const) {
        const drawn = (would: string | null): HTMLElement => {
          const template = document.createElement("div");
          const game = v4EndGameOf(gameOf({ open: [{ text: "Which flour", mark, would_change: would, dig: { ref: "N9", path_id: null } }] }), "en", catalog)!;
          template.innerHTML = renderToStaticMarkup(<V4EndGameDetails game={game} catalog={catalog} />);
          return openItem("Which flour", template);
        };
        const label = flat(drawn(null).querySelector("[data-end-game-mark]"));
        expect(label).not.toBe("");
        expect(drawn(RICHER).textContent).toBe(`Which flour ${label} ${RICHER}`);
        expect(drawn(null).textContent).toBe(`Which flour ${label}`);
        expect(drawn(null).querySelector("[data-end-game-would-change]")).toBeNull();
        expect(drawn(RICHER).outerHTML).not.toMatch(/\bN9\b|score|scor\b|threshold|prag\b|judge|judecător|model|[0-9]\s?%/iu);
      }
    }
  });

  it("two paths that disagree read in the page's direction, each half as the server set it apart", () => {
    const conflict = "\u2068הבצק — חמאה: 180 g\u2069 / \u2068האפייה — חמאה: 200 g\u2069";
    const game = v4EndGameOf(gameOf({ open: [{ text: conflict, mark: "NOT_CHECKED", would_change: "הפירור יהיה עשיר יותר." }] }, scene("HEBREW").endGame), "he", CATALOG)!;
    const template = document.createElement("div");
    template.innerHTML = renderToStaticMarkup(<V4EndGameDetails game={game} catalog={CATALOG} />);
    const texts = [...template.querySelectorAll<HTMLElement>("[data-end-game-open] p")];
    expect(texts.map((one) => [one.textContent, one.getAttribute("dir"), one.getAttribute("lang")])).toEqual([[conflict, "rtl", "he"], ["הפירור יהיה עשיר יותר.", "rtl", "he"]]);
  });
});

describe("the mark on a line a dig changed", () => {
  const CHANGED: EndGame["parts"] = [{ heading: null, lines: [
    { text: "Butter: 170 g", state: "SETTLED", other: null, why: null, unargued_amount: false, changed: true },
    { text: "Yeast: 7 g", state: "STILL_OPEN", other: "5 g", why: null, unargued_amount: false, changed: true },
    { text: "Salt: 8 g", state: "SETTLED", other: null, why: null, unargued_amount: false }] }];
  const dugBy = (who: "OWNER" | "VISITOR" | undefined) => (answer: Answer): unknown => {
    const { dug_by: _seeded, ...version } = answer.main_answer!.current!;
    return { ...answer, main_answer: { ...answer.main_answer!, current: { ...version, ...(who === undefined ? {} : { dug_by: who }) } } };
  };

  it("after the person's own dig: on the changed lines alone, after the mark of an open one, in the site's own direction", async () => {
    await ownPage("DUG", { parts: CHANGED }, dugBy("OWNER"));
    expect(flat(row("Butter"))).toBe(`Butter 170 g ${L31}`);
    expect(flat(row("Yeast"))).toBe(`Yeast 7 g still open: or 5 g ${L31}`);
    expect(flat(row("Salt"))).toBe("Salt 8 g");
    const mark = row("Butter").querySelector("[data-end-game-changed]")!;
    expect([mark.getAttribute("dir"), mark.getAttribute("data-ai-generated")]).toEqual(["ltr", null]);
    expect(text()).toContain("Updated after your dig");
  });

  it("the stand-in's own dug debate says it of the one line its dig changed", async () => {
    await ownPage("DUG");
    expect([...page().querySelectorAll("[data-end-game-changed]")].map((one) => flat(one.closest("[data-end-game-row]")))).toEqual([`Put up a shed with a code lock ${L31}`]);
  });

  it("after a visitor's dig, or one nobody is named for: neither that mark nor \"Updated after your dig\", even if a read still carried it", async () => {
    for (const who of ["VISITOR", undefined] as const) {
      await ownPage("DUG", { parts: CHANGED }, dugBy(who));
      expect(flat(row("Butter")), String(who)).toBe("Butter 170 g");
      expect(text(), String(who)).not.toMatch(/changed after your dig|Updated after your dig/u);
    }
  });

  it("never on the public page, on a private copy or on a report: none says that somebody dug", async () => {
    for (const [name, view] of Object.entries(PUBLIC_VIEWS)) {
      const drawn = await view(publicDebate({ end_game: gameOf({ parts: CHANGED }) }));
      expect(flat(row("Butter", drawn)), name).toBe("Butter 170 g");
      expect(drawn.querySelector("[data-end-game-changed]"), name).toBeNull();
      expect(flat(drawn), name).not.toMatch(/changed after your dig|Updated after your dig/u);
    }
    const game = v4EndGameOf(gameOf({ parts: CHANGED }), "en", CATALOG)!;
    expect(renderToStaticMarkup(<V4EndGameCard game={game} catalog={CATALOG} locale="en" howSure={null} folded={false} updatedAfterDig={false} whole />)).not.toContain(L31);
  });
});

describe("what a path settled, item by item", () => {
  const SETTLED = "What this part settled";
  const STILL = "Still open";
  const OPEN_LINES = ["Butter: 180 g / 200 g", "Yeast: 7 g"];
  const withPath = (id: string, items: Items) => (answer: Answer): unknown =>
    ({ ...answer, branches: { ...answer.branches!, paths: withItems(answer.branches!.paths, id, items) } });

  it("the debate page's card and panel: the settled ones, then the disputed ones under \"Still open\"", async () => {
    await ownPage("RECIPE", {}, withPath("b1", ITEMS));
    expect([underHeading(pathCard("b1"), SETTLED), underHeading(pathCard("b1"), STILL)]).toEqual([["Salt: 8 g"], OPEN_LINES]);
    expect(flat(pathCard("b1"))).not.toContain("180 g (200 g)");
    // The other side reads in its own direction, apart from the item's.
    expect(pathCard("b1").querySelector(".m4PathSettledList bdi")!.textContent).toBe("200 g");
    await click(pathCard("b1").querySelector<HTMLButtonElement>(".m4PathCardMain")!);
    const panel = page().querySelector(".m4Panel-path")!;
    expect([underHeading(panel, SETTLED), underHeading(panel, STILL)]).toEqual([["Salt: 8 g"], OPEN_LINES]);
  });

  it("a dug path too, whenever the server sends them; without them it stays as it was", async () => {
    const dug = scene("DUG").dug!.path_id;
    await ownPage("DUG", {}, withPath(dug, ITEMS));
    expect([underHeading(pathCard(dug), SETTLED), underHeading(pathCard(dug), STILL)]).toEqual([["Salt: 8 g"], OPEN_LINES]);
    await ownPage("DUG");
    expect(pathCard(dug).querySelector(".m4PathSettled")).toBeNull();
  });

  it("everything disputed: \"Still open\" alone; nothing settled: the sentence stage 1 shows, and on a dug path nothing", async () => {
    await ownPage("RECIPE", {}, withPath("b1", ITEMS.slice(1)));
    expect([underHeading(pathCard("b1"), SETTLED), underHeading(pathCard("b1"), STILL)]).toEqual([null, OPEN_LINES]);
    await ownPage("RECIPE", {}, (answer) => {
      const paths = withItems(answer.branches!.paths, "b1", []);
      return { ...answer, branches: { ...answer.branches!, paths: paths.map((path) => (path.path_id === "b1" ? { ...path, outcome: { ...path.outcome!, settled: "The arguing settled no amount." } } : path)) } };
    });
    expect([underHeading(pathCard("b1"), SETTLED), underHeading(pathCard("b1"), STILL)]).toEqual([["The arguing settled no amount."], null]);
    const dug = scene("DUG").dug!.path_id;
    await ownPage("DUG", {}, withPath(dug, []));
    expect(pathCard(dug).querySelector(".m4PathSettled")).toBeNull();
  });

  it("the paths of a debate whose answer could not be written", async () => {
    const run = endGameFailedRunOf();
    harness.run = RunProjectionSchema.parse({ ...run, branches: { ...run.branches, paths: withItems(run.branches.paths, run.branches.paths[0]!.path_id, ITEMS) } });
    await mountMap(1600, END_GAME_FAILED.runRef);
    const first = page().querySelector("[data-failed-paths] li")!;
    expect([underHeading(first, SETTLED), underHeading(first, STILL)]).toEqual([["Salt: 8 g"], OPEN_LINES]);
  });

  for (const [name, view] of Object.entries(PUBLIC_VIEWS)) {
    it(`the map's card and the panel on ${name}`, async () => {
      const debate = publicDebate({ end_game: RECIPE }, ITEMS);
      const id = debate.branches!.paths[0]!.path_id;
      const drawn = await view(debate);
      expect([underHeading(pathCard(id, drawn), SETTLED), underHeading(pathCard(id, drawn), STILL)]).toEqual([["Salt: 8 g"], OPEN_LINES]);
      await click(drawn.querySelector<HTMLElement>(`[data-row="path:${id}"]`)!);
      const panel = drawn.querySelector("[data-public-panel='path']")!;
      expect([underHeading(panel, SETTLED), underHeading(panel, STILL)]).toEqual([["Salt: 8 g"], OPEN_LINES]);
    });
  }

  it("without the items every place is stage 1's markup, letter for letter", async () => {
    const LIST = '<ul class="mp-pList m4PathSettledList"><li data-ai-generated="true" dir="auto" lang="en">Strong flour: 500 g</li><li data-ai-generated="true" dir="auto" lang="en">Water: 230 g</li><li data-ai-generated="true" dir="auto" lang="en">Sugar: 120 g</li></ul>';
    await ownPage("RECIPE");
    expect([...pathCard("b1").querySelectorAll(".m4PathSettled")].map((one) => one.outerHTML)).toEqual([`<div class="sm m4PathSettled"><p class="b">What this part settled</p>${LIST}</div>`]);
    await click(pathCard("b1").querySelector<HTMLButtonElement>(".m4PathCardMain")!);
    const list = page().querySelector(".m4Panel-path .m4PathSettledList")!;
    expect(list.outerHTML).toBe(LIST);
    expect(underHeading(page().querySelector(".m4Panel-path")!, STILL)).toBeNull();
    // A page the team corrected shows none of it, whatever its paths once settled.
    const corrected = await draw(overview(publicDebate({ end_game: correctedGame(true) })));
    expect(corrected.querySelector(".m4PathSettled, .m4PathSettledList, [data-path-decides], [data-end-game-would-change], [data-end-game-shortened]")).toBeNull();
    // An ordinary debate has no such lines at all.
    harness.answer = AnswerSchema.parse(seededAnswer("aaaa3131-3131-4131-8131-313131313131"));
    await unmountMap();
    await mountMap(1600, "aaaa3131-3131-4131-8131-313131313131");
    expect(page().querySelector(".m4PathSettled, [data-end-game-details]")).toBeNull();
  });
});

describe("a debate too long to be read whole", () => {
  const LONG = { shortened: true as const };
  it("the last line of \"Set aside, and why\", on the debate page, the public page and the private copy; never on any other debate", async () => {
    await ownPage("RECIPE", LONG);
    expect(flat(aside().lastElementChild)).toBe(L44);
    expect(aside().lastElementChild!.getAttribute("data-ai-generated")).toBeNull();
    for (const [name, view] of Object.entries(PUBLIC_VIEWS)) {
      expect(flat(aside(await view(publicDebate({ end_game: gameOf(LONG) }))).lastElementChild), name).toBe(L44);
      expect(flat(await view(publicDebate({ end_game: RECIPE }))), name).not.toContain(L44);
    }
    await ownPage("RECIPE");
    expect(text()).not.toContain(L44);
  });

  it("with nothing set aside the heading stands with that line alone", async () => {
    await ownPage("RECIPE", { ...LONG, set_aside: [] });
    expect([...aside().children].map(flat)).toEqual(["Set aside, and why", L44]);
  });
});

describe("a long \"Set aside, and why\"", () => {
  const items = (within?: ParentNode): HTMLElement[] => [...aside(within).querySelectorAll("li")];
  it("twelve on the debate page: ten, then \"Show all\", which hands focus to the first one it showed; the long debate's line stays last", async () => {
    await ownPage("RECIPE", { set_aside: asideOf(12), shortened: true });
    expect(items()).toHaveLength(10);
    const button = buttonNamed("Show all", aside());
    expect([button.getAttribute("type"), button.getAttribute("aria-expanded")]).toEqual(["button", "false"]);
    expect(aside().querySelector(`[id="${button.getAttribute("aria-controls")!}"]`)!.contains(items()[0]!)).toBe(true);
    expect(flat(aside().lastElementChild)).toBe(L44);
    await click(button);
    expect(items()).toHaveLength(12);
    expect(document.activeElement).toBe(items()[10]);
    expect(aside().querySelector("button")).toBeNull();
    expect(flat(aside().lastElementChild)).toBe(L44);
  });

  it("two buttons \"Show all\" on one page: each is described by the heading of its own part, so a screen reader tells them apart", async () => {
    await ownPage("RECIPE", { set_aside: asideOf(12) });
    const buttons = [...page().querySelectorAll("button")].filter((one) => flat(one) === "Show all");
    expect(buttons.map((one) => flat(document.getElementById(one.getAttribute("aria-describedby") ?? "")))).toEqual([RECIPE.title, "Set aside, and why"]);
  });

  it("ten are never folded; the public page prints twelve whole", async () => {
    await ownPage("RECIPE", { set_aside: asideOf(10) });
    expect([items().length, aside().querySelector("button")]).toEqual([10, null]);
    for (const view of Object.values(PUBLIC_VIEWS)) {
      const drawn = await view(publicDebate({ end_game: gameOf({ set_aside: asideOf(12) }) }));
      expect([items(drawn).length, aside(drawn).querySelector("button")]).toEqual([12, null]);
    }
  });
});
