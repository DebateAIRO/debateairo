// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, InvestigationReportsSchema, type Answer, type AnswerStory, type PathRewrite, type PublicDebate } from "@debateai/contract";

/*
 * What a finished dig may say in a debate one company wrote. Nothing calls the answer or a path confirmed or holding there, also when
 * another company agreed with a point of the dig: the page says that the dig did not change the path. The dig's own result word ("Settled")
 * stands, whoever checked its points. In a debate of several companies every word is as before. And the report's sentence on who checked
 * the points follows the points. Made-up texts.
 */

const card = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  contractClient: { readRun: async () => ({ state: "SETTLED", hold_until: null }), readRunAnswer: async () => card.answer, readOwnDigCheck: async () => ({ rounds: [{ verdict: "ALLOWED" }] }) }
}));

import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import v4Romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { V4ChangesBar } from "../../apps/ui/components/v4/V4ChangesBar.js";
import { DigResultWord } from "../../apps/ui/components/v4/V4DigGaveBack.js";
import { DigCardWords, digNote } from "../../apps/ui/components/v4/V4MapTree.js";
import { V4PathRewrite, V4RewriteCardNote } from "../../apps/ui/components/v4/V4PathRewrite.js";
import { PublicDigCard, PublicOneCompanyContext } from "../../apps/ui/components/v4/V4PublicDig.js";
import { CheckedSection } from "../../apps/ui/components/v4/V4ReportClient.js";
import { createBrowserContractClient } from "../../apps/ui/lib/contractClient.js";
import { createServerContractClient } from "../../apps/ui/lib/serverApi.js";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import { newestRewriteResult } from "../../apps/ui/lib/v4/digResult.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { pathSureOf } from "../../apps/ui/lib/v4/publicMap.js";
import { readOwnerPublicNotes } from "../../apps/ui/lib/v4/publicOwner.js";
import { newsHeadlineOf, pathResults } from "../../apps/ui/lib/v4/readyMoment.js";
import type { DigView, V4Map, V4Path, V4Point } from "../../apps/ui/lib/v4/types.js";
import { createSeed } from "../../tools/v4-mock-api/seed.js";
import { DIG_RUNS, PATH_REWRITES } from "../../tools/v4-mock-api/rewrite-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CATALOG = v4 as Record<string, string>;
const UNCHANGED = "The dig didn't change this path.";
/** Any word that would call the answer or a path sure; a dig's own "Settled" is not one. */
const SURE_OF_IT = /Confirmed|[Hh]olds|How sure: (?:Mostly )?[Ss]ure/u;
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const html = (element: React.ReactElement): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};

const seed = createSeed(fixture);
const ANSWER = "aaaa1111-1111-4111-8111-111111111111";
const story = seed.story(ANSWER, "READY", "2026-10-27T15:41:00.000Z") as AnswerStory;
const answer = AnswerSchema.parse({ ...(seed.answer({ answerId: ANSWER, runRef: DIG_RUNS.root, question: "Nuclear or renewables?", askedAt: "2026-10-27T15:12:00.000Z",
  servedAt: "2026-10-27T15:40:00.000Z", web: "PAID" }) as Answer), path_rewrites: PATH_REWRITES[DIG_RUNS.root]! });
const mapOf = (oneCompany: boolean): V4Map => buildV4Map({ runId: DIG_RUNS.root, answer, story, ...(oneCompany ? { oneCompany: true } : {}) });
/** The map with only the path whose dig changed nothing. */
const onlyUnchanged = (oneCompany: boolean): V4Map => ({ ...mapOf(oneCompany), paths: mapOf(oneCompany).paths.filter((path) => path.id === "n-smr") });

