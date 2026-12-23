import { inflateSync } from "node:zlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ContractHttpError, DebateResultSchema, InvestigationReportVersionSchema, REPORT_GRAPHIC_KIND_NAMES, type Answer, type InvestigationReports, type ReportGraphic, type ReportGraphicKind, type RunTotals, type Session } from "@debateai/contract";
import { GET, HEAD } from "../../apps/ui/app/debates/[id]/report/pdf/route.js";
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../../apps/ui/lib/aiDisclosure.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { buildInvestigationReportPdfModel, type FinishedInvestigationReport } from "../../apps/ui/lib/report/investigationReportModel.js";
import { oneCompanyReportPaths } from "../../apps/ui/lib/v4/trust.js";
import { InvestigationReportDocument } from "../../apps/ui/lib/report/InvestigationReportDocument.js";
import { loadReportCatalogs, REPORT_UNPRINTABLE_LOCALES, withTotalsWords, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { renderInvestigationReportPdf } from "../../apps/ui/lib/report/renderReport.js";
import { v4ResultOf } from "../../apps/ui/lib/v4/resultModel.js";
import {
  handleInvestigationReportHeadRequest, handleInvestigationReportRequest, type InvestigationReportReader, type InvestigationReportRequestInput
} from "../../apps/ui/lib/report/reportRoute.js";
import { ReportRenderGate } from "../../apps/ui/lib/report/reportRenderGate.js";

/*
 * R22 decision 17 — the report's PDF: a plain layout for the current version, made by code from the stored version, in the
 * question's language. What the words prove: every part prints, the sources' addresses are real links, nothing beyond what the
 * version holds. What the drawing proves, for each script the site prints: real pages, no empty box (a glyph 0 is the font's
 * .notdef), its own face embedded. Arabic stays refused, as the debate's own report is. Made-up texts only.
 * Round 2 (owner, 3 Nov 2026): r2-20, each path prints ONE trust word from its points, never an outcome tag; r2-13, a Free
 * debate's PDF says "Not checked on the web.".
 */
const LINK = "https://city.example.org/ferry-ridership?year=2025";

function versionWith(text: Readonly<{ answer: string; path: string; note: string }>, over: Partial<FinishedInvestigationReport> = {}): FinishedInvestigationReport {
  return InvestigationReportVersionSchema.parse({
    report_version: 2, closed_at: "2026-10-31T10:00:00.000Z", state: "READY", written_at: "2026-10-31T10:08:00.000Z",
    answer: { segments: [text.answer] },
    story: { short_answer: text.path, what_would_change: text.note, how_it_went: [{ dig_run_id: "33333333-3333-4333-8333-333333333333", paragraph: text.note }], still_open: [text.note] },
    sources: [{ site: "city.example.org", title: "Ferry ridership", quote: text.note, line: text.path, link: LINK }],
    paths: [
      { line: text.path, summary: text.note, fate: "PARTLY_HELD", level: 0, points: [{ text: text.answer, trust: "SURE", side: "for", sources: [0] }, { text: text.note, trust: "STILL_ARGUED", side: "against", sources: [] }] },
      { line: text.note, summary: null, fate: "HELD_UP", level: 1, points: [{ text: text.path, trust: "SURE_FOR_CASE", side: "for", sources: [] }, { text: text.note, trust: "DIDNT_HOLD", side: null, sources: [] }, { text: text.answer, trust: null, side: "against", sources: [] }],
        dig: { picks: [text.note], own_words: [text.path], view: { outcome: "HELPED", reason: text.note }, changed: [text.answer] } },
      { line: text.answer, summary: null, fate: null, level: 2, points: [], dig: { picks: [text.path], own_words: [text.note], view: { outcome: "DID_NOT_HELP", reason: text.path }, changed: [] } },
      { line: text.path, summary: null, fate: "FELL", level: 3, dig: { picks: [text.note], own_words: [text.path], view: { outcome: "NOT_SETTLED", reason: text.note }, changed: [text.note] } }
    ],
    shortened: false, ...over
  }) as FinishedInvestigationReport;
}

const SCRIPTS = Object.freeze([
  { locale: "en", face: "InstrumentSans", question: "Should the city build a second pier?", answer: "The whole debate points to building it for rush hour.", path: "Partly: it helps at rush hour.", note: "Winter ridership falls by half." },
  { locale: "ro", face: "InstrumentSans", question: "Ar trebui să construim un debarcader?", answer: "Întreaga dezbatere arată spre orele de vârf; țărmul rămâne așa.", path: "Parțial: ajută la orele de vârf.", note: "Iarna călătorii scad la jumătate." },
  { locale: "ru", face: "NotoSans", question: "Нужен ли второй причал?", answer: "Все дебаты указывают на час пик.", path: "Отчасти: помогает в час пик.", note: "Зимой пассажиров вдвое меньше." },
  { locale: "el", face: "NotoSans", question: "Χρειάζεται δεύτερη προβλήτα;", answer: "Όλη η συζήτηση δείχνει τις ώρες αιχμής.", path: "Εν μέρει: βοηθά στις ώρες αιχμής.", note: "Τον χειμώνα οι επιβάτες μειώνονται." },
  { locale: "he", face: "NotoSansHebrew", question: "האם צריך מזח שני?", answer: "הדיון כולו מצביע על שעות העומס. Zoom 35%.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." },
  { locale: "hi", face: "NotoSansDevanagari", question: "क्या दूसरा घाट चाहिए?", answer: "पूरी बहस भीड़ के समय की ओर इशारा करती है।", path: "आंशिक रूप से: भीड़ के समय मदद करता है।", note: "सर्दियों में यात्री आधे रह जाते हैं।" },
  { locale: "zh", face: "NotoSansSC", question: "需要第二个码头吗?", answer: "整场辩论指向高峰时段。Zoom 35%。", path: "部分成立:高峰时段有帮助。", note: "冬季客流减少一半。" },
  { locale: "ja", face: "NotoSansJP", question: "二つ目の桟橋は必要ですか?", answer: "討論全体はラッシュ時を示しています。", path: "一部成立:ラッシュ時に役立ちます。", note: "冬の乗客数は半分に減ります。" },
  { locale: "ko", face: "NotoSansKR", question: "두 번째 부두가 필요할까요?", answer: "토론 전체는 출퇴근 시간을 가리킵니다.", path: "부분적으로: 출퇴근 시간에 도움이 됩니다.", note: "겨울 승객은 절반으로 줄어듭니다." }
] as const);

function streams(pdf: Buffer): string[] {
  const raw = pdf.toString("latin1");
  const out: string[] = [];
  const marker = /stream\r?\n/gu;
  let match: RegExpExecArray | null;
  while ((match = marker.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    try { out.push(inflateSync(pdf.subarray(start, end)).toString("latin1").toLowerCase()); } catch { /* not a deflate stream */ }
  }
  return out;
}
function drawnGlyphs(pdf: Buffer): string[] {
  return streams(pdf).flatMap((stream) => Array.from(stream.matchAll(/\[([^\]]*)\]\s*tj/gu)).flatMap((array) =>
    Array.from(array[1]!.matchAll(/<([0-9a-f]*)>/gu)).flatMap((hex) => hex[1]!.match(/.{4}/gu) ?? [])));
}
/** An Info dictionary entry's plain ASCII string: pdfkit writes each as its own object ("/Keywords 116 0 R"). */
function infoString(raw: string, name: "Keywords"): string | null {
  const reference = new RegExp(`/${name} (\\d+) 0 R`, "u").exec(raw);
  if (reference === null) return null;
  return new RegExp(`\\n${reference[1]} 0 obj\\n\\(([^)]*)\\)\\nendobj`, "u").exec(raw)?.[1] ?? null;
}
const embedded = (pdf: Buffer): string[] => [...new Set(Array.from(pdf.toString("latin1").matchAll(/\/BaseFont \/(?:[A-Z]{6}\+)?([A-Za-z0-9-]+)/gu), (match) => match[1]!))];

const catalogsOf = (locale: string): Promise<ReportCatalogs> => loadReportCatalogs({ questionTag: locale, interfaceLocale: "en", load: loadNamespace });

/** Every text the document prints, in order: each Words' text and each plain string, read from the element tree without drawing it. */
function documentTexts(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(documentTexts);
  if (node === null || typeof node !== "object" || !("props" in node)) return [];
  const props = (node as { props: Record<string, unknown> }).props;
  return [...(typeof props.text === "string" ? [props.text] : []), ...documentTexts(props.children)];
}
const TOTALS: RunTotals = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
const TOTALS_LINE = "5 AIs, each from a different company · 198 AI calls · 16 web searches · 47 pages read · including its 3 digs";

describe("the report's PDF, in every script the report prints", () => {
  it.each(SCRIPTS)("$locale: real pages in its own face, no empty box, the source's address a real link", async ({ locale, face, question, answer, path, note }) => {
    const pdf = await renderInvestigationReportPdf({ question, version: versionWith({ answer, path, note }), catalogs: await catalogsOf(locale) });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(embedded(pdf).some((name) => name.startsWith(face))).toBe(true);
    const glyphs = drawnGlyphs(pdf);
    expect(glyphs.length).toBeGreaterThan(100);
    expect(glyphs.filter((glyph) => glyph === "0000")).toEqual([]);
    const raw = pdf.toString("latin1");
    expect(raw).toContain(`/URI (${LINK})`);
    expect(raw.match(/\/URI \(/gu)).toHaveLength(1);
    // EU AI Act Art. 50(2): the document's metadata marks it AI-generated, in every language.
    expect(infoString(raw, "Keywords")).toBe("AI-generated");
  }, 120_000);

  it("Arabic stays refused rather than printed with its dots in the wrong place", async () => {
    expect(REPORT_UNPRINTABLE_LOCALES).toEqual(["ar"]);
    const catalogs = { locale: "ar", publicCatalog: {}, composeCatalog: {}, metadataCatalog: {} } as unknown as ReportCatalogs;
    await expect(renderInvestigationReportPdf({ question: "هل نحتاج إلى رصيف ثانٍ؟", version: versionWith(SCRIPTS[0]), catalogs }))
      .rejects.toThrow("REPORT_LOCALE_UNSUPPORTED");
  });
});

/** One graphic of every kind, all of its words `word`'s, with a mark to find each by. */
function graphicOf(kind: ReportGraphicKind, word: string): ReportGraphic {
  const name = (at: number) => `${word} ${String(at)}`;
  const figures = (entries: ReportGraphic["entries"]): ReportGraphic => ({ kind, title: `${word} ${kind}`, measure: `${word} 2025`, entries, caution: `${word} !` });
  const sides = (heads: string[]): ReportGraphic => ({ kind, title: `${word} ${kind}`, heads, entries: [{ name: name(1), text: word, side: 1 }, { name: name(2), side: 2 }, { name: name(3), side: 2 }],
    ...(kind === "two_sides" ? { result: word } : {}) });
  const listed = (more: Partial<ReportGraphic> = {}): ReportGraphic => ({ kind, title: `${word} ${kind}`, entries: [{ name: name(1), text: word }, { name: name(2) }, { name: name(3), text: word }], ...more });
  switch (kind) {
    case "key_number": return figures([{ name: name(1), number: "≈ 900", value: 900 }]);
    case "range": return figures([{ name: name(1), number: "60–75%", value: 60, value_to: 75 }, { name: name(2), number: "90–98%", value: 90, value_to: 98 }]);
    case "people": return figures([{ name: name(1), number: "1 in 10", value: 1, value_to: 10 }]);
    case "parts": return figures([{ name: name(1), number: "60%", value: 60 }, { name: name(2), number: "25%", value: 25 }, { name: name(3), number: "15%", value: 15 }]);
    case "bars": case "trend": return figures([{ name: "2015", number: "81", value: 81 }, { name: "2020", number: "34", value: 34 }, { name: "2025", number: "88", value: 88 }]);
    case "change": return { ...figures([{ name: name(1), number: "120", value: 120, number_to: "74", value_to: 74 }]), heads: [name(4), name(5)] };
    case "options": return { kind, title: `${word} ${kind}`, heads: [name(4), name(5)], entries: [{ name: name(1), cells: [word, word] }, { name: name(2), cells: [null, word] }], result: word };
    case "two_sides": case "known": case "outlook": return sides([name(4), name(5)]);
    case "claims": return { kind, title: `${word} ${kind}`, entries: [{ name: name(1), text: word, side: 1 }, { name: name(2), text: word, side: 2 }, { name: name(3), text: word, side: 3 }], result: word };
    case "ranking": case "causes": return listed({ result: word });
    case "fork": return { kind, title: `${word} ${kind}`, entries: [{ name: name(1), text: word }, { name: name(2), text: word }] };
    case "steps": case "checklist": case "timeline": case "chain": return listed();
  }
}

describe("the report's graphics (design 2026-12-17)", () => {
  const words = { answer: "The whole debate points to rush hour.", path: "Partly: it helps at rush hour.", note: "Winter ridership falls." };

  it.each([["en", "Pier"], ["he", "מזח"], ["hi", "घाट"], ["ja", "桟橋"]] as const)("%s: every kind draws, each word in the page's own letters", async (locale, word) => {
    const catalogs = await catalogsOf(locale);
    const kinds = [...REPORT_GRAPHIC_KIND_NAMES];
    for (let at = 0; at < kinds.length; at += 2) {
      const graphics = kinds.slice(at, at + 2).map((kind) => graphicOf(kind, word));
      const version = versionWith({ answer: word, path: word, note: word }, { graphics });
      const pdf = await renderInvestigationReportPdf({ question: word, version, catalogs });
      expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000"), kinds.slice(at, at + 2).join()).toEqual([]);
      // Two graphics never blow a page up: the same report without them is at most two pages shorter.
      const bare = await renderInvestigationReportPdf({ question: word, version: versionWith({ answer: word, path: word, note: word }), catalogs });
      const pages = (made: Buffer) => made.toString("latin1").match(/\/Type \/Page\b/gu)!.length;
      expect(pages(pdf) - pages(bare)).toBeLessThanOrEqual(2);
    }
  }, 240_000);

  it("the model carries what the version serves, and none when there is none", async () => {
    const catalogs = await catalogsOf("en");
    const graphics = [graphicOf("fork", "Pier"), graphicOf("bars", "Pier")];
    const model = (over: Partial<FinishedInvestigationReport>) => buildInvestigationReportPdfModel({ question: "Pier?", version: versionWith(words, over), catalogs }).graphics;
    expect(model({ graphics })).toEqual(graphics);
    expect(model({})).toEqual([]);
  });
});

describe("what the report's PDF prints", () => {
  let english: ReportCatalogs;
  beforeAll(async () => { english = await catalogsOf("en"); });
  const words = { answer: "The whole debate points to rush hour.", path: "Partly: it helps at rush hour.", note: "Winter ridership falls." };

  it("the question, what the debate points to, the paths by level, the parts of the story, the sources", () => {
    const model = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english });
    expect(model).toMatchObject({
      question: "Should the city build a pier?", versionLine: "Version 2 · 31 October 2026", shortened: null,
      pointsTo: { title: "What the debate points to", lead: words.path, paragraphs: [words.answer], reservation: null },
      wouldChange: { title: "What would change the answer", text: words.note },
      paths: { title: "The paths", items: [
        { level: 0, trustWords: "Still argued", line: words.path, summary: words.note, dig: null, points: [
          { trustWords: "Sure", sideWords: "For", text: words.answer, marks: "[1]" }, { trustWords: "Still argued", sideWords: "Against", text: words.note, marks: null }] },
        { level: 1, trustWords: "Sure, for the case named", line: words.note, summary: null,
          points: [{ trustWords: "Sure, for the case named", sideWords: "For", text: words.path, marks: null }, { trustWords: "Didn't hold", sideWords: null, text: words.note, marks: null }, { trustWords: null, sideWords: "Against", text: words.answer, marks: null }],
          dig: { title: "Follow-up debate", picks: [words.note], ownView: { title: "The person's own view", words: [words.path], verdict: `It helped. ${words.note}` }, changed: { title: "What it changed", items: [words.answer] } } },
        { level: 2, trustWords: null, line: words.answer, points: [], dig: { ownView: { verdict: `It did not help. ${words.path}` }, changed: null } },
        { level: 3, trustWords: "Didn't hold", points: [], dig: { ownView: { verdict: `It was not settled. ${words.note}` } } }] },
      howItWent: { title: "How the investigation went", paragraphs: [words.note] },
      stillOpen: { title: "What is still open", items: [words.note] },
      sources: { title: "Sources", items: [{ number: "1", site: "city.example.org", title: "Ferry ridership", note: words.path, quote: words.note, link: LINK }] }
    });
    expect(model.webNote).toBeNull();
    // r2-20: no outcome tag anywhere in the PDF's words.
    const printed = JSON.stringify(model);
    for (const tag of ["Held up", "Partly held", "Set aside", "Fell"]) expect(printed, tag).not.toContain(tag);
  });

  it("only AIs from one company took part: the meta lines print S10 under the web note; without the fact the model is as before", () => {
    const S10 = "Only AIs from one company took part in this debate, so no AI from another company checked it.";
    const plain = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english, free: true });
    const fact = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english, free: true,
      oneCompany: true });
    expect(plain).not.toHaveProperty("oneCompany");
    expect(buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english, free: true,
      oneCompany: false })).toEqual(plain);
    expect(fact.oneCompany).toBe(S10);
    // Every other part is as before, and the paths are exactly those of the same version with its words capped (never "Sure" nor "Sure, for
    // the case named": lib/v4/trust.ts oneCompanyReportPaths) printed without the fact.
    const cappedVersion = { ...versionWith(words), paths: oneCompanyReportPaths(versionWith(words).paths) } as FinishedInvestigationReport;
    const expected = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: cappedVersion, catalogs: english, free: true });
    const { oneCompany: _line, ...rest } = fact;
    expect(rest).toEqual(expected);
    expect(JSON.stringify(fact.paths)).not.toMatch(/"Sure/u);
    expect(JSON.stringify(plain.paths)).toMatch(/"Sure/u);
    // The document draws it as a meta line, right after "Not checked on the web.".
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node === null || typeof node !== "object" || !("props" in node)) return;
      const props = (node as { props: { text?: unknown; children?: unknown } }).props;
      if (typeof props.text === "string") texts.push(props.text);
      walk(props.children);
    };
    walk(InvestigationReportDocument({ model: fact }));
    expect(texts.indexOf(S10)).toBe(texts.indexOf(fact.webNote!) + 1);
    const plainTexts: string[] = [];
    texts.length = 0;
    walk(InvestigationReportDocument({ model: plain }));
    plainTexts.push(...texts);
    expect(plainTexts).not.toContain(S10);
  });

  it("a number a point's own words already carry is not printed a second time after them", () => {
    const source = { site: "city.example.org", title: "Ferry ridership", quote: words.note, line: words.path, link: LINK };
    const version = versionWith(words, { sources: [source, { ...source, quote: "Another quote." }, { ...source, quote: "A third quote." }],
      paths: [{ line: words.path, summary: null, fate: "HELD_UP", level: 0, points: [
        { text: "Boats are empty [1], also in summer [1, 2].", trust: "SURE", side: "for", sources: [0, 1] },
        { text: "Winter is worse [2].", trust: "SURE", side: "for", sources: [1, 2] },
        { text: "As the law of [1990] says.", trust: "SURE", side: "for", sources: [0] }] }] } as never);
    const points = buildInvestigationReportPdfModel({ question: "Q?", version, catalogs: english }).paths!.items[0]!.points.map((point) => [point.text, point.marks]);
    expect(points).toEqual([["Boats are empty [1], also in summer [1, 2].", null], ["Winter is worse [2].", "[3]"], ["As the law of [1990] says.", "[1]"]]);
  });

  it("V4 start step, Task 55f: a dig on the main question prints after the paths, under the question itself, never under the last path", async () => {
    const base = versionWith(words);
    const onQuestion = { line: "A made-up dig on the question.", summary: null, fate: null, level: 1,
      dig: { picks: ["Is a pier worth it at all?"], own_words: [], view: null, changed: [] }, under: "QUESTION" };
    const dugFromIt = { line: "A made-up path dug from it.", summary: null, fate: null, level: 2, under: "QUESTION" };
    // Review of Task 55f: a dig the walk did not reach (its parent erased), deeper than the dig on the question, keeps its place in the tree.
    const lost = { line: "A made-up lost dig.", summary: null, fate: null, level: 3 };
    const version = InvestigationReportVersionSchema.parse({ ...base, paths: [...base.paths!, onQuestion, dugFromIt, lost] }) as FinishedInvestigationReport;
    const question = "Should the city build a pier?";
    const items = buildInvestigationReportPdfModel({ question, version, catalogs: english }).paths!.items;
    expect(items.map((item) => [item.level, item.line])).toEqual([
      [0, words.path], [1, words.note], [2, words.answer], [3, words.path], [3, "A made-up lost dig."],
      // The question itself is the row the digs on it sit under, so they are indented under it as every follow-up is.
      [0, question], [1, "A made-up dig on the question."], [2, "A made-up path dug from it."]
    ]);
    expect(items[5]).toEqual({ level: 0, trustWords: null, line: question, summary: null, points: [], dig: null });
    expect(items[6]!.dig).toMatchObject({ title: "Follow-up debate", picks: ["Is a pier worth it at all?"] });
    // A version written before the mark prints as it always did: the stored order, nothing added.
    const unmarked = [onQuestion, dugFromIt].map(({ under: _under, ...rest }) => rest);
    const older = InvestigationReportVersionSchema.parse({ ...base, paths: [...base.paths!, ...unmarked, lost] }) as FinishedInvestigationReport;
    expect(buildInvestigationReportPdfModel({ question, version: older, catalogs: english }).paths!.items.map((item) => [item.level, item.line])).toEqual([
      [0, words.path], [1, words.note], [2, words.answer], [3, words.path], [1, "A made-up dig on the question."], [2, "A made-up path dug from it."],
      [3, "A made-up lost dig."]
    ]);
    // And it draws.
    const pdf = await renderInvestigationReportPdf({ question, version, catalogs: english });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  }, 120_000);

  it("r2-13: a Free debate's PDF says it was not checked on the web, in the question's language", async () => {
    expect(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: english, free: true }).webNote)
      .toBe("Not checked on the web.");
    const romanian = await catalogsOf("ro");
    expect(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: romanian, free: true }).webNote)
      .toBe("Nu a fost verificat pe web.");
  });

  it("says when a version kept a reservation or was shortened; a version from before R22 has no paths and no addresses, and still prints", async () => {
    const reserved = buildInvestigationReportPdfModel({ question: "Q?", catalogs: english,
      version: versionWith(words, { state: "READY_WITH_RESERVATION", shortened: true }) });
    expect(reserved.pointsTo.reservation).toBe("Parts of this summary could not be fully double-checked.");
    expect(reserved.shortened).toBe("The investigation was very large, so the report was written from a shortened version of it.");

    const { paths: _paths, ...older } = versionWith(words);
    const before = { ...older, story: null, sources: [{ site: "city.example.org", title: null, quote: words.note, line: null }] } as FinishedInvestigationReport;
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: before, catalogs: english });
    expect(model.paths).toBeNull();
    expect(model.wouldChange).toBeNull();
    expect(model.pointsTo.lead).toBeNull();
    expect(model.sources!.items[0]!.link).toBeNull();
    const pdf = await renderInvestigationReportPdf({ question: "Q?", version: before, catalogs: english });
    expect(pdf.toString("latin1")).not.toContain("/URI (");
  }, 120_000);

  it("0259: a story served not checked says so right under its short answer, in the report's language; a checked story, or none, says nothing", async () => {
    const NOT_CHECKED = "A second AI could not check this summary.";
    const marked = buildInvestigationReportPdfModel({ question: "Q?", catalogs: english,
      version: versionWith(words, { state: "READY", story_not_checked: true }) });
    expect(marked.pointsTo.storyNotChecked).toBe(NOT_CHECKED);
    // The answer's own reservation line is the answer's: a story's missing check never stands in for it, nor the other way round.
    expect(marked.pointsTo.reservation).toBeNull();
    const texts = documentTexts(InvestigationReportDocument({ model: marked }));
    expect(texts.indexOf(NOT_CHECKED)).toBe(texts.indexOf(words.path) + 1);
    expect(texts.filter((text) => /checked by|second AI model checked/iu.test(text))).toEqual([]);
    expect(buildInvestigationReportPdfModel({ question: "Q?", catalogs: await catalogsOf("ro"),
      version: versionWith(words, { story_not_checked: true }) }).pointsTo.storyNotChecked).toBe("Un al doilea model de IA nu a putut verifica acest rezumat.");
    const checked = buildInvestigationReportPdfModel({ question: "Q?", catalogs: english, version: versionWith(words) });
    expect(checked.pointsTo.storyNotChecked).toBeNull();
    expect(documentTexts(InvestigationReportDocument({ model: checked }))).not.toContain(NOT_CHECKED);
    const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words, { story_not_checked: true }), catalogs: english });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  }, 120_000);

  it("0260: an answer served not checked says so under the answer in place of the reservation line, in the reader's language", async () => {
    const LINE = "A second AI could not check this answer.";
    const marked = buildInvestigationReportPdfModel({ question: "Q?", catalogs: english,
      version: versionWith(words, { state: "READY_WITH_RESERVATION", answer_not_checked: true }) });
    expect(marked.pointsTo.reservation).toBe(LINE);
    const texts = documentTexts(InvestigationReportDocument({ model: marked }));
    expect(texts.indexOf(LINE)).toBe(texts.indexOf(words.answer) + 1);
    expect(texts).not.toContain("Parts of this summary could not be fully double-checked.");
    expect(buildInvestigationReportPdfModel({ question: "Q?", catalogs: await catalogsOf("de"),
      version: versionWith(words, { state: "READY_WITH_RESERVATION", answer_not_checked: true }) }).pointsTo.reservation)
      .toBe("Ein zweites KI-Modell konnte diese Antwort nicht überprüfen.");
    expect(buildInvestigationReportPdfModel({ question: "Q?", catalogs: await catalogsOf("ro"),
      version: versionWith(words, { state: "READY_WITH_RESERVATION", answer_not_checked: true }) }).pointsTo.reservation)
      .toBe("Un al doilea model de IA nu a putut verifica acest răspuns.");
    expect(buildInvestigationReportPdfModel({ question: "Q?", catalogs: english, version: versionWith(words, { state: "READY_WITH_RESERVATION" }) })
      .pointsTo.reservation).toBe("Parts of this summary could not be fully double-checked.");
  });

  it("prints the totals of the debate and its digs right under the short answer, in the page's words, and nothing without them", async () => {
    const worded = await withTotalsWords(english, loadNamespace);
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: worded, totals: TOTALS });
    expect(model.totals).toBe(TOTALS_LINE);
    const texts = documentTexts(InvestigationReportDocument({ model }));
    expect(texts.indexOf(TOTALS_LINE)).toBe(texts.indexOf(words.path) + 1);
    // No totals, or no words to say them in: no line, and nothing in its place.
    for (const without of [
      buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: worded }),
      buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: worded, totals: null }),
      buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: english, totals: TOTALS })
    ]) {
      expect(without.totals).toBeNull();
      const printed = documentTexts(InvestigationReportDocument({ model: without }));
      expect(printed.indexOf(words.answer)).toBe(printed.indexOf(words.path) + 1);
    }
    // A debate that sent no search says so in place of the two web counts.
    expect(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: worded, totals: { ...TOTALS, searches: 0, pages: 0, digs: 0 } }).totals)
      .toBe("5 AIs, each from a different company · 198 AI calls · not checked on the web");
  });

  it("says the totals in the report's language: Romanian and German in their own words, a language with no own words in English", async () => {
    const romanian = await withTotalsWords(await catalogsOf("ro"), loadNamespace);
    expect(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: romanian, totals: TOTALS }).totals)
      .toBe("5 modele de IA, fiecare de la altă companie · 198 de apeluri către modelele de IA · 16 căutări pe web · 47 de pagini citite · inclusiv cele 3 aprofundări ale sale");
    const german = await withTotalsWords(await catalogsOf("de"), loadNamespace);
    expect(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: german, totals: TOTALS }).totals)
      .toBe("5 KI-Modelle, jedes von einem anderen Unternehmen · 198 KI-Aufrufe · 16 Websuchen · 47 gelesene Seiten · einschließlich ihrer 3 Vertiefungen");
    // Every catalogue language has its own words since the texts of 1 December 2026; one without them reads the English.
    const withoutOwn = async (locale: Parameters<typeof loadNamespace>[0], namespace: Parameters<typeof loadNamespace>[1]) => {
      const catalog = await loadNamespace(locale, namespace);
      return locale === "en" ? catalog : Object.fromEntries(Object.entries(catalog).filter(([key]) => !key.startsWith("v4.totals.")));
    };
    const bare = await withTotalsWords(await catalogsOf("de"), withoutOwn);
    expect(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words), catalogs: bare, totals: TOTALS }).totals).toBe(TOTALS_LINE);
    // Words that cannot be loaded leave the catalogues as they were: the PDF is made without the line.
    const unloaded = await withTotalsWords(english, async () => { throw new Error("NO_WORDS"); });
    expect(unloaded).toBe(english);
  });

  it("draws a real PDF with the totals line", async () => {
    const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words), catalogs: await withTotalsWords(english, loadNamespace), totals: TOTALS });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
  }, 120_000);

  it("holds nothing the version does not: no score, no number but its version and date", () => {
    // Intent first, part 3b: a version with a result. Its parts are the one exemption (a recipe's amounts are its own words); every other
    // string the result prints (the labels, the pages, the lists, what testing changed, the note) is held to the same rule.
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, { result: NO_DIGIT_OUTSIDE_PARTS }), catalogs: english });
    expect(model.result!.parts.flatMap((part) => part.lines).some((line) => /[0-9]/u.test(`${line.name}${line.amount ?? ""}`))).toBe(true);
    const strings: string[] = [];
    const visit = (value: unknown): void => {
      if (typeof value === "string") strings.push(value);
      else if (typeof value === "object" && value !== null) Object.values(value).forEach(visit);
    };
    // The only numbers beside the version and date: a point's sources' places in the list.
    visit({ ...model, versionLine: null, footer: null, metadataSubject: null, result: { ...model.result!, parts: null }, sources: { ...model.sources, items: model.sources!.items.map((source) => ({ ...source, link: null, number: null })) },
      paths: { ...model.paths, items: model.paths!.items.map((path) => ({ ...path, points: path.points.map((point) => ({ ...point, marks: null })) })) } });
    const printed = strings.join("\n");
    expect(printed).toContain(words.answer);
    for (const shown of ["Your result", "Builds on: A home panettone and flourguild.example", "Still argued", "What testing changed"]) expect(printed).toContain(shown);
    expect(printed).not.toMatch(/[0-9%]/u);
    expect(printed).not.toMatch(/score|ladder|round|lineage|judge/iu);
  });
});

