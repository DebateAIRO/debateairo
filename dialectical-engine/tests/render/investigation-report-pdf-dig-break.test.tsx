import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { InvestigationReportVersionSchema } from "@debateai/contract";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import type { FinishedInvestigationReport } from "../../apps/ui/lib/report/investigationReportModel.js";
import { loadReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { renderInvestigationReportPdf } from "../../apps/ui/lib/report/renderReport.js";

/*
 * A follow-up debate's block at the foot of a page (found 24 Dec 2026). react-pdf 4.9.0 squeezed the whole block into the strip left on
 * the page: its lines were drawn over each other and some of its words millions of points below the paper, still in the file's text. So
 * what is pinned here is WHERE each line stands. Every line of the block ends in a number of its own, which is drawn left to right in
 * any language, and the block is pushed down the page a line at a time, over more than one whole page. Made-up texts only.
 */
type Run = Readonly<{ page: number; y: number; text: string }>;
const PAGE_HEIGHT = 841.89;

/** Every run of glyphs the pages draw, in drawing order, with its height on the page and its letters (the font's own ToUnicode map). */
function runsOf(pdf: Buffer): Run[] {
  const raw = pdf.toString("latin1");
  const object = (id: string): string => { const from = raw.indexOf(`\n${id} 0 obj\n`); return raw.slice(from, raw.indexOf("endobj", from)); };
  const stream = (id: string): string => {
    const from = raw.indexOf("stream\n", raw.indexOf(`\n${id} 0 obj\n`)) + "stream\n".length;
    return inflateSync(pdf.subarray(from, raw.indexOf("endstream", from))).toString("latin1");
  };
  const letters = new Map(Array.from(raw.matchAll(/\/(F\d+) (\d+) 0 R/gu), ([, name, id]) => {
    const map = new Map<number, string>();
    const unicode = /\/ToUnicode (\d+) 0 R/u.exec(object(id!));
    for (const range of unicode === null ? [] : stream(unicode[1]!).matchAll(/<([0-9a-f]+)> <[0-9a-f]+> \[([^\]]*)\]/giu)) {
      Array.from(range[2]!.matchAll(/<([0-9a-f ]*)>/giu)).forEach((one, at) =>
        map.set(parseInt(range[1]!, 16) + at, String.fromCharCode(...one[1]!.split(" ").filter(Boolean).map((unit) => parseInt(unit, 16)))));
    }
    return [name!, map] as const;
  }));
  return Array.from(raw.matchAll(/\/Type \/Page\n\/Parent \d+ 0 R\n[\s\S]*?\/Contents (\d+) 0 R/gu)).flatMap(([, contents], at) => {
    // Only the vertical half of each matrix: the pages turn nothing, they move and mirror.
    let now = { scale: 1, move: 0 };
    const saved: (typeof now)[] = [];
    let font = "";
    let y = 0;
    const runs: Run[] = [];
    for (const [token] of stream(contents!).matchAll(/\bq\b|\bQ\b|(?:-?[\d.]+ ){6}(?:cm|Tm)|\/F\d+ [\d.]+ Tf|\[[^\]]*\] TJ/gu)) {
      const values = token.split(" ").map(Number);
      if (token === "q") saved.push(now);
      else if (token === "Q") now = saved.pop() ?? { scale: 1, move: 0 };
      else if (token.endsWith("cm")) now = { scale: values[3]! * now.scale, move: values[5]! * now.scale + now.move };
      else if (token.endsWith("Tm")) y = PAGE_HEIGHT - (values[5]! * now.scale + now.move);
      else if (token.endsWith("Tf")) font = token.slice(1, token.indexOf(" "));
      else {
        const glyphs = Array.from(token.matchAll(/<([0-9a-f]*)>/giu)).flatMap((hex) => hex[1]!.match(/.{4}/gu) ?? []);
        runs.push({ page: at + 1, y, text: glyphs.map((glyph) => letters.get(font)?.get(parseInt(glyph, 16)) ?? "\uFFFD").join("") });
      }
    }
    return runs;
  });
}

