// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, MainAnswerVersion, PathRewrite, PublicDebate, RunProjection } from "../../packages/contract/src/index.js";
import { CATALOG, click, harness, mountMap, page, resetHarness, seededAnswer, unmountMap } from "./v4-debate-harness.js";

/*
 * What a dig one company's AIs wrote may say in a debate of several companies. The words follow the dig, not only the debate: nothing calls
 * its path settled, confirmed or holding, on the path's card and panel, the dig's own card and panel, "What your digs did", the owner's
 * notes on the public page and the public page itself, and they never contradict each other. Once such a dig rewrote the main answer that
 * stands, no line says that the answer holds, whichever dig it is about. Every other dig says what it said. Made-up texts.
 */

const dug = vi.hoisted(() => ({ runs: {} as Record<string, object>, answer: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<Record<string, unknown> & { contractClient: Record<string, unknown> }>();
  const answers: Record<string, unknown> = {
    readRun: async (runId: string) => ({ run_ref: runId, question_line: "q", state: "SETTLED", terminal_reason: null, hold_until: null, ...dug.runs[runId] }),
    readRunAnswer: async () => dug.answer,
    readOwnDigCheck: async () => ({ rounds: [{ verdict: "ALLOWED" }] })
  };
  return { ...real, contractClient: new Proxy(real.contractClient, { get: (target, key) => answers[String(key)] ?? Reflect.get(target, key) }) };
});
vi.mock("@/lib/v4/reportWriting", async (original) => ({ ...(await original()), loadRunPublished: async () => false }));
vi.mock("@/lib/v4/publicState", async (original) => ({ ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()), usePublicStage: () => null }));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

import publicWords from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { DigCardWords, digNote } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4PathRewrite, V4RewriteCardNote } from "../../apps/ui/components/v4/V4PathRewrite.js";
import { PublicDigCard, PublicOneCompanyContext } from "../../apps/ui/components/v4/V4PublicDig.js";
import { PathHowSure } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { digViewResult } from "../../apps/ui/lib/v4/digResult.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { digOutcome, openLeftCount } from "../../apps/ui/lib/v4/mapLooks.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { readOwnerPublicNotes } from "../../apps/ui/lib/v4/publicOwner.js";
import { newsHeadlineOf, pathResults, sinceLastLookedOf } from "../../apps/ui/lib/v4/readyMoment.js";
import { digCompaniesOf, withDigCompanies } from "../../apps/ui/lib/v4/sameCompanyDig.js";
import type { DigLink, DigView, V4Map, V4Path, V4Point } from "../../apps/ui/lib/v4/types.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

const UNCHANGED = "The dig didn't change this path.";
const HOLDS = "Confirmed: the answer holds";
/** Any word that would call the answer or a path sure (the heading "What this dig settled" aside). */
const SURE_OF_IT = /Confirmed|[Hh]olds|Settled(?! this)|Held up/u;
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const html = (element: ReactElement): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};

const PATH = "n-smr";
const DIG = "d5000000-0000-4000-8000-000000000005";
const noCounts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
const GREY = { word: null, mark: "SAME_COMPANY_AGREED" };
const rewriteOf = (over: object = {}): PathRewrite => ({ rewrite_id: "rw-1", dig_run_id: DIG, dig_level: 1, dig_finished_at: "2026-10-30T12:30:00.000Z", state: "READY",
  rewritten_at: "2026-10-30T12:33:00.000Z", changed: false, text: { line: "Small reactors: a made-up line.", summary: "A made-up summary.", fate: "HELD_UP" },
  what_changed: ["A made-up sentence."], fate_before: "HELD_UP", view: null, dig_paths: [], ...over }) as unknown as PathRewrite;
const SETTLED = { result: "SETTLED", basis: "SOURCES", settled: "A made-up thing." };
const answerOf = (runId: string, history: readonly PathRewrite[], main?: object): Answer => seededAnswer(runId, {
  path_rewrites: { paths: [{ position_ref: PATH, current: (history.at(-1) as unknown as { text: never }).text, history: [...history] }], changed_since: { count: 1, since_report_version: null } } as never,
  ...(main === undefined ? {} : { main_answer: main as never }) });
