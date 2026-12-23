import { describe, expect, it } from "vitest";
import {
  PublicContributionSchema, PublicDebateSchema, WEB_CONTRACT_LIMITS, publicDigCheckedPoints, type PublicDebate, type PublicDigCheckedPoint, type PublicDigSource,
  type WebSource
} from "@debateai/contract";
import type { PathUpdateRecord, PathUpdateTurnRead, PublicPageUpdateRead, WebSealed } from "@debateai/db";
import { mergedPublicDebate, pathCopyOf } from "../../apps/api/src/public-tree.js";
import {
  publicCheckedOf, publicPointsOf, writePublicDigLevel, type MainAnswerContent, type TreeUpdatePorts, type TreeUpdateSettings
} from "../../apps/runner/src/path-climb.js";
import type { PathRewriteContent } from "../../apps/runner/src/path-rewrite.js";
import type { PathRewriteDigPath } from "../../apps/runner/src/path-rewrite-material.js";
import { publicDigCheckedOf } from "../../apps/runner/src/public-dig-sources.js";
import { publicTreePortsOf } from "../../apps/runner/src/public-tree-sources.js";
import type { PointTrustFacts } from "../../apps/runner/src/trust-words.js";
import { publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { PUBLIC_ADDED_PATH_REF, PUBLIC_REF, PUBLIC_REF_BIKES, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { AI_PICK, DIG_A, DIG_NODES, PARENT_RUN, dig, membersOf, storyParentPath, team } from "../support/path-rewrite-world.js";

/*
 * The "checked on the web" mark on a public dig's points. A dig that searched the web lists, beside each of its paths, the pages its points
 * cite; a point the contract's one rule calls "Sure" (its locator names one of the dig's SERVED extracts, as on the person's own debate, a
 * second AI agreed, it is fresh) is also named by its place and that page's code, from the runner's sealed row through the page's copy to
 * the page, so the page marks it as a first debate's checked point is marked, with that page alone. A point only reasoned has no mark, a
 * contribution whose result rests on reasoning alone marks none, and a contribution stored before the marks were kept parses and marks
 * none. Made-up data only.
 */

const source = (code: string, site: string): WebSource => ({
  extract_id: code, quote: `What ${site} says.`, title: `About ${site}`, site, link: `https://${site}/page`, read_depth: "WHOLE",
  explanation: { text: `${site} counts the boats.`, language: "en" }, published_on: "2026-09-30"
});
const cited = (code: string, site: string, places: readonly number[]): PublicDigSource => ({ ...source(code, site), cited_by: [...places] });
const mark = (place: number, extractId: string): PublicDigCheckedPoint => ({ place, extract_id: extractId });

const digPaths: readonly PathRewriteDigPath[] = [
  { positionRef: "b1", statement: "Winter ridership falls.", extracts: [], points: [
    { id: "n-checked", text: "Boats leave half empty (S1-1).", onId: null, side: "for", trust: null, disputed: false },
    { id: "n-cited", text: "The city's counts agree (S1-2).", onId: null, side: "for", trust: null, disputed: false },
    { id: "n-reasoned", text: "A pier stands idle for five months.", onId: null, side: "for", trust: null, disputed: false }] },
  { positionRef: "b2", statement: "It holds steady.", extracts: [], points: [{ id: "n-other", text: "Nothing cited.", onId: null, side: "for", trust: null, disputed: false }] }
];
const fact = (nodeId: string, locator: string | null, outcome: string | null, wayOfKnowing = "LOOKED_UP", staleness = "FRESH"): PointTrustFacts =>
  ({ nodeId, wayOfKnowing, locator, outcome, staleness, writerMaker: "DeepSeek", checkerMaker: outcome === null ? null : "Anthropic" });
const served = (...codes: readonly string[]): ReadonlyMap<string, WebSource> => new Map(codes.map((code) => [code, source(code, `${code}.example.org`)]));

describe("the runner: which of a dig's points are checked, by the own debate's rule and input", () => {
  it("a looked-up point a second AI agreed with, fresh, whose locator is a SERVED source: its place and that code", () => {
    const facts = [fact("n-checked", "S1-1", "agree"), fact("n-cited", "S1-2", "dispute"), fact("n-reasoned", null, "agree", "REASONING"), fact("n-other", "S1-4", "agree")];
    expect([...publicDigCheckedOf(digPaths, facts, served("S1-1", "S1-2"), false)]).toEqual([["b1", [mark(1, "S1-1")]]]);
  });

  it("a locator whose extract was kept but is not served (its page did not read) is not checked, whatever the point's words cite", () => {
    // The person's own dig calls this point "Sure, for the case named": its locator S1-3 is no served source, though S1-1 is.
    const paths = [{ positionRef: "b1", points: [{ id: "n-x" }] }];
    expect([...publicDigCheckedOf(paths, [fact("n-x", "S1-3", "agree")], served("S1-1"), false)]).toEqual([]);
  });

  it("a dated point, a point with no review, and any point of a Free dig are not checked", () => {
    const paths = [{ positionRef: "b1", points: [{ id: "n-a" }, { id: "n-b" }, { id: "n-c" }] }];
    const facts = [fact("n-a", "S1-1", "agree", "LOOKED_UP", "STALE"), fact("n-b", "S1-1", null), fact("n-c", "S1-1", "agree")];
    expect([...publicDigCheckedOf(paths, facts, served("S1-1"), false)]).toEqual([["b1", [mark(3, "S1-1")]]]);
    expect([...publicDigCheckedOf(paths, facts, served("S1-1"), true)]).toEqual([]);
  });

  it("the row seals a mark only when the page its locator names is listed beside the path and cites the point", () => {
    const sources = new Map([["b1", [cited("S1-1", "port.example.org", [1]), cited("S1-2", "city.example.org", [2])]], ["b2", []]]);
    const sealed = publicPointsOf(digPaths, sources, new Map([["b1", [mark(1, "S1-1"), mark(2, "S1-3"), mark(3, "S1-1")]], ["b2", [mark(1, "S1-1")]]]));
    expect(sealed[0]).toMatchObject({ position_ref: "b1", checked: [mark(1, "S1-1")] });
    expect(sealed[1]).not.toHaveProperty("checked");
    // Without the read, or before it was kept: the points and their sources, unmarked.
    expect(publicPointsOf(digPaths, sources).every((path) => !("checked" in path))).toBe(true);
    expect(publicPointsOf(digPaths, null, new Map([["b1", [mark(1, "S1-1")]]])).every((path) => !("checked" in path))).toBe(true);
  });

  it("a mark whose page fell past the path's list (the page's cap) is not sealed", () => {
    const many = Array.from({ length: WEB_CONTRACT_LIMITS.publicDigPathSourcesMax }, (_, at) => cited(`S2-${String(at + 1)}`, `site${String(at)}.example.org`, [2]));
    // The listed sources are the first 64 cited; the checked point's own page, S1-1, was not among them.
    const sealed = publicPointsOf(digPaths, new Map([["b1", many]]), new Map([["b1", [mark(1, "S1-1")]]]));
    expect(sealed[0]).not.toHaveProperty("checked");
  });

  it("a read of the marks that fails costs the row only its marks, and is logged", async () => {
    const logged: string[] = [];
    const lease = <T>(use: () => Promise<T>): Promise<T> => use();
    const failing = { digCheckedOf: async (): Promise<never> => { throw new Error("key gone"); } };
    expect(await publicCheckedOf(failing, lease, "dig", false, digPaths, (event) => { logged.push(event); })).toBeNull();
    expect(logged).toEqual(["PATH_CLIMB_DIG_CHECKED_UNREAD"]);
    expect(await publicCheckedOf({}, lease, "dig", false, digPaths, () => undefined)).toBeNull();
  });
});

describe("the runner's wiring: a public dig's own rewrite asks for its marks and seals them", () => {
  const OWN_PATHS: readonly PathRewriteDigPath[] = [{ positionRef: "b1", statement: "Winter ridership falls.", extracts: [], points: [
    { id: DIG_NODES.queues, text: "Winter queues are short (S1-1).", onId: null, side: "for", trust: null, disputed: false },
    { id: DIG_NODES.bridge, text: "The bridge takes winter traffic.", onId: null, side: "for", trust: null, disputed: false }] }];
  /** The public lane's step 0 for the dig, in memory: every port it reads, the writer and checker scripted, what it sealed kept. */
  async function ownRewrite(free: boolean) {
    const asked: Array<readonly [string, boolean, readonly string[]]> = [];
    const sealed: PathRewriteContent[] = [];
    const recorded: PathUpdateRecord[] = [];
    const refused = (what: string) => async (): Promise<never> => { throw new Error(`test: ${what} is not read here`); };
    const turn = (updateId: string): PathUpdateTurnRead => ({ update_id: updateId, parent_run_id: PARENT_RUN, position_ref: storyParentPath().positionRef, kind: "PUBLIC_DIG",
      climb_step: 0, cause_kind: "DIG_SETTLED", cause_id: null, state: "FRONT", waiting_for: 0, base_kind: null, base_id: null });
    const ports: TreeUpdatePorts = {
      tree: {
        takeTurn: async () => "TAKEN", readTurn: async (updateId: string) => turn(updateId),
        record: async (record: PathUpdateRecord) => { recorded.push(record); return "RECORDED"; },
        readLine: async () => [], readClimbNext: async () => null, recordMainAnswer: refused("recordMainAnswer"), readMainAnswers: async () => [],
        markDigSettled: async () => undefined
      } as unknown as TreeUpdatePorts["tree"],
      digOf: refused("digOf"), ownRewriteOf: async () => null,
      parentPathOf: async () => storyParentPath(),
      childOf: async (runId: string) => (runId === DIG_A ? { picks: [AI_PICK], digPaths: OWN_PATHS } : null),
      sealUpdate: async (_runId: string, updateId: string, content: PathRewriteContent): Promise<WebSealed> => {
        sealed.push(content);
        return Object.freeze({ envelope: { sealed: updateId } as never, attestation: Buffer.from("made-up") });
      },
      sealMainAnswer: async (_root: string, updateId: string, _content: MainAnswerContent): Promise<WebSealed> =>
        Object.freeze({ envelope: { sealed: updateId } as never, attestation: Buffer.from("made-up") }),
      openMainAnswer: async () => null, answerInputOf: async () => null, payerOf: async () => null, answerSpentMicros: async () => 0,
      digSourcesOf: async () => new Map([["b1", [cited("S1-1", "port.example.org", [1])]]]),
      digCheckedOf: async (runId, isFree, paths) => {
        asked.push([runId, isFree, paths.map((path) => path.positionRef)]);
        return isFree ? new Map() : new Map([["b1", [mark(1, "S1-1")]]]);
      }
    };
    const members = membersOf(team());
    const settings: TreeUpdateSettings = {
      ports, writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm",
      roles: Object.freeze({ resolveProvider: members.resolve, backupCandidates: members.backups, backupMakers: [] }),
      wait: { pollMs: 1, maxWaitMs: 1_000, sleep: async () => undefined }, giveUpMs: 0, log: () => undefined
    };
    const outcome = await writePublicDigLevel(settings, { digRunId: DIG_A, dig: dig({ free }) });
    return { outcome, asked, sealed, recorded };
  }

  it("asks the dig's own run (never the debate above it), with its plan, and seals what it gets beside the points", async () => {
    const paid = await ownRewrite(false);
    expect(paid.recorded.map((record) => record.outcome)).toEqual(["READY"]);
    expect(paid.asked).toEqual([[DIG_A, false, ["b1"]]]);
    expect(paid.sealed[0]!.public_points).toEqual([expect.objectContaining({ position_ref: "b1", checked: [mark(1, "S1-1")] })]);
  });

  it("a Free dig is asked as Free, and seals no mark", async () => {
    const free = await ownRewrite(true);
    expect(free.asked).toEqual([[DIG_A, true, ["b1"]]]);
    expect(free.sealed[0]!.public_points![0]).not.toHaveProperty("checked");
  });

  it("the public tree's ports read the marks from the dig's own run, through the same served sources as its page", async () => {
    const queries: Array<readonly [string, readonly unknown[]]> = [];
    const pool = { query: async (text: string, values: readonly unknown[] = []) => { queries.push([text, values]); return { rows: [], rowCount: 0 }; } };
    const ports = publicTreePortsOf(pool as never, DIG_A);
    expect(typeof ports.digCheckedOf).toBe("function");
    expect([...await ports.digCheckedOf!(DIG_A, false, OWN_PATHS)]).toEqual([]);
    const nodeRead = queries.find(([text]) => text.includes("FROM core.node"));
    expect(nodeRead?.[1]).toEqual([DIG_A, OWN_PATHS[0]!.points.map((point) => point.id)]);
  });
});

/** A dig's own rewrite as the runner seals it: its paths' points, the sources beside them and its checked points. */
function sealedRow(paths: readonly Readonly<{ ref: string; points: readonly string[]; sources?: readonly PublicDigSource[]; checked?: readonly unknown[] }>[],
  result: Readonly<Record<string, unknown>> = { result: "SETTLED", basis: "SOURCES" }): unknown {
  return {
    text: { line: "Winter ridership falls: partly held.", summary: "A dig looked at winter.", fate: "PARTLY_HELD" }, what_changed: ["Winter is covered now."], view_reason: null,
    dig_paths: paths.map((path) => ({ position_ref: path.ref, line: `The path ${path.ref}.`, fate: "HELD_UP" })), rests_on: [],
    public_points: paths.map((path) => ({ position_ref: path.ref, points: path.points.map((text, at) => ({ id: `n-${String(at)}`, text, onId: null, side: "for", trust: null, disputed: false })),
      ...(path.sources === undefined ? {} : { sources: path.sources }), ...(path.checked === undefined ? {} : { checked: path.checked }) })),
    ...result
  };
}
const AT = { ownRewrite: true, writtenAt: "2026-11-20T10:00:00.000Z", onRef: null };
const POINTS = ["Boats leave half empty (S1-1).", "The city's counts agree (S1-2).", "A pier stands idle."];
const SOURCES = [cited("S1-1", "port.example.org", [1]), cited("S1-2", "city.example.org", [2])];

describe("the API: the page's copy of the row", () => {
  it("keeps each path's checked points apart from its paths, only those whose own page is listed and cites them", () => {
    const copy = pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES, checked: [mark(1, "S1-1"), mark(2, "S1-1"), mark(3, "S1-1"), mark(9, "S1-2"), 4] },
      { ref: "b2", points: ["Steady."] }]), AT)!;
    expect(copy.dig_checked).toEqual([{ position_ref: "b1", points: [mark(1, "S1-1")] }]);
    // The paths themselves stay as the page parses them strictly: no member an older release does not know.
    expect(copy.dig_paths.map((path) => Object.keys(path))).toEqual([["position_ref", "line", "fate", "points", "sources"], ["position_ref", "line", "fate", "points"]]);
  });

  it("a row whose result rests on reasoning alone copies no mark, whatever it says of its points", () => {
    const copy = pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES, checked: [mark(1, "S1-1")] }], { result: "SETTLED", basis: "REASONING" }), AT)!;
    expect(copy).not.toHaveProperty("dig_checked");
    expect(copy.basis).toBe("REASONING");
  });

  it("a row sealed before the marks were kept, one that kept only places, or a climb's row, copies none", () => {
    expect(pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES }]), AT)).not.toHaveProperty("dig_checked");
    expect(pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES, checked: [1] }]), AT)).not.toHaveProperty("dig_checked");
    expect(pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES, checked: [mark(1, "S1-1")] }]), { ...AT, ownRewrite: false })).not.toHaveProperty("dig_checked");
  });
});

