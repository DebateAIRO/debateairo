import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ContractHttpError, EndGameSchema, InvestigationReportVersionSchema, REPORT_GRAPHIC_KIND_NAMES, type Answer, type CorrectedEndGame, type EndGame, type InvestigationReports, type ReportGraphic, type ReportGraphicKind, type RunTotals, type Session } from "@debateai/contract";
import { GET, HEAD } from "../../apps/ui/app/debates/[id]/report/pdf/route.js";
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../../apps/ui/lib/aiDisclosure.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { buildInvestigationReportPdfModel, type FinishedInvestigationReport, type InvestigationReportPdfModel } from "../../apps/ui/lib/report/investigationReportModel.js";
import { oneCompanyReportPaths } from "../../apps/ui/lib/v4/trust.js";
import { InvestigationReportDocument } from "../../apps/ui/lib/report/InvestigationReportDocument.js";
import { loadReportCatalogs, REPORT_UNPRINTABLE_LOCALES, withTotalsWords, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { renderInvestigationReportPdf } from "../../apps/ui/lib/report/renderReport.js";
import { v4EndGameOf } from "../../apps/ui/lib/v4/endGameModel.js";
import { REPORT_FONT_FACES, reportFaces } from "../../apps/ui/lib/report/reportFonts.js";
import { reportPrintedText } from "../../apps/ui/lib/report/reportLayout.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { ADVICE, correctedGame, reasonsCorrectedGame } from "../support/end-game-corrected.js";
import {
  handleInvestigationReportHeadRequest, handleInvestigationReportRequest, type InvestigationReportReader, type InvestigationReportRequestInput
} from "../../apps/ui/lib/report/reportRoute.js";
import { ReportRenderGate } from "../../apps/ui/lib/report/reportRenderGate.js";
import { companyHeadKey } from "../../apps/ui/lib/v4/oneCompany.js";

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

  it("only AIs from one company took part: the meta lines print S10 under the web note, or that another company's joined in to check; without the fact the model is as before", () => {
    const S10 = "Only AIs from one company took part in this debate. An AI from the same company checked it, not one from another company.";
    const plain = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english, free: true });
    const fact = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english, free: true,
      oneCompany: true });
    expect(plain).not.toHaveProperty("oneCompany");
    expect(buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: versionWith(words), catalogs: english, free: true,
      oneCompany: false })).toEqual(plain);
    // Once another company's AIs checked something in it, by the debate's read or by a point the report keeps: the joined line there.
    const joined = "AIs from one company wrote this debate, and AIs from another company joined in to check it. Points checked only by the same company's AI are marked.";
    // Points of this version carry a sure word, which only another company's AI gives.
    expect(fact.oneCompany).toBe(joined);
    const silent = { ...versionWith(words), paths: undefined } as unknown as FinishedInvestigationReport;
    const companyOf = (version: FinishedInvestigationReport, more: object) => buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version, catalogs: english, ...more }).oneCompany;
    expect(companyOf(silent, { oneCompany: true })).toBe(S10);
    for (const otherChecked of ["SOME", "ANSWER"]) expect(companyOf(silent, { oneCompany: true, otherChecked })).toBe(joined);
    const path = versionWith(words).paths![0]!;
    const byOther = { ...silent, paths: [{ ...path, points: [{ text: "A point.", side: "FOR", trust: "SURE_FOR_CASE", sources: [] }] }] } as unknown as FinishedInvestigationReport;
    expect(companyOf(byOther, { oneCompany: true })).toBe(joined);
    expect(companyOf(byOther, { otherChecked: "SOME" })).toBeUndefined();
    // Every other part is as before, and the paths are exactly those of the same version with no sure word of a path's own
    // (lib/v4/trust.ts oneCompanyReportPaths); a point keeps the word another company's AI gave it.
    const cappedVersion = { ...versionWith(words), paths: oneCompanyReportPaths(versionWith(words).paths) } as FinishedInvestigationReport;
    const expected = buildInvestigationReportPdfModel({ question: "Should the city build a pier?", version: cappedVersion, catalogs: english, free: true });
    const { oneCompany: _line, ...rest } = fact;
    // A path whose word is worked out from its points has none here either, so only the paths' own words differ.
    const withoutWords = (model: typeof expected) => ({ ...model, paths: { ...model.paths!, items: model.paths!.items.map((path) => ({ ...path, trustWords: null })) } });
    expect(withoutWords(rest as typeof expected)).toEqual(withoutWords(expected));
    expect(fact.paths!.items.map((path) => path.trustWords).filter((word) => word !== null && word.startsWith("Sure"))).toEqual([]);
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
    expect(texts.indexOf(joined)).toBe(texts.indexOf(fact.webNote!) + 1);
    const plainTexts: string[] = [];
    texts.length = 0;
    walk(InvestigationReportDocument({ model: plain }));
    plainTexts.push(...texts);
    expect(plainTexts).not.toContain(S10);
    expect(plainTexts).not.toContain(joined);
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
    // A version whose answer is the thing asked for. Its headings and lines are the one exemption (a recipe's amounts are its own words);
    // every other string it prints (the labels, the pages, the open points, the reasons, what was set aside, the note) is held to the rule.
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, { end_game: NO_DIGIT_OUTSIDE_PARTS }), catalogs: english });
    expect(model.endGame!.rows.some((line) => /[0-9]/u.test(`${line.name}${line.amount ?? ""}`))).toBe(true);
    const strings: string[] = [];
    const visit = (value: unknown): void => {
      if (typeof value === "string") strings.push(value);
      else if (typeof value === "object" && value !== null) Object.values(value).forEach(visit);
    };
    // The only numbers beside the version and date: a point's sources' places in the list.
    visit({ ...model, versionLine: null, footer: null, metadataSubject: null, endGame: { ...model.endGame!, rows: null }, sources: { ...model.sources, items: model.sources!.items.map((source) => ({ ...source, link: null, number: null })) },
      paths: { ...model.paths, items: model.paths!.items.map((path) => ({ ...path, points: path.points.map((point) => ({ ...point, marks: null })) })) } });
    const printed = strings.join("\n");
    expect(printed).toContain(words.answer);
    for (const shown of ["You asked for: a complete recipe you can bake", "Builds on: A home panettone and flourguild.example", "What could still change it", "Why this version", "Set aside, and why", "What checking changed"]) expect(printed).toContain(shown);
    expect(printed).not.toMatch(/[0-9%]/u);
    expect(printed).not.toMatch(/score|ladder|round|lineage|judge/iu);
  });
});

