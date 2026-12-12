// tests/integration/collided-quotes-database.test.ts
// The owner's collided quotes on real PostgreSQL, with the real content cipher. A debate's web step is stored the way the runner
// stores it (a search, two pages, reader 1's note, four extracts and their short quotes, all under the debate's key), then the
// passage sweep's own wipe takes the passages, as it did five minutes after the failure, so only the short quotes, the pages and
// the notes stay. The command reads them through its own read-only connections, opens them under the debate's key, and finds the
// two planted collisions (a quote ending with a quotation mark and another quote; a reader's note ending with a quotation mark
// and a quote), each confirmed by the real check. The debate's own texts are there too: its question, a position and a point
// written by the graph's own writer from an AI's saved reply, and the point ends with a quotation mark and a kept quote; it is
// found as a point and as the reply's value, each by its id, never its words. The command connects as the runner's own login,
// so every reader it uses is one that login already may call. A deleted debate is one plain line; nothing of the database
// changes, and a write inside the command's transaction is refused. Words and ids are made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cutQuoteAtWordEdge } from "@debateai/contract";
import { PostgresPassageRetentionRepository, WEB_EVIDENCE_CARRIERS, WEB_SHOWN_QUOTE_CARRIER, configureContentEncryption, type Pool } from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import { LedgerRepository } from "@debateai/ledger";
import { postgresWebStepPorts, webStepRowId } from "../../apps/runner/src/web-step.js";
import { PostgresCollidedQuotesSource, beginCollidedQuotesRead, openKeptWebTextsOn } from "../../apps/runner/src/collided-quotes.js";
import { assertCollidedQuotesConnection, openCollidedQuotesPool, runCollidedQuotesCli, type OpenCollidedQuotes } from "../../apps/runner/src/collided-quotes-cli.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";

let fixture: ContentRunFixture;
let logins: RlsLogins | undefined;
/** The command's own pool on the same database: read-only, with a statement timeout, holding the fixture's key store. */
let pool: Pool;
const db = (): Pool => fixture.database.pool;

const SHORT = "Bugetul crește cu 5%";
const QUOTING = `Ministrul a spus: "${SHORT}`;
const POINT = "Romania are 19 milioane de locuitori";
const NOTE = `Sursa spune "${POINT}`;
const LONG = `${"Portul numără bărcile de iarnă în fiecare dimineață a sezonului și le găsește pe jumătate goale ".repeat(2)}în cele mai multe zile.`;
const POSITION = "Bugetul va crește anul viitor.";
const CITING = `${"Raportul guvernului, publicat în noiembrie, arată cifrele pe fiecare minister în parte. ".repeat(2)}El citează "${SHORT}`;
const SECRETS = ["Bugetul", "Ministrul", "Romania", "Sursa", "Portul", "harbour.example.org", "Raportul", "Cât crește"];

let reply: string;
let position: string;
let point: string;

/** An AI's saved reply, sealed by the ledger's own writer, and the position and point the graph's writer makes from it. */
async function arguing(runId: string): Promise<void> {
  reply = randomUUID();
  await new LedgerRepository(db()).appendRawArtifact({ artifactId: reply, attemptId: randomUUID(), runId, providerRef: "provider:a",
    provider: "test-layer", model: "model-a", maker: "maker-a", modelVersion: "v1", parseStatus: "PARSED",
    rawText: JSON.stringify({ position: POSITION, points: [{ text: CITING }] }), metadata: {},
    inputHash: "1".repeat(64), contractHash: "2".repeat(64), contentHash: "3".repeat(64) });
  [position, point] = await new GraphRepository(db()).withGraphWrite(runId, async (writer) => {
    const root = await writer.addNode({ runId, claimType: "unknown", generationStatus: "complete", pathStatus: "active", explorationDecision: "continue",
      wayOfKnowing: "REASONING", locator: null, valueLaden: false, statementText: POSITION, parentNodeId: null, childKind: null, siblingOrdinal: 0,
      provenanceRef: reply });
    const child = await writer.addNode({ runId, claimType: "unknown", generationStatus: "complete", pathStatus: "active", explorationDecision: "continue",
      wayOfKnowing: "LOOKED_UP", locator: "S1-1", valueLaden: false, statementText: CITING, parentNodeId: root, childKind: "support", siblingOrdinal: 1,
      provenanceRef: reply });
    return [root, child] as const;
  });
}