const version = (over: object = {}): MainAnswerVersion => ({ version: 1, updated_at: "2026-10-30T13:00:00.000Z", trigger: "PATH_REWRITE", position_ref: PATH,
  segments: [{ text: "A made-up main answer." }], ...over }) as unknown as MainAnswerVersion;
const point = (id: string, who: "SAME" | "OTHER"): V4Point => ({ id, text: `A made-up dig point ${id}.`, reasons: [], answeredBy: null, asOf: null, sources: [],
  ...(who === "SAME" ? { trust: null, mark: "SAME_COMPANY_AGREED", sameCompany: true, basis: null } : { trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" }) });
const digOf = (rewrite: PathRewrite | null, over: object = {}, places: readonly string[] = [`path:${PATH}`]): DigView => ({
  link: { parentRunId: "p", childRunId: DIG, openQuestionIds: places, questions: ["A dig."], mode: "quick", startedAt: null },
  state: "DONE", headline: null, counts: noCounts, rewrite, points: [], ...over }) as unknown as DigView;
const pathIn = (map: V4Map, id = PATH): V4Path => map.paths.find((path) => path.id === id)!;

describe("the owner's page of a debate of several companies, drawn whole", () => {
  beforeEach(() => { vi.useFakeTimers(); resetHarness(); dug.runs = {}; harness.runShare = { basisPoints: null, ownWorkBasisPoints: null, expected: null }; });
  afterEach(async () => { await unmountMap(); vi.useRealTimers(); });

  /** Every place that says this dig's result, with the path's panel open, then the dig's. */
  async function told(input: Readonly<{ digOne: boolean; who: "SAME" | "OTHER"; over?: object; answerOne?: boolean; width?: 800 | 1600;
    /** A path the person chose before Start, whose card is its own (V4PathCard). */
    chosen?: true }>) {
    const runId = crypto.randomUUID();
    const child = crypto.randomUUID();
    const rewrite = rewriteOf({ dig_run_id: child, ...input.over });
    const place = input.chosen === true ? "b1" : PATH;
    const answer = answerOf(runId, [rewrite], input.answerOne === true ? { current: version({ one_company: true }), history: [version({ one_company: true })] } : undefined);
    harness.answer = input.chosen !== true ? answer : { ...answer, branches: branchesFixture([branchFixture(1), branchFixture(2)]),
      path_rewrites: { ...answer.path_rewrites!, paths: answer.path_rewrites!.paths.map((path) => ({ ...path, position_ref: place })) } } as Answer;
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: child, places: [`path:${place}`], mode: "quick", created_at: "2026-10-30T12:10:00.000Z" }] } as never;
    harness.digView = (link: DigLink) => ({ ...digOf(rewrite, { points: [point("d1", input.who)], ...(input.digOne ? { oneCompany: true } : {}) }), link });
    await mountMap(input.width ?? 1600, runId);
    const card = page().querySelector<HTMLElement>(`[data-row="path:${place}"]`)!;
    expect(page().querySelector(".m4OutRow") !== null).toBe(input.width === 800);
    const said = { strip: flat(page().querySelector(".m4DigsDidList")), win: flat(page().querySelector(".m4DigsDidHolds")), pathCard: flat(card),
      digCard: flat(page().querySelector(".m4MapDig .m4MapNote, .m4OutDig .m4MapNote")), pathPanel: "", digRow: "", digPanel: "" };
    await click(card as HTMLButtonElement);
    said.pathPanel = flat(page().querySelector(".m4Rewrite"));
    said.digRow = flat(page().querySelector(".m4PanelRowBtn .state.done"));
    const digButton = page().querySelector<HTMLButtonElement>(".m4MapDig");
    if (digButton !== null) {
      await click(digButton);
      said.digPanel = flat(page().querySelector("[data-dig-gave-back], .m4RewriteResult"));
    }
    return said;
  }

  for (const who of ["SAME", "OTHER"] as const) {
    it(`a dig of one company that says "Settled", its points checked by ${who}: every place says the dig did not change the path`, async () => {
      const said = await told({ digOne: true, who, over: SETTLED });
      expect(said.win).toBe("");
      for (const place of ["strip", "pathCard", "digCard", "pathPanel", "digPanel"] as const) {
        expect(said[place], place).toContain(UNCHANGED);
        expect(said[place], place).not.toMatch(SURE_OF_IT);
      }
      expect(said.pathPanel).toContain("A made-up thing.");
    });

    it(`the same dig kept no result word, its points checked by ${who}: the same`, async () => {
      const said = await told({ digOne: true, who });
      for (const place of ["strip", "pathCard", "digCard", "pathPanel", "digPanel"] as const) {
        expect(said[place], place).toContain(UNCHANGED);
        expect(said[place], place).not.toMatch(SURE_OF_IT);
      }
    });
  }

  it("a dig of several companies: every word as before", async () => {
    const settled = await told({ digOne: false, who: "OTHER", over: SETTLED });
    expect([settled.pathCard, settled.digCard, settled.pathPanel, settled.digPanel].every((words) => words.includes("Settled"))).toBe(true);
    expect(settled.strip).toContain("Confirmed: “");
    await unmountMap();
    const plain = await told({ digOne: false, who: "OTHER" });
    expect(plain.win).toBe(`${HOLDS}.`);
    expect(plain.pathCard).toContain(HOLDS);
    expect(plain.digCard).toContain(HOLDS);
    expect(plain.digRow).toBe(HOLDS);
  });

  it("the indented list (a tablet's, and the phone's map) says the same as the tree", async () => {
    const said = await told({ digOne: true, who: "SAME", over: SETTLED, width: 800 });
    expect(said.pathCard).toContain(UNCHANGED);
    expect(said.pathCard).not.toMatch(SURE_OF_IT);
  });

  for (const width of [1600, 800] as const) {
    it(`a dig of one company rewrote the main answer: an earlier dig another company agreed with says no more that the answer holds (${String(width)} px)`, async () => {
      const said = await told({ digOne: false, who: "OTHER", answerOne: true, width });
      for (const words of Object.values(said)) expect(words).not.toContain("the answer holds");
      for (const place of ["pathCard", "digCard", "digRow"] as const) expect(said[place], place).toContain(UNCHANGED);
      // What is said of the path alone stays: another company agreed with that dig.
      expect(said.strip).toContain("Confirmed: “");
      expect(said.pathPanel).toContain("Confirmed: ");
    });

    it(`the same on the card of a path the person chose (${String(width)} px)`, async () => {
      expect((await told({ digOne: false, who: "OTHER", chosen: true, width })).pathCard).toContain(HOLDS);
      await unmountMap();
      const said = await told({ digOne: false, who: "OTHER", answerOne: true, chosen: true, width });
      expect(said.pathCard).toContain(UNCHANGED);
      expect(said.pathCard).not.toContain("the answer holds");
      await unmountMap();
      expect((await told({ digOne: true, who: "SAME", over: SETTLED, chosen: true, width })).pathCard).not.toMatch(SURE_OF_IT);
    });
  }
});

describe("a dig of a card that kept no result word, in its own panel", () => {
  beforeEach(() => { vi.useFakeTimers(); resetHarness(); dug.runs = {}; harness.runShare = { basisPoints: null, ownWorkBasisPoints: null, expected: null }; });
  afterEach(async () => { await unmountMap(); vi.useRealTimers(); });
  const panelSaid = async (answerOne: boolean): Promise<string> => {
    const runId = crypto.randomUUID();
    const one = version(answerOne ? { one_company: true } : {});
    harness.answer = seededAnswer(runId, { main_answer: { current: one, history: [one] } });
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: DIG, places: ["w"], mode: "quick", created_at: "2026-10-30T12:10:00.000Z" }] } as never;
    harness.digView = (link: DigLink) => ({ ...digOf(null, { points: [point("d1", "OTHER")] }), link });
    await mountMap(1600, runId);
    await click(page().querySelector<HTMLButtonElement>(".m4MapDig")!);
    return flat(page().querySelector(".m4PanelText.state"));
  };
  it("says that the answer holds, unless a dig of one company rewrote that answer", async () => {
    expect(await panelSaid(false)).toContain(HOLDS);
    await unmountMap();
    const said = await panelSaid(true);
    expect(said).not.toContain("holds");
    expect(said).toMatch(/done/iu);
  });
});