/** The seeded page with one copy on its path, as the API serves it. */
function pageWith(copy: unknown): PublicDebate {
  const base = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF));
  const { contributions, ...snapshot } = base;
  const update: PublicPageUpdateRead = { update_seq: 1, update_id: "f2000000-0000-4000-8000-0000000000b1", kind: "PATH", position_ref: contributions![0]!.position_ref,
    recorded_at: "2026-11-20T10:00:00.000Z", contributed_at: "2026-11-20T10:00:00.000Z", contributor: "Quiet Heron", content: copy as never };
  return PublicDebateSchema.parse(mergedPublicDebate(snapshot as PublicDebate, { updates: [update], reports: [], open: (content) => content }));
}

describe("the API: the page as it is served", () => {
  it("serves the marks on the dig's paths, and the page's model marks the checked point only, with its page", () => {
    const page = pageWith(pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES, checked: [mark(1, "S1-1")] }, { ref: "b2", points: ["Steady."] }]), AT));
    expect(page.contributions![0]!.dig_paths!.map((path) => path.checked)).toEqual([[mark(1, "S1-1")], undefined]);
    const own = publicPathViews(page).flatMap((view) => view.digs.flatMap((dig) => dig.paths));
    expect(own.map((path) => path.checked ?? [])).toEqual([[mark(1, "S1-1")], []]);
  });

  it("a copy written before the marks were kept still parses, and marks nothing", () => {
    const page = pageWith(pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES }]), AT));
    expect(page.contributions).toHaveLength(1);
    expect(page.contributions![0]!.dig_paths![0]).not.toHaveProperty("checked");
    expect(publicPathViews(page).flatMap((view) => view.digs.flatMap((dig) => dig.paths)).every((path) => path.checked === undefined)).toBe(true);
  });

  it("a stored copy whose marks disagree with its result word (reasoning alone), or name a page not listed, serves none", () => {
    const made = pathCopyOf(sealedRow([{ ref: "b1", points: POINTS, sources: SOURCES, checked: [mark(1, "S1-1")] }]), AT) as object;
    const reasoned = pageWith({ ...made, basis: "REASONING" });
    expect(reasoned.contributions![0]!.basis).toBe("REASONING");
    expect(reasoned.contributions![0]!.dig_paths![0]).not.toHaveProperty("checked");
    const otherPage = pageWith({ ...made, dig_checked: [{ position_ref: "b1", points: [mark(1, "S1-2"), mark(2, "S1-9")] }] });
    expect(otherPage.contributions![0]!.dig_paths![0]).not.toHaveProperty("checked");
  });
});

