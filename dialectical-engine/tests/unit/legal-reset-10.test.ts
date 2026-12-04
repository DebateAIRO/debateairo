import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { currentDocument, documentVersionAtLeast, reacceptanceFloor } from "@debateai/legal-manifest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { TERMS_VERSIONS } from "../../apps/ui/lib/legal/pages.js";
import { PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import { RELEASE_LEGAL_LOCALES } from "../../apps/ui/scripts/generate-legal-data.mjs";
import { englishVersionAndDay, legalDayText } from "../../apps/ui/scripts/legal-redate.mjs";
import { legalEffectiveDay, legalText, type LegalKind as ResetKind } from "../support/legalText.js";

/**
 * Both legal texts start at 1.0 for launch, again (owner's decision of 4 December 2026). The site is not launched, so
 * the versions numbered since the first reset of 20 November (the Privacy Policy 1.1 to 1.8, the Terms 1.1 to 1.5) were
 * never offered to the public: every language's Terms of Service and Privacy Policy say 1.0 in their eyebrow, end marker
 * and version line, carry no change history, and keep their wording otherwise (the Privacy Policy as 1.8, the Terms as
 * 1.5, the remembered browser and its cookie included). Both re-acceptance floors are 1.0, which every earlier acceptance
 * clears; the archive holds only the 1.0 texts, all 35 languages of each; /terms/versions lists 1.0 alone; every
 * translation is recorded as made from the 1.0 English text; and every draft takes effect on the same day, the one
 * legal-redate.mjs sets.
 */

const root = process.cwd();
const KINDS = ["PRIVACY", "TERMS"] as const;
const CODES = LOCALES.map(({ code }) => code).sort();
const TRANSLATED = CODES.filter((code) => code !== "en");
const draft = (kind: ResetKind, code: string): string => legalText(kind, code);
const sha = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const section14 = (text: string): string[] =>
  text.split(/^## 14\./mu)[1]!.split(/^## /mu)[0]!.trim().split("\n\n");
const manifest = (): {
  reacceptance: Record<string, string | null>;
  documents: Record<string, Record<string, { version: string; sha256: string }>>;
  archive: Record<string, Record<string, Record<string, { version: string; path: string }>>>;
} => JSON.parse(readFileSync(resolve(root, "packages/legal-manifest/src/manifest.json"), "utf8"));

describe("the Terms of Service and the Privacy Policy start at 1.0 for launch", () => {
  it.each(KINDS.flatMap((kind) => CODES.map((code) => [kind, code] as const)))("%s %s: the draft says 1.0, and the manifest holds it", (kind, code) => {
    const text = draft(kind, code);
    const lines = text.split("\n");
    expect(lines.find((line) => line.startsWith("eyebrow: ")), "the eyebrow").toMatch(/ · v1\.0 · /u);
    expect(lines.find((line) => line.startsWith("endMarker: ")), "the end marker").toMatch(/ · v1\.0$/u);
    expect(lines.find((line) => line.startsWith("**Version ")), "the version line").toMatch(/^\*\*Version 1\.0 · Effective /u);
    expect(text, "no line names a later number as current").not.toMatch(/ v(3|2|1\.[1-9])[\d.]*( ·|$)|\*\*Version (3|2)\.\d+ · |\*\*Version 1\.[1-9]/mu);
    expect(manifest().documents[kind]![code]).toEqual({ version: "1.0", sha256: sha(text) });
    expect(currentDocument(kind, code)).toEqual({ version: "1.0", sha256: sha(text) });
  });

  it.each(CODES.map((code) => [code]))("%s: neither text carries a change history", (code) => {
    // The Terms' section 14: its heading's three paragraphs on changes, the last pointing to the versions page.
    const terms = section14(draft("TERMS", code));
    expect(terms, "the Terms' section 14").toHaveLength(4);
    expect(terms[3], "the Terms point to their versions page").toContain("dezbatere.ro/terms/versions");
    expect(terms.join("\n"), "and name no version").not.toMatch(/(?<![\d.])1\.\d(?!\d)/u);
    // The Privacy Policy's section 14: the paragraph on changes, then the one "last updated" sentence and nothing after it.
    const privacy = section14(draft("PRIVACY", code));
    expect(privacy, "the Privacy Policy's section 14").toHaveLength(3);
    expect(privacy[1], "the paragraph on changes points to the versions page").toContain("dezbatere.ro/privacy/versions");
    expect(privacy[2], "the last-updated sentence names the year").toContain("2026");
    expect(privacy[2], "and no version").not.toMatch(/(?<![\d.])\d\.\d+(?![\d])/u);
    // One sentence that ends on its date (or the date's own closing words), not a history after it.
    expect(privacy[2]!.length, "one short sentence").toBeLessThan(120);
    expect(privacy[2], "it ends its sentence").toMatch(/[.。।]$/u);
  });

  it("the English pages say 1.0, in force from their effective day", () => {
    expect([TERMS_OF_SERVICE.version, PRIVACY_POLICY.version]).toEqual(["1.0", "1.0"]);
    expect(TERMS_OF_SERVICE.eyebrow).toBe(`TERMS OF SERVICE · v1.0 · EFFECTIVE ${legalEffectiveDay("TERMS").toUpperCase()}`);
    expect(PRIVACY_POLICY.eyebrow).toBe(`PRIVACY POLICY · v1.0 · EFFECTIVE ${legalEffectiveDay("PRIVACY").toUpperCase()}`);
    expect(TERMS_OF_SERVICE.endMarker).toBe("END OF TERMS · v1.0");
    expect(PRIVACY_POLICY.endMarker).toBe("END OF POLICY · GDPR (EU) 2016/679 · v1.0");
  });

  it.each(KINDS.map((kind) => [kind]))("%s: every draft takes effect on the same day, in its own words", (kind) => {
    const day = englishVersionAndDay(draft(kind, "en")).day;
    expect(legalDayText("en", day, "line")).toBe(legalEffectiveDay(kind));
    for (const code of CODES) {
      const lines = draft(kind, code).split("\n");
      expect(lines.find((line) => line.startsWith("eyebrow: ")), `${kind} ${code}: the eyebrow`).toContain(legalDayText(code, day, "eyebrow"));
      expect(lines.find((line) => line.startsWith("**Version ")), `${kind} ${code}: the version line`)
        .toContain(`**Version 1.0 · Effective ${legalDayText(code, day, "line")} · `);
    }
    if (kind !== "PRIVACY") return;
    // Every language's Privacy Policy says it was last updated on the day it takes effect.
    for (const code of CODES) expect(section14(draft(kind, code))[2], code).toContain(legalDayText(code, day, "line"));
  });

  it("keeps both re-acceptance floors at 1.0, which every earlier acceptance clears", () => {
    expect(manifest().reacceptance).toEqual({ PRIVACY: "1.0", TERMS: "1.0" });
    expect([reacceptanceFloor("TERMS"), reacceptanceFloor("PRIVACY")]).toEqual(["1.0", "1.0"]);
    for (const accepted of ["1.0", "1.1", "1.4", "1.5", "1.6", "1.7", "1.8", "2.0", "2.19", "3.2", "3.16"]) {
      expect(documentVersionAtLeast(accepted, "1.0"), accepted).toBe(true);
    }
  });

  it("the archive holds exactly the 1.0 texts of the languages the release offers, and nothing else", () => {
    const { archive } = manifest();
    const files = readdirSync(resolve(root, "apps/ui/legal/archive"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
      .map((entry) => join(entry.parentPath, entry.name).slice(resolve(root).length + 1))
      .sort();
    expect([...RELEASE_LEGAL_LOCALES].sort()).toEqual(CODES);
    const listed: string[] = [];
    for (const kind of KINDS) {
      expect(Object.keys(archive[kind]!).sort(), kind).toEqual(CODES);
      for (const code of CODES) {
        const text = draft(kind, code);
        expect(archive[kind]![code], `${kind} ${code}`).toEqual({
          [sha(text)]: { version: "1.0", path: `apps/ui/legal/archive/${code}/${sha(text)}.md` }
        });
        expect(readFileSync(resolve(root, "apps/ui/legal/archive", code, `${sha(text)}.md`), "utf8"), `${kind} ${code}`).toBe(text);
        listed.push(`apps/ui/legal/archive/${code}/${sha(text)}.md`);
      }
    }
    expect(files).toEqual(listed.sort());
  });

  it("records every translation, all 34 languages besides English, as translated from the 1.0 English text of each document", () => {
    const record = JSON.parse(readFileSync(resolve(root, "apps/ui/legal/translated-from.json"), "utf8")) as Record<string, Record<string, { version: string; sha256: string }>>;
    expect(TRANSLATED).toHaveLength(34);
    for (const kind of KINDS) {
      expect(Object.keys(record[kind]!).sort(), kind).toEqual(TRANSLATED);
      for (const code of TRANSLATED) expect(record[kind]![code], `${kind} ${code}`).toEqual({ version: "1.0", sha256: sha(draft(kind, "en")) });
    }
  });

  it("lists the Terms' 1.0 alone, in force", () => {
    expect(TERMS_VERSIONS).toEqual([{ version: "1.0", noteKey: "legal.versions.v2.note", current: true, href: "/terms" }]);
  });
});