describe("before the page has read the dig, or when it cannot", () => {
  const own = pathIn(buildV4Map({ runId: "r", answer: answerOf("r", [rewriteOf()]), story: harness.story })).points[0]?.id ?? "";
  const mapOf = (over: object, resting: readonly object[]): V4Map => buildV4Map({ runId: "r", story: harness.story,
    answer: answerOf("r", [rewriteOf({ ...over, trust: resting, rests_on: resting.map((one) => (one as { node_id: string }).node_id) })]) });
  const cardOf = (map: V4Map): string => flat(html(<V4RewriteCardNote path={pathIn(map)} catalog={CATALOG} locale="en" digs={[]} answerOneCompany={false} />));

  it("the points its rewrite rests on say so, the path's own aside: another company's word on those is no word on the dig", () => {
    expect(own).not.toBe("");
    const resting = [{ node_id: own, word: "SURE" }, { node_id: "d1", ...GREY }];
    const settled = mapOf(SETTLED, resting);
    expect(pathIn(settled).result?.sameCompany).toBe(true);
    expect(cardOf(settled)).toBe(UNCHANGED);
    expect(pathResults(settled).map((one) => one.result)).toEqual(["UNCHANGED"]);
    const plain = mapOf({}, resting);
    expect(cardOf(plain)).toBe(UNCHANGED);
    expect(pathResults(plain).map((one) => one.result)).toEqual(["UNCHANGED"]);
    const news = [{ id: `dig:${DIG}`, kind: "CHANGED" as const, before: "REWRITING", now: "NO_CHANGE" }];
    expect(newsHeadlineOf(plain, news).kind).toBe("ONE_DONE");
    expect([...sinceLastLookedOf(plain, news).values()]).toEqual(["UNCHANGED"]);
  });

  it("a point of the dig another company agreed with: as before", () => {
    const resting = [{ node_id: own, word: "SURE" }, { node_id: "d1", ...GREY }, { node_id: "d2", word: "SURE" }];
    expect(pathIn(mapOf(SETTLED, resting)).result?.sameCompany).toBeUndefined();
    expect(cardOf(mapOf({}, resting))).toBe(HOLDS);
    expect(newsHeadlineOf(mapOf({}, resting), [{ id: `dig:${DIG}`, kind: "CHANGED", before: "REWRITING", now: "NO_CHANGE" }]).kind).toBe("HOLDS");
  });

  it("once read, the dig says it, whatever its rewrite rests on; a map its digs add nothing to stays the same map", () => {
    const grey = mapOf(SETTLED, [{ node_id: own, word: "SURE" }, { node_id: "d1", ...GREY }]);
    const read = withDigCompanies(grey, digCompaniesOf([digOf(null, { points: [point("d1", "SAME"), point("d2", "OTHER")] })]));
    expect(pathIn(read).result?.sameCompany).toBeUndefined();
    expect(pathIn(read).sameCompanyDigs).toBeUndefined();
    const sure = mapOf(SETTLED, [{ node_id: "d2", word: "SURE" }]);
    expect(withDigCompanies(sure, digCompaniesOf([digOf(null, { points: [point("d2", "OTHER")] })]))).toBe(sure);
    expect(withDigCompanies(sure, digCompaniesOf([digOf(null, { state: "RUNNING", oneCompany: true })]))).toBe(sure);
    expect(pathIn(withDigCompanies(sure, digCompaniesOf([digOf(null, { oneCompany: true })]))).result?.sameCompany).toBe(true);
  });
});