describe("the contract", () => {
  const contribution = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF)).contributions![0]!;

  it("an old stored contribution without the marks parses as before", () => {
    expect(contribution.dig_paths![0]).not.toHaveProperty("checked");
    expect(PublicContributionSchema.parse(contribution)).toEqual(contribution);
  });

  it("a mark is a place from 1 to the page's number of points and a page's code, never empty, never a word", () => {
    const withMarks = (checked: unknown) => PublicContributionSchema.safeParse({ ...contribution, dig_paths: [{ ...contribution.dig_paths![0]!, checked }] }).success;
    expect(withMarks([mark(1, "S1-1")])).toBe(true);
    for (const wrong of [[], [1], [mark(0, "S1-1")], [mark(61, "S1-1")], [mark(1, "a page")], [{ ...mark(1, "S1-1"), word: "SURE" }], ["SURE"]]) {
      expect(withMarks(wrong), JSON.stringify(wrong)).toBe(false);
    }
  });

  it("the page marks a point only with the listed page its locator names, citing it, and none on a result resting on reasoning alone", () => {
    const path = { points: POINTS, sources: SOURCES, checked: [mark(3, "S1-1"), mark(1, "S1-1"), mark(1, "S1-2"), mark(2, "S1-2"), mark(7, "S1-1")] };
    expect(publicDigCheckedPoints(path, "SOURCES")).toEqual([mark(1, "S1-1"), mark(2, "S1-2")]);
    expect(publicDigCheckedPoints(path, undefined)).toEqual([mark(1, "S1-1"), mark(2, "S1-2")]);
    expect(publicDigCheckedPoints(path, "REASONING")).toEqual([]);
    // A listed page the point's words cite is not its own page: no mark.
    expect(publicDigCheckedPoints({ points: POINTS, sources: [cited("S1-1", "port.example.org", [1, 2])], checked: [mark(2, "S1-2")] }, "SOURCES")).toEqual([]);
    expect(publicDigCheckedPoints({ points: POINTS, checked: [mark(1, "S1-1")] }, "SOURCES")).toEqual([]);
    expect(publicDigCheckedPoints({ points: POINTS, sources: SOURCES }, "SOURCES")).toEqual([]);
  });
});