const lineOf = (text: string, over: Partial<EndGame["parts"][number]["lines"][number]> = {}): EndGame["parts"][number]["lines"][number] =>
  ({ text, state: "SETTLED", other: null, why: null, unargued_amount: false, ...over });
/** An end game with a digit only in its parts (the "no number" pin's one exemption); "Salt: 4 g" is the line no path argued. */
const NO_DIGIT_OUTSIDE_PARTS: EndGame = EndGameSchema.parse({
  asked_for: "a complete recipe you can bake",
  title: "Two-day panettone",
  parts: [
    { heading: "First dough, at 26 °C", lines: [lineOf("Strong flour ........ 250 g"), lineOf("Salt: 4 g", { state: "NOT_ARGUED", unargued_amount: true }),
      lineOf("Mix the flour and the water")] },
    { heading: null, lines: [lineOf("170 °C for about 50 minutes", { state: "STILL_OPEN", other: "a cooler oven, for longer" }), lineOf("Rest it upside down", { state: "STILL_OPEN" })] }
  ],
  choices: [{ choice: "The slow rise", why: "It keeps longer." }],
  reasons: { why_this_version: "It rises in a home oven.", stands_against: "A richer dough tastes better.", what_next: "Bake a small one first." },
  open: [
    { text: "The oven's heat", mark: "STILL_OPEN", would_change: "The crust." },
    { text: "Whether a hand mixer is enough", mark: "NOT_CHECKED", would_change: null },
    { text: "A starter keeps it longer", mark: "SETTLED_LEFT_OUT", would_change: null },
    { text: "A glaze on top", mark: "FOUND_LEFT_OUT", would_change: null }
  ],
  set_aside: [{ what: "A quick dough", why: "It dries out.", reason: null }, { what: "A long page on flour", why: null, reason: "NOT_READ_IN_FULL" }],
  checking_changed: "The butter was lowered after an objection.",
  builds_on: [
    { title: "A home panettone", site: "bakery.example", link: "https://bakery.example/panettone" },
    { title: null, site: "flourguild.example", link: null }
  ],
  harm: true
});
/** The same thing with these lines alone, nothing open, nothing set aside, no page named, no warning. */
const withLines = (heading: string | null, lines: readonly string[]): EndGame => EndGameSchema.parse({
  ...NO_DIGIT_OUTSIDE_PARTS, parts: [{ heading, lines: lines.map((text) => lineOf(text)) }], choices: [], open: [], set_aside: [], checking_changed: null, builds_on: [], harm: false
});
const NOTES = Object.freeze({
  ownKnowledge: "Written from the AIs' own knowledge. No sources were checked.",
  amounts: "Some amounts come from the AI that wrote the answer and were not argued in the debate."
});
/** The digest of today's model, taken from the code before this change. */
const TODAY_MODEL = "cb9ce8b844d104d10c85c8c395fb0afee5675aea8c1c686dcad37029f73752da";
const PRINTED_LANGUAGES = Object.freeze(["en", "ro", "he"] as const);

