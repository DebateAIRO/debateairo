// tests/integration/public-dig-sources-database.test.ts
// The sources under a public dig's paths, on real PostgreSQL: a dig run with a real web step (two search groups, their pages, reader 1's notes, the
// checked extracts and their shown quotes, all under the dig's own key) and points that cite the extracts' codes in their locators and in their words.
// Pinned: every cited code that names a kept extract is listed with the page's site, title, link and the 120-character quote, beside the path that
// cites it; a code that names none is left out; the row as the runner seals it, copied as the page's sweep copies it, serves the list on
// the page, to a later dig and to the page's own paths. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema, cutQuoteAtWordEdge, type PublicDebate } from "@debateai/contract";
import {
  PostgresPassageRetentionRepository, WEB_EVIDENCE_CARRIERS, WEB_SHOWN_QUOTE_CARRIER, configureContentEncryption, contentCipherFor, createPool,
  encryptAttestedContentForRun, migrate, withRunContentLease, type Pool, type PublicPageUpdateRead
} from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import { LedgerRepository } from "@debateai/ledger";
import { mergedPublicDebate, pathCopyOf, publicMaterialOf } from "../../apps/api/src/public-tree.js";
import { publicPointsOf } from "../../apps/runner/src/path-climb.js";
import { postgresPathRewriteSources } from "../../apps/runner/src/path-rewrite-sources.js";
import { readPublicDigChecked, readPublicDigSources } from "../../apps/runner/src/public-dig-sources.js";
import { postgresWebStepPorts, webStepRowId } from "../../apps/runner/src/web-step.js";
import { publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { recordNodeReviewAlone } from "../support/unsafeReviewWrites.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let runner: Pool;
let owner: StoryEncryptedOwner;

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
/** A passage longer than a shown quote: only its first 120 characters may ever reach the page. */
const passage = (site: string): string => `${site} counts the winter boats every morning of the season and finds them leaving half empty on most days, `
  + "WORDS_PAST_THE_SHOWN_QUOTE that only the dig's own rewrite may read.";

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  configureContentEncryption(runner, contentCipherFor(database.pool)!);
}, 300_000);