describe("the page's model, on both kinds of dig result", () => {
  const page = (ref: string): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((one) => one.public_ref === ref));
  const marksOf = (debate: PublicDebate, ref: string) => publicPathViews(debate).find((view) => view.ref === ref)!.digs.flatMap((dig) => dig.paths)
    .map((path) => [path.points.length, path.checked ?? []]);

  it("a path the dig rewrote: its dig's checked point is marked, its reasoned one is not", () => {
    expect(marksOf(page(PUBLIC_REF_BIKES), "p-paint")).toEqual([[2, [mark(1, "S1-1")]]]);
  });

  it("a path the dig added: the checked point is marked, the point citing a page no second AI agreed with is not, nor the reasoned path", () => {
    expect(marksOf(page(PUBLIC_REF_HOMEWORK), PUBLIC_ADDED_PATH_REF)).toEqual([[2, [mark(1, "S1-1")]], [1, []]]);
  });

  it("the same contribution with its result resting on reasoning alone marks nothing", () => {
    const homework = page(PUBLIC_REF_HOMEWORK);
    const reasoned = { ...homework, contributions: homework.contributions!.map((one) => ({ ...one, basis: "REASONING" as const })) };
    expect(marksOf(reasoned, PUBLIC_ADDED_PATH_REF)).toEqual([[2, []], [1, []]]);
  });
});