let debate: string;
let deleted: string;

/** The web step as the runner stores it: one search, two pages, reader 1's note on the first, the extracts and their short quotes. */
async function webStep(runId: string): Promise<void> {
  const ports = await postgresWebStepPorts(db(), runId);
  try {
    const { store, cipher, retention } = ports;
    const searchId = webStepRowId(runId, "search", "group-0", "for");
    expect(await store.recordSearch({ runId, searchId, pathRef: "p1", side: "for", languageKind: "local", language: "ro", country: "RO",
      lookBack: "3y", outcome: "FOUND", chargeMicros: 1_000, resultCount: 2,
      words: cipher.seal(WEB_EVIDENCE_CARRIERS.search, searchId, { query: "buget crestere" }) })).toBe("RECORDED");
    const pages = ["harbour.example.org", "budget.example.org"].map((site) => webStepRowId(runId, "page", site));
    for (const [at, pageId] of pages.entries()) {
      const site = at === 0 ? "harbour.example.org" : "budget.example.org";
      expect(await store.recordPage({ runId, pageId, searchId, rank: at + 1, readDepth: "whole", text: null,
        about: cipher.seal(WEB_EVIDENCE_CARRIERS.page, pageId, { url: `https://${site}/a`, site, title: `Ce spune ${site}`, date: "2026-12-01" }) }))
        .toBe("RECORDED");
    }
    const readingId = webStepRowId(runId, "reading", pages[0]!, "1");
    expect(await store.recordReading({ runId, readingId, pageId: pages[0]!, reader: 1, maker: "maker-a", outcome: "READ", grade: 3,
      line: cipher.seal(WEB_EVIDENCE_CARRIERS.reading, readingId, { line: "Adds the counts.", language: "ro", note: NOTE }), settingsVersion: 4 }))
      .toBe("RECORDED");
    const extracts = [["S1-1", SHORT, pages[0]!], ["S1-2", QUOTING, pages[1]!], ["S1-3", LONG, pages[1]!], ["S1-4", POINT, pages[0]!]] as const;
    for (const [label, quote, pageId] of extracts) {
      const extractId = webStepRowId(runId, "extract", label);
      expect(await store.recordExtract({ runId, extractId, pageId, label, foundBy: [1],
        quote: cipher.seal(WEB_EVIDENCE_CARRIERS.extract, extractId, { quote }) })).toBe("RECORDED");
      expect(await retention!.recordShownQuote(runId, extractId,
        cipher.seal(WEB_SHOWN_QUOTE_CARRIER, extractId, { quote: cutQuoteAtWordEdge(quote) }))).toBe("RECORDED");
    }
  } finally {
    await ports.close();
  }
}

/**
 * The passage sweep's wipe, once nothing runs on the debate: its one work item ended FAILED, as the debate did. The passages go;
 * the short quotes, the pages and the notes stay.
 */