/** The block's lines in the order it prints them, each by its own number. */
const NUMBERS = Object.freeze(["7101", "7102", "7103", "7104", "7105"]);
const WORDS = Object.freeze({
  en: { question: "Does butter matter?", line: "The slow rise.", said: "A cold kitchen needs a longer rise" },
  he: { question: "האם החמאה חשובה?", line: "התפחה איטית.", said: "מטבח קר דורש התפחה ארוכה" }
});

/** A first path, then a dig's path with all its block can hold, under an answer of `above` short lines. */
function reportWith(words: (typeof WORDS)[keyof typeof WORDS], above: number): FinishedInvestigationReport {
  const said = NUMBERS.map((number) => `${words.said} ${number}`);
  return InvestigationReportVersionSchema.parse({
    report_version: 1, closed_at: "2026-10-31T10:00:00.000Z", state: "READY", written_at: "2026-10-31T10:08:00.000Z",
    answer: { segments: [Array.from({ length: above }, () => words.line).join("\n")] }, story: null, sources: [], shortened: false,
    paths: [
      { line: words.line, summary: null, fate: "HELD_UP", level: 0, points: [] },
      { line: words.line, summary: null, fate: "HELD_UP", level: 1, points: [],
        dig: { picks: [said[0]], own_words: [said[1]], view: { outcome: "HELPED", reason: said[2] }, changed: [said[3], said[4]] } }
    ]
  }) as FinishedInvestigationReport;
}

describe("a follow-up debate's block at the foot of a page", () => {
  it.each(["en", "he"] as const)("%s: wherever the page ends, every line of it stands on the paper, under the line before it, never over it", async (locale) => {
    const catalogs = await loadReportCatalogs({ questionTag: locale, interfaceLocale: "en", load: loadNamespace });
    const words = WORDS[locale];
    const wrong: string[] = [];
    const firstLineOn = new Set<number>();
    for (let above = 1; above <= 44; above += 1) {
      const runs = runsOf(await renderInvestigationReportPdf({ question: words.question, version: reportWith(words, above), catalogs }));
      const lines = NUMBERS.map((number) => runs.filter((run) => run.text.includes(number)));
      expect(lines.map((found) => found.length)).toEqual([1, 1, 1, 1, 1]);
      const at = lines.map((found) => found[0]!);
      firstLineOn.add(at[0]!.page);
      at.forEach((run, index) => {
        const before = at[index - 1];
        if (run.y < 0 || run.y > PAGE_HEIGHT) wrong.push(`${above} lines above: line ${index + 1} is off the paper (${Math.round(run.y)})`);
        // Two of its lines stand 17.25 apart (a line and its margin), more with a label between. Up to a point less is no fault: where the page
        // ends between two of them, react-pdf takes the last one's margin (3 points) out of the gaps.
        else if (before !== undefined && before.page === run.page && run.y - before.y < 16) wrong.push(`${above} lines above: line ${index + 1} is ${(run.y - before.y).toFixed(1)} under line ${index}`);
        else if (before !== undefined && before.page > run.page) wrong.push(`${above} lines above: line ${index + 1} is on a page before line ${index}`);
      });
    }
    expect(wrong).toEqual([]);
    // The block did cross the end of a page on the way.
    expect(firstLineOn.size).toBeGreaterThan(1);
  }, 60_000);

  it("en: the block's label stays right above its first words, on one page", async () => {
    const catalogs = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: loadNamespace });
    const wrong: string[] = [];
    for (let above = 1; above <= 44; above += 1) {
      const runs = runsOf(await renderInvestigationReportPdf({ question: WORDS.en.question, version: reportWith(WORDS.en, above), catalogs }));
      const label = runs.find((run) => run.text === "FOLLOW-UP DEBATE")!;
      const first = runs.find((run) => run.text.includes(NUMBERS[0]!))!;
      if (label.page !== first.page || first.y - label.y < 13 || first.y - label.y > 15) wrong.push(`${above} lines above: ${(first.y - label.y).toFixed(1)}, pages ${label.page} and ${first.page}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});
