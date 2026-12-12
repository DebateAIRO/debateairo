import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { WEB_EVIDENCE_CARRIERS, WEB_SHOWN_QUOTE_CARRIER, type WebEvidenceRead, type WebShownQuoteRead } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { PROVIDER_PAGE_TEXT_UNPLACED } from "@debateai/providers";
import {
  COLLIDED_QUOTES_PASSED,
  checkBeforeTheFix,
  checkToday,
  compareLabels,
  debateTextsOf,
  findQuoteCollisions,
  holdingOfShownQuote,
  keptWebTextsOf,
  packPrompt,
  parseCollidedQuotesArgs,
  quoteAfterMark,
  renderCollidedQuotes,
  type CollidedQuotesRead,
  type DebateRows,
  type HeldQuote,
  type KeptWebTexts,
  type OtherText
} from "../../apps/runner/src/collided-quotes.js";
import { runCollidedQuotesCli, type OpenCollidedQuotes } from "../../apps/runner/src/collided-quotes-cli.js";

/**
 * The owner's collided quotes, `pnpm ops:collided-quotes <run id>`: one debate's kept web texts searched for the three shapes
 * that made the passage swap refuse a prompt before it took only whole texts, sure ones confirmed by the real frame builder and
 * the real swap back. Everything here is made up and runs without a database; the real read and opening under a debate's key are
 * in tests/integration/collided-quotes-database.test.ts.
 */

const RUN = "33333333-3333-4333-8333-333333333333";
const PAGE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PAGE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
let ids = 0;
const nextId = (): string => `11111111-1111-4111-8111-${String(++ids).padStart(12, "0")}`;

function quote(label: string, text: string, holding: HeldQuote["holding"] = holdingOfShownQuote(text), pageId = PAGE_A): HeldQuote {
  return Object.freeze({ label, extractId: nextId(), pageId, text, holding });
}
const note = (text: string, ownerId = PAGE_B): OtherText =>
  Object.freeze({ kind: "WEB", name: "reader1.note", ownerId, text, about: `the reader1.note of ${ownerId}` });
const kept = (quotes: readonly HeldQuote[], others: readonly OtherText[] = []): KeptWebTexts =>
  Object.freeze({ quotes: [...quotes].sort((one, other) => compareLabels(one.label, other.label)), others, pagesStored: 2 });

const SHORT = "Bugetul crește cu 5%";
const QUOTING = `Ministrul a spus: "${SHORT}`;
const POINT = "Romania are 19 milioane de locuitori";