type Who = "SAME" | "OTHER" | "BOTH";
const dig1 = (id: string, who: "SAME" | "OTHER"): V4Point => ({ id, text: `A made-up dig point ${id}.`, reasons: [], answeredBy: null, asOf: null, sources: [],
  ...(who === "SAME" ? { trust: null, mark: "SAME_COMPANY_AGREED", sameCompany: true, basis: null } : { trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" }) });
const pointsOf = (who: Who): readonly V4Point[] => who === "BOTH" ? [dig1("d1", "SAME"), dig1("d2", "OTHER")] : [dig1("d1", who)];
const rewriteOf = (over: object = {}): PathRewrite => ({ rewrite_id: "rw-1", dig_run_id: "dig-1", dig_level: 1, dig_finished_at: "2026-11-01T10:00:00.000Z", state: "READY",
  rewritten_at: "2026-11-01T10:05:00.000Z", changed: false, text: { line: "A made-up path.", summary: "A made-up summary.", fate: "HELD_UP" },
  what_changed: ["A made-up sentence."], fate_before: "HELD_UP", view: null, dig_paths: [], ...over }) as unknown as PathRewrite;
const pathOf = (oneCompany: boolean, rewrite: PathRewrite): V4Path => {
  const result = newestRewriteResult([rewrite]);
  return { id: "n-mix", fate: "HELD_UP", line: "A made-up path.", points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, unchecked: 0, open: [],
    ...(oneCompany ? { oneCompany: true } : {}), ...(result === null ? {} : { result }),
    rewrites: { original: { line: "A made-up path.", fate: "HELD_UP" }, changedBelow: false, history: [rewrite] } } as unknown as V4Path;
};
const digOf = (points: readonly V4Point[], rewrite: PathRewrite | null, places: readonly string[] = []): DigView => ({
  link: { parentRunId: "p", childRunId: "dig-1", openQuestionIds: places, questions: ["A dig."], mode: "quick", startedAt: null },
  state: "DONE", headline: null, counts: null, rewrite, points } as unknown as DigView);
/** The three places a path's dig is told: its panel, its card on the map, and the dig's own card. */
function told(oneCompany: boolean, who: Who, over: object = {}): Readonly<Record<"panel" | "pathCard" | "digCard", string>> {
  const rewrite = rewriteOf(over);
  const path = pathOf(oneCompany, rewrite);
  const dig = digOf(pointsOf(who), rewrite);
  const map = { ...mapOf(oneCompany), paths: [path] };
  return {
    panel: flat(html(<V4PathRewrite path={path} digs={[dig]} linkLevel={null} catalog={CATALOG} locale="en" />)),
    pathCard: flat(html(<V4RewriteCardNote path={path} digs={[dig]} catalog={CATALOG} locale="en" />)),
    digCard: flat(html(<DigCardWords dig={dig} digs={[dig]} map={map} catalog={CATALOG} readOnly={false} />))
  };
}

describe("a dig that changed nothing, on its path's panel and cards", () => {
  for (const who of ["SAME", "BOTH", "OTHER"] as const) {
    it(`one company wrote the debate, the dig's points checked by ${who}: only that the path did not change`, () => {
      const said = told(true, who);
      expect(said.pathCard).toBe(UNCHANGED);
      for (const [place, words] of Object.entries(said)) {
        expect(words, place).toContain(UNCHANGED);
        expect(words, place).not.toMatch(SURE_OF_IT);
      }
    });
  }

  it("several companies: confirmed when another company agreed, as before", () => {
    for (const who of ["BOTH", "OTHER"] as const) {
      const said = told(false, who);
      expect(said.pathCard).toBe("Confirmed: the answer holds");
      expect(said.panel).toContain("Confirmed: this path holds.");
      expect(said.digCard).toContain("Confirmed: the answer holds");
    }
    expect(told(false, "SAME").pathCard).toBe(UNCHANGED);
  });

  it("a dig of a card under the main question rewrites no path: it is done, and no path is named", () => {
    const dig = digOf(pointsOf("OTHER"), null, ["w"]);
    expect(digNote(dig, CATALOG, "en", true)).toBe(CATALOG["v4.rewrite.digCard.DONE"]);
    expect(digNote(dig, CATALOG, "en", false)).toBe("Confirmed: the answer holds");
  });
});

describe("the result word of a dig that kept it", () => {
  it("\"Settled\" and \"Settled by reasoning\" stand in a debate one company wrote, whoever checked the points; nothing else there calls the path sure", () => {
    for (const [basis, word] of [["SOURCES", "Settled"], ["REASONING", "Settled by reasoning"]] as const) for (const who of ["SAME", "BOTH", "OTHER"] as const) {
      const over = { result: "SETTLED", basis, settled: "A made-up thing." };
      const said = told(true, who, over);
      expect(said.digCard).toContain(word);
      expect(said.panel).toContain(word);
      expect(said.panel).toContain("What this dig settledA made-up thing.");
      // The word stands on the path's card itself, so its note says nothing beside it.
      expect(said.pathCard).toBe("");
      expect(flat(html(<DigResultWord view={newestRewriteResult([rewriteOf(over)])!} catalog={CATALOG} />))).toBe(word);
      for (const words of Object.values(said)) {
        expect(words).not.toMatch(SURE_OF_IT);
        expect(words).not.toContain(UNCHANGED);
      }
    }
  });

  it("a dig that changed the path: its word and that the path was rewritten", () => {
    const said = told(true, "SAME", { result: "SETTLED", basis: "SOURCES", settled: "A made-up thing.", changed: true });
    expect(said.panel).toContain("Settled");
    expect(said.pathCard).toContain("Rewritten after a dig");
  });

  it("a dig that settled something is never told as nothing new, also when none of its points came out sure", () => {
    const argued = (over: object): DigView => digOf([{ ...dig1("d1", "OTHER"), trust: "STILL_ARGUED", basis: "DISPUTED" } as V4Point], rewriteOf(over));
    expect(digNote(argued({ result: "SETTLED", basis: "SOURCES" }), CATALOG, "en", true)).toBe(UNCHANGED);
    expect(digNote(argued({ result: "UNMOVED", basis: "SOURCES" }), CATALOG, "en", true)).toBe(CATALOG["v4.result.card.NOTHING_NEW"]);
  });

  it("the public page's word for such a path is the dig's result; without one, \"Held up\" is withheld", () => {
    const settled = rewriteOf({ result: "SETTLED", basis: "SOURCES", settled: "A made-up thing." });
    const view = { additions: [{}], fate: "HELD_UP" } as never;
    for (const one of [true, false]) expect(pathSureOf(pathOf(one, settled), view)?.kind).toBe("result");
    // The words that claim nothing sure stand.
    expect(pathSureOf(pathOf(true, rewriteOf()), view)).toBeNull();
    expect(pathSureOf(pathOf(false, rewriteOf()), view)).toEqual({ kind: "fate", fate: "HELD_UP" });
    for (const fate of ["PARTLY_HELD", "FELL"]) expect(pathSureOf(pathOf(true, rewriteOf()), { additions: [{}], fate } as never)).toEqual({ kind: "fate", fate });
  });
});

describe("\"What your digs did\"", () => {
  const strip = (map: V4Map, over: object = {}) => {
    const news = [{ id: `dig:${DIG_RUNS.noChange}`, kind: "CHANGED" as const, before: "REWRITING", now: "NO_CHANGE" }];
    return html(<V4ChangesBar headline={newsHeadlineOf(map, news)} sinceLastVisit={false} stops={1} onSee={() => undefined} onDismiss={() => undefined}
      results={pathResults(map)} catalog={CATALOG} {...over} />);
  };

  it("one company: the path and that it did not change, and no win sentence", () => {
    const host = strip(onlyUnchanged(true));
    expect(flat(host)).not.toMatch(SURE_OF_IT);
    expect(flat(host.querySelector(".m4DigsDidNews"))).toContain("Done: your dig finished.");
    const line = host.querySelector(".m4DigsDidLine")!;
    expect(flat(line)).toMatch(new RegExp(`^.+ · ${UNCHANGED.replace(".", "\\.")}$`, "u"));
    // The path's own words are marked as an AI's, the page's sentence is not.
    expect(line.querySelector("[data-ai-generated]")!.textContent).not.toContain(UNCHANGED);
  });

  it("several companies: the win sentence as before, unless one company wrote the answer that stands", () => {
    const map = onlyUnchanged(false);
    expect(flat(strip(map))).toContain("Confirmed: the answer holds.");
    expect(flat(strip(map))).toMatch(/Done: “.+” holds\./u);
    expect(flat(strip(map, { answerOneCompany: true }))).not.toContain("the answer holds");
  });
});

describe("the owner's notes on their public page", () => {
  it("one company wrote the debate: a dig that kept its path is told as on their own page, never as confirmed", async () => {
    const told = async (oneCompany: boolean) => (await readOwnerPublicNotes(DIG_RUNS.root, { ...(oneCompany ? { one_company: true } : {}) } as unknown as PublicDebate, {
      readLastVisit: async () => null, readRunAnswer: async () => answer, readStory: async () => story, readDigLinks: async () => ({ children: [] }) as never,
      readRun: async () => { throw new Error("no dig to read"); }
    })).map;
    const outcome = (map: V4Map) => pathResults(map).find((result) => result.path.id === "n-smr")!.result;
    expect(outcome(await told(true))).toBe("UNCHANGED");
    expect(outcome(await told(false))).toBe("CONFIRMED");
  });
});

describe("the dig's own card on a public page", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); });
  const outcome = async (oneCompany: boolean, addsPath?: string): Promise<string> => {
    const ref = "f1000000-0000-4000-8000-000000000001";
    card.answer = { contribution: { public_ref: ref, state: "ON_THE_PAGE", rewrite: { line: "The same line.", summary: "s", fate: "HELD", what_changed: [] } } };
    const dig = { childRunId: "99999999-9999-4999-8999-999999999999", publicRef: ref, pathRef: "p1", digRef: null, startedAt: "2026-11-05T08:00:00.000Z", notJoined: false,
      before: "The same line.", first: "Mine.", firstIsAi: false, ...(addsPath === undefined ? {} : { addsPath }) };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(
      <PublicOneCompanyContext.Provider value={oneCompany}><PublicDigCard dig={dig} openHref="/debates/x" catalog={CATALOG} locale="en" /></PublicOneCompanyContext.Provider>));
    await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
    return flat(host.querySelector("[data-public-dig-outcome]"));
  };

  it("one company: the path did not change", async () => { expect(await outcome(true)).toBe(UNCHANGED); });
  it("one company, a dig of a card under the main question: the answer did not change", async () => { expect(await outcome(true, "added:w")).toBe("This dig did not change the answer."); });
  it("several companies: confirmed, as before", async () => { expect(await outcome(false)).toBe("Confirmed: the answer holds."); });
});

