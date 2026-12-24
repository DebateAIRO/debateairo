/*
 * "Keep this dig private" in Romanian: no line of the private copy is left in English, each keeps the placeholders of its English line, and the
 * box says what the Terms quote. The words themselves are the owner's to change: this file pins none but the box's.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ui = resolve(import.meta.dirname, "../../apps/ui");
const catalogue = (language: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(ui, "messages", language, "v4.json"), "utf8")) as Record<string, string>;
const english = catalogue("en");
const romanian = catalogue("ro");

/** Lines a person meets on the private copy whose keys stand outside `v4.privateCopy.`. */
const ELSEWHERE = ["v4.home.onlyCopyDigs", "v4.digBrief.preparedAgain"];
const KEYS = Object.keys(english).filter((key) => key.startsWith("v4.privateCopy.") || ELSEWHERE.includes(key));
/** Every placeholder and tag of a line, each as often as it stands there. */
const marks = (line: string): string[] => (line.match(/\{[^{}]*\}|<[^<>]*>/gu) ?? []).sort();

describe("the private copy's words", () => {
  it("no line of the private copy is still English in Romanian, and each keeps its placeholders", () => {
    expect(KEYS.length).toBeGreaterThanOrEqual(83);
    expect(KEYS).toEqual(expect.arrayContaining(ELSEWHERE));
    expect(KEYS.filter((key) => !romanian[key]?.trim() || romanian[key] === english[key])).toEqual([]);
    for (const key of KEYS) expect(marks(romanian[key]!), key).toEqual(marks(english[key]!));
  });

  it("the Romanian box says what the Terms quote", () => {
    const box = romanian["v4.privateCopy.dig.keepPrivate"];
    expect(box).toBe("Păstrați această aprofundare privată");
    for (const terms of ["lib/legal/ro/termsOfService.ts", "legal/ro/terms-of-service.md"]) {
      expect(readFileSync(resolve(ui, terms), "utf8"), terms).toContain(`„${box!}”`);
    }
  });
});
