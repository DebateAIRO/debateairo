import { describe, expect, it } from "vitest";
import { PublicDebateSchema, PublicDigSourceSchema, PublicMaterialSchema, WEB_CONTRACT_LIMITS, type PublicDebate, type PublicDigSource, type WebSource } from "@debateai/contract";
import type { PublicPageUpdateRead } from "@debateai/db";
import { extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { mergedPublicDebate, pathCopyOf, publicMaterialOf } from "../../apps/api/src/public-tree.js";
import { digsInTreeOrder, dossierRefsOf } from "../../apps/runner/src/investigation-dossier.js";
import { publicPointsOf, publicSourcesOf } from "../../apps/runner/src/path-climb.js";
import type { PathRewriteDigPath } from "../../apps/runner/src/path-rewrite-material.js";
import { publicDigSourcesOf } from "../../apps/runner/src/public-dig-sources.js";
import { citedCodesOf } from "../../packages/serve/src/web-sources.js";
import { dossierFromMaterial, publicReportDossierOf } from "../../apps/runner/src/public-tree-sources.js";
import { publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The sources under a public dig's paths. The arguing AIs cite the dig's web extracts by codes ("S1-22") in a point's locator and in its words; the page
 * shows the words, so each cited code is looked up in that dig's own kept extracts and listed beside the path: stored with the dig's row, copied to
 * the page, read by a later dig and the report, shown under the path. Codes start again at S1-1 in every dig, so each list stays with its own dig.
 * Made-up data only.
 */

const source = (code: string, site: string, quote = `What ${site} says.`): WebSource => ({
  extract_id: code, quote, title: `About ${site}`, site, link: `https://${site}/page`, read_depth: "WHOLE",
  explanation: { text: `${site} counts the queues.`, language: "en" }, published_on: "2026-09-30"
});
const checked = (...sources: readonly WebSource[]): ReadonlyMap<string, WebSource> => new Map(sources.map((one) => [one.extract_id, one]));

describe("the codes a point cites", () => {
  it("the locator's first, then those its words write, each once, never part of a longer word or number", () => {
    expect(citedCodesOf({ locator: "S1-2", text: "Queues are long (S1-22; S3-4), as S1-2 says." })).toEqual(["S1-2", "S1-22", "S3-4"]);
    expect(citedCodesOf({ locator: null, text: "XS1-2 and S1-23456 and aS12-1" })).toEqual([]);
    expect(citedCodesOf({ locator: null, text: "No sources here." })).toEqual([]);
  });
});

describe("looking a dig's codes up in its kept extracts", () => {
  const paths = [
    { positionRef: "b2", points: [{ locator: "S2-1", text: "Ridership falls in winter (S2-1, S9-9)." }, { locator: null, text: "The counts agree (S2-1; S3-4)." }] },
    { positionRef: "b3", points: [{ locator: null, text: "Nothing cited." }] }
  ];
  const listed = publicDigSourcesOf(paths, checked(source("S2-1", "port.example.org"), source("S3-4", "city.example.org"), source("S1-1", "unused.example.org")));

  it("each cited code that names a kept extract, in the order first cited, with the points that cite it", () => {
    expect(listed.get("b2")!.map((one) => [one.extract_id, one.site, one.cited_by])).toEqual([["S2-1", "port.example.org", [1, 2]], ["S3-4", "city.example.org", [2]]]);
    expect(listed.get("b3")).toEqual([]);
    for (const one of listed.get("b2")!) expect(PublicDigSourceSchema.safeParse(one).success).toBe(true);
  });

  it("a code that names no kept extract is left out, never made up, and an extract nothing cites is not listed", () => {
    const codes = [...listed.values()].flat().map((one) => one.extract_id);
    expect(codes).not.toContain("S9-9");
    expect(codes).not.toContain("S1-1");
  });

  it("a path lists at most the page's number of sources", () => {
    const many = Array.from({ length: WEB_CONTRACT_LIMITS.publicDigPathSourcesMax + 5 }, (_, at) => source(`S1-${String(at + 1)}`, `site${String(at)}.example.org`));
    const text = many.map((one) => one.extract_id).join(", ");
    expect(publicDigSourcesOf([{ positionRef: "b1", points: [{ locator: null, text }] }], checked(...many)).get("b1")).toHaveLength(WEB_CONTRACT_LIMITS.publicDigPathSourcesMax);
  });
});

describe("what the dig's row seals", () => {
  const digPaths: readonly PathRewriteDigPath[] = [
    { positionRef: "b1", statement: "Winter ridership falls.", points: [{ id: "n-1", text: "Falls by a fifth (S1-1).", onId: null, side: "for", trust: null, disputed: false }], extracts: [] },
    { positionRef: "b2", statement: "It holds steady.", points: [{ id: "n-2", text: "No cited source.", onId: null, side: "for", trust: null, disputed: false }], extracts: [] }
  ];
  const found = new Map<string, readonly PublicDigSource[]>([["b1", [{ ...source("S1-1", "port.example.org"), cited_by: [1] }]], ["b2", []]]);

  it("each path's points, and beside them the sources they cite when there are any", () => {
    const points = publicPointsOf(digPaths, found);
    expect(points[0]).toMatchObject({ position_ref: "b1", sources: [{ extract_id: "S1-1", cited_by: [1] }] });
    expect(points[1]).not.toHaveProperty("sources");
    expect(publicPointsOf(digPaths, null).every((path) => !("sources" in path))).toBe(true);
  });

  it("a read of the sources that fails costs the row only its list, and is logged", async () => {
    const logged: string[] = [];
    const lease = <T>(use: () => Promise<T>): Promise<T> => use();
    const failing = { digSourcesOf: async (): Promise<never> => { throw new Error("key gone"); } };
    expect(await publicSourcesOf(failing, lease, "dig", digPaths, (event) => { logged.push(event); })).toBeNull();
    expect(logged).toEqual(["PATH_CLIMB_DIG_SOURCES_UNREAD"]);
    expect(await publicSourcesOf({}, lease, "dig", digPaths, () => undefined)).toBeNull();
    expect(await publicSourcesOf({ digSourcesOf: async () => found }, lease, "dig", digPaths, () => undefined)).toBe(found);
  });
});

/** A dig's own rewrite as the runner seals it, with its paths' points and the sources beside them. */
function sealedRow(paths: readonly Readonly<{ ref: string; points: readonly string[]; sources?: readonly unknown[] }>[]): unknown {
  return {
    text: { line: "Winter ridership falls: partly held.", summary: "A dig looked at winter.", fate: "PARTLY_HELD" }, what_changed: ["Winter is covered now."], view_reason: null,
    dig_paths: paths.map((path) => ({ position_ref: path.ref, line: `The path ${path.ref}.`, fate: "HELD_UP" })), rests_on: [],
    public_points: paths.map((path) => ({ position_ref: path.ref, points: path.points.map((text, at) => ({ id: `n-${String(at)}`, text, onId: null, side: "for", trust: null, disputed: false })),
      ...(path.sources === undefined ? {} : { sources: path.sources }) }))
  };
}
const AT = { ownRewrite: true, writtenAt: "2026-11-20T10:00:00.000Z", onRef: null };

describe("the page's copy of the row", () => {
  it("copies each path's sources beside its points", () => {
    const copy = pathCopyOf(sealedRow([{ ref: "b1", points: ["Falls by a fifth (S1-1)."], sources: [{ ...source("S1-1", "port.example.org"), cited_by: [1] }] }]), AT)!;
    expect(copy.dig_paths[0]!.sources).toEqual([{ ...source("S1-1", "port.example.org"), cited_by: [1] }]);
  });

  it("a row sealed before the list was kept, or one that cites nothing, copies no list", () => {
    const copy = pathCopyOf(sealedRow([{ ref: "b1", points: ["Falls."] }, { ref: "b2", points: ["Steady."], sources: [] }]), AT)!;
    expect(copy.dig_paths.map((path) => "sources" in path)).toEqual([false, false]);
  });

  it("a source that does not keep the page's shape, or names a point the path does not have, is left out; the rest stay", () => {
    const good = { ...source("S1-1", "port.example.org"), cited_by: [1] };
    const copy = pathCopyOf(sealedRow([{ ref: "b1", points: ["One point (S1-1)."], sources: [
      good, { ...source("S1-2", "bad.example.org"), cited_by: [2] }, { ...source("S1-3", "bad.example.org"), link: "javascript:alert(1)", cited_by: [1] },
      { ...source("S1-4", "bad.example.org"), quote: "x".repeat(400), cited_by: [1] }, { ...source("S1-5", "bad.example.org"), cited_by: [1], extra: true }
    ] }]), AT)!;
    expect(copy.dig_paths[0]!.sources).toEqual([good]);
  });

  it("the publication check reads the sources' words as it reads a first debate's point's sources: the date and the code are no text", () => {
    const copy = pathCopyOf(sealedRow([{ ref: "b1", points: ["Falls (S1-1)."], sources: [{ ...source("S1-1", "port.example.org"), cited_by: [1] }] }]), AT)!;
    const snapshot = { contributions: [{ position_ref: "p-fares", contributor: null, contributed_on: "2000-01-01", ...copy }] } as unknown as PublicDebate;
    const texts = extractCheckedText(snapshot).map((entry) => entry.text);
    for (const text of ["What port.example.org says.", "About port.example.org", "port.example.org", "https://port.example.org/page", "port.example.org counts the queues."]) {
      expect(texts).toContain(text);
    }
    expect(texts).not.toContain("2026-09-30");
    expect(texts).not.toContain("S1-1");
  });
});

/** The seeded page with two digs on its path, each whose own path cites "S1-1", each a different page. */
function pageWithTwoDigs(): PublicDebate {
  const base = PublicDebateSchema.parse(seedPublicDebates()[0]);
  const first = base.contributions![0]!;
  const copy = (site: string) => pathCopyOf(sealedRow([{ ref: "b1", points: ["Plain point.", `Falls by a fifth (S1-1), ${site} says.`],
    sources: [{ ...source("S1-1", site), cited_by: [2] }] }]), AT)!;
  const updates: PublicPageUpdateRead[] = [
    { update_seq: 1, update_id: "f2000000-0000-4000-8000-0000000000a1", kind: "PATH", position_ref: first.position_ref, recorded_at: "2026-11-20T10:00:00.000Z",
      contributed_at: "2026-11-20T10:00:00.000Z", contributor: "Quiet Heron", content: copy("first.example.org") as never },
    { update_seq: 2, update_id: "f2000000-0000-4000-8000-0000000000a2", kind: "PATH", position_ref: first.position_ref, recorded_at: "2026-11-21T10:00:00.000Z",
      contributed_at: "2026-11-21T10:00:00.000Z", contributor: "Brisk Wren", content: copy("second.example.org") as never }
  ];
  const { contributions: _seeded, ...snapshot } = base;
  return mergedPublicDebate(snapshot as PublicDebate, { updates, reports: [], open: (content) => content });
}

describe("the page, a later dig and the report", () => {
  it("the page serves each dig's list under its own path, and two digs' S1-1 stay two different pages", () => {
    const page = pageWithTwoDigs();
    expect(page.contributions!.map((one) => one.dig_paths![0]!.sources!.map((listed) => [listed.extract_id, listed.site])))
      .toEqual([[["S1-1", "first.example.org"]], [["S1-1", "second.example.org"]]]);
    expect(PublicDebateSchema.parse(page)).toEqual(page);
  });

  it("the page's paths carry the list (the reader sees it under the dig's path), and the debate's own paths carry none", () => {
    const views = publicPathViews(pageWithTwoDigs());
    const own = views.flatMap((view) => view.digs.flatMap((dig) => dig.paths));
    expect(own.map((path) => path.sources.map((listed) => `${listed.extract_id} ${listed.site}`))).toEqual([["S1-1 first.example.org"], ["S1-1 second.example.org"]]);
    expect(views.every((view) => view.sources.length === 0)).toBe(true);
  });

  it("what a later dig reads names each source by the point of its own dig that cites it", () => {
    const material = publicMaterialOf(pageWithTwoDigs(), { now: new Date("2026-11-22T00:00:00.000Z") });
    expect(material.digs.map((dig) => dig.paths[0]!.extracts.map((extract) => [extract.point_id, extract.label, extract.site, extract.link])))
      .toEqual([[["f2000000-0000-4000-8000-0000000000a1:1:2", "S1-1", "first.example.org", "https://first.example.org/page"]],
        [["f2000000-0000-4000-8000-0000000000a2:1:2", "S1-1", "second.example.org", "https://second.example.org/page"]]]);
    for (const dig of material.digs) expect(dig.paths[0]!.points.map((point) => point.id)).toContain(dig.paths[0]!.extracts[0]!.point_id);
  });

  it("the public report's writer is told the reading level the debate was asked at; a page or a kept copy without one tells it none", () => {
    const now = new Date("2026-11-22T00:00:00.000Z");
    const material = publicMaterialOf({ ...pageWithTwoDigs(), reading_level: "expert" }, { now });
    expect(material.reading_level).toBe("expert");
    expect(publicReportDossierOf(material).question.readingLevel).toBe("expert");
    const { reading_level: _level, ...pageWithout } = pageWithTwoDigs();
    const without = publicMaterialOf(pageWithout, { now });
    expect("reading_level" in without).toBe(false);
    expect(publicReportDossierOf(without).question.readingLevel).toBeNull();
    // A copy kept before the level was carried still parses.
    expect(PublicMaterialSchema.parse(JSON.parse(JSON.stringify(without)))).toEqual(without);
  });

  it("what the runner's AIs read of a first debate's point is the page its locator names, not a page only its words mention", () => {
    const base = pageWithTwoDigs();
    const pointId = base.story_short!.paths[0]!.node_refs.find((id) => id !== base.story_short!.paths[0]!.position_ref)!;
    const page: PublicDebate = { ...base, answer: { ...base.answer, nodes: base.answer.nodes!.map((node) => node.node_id !== pointId ? node
      : { ...node, claim: "Falls by a fifth (S1-1), as S1-2 also notes.", locator: "S1-1",
        sources: [source("S1-1", "argued-from.example.org"), source("S1-2", "mentioned.example.org")] }) } };
    const extracts = publicMaterialOf(page, { now: new Date("2026-11-22T00:00:00.000Z") }).paths[0]!.extracts.filter((extract) => extract.point_id === pointId);
    expect(extracts.map((extract) => extract.site)).toEqual(["argued-from.example.org"]);
  });

  it("the report reads the digs' sources beside the first debate's: each dig's source is listed, as the page's own", () => {
    const material = publicMaterialOf(pageWithTwoDigs(), { now: new Date("2026-11-22T00:00:00.000Z") });
    const input = dossierFromMaterial(material, { earlier: null });
    expect(input.digs.map((dig) => dig.ownMaterial!.sources.map((one) => one.site))).toEqual([["first.example.org"], ["second.example.org"]]);
    const refs = dossierRefsOf(input, digsInTreeOrder(input));
    expect(refs.sources.map(({ source: one }) => [one.site, one.link, one.quote]).filter(([site]) => site === "first.example.org" || site === "second.example.org")).toEqual([
      ["first.example.org", "https://first.example.org/page", "What first.example.org says."],
      ["second.example.org", "https://second.example.org/page", "What second.example.org says."]]);
  });
});