/** What a report's own faces cannot print of its model's words: each face the report sets text in, asked for every character of it. */
const fontkit = createRequire(resolve(import.meta.dirname, "../../apps/ui/package.json"))("fontkit") as { openSync(path: string): { hasGlyphForCodePoint(point: number): boolean } };
function uncoveredCharacters(model: InvestigationReportPdfModel): string[] {
  const text = reportPrintedText(model);
  const { body } = reportFaces(model.language, text);
  const files = body.map((family) => REPORT_FONT_FACES[family].find((face) => face.fontWeight === 400 && face.fontStyle === "normal")!.file)
    .map((file) => fontkit.openSync(resolve(import.meta.dirname, "../../apps/ui/assets/fonts", file)));
  return [...new Set(text)].filter((character) => character !== "\n" && !files.some((file) => file.hasGlyphForCodePoint(character.codePointAt(0)!)));
}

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

describe("the thing the person asked for prints first", () => {
  let english: ReportCatalogs;
  beforeAll(async () => { english = await catalogsOf("en"); });
  const words = { answer: "The whole debate points to rush hour.", path: "Partly: it helps at rush hour.", note: "Winter ridership falls." };
  type Holds = Readonly<{ end_game?: EndGame | CorrectedEndGame; advice_line?: true }>;
  const modelOf = (holds: Holds, catalogs = english, text = words) =>
    buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(text, holds), catalogs });
  const printed = (model: InvestigationReportPdfModel) => printedTexts(drawn(InvestigationReportDocument({ model })));

  it("the model holds every string it prints: the site's words in the report's language, a row as a name and an amount, each mark from the structure", async () => {
    expect(modelOf({ end_game: NO_DIGIT_OUTSIDE_PARTS }).endGame).toEqual({
      askedFor: "You asked for: a complete recipe you can bake",
      warning: ADVICE,
      title: "Two-day panettone",
      basis: "Builds on: A home panettone and flourguild.example",
      rows: [
        { heading: true, name: "First dough, at 26 °C", amount: null, star: false, mark: null },
        { heading: false, name: "Strong flour", amount: "250 g", star: false, mark: null },
        { heading: false, name: "Salt", amount: "4 g", star: true, mark: "not argued in this debate" },
        { heading: false, name: "Mix the flour and the water", amount: null, star: false, mark: null },
        { heading: false, name: "170 °C for about 50 minutes", amount: null, star: false, mark: "still open: or a cooler oven, for longer" },
        { heading: false, name: "Rest it upside down", amount: null, star: false, mark: "still open" }
      ],
      correctedNote: null,
      amountsNote: `* ${NOTES.amounts}`,
      couldChange: { title: "What could still change it", items: [
        { text: "The oven's heat", mark: "still open", wouldChange: "The crust." }, { text: "Whether a hand mixer is enough", mark: "Not checked in this debate", wouldChange: null },
        { text: "A starter keeps it longer", mark: "Settled in the debate, not in the answer", wouldChange: null },
        { text: "A glaze on top", mark: "Found in the debate, not used in the answer", wouldChange: null }] },
      why: { title: "Why this version", reasons: ["It rises in a home oven.", "A richer dough tastes better.", "Bake a small one first."],
        choices: [{ choice: "The slow rise", why: "It keeps longer." }],
        checkingChanged: { title: "What checking changed", text: "The butter was lowered after an objection." } },
      setAside: { title: "Set aside, and why", items: [{ what: "A quick dough", why: "It dries out." }, { what: "A long page on flour", why: "not read in full" }], shortened: null },
      details: []
    });
    // Written from the AIs' own knowledge; nothing said of the pages; no harm, no amount unargued, no empty heading.
    const own = modelOf({ end_game: { ...withLines(null, ["Flour: 500 g"]), builds_on: null } }).endGame!;
    expect(own).toMatchObject({ basis: NOTES.ownKnowledge, warning: null, amountsNote: null, couldChange: null, setAside: null });
    expect(own.why!.checkingChanged).toBeNull();
    expect(modelOf({ end_game: withLines(null, ["Flour: 500 g"]) }).endGame!.basis).toBeNull();
    // The pages are joined as the report's language joins a list; the PDF links none of them.
    expect(modelOf({ end_game: NO_DIGIT_OUTSIDE_PARTS }, await catalogsOf("ro")).endGame!.basis).toBe("Se bazează pe: A home panettone și flourguild.example");
    expect(JSON.stringify(modelOf({ end_game: NO_DIGIT_OUTSIDE_PARTS }).endGame)).not.toContain("https://");
    // Every line of a long one: a page never folds.
    expect(modelOf({ end_game: END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame }).endGame!.rows).toHaveLength(31);
  });

  it("a version without one: today's model and pages, with no end game and no warning line", () => {
    const without = modelOf({});
    expect(without).toMatchObject({ endGame: null, adviceLine: null });
    expect(Object.keys(without)).toEqual(["language", "documentTitle", "metadataSubject", "footer", "notAdvice", "eyebrow", "question", "versionLine", "disclosure",
      "webNote", "shortened", "endGame", "adviceLine", "pointsTo", "graphics", "totals", "wouldChange", "paths", "howItWent", "stillOpen", "sources"]);
    const { endGame: _none, adviceLine: _line, ...today } = without;
    // TODAY: the model of this same version before the end game was drawn, its `result` (null) left out.
    expect(createHash("sha256").update(JSON.stringify(today)).digest("hex")).toBe(TODAY_MODEL);
    for (const holds of [{ end_game: NO_DIGIT_OUTSIDE_PARTS }, { end_game: correctedGame(true) }, { advice_line: true }] as const) {
      const { endGame: _some, adviceLine: _words, ...rest } = modelOf(holds);
      expect(rest).toEqual(today);
    }
  });

  it("the pages, in the debate page's order: the thing, what could change it, why, what was set aside, the paths, the story, the sources", () => {
    const model = modelOf({ end_game: NO_DIGIT_OUTSIDE_PARTS });
    const pages = printed(model);
    const start = pages.indexOf("You asked for: a complete recipe you can bake");
    expect(start).toBe(pages.indexOf(model.disclosure) + 1);
    const end = pages.indexOf(model.paths!.title);
    expect(pages.slice(start, end)).toEqual([
      "You asked for: a complete recipe you can bake", ADVICE, "Two-day panettone", "Builds on: A home panettone and flourguild.example",
      "First dough, at 26 °C", "Strong flour", "250 g", "Salt", "4 g", "*", "not argued in this debate", "Mix the flour and the water",
      "170 °C for about 50 minutes", "still open: or a cooler oven, for longer", "Rest it upside down", "still open", `* ${NOTES.amounts}`,
      "What could still change it", "•", "The oven's heat", "still open", "The crust.", "•", "Whether a hand mixer is enough", "Not checked in this debate",
      "•", "A starter keeps it longer", "Settled in the debate, not in the answer", "•", "A glaze on top", "Found in the debate, not used in the answer",
      "Why this version", "It rises in a home oven.", "A richer dough tastes better.", "Bake a small one first.", "The slow rise", "It keeps longer.",
      "What checking changed", "The butter was lowered after an objection.", words.answer,
      "Set aside, and why", "A quick dough", "It dries out.", "A long page on flour", "not read in full"
    ]);
    // Then the paths, the story (its short answer first) and the sources, each once.
    const order = [model.paths!.title, model.pointsTo.title, model.wouldChange!.title, model.howItWent!.title, model.stillOpen!.title, model.sources!.title];
    const places = order.map((title) => pages.indexOf(title));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(pages[pages.indexOf(model.pointsTo.title) + 1]).toBe(words.path);
    expect(pages.filter((text) => text === model.pointsTo.title)).toHaveLength(1);
    // A row is a name at the start and its amount at the end, the amount read left to right.
    const row = all(drawn(InvestigationReportDocument({ model }))).find((node) => node.type === "VIEW" && node.texts.join("") === "Strong flour250 g")!;
    expect(row.style.flexDirection).toBe("row");
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction ?? null]))
      .toEqual([["Strong flour", null], ["250 g", "ltr"]]);
  });

  it("a report of an unchecked thing whose own text was not checked either says it once, and the reservation's sentence is not there", async () => {
    const LINE = "No AI could check this answer.";
    const OWN = "A second AI could not check this answer.";
    const RESERVED = "Parts of this summary could not be fully double-checked.";
    const saysOf = (over: Parameters<typeof versionWith>[1], catalogs = english) => {
      const model = buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, over), catalogs });
      const pages = printed(model);
      return { onThing: model.endGame!.unchecked ?? null, pages, own: pages.filter((one) => one === OWN).length, line: pages.filter((one) => one === LINE).length, reserved: pages.filter((one) => one === RESERVED).length };
    };
    const unchecked: EndGame = { ...NO_DIGIT_OUTSIDE_PARTS, unchecked: true };
    const ownNotChecked = { state: "READY_WITH_RESERVATION", answer_not_checked: true } as const;
    const both = saysOf({ end_game: unchecked, ...ownNotChecked });
    expect(both).toMatchObject({ onThing: LINE, line: 1, own: 0, reserved: 0 });
    expect(saysOf({ end_game: unchecked, state: "READY" })).toMatchObject({ onThing: LINE, line: 1, own: 0, reserved: 0 });
    expect(saysOf({ end_game: unchecked, state: "READY_WITH_RESERVATION" })).toMatchObject({ onThing: LINE, line: 1, own: 0, reserved: 1 });
    expect(saysOf({ end_game: NO_DIGIT_OUTSIDE_PARTS, ...ownNotChecked })).toMatchObject({ onThing: null, line: 0, own: 1, reserved: 0 });
    expect(saysOf({ end_game: NO_DIGIT_OUTSIDE_PARTS, state: "READY" })).toMatchObject({ onThing: null, line: 0, own: 0, reserved: 0 });
    // A page that serves no thing says it over the text instead; the own text's line is left out there too.
    const bare = printed(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, ownNotChecked), catalogs: english, answerUnchecked: true }));
    expect([LINE, OWN, RESERVED].map((said) => bare.filter((one) => one === said).length)).toEqual([1, 0, 0]);
    // In the report's language.
    expect(saysOf({ end_game: unchecked, ...ownNotChecked }, await catalogsOf("ro")).onThing).toBe("Niciun model de IA nu a putut verifica acest răspuns.");
    const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words, { end_game: unchecked, ...ownNotChecked }), catalogs: english });
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
  }, 120_000);

  it("one with no story still prints its own text, and no heading over nothing", () => {
    const model = buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, { end_game: NO_DIGIT_OUTSIDE_PARTS, story: null }), catalogs: english });
    const pages = printed(model);
    expect(pages).toContain(words.answer);
    expect(pages).not.toContain(model.pointsTo.title);
  });

  for (const harm of [true, false]) {
    it(`one the team corrected: their plain lines and what says so, nothing of a structure (harm ${String(harm)})`, async () => {
      const model = modelOf({ end_game: correctedGame(harm) });
      expect(model.adviceLine).toBeNull();
      expect(model.endGame).toEqual({
        askedFor: null, warning: harm ? ADVICE : null, title: null, basis: null,
        rows: ["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"].map((name) => ({ heading: false, name, amount: null, star: false, mark: null })),
        correctedNote: "Corrected by our team", amountsNote: null, couldChange: null, why: null, setAside: null, details: ["The lower heat is safer for the middle."]
      });
      const pages = printed(model);
      const start = pages.indexOf(model.disclosure) + 1;
      expect(pages.slice(start, pages.indexOf(model.pointsTo.title) + 2)).toEqual([...(harm ? [ADVICE] : []),
        "Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C", "Corrected by our team", "The lower heat is safer for the middle.", model.pointsTo.title, words.path]);
      expect(pages.join("\n")).not.toMatch(/You asked for|still open:|Why this version|own knowledge/u);
      const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words, { end_game: correctedGame(harm) }), catalogs: english });
      expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
    }, 120_000);
  }

  it("a debate too long to be read whole says so last under what was set aside, alone when nothing was; no print says that a line changed after a dig", async () => {
    const LONG_LINE = "This debate was very long, so the AI that wrote this answer did not read every argument and every quote from a web page. It did read everything the paths settled, and every objection made straight against an answer.";
    const long = modelOf({ end_game: { ...NO_DIGIT_OUTSIDE_PARTS, shortened: true } });
    expect(long.endGame!.setAside).toMatchObject({ title: "Set aside, and why", shortened: LONG_LINE });
    const pages = printed(long);
    expect(pages.slice(pages.indexOf("Set aside, and why"), pages.indexOf(long.paths!.title)))
      .toEqual(["Set aside, and why", "A quick dough", "It dries out.", "A long page on flour", "not read in full", LONG_LINE]);
    const alone = modelOf({ end_game: { ...NO_DIGIT_OUTSIDE_PARTS, set_aside: [], shortened: true } });
    expect(alone.endGame!.setAside).toEqual({ title: "Set aside, and why", items: [], shortened: LONG_LINE });
    const few = printed(alone);
    expect(few.slice(few.indexOf("Set aside, and why"), few.indexOf(alone.paths!.title))).toEqual(["Set aside, and why", LONG_LINE]);
    // The mark of a changed line belongs to the person's own debate page: the same model and the same words with it and without.
    const changed = { ...NO_DIGIT_OUTSIDE_PARTS, parts: NO_DIGIT_OUTSIDE_PARTS.parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, changed: true as const })) })) };
    expect(modelOf({ end_game: changed })).toEqual(modelOf({ end_game: NO_DIGIT_OUTSIDE_PARTS }));
  });

  it("two paths that disagree, each half between the signs that keep its direction: English, Romanian and Hebrew each draw it with no empty box", async () => {
    const conflict = "\u2068The dough — Butter: 180 g\u2069 / \u2068The baking — Butter: 200 g\u2069";
    const hebrew = "\u2068הבצק — חמאה: 180 g\u2069 / \u2068האפייה — חמאה: 200 g\u2069";
    for (const [language, text] of [["en", conflict], ["ro", conflict], ["he", hebrew]] as const) {
      const holds = { end_game: { ...NO_DIGIT_OUTSIDE_PARTS, shortened: true as const, open: [{ text, mark: "NOT_CHECKED" as const, would_change: language === "he" ? "הפירור יהיה עשיר יותר." : "The crumb." }] } };
      const catalogs = await catalogsOf(language);
      expect(uncoveredCharacters(modelOf(holds, catalogs)), language).toEqual([]);
      const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words, holds), catalogs });
      expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000"), language).toEqual([]);
    }
  }, 120_000);

  it("one no AI could check says so above the thing, whole or corrected by the team; no other version holds the line", () => {
    const LINE = "No AI could check this answer.";
    for (const game of [NO_DIGIT_OUTSIDE_PARTS, correctedGame(true)]) {
      const pages = printed(modelOf({ end_game: { ...game, unchecked: true } }));
      expect(pages.filter((words) => words === LINE)).toHaveLength(1);
      expect(pages.indexOf(LINE)).toBe(pages.indexOf(ADVICE) + 1);
      expect(pages.indexOf(LINE)).toBeLessThan(pages.findIndex((words) => words === "Two-day panettone" || words === "Panettone for a home oven"));
      const checked = modelOf({ end_game: game });
      expect(checked.endGame).not.toHaveProperty("unchecked");
      expect(pages).not.toContain("What checking changed");
      expect(pages).not.toContain("The butter was lowered after an objection.");
      expect(printed(checked)).not.toContain(LINE);
    }
  });

  it("no thing to print, and the read says that no AI could check the answer: the line, once, above what the debate points to", () => {
    const of = (answerUnchecked: boolean) => printed(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, { advice_line: true }), catalogs: english, answerUnchecked }));
    expect(of(true).filter((one) => one === "No AI could check this answer.")).toHaveLength(1);
    expect(of(true).indexOf("No AI could check this answer.")).toBe(of(true).indexOf(ADVICE) + 1);
    expect(of(false)).not.toContain("No AI could check this answer.");
  });

  it("one only the same company checked says so above the thing, and calls a point it leaves out agreed, not settled", () => {
    const LINE = "Only the same company's AI checked this whole answer.";
    const of = (extra: Readonly<{ oneCompany?: boolean; otherChecked?: "SOME" | "ANSWER" }>, holds: Holds) =>
      printed(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, { paths: [], ...holds }), catalogs: english, ...extra }));
    const one = of({ oneCompany: true }, { end_game: NO_DIGIT_OUTSIDE_PARTS });
    expect(one.filter((words) => words === LINE)).toHaveLength(1);
    expect(one).toContain("Agreed in the debate, not in the answer");
    expect(one).not.toContain("Settled in the debate, not in the answer");
    // Nor once another company's AI checked anything in it, the answer included or not: as the debate's read says, or as a sure point shows.
    const joined = (["SOME", "ANSWER"] as const).map((otherChecked) => of({ oneCompany: true, otherChecked }, { end_game: NO_DIGIT_OUTSIDE_PARTS }));
    joined.push(printed(buildInvestigationReportPdfModel({ question: "Q?", version: versionWith(words, { end_game: NO_DIGIT_OUTSIDE_PARTS }), catalogs: english, oneCompany: true })));
    for (const printedOne of [of({}, { end_game: NO_DIGIT_OUTSIDE_PARTS }), ...joined]) {
      expect(printedOne).not.toContain(LINE);
      expect(printedOne).toContain("Settled in the debate, not in the answer");
      expect(printedOne).not.toContain("Agreed in the debate, not in the answer");
    }
    // Never beside the line of one no AI could check, nor over our team's own words.
    const nobody = of({ oneCompany: true }, { end_game: { ...NO_DIGIT_OUTSIDE_PARTS, unchecked: true } });
    expect(nobody).not.toContain(LINE);
    // Its head line is the one for an answer nobody checked, or none.
    const [checkedHead, uncheckedHead] = [false, true].map((unchecked) => companyHeadKey("ONE", "PDF", unchecked));
    expect(one).toContain(english.publicCatalog[checkedHead!]);
    if (uncheckedHead === null) expect(nobody).not.toContain(english.publicCatalog[checkedHead!]);
    else expect(nobody).toContain(english.publicCatalog[uncheckedHead!]);
    expect(of({ oneCompany: true }, { end_game: correctedGame(true) })).not.toContain(LINE);
  });

  it("only its reasons corrected: the thing as it was written, the shorter reasons", () => {
    const pages = printed(modelOf({ end_game: reasonsCorrectedGame() }));
    expect(pages).toContain("Butter: 180 g");
    expect(pages[pages.indexOf("Corrected by our team") + 1]).toBe("Shorter reasons.");
  });

  it("an ordinary answer to a question that could harm: today's pages and the one warning line, above what the debate points to", () => {
    const model = modelOf({ advice_line: true });
    expect(model).toMatchObject({ endGame: null, adviceLine: ADVICE });
    const pages = printed(model);
    const at = pages.indexOf(ADVICE);
    expect(pages[at + 1]).toBe(model.pointsTo.title);
    expect(pages.filter((_, index) => index !== at)).toEqual(printed(modelOf({})));
    expect(printed(modelOf({}))).not.toContain(ADVICE);
  });

  it("no character of any of the three is left without a glyph, in Hebrew too", async () => {
    const hebrew = END_GAME_SCENES.find((scene) => scene.key === "HEBREW")!.endGame;
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    for (const language of PRINTED_LANGUAGES) {
      const catalogs = await catalogsOf(language);
      for (const holds of [{ end_game: language === "he" ? hebrew : NO_DIGIT_OUTSIDE_PARTS }, { end_game: correctedGame(true) }, { advice_line: true }] as const) {
        expect(uncoveredCharacters(modelOf(holds, catalogs, language === "he" ? text : words)), `${language} ${Object.keys(holds)[0]!}`).toEqual([]);
      }
    }
    // The whole Hebrew one draws, each of its pages with no empty box.
    const pdf = await renderInvestigationReportPdf({ question: "האם צריך מזח שני?", version: versionWith(text, { end_game: hebrew }), catalogs: await catalogsOf("he") });
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
  }, 120_000);

  it("Hebrew: the line `500 g קמח` keeps its amount one left-to-right piece, its row runs from the right, and the whole PDF draws", async () => {
    const hebrew = await catalogsOf("he");
    const game = withLines("בצק", ["500 g קמח", "מים: 350 g"]);
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    const model = modelOf({ end_game: game }, hebrew, text);
    expect(model.endGame!.rows.slice(1)).toEqual([{ heading: false, name: "500 g קמח", amount: null, star: false, mark: null },
      { heading: false, name: "מים", amount: "350 g", star: false, mark: null }]);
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
    const pdf = await renderInvestigationReportPdf({ question: "האם צריך מזח שני?", version: versionWith(text, { end_game: game }), catalogs: hebrew });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
  }, 120_000);

  it("C-I2: Hebrew `מים: 350 גרם` isolates only its number left to right; the native unit and a short sentence read right to left", async () => {
    const hebrew = await catalogsOf("he");
    const game = withLines("בצק", ["מים: 350 גרם", "אפייה: 45 דקות בתנור חם", "מלח: 10 g"]);
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    const nodes = all(drawn(InvestigationReportDocument({ model: modelOf({ end_game: game }, hebrew, text) })));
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
    const pdf = await renderInvestigationReportPdf({ question: "האם צריך מזח שני?", version: versionWith(text, { end_game: game }), catalogs: hebrew });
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
    const game = withLines("בצק", lines);
    const text = { answer: "הדיון כולו מצביע על שעות העומס.", path: "חלקית: עוזר בשעות העומס.", note: "בחורף מספר הנוסעים יורד בחצי." };
    const nodes = all(drawn(InvestigationReportDocument({ model: modelOf({ end_game: game }, hebrew, text) })));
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
    const model = modelOf({ end_game: withLines(null, ["Bake: 20-25 minutes", "20–25 minutes in the oven"]) });
    const nodes = all(drawn(InvestigationReportDocument({ model })));
    const row = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === "Bake20-25 minutes").at(-1)!;
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction ?? null]))
      .toEqual([["Bake", null], ["20-25 minutes", "ltr"]]);
    const plain = nodes.filter((node) => node.type === "VIEW" && node.texts.join("") === "20–25 minutes in the oven").at(-1)!;
    expect(plain.children.filter((child) => child.type === "TEXT").map((child) => child.texts.join(""))).toEqual(["20–25 minutes in the oven"]);
  });

  it("C-M1: the PDF lays out rows by the page's own rule: an instruction after a colon is one line, an amount after a colon a row", () => {
    const lines = ["Step 2: bake 20 min", "Autumn term: older pupils start at 9:30", "Flour: 500 g", "Butter: ~200 g", "Eggs: 3"];
    const model = modelOf({ end_game: withLines(null, lines) });
    expect(model.endGame!.rows.map((line) => [line.name, line.amount])).toEqual([["Step 2: bake 20 min", null], ["Autumn term: older pupils start at 9:30", null],
      ["Flour", "500 g"], ["Butter", "~200 g"], ["Eggs", "3"]]);
    // The same lines on the page: the same rows (one function, lib/v4/endGameModel.ts resultRowOf).
    const page = v4EndGameOf(withLines(null, lines), "en", {})!;
    expect(page.parts[0]!.lines.map((line) => line.row === null ? null : line.row.amount)).toEqual([null, null, "500 g", "~200 g", "3"]);
  });

  it("C-I2: an English row whose amount has words after its number prints as before, one left-to-right text", () => {
    const model = modelOf({ end_game: withLines(null, ["Eggs ..... 2 large, beaten"]) });
    const row = all(drawn(InvestigationReportDocument({ model }))).filter((node) => node.type === "VIEW" && node.texts.join("") === "Eggs2 large, beaten").at(-1)!;
    expect(row.children.filter((child) => child.type === "VIEW" && child.texts.length > 0)).toEqual([]);
    expect(row.children.filter((child) => child.type === "TEXT").map((child) => [child.texts.join(""), child.style.direction ?? null]))
      .toEqual([["Eggs", null], ["2 large, beaten", "ltr"]]);
  });

  it("a mark of the site's stands on its own line under its line, in the report's direction", async () => {
    const game = { ...withLines("בצק", ["מים: 350 גרם"]), parts: [{ heading: null, lines: [lineOf("מים: 350 גרם", { state: "STILL_OPEN", other: "400 גרם" })] }] };
    const catalogs = await catalogsOf("he");
    const model = modelOf({ end_game: game }, catalogs);
    const mark = model.endGame!.rows[0]!.mark!;
    expect(mark).toContain("400 גרם");
    const node = all(drawn(InvestigationReportDocument({ model }))).find((one) => one.type === "TEXT" && one.texts.join("") === mark)!;
    expect(node.style.direction).toBe("rtl");
  });

  it("an English PDF with the whole of it draws, no empty box, and links only its source", async () => {
    const pdf = await renderInvestigationReportPdf({ question: "Q?", version: versionWith(words, { end_game: NO_DIGIT_OUTSIDE_PARTS }), catalogs: english });
    expect(drawnGlyphs(pdf).filter((glyph) => glyph === "0000")).toEqual([]);
    expect(pdf.toString("latin1").match(/\/URI \(/gu)).toHaveLength(1);
  }, 120_000);

  it("an Arabic report with one is still refused", async () => {
    const catalogs = { locale: "ar", publicCatalog: {}, composeCatalog: {}, metadataCatalog: {} } as unknown as ReportCatalogs;
    await expect(renderInvestigationReportPdf({ question: "هل نحتاج إلى رصيف ثانٍ؟", version: versionWith(words, { end_game: NO_DIGIT_OUTSIDE_PARTS }), catalogs }))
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

  it("the current version's own: the thing the person asked for, whole; with the advice line alone, the warning and no such thing", async () => {
    const recipe = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
    const text = { answer: "Newest answer.", path: "New path.", note: "New." };
    const madeOf = async (holds: Partial<FinishedInvestigationReport>): Promise<InvestigationReportPdfModel> => {
      let model: InvestigationReportPdfModel | null = null;
      const client = () => reader({ readInvestigation: async () => reports({ versions: [versionWith(text, { report_version: 1 }), versionWith(text, holds)] }) });
      const response = await handleInvestigationReportRequest(input({ client, render: async (made) => { model = buildInvestigationReportPdfModel(made); return renderInvestigationReportPdf(made); } }));
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
      return model!;
    };
    const thing = await madeOf({ end_game: recipe });
    expect(thing.endGame).toMatchObject({ title: recipe.title });
    expect(thing.endGame!.rows).toHaveLength(31);
    expect(thing.adviceLine).toBeNull();
    expect(await madeOf({ advice_line: true })).toMatchObject({ endGame: null, adviceLine: ADVICE });
  }, 120_000);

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
    const joined = reader({ readRun: async () => ({ argument_language: { tag: "en" }, one_company: true, other_company_checked: "SOME" }) as never });
    expect((await handleInvestigationReportRequest(input({ client: () => joined, render }))).status).toBe(200);
    expect(made[2]).toMatchObject({ oneCompany: true, otherChecked: "SOME" });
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