async function sweep(runId: string): Promise<void> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
      VALUES ($1,'fixture','[]'::jsonb,$2,'FAILED','RUNNER_EXECUTION_FAILED',900001)`, [runId, `fixture:${runId}`]);
    await client.query("COMMIT");
  } finally {
    client.release();
  }
  expect(await new PostgresPassageRetentionRepository(db()).wipe(runId, "NOTHING_RUNS")).toMatchObject({ outcome: "WIPED", extracts: 4 });
}

/** Everything the command could have changed, as one digest per table. */
async function snapshot(): Promise<unknown[]> {
  const digest = (table: string, order: string): string =>
    `(SELECT pg_catalog.md5(COALESCE(pg_catalog.string_agg(t::text, '|' ORDER BY ${order}), '')) FROM ${table} AS t)`;
  return (await db().query(`SELECT ${digest("identity.web_shown_quote", "t.extract_id")} AS quotes,
      ${digest("identity.web_extract", "t.extract_id")} AS extracts, ${digest("identity.web_page", "t.page_id")} AS pages,
      ${digest("identity.web_reading", "t.reading_id")} AS readings, ${digest("identity.web_search", "t.search_id")} AS searches,
      ${digest("identity.web_passage_wipe", "t::text")} AS wipes, ${digest("core.run", "t.run_id")} AS runs,
      ${digest("core.node", "t.node_id")} AS nodes, ${digest("ledger.raw_artifact", "t.raw_artifact_id")} AS replies`)).rows;
}

/** The command over the real read and the real opening; `opened` counts the debates it opened. */
async function command(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string; opened: number }> {
  let opened = 0;
  const realOpening = openKeptWebTextsOn(pool);
  const open: OpenCollidedQuotes = async (dryRun) => ({
    source: new PostgresCollidedQuotesSource(pool),
    openTexts: dryRun ? null : async (runId, read) => { opened += 1; return realOpening(runId, read); },
    close: async () => undefined
  });
  const stdout: string[] = [], stderr: string[] = [];
  const code = await runCollidedQuotesCli(args, { stdout: (text) => { stdout.push(text); }, stderr: (text) => { stderr.push(text); } }, open);
  return { code, stdout: stdout.join(""), stderr: stderr.join(""), opened };
}

beforeAll(async () => {
  fixture = await startContentRunFixture("collided-quotes");
  debate = await fixture.createEncryptedRun("Cât crește bugetul?");
  deleted = await fixture.createEncryptedRun("Câte bărci pleacă iarna?");
  await webStep(debate);
  await webStep(deleted);
  await arguing(debate);
  await sweep(debate);
  await fixture.eraseRunContent(deleted);
  // The command's own pool on the runner's production login, held to it as on the host.
  logins = await provisionRlsLogins(fixture.database);
  pool = await openCollidedQuotesPool((await logins.production()).url("runner-runtime"), true);
  configureContentEncryption(pool, fixture.cipher);
}, 600_000);

afterAll(async () => {
  await pool?.end();
  await logins?.end();
  await fixture?.stop();
});

describe("the collided quotes over a real database", () => {
  it("opens the kept short quotes under the debate's key and finds the planted collisions in the web texts and in a point and its reply, each confirmed by the real check", async () => {
    const before = await snapshot();
    const { code, stdout, stderr, opened } = await command([debate]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(opened).toBe(1);
    const lines = stdout.split("\n");
    expect(lines[0]).toBe(`Collided quotes for debate ${debate}: the kept texts of its web step that fit the shapes that made the passage swap refuse a prompt.`);
    expect(lines[1]).toBe("Kept: 4 quotes under 4 labels, from 2 pages (2 pages stored) | 0 whole passages still stored, "
      + "3 short quotes that are their whole passage, 1 short quote that is only its start, 0 empty | "
      + "12 other texts of the web step (page titles, sites, links and dates, the readers' notes and leads, search words)");
    expect(lines[2]).toBe("The debate's own texts: the question | 1 position and 1 point | 1 saved reply read (2 values), "
      + "0 web readers' replies not there (taken by the passage sweep), 0 with no text | 0 start paths (0 texts) | "
      + "not read: the map's chosen words and the reviews' reasons");
    expect(lines[3]).toContain("kind 1 (a kept text ends with a straight quotation mark and a whole quote): 3 |");
    expect(lines[3]).toContain("kind 2 (a quote ends with a straight quotation mark and another quote): 1 |");
    expect(lines[3]).toContain("kind 3 (a one-word quote breaks the prompt's envelope): 0 | 4 sure, 0 possible");
    expect(lines[4]).toBe("All 3 whole quotes and 17 other texts in one prompt, held in label order: the swap before the fix refused (PROVIDER_PAGE_TEXT_UNPLACED); today's swap passed.");
    const page = (site: string): string => webStepRowId(debate, "page", site);
    const mark = Array.from(CITING).length - Array.from(SHORT).length;
    expect(stdout).toContain(`1. Kind 1, sure: the point ${point} (support of ${position}, under the position ${position}, by maker-a) ends with a straight quotation mark and S1-1.\n`
      + `   the point's words: ${String(Array.from(CITING).length)} characters; the quotation mark at character ${String(mark)}\n`
      + `   S1-1: page ${page("harbour.example.org")}, 20 characters, a short quote that is its whole passage\n`
      + "   The swap before the fix: refused (PROVIDER_PAGE_TEXT_UNPLACED). Today's swap: passed.");
    expect(stdout).toContain(`2. Kind 1, sure: the reply ${reply} (maker-a), its value reply.points.1.text ends with a straight quotation mark and S1-1.`);
    expect(stdout).toContain(`3. Kind 1, sure: the reader1.note of ${page("harbour.example.org")} ends with a straight quotation mark and S1-4.`);
    expect(stdout).toContain("4. Kind 2, sure: S1-2 ends with a straight quotation mark and S1-1.");
    expect(stdout).toContain(`   S1-2: page ${page("budget.example.org")}, 39 characters, a short quote that is its whole passage; the quotation mark at character 19`);
    expect(stdout).toContain("   The swap before the fix: refused (PROVIDER_PAGE_TEXT_UNPLACED) with S1-1 held first; passed with S1-2 held first. In label order S1-1 comes first.");
    for (const secret of SECRETS) expect(stdout, secret).not.toContain(secret);
    expect(await snapshot()).toEqual(before);
  });

  it("prints the texts only when asked, each cut to 120 characters", async () => {
    const { code, stdout } = await command([debate, "--show-texts"]);
    expect(code).toBe(0);
    expect(stdout).toContain(`   S1-2 reads ${JSON.stringify(QUOTING)}`);
    expect(stdout).toContain(`   S1-1 reads ${JSON.stringify(SHORT)}`);
    expect(stdout).toContain(`   reader1.note reads ${JSON.stringify(NOTE)}`);
    // The point is longer than 120 characters: only a cut around its quotation mark, said to be one.
    const total = Array.from(CITING).length;
    expect(stdout).toContain(`   the point's words reads ${JSON.stringify(Array.from(CITING).slice(total - 120).join(""))} `
      + `(a cut: characters ${String(total - 119)} to ${String(total)} of ${String(total)}, around the quotation mark)`);
    // The long passage is a candidate of nothing: its words are not printed even then.
    expect(stdout).not.toContain("Portul");
  });

  it("a dry run counts the kept rows and opens nothing", async () => {
    const before = await snapshot();
    const { code, stdout, opened } = await command([debate, "--dry-run"]);
    expect(code).toBe(0);
    expect(opened).toBe(0);
    expect(stdout).toBe(`Collided quotes for debate ${debate}, dry run: nothing was opened.\n`
      + "Kept: 4 short quotes under 4 labels, from 2 pages | 0 passages still stored | 2 pages, 1 reading, 1 search stored\n"
      + "The debate's own rows: the question | 2 points (positions included) | 1 saved reply, 0 web readers' replies still in their store | 0 start paths\n");
    expect(await snapshot()).toEqual(before);
  });

  it("a deleted debate is one plain line and exit 0", async () => {
    const { code, stdout, stderr } = await command([deleted]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toBe(`Debate ${deleted}: its texts cannot be opened (PRIVATE_CONTENT_ERASED). Its key is gone or it was deleted, so nothing of it can be compared.\n`);
    // An id that names no live debate reads nothing at all, and opens nothing.
    const unknown = "44444444-4444-4444-8444-444444444444";
    const none = await command([unknown]);
    expect(none).toEqual({ code: 0, stderr: "", opened: 0,
      stdout: `Debate ${unknown}: no web texts can be read. It was deleted, it is not a live private debate, or the id names no debate.\n` });
  });

  it("reads only on read-only connections, and a write inside its transaction is refused", async () => {
    await expect(assertCollidedQuotesConnection(pool, false)).resolves.toBeUndefined();
    await expect(assertCollidedQuotesConnection(db(), false)).rejects.toThrowError(/^COLLIDED_QUOTES_CONNECTION_NOT_READ_ONLY$/u);
    // On the command's connection, and on a connection that is not read-only by default: the transaction itself refuses a write.
    for (const owner of [pool, db()]) {
      const client = await owner.connect();
      try {
        await beginCollidedQuotesRead(client);
        await expect(client.query("UPDATE identity.web_shown_quote SET label = label WHERE run_id = $1", [debate]))
          .rejects.toThrowError(/read-only transaction/u);
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    }
  });
});