describe("who checked the points, over the report's words", () => {
  const second = "A second AI checked each point. Points it did not check are shown in grey.";
  const mixed = "AIs from one company wrote the points, and AIs from another company joined in to check them. Points that only the same company's AI agreed with, and points nobody checked, are shown in grey, each with its own mark.";
  const lead = (oneCompany: boolean, points: readonly V4Point[], paths?: readonly object[]) =>
    html(<CheckedSection free={false} oneCompany={oneCompany} points={points} paths={paths as never} catalog={CATALOG} />).querySelector(".rp-text")?.textContent ?? null;
  const unchecked: V4Point = { id: "u", text: "Unchecked.", trust: null, basis: null, reasons: [], answeredBy: null, asOf: null };
  const doubted = (same: boolean): V4Point => ({ ...unchecked, id: "s", trust: "STILL_ARGUED", basis: "DISPUTED", ...(same ? { sameCompany: true } : {}) });

  it("one company: its own AI alone; both once another company checked a point", () => {
    for (const points of [[], [unchecked], pointsOf("SAME"), [doubted(true), unchecked]]) expect(lead(true, points)).toBe(CATALOG["v4.report.checkedOneCompany"]);
    for (const points of [pointsOf("BOTH"), pointsOf("OTHER"), [doubted(true), doubted(false)]]) expect(lead(true, points)).toBe(mixed);
    // A dig's points are only on the shown version.
    expect(lead(true, pointsOf("SAME"), [{ points: [{ text: "x", trust: "SURE_FOR_CASE", sources: [] }] }])).toBe(mixed);
    // "Didn't hold", and a word the version does not explain, say nothing of who checked.
    expect(lead(true, [{ ...unchecked, trust: "DIDNT_HOLD", basis: "FELL" }], [{ points: [{ text: "x", trust: "STILL_ARGUED", sources: [] }] }])).toBe(CATALOG["v4.report.checkedOneCompany"]);
  });

  it("several companies: a second AI only when no point says the same company alone checked it; else what the grey marks mean", () => {
    const grey = "Points that only the same company's AI agreed with, and points nobody checked, are shown in grey, each with its own mark.";
    for (const points of [[], [unchecked], pointsOf("OTHER"), [doubted(false)]]) expect(lead(false, points)).toBe(second);
    for (const points of [pointsOf("SAME"), pointsOf("BOTH"), [doubted(true)]]) expect(lead(false, points)).toBe(grey);
    expect(lead(false, pointsOf("OTHER"), [{ points: [{ text: "x", trust: null, mark: "SAME_COMPANY_AGREED", sources: [] }] }])).toBe(grey);
    expect(v4Romanian["v4.report.checkedSomeSameCompany"]).toBe(
      "Punctele cu care a fost de acord doar un model de IA al aceleiași companii și cele pe care nu le-a verificat nimeni apar în gri, fiecare cu semnul lui.");
  });
});