describe("the arguments", () => {
  it("take one run id and the two flags, each once, and not both flags", () => {
    expect(parseCollidedQuotesArgs([RUN])).toEqual({ runId: RUN, showTexts: false, dryRun: false });
    expect(parseCollidedQuotesArgs([RUN.toUpperCase(), "--show-texts"])).toEqual({ runId: RUN, showTexts: true, dryRun: false });
    expect(parseCollidedQuotesArgs(["--dry-run", RUN])).toEqual({ runId: RUN, showTexts: false, dryRun: true });
    for (const bad of [[], ["not-an-id"], [RUN, RUN], [RUN, "--show-texts", "--show-texts"], [RUN, "--dry-run", "--show-texts"], [RUN, "--max"]]) {
      expect(parseCollidedQuotesArgs(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("put labels in the packs' order: path, then number", () => {
    expect(["S2-1", "S1-10", "S1-2", "x", "S1-1"].sort(compareLabels)).toEqual(["S1-1", "S1-2", "S1-10", "S2-1", "x"]);
  });
});

describe("where a text ends with a straight quotation mark and a quote", () => {
  it("is sure only when both texts are whole, and then exact", () => {
    expect(quoteAfterMark(QUOTING, true, SHORT, true)).toEqual([{ at: QUOTING.indexOf("\""), sure: true }]);
    expect(quoteAfterMark(`${QUOTING}"`, true, SHORT, true)).toEqual([]);
    expect(quoteAfterMark(`Ministrul a spus: "${SHORT} azi`, true, SHORT, true)).toEqual([]);
    expect(quoteAfterMark(`"${SHORT}`, true, SHORT, true)).toEqual([{ at: 0, sure: true }]);
    expect(quoteAfterMark(QUOTING, true, "", true)).toEqual([]);
  });

  it("is possible when the kept start of one text fits and the rest of it is gone", () => {
    // The quote is only a start: the text goes on past it after the mark.
    expect(quoteAfterMark(QUOTING, true, "Bugetul", false)).toEqual([{ at: QUOTING.indexOf("\""), sure: false }]);
    expect(quoteAfterMark(QUOTING, true, "Bugetul scade", false)).toEqual([]);
    // The longer text is only a start: what follows its mark must agree with the quote, which goes on past it.
    expect(quoteAfterMark("Ministrul a spus: \"Bugetul cre", false, SHORT, true)).toEqual([{ at: 18, sure: false }]);
    expect(quoteAfterMark("Ministrul a spus: \"Bugetul scade", false, SHORT, true)).toEqual([]);
    expect(quoteAfterMark("Ministrul a spus: \"", false, SHORT, true)).toEqual([]);
    // Both only starts: they agree as far as both go.
    expect(quoteAfterMark("Ministrul a spus: \"Bugetul cre", false, "Bugetul", false)).toEqual([{ at: 18, sure: false }]);
  });
});

describe("the three kinds, confirmed by the real check", () => {
  it("kind 2: a quote ending with a quotation mark and another quote trips the swap before the fix only when the shorter is held first", () => {
    const short = quote("S1-1", SHORT), quoting = quote("S1-2", QUOTING);
    const search = findQuoteCollisions(kept([short, quoting]));
    expect(search.collisions).toHaveLength(1);
    const [found] = search.collisions;
    expect(found).toMatchObject({ kind: 2, sure: true, ends: { quote: quoting }, quote: short, at: QUOTING.indexOf("\"") });
    expect(found!.check).toEqual({ quoteFirst: PROVIDER_PAGE_TEXT_UNPLACED, endsFirst: COLLIDED_QUOTES_PASSED, today: COLLIDED_QUOTES_PASSED });
    // Held in label order the shorter comes first: together they trip it; today's swap takes them.
    expect(search.together).toEqual({ quotes: 2, others: 0, before: PROVIDER_PAGE_TEXT_UNPLACED, today: COLLIDED_QUOTES_PASSED });
  });

  it("kind 1: a kept text ending with a quotation mark and a whole quote trips it", () => {
    const point = quote("S2-1", POINT, "PASSAGE", PAGE_B);
    const search = findQuoteCollisions(kept([point], [note(`Sursa spune "${POINT}`), note("A plain note.")]));
    expect(search.collisions).toHaveLength(1);
    expect(search.collisions[0]).toMatchObject({ kind: 1, sure: true, ends: { other: { text: `Sursa spune "${POINT}` } }, quote: point, at: 12,
      check: { quoteFirst: PROVIDER_PAGE_TEXT_UNPLACED, endsFirst: null, today: COLLIDED_QUOTES_PASSED } });
    expect(search.together.before).toBe(PROVIDER_PAGE_TEXT_UNPLACED);
  });

  it.each(["content", "fields", "name", "sources"])("kind 3: the one-word quote %j alone breaks the prompt's envelope", (word) => {
    const search = findQuoteCollisions(kept([quote("S1-1", word), quote("S1-2", "The pier opened in May.")]));
    expect(search.collisions).toHaveLength(1);
    expect(search.collisions[0]).toMatchObject({ kind: 3, sure: true, ends: null, at: null, quote: { label: "S1-1" } });
    expect(search.collisions[0]!.check!.quoteFirst).toMatch(/^PROMPT_FRAME_/u);
    expect(search.collisions[0]!.check!.today).toBe(COLLIDED_QUOTES_PASSED);
  });

  it("kind 3, possible: a one-word quote shaped like a field name breaks only a prompt with such a field", () => {
    const search = findQuoteCollisions(kept([quote("S1-1", "verdict")]));
    expect(search.collisions).toEqual([expect.objectContaining({ kind: 3, sure: false, check: null })]);
    expect(search.together.before).toBe(COLLIDED_QUOTES_PASSED);
  });

  it("a candidate with only the start of a passage is possible, and never put to the check", () => {
    const cut = quote("S1-1", "Ministrul a spus: \"Bugetul crește…");
    expect(cut.holding).toBe("START");
    const search = findQuoteCollisions(kept([cut, quote("S1-2", SHORT)]));
    expect(search.collisions).toEqual([expect.objectContaining({ kind: 2, sure: false, check: null, at: 18 })]);
    // The joint check holds the whole texts only.
    expect(search.together).toMatchObject({ quotes: 1, before: COLLIDED_QUOTES_PASSED });
  });

  it("a clean set has no candidate, and the joint check passes before the fix and today", () => {
    const clean = [quote("S1-1", "They said \"yes\" and left."), quote("S1-2", "The pier \"opened\" in May."),
      quote("S1-3", "C:\\docs\\\"draft\" ends with a backslash\\"), quote("S2-1", "Ferries ran at dawn, every day of the winter."),
      quote("S2-2", "A long passage that was cut at a word edge…"), quote("S2-3", "2030")];
    const search = findQuoteCollisions(kept(clean, [note("Reader one: the page counts boats."), note("Winter at port.example.org")]));
    expect(search.collisions).toEqual([]);
    expect(search.together).toEqual({ quotes: 5, others: 2, before: COLLIDED_QUOTES_PASSED, today: COLLIDED_QUOTES_PASSED });
  });

  it("the checks are the real ones: the smallest prompt is a real framed prompt, and today's swap gives it back", () => {
    const short = quote("S1-1", SHORT), quoting = quote("S1-2", QUOTING);
    const packet = packPrompt([quoting], []);
    const refs = new Map([[`web-extract-text:${short.extractId}`, SHORT], [`web-extract-text:${quoting.extractId}`, QUOTING]]);
    expect(checkBeforeTheFix(packet, refs)).toBe(PROVIDER_PAGE_TEXT_UNPLACED);
    expect(checkToday(packet, refs)).toBe(COLLIDED_QUOTES_PASSED);
    expect(() => packPrompt([], [], "Not A Field")).toThrowError(/framed material field name/u);
  });
});

describe("the kept texts", () => {
  const ENVELOPE = Object.freeze({ v: 1 as const, keyId: "fixture-key", nonce: "AAAA", ct: "YQ==", tag: "AAAA" });
  const extractId = nextId(), shownOnly = nextId(), readingId = nextId(), searchId = nextId();
  const evidence = {
    searches: [{ search_id: searchId, path_ref: "p1", side: "for", language_kind: "english", language: "en", country: null, look_back: "3y",
      outcome: "FOUND", charge_micros: 1, result_count: 2, searched_at: "", content: ENVELOPE }],
    pages: [{ page_id: PAGE_A, search_id: searchId, rank: 1, read_depth: "whole", text_chars: null, text_digest: null, found_at: "",
      content: ENVELOPE, text_state: "WIPED" }],
    readings: [{ reading_id: readingId, page_id: PAGE_A, reader: 1, maker: "m", outcome: "READ", grade: 3, read_at: "", content: ENVELOPE }],
    extracts: [{ extract_id: extractId, page_id: PAGE_A, path_ref: "p1", label: "S1-1", found_by: [1], created_at: "", content: ENVELOPE }],
    picks: [], packs: [], researched: []
  } as unknown as WebEvidenceRead;
  const shown = [
    { extract_id: extractId, page_id: PAGE_A, path_ref: "p1", label: "S1-1", found_by: [1], created_at: "", content: ENVELOPE },
    { extract_id: shownOnly, page_id: PAGE_A, path_ref: "p1", label: "S1-2", found_by: [1], created_at: "", content: ENVELOPE }
  ] as unknown as WebShownQuoteRead[];
  const opened = new Map<string, unknown>([
    [`${WEB_EVIDENCE_CARRIERS.extract}/${extractId}`, { quote: "The whole passage, still stored, longer than its quote." }],
    [`${WEB_SHOWN_QUOTE_CARRIER}/${extractId}`, { quote: "The whole passage…" }],
    [`${WEB_SHOWN_QUOTE_CARRIER}/${shownOnly}`, { quote: "Only the start of a passage…" }],
    [`${WEB_EVIDENCE_CARRIERS.page}/${PAGE_A}`, { url: "https://port.example.org/w", site: "port.example.org", title: "Winter", date: null }],
    [`${WEB_EVIDENCE_CARRIERS.reading}/${readingId}`, { line: "Adds counts.", language: "en", note: "The page says \"boats" }],
    [`${WEB_EVIDENCE_CARRIERS.search}/${searchId}`, { query: "winter boats" }]
  ]);

  it("take each label's passage while stored, else its shown quote, and every other text by its place", () => {
    const texts = keptWebTextsOf(evidence, shown, (carrier, id) => opened.get(`${carrier}/${id}`));
    expect(texts.quotes.map((one) => [one.label, one.holding, one.text])).toEqual([
      ["S1-1", "PASSAGE", "The whole passage, still stored, longer than its quote."],
      ["S1-2", "START", "Only the start of a passage…"]]);
    expect(texts.others.map((other) => [other.name, other.ownerId, other.text])).toEqual([
      ["page.url", PAGE_A, "https://port.example.org/w"], ["page.site", PAGE_A, "port.example.org"], ["page.title", PAGE_A, "Winter"],
      ["reader1.line", PAGE_A, "Adds counts."], ["reader1.language", PAGE_A, "en"], ["reader1.note", PAGE_A, "The page says \"boats"],
      ["search.query", searchId, "winter boats"]]);
    expect(texts.pagesStored).toBe(1);
  });
});

describe("the debate's own texts", () => {
  const ENVELOPE = Object.freeze({ v: 1 as const, keyId: "fixture-key", nonce: "AAAA", ct: "YQ==", tag: "AAAA" });
  const ROOT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", POINT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const OWN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", READER = "ffffffff-ffff-4fff-8fff-ffffffffffff", SWEPT = "abababab-abab-4bab-8bab-abababababab";
  const LONG_POINT = `${"Analiza arată că populația scade de la an la an în toate regiunile țării. ".repeat(3)}Sursa spune "${POINT}`;
  const rows: DebateRows = {
    question: { question_line: null, content_ciphertext: ENVELOPE },
    nodes: [
      { node_id: ROOT, claim_text: null, content_ciphertext: ENVELOPE, parent_node_id: null, child_kind: null, generation_status: "complete", maker: "maker-a" },
      { node_id: POINT_ID, claim_text: null, content_ciphertext: ENVELOPE, parent_node_id: ROOT, child_kind: "support", generation_status: "complete", maker: "maker-b" }
    ],
    replies: [
      { raw_artifact_id: OWN, raw_text: null, content_ciphertext: ENVELOPE, maker: "maker-b" },
      { raw_artifact_id: READER, raw_text: null, content_ciphertext: ENVELOPE, maker: "maker-c" },
      { raw_artifact_id: SWEPT, raw_text: null, content_ciphertext: ENVELOPE, maker: "maker-c" }
    ],
    webReplies: [{ artifact_id: READER, content: ENVELOPE as never }],
    paths: [{ path_id: "b1", content: ENVELOPE as never }]
  };
  const opened = new Map<string, unknown>([
    [`core.run/${RUN}`, { questionLine: "Câți locuitori are România?", askContract: {} }],
    [`core.node/${ROOT}`, { claimText: "România are mai puțini locuitori." }],
    [`core.node/${POINT_ID}`, { claimText: LONG_POINT }],
    [`ledger.raw_artifact/${OWN}`, { rawText: "```json\n" + JSON.stringify({ points: [{ text: LONG_POINT }] }) + "\n```", parseErrorDetail: null }],
    [`ledger.raw_artifact/${READER}`, { rawText: `web-reply-text:${READER}`, parseErrorDetail: null }],
    [`ledger.raw_artifact/${SWEPT}`, { rawText: `web-reply-text:${SWEPT}`, parseErrorDetail: null }],
    [`identity.web_reply_text/${READER}`, JSON.stringify({ extracts: [{ quote: "Plain reader words." }] })],
    [`core.start_path/b1`, { title: "Populația", question: "Scade populația?", viewpoints: [{ title: null, question: "De ce?" }], ownWords: [] }]
  ]);
  const read = debateTextsOf(RUN, rows, (carrier, id) => opened.get(`${carrier}/${id}`));

  it("reads the question, the points with their position and AI, each saved reply's values, the start paths, and counts what was not there", () => {
    expect(read.counts).toEqual({ question: 1, positions: 1, points: 1, replies: 2, repliesGone: 1, repliesUnread: 0, paths: 1 });
    expect(read.texts.map((text) => [text.kind, text.about])).toEqual([
      ["QUESTION", "the question"],
      ["POINT", `the position ${ROOT} (a root, by maker-a)`],
      ["POINT", `the point ${POINT_ID} (support of ${ROOT}, under the position ${ROOT}, by maker-b)`],
      ["REPLY", `the reply ${OWN} (maker-b), its value reply.points.1.text`],
      ["REPLY", `the reply ${READER} (maker-c), its value reply.extracts.1.quote`],
      ["PATH", "the path b1, its title"], ["PATH", "the path b1, its question"], ["PATH", "the path b1, its viewpoints.1.question"]]);
  });

  it("a point and a saved reply ending with a quotation mark and a whole quote are sure kind 1 candidates; the words show only as a cut around the mark", () => {
    const point = quote("S1-1", POINT);
    const texts = { quotes: [point], others: read.texts, pagesStored: 1, debate: read.counts };
    const search = findQuoteCollisions(texts);
    expect(search.collisions.map((one) => [one.kind, one.sure, one.ends !== null && "other" in one.ends ? one.ends.other.kind : null, one.check?.quoteFirst]))
      .toEqual([[1, true, "POINT", PROVIDER_PAGE_TEXT_UNPLACED], [1, true, "REPLY", PROVIDER_PAGE_TEXT_UNPLACED]]);
    const quiet = renderCollidedQuotes({ runId: RUN, showTexts: false, dryRun: false }, texts, search);
    expect(quiet.split("\n")[2]).toBe("The debate's own texts: the question | 1 position and 1 point | 2 saved replies read (2 values), "
      + "1 web readers' replies not there (taken by the passage sweep), 0 with no text | 1 start path (3 texts) | not read: the map's chosen words and the reviews' reasons");
    const mark = Array.from(LONG_POINT).length - Array.from(POINT).length;
    expect(quiet).toContain(`1. Kind 1, sure: the point ${POINT_ID} (support of ${ROOT}, under the position ${ROOT}, by maker-b) ends with a straight quotation mark and S1-1.`);
    expect(quiet).toContain(`   the point's words: ${String(Array.from(LONG_POINT).length)} characters; the quotation mark at character ${String(mark)}`);
    for (const word of ["Analiza", "Sursa", "Câți", "Populația"]) expect(quiet, word).not.toContain(word);
    const shown = renderCollidedQuotes({ runId: RUN, showTexts: true, dryRun: false }, texts, search);
    const total = Array.from(LONG_POINT).length;
    expect(shown).toContain(`   the point's words reads ${JSON.stringify(Array.from(LONG_POINT).slice(total - 120).join(""))} (a cut: characters ${String(total - 119)} to ${String(total)} of ${String(total)}, around the quotation mark)`);
  });

  it("with only the start of the quote kept, the same point is a possible candidate, never put to the check", () => {
    const cut = quote("S1-1", "Romania are 19 milioane…");
    const search = findQuoteCollisions({ quotes: [cut], others: read.texts, pagesStored: 1, debate: read.counts });
    expect(search.collisions.map((one) => [one.kind, one.sure, one.check])).toEqual([[1, false, null], [1, false, null]]);
  });
});

describe("the report", () => {
  const short = quote("S1-1", SHORT), quoting = quote("S1-2", QUOTING, "PASSAGE"), long = quote("S2-1", `${"Lung ".repeat(40)}sfârșit`, "PASSAGE");
  const texts = kept([short, quoting, long], [note("A plain note.")]);
  const search = findQuoteCollisions(texts);

  it("puts counts first, then each candidate by labels, page ids and positions, and no word of a text", () => {
    const out = renderCollidedQuotes({ runId: RUN, showTexts: false, dryRun: false }, texts, search);
    const lines = out.split("\n");
    expect(lines[1]).toBe(`Kept: 3 quotes under 3 labels, from 1 page (2 pages stored) | 2 whole passages still stored, 1 short quote that is its whole passage, 0 short quotes that are only their start, 0 empty | 1 other text of the web step (page titles, sites, links and dates, the readers' notes and leads, search words)`);
    expect(lines[2]).toBe("The debate's own texts: not read.");
    expect(lines[3]).toContain("kind 1 (a kept text ends with a straight quotation mark and a whole quote): 0 | kind 2 (a quote ends with a straight quotation mark and another quote): 1 | kind 3 (a one-word quote breaks the prompt's envelope): 0 | 1 sure, 0 possible");
    expect(lines[4]).toBe("All 3 whole quotes and 1 other text in one prompt, held in label order: the swap before the fix refused (PROVIDER_PAGE_TEXT_UNPLACED); today's swap passed.");
    expect(out).toContain("1. Kind 2, sure: S1-2 ends with a straight quotation mark and S1-1.");
    expect(out).toContain(`   S1-2: page ${PAGE_A}, 39 characters, the whole passage, still stored; the quotation mark at character 19`);
    expect(out).toContain(`   S1-1: page ${PAGE_A}, 20 characters, a short quote that is its whole passage`);
    expect(out).toContain("   The swap before the fix: refused (PROVIDER_PAGE_TEXT_UNPLACED) with S1-1 held first; passed with S1-2 held first. In label order S1-1 comes first.");
    expect(out).toContain("Found: 1 candidate, 1 sure and 0 possible.");
    expect(out).toContain("Texts are not shown; add --show-texts");
    for (const word of ["Bugetul", "Ministrul", "Lung", "plain note"]) expect(out, word).not.toContain(word);
  });

  it("prints the candidates' texts only with --show-texts, each cut to 120 characters and written exactly", () => {
    const out = renderCollidedQuotes({ runId: RUN, showTexts: true, dryRun: false }, texts, search);
    expect(out).toContain(`   S1-2 reads ${JSON.stringify(QUOTING)}`);
    expect(out).toContain(`   S1-1 reads ${JSON.stringify(SHORT)}`);
    expect(out).not.toContain("Lung");
    const pair = kept([quote("S1-1", "End."), quote("S1-2", `${"x".repeat(130)}"End.`, "PASSAGE")]);
    const cut = renderCollidedQuotes({ runId: RUN, showTexts: true, dryRun: false }, pair, findQuoteCollisions(pair));
    expect(cut).toContain(`   S1-2 reads ${JSON.stringify("x".repeat(120))} (cut here)`);
  });

  it("says plainly when nothing fits, and that this proves nothing", () => {
    const none = kept([quote("S1-1", "A plain sentence.")]);
    const out = renderCollidedQuotes({ runId: RUN, showTexts: false, dryRun: false }, none, findQuoteCollisions(none));
    expect(out).toContain("Found: none. No kept text fits the three shapes; the collision may lie in what is not kept, so this does not show that no two texts collided.");
    expect(out).toContain("Not kept, so not searched:");
  });
});

describe("the command", () => {
  const LIVE: CollidedQuotesRead = Object.freeze({
    evidence: { searches: [], pages: [], readings: [], extracts: [], picks: [], packs: [], researched: [] } as unknown as WebEvidenceRead,
    shown: [{ extract_id: nextId(), page_id: PAGE_A, path_ref: "p1", label: "S1-1", found_by: [1], created_at: "", content: {} }] as unknown as WebShownQuoteRead[]
  });
  async function command(args: readonly string[], read: CollidedQuotesRead, openTexts: () => Promise<KeptWebTexts>): Promise<{ code: number; stdout: string; stderr: string }> {
    const stdout: string[] = [], stderr: string[] = [];
    const open: OpenCollidedQuotes = async (dryRun) => ({ source: { read: async () => read }, openTexts: dryRun ? null : openTexts, close: async () => undefined });
    const code = await runCollidedQuotesCli(args, { stdout: (text) => { stdout.push(text); }, stderr: (text) => { stderr.push(text); } }, open);
    return { code, stdout: stdout.join(""), stderr: stderr.join("") };
  }
  const never = async (): Promise<KeptWebTexts> => { throw new Error("must not open"); };

  it("a deleted debate is one plain line and exit 0", async () => {
    expect(await command([RUN], { evidence: null, shown: null }, never)).toEqual({ code: 0, stderr: "",
      stdout: `Debate ${RUN}: no web texts can be read. It was deleted, it is not a live private debate, or the id names no debate.\n` });
  });

  it.each(["RUN_CONTENT_KEY_UNRESOLVED", "PRIVATE_CONTENT_ERASED", "OWNER_REF_UNRESOLVED"])("a debate whose key is gone (%s) is one plain line and exit 0", async (code) => {
    const result = await command([RUN], LIVE, async () => { throw code === "PRIVATE_CONTENT_ERASED" ? new TypedDomainError(code, "gone") : new TypeError(code); });
    expect(result).toEqual({ code: 0, stderr: "",
      stdout: `Debate ${RUN}: its texts cannot be opened (${code}). Its key is gone or it was deleted, so nothing of it can be compared.\n` });
  });

  it("any other failure is one code on stderr, never its message", async () => {
    expect(await command([RUN], LIVE, async () => { throw new Error("secret words of a quote"); }))
      .toEqual({ code: 1, stdout: "", stderr: "COLLIDED_QUOTES_FAILED\n" });
    expect(await command([RUN], LIVE, async () => { throw new TypedDomainError("CONTENT_CIPHER_UNAVAILABLE", "x"); }))
      .toEqual({ code: 1, stdout: "", stderr: "CONTENT_CIPHER_UNAVAILABLE\n" });
    expect(await command(["--show-texts"], LIVE, never)).toEqual({ code: 2, stdout: "", stderr: "COLLIDED_QUOTES_USAGE\n" });
  });

  it("a dry run counts the clear rows and opens nothing", async () => {
    const result = await command([RUN, "--dry-run"], LIVE, never);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`Collided quotes for debate ${RUN}, dry run: nothing was opened.\nKept: 1 short quote under 1 label, from 1 page | 0 passages still stored | 0 pages, 0 readings, 0 searches stored\n`);
  });

  it("a debate that kept no quotes says so", async () => {
    const result = await command([RUN], LIVE, async () => kept([]));
    expect(result.stdout).toContain("This debate kept no quotes: there is nothing to compare.");
  });
});

describe("how it is started", () => {
  it("is a package script, reads no process environment itself, and is documented with its flag in the runbook", async () => {
    const [manifest, cli, readme] = await Promise.all([
      readFile(new URL("../../package.json", import.meta.url), "utf8"),
      readFile(new URL("../../apps/runner/src/collided-quotes-cli.ts", import.meta.url), "utf8"),
      readFile(new URL("../../deploy/vps/README.md", import.meta.url), "utf8")
    ]);
    const scripts = (JSON.parse(manifest) as { scripts: Record<string, string> }).scripts;
    expect(scripts["ops:collided-quotes"]).toBe("tsx apps/runner/src/collided-quotes-cli.ts");
    expect(cli).not.toContain(["process", "env"].join("."));
    expect(cli).toContain("loadPastRefusalReasonsEnvironment()");
    const section = readme.slice(readme.indexOf("#### Which two texts collided: the collided quotes"), readme.indexOf("#### What the runner's log says"));
    expect(section).toContain("pnpm ops:collided-quotes \"$RUN_ID\"");
    expect(section).toContain("--property=EnvironmentFile=/etc/debateai/runner.env");
    expect(section).toContain("--property=SupplementaryGroups=debateai-custody");
    expect(section.replace(/\s+/gu, " ")).toContain("A person's quotes and texts are printed only with `--show-texts`");
  });
});
