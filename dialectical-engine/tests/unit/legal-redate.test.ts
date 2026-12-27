import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LegalManifest, LegalTranslations } from "../../apps/ui/scripts/generate-legal-data.mjs";
import {
  englishVersionAndDay, legalDayIso, legalDayText, parseLegalDay, planLegalRedate, romanianToday
} from "../../apps/ui/scripts/legal-redate.mjs";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";

/**
 * `pnpm run legal:redate --date YYYY-MM-DD` (apps/ui/scripts/legal-redate.mjs) sets the day the current Terms of
 * Service and Privacy Policy take effect, everywhere the repository's rules need it, in one command. These tests pin:
 *  - the day in each language's words, for other months too;
 *  - the plan on the real drafts, with the release the site runs as it is (every archive copy but the Privacy Policy's
 *    current ones): the Terms kept as they are, since their current version was released, and in every language's
 *    Privacy Policy exactly the eyebrow, the version line and the "last updated" sentence, the archive copies of the
 *    current version only, and every translation recorded again;
 *  - the refusals: a day before today, a day not after the previous version's, a day that would re-date only released
 *    versions, a document whose translation in a language the release offers follows an older English text, a draft
 *    whose day does not match;
 *  - every translation follows the current English text of each document;
 *  - the whole command on a copy of the legal files, with git standing in for the live release: it refuses while a
 *    translation the release offers lags and writes nothing, --dry-run writes nothing, and a run re-dates the Privacy
 *    Policy, keeps the Terms, makes the Privacy Policy's current copies again from the re-dated texts, leaves the
 *    released copies byte for byte and the release check passing.
 */

const root = process.cwd();
const sha = (text: string | Buffer): string => createHash("sha256").update(text).digest("hex");
const DRAFT = { PRIVACY: "privacy-policy.md", TERMS: "terms-of-service.md" } as const;
const readDraft = (code: string, kind: "PRIVACY" | "TERMS") => readFileSync(resolve(root, "apps/ui/legal", code, DRAFT[kind]), "utf8");
const manifest = (): LegalManifest => JSON.parse(readFileSync(resolve(root, "packages/legal-manifest/src/manifest.json"), "utf8"));
const translations = (): LegalTranslations => JSON.parse(readFileSync(resolve(root, "apps/ui/legal/translated-from.json"), "utf8"));
const readArchived = (path: string) => readFileSync(resolve(root, path), "utf8");
const CODES = LOCALES.map(({ code }) => code).sort();
const KINDS = ["PRIVACY", "TERMS"] as const;
const current = englishVersionAndDay(readDraft("en", "PRIVACY"));
const currentOf = (kind: "PRIVACY" | "TERMS") => englishVersionAndDay(readDraft("en", kind));
/** Every language but English: the translations, all of which the release offers. */
const TRANSLATED = CODES.filter((code) => code !== "en");
/** A copy this file may write to: the record's and the manifest's own types are read-only. */
type Writable<T> = { -readonly [K in keyof T]: Writable<T[K]> };
/**
 * The record of translations when every translation follows the current English texts, as it must before an upload
 * re-dates them. The plan reads only the record, not the translations' words.
 */
const caughtUp = (): Writable<LegalTranslations> => {
  const record = structuredClone(translations()) as Writable<LegalTranslations>;
  for (const kind of KINDS) {
    for (const code of TRANSLATED) record[kind][code] = { version: currentOf(kind).version, sha256: sha(readDraft("en", kind)) };
  }
  return record;
};
/**
 * The archive copies in the release the site runs: every copy but the Privacy Policy's current ones, which the release
 * step made from the final texts and no upload has carried yet. The Terms' current version was released.
 */
const releasedCopies = () => KINDS.flatMap((kind) => Object.values(manifest().archive[kind]).flatMap((entries) => Object.values(entries)
  .filter((entry) => kind !== "PRIVACY" || entry.version !== currentOf("PRIVACY").version).map((entry) => entry.path)));