/** A result with a digit only in its parts (the "no number" pin's one exemption); "Salt: 4 g" is the line no path argued. */
const NO_DIGIT_OUTSIDE_PARTS = Object.freeze({
  parts: [
    { heading: "First dough, at 26 °C", lines: ["Strong flour ........ 250 g", "Salt: 4 g", "Mix the flour and the water"] },
    { heading: null, lines: ["170 °C for about 50 minutes"] }
  ],
  still_argued: ["The yolk level; the lower figure is used."],
  not_argued: ["The salt and the vanilla."],
  testing_changed: "The butter was lowered after an objection.",
  unargued_amount_lines: ["Salt: 4 g"],
  builds_on: [
    { title: "A home panettone", site: "bakery.example", link: "https://bakery.example/panettone" },
    { title: null, site: "flourguild.example", link: null }
  ],
  harm: true
});
const LIST_P = Object.freeze({
  heading: "Your result",
  ownKnowledge: "Written from the AIs' own knowledge. No sources were checked.",
  testingChanged: "What testing changed",
  stillArgued: "Still argued",
  notArgued: "Not argued in this debate",
  amountsNote: "Some amounts come from the AI that wrote the result and were not argued in the debate.",
  notAdvice: "This is not professional advice. Check it with a qualified person before you act."
});

