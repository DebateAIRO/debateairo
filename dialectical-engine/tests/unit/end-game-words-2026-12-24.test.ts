/*
 * Older words that read wrongly, set right on 24 December 2026: Romanian "nelămurit" where "deschis" was read as physically open (the owner's
 * words), and in ten languages "set aside" that read as postponed and "still open" that read as opened. Pinned by key and language.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
const valueOf = (language: string, key: string): string | undefined =>
  (JSON.parse(readFileSync(resolve(messages, language, `${key.split(".")[0]!}.json`), "utf8")) as Record<string, string>)[key];

/** [key, language, the value a person reads]. */
type Row = readonly [key: string, language: string, value: string];

const ROMANIAN: readonly Row[] = [
  ["v4.digResult.stillOpen", "ro", "Încă nelămurit"],
  ["v4.digResult.openKind", "ro", "Încă nelămurit după o aprofundare"],
  ["v4.digCheck.text.wouldSettle", "ro", "Ce ar lămuri punctul încă nelămurit"],
  ["v4.investigation.heading.stillOpen", "ro", "Ce rămâne nelămurit"],
  ["public.report.investigation.stillOpen", "ro", "Ce rămâne nelămurit"]
];

const TEN_LANGUAGES: readonly Row[] = [
  ["public.story.fate.setAside", "sl", "Puščeno ob strani"],
  ["public.story.fate.setAside", "zh", "未采用"],
  ["v4.read.setAside", "de", "Nicht berücksichtigt: {answer}"],
  ["v4.read.setAside", "et", "Kõrvale jäetud: {answer}"],
  ["v4.read.setAside", "hr", "Ostavljeno po strani: {answer}"],
  ["v4.read.setAside", "lt", "Palikta nuošalyje: {answer}"],
  ["v4.read.setAside", "pl", "Odłożone na bok: {answer}"],
  ["v4.read.setAside", "ru", "Оставлено в стороне: {answer}"],
  ["v4.read.setAside", "sl", "Puščeno ob strani: {answer}"],
  ["v4.read.setAside", "uk", "Залишено осторонь: {answer}"],
  ["v4.read.setAside", "vi", "Đã gạt sang một bên: {answer}"],
  ["v4.read.setAside", "zh", "未采用：{answer}"],
  ["v4.digResult.stillOpen", "et", "Endiselt lahtine"],
  ["v4.digResult.stillOpen", "vi", "Vẫn còn bỏ ngỏ"],
  ["v4.digResult.openKind", "et", "Endiselt lahtine pärast süvauuringut"],
  ["v4.digResult.openKind", "vi", "Vẫn còn bỏ ngỏ sau một lần đào sâu"]
];

const read = (rows: readonly Row[]): Row[] => rows.map(([key, language]) => [key, language, valueOf(language, key) ?? "(missing)"]);

describe("\"still open\" and \"set aside\" say what they mean", () => {
  it("in Romanian a point no dig settled is \"nelămurit\", in the four approved lines", () => {
    expect(read(ROMANIAN)).toEqual(ROMANIAN);
  });

  it("in ten languages the sixteen values are the corrected ones, with {answer} kept", () => {
    expect(TEN_LANGUAGES).toHaveLength(16);
    expect(new Set(TEN_LANGUAGES.map(([, language]) => language)).size).toBe(10);
    expect(read(TEN_LANGUAGES)).toEqual(TEN_LANGUAGES);
  });

  it("the English lines stay as they were", () => {
    expect(["v4.digResult.stillOpen", "v4.digResult.openKind", "v4.digCheck.text.wouldSettle", "v4.investigation.heading.stillOpen", "v4.read.setAside",
      "public.report.investigation.stillOpen", "public.story.fate.setAside"].map((key) => valueOf("en", key))).toEqual(["Still open",
      "Still open after a dig", "What would settle the point still open", "What is still open", "Set aside: {answer}", "What is still open", "Set aside"]);
  });
});