afterAll(async () => {
  await runner?.end();
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

async function point(runId: string, text: string, locator: string | null): Promise<string> {
  const author = randomUUID();
  await new LedgerRepository(database.pool).appendRawArtifact({ artifactId: author, attemptId: randomUUID(), runId, providerRef: "provider:a", provider: "test-layer",
    model: "model:a", maker: "house-a", modelVersion: "model:a", rawText: "{}", metadata: {}, parseStatus: "PARSED",
    inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64) });
  return new GraphRepository(database.pool).withGraphWrite(runId, async (writer) => {
    const added = await writer.addNode({ runId, claimType: "unknown", generationStatus: "complete", pathStatus: "active",
      explorationDecision: "continue", wayOfKnowing: locator === null ? "REASONING" : "LOOKED_UP", locator, valueLaden: false, statementText: text,
      parentNodeId: null, childKind: null, siblingOrdinal: 0, provenanceRef: author });
    await writer.addStrangerRestatement({ nodeId: added, text: `${text} restated`, checkStatus: "PASS" });
    return added;
  });
}

/** A second AI's review of a point: another maker's artifact, and its outcome. */
async function review(runId: string, nodeId: string, outcome: "agree" | "dispute"): Promise<void> {
  const author = (await database.pool.query<{ provenance_ref: string }>("SELECT provenance_ref::text AS provenance_ref FROM core.node WHERE node_id = $1", [nodeId])).rows[0]!.provenance_ref;
  const reviewer = randomUUID();
  await new LedgerRepository(database.pool).appendRawArtifact({ artifactId: reviewer, attemptId: randomUUID(), runId, providerRef: "provider:b", provider: "test-layer",
    model: "model:b", maker: "house-b", modelVersion: "model:b", rawText: "{}", metadata: {}, parseStatus: "PARSED",
    inputHash: "d".repeat(64), contractHash: "b".repeat(64), contentHash: "e".repeat(64) });
  await recordNodeReviewAlone(database.pool, { runId, nodeId, authorRawArtifactRef: author, reviewRawArtifactRef: reviewer, outcome, reasons: ["A made-up reason."] });
}

/** The web step as it stores a dig's evidence: per group a search, its pages, reader 1's note, the extracts (labelled S<group>-<n>) and their shown quotes. */
async function webStep(runId: string, groups: readonly (readonly string[])[], exampleSite?: string): Promise<void> {
  const ports = await postgresWebStepPorts(database.pool, runId);
  try {
    const { store, cipher } = ports;
    for (const [group, sites] of groups.entries()) {
      const searchId = webStepRowId(runId, "search", `group-${String(group)}`, "for");
      expect(await store.recordSearch({ runId, searchId, pathRef: `group-${String(group)}`, side: "for", languageKind: "english", language: "en", country: null,
        lookBack: "3y", outcome: "FOUND", chargeMicros: 1_000, resultCount: sites.length, words: cipher.seal(WEB_EVIDENCE_CARRIERS.search, searchId, { query: "winter boats" }) })).toBe("RECORDED");
      for (const [at, site] of sites.entries()) {
        const pageId = webStepRowId(runId, "page", site);
        expect(await store.recordPage({ runId, pageId, searchId, rank: at + 1, readDepth: "whole", text: null,
          about: cipher.seal(WEB_EVIDENCE_CARRIERS.page, pageId, { url: `https://${site}/winter`, site, title: `Winter at ${site}`, date: "2026-09-30" }) })).toBe("RECORDED");
        const readingId = randomUUID();
        expect(await store.recordReading({ runId, readingId, pageId, reader: 1, maker: "anthropic", outcome: "READ", grade: 3,
          line: cipher.seal(WEB_EVIDENCE_CARRIERS.reading, readingId, { line: `${site}: its own counts.`, language: "en" }), settingsVersion: 4 })).toBe("RECORDED");
        const label = `S${String(group + 1)}-${String(at + 1)}`;
        const extractId = webStepRowId(runId, "extract", label);
        expect(await store.recordExtract({ runId, extractId, pageId, label, foundBy: [1], quote: cipher.seal(WEB_EVIDENCE_CARRIERS.extract, extractId, { quote: passage(site), ...(site === exampleSite ? { example: true } : {}) }) })).toBe("RECORDED");
        const shown = await withRunContentLease(runner, [runId], () => encryptAttestedContentForRun(runner, runId, WEB_SHOWN_QUOTE_CARRIER, extractId, { quote: cutQuoteAtWordEdge(passage(site)) }));
        expect(await new PostgresPassageRetentionRepository(runner).recordShownQuote(runId, extractId, shown!)).toBe("RECORDED");
      }
    }
  } finally {
    await ports.close();
  }
}

describe("a public dig's sources, from its kept extracts to the page", () => {
  it("lists every cited code it can look up, beside the path that cites it, and nothing it cannot; the page, a later dig and the page's paths read it", async () => {
    const dig = await createEncryptedStoryRun(database.pool, owner, "Does winter ridership fall?");
    await persistTerminalRun({ pool: database.pool, runId: dig, fixtureKey: randomUUID(), factBundle: FACTS });
    await webStep(dig, [["port.example.org", "boats.example.org"], ["city.example.org"]]);
    const texts = ["Winter boats leave half empty (S1-2).", "The city's counts agree (S2-1; S9-9).", "A pier stands idle for five months."];
    const ids = [await point(dig, texts[0]!, "S1-1"), await point(dig, texts[1]!, null), await point(dig, texts[2]!, null)];
    const digPaths = [
      { positionRef: "b1", statement: "Winter ridership falls.", extracts: [],
        points: [0, 1].map((at) => ({ id: ids[at]!, text: texts[at]!, onId: null, side: "for" as const, trust: null, disputed: false })) },
      { positionRef: "b2", statement: "A pier stands idle.", extracts: [], points: [{ id: ids[2]!, text: texts[2]!, onId: null, side: "for" as const, trust: null, disputed: false }] }
    ];

    // The lookup, as the runner's port reads it: under the dig's own key, through the runner's own login.
    const listed = await readPublicDigSources(runner, dig, digPaths);
    const b1 = listed.get("b1")!;
    expect(b1.map((source) => [source.extract_id, source.site, source.link, source.cited_by])).toEqual([
      ["S1-1", "port.example.org", "https://port.example.org/winter", [1]],
      ["S1-2", "boats.example.org", "https://boats.example.org/winter", [1]],
      ["S2-1", "city.example.org", "https://city.example.org/winter", [2]]]);
    // S9-9 names no kept extract: it is not listed. Nothing past the shown quote is ever listed.
    expect(JSON.stringify([...listed.values()])).not.toContain("S9-9");
    expect(JSON.stringify([...listed.values()])).not.toContain("WORDS_PAST_THE_SHOWN_QUOTE");
    expect(b1[0]).toMatchObject({ title: "Winter at port.example.org", quote: cutQuoteAtWordEdge(passage("port.example.org")), read_depth: "WHOLE",
      explanation: { text: "port.example.org: its own counts.", language: "en" }, published_on: "2026-09-30" });
    expect(listed.get("b2")).toEqual([]);

    // The row as the runner seals it (stored as JSON), copied as the page's sweep copies it.
    const updateId = randomUUID();
    const row = { text: { line: "Winter ridership falls: partly held.", summary: "A dig looked at winter.", fate: "PARTLY_HELD" }, what_changed: ["Winter is covered now."],
      view_reason: null, rests_on: [], dig_paths: digPaths.map((path) => ({ position_ref: path.positionRef, line: path.statement, fate: "HELD_UP" })),
      public_points: publicPointsOf(digPaths, listed) };
    const opened: unknown = JSON.parse(JSON.stringify(row));
    const copy = pathCopyOf(opened, { ownRewrite: true, writtenAt: "2026-11-20T10:00:00.000Z", onRef: null })!;
    expect(copy.dig_paths.map((path) => path.sources?.map((source) => source.extract_id) ?? [])).toEqual([["S1-1", "S1-2", "S2-1"], []]);

    // The page as the API serves it, and as the public page reads it.
    const { contributions: seeded, ...snapshot } = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const update: PublicPageUpdateRead = { update_seq: 1, update_id: updateId, kind: "PATH", position_ref: seeded![0]!.position_ref, recorded_at: "2026-11-20T10:00:00.000Z",
      contributed_at: "2026-11-20T10:00:00.000Z", contributor: "Quiet Heron", content: copy as never };
    const page: PublicDebate = PublicDebateSchema.parse(mergedPublicDebate(snapshot as PublicDebate, { updates: [update], reports: [], open: (content) => content }));
    expect(page.contributions![0]!.dig_paths![0]!.sources!.map((source) => source.extract_id)).toEqual(["S1-1", "S1-2", "S2-1"]);
    const shown = publicPathViews(page).flatMap((view) => view.digs.flatMap((one) => one.paths));
    expect(shown.map((path) => path.sources.map((source) => source.extract_id))).toEqual([["S1-1", "S1-2", "S2-1"], []]);
    // Every code the page's text writes for a source it lists can be found in that path's list.
    for (const path of shown) for (const text of path.points) for (const code of text.match(/S[0-9]+-[0-9]+/gu) ?? []) {
      if (code !== "S9-9") expect(path.sources.map((source) => source.extract_id)).toContain(code);
    }

    // The "checked on the web" mark: no point a second AI reviewed yet, so none is marked; the page shows the points as before.
    expect([...await readPublicDigChecked(runner, dig, false, digPaths)]).toEqual([]);
    expect(shown.every((path) => path.checked === undefined)).toBe(true);

    // What a later dig reads: each source by the point of this dig that cites it.
    const material = publicMaterialOf(page, { now: new Date("2026-11-22T00:00:00.000Z") });
    expect(material.digs[0]!.paths[0]!.extracts.map((extract) => [extract.point_id, extract.label])).toEqual([
      [`${updateId}:1:1`, "S1-1"], [`${updateId}:1:1`, "S1-2"], [`${updateId}:1:2`, "S2-1"]]);
  });

  it("marks the point checked against a page it cites, by the one rule, from the runner's read to the page; a reasoned point and a disputed one stay unmarked", async () => {
    const dig = await createEncryptedStoryRun(database.pool, owner, "Do winter boats run empty?");
    await persistTerminalRun({ pool: database.pool, runId: dig, fixtureKey: randomUUID(), factBundle: FACTS });
    await webStep(dig, [["port.example.org", "boats.example.org"]]);
    const texts = ["Winter boats leave half empty (S1-1).", "Fewer boats would do.", "The boats are full on weekends (S1-2)."];
    const ids = [await point(dig, texts[0]!, "S1-1"), await point(dig, texts[1]!, null), await point(dig, texts[2]!, "S1-2")];
    await review(dig, ids[0]!, "agree");
    await review(dig, ids[1]!, "agree");
    await review(dig, ids[2]!, "dispute");
    const digPaths = [{ positionRef: "b1", statement: "Winter boats run empty.", extracts: [],
      points: ids.map((id, at) => ({ id, text: texts[at]!, onId: null, side: "for" as const, trust: null, disputed: at === 2 })) }];

    // The runner's read, through its own login: only the looked-up point a second AI agreed with is checked, against the served page its
    // locator names. A Free dig never is.
    const checked = await readPublicDigChecked(runner, dig, false, digPaths);
    expect([...checked]).toEqual([["b1", [{ place: 1, extract_id: "S1-1" }]]]);
    expect([...await readPublicDigChecked(runner, dig, true, digPaths)]).toEqual([]);

    // Sealed with the row, copied by the page's sweep, served on the page, drawn by the page's model.
    const listed = await readPublicDigSources(runner, dig, digPaths);
    const row = { text: { line: "Winter boats run empty: held up.", summary: "A dig looked at winter boats.", fate: "HELD_UP" }, what_changed: ["Winter is covered now."],
      view_reason: null, rests_on: [], dig_paths: [{ position_ref: "b1", line: "Winter boats run empty.", fate: "HELD_UP" }],
      public_points: publicPointsOf(digPaths, listed, checked), result: "SETTLED", basis: "SOURCES" };
    const copy = pathCopyOf(JSON.parse(JSON.stringify(row)), { ownRewrite: true, writtenAt: "2026-11-20T10:00:00.000Z", onRef: null })!;
    expect(copy.dig_checked).toEqual([{ position_ref: "b1", points: [{ place: 1, extract_id: "S1-1" }] }]);
    const { contributions: seeded, ...snapshot } = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const update: PublicPageUpdateRead = { update_seq: 1, update_id: randomUUID(), kind: "PATH", position_ref: seeded![0]!.position_ref, recorded_at: "2026-11-20T10:00:00.000Z",
      contributed_at: "2026-11-20T10:00:00.000Z", contributor: "Quiet Heron", content: copy as never };
    const page: PublicDebate = PublicDebateSchema.parse(mergedPublicDebate(snapshot as PublicDebate, { updates: [update], reports: [], open: (content) => content }));
    expect(page.contributions![0]!.dig_paths![0]!.checked).toEqual([{ place: 1, extract_id: "S1-1" }]);
    expect(publicPathViews(page).flatMap((view) => view.digs.flatMap((one) => one.paths)).map((path) => path.checked)).toEqual([[{ place: 1, extract_id: "S1-1" }]]);
  });

  // The end game, stage 2, Task 28d: what tells the rewrite that a passage is a complete example, so many points naming it carry its text once.
  it("the dig's own rewrite reads each cited passage whole, and which of them is a complete example", async () => {
    const dig = await createEncryptedStoryRun(database.pool, owner, "Which croissant recipe for a home kitchen?");
    await persistTerminalRun({ pool: database.pool, runId: dig, fixtureKey: randomUUID(), factBundle: FACTS });
    await webStep(dig, [["recipes.example.org", "boats.example.org"]], "recipes.example.org");
    const ids = [await point(dig, "Rest the dough a day.", "S1-1"), await point(dig, "Fold it three times.", "S1-1, S1-2")];
    const extracts = await postgresPathRewriteSources(runner).digExtractsOf!(dig, ids);
    expect(ids.map((id) => extracts.get(id)!.map((extract) => [extract.label, extract.quote, extract.example]))).toEqual([
      [["S1-1", passage("recipes.example.org"), true]],
      [["S1-1", passage("recipes.example.org"), true], ["S1-2", passage("boats.example.org"), undefined]]]);
  });
});