type Drawn = Readonly<{ type: string; style: Record<string, unknown>; texts: string[]; children: Drawn[] }>;
/** The document as react-pdf receives it: every component of ours called, down to its VIEWs and TEXTs, each with its style flattened. */
function drawn(node: unknown): Drawn[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [{ type: "#text", style: {}, texts: [String(node)], children: [] }];
  if (Array.isArray(node)) return node.flatMap(drawn);
  const element = node as { type: unknown; props: Record<string, unknown> };
  if (typeof element.type === "function") return drawn((element.type as (props: unknown) => unknown)(element.props));
  if (typeof element.type !== "string") return drawn(element.props.children);
  const flatStyle = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flatStyle)) : (style ?? {}) as Record<string, unknown>;
  const children = drawn(element.props.children);
  return [{ type: element.type, style: flatStyle(element.props.style), texts: children.flatMap((child) => child.texts), children }];
}
const all = (nodes: Drawn[]): Drawn[] => nodes.flatMap((node) => [node, ...all(node.children)]);
/** Every TEXT's words, in the order the page prints them. */
const printedTexts = (nodes: Drawn[]): string[] => all(nodes).filter((node) => node.type === "TEXT" && node.texts.length > 0).map((node) => node.texts.join(""));

describe("intent first, part 3b: the result prints first", () => {
  let english: ReportCatalogs;
  beforeAll(async () => { english = await catalogsOf("en"); });
  const words = { answer: "The whole debate points to rush hour.", path: "Partly: it helps at rush hour.", note: "Winter ridership falls." };
  const modelOf = (result: unknown, catalogs = english, text = words) =>
    buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(text, result === undefined ? {} : { result } as never), catalogs });

  it("the model holds the site's labels in the report's language and every line, a row as a name and an amount, the unargued one marked", async () => {
    expect(modelOf(NO_DIGIT_OUTSIDE_PARTS).result).toEqual({
      heading: LIST_P.heading,
      warning: LIST_P.notAdvice,
      label: "Builds on: A home panettone and flourguild.example",
      parts: [
        { heading: "First dough, at 26 °C", lines: [{ name: "Strong flour", amount: "250 g", mark: false }, { name: "Salt", amount: "4 g", mark: true },
          { name: "Mix the flour and the water", amount: null, mark: false }] },
        { heading: null, lines: [{ name: "170 °C for about 50 minutes", amount: null, mark: false }] }
      ],
      stillArgued: { title: LIST_P.stillArgued, items: NO_DIGIT_OUTSIDE_PARTS.still_argued },
      notArgued: { title: LIST_P.notArgued, items: NO_DIGIT_OUTSIDE_PARTS.not_argued },
      testingChanged: { title: LIST_P.testingChanged, text: NO_DIGIT_OUTSIDE_PARTS.testing_changed },
      amountsNote: `* ${LIST_P.amountsNote}`
    });
    // Written from the AIs' own knowledge; no pages named; no harm, nothing unargued, no lists: no warning, no note, no empty heading.
    const own = modelOf({ ...NO_DIGIT_OUTSIDE_PARTS, builds_on: null, harm: false, unargued_amount_lines: [], still_argued: [], not_argued: [], testing_changed: null }).result!;
    expect(own).toMatchObject({ label: LIST_P.ownKnowledge, warning: null, amountsNote: null, stillArgued: null, notArgued: null, testingChanged: null });
    expect(modelOf({ ...NO_DIGIT_OUTSIDE_PARTS, builds_on: [] }).result!.label).toBeNull();
    // In the report's language: Romanian has its own words (the owner reads the Romanian report), the pages joined as Romanian joins a list.
    expect(modelOf(NO_DIGIT_OUTSIDE_PARTS, await catalogsOf("ro")).result).toMatchObject({ heading: "Rezultatul dumneavoastră",
      label: "Se bazează pe: A home panettone și flourguild.example", stillArgued: { title: "Încă disputat" } });
    // The PDF links none of the pages: a printed link cannot be followed, and the only addresses printed are the sources'.
    expect(JSON.stringify(modelOf(NO_DIGIT_OUTSIDE_PARTS).result)).not.toContain("https://");
  });

  it("a version without a result: result null, every other part of the model as before, and the pages print the same words", () => {
    const without = modelOf(undefined);
    const withResult = modelOf(NO_DIGIT_OUTSIDE_PARTS);
    expect(without.result).toBeNull();
    expect(Object.keys(without)).toEqual(["language", "documentTitle", "metadataSubject", "footer", "notAdvice", "eyebrow", "question", "versionLine", "disclosure",
      "webNote", "shortened", "result", "pointsTo", "graphics", "totals", "wouldChange", "paths", "howItWent", "stillOpen", "sources"]);
    const { result: _none, ...today } = without;
    const { result: _some, ...rest } = withResult;
    expect(rest).toEqual(today);
    // On the page: the same words, the block's words left out; the block under the notes and above what the debate points to.
    const before = printedTexts(drawn(InvestigationReportDocument({ model: without })));
    const after = printedTexts(drawn(InvestigationReportDocument({ model: withResult })));
    const blockStart = after.indexOf(LIST_P.notAdvice);
    const blockEnd = after.indexOf(`* ${LIST_P.amountsNote}`);
    expect(blockStart).toBe(after.indexOf(without.disclosure) + 1);
    expect(after[blockEnd + 1]).toBe(without.pointsTo.title);
    expect([...after.slice(0, blockStart), ...after.slice(blockEnd + 1)]).toEqual(before);
    // Its order (plan decision 3), each line its own text, the AI's dots never printed.
    expect(after.slice(blockStart, blockEnd + 1)).toEqual([
      LIST_P.notAdvice, LIST_P.heading, "Builds on: A home panettone and flourguild.example",
      "First dough, at 26 °C", "Strong flour", "250 g", "Salt", "4 g", "*", "Mix the flour and the water", "170 °C for about 50 minutes",
      LIST_P.stillArgued, "•", NO_DIGIT_OUTSIDE_PARTS.still_argued[0], LIST_P.notArgued, "•", NO_DIGIT_OUTSIDE_PARTS.not_argued[0],
      LIST_P.testingChanged, NO_DIGIT_OUTSIDE_PARTS.testing_changed, `* ${LIST_P.amountsNote}`
    ]);
    // A row is a name at the start and its amount at the end, the amount read left to right.
    const row = all(drawn(InvestigationReportDocument({ model: withResult }))).find((node) => node.type === "VIEW" && node.texts.join("") === "Strong flour250 g")!;
    expect(row.style.flexDirection).toBe("row");
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction ?? null]))
      .toEqual([["Strong flour", null], ["250 g", "ltr"]]);
  });

  it("Hebrew: the line `500 g קמח` keeps its amount one left-to-right piece, its row runs from the right, and the whole PDF draws", async () => {
    const hebrew = await catalogsOf("he");
    const result = { parts: [{ heading: "בצק", lines: ["500 g קמח", "מים: 350 g"] }], still_argued: [], not_argued: ["כמות המלח."], testing_changed: null,
      unargued_amount_lines: [], builds_on: [], harm: false };
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    const model = modelOf(result, hebrew, text);
    expect(model.result!.parts[0]!.lines).toEqual([{ name: "500 g קמח", amount: null, mark: false }, { name: "מים", amount: "350 g", mark: false }]);
    const nodes = all(drawn(InvestigationReportDocument({ model })));
    const line = nodes.find((node) => node.type === "VIEW" && node.texts.join("") === "500 gקמח")!;
    // The base direction is the document's language, never the line's first character (a digit and a Latin unit).
    expect(line.style.flexDirection).toBe("row-reverse");
    expect(line.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction]))
      .toEqual([["500 g", "ltr"], ["קמח", "rtl"]]);
    const row = nodes.find((node) => node.type === "VIEW" && node.texts.join("") === "מים350 g")!;
    expect(row.style.flexDirection).toBe("row-reverse");
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction]))
      .toEqual([["מים", "rtl"], ["350 g", "ltr"]]);
    const pdf = await renderInvestigationReportPdf({ question: "האם צריך מזח שני?", version: versionWith(text, { result } as never), catalogs: hebrew });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
  }, 120_000);

  it("C-I2: Hebrew `מים: 350 גרם` isolates only its number left to right; the native unit and a short sentence read right to left", async () => {
    const hebrew = await catalogsOf("he");
    const result = { parts: [{ heading: "בצק", lines: ["מים: 350 גרם", "אפייה: 45 דקות בתנור חם", "מלח: 10 g"] }], still_argued: [], not_argued: [],
      testing_changed: null, unargued_amount_lines: [], builds_on: [], harm: false };
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    const nodes = all(drawn(InvestigationReportDocument({ model: modelOf(result, hebrew, text) })));
    const texts = (node: Drawn) => node.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction]);
    for (const [name, number, rest] of [["מים", "350", "גרם"], ["אפייה", "45", "דקות בתנור חם"]] as const) {
      // The line's own VIEW, the innermost one with its words (a part's first line also stands in the VIEW that keeps it with its heading).
      const row = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === `${name}${number}${rest}`).at(-1)!;
      expect(row.style.flexDirection, name).toBe("row-reverse");
      expect(texts(row), name).toEqual([[name, "rtl"]]);
      // The amount's cell: its number one left-to-right piece, then the rest in the report's direction, running from the right.
      const amount = row.children.find((child) => child.type === "VIEW" && child.texts.join("") === `${number}${rest}`)!;
      expect(amount.style.flexDirection, name).toBe("row-reverse");
      expect(texts(amount), name).toEqual([[number, "ltr"], [rest, "rtl"]]);
    }
    // An amount that is all number and Latin unit stays one piece, as before.
    const salt = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === "מלח10 g").at(-1)!;
    expect(texts(salt)).toEqual([["מלח", "rtl"], ["10 g", "ltr"]]);
    const pdf = await renderInvestigationReportPdf({ question: "האם צריך מזח שני?", version: versionWith(text, { result } as never), catalogs: hebrew });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
  }, 120_000);

  it("C-I2 (completion): in a Hebrew PDF a range, a fraction, a time or a decimal keeps only its number left to right, in a row and a plain line", async () => {
    const hebrew = await catalogsOf("he");
    const cases = [
      ["20-25 דקות", "20-25", "דקות"], ["20–25 דקות", "20–25", "דקות"], ["1½ כוס", "1½", "כוס"], ["1/2 כוס", "1/2", "כוס"],
      ["½ כוס", "½", "כוס"], ["9:30 בבוקר", "9:30", "בבוקר"], [".5 קג", ".5", "קג"], ["1,5 ק״ג", "1,5", "ק״ג"], ["~200 גרם", "~200", "גרם"]
    ] as const;
    const lines = cases.flatMap(([amount], at) => [`שורה${String(at)}: ${amount}`, `${amount} לפי הטעם${String(at)}`]);
    const result = { parts: [{ heading: "בצק", lines }], still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: [], harm: false };
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    const nodes = all(drawn(InvestigationReportDocument({ model: modelOf(result, hebrew, text) })));
    const texts = (node: Drawn) => node.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction]);
    cases.forEach(([amount, number, rest], at) => {
      const name = `שורה${String(at)}`;
      const row = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === `${name}${number}${rest}`).at(-1)!;
      expect(row, amount).toBeDefined();
      expect(texts(row), amount).toEqual([[name, "rtl"]]);
      const cell = row.children.find((child) => child.type === "VIEW" && child.texts.join("") === `${number}${rest}`)!;
      expect(cell.style.flexDirection, amount).toBe("row-reverse");
      expect(texts(cell), amount).toEqual([[number, "ltr"], [rest, "rtl"]]);
      const words = `${rest} לפי הטעם${String(at)}`;
      const plain = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === `${number}${words}`).at(-1)!;
      expect(plain, amount).toBeDefined();
      expect(texts(plain), amount).toEqual([[number, "ltr"], [words, "rtl"]]);
    });
  });

  it("C-I2 (completion): an English PDF keeps these amounts one left-to-right text and its plain lines as before", () => {
    const model = modelOf({ ...NO_DIGIT_OUTSIDE_PARTS, parts: [{ heading: null, lines: ["Bake: 20-25 minutes", "20–25 minutes in the oven"] }], unargued_amount_lines: [] });
    const nodes = all(drawn(InvestigationReportDocument({ model })));
    const row = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === "Bake20-25 minutes").at(-1)!;
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction ?? null]))
      .toEqual([["Bake", null], ["20-25 minutes", "ltr"]]);
    const plain = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === "20–25 minutes in the oven").at(-1)!;
    expect(plain.children.filter((child) => child.type === "TEXT").map((child) => child.texts.join(""))).toEqual(["20–25 minutes in the oven"]);
  });

  it("C-M1: the PDF lays out rows by the page's own rule: an instruction after a colon is one line, an amount after a colon a row", () => {
    const lines = ["Step 2: bake 20 min", "Autumn term: older pupils start at 9:30", "Flour: 500 g", "Butter: ~200 g", "Eggs: 3"];
    const model = modelOf({ ...NO_DIGIT_OUTSIDE_PARTS, parts: [{ heading: null, lines }], unargued_amount_lines: [] });
    expect(model.result!.parts[0]!.lines).toEqual([
      { name: "Step 2: bake 20 min", amount: null, mark: false },
      { name: "Autumn term: older pupils start at 9:30", amount: null, mark: false },
      { name: "Flour", amount: "500 g", mark: false },
      { name: "Butter", amount: "~200 g", mark: false },
      { name: "Eggs", amount: "3", mark: false }
    ]);
    // The same lines on the page: the same rows (one function, lib/v4/resultModel.ts resultRowOf).
    const page = v4ResultOf(DebateResultSchema.parse({ ...NO_DIGIT_OUTSIDE_PARTS, parts: [{ heading: null, lines }], unargued_amount_lines: [] }), "en")!;
    expect(page.parts[0]!.lines.map((line) => line.row === null ? null : line.row.amount)).toEqual([null, null, "500 g", "~200 g", "3"]);
  });

  it("C-I2: an English row whose amount has words after its number prints as before, one left-to-right text", () => {
    const model = modelOf({ ...NO_DIGIT_OUTSIDE_PARTS, parts: [{ heading: null, lines: ["Eggs ..... 2 large, beaten"] }], unargued_amount_lines: [] });
    const row = all(drawn(InvestigationReportDocument({ model }))).filter((node) => node.type === "VIEW" && node.texts.join("") === "Eggs2 large, beaten").at(-1)!;
    expect(row.children.filter((child) => child.type === "VIEW" && child.texts.length > 0)).toEqual([]);
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction ?? null]))
      .toEqual([["Eggs", null], ["2 large, beaten", "ltr"]]);
  });

  it("an English PDF with the whole result draws, no empty box, and links only its source", async () => {
    const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words, { result: NO_DIGIT_OUTSIDE_PARTS } as never), catalogs: english });
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
    expect(pdf.toString("latin1").match(/\/URI \(/gu)).toHaveLength(1);
  }, 120_000);

  it("an Arabic report with a result is still refused", async () => {
    const catalogs = { locale: "ar", publicCatalog: {}, composeCatalog: {}, metadataCatalog: {} } as unknown as ReportCatalogs;
    await expect(renderInvestigationReportPdf({ question: "هل نحتاج إلى رصيف ثانٍ؟", version: versionWith(words, { result: NO_DIGIT_OUTSIDE_PARTS } as never), catalogs }))
      .rejects.toThrow("REPORT_LOCALE_UNSUPPORTED");
  });
});