describe("the server's word that one company wrote the dig behind a rewrite", () => {
  /** A dig further down that changed nothing here: its rewrite rests on nothing the page can judge it by. */
  const deeper = (over: object = {}): PathRewrite => rewriteOf({ dig_level: 2, cause: "CHILD_PATH", ...over });
  const mapOf = (rewrite: PathRewrite): V4Map => buildV4Map({ runId: "r", story: harness.story, answer: answerOf("r", [rewrite]) });
  const cardOf = (map: V4Map, digs: readonly DigView[] = []): string =>
    flat(html(<V4RewriteCardNote path={pathIn(map)} catalog={CATALOG} locale="en" digs={digs} answerOneCompany={false} />));
  const several = digOf(null, { points: [point("d1", "OTHER")] });

  it("holds before the dig is read, and after a read that does not say so", () => {
    for (const over of [{}, SETTLED]) {
      const map = mapOf(deeper({ ...over, one_company: true }));
      for (const seen of [map, withDigCompanies(map, digCompaniesOf([several]))]) {
        expect(cardOf(seen, [several])).toBe(UNCHANGED);
        expect(pathIn(seen).sameCompanyDigs).toEqual([DIG]);
        expect(pathResults(seen).map((one) => one.result)).toEqual(["UNCHANGED"]);
      }
      expect(pathIn(map).result?.sameCompany).toBe(over === SETTLED ? true : undefined);
    }
  });

  it("without it, the same rewrite is told as before", () => {
    expect(pathResults(mapOf(deeper())).map((one) => one.result)).toEqual(["CONFIRMED"]);
    expect(cardOf(mapOf(deeper()), [several])).toBe(HOLDS);
    expect(pathIn(mapOf(deeper(SETTLED))).result).toEqual({ result: "SETTLED", basis: "SOURCES", settled: "A made-up thing.", stillOpen: null, unchanged: true });
  });

  it("the dig's own card says it too, and its open question still counts as looked into", () => {
    const own = (over: object) => digOf(rewriteOf({ ...SETTLED, ...over }), { points: [point("d1", "OTHER")] });
    expect(digOutcome(own({}))).toBe("CONFIRMED");
    expect(digOutcome(own({ one_company: true }))).toBe("UNCHANGED");
    expect(digViewResult(own({}))?.sameCompany).toBeUndefined();
    expect(digViewResult(own({ one_company: true }))?.sameCompany).toBe(true);
    expect(digCompaniesOf([digOf(rewriteOf({ one_company: true }), { points: undefined, counts: null })]).map((dig) => dig.sameCompany)).toEqual([true]);
    const map = buildV4Map({ runId: "r", answer: seededAnswer("r"), story: harness.story });
    const at = (over: object): number => openLeftCount(map, [{ ...own(over), link: { ...own(over).link, openQuestionIds: [map.open[0]!.id] } }]);
    expect(at({ one_company: true })).toBe(at({}));
  });

  it("a later dig of several companies says its own word", () => {
    const first = rewriteOf({ ...SETTLED, one_company: true, rewrite_id: "rw-0", dig_run_id: "d4" });
    const path = pathIn(buildV4Map({ runId: "r", story: harness.story, answer: answerOf("r", [first, rewriteOf(SETTLED)]) }));
    expect(path.sameCompanyDigs).toEqual(["d4"]);
    expect(path.result?.sameCompany).toBeUndefined();
  });
});