describe("a debate whose read carries a mark this page does not know", () => {
  const LATER = "A_MARK_OF_LATER";
  const reports = InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: DIG_RUNS.root, state: "OPEN", digs: 0, current: 1,
    versions: [{ report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z", answer: { segments: ["A made-up answer."] },
      story: null, sources: [], shortened: false, paths: [{ line: "A made-up path.", summary: null, fate: "HELD_UP", level: 0, path_id: "b1", trust: null,
        points: [{ text: "A made-up point.", trust: null, mark: "SAME_COMPANY_AGREED", side: "for", sources: [] }] }] }] });
  const rewritten = structuredClone(answer) as any;
  const kept = rewritten.path_rewrites.paths.flatMap((path: any) => path.history).find((one: any) => one.state === "READY");
  const send = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body).replaceAll("SAME_COMPANY_AGREED", LATER),
    { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;

  it("loads in the browser and on the server, and that point stands with no mark", async () => {
    kept.rests_on = ["n-mix"];
    kept.trust = [{ node_id: "n-mix", word: null, mark: "SAME_COMPANY_AGREED" }];
    expect(AnswerSchema.safeParse(rewritten).success).toBe(true);
    vi.stubEnv("DIALECTICAL_API_BASE", "http://127.0.0.1:1");
    for (const make of [createBrowserContractClient, createServerContractClient]) {
      const report = await make(send(reports)).readInvestigation(DIG_RUNS.root);
      const point = (report.versions[0] as { paths: { points: object[] }[] }).paths[0]!.points[0]!;
      expect(point).toMatchObject({ text: "A made-up point.", trust: null });
      expect(point).not.toHaveProperty("mark");
      const read = await make(send(rewritten)).readRunAnswer(DIG_RUNS.root);
      expect(JSON.stringify(read)).not.toContain(LATER);
      expect(buildV4Map({ runId: DIG_RUNS.root, answer: read, story }).paths).toHaveLength(mapOf(false).paths.length);
    }
    vi.unstubAllEnvs();
  });
});