describe("a big tree in the PDF (decision 27)", () => {
  const page = (pdf: Buffer): number => (pdf.toString("latin1").match(/\/Type\s*\/Page\b/gu) ?? []).length;
  /** Every level down to 10, several digs on each, every path with its points; each source once, each cited. */
  function bigTree(text: Readonly<{ answer: string; path: string; note: string }>, levels = 10, perLevel = 4) {
    const sources = Array.from({ length: 12 }, (_, at) => ({ site: `site${String(at)}.example.org`, title: text.path, quote: text.note, line: text.path, link: `https://site${String(at)}.example.org/page` }));
    const paths = [{ line: text.path, summary: text.note, fate: "HELD_UP", level: 0, points: [{ text: text.answer, trust: "SURE", side: "for", sources: [0, 1] }] }];
    for (let level = 1; level <= levels; level += 1) {
      for (let dig = 0; dig < perLevel; dig += 1) {
        paths.push({ line: `${text.path} ${text.note}`, summary: null, fate: dig % 2 === 0 ? "PARTLY_HELD" : "FELL", level,
          points: Array.from({ length: 4 }, (_, at) => ({ text: `${text.answer} ${text.note} ${text.answer}`, trust: (["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"] as const)[at]!, side: at % 2 === 0 ? "for" : "against", sources: [at] })),
          dig: { picks: [text.note], own_words: dig === 0 ? [text.path] : [], view: dig === 0 ? { outcome: "HELPED", reason: text.note } : null, changed: [text.answer, text.note] } } as never);
      }
    }
    return versionWith(text, { paths, sources } as never);
  }
  const words = { answer: "The whole debate points to rush hour, with winter crowds at half the summer numbers.", path: "Partly: it helps at rush hour.", note: "Winter ridership falls by half across the line." };

  it("flows over many pages, every word of the deepest path printed, no empty box", async () => {
    const pdf = await renderInvestigationReportPdf({ question: "Should the city build a pier?", version: bigTree(words), catalogs: await catalogsOf("en") });
    expect(page(pdf)).toBeGreaterThan(8);
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
    const raw = pdf.toString("latin1");
    // Every source's address, once.
    expect(raw.match(/\/URI \(/gu)).toHaveLength(12);
  }, 180_000);

  it("keeps a deep tree's model plain: all 41 paths, indented by their level, the point's numbers its sources' places", async () => {
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: bigTree(words), catalogs: await catalogsOf("en") });
    expect(model.paths!.items).toHaveLength(41);
    expect(model.paths!.items.at(-1)).toMatchObject({ level: 10, trustWords: "Didn't hold" });
    expect(model.paths!.items[1]!.points.map((point) => point.marks)).toEqual(["[1]", "[2]", "[3]", "[4]"]);
    expect(model.sources!.items[11]!.number).toBe("12");
  });
});