describe("a path dug twice: each dig's word follows its own dig", () => {
  const first = rewriteOf({ ...SETTLED, rewrite_id: "rw-0", dig_run_id: "d4", rewritten_at: "2026-10-29T12:33:00.000Z" });
  const earlier = (one: readonly string[]): string => {
    const map = withDigCompanies(buildV4Map({ runId: "r", answer: answerOf("r", [first, rewriteOf({ result: "NARROWED", basis: "SOURCES" })]), story: harness.story }),
      one.map((run) => ({ run, places: [], sameCompany: true })));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<V4PathRewrite path={pathIn(map)} digs={[]} linkLevel={null} catalog={CATALOG} locale="en" />));
    act(() => host.querySelector<HTMLButtonElement>(".m4RewriteEarlier button")!.click());
    const said = flat(host.querySelector("[data-earlier-dig-results]"));
    act(() => root.unmount());
    host.remove();
    return said;
  };
  it("the earlier dig's word is withheld when one company wrote that dig, and stands when it wrote only the newer one", () => {
    expect(earlier(["d4"])).toContain(UNCHANGED);
    expect(earlier(["d4"])).not.toMatch(SURE_OF_IT);
    expect(earlier([DIG])).toContain("Settled");
  });
});

describe("a dig of a card under the main question", () => {
  const withCard = (over: object): V4Map => {
    const history = [version({ trigger: "PATH_ADDED", position_ref: `added@${DIG}`, dig_result: { place: "w", ...SETTLED }, ...over })];
    return buildV4Map({ runId: "r", answer: seededAnswer("r", { main_answer: { current: history[0]!, history } }), story: harness.story });
  };
  const card = (map: V4Map, dig: DigView): string => flat(html(<DigCardWords dig={dig} digs={[dig]} map={map} catalog={CATALOG} readOnly={false} />));

  it("its version of the main answer says one company wrote it, or its own read does: its word is withheld", () => {
    const dig = digOf(null, { points: [point("d1", "OTHER")] }, ["w"]);
    expect(card(withCard({}), dig)).toContain("Settled");
    expect(digViewResult(dig, withCard({ one_company: true }), [dig])?.sameCompany).toBe(true);
    expect(card(withCard({ one_company: true }), dig)).not.toMatch(SURE_OF_IT);
    const own = digOf(null, { points: [point("d1", "OTHER")], oneCompany: true }, ["w"]);
    expect(card(withCard({}), own)).not.toMatch(SURE_OF_IT);
  });

  it("no result word: only that it is done, when one company wrote it or the main answer that stands", () => {
    const done = CATALOG["v4.rewrite.digCard.DONE"];
    const several = digOf(null, { points: [point("d1", "OTHER")] }, ["w"]);
    expect(digNote(several, CATALOG, "en")).toBe(HOLDS);
    expect(digNote(several, CATALOG, "en", false, true)).toBe(done);
    expect(digNote({ ...several, oneCompany: true }, CATALOG, "en")).toBe(done);
    // Said as a dig's state, never as a result's tag.
    const shape = (answerOne: boolean, dig: DigView) => html(<DigCardWords dig={dig} digs={[dig]} map={{ ...withCard({ dig_result: undefined }), ...(answerOne ? { answerOneCompany: true } : {}) }}
      catalog={CATALOG} readOnly={false} />).querySelector(".m4MapNote .tag") !== null;
    const onPath = digOf(rewriteOf(), { points: [point("d1", "OTHER")] });
    expect([shape(false, several), shape(true, several), shape(false, onPath), shape(true, onPath)]).toEqual([true, false, true, false]);
  });

  it("its open question counts as looked into, whoever wrote the dig", () => {
    const map = buildV4Map({ runId: "r", answer: seededAnswer("r"), story: harness.story });
    const open = map.open[0]!;
    const dig = digOf(null, { points: [point("d1", "OTHER")] }, [open.id]);
    expect(digOutcome({ ...dig, oneCompany: true })).toBe("UNCHANGED");
    expect(openLeftCount(map, [{ ...dig, oneCompany: true }])).toBe(openLeftCount(map, [dig]));
    expect(openLeftCount(map, [dig])).toBe(openLeftCount(map, []) - 1);
  });

  it("the path the public page added from it carries the dig's fact on the owner's map", () => {
    const map = buildV4Map({ runId: "r", answer: seededAnswer("r"), story: harness.story, publicChanges: { report_older: false,
      added_paths: [{ position_ref: "added:w", line: "A made-up added path.", summary: "A made-up summary.", fate: "HELD_UP", added_on: "2026-11-01", added_by: null, ...SETTLED }] } as never });
    const added = map.paths.find((path) => path.added !== undefined)!;
    expect(added.result?.sameCompany).toBeUndefined();
    const read = (over: object, places: readonly string[]) => withDigCompanies(map, digCompaniesOf([digOf(null, over, places)])).paths.find((path) => path.added !== undefined)!;
    expect(read({ oneCompany: true }, ["w"]).result?.sameCompany).toBe(true);
    expect(read({ oneCompany: true }, [`path:${added.id}`]).result?.sameCompany).toBe(true);
    expect(read({ oneCompany: true }, ["o:0"]).result?.sameCompany).toBeUndefined();
    expect(read({ points: [point("d1", "OTHER")] }, ["w"]).result?.sameCompany).toBeUndefined();
  });
});

