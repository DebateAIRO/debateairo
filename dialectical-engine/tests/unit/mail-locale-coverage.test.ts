import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { awaitsTranslation } from "../support/mailKeysAwaitingTranslation.js";

/**
 * The key-level walk over the auth.* copy keys of packages/mail-templates/messages/en/mail.json, for each of the 35
 * catalogue codes. Each locale's own file is read directly, so the en fallback of packages/mail-templates/src/render.ts
 * is never taken. Three checks per locale: a non-empty string for every key; the same placeholders as English; and,
 * for every key that is translated, no English value shipped (the brand names, placeholders, links, addresses and
 * numbers stripped, then equal; or equal after case and punctuation folding). A key awaiting translation holds the
 * English sentence on purpose until the release's translation pass (tests/support/mailKeysAwaitingTranslation.ts);
 * mail-locale-copy-parity.test.ts checks that it does. The render-level check is mail-locale-render-coverage.test.ts.
 */

const MESSAGES = resolve("packages/mail-templates/messages");

const catalogueOf = (code: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(MESSAGES, code, "mail.json"), "utf8")) as Record<string, unknown>;

const CODES = readdirSync(MESSAGES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const EN = catalogueOf("en");
const ALL_AUTH_KEYS = Object.keys(EN).filter((key) => key.startsWith("auth.")).sort();
// Keys written in English first (tests/support/mailKeysAwaitingTranslation.ts) are walked by mail-locale-copy-parity.test.ts until they are translated.
const AUTH_KEYS = ALL_AUTH_KEYS.filter((key) => !awaitsTranslation(key));
const AUTH_KEY_COUNT = 193;
const AUTH_KEY_COUNT_REASON = "the account, reset and recovery mails were rewritten for the shared mail frame, in named slots: 143 keys became 193";
// The two account sentences the rewrite kept as they were, and so the only translated ones until the release's pass.
const TRANSLATED_AUTH_KEYS = ["auth.acc.button", "auth.acc.email-change-confirm-v1.action"];
const englishOf = (key: string): string => String(EN[key]);

const R29 = ["Dialectical Engine", "DebateAI", "dezbatere.ro", "PLUS", "PRO", "MAX"] as const;
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The D-75 strip: placeholders, URLs, e-mail addresses, tokens with digits and the R-29 tokens. */
function stripped(value: string): string {
  let out = value
    .replace(/\{[^}]+\}/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\S+@\S+/g, " ")
    .replace(/\S*\d\S*/g, " ");
  for (const token of R29) out = out.replace(new RegExp(`(?<![A-Za-z])${escapeRegExp(token)}(?![A-Za-z])`, "g"), " ");
  return out.replace(/\s+/g, " ").trim();
}

/** The D-91 N12 fold: case and punctuation folded, nothing stripped. */
const folded = (value: string): string =>
  value.toLowerCase().replace(/[^\p{L}\p{N}_\s]/gu, " ").replace(/\s+/g, " ").trim();

/** True when the translation ships the English value under the D-75 identity rule, with the N12 clause. */
function shipsEnglish(english: string, translation: string): boolean {
  const kept = stripped(translation);
  if (kept !== "" && kept === stripped(english)) return true;
  const plain = folded(translation);
  return plain !== "" && plain === folded(english);
}

const placeholdersOf = (value: string): string[] => (value.match(/\{[A-Za-z][A-Za-z0-9_]*\}/g) ?? []).sort();

/** The locale's own value for a key, with no fallback: null when the key is absent or empty. */
function ownText(catalogue: Record<string, unknown>, key: string): string | null {
  const value = catalogue[key];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

describe("S01 mail-locale key walk", () => {
  it("the catalogue holds the 35 codes", () => {
    expect(CODES).toHaveLength(35);
  });

  it("en holds the 193 auth keys, two of them translated", () => {
    expect(ALL_AUTH_KEYS, AUTH_KEY_COUNT_REASON).toHaveLength(AUTH_KEY_COUNT);
    expect(AUTH_KEYS, "every other auth sentence is listed as awaiting translation").toEqual(TRANSLATED_AUTH_KEYS);
  });

  for (const code of CODES) {
    const catalogue = catalogueOf(code);

    it(`every auth key holds a non-empty string in its own catalogue (${code})`, () => {
      expect(ALL_AUTH_KEYS, AUTH_KEY_COUNT_REASON).toHaveLength(AUTH_KEY_COUNT);
      const missing = ALL_AUTH_KEYS.filter((key) => ownText(catalogue, key) === null);
      expect(missing).toEqual([]);
    });

    it(`placeholders equal the English placeholders (${code})`, () => {
      expect(ALL_AUTH_KEYS, AUTH_KEY_COUNT_REASON).toHaveLength(AUTH_KEY_COUNT);
      const differ = ALL_AUTH_KEYS.filter((key) => {
        const value = ownText(catalogue, key);
        return value !== null && JSON.stringify(placeholdersOf(value)) !== JSON.stringify(placeholdersOf(englishOf(key)));
      });
      expect(differ).toEqual([]);
    });

    if (code !== "en") {
      it(`no English value is shipped after the R-29 strip (${code})`, () => {
        expect(AUTH_KEYS, "the walk covers exactly the translated auth sentences").toEqual(TRANSLATED_AUTH_KEYS);
        const shipped = AUTH_KEYS.filter((key) => {
          const value = ownText(catalogue, key);
          return value !== null && shipsEnglish(englishOf(key), value);
        });
        expect(shipped).toEqual([]);
      });
    }
  }
});

describe("S01 mail-locale key walk checker self-test", () => {
  it("the identity rule flags a greeting left in English", () => {
    expect(shipsEnglish("Hello,", "Hello,")).toBe(true);
  });

  it("the identity rule flags a sign-off left in English", () => {
    expect(shipsEnglish("The DebateAI team", "The DebateAI team")).toBe(true);
  });

  it("the N12 fold flags a value that differs from English by one comma", () => {
    expect(shipsEnglish("Hello,", "Hello")).toBe(true);
  });

  it("the identity rule passes a translated greeting", () => {
    expect(shipsEnglish("Hello,", "Bună,")).toBe(false);
  });

  it("the identity rule passes a subject that keeps only the brand", () => {
    expect(
      shipsEnglish("Verify your email for Dialectical Engine", "Verifică adresa de email pentru Dialectical Engine")
    ).toBe(false);
  });

  it("the placeholder rule flags a dropped placeholder", () => {
    expect(placeholdersOf("This link expires at {expiry}.")).not.toEqual(placeholdersOf("Acest link expiră."));
  });

  it("the own-catalogue read returns null for an absent or empty key, with no fallback", () => {
    expect(ownText({ "auth.x": "" }, "auth.x")).toBeNull();
    expect(ownText({}, "auth.x")).toBeNull();
  });
});