describe("GET and HEAD /debates/{id}/report/pdf", () => {
  const ROOT = "11111111-1111-4111-8111-111111111111";
  const DIG = "33333333-3333-4333-8333-333333333333";
  const session = "a".repeat(43);
  const answerOf = (runId: string, line: string) => ({ answer_id: `${runId}`, run_ref: runId, question_line: line }) as unknown as Answer;
  const reports = (over: Partial<InvestigationReports> = {}): InvestigationReports => ({
    investigation_id: "22222222-2222-4222-8222-222222222222", root_run_id: ROOT, state: "CLOSED", digs: 0,
    versions: [versionWith({ answer: "Old answer.", path: "Old path.", note: "Old." }, { report_version: 1 }),
      versionWith({ answer: "Newest answer.", path: "New path.", note: "New." })], current: 2, ...over });
  /** The session as GET /v1/session answers it: one `asker_id` per owner name, whichever session asks. */
  const ownerSession = (owner: string): Session => ({
    asker_id: `owner:00000000-0000-4000-8000-${Buffer.from(owner).toString("hex").padStart(12, "0").slice(-12)}`,
    session_id: "00000000-0000-4000-8000-000000000001",
    caller_scope: "ASKER",
    ownership_provenance: "server_session",
    provisional_identity_model: false
  });
  const reader = (over: Partial<InvestigationReportReader> = {}, tag = "en"): InvestigationReportReader => ({
    readAnswer: async () => { throw new ContractHttpError("NOT_FOUND", 404, "NOT_FOUND"); },
    readRunAnswer: async (id: string) => answerOf(id, id === ROOT ? "Should the city build a pier?\n\nAdded line." : "A dig's own question"),
    readRun: async () => ({ argument_language: { tag } }) as never,
    readInvestigation: async () => reports(),
    readSession: async () => ownerSession("A"),
    ...over
  });
  const load = (locale: string, namespace: "public" | "compose") => loadNamespace(locale as never, namespace);
  const input = (over: Partial<InvestigationReportRequestInput> = {}): InvestigationReportRequestInput => ({
    id: ROOT, sessionCookie: session, interfaceLocale: "en", client: () => reader(), now: new Date("2026-10-31T12:00:00.000Z"),
    load, gate: new ReportRenderGate({ concurrent: 2, waiting: 2, waitMs: 1000, retryAfterSeconds: 5 }), ...over });

  it("sends the CURRENT version, the first debate's own words as the question, as an attachment", async () => {
    let rendered: { question: string; version: FinishedInvestigationReport } | null = null;
    const response = await handleInvestigationReportRequest(input({ id: DIG, render: async (made) => { rendered = made; return Buffer.from("%PDF-"); } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get(AI_GENERATED_HEADER)).toBe(AI_GENERATED_HEADER_VALUE);
    expect(response.headers.get("content-disposition")).toContain("debate-should-the-city-build-a-pier-2026-10-31.pdf");
    expect(rendered!.question).toBe("Should the city build a pier?");
    expect(rendered!.version.report_version).toBe(2);
    expect(rendered!.version.answer.segments).toEqual(["Newest answer."]);
  });

  it("r2-13: tells the PDF whether the first debate ran on Free", async () => {
    const madeWith: boolean[] = [];
    const render = async (made: { free: boolean }) => { madeWith.push(made.free); return Buffer.from("%PDF-"); };
    await handleInvestigationReportRequest(input({ render }));
    const free = reader({ readRunAnswer: async (id: string) => ({ ...answerOf(id, "Should the city build a pier?"), web: { paths: [{ search: { status: "NOT_ON_PLAN" } }] } }) as unknown as Answer });
    await handleInvestigationReportRequest(input({ client: () => free, render }));
    expect(madeWith).toEqual([false, true]);
  });

  it("tells the PDF that only AIs from one company took part when the first debate's run read says so, and nothing new otherwise", async () => {
    const made: Array<Readonly<{ oneCompany?: boolean }>> = [];
    const render = async (given: Readonly<{ oneCompany?: boolean }>) => { made.push(given); return Buffer.from("%PDF-"); };
    expect((await handleInvestigationReportRequest(input({ render }))).status).toBe(200);
    expect(made[0]).not.toHaveProperty("oneCompany");
    const runs: string[] = [];
    const oneCompany = reader({ readRun: async (id: string) => { runs.push(id); return { argument_language: { tag: "en" }, one_company: true } as never; } });
    expect((await handleInvestigationReportRequest(input({ id: DIG, client: () => oneCompany, render }))).status).toBe(200);
    expect(made[1]!.oneCompany).toBe(true);
    // The fact is the first debate's, read from its own run, as its language is.
    expect(runs).toEqual([ROOT]);
  });

  it("reads the totals of the first debate and its digs with the owner's session when the PDF is made, and hands them to it with their words", async () => {
    const asked: string[] = [];
    let made: { totals?: RunTotals | null; catalogs: ReportCatalogs } | null = null;
    const client = () => reader({ readRunCalls: async (id: string) => { asked.push(id); return { run_ref: id, paths: [], whole: [], totals: TOTALS }; } });
    const response = await handleInvestigationReportRequest(input({ id: DIG, client, render: async (input) => { made = input; return Buffer.from("%PDF-"); } }));
    expect(response.status).toBe(200);
    expect(asked).toEqual([ROOT]);
    expect(made!.totals).toEqual(TOTALS);
    expect(made!.catalogs.totalsCatalog?.["v4.totals.noWeb"]).toBe("not checked on the web");
    // HEAD never makes the PDF, so it never counts.
    asked.length = 0;
    expect((await handleInvestigationReportHeadRequest(input({ client }))).status).toBe(200);
    expect(asked).toEqual([]);
  });

  it("makes the PDF without the line when the totals cannot be read, or the reader has none to give", async () => {
    const made: Array<{ totals?: RunTotals | null; catalogs: ReportCatalogs }> = [];
    const render = async (input: { totals?: RunTotals | null; catalogs: ReportCatalogs }) => { made.push(input); return Buffer.from("%PDF-"); };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const failing = await handleInvestigationReportRequest(input({ render,
        client: () => reader({ readRunCalls: async () => { throw new ContractHttpError("SERVER_FAILURE", 500, "secret detail"); } }) }));
      expect(failing.status).toBe(200);
      expect(JSON.stringify(logged.mock.calls)).toBe(JSON.stringify([["[INVESTIGATION_REPORT_TOTALS_UNREAD]"]]));
    } finally {
      logged.mockRestore();
    }
    const older = await handleInvestigationReportRequest(input({ render,
      client: () => reader({ readRunCalls: async (id: string) => ({ run_ref: id, paths: [], whole: [] }) }) }));
    expect(older.status).toBe(200);
    expect((await handleInvestigationReportRequest(input({ render }))).status).toBe(200);
    expect(made.map((one) => [one.totals, one.catalogs.totalsCatalog])).toEqual([[null, undefined], [null, undefined], [null, undefined]]);
  });

  it("refuses without a session (401), with no finished version (404), and for another account's debate (404), in plain words", async () => {
    const noSession = await handleInvestigationReportRequest(input({ sessionCookie: null }));
    expect([noSession.status, await noSession.text()]).toEqual([401, "Sign in to download this report."]);
    expect(noSession.headers.get(AI_GENERATED_HEADER)).toBeNull();
    const none = await handleInvestigationReportRequest(input({ client: () => reader({ readInvestigation: async () => reports({ versions: [], current: null, state: "OPEN" }) }) }));
    expect([none.status, await none.text()]).toEqual([404, "This report isn't available."]);
    const other = await handleInvestigationReportRequest(input({ client: () => reader({ readRunAnswer: async () => { throw new ContractHttpError("NOT_FOUND", 404, "NOT_FOUND"); } }) }));
    expect(other.status).toBe(404);
  });

  it("a question in Arabic: 404 with the plain line, nothing made; HEAD says the same, so the page offers Print instead", async () => {
    let made = false;
    const arabic = input({ client: () => reader({}, "ar"), render: async () => { made = true; return Buffer.from(""); } });
    const refused = await handleInvestigationReportRequest(arabic);
    expect(refused.status).toBe(404);
    expect(await refused.text()).not.toBe("");
    expect(made).toBe(false);
    expect((await handleInvestigationReportHeadRequest(arabic)).status).toBe(404);
  });

  it("HEAD answers GET's status and headers and never makes the PDF", async () => {
    let made = false;
    const head = await handleInvestigationReportHeadRequest(input({ render: async () => { made = true; return Buffer.from(""); } }));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("application/pdf");
    expect(head.headers.get(AI_GENERATED_HEADER)).toBe(AI_GENERATED_HEADER_VALUE);
    expect(made).toBe(false);
  });

  // A request another site started gets the same fixed refusal as the debate's own report: before the session is looked at and
  // before any read, so it tells that site nothing about sign-in, ownership or readiness.
  it("refuses a request another site started with one fixed 403, before the session or any read, for GET and HEAD", async () => {
    const answers = new Set<string>();
    const notFound = async (): Promise<Answer> => { throw new ContractHttpError("NOT_FOUND", 404, "NOT_FOUND"); };
    const visitors: Array<[string, string | null, InvestigationReportReader]> = [
      ["owner of a ready report", session, reader()],
      ["not the owner", session, reader({ readRunAnswer: notFound })],
      ["no session", null, reader()]
    ];
    for (const fetchSite of ["cross-site", "same-site", "", "Same-Origin", "same-origin, cross-site"]) {
      for (const [name, sessionCookie, visitor] of visitors) {
        const label = `${JSON.stringify(fetchSite)}, ${name}`;
        const client = vi.fn(() => visitor);
        const render = vi.fn(async () => Buffer.from("%PDF-"));
        const response = await handleInvestigationReportRequest(input({ sessionCookie, client, render, fetchSite, interfaceLocale: "de" }));
        expect(response.status, label).toBe(403);
        expect(response.headers.get("content-disposition"), label).toBeNull();
        const body = await response.text();
        expect(body, label).toBe((await loadNamespace("de", "public"))["public.report.error.notAvailable"]);
        expect(client, label).not.toHaveBeenCalled();
        expect(render, label).not.toHaveBeenCalled();
        answers.add(JSON.stringify([response.status, [...response.headers.entries()], body]));
      }
    }
    expect(answers.size).toBe(1);
    const headClient = vi.fn(() => reader());
    const head = await handleInvestigationReportHeadRequest(input({ client: headClient, fetchSite: "cross-site" }));
    expect(head.status).toBe(403);
    expect(head.body).toBeNull();
    expect(headClient).not.toHaveBeenCalled();
  });

  it("still serves the owner from the app's own page, a typed address, and a browser that sends no Fetch Metadata", async () => {
    for (const fetchSite of ["same-origin", "none", null, undefined]) {
      const response = await handleInvestigationReportRequest(input({
        render: async () => Buffer.from("%PDF-"), ...(fetchSite === undefined ? {} : { fetchSite })
      }));
      expect(response.status, String(fetchSite)).toBe(200);
      expect(response.headers.get("content-type"), String(fetchSite)).toBe("application/pdf");
    }
  });

  describe("the route itself", () => {
    const params = { params: Promise.resolve({ id: ROOT }) };
    afterEach(() => {
      delete process.env.DIALECTICAL_API_BASE;
      vi.unstubAllGlobals();
    });
    const routeRequest = (fetchSite: string, method = "GET") => new Request(`http://localhost/v4/debate/${ROOT}/report/pdf`, {
      method,
      headers: { cookie: `__Host-debateai-session=${session}; debateai.locale=en`, "sec-fetch-site": fetchSite, "user-agent": "xs-probe/1" }
    });

    it("passes the browser's Sec-Fetch-Site on: a cross-site or same-site request makes no API call", async () => {
      process.env.DIALECTICAL_API_BASE = "http://api.internal:8000";
      const seen: string[] = [];
      vi.stubGlobal("fetch", async (url: URL | string) => {
        seen.push(new URL(String(url)).pathname);
        return Response.json({ error: "NOT_FOUND" }, { status: 404 });
      });
      for (const fetchSite of ["cross-site", "same-site"]) {
        const response = await GET(routeRequest(fetchSite), params);
        expect(response.status, fetchSite).toBe(403);
        expect(await response.text(), fetchSite).toBe((await loadNamespace("en", "public"))["public.report.error.notAvailable"]);
      }
      expect((await HEAD(routeRequest("cross-site", "HEAD"), params)).status).toBe(403);
      expect(seen).toEqual([]);
      // The app's own page still reaches the API.
      await GET(routeRequest("same-origin"), params);
      expect(seen.length).toBeGreaterThan(0);
    });
  });

  // The render gate counts owners, as the debate's own report does: the owner the API names for the session, never the cookie,
  // so one account holds one render place however many sessions or browsers it uses.
  describe("the render gate counts owners, not sessions", () => {
    /** A render that only finishes when the test says so. */
    function heldRenders() {
      const held: Array<() => void> = [];
      let started = 0;
      const render = async (): Promise<Buffer> => {
        started += 1;
        return new Promise<Buffer>((resolveRender) => { held.push(() => resolveRender(Buffer.from("%PDF-"))); });
      };
      const startedCount = async (count: number) => {
        for (let tries = 0; tries < 200 && started < count; tries += 1) await new Promise((resolveTick) => setTimeout(resolveTick, 5));
        expect(started).toBe(count);
      };
      return { render, startedCount, finishNext: () => held.shift()!(), started: () => started };
    }
    const sessionOf = (name: string): string => name.repeat(43).slice(0, 43);

    it("refuses a second session of the same owner while the first is made (429), and still serves another owner", async () => {
      const renders = heldRenders();
      const gate = new ReportRenderGate({ concurrent: 2, waiting: 2, waitMs: 1000, retryAfterSeconds: 7 });
      const as = (name: string, owner: string) => handleInvestigationReportRequest(input({
        sessionCookie: sessionOf(name), gate, render: renders.render, client: () => reader({ readSession: async () => ownerSession(owner) })
      }));
      const first = as("a", "A");
      await renders.startedCount(1);
      const second = await as("b", "A");
      expect(second.status).toBe(429);
      expect(second.headers.get("retry-after")).toBe("7");
      const other = as("c", "B");
      await renders.startedCount(2);
      renders.finishNext();
      renders.finishNext();
      expect((await first).status).toBe(200);
      expect((await other).status).toBe(200);
    });

    it("reads the owner once, after the report is known to be ready; a debate that is not the caller's never asks for it", async () => {
      const readSession = vi.fn(async () => ownerSession("A"));
      const served = await handleInvestigationReportRequest(input({ client: () => reader({ readSession }), render: async () => Buffer.from("%PDF-") }));
      expect(served.status).toBe(200);
      expect(readSession).toHaveBeenCalledTimes(1);
      const unread = vi.fn(async () => ownerSession("A"));
      const foreign = await handleInvestigationReportRequest(input({
        client: () => reader({ readSession: unread, readRunAnswer: async () => { throw new ContractHttpError("NOT_FOUND", 404, "NOT_FOUND"); } })
      }));
      expect(foreign.status).toBe(404);
      expect(unread).not.toHaveBeenCalled();
      // HEAD never needs the owner.
      const headRead = vi.fn(async () => ownerSession("A"));
      expect((await handleInvestigationReportHeadRequest(input({ client: () => reader({ readSession: headRead }) }))).status).toBe(200);
      expect(headRead).not.toHaveBeenCalled();
    });

    it("answers 401 when the API will not name the session's owner, and 502 with a fixed tag on any other failure; nothing is made", async () => {
      const render = vi.fn(async () => Buffer.from("%PDF-"));
      const refused = await handleInvestigationReportRequest(input({
        render, client: () => reader({ readSession: async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED"); } })
      }));
      expect([refused.status, await refused.text()]).toEqual([401, "Sign in to download this report."]);
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      let failed: Response;
      let calls: unknown[][];
      try {
        failed = await handleInvestigationReportRequest(input({
          render, client: () => reader({ readSession: async () => { throw new ContractHttpError("SERVER_FAILURE", 500, "secret upstream detail"); } })
        }));
      } finally {
        calls = [...logged.mock.calls];
        logged.mockRestore();
      }
      expect(failed.status).toBe(502);
      expect(JSON.stringify(calls)).not.toContain("secret upstream detail");
      expect(render).not.toHaveBeenCalled();
    });
  });
});