describe("the public page of a debate of several companies", () => {
  const base = publicReadsDebate();
  const newest = base.contributions!.at(-1)!;
  const pageOf = (over: object): PublicDebate => ({ ...base, contributions: [...base.contributions!.slice(0, -1), { ...newest, own_rewrite: true, fate: "HELD_UP", ...over }] }) as PublicDebate;
  const sure = (debate: PublicDebate): string => {
    const { map, views } = publicMapOf(debate);
    const path = map.paths.find((one) => (one.positionRef ?? one.id) === newest.position_ref)!;
    return flat(html(<PathHowSure path={{ ...path, trust: null }} view={views.get(path.id)} words catalog={CATALOG} publicCatalog={publicWords as Record<string, string>} />));
  };

  it("a one-company contribution's \"Settled\" and \"Held up\" are not said; the words that claim nothing sure are", () => {
    expect(sure(pageOf({ ...SETTLED }))).toContain("Settled");
    expect(sure(pageOf({ ...SETTLED, one_company: true }))).toBe("");
    const bare = { result: undefined, basis: undefined, settled: undefined, still_open: undefined };
    expect(sure(pageOf(bare))).toContain("Held up");
    expect(sure(pageOf({ ...bare, one_company: true }))).toBe("");
    expect(sure(pageOf({ ...bare, one_company: true, fate: "PARTLY_HELD" }))).toContain("Partly held");
    expect(sure(pageOf({ ...SETTLED, result: "NARROWED", one_company: true }))).toContain("Narrowed");
  });

  it("the text a later contribution of several companies wrote says its own fate", () => {
    const one = { ...newest, own_rewrite: true, fate: "HELD_UP", result: undefined, basis: undefined, settled: undefined, still_open: undefined, one_company: true };
    const { one_company: _one, ...several } = one;
    expect(sure({ ...base, contributions: [one, several] } as PublicDebate)).toContain("Held up");
    expect(sure({ ...base, contributions: [several, one] } as PublicDebate)).toBe("");
  });

  it("the owner's notes there follow each dig's own run", async () => {
    const answer = answerOf("r", [rewriteOf()]);
    const notes = async (run: object) => (await readOwnerPublicNotes("r", {} as unknown as PublicDebate, { readLastVisit: async () => null, readRunAnswer: async () => answer,
      readStory: async () => harness.story!, readDigLinks: async () => ({ children: [{ child_run_id: DIG }] }) as never,
      readRun: async () => ({ state: "SETTLED", ...run }) as unknown as RunProjection })).map;
    expect(pathResults(await notes({})).map((one) => one.result)).toEqual(["CONFIRMED"]);
    expect(pathResults(await notes({ one_company: true })).map((one) => one.result)).toEqual(["UNCHANGED"]);
  });

  describe("the dig's own card there", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;
    afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); });
    const outcome = async (run: object, answerOne = false, addsPath?: string): Promise<string> => {
      const ref = "f1000000-0000-4000-8000-000000000001";
      dug.answer = { contribution: { public_ref: ref, state: "ON_THE_PAGE", rewrite: { line: "The same line.", summary: "s", fate: "HELD", what_changed: [] } } };
      dug.runs = { [DIG]: run };
      const dig = { childRunId: DIG, publicRef: ref, pathRef: "p1", digRef: null, startedAt: "2026-11-05T08:00:00.000Z", notJoined: false, before: "The same line.",
        first: "Mine.", firstIsAi: false, ...(addsPath === undefined ? {} : { addsPath }) };
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root!.render(
        <PublicOneCompanyContext.Provider value={answerOne}><PublicDigCard dig={dig} openHref="/debates/x" catalog={CATALOG} locale="en" /></PublicOneCompanyContext.Provider>));
      await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
      return flat(host.querySelector("[data-public-dig-outcome]"));
    };
    it("a dig of several companies: confirmed, as before", async () => { expect(await outcome({})).toBe(`${HOLDS}.`); });
    it("a dig of one company: the path did not change", async () => { expect(await outcome({ one_company: true })).toBe(UNCHANGED); });
    it("a dig of one company of a card: the answer did not change", async () => { expect(await outcome({ one_company: true }, false, "added:w")).toBe("This dig did not change the answer."); });
    it("the main answer that stands is one company's: the path did not change", async () => { expect(await outcome({}, true)).toBe(UNCHANGED); });
  });
});