const dayAfter = (day: { year: number; month: number; day: number }, days: number) => {
  const date = new Date(Date.UTC(day.year, day.month - 1, day.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
};
/** A plan on the real drafts: `to` and `today` chosen around the working day, nothing released. */
const plan = (to: { year: number; month: number; day: number }, overrides: Partial<Parameters<typeof planLegalRedate>[0]> = {}) => planLegalRedate({
  to, today: current.day, readDraft, manifest: manifest(), translations: translations(), readArchived, isReleased: () => false, ...overrides
});
const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a refusal");
};

describe("the day in each language's words", () => {
  it("follows the drafts' grammar for other months too", () => {
    const first = parseLegalDay("2026-12-01");
    expect(legalDayText("en", first, "line")).toBe("1 December 2026");
    expect(legalDayText("en", first, "eyebrow")).toBe("1 DECEMBER 2026");
    expect(legalDayText("fr", first, "line")).toBe("1 décembre 2026");
    expect(legalDayText("ro", first, "line")).toBe("1 decembrie 2026");
    expect(legalDayText("de", first, "eyebrow")).toBe("1. DEZEMBER 2026");
    expect(legalDayText("ja", first, "line")).toBe("2026年12月1日");
    expect(legalDayText("zh", first, "line")).toBe("2026 年 12 月 1 日");
    expect(legalDayText("vi", first, "eyebrow")).toBe("1 THÁNG 12 NĂM 2026");
    expect(legalDayText("sl", first, "line")).toBe("1. decembra 2026");
    expect(legalDayText("et", first, "line")).toBe("1. detsember 2026");
    expect(legalDayText("et", first, "eyebrow")).toBe("1. DETSEMBRIST 2026");
    expect(legalDayText("lv", first, "line")).toBe("2026. gada 1. decembris");
    expect(legalDayText("lv", first, "eyebrow")).toBe("2026. GADA 1. DECEMBRA");
    expect(legalDayText("ar", first, "line")).toBe("1 ديسمبر 2026");
  });

  it("takes a calendar day as YYYY-MM-DD only", () => {
    expect(parseLegalDay("2026-11-26")).toEqual({ year: 2026, month: 11, day: 26 });
    for (const bad of ["2026-02-30", "26-11-2026", "2026-11-26T00:00", "", undefined, 20261126]) {
      expect(() => parseLegalDay(bad), String(bad)).toThrow("LEGAL_REDATE_REFUSED");
    }
    expect(romanianToday(new Date("2026-11-24T22:30:00Z"))).toEqual({ year: 2026, month: 11, day: 25 });
  });
});

describe("the plan on the drafts as they are", () => {
  // A day after both documents' days: one of them may carry a later day than the other (the one an upload re-dated
  // while the other, released, kept its own), and a plan re-dates a document only to a day it does not carry yet.
  const laterOf = [current.day, currentOf("TERMS").day].sort((a, b) => Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day))[1]!;
  const next = dayAfter(laterOf, 1);

  it("starts from a record in which every translation follows the current English text of each document", () => {
    expect(translations()).toEqual(caughtUp());
  });

  it("refuses a document whose translation in a language the release offers follows an older English text", () => {
    const behind = caughtUp();
    behind.PRIVACY.ro = { version: "1.0", sha256: "1".repeat(64) };
    expect(refusal(() => plan(next, { translations: behind }))).toBe(
      `LEGAL_REDATE_REFUSED: the Privacy Policy in ro follows an older English text: translate it and record it (generate-legal-data.mjs --translated) first, or the archive would keep the untranslated text as version ${current.version}`);
  });

  it("keeps the released Terms as they are, and changes every Privacy Policy's eyebrow, version line and last-updated sentence", () => {
    const released = new Set(releasedCopies());
    const result = plan(next, { isReleased: (path) => released.has(path) });
    expect(result.kept.map((entry) => entry.kind)).toEqual(["TERMS"]);
    expect(result.drafts.map((draft) => draft.path).sort()).toEqual(CODES.map((code) => `apps/ui/legal/${code}/${DRAFT.PRIVACY}`).sort());
    for (const draft of result.drafts) {
      const code = draft.path.split("/")[3]!;
      expect(draft.lines.map((line) => line.before.slice(0, 9)).slice(0, 2), draft.path).toEqual(["eyebrow: ", "**Version"]);
      // Every translation follows the current English text, so each carries its day in the last-updated sentence too.
      expect(draft.lines, draft.path).toHaveLength(3);
      expect(draft.lines[2]!.before).toContain(legalDayText(code, current.day, "line"));
      expect(draft.lines[2]!.after).toContain(legalDayText(code, next, "line"));
      expect(draft.after).toContain(`**Version ${current.version} · Effective ${legalDayText(code, next, "line")} · `);
      expect(draft.after).toContain(legalDayText(code, next, "eyebrow"));
      expect(draft.after.split("\n").length).toBe(readFileSync(resolve(root, draft.path), "utf8").split("\n").length);
    }
    expect(result.retranslate).toEqual({ PRIVACY: TRANSLATED, TERMS: [] });
  });

  it("removes the archive copies of the current version only; the copies of older versions are never touched or asked about", () => {
    const asked: string[] = [];
    const result = plan(next, { translations: caughtUp(), isReleased: (path) => (asked.push(path), false) });
    const archive = manifest().archive;
    const currentCopies = KINDS.flatMap((kind) => Object.entries(archive[kind])
      .flatMap(([, entries]) => Object.values(entries).filter((entry) => entry.version === currentOf(kind).version).map((entry) => entry.path)));
    expect(result.archiveRemovals.map((removal) => removal.path).sort()).toEqual([...currentCopies].sort());
    expect(asked.sort()).toEqual([...currentCopies].sort());
    // Since both texts started again at 1.0 (owner's decision of 4 December 2026) the archive holds the current copies only.
    for (const kind of KINDS) {
      for (const entries of Object.values(archive[kind])) for (const entry of Object.values(entries)) expect(entry.version, entry.path).toBe(currentOf(kind).version);
    }
  });

  it("changes nothing for the day the Privacy Policy already carries while the Terms' current version is released", () => {
    const result = plan(current.day, { isReleased: () => true });
    expect(result.drafts).toEqual([]);
    expect(result.archiveRemovals).toEqual([]);
  });

  it("refuses a day before today, a day not after an earlier version's, a day that would re-date only released versions and a draft whose day does not match", () => {
    expect(refusal(() => plan(next, { today: dayAfter(next, 1) }))).toMatch(/^LEGAL_REDATE_REFUSED: .* is before today .*: a text dated before it is posted reads as retroactive$/u);
    // An earlier version the archive keeps: none is left since 1.0 (4 December 2026), so the plan is given one, 0.9, that
    // took effect three days before the current version.
    const launched = dayAfter(current.day, -3);
    const earlierPath = `apps/ui/legal/archive/en/${"9".repeat(64)}.md`;
    const earlierText = readDraft("en", "PRIVACY").replace(/^\*\*Version [0-9.]+ · Effective [^·]+ · /mu, `**Version 0.9 · Effective ${legalDayText("en", launched, "line")} · `);
    const withEarlier = structuredClone(manifest()) as Writable<LegalManifest>;
    withEarlier.archive.PRIVACY.en = { ...withEarlier.archive.PRIVACY.en, ["9".repeat(64)]: { version: "0.9", path: earlierPath } };
    const readWithEarlier = (path: string) => path === earlierPath ? earlierText : readArchived(path);
    for (const day of [launched, dayAfter(launched, -1)]) {
      const message = refusal(() => plan(day, { today: dayAfter(launched, -5), translations: caughtUp(), manifest: withEarlier, readArchived: readWithEarlier }));
      const iso = `${day.year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
      expect(message).toBe(`LEGAL_REDATE_REFUSED: ${iso} is not after ${legalDayText("en", launched, "line")}, the day the Privacy Policy 0.9 took effect`);
    }
    // Both current versions released: an archive copy of each in the release the site runs.
    const both = structuredClone(manifest()) as Writable<LegalManifest>;
    for (const kind of KINDS) {
      const { version } = currentOf(kind);
      if (!Object.values(both.archive[kind].fr ?? {}).some((entry) => entry.version === version)) {
        both.archive[kind].fr = { ...both.archive[kind].fr, ["0".repeat(64)]: { version, path: `apps/ui/legal/archive/fr/${"0".repeat(64)}.md` } };
      }
    }
    expect(refusal(() => plan(next, { manifest: both, translations: caughtUp(), isReleased: (path) => path.startsWith("apps/ui/legal/archive/fr/") })))
      .toMatch(/^LEGAL_REDATE_REFUSED: the Privacy Policy \d+\.\d+ \(apps\/ui\/legal\/archive\/fr\/[0-9a-f]{64}\.md\) is in the release the site runs/u);
    // The German Terms' eyebrow gets another day than its version line (the 1st, or the 2nd when it says the 1st).
    const wrong = (code: string, kind: "PRIVACY" | "TERMS") => code === "de" && kind === "TERMS"
      ? readDraft(code, kind).replace(/^(eyebrow: .*?)(\d+)\. /mu, (_, head: string, day: string) => `${head}${day === "1" ? "2" : "1"}. `) : readDraft(code, kind);
    expect(refusal(() => plan(dayAfter(currentOf("TERMS").day, 3), { readDraft: wrong, translations: caughtUp(), today: currentOf("TERMS").day })))
      .toMatch(/^LEGAL_REDATE_REFUSED: apps\/ui\/legal\/de\/terms-of-service\.md: its eyebrow does not give /u);
  });
});

describe("the command on a copy of the legal files", () => {
  // The real path: a script runs its command line only when it was started by that path (macOS's tmpdir is a link).
  const copy = realpathSync(mkdtempSync(join(tmpdir(), "legal-redate-")));
  afterAll(() => rmSync(copy, { recursive: true, force: true }));
  beforeAll(() => {
    for (const path of ["apps/ui/scripts", "apps/ui/legal", "apps/ui/lib/legal", "apps/ui/lib/i18n/locales.ts", "apps/ui/lib/privacyPolicy.ts",
      "apps/ui/lib/termsOfService.ts", "apps/ui/package.json", "packages/legal-manifest/src/manifest.json"]) {
      cpSync(resolve(root, path), join(copy, path), { recursive: true });
    }
    for (const { code } of LOCALES) {
      const billing = resolve(root, "apps/ui/messages", code, "billing.json");
      if (!existsSync(billing)) continue;
      mkdirSync(join(copy, "apps/ui/messages", code), { recursive: true });
      cpSync(billing, join(copy, "apps/ui/messages", code, "billing.json"));
    }
    git("init", "-q");
  });
  const git = (...args: string[]) => {
    const result = spawnSync("git", ["-C", copy, "-c", "user.name=legal-redate", "-c", "user.email=legal-redate@example.invalid",
      "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  };
  /** The live release: a commit holding `paths`, named by the copy's tests/n1-baseline.json. */
  const liveRelease = (paths: readonly string[]) => {
    git("add", "--", ...paths);
    git("commit", "-q", "--allow-empty", "-m", "the release the site runs");
    mkdirSync(join(copy, "tests"), { recursive: true });
    writeFileSync(join(copy, "tests/n1-baseline.json"), JSON.stringify({ commit: git("rev-parse", "HEAD") }));
  };
  const redate = (...args: string[]) => spawnSync(process.execPath, [join(copy, "apps/ui/scripts/legal-redate.mjs"), ...args],
    { cwd: copy, encoding: "utf8" });
  const tree = () => Object.fromEntries(readdirSync(copy, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !join(entry.parentPath, entry.name).includes(`${join(copy, ".git")}`))
    .map((entry) => [join(entry.parentPath, entry.name).slice(copy.length + 1), sha(readFileSync(join(entry.parentPath, entry.name)))]));
  /** A day after today, so the command takes it whenever the test runs. */
  const day = "2099-01-15";
  const to = parseLegalDay(day);

  /** The archive copies of each document's current version. */
  const currentCopies = () => KINDS.flatMap((kind) => Object.values(manifest().archive[kind])
    .flatMap((entries) => Object.values(entries).filter((entry) => entry.version === currentOf(kind).version).map((entry) => entry.path)));
  const RECORD = "apps/ui/legal/translated-from.json";
  /** Runs `check` with the copy's record of translations set to `record`, then puts the repository's record back. */
  const withRecord = (record: LegalTranslations, check: () => void) => {
    writeFileSync(join(copy, RECORD), `${JSON.stringify(record, null, 2)}\n`);
    try {
      check();
    } finally {
      cpSync(resolve(root, RECORD), join(copy, RECORD));
    }
  };

  it("refuses while a translation the release offers follows an older English text, and writes nothing", () => {
    liveRelease(releasedCopies());
    const behind = caughtUp();
    behind.PRIVACY.ro = { version: "1.0", sha256: "1".repeat(64) };
    withRecord(behind, () => {
      const before = tree();
      const result = redate("--date", day);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^LEGAL_REDATE_REFUSED: the Privacy Policy in ro follows an older English text/u);
      expect(tree()).toEqual(before);
    });
  });

  it("with --dry-run keeps the released Terms, prints the Privacy Policy's changed lines and writes nothing", () => {
    liveRelease(releasedCopies());
    const before = tree();
    const result = redate("--date", day, "--dry-run");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`Terms of Service: released, keeps ${legalDayText("en", currentOf("TERMS").day, "line")}`);
    expect(result.stdout).toContain(`Privacy Policy: from ${legalDayText("en", current.day, "line")} to ${legalDayText("en", to, "line")}; translations recorded again: ${TRANSLATED.join(", ")}`);
    expect(result.stdout).toContain(`  + **Version ${current.version} · Effective ${legalDayText("en", to, "line")} · Previous versions at dezbatere.ro/privacy/versions`);
    expect(result.stdout).toContain(`dry run: ${CODES.length} draft(s) would change; nothing was written`);
    expect(tree()).toEqual(before);
  });

  it("re-dates every Privacy Policy, keeps the Terms and every released copy byte for byte, makes the Privacy Policy's current copies again and passes the release check", () => {
    liveRelease(releasedCopies());
    const kept = Object.fromEntries(releasedCopies().map((path) => [path, sha(readFileSync(join(copy, path)))]));
    const terms = Object.fromEntries(CODES.map((code) => [code, sha(readDraft(code, "TERMS"))]));
    const remade = currentCopies().filter((path) => !releasedCopies().includes(path));
    expect(remade, "the Privacy Policy's current copies, one per language").toHaveLength(CODES.length);
    const result = redate("--date", day);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain("Legal texts: ready for release.");
    expect(result.stdout).toContain(`LEGAL_REDATE_DONE: the Privacy Policy takes effect on ${legalDayText("en", to, "line")}`);
    const after = JSON.parse(readFileSync(join(copy, "packages/legal-manifest/src/manifest.json"), "utf8")) as LegalManifest;
    for (const [path, hash] of Object.entries(kept)) expect(sha(readFileSync(join(copy, path))), path).toBe(hash);
    for (const path of remade) expect(existsSync(join(copy, path)), path).toBe(false);
    const record = JSON.parse(readFileSync(join(copy, RECORD), "utf8")) as LegalTranslations;
    const { version } = current;
    const english = readFileSync(join(copy, "apps/ui/legal/en", DRAFT.PRIVACY), "utf8");
    for (const code of TRANSLATED) {
      // Every translation is recorded again as following the re-dated English Privacy Policy; the Terms' record stays.
      expect(record.PRIVACY[code], code).toEqual({ version, sha256: sha(english) });
      expect(record.TERMS[code], code).toEqual(translations().TERMS[code]);
    }
    for (const code of CODES) {
      const text = readFileSync(join(copy, "apps/ui/legal", code, DRAFT.PRIVACY), "utf8");
      expect(after.archive.PRIVACY[code]![sha(text)], code).toEqual({ version, path: `apps/ui/legal/archive/${code}/${sha(text)}.md` });
      expect(Object.values(after.archive.PRIVACY[code]!).filter((entry) => entry.version === version), code).toHaveLength(1);
      expect(readFileSync(join(copy, `apps/ui/legal/archive/${code}/${sha(text)}.md`), "utf8")).toBe(text);
      expect(text, code).toContain(`**Version ${version} · Effective ${legalDayText(code, to, "line")} · `);
      expect(text, code).not.toContain(legalDayText(code, current.day, "eyebrow"));
      expect(sha(readFileSync(join(copy, "apps/ui/legal", code, DRAFT.TERMS))), code).toBe(terms[code]);
    }
    expect(readFileSync(join(copy, "apps/ui/legal/en/privacy-policy.md"), "utf8")).toContain(`This policy was last updated on ${legalDayText("en", to, "line")}.`);
    expect(readFileSync(join(copy, "apps/ui/lib/privacyPolicy.ts"), "utf8")).toContain(legalDayText("en", to, "eyebrow"));
    // The Provider Register's dated list, which the policy promises, moves with it.
    const changes = readFileSync(join(copy, "apps/ui/lib/legal/registerChanges.ts"), "utf8");
    expect(changes).toContain(`{ date: "${legalDayIso(to)}"`);
    expect(changes).not.toContain(`{ date: "${legalDayIso(current.day)}"`);
  });

  it("is the package script legal:redate", () => {
    const scripts = (JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["legal:redate"]).toBe("node apps/ui/scripts/legal-redate.mjs");
  });
});
