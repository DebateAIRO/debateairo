import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadHelpCorpus } from "../../packages/support-kb/src/index.js";
import { SUPPORT_LOCALES } from "../../packages/support-kb/src/locale.js";
import { SUPPORT_ACTION_IDS, SUPPORT_CAPABILITIES } from "../../packages/support-kb/src/catalog.js";
import { buildSupportKnowledgeContext } from "../../packages/support-kb/src/context.js";
import { resolveSupportActions } from "../../packages/support-kb/src/navigation.js";
import { SUPPORT_TOPIC_PROMPTS } from "../../packages/support-kb/src/ui-labels.js";
import { createSupportModelReferenceFactory } from "../../apps/api/src/support/model-references.js";

// cookie-compliance S05 (SPEC-v5 R10, R13): routing for the 33 locales without their own help texts is pinned to what it
// was at S05's base. S05 changes which NAMES a 33-locale visitor and the model read; it must never change which article
// or action answers. Queries are fixed: the 6 localized topic prompts plus a question built from 20 screen labels read
// from apps/ui/messages (which S05 never edits). The golden was written at the base, before any S05 product edit, with
// S05_WRITE_ROUTING_GOLDEN=1, and is never regenerated on the branch.
// REV-S05-p1 ct N4: with S05_WRITE_ROUTING_GOLDEN=1 the test writes today's routing to the OS temp directory (never to
// the committed golden) and FAILS, so a run with the variable set can never pass or rewrite the pin. Regenerating at the
// base (SV's content check) means: check out the base tree, run with the variable, diff the temp file with the golden.
// D-ORCH-S05-2 (N2): the same 26 queries in ENGLISH are routed for every one of the 33 locales too (keys `…|en<n>`):
// a 33-locale visitor who types English is scored against the en catalogue names, which a localized name must not move.
// Paid plans (P24, merge with #62) added 18 English capability queries (`…|en66` to `…|en83`). The original 7,260-row
// golden remains historical. Auth + Dev integration changes 592 explicit rows in a separate reviewed overlay: 526 source
// ranking changes and 66 approved action additions; recovery-source and source-policy fields remain byte-identical.
const GOLDEN = resolve(process.cwd(), "tests/support/fixtures/support-routing-33.json");
const INTEGRATION = resolve(process.cwd(), "tests/support/fixtures/support-routing-auth-dev-overlay.json");
const V131 = resolve(process.cwd(), "tests/support/fixtures/support-routing-v131-overlay.json");
// R22 decision 13: the help articles no longer describe an Unpublish control. The same three articles answer; only their order moved on 18 rows.
const R22_PUBLIC = resolve(process.cwd(), "tests/support/fixtures/support-routing-r22-public-overlay.json");
// The footer's English link to /legal is now "Company details and contact", so the English query read from it (`…|en7`)
// changed words. That query now finds only the legal notice's own help article; the two articles that matched the old
// words "Legal notice" drop out. Actions, recovery sources and source policy stay as they were, on all 66 rows.
const COMPANY_DETAILS = resolve(process.cwd(), "tests/support/fixtures/support-routing-company-details-overlay.json");
// 24 November 2026: every language was brought in line with the English texts, so the footer links to /legal and to the
// Privacy Policy changed words in some of them (queries 7 and 10, each language's own label). 23 rows moved: the articles
// found for those two labels, and on one Danish row the action offered. Recovery sources and source policy are unchanged.
const TRANSLATIONS = resolve(process.cwd(), "tests/support/fixtures/support-routing-translations-2026-11-24-overlay.json");
// The English support-cases article says the help chat saves each conversation, so for the privacy topic prompt (query 5:
// in English on every language's rows, and in Portuguese) it now ranks above settings-help-menus. 68 rows: the same three
// articles answer, only their order moved; actions, recovery sources and source policy are unchanged.
const HELP_CHAT_SAVES = resolve(process.cwd(), "tests/support/fixtures/support-routing-help-chat-saves-overlay.json");
// The site's name became DebateFirst (owner, 16 Dec 2026). 15 rows moved, all because the name holds the word "debate":
// - The Home action's label carries the name ("DebateFirst – Startseite", "DebateFirst — startpagina", "DebateFirst — startsida"),
//   and on the German, Dutch and Swedish rows the English query 31 ("Create a debate with plan controls create start topic
//   risk budget depth plan?") now also offers Home, before Start a debate. 6 rows: the same articles in the same order.
// - The navigation article's title is "Navigate DebateFirst", so it ranks first for "Your debates" (query 23: cs, fr, id, pl,
//   sk, signed in) and "Public debates" (query 24: cs, sk, signed in). 7 rows: the same three articles, only their order moved.
// - Signed out, the French and Polish "Public debates" (query 24) now finds the navigation article third, in place of
//   public-answer-disclosure, and takes its chat text from it. 2 rows.
// Actions on the 9 article rows, and source policy on all 15, are unchanged.
const BRAND_NAME = resolve(process.cwd(), "tests/support/fixtures/support-routing-brand-name-overlay.json");
const QUERY_KEYS = [
  "chrome:chrome.aiTransparency", "chrome:chrome.legal.notice", "chrome:chrome.legal.terms", "chrome:chrome.legal.versions",
  "chrome:chrome.legal.privacy", "chrome:chrome.legal.health", "chrome:chrome.legal.cookies", "chrome:chrome.legal.providers",
  "home:home.createAccount", "chrome:chrome.settings", "home:home.logIn", "chrome:chrome.footer.home", "chrome:chrome.method",
  "chrome:chrome.help", "support:support.serviceStatus", "settings:settings.sessions.title", "consent:consent.settings.title",
  "home:home.yourDebates", "home:home.publicDebates", "home:home.startDebateLabel"
] as const;
const msg = (loc: string, ref: string): string => {
  const [ns, key] = ref.split(":") as [string, string];
  return (JSON.parse(readFileSync(resolve(process.cwd(), `apps/ui/messages/${loc}/${ns}.json`), "utf8")) as Record<string,string>)[key]!;
};
const corpus = loadHelpCorpus(resolve(process.cwd(), "packages/support-kb/content"), {
  reviewManifest: JSON.parse(readFileSync(resolve(process.cwd(), "packages/support-kb/reviews/manifest.json"), "utf8")) as unknown,
  recoveryComponents: readFileSync(resolve(process.cwd(), "packages/support-kb/recovery/components.json")),
  requireReviewedRecovery: true
});
const queriesIn = (loc: (typeof SUPPORT_LOCALES)[number]): string[] =>
  [...SUPPORT_TOPIC_PROMPTS[loc].map(({ prompt }) => prompt), ...QUERY_KEYS.map((ref) => `${msg(loc, ref)}?`)];
// the en catalogue's own words for each of the 29 product areas (name; name + search terms), typed by a 33-locale visitor
const CAPABILITY_QUERIES = SUPPORT_CAPABILITIES.flatMap(({ labels, searchTerms }) =>
  [`${labels.en}?`, `${labels.en} ${searchTerms.en.join(" ")}?`]);

function routing(): Record<string, string> {
  const out: Record<string, string> = {};
  const english = [...queriesIn("en"), ...CAPABILITY_QUERIES];
  for (const language of SUPPORT_LOCALES.filter((l) => l !== "en" && l !== "ro")) {
    const queries = [
      ...queriesIn(language).map((query, index) => [`${index}`, query] as const),
      ...english.map((query, index) => [`en${index}`, query] as const)
    ];
    for (const signedIn of [false, true]) {
      const availableActionIds = resolveSupportActions(SUPPORT_ACTION_IDS, { signedIn, language }).map(({ id }) => id);
      for (const [index, query] of queries) {
        const context = buildSupportKnowledgeContext({
          entries: corpus.entries, capabilities: SUPPORT_CAPABILITIES, availableActionIds, language, query,
          historyText: "", maxCodePoints: 24_000,
          referenceFor: createSupportModelReferenceFactory("10000000-0000-4000-8000-000000000001").referenceFor
        });
        out[`${language}|${signedIn ? "in" : "out"}|${index}`] =
          `${context.sourceIds.join(",")}|${context.requestedActionIds.join(",")}|${context.recoverySourceIds.join(",")}|${context.sourcePolicy?.id ?? "-"}`;
      }
    }
  }
  return out;
}

describe("S05 33-locale routing pin (SPEC-v5 R10, R13)", () => {
  it("routes every fixed 33-locale query exactly as at S05's base", () => {
    const now = routing();
    if (process.env.S05_WRITE_ROUTING_GOLDEN === "1") {
      const written = join(tmpdir(), "support-routing-33.golden.json");
      writeFileSync(written, `${JSON.stringify(now, null, 2)}\n`);
      throw new Error(`S05_WRITE_ROUTING_GOLDEN=1 wrote ${written}; the committed golden is never regenerated here (D-ORCH-S05-3)`);
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, string>;
    const overlay = JSON.parse(readFileSync(INTEGRATION, "utf8")) as Record<string, string>;
    expect(Object.keys(golden)).toHaveLength(33 * 2 * (2 * (6 + QUERY_KEYS.length) + 2 * 29));
    expect(Object.keys(overlay)).toHaveLength(592);
    for (const [key,value] of Object.entries(overlay)) {
      expect(golden).toHaveProperty(key);
      const prior=golden[key]!.split("|");
      const current=value.split("|");
      expect(current.slice(2),key).toEqual(prior.slice(2));
      if (prior[1] !== current[1]) expect([
        "sign-in|sign-in,forgot-password",
        "privacy-preferences,delete-account|security,privacy-preferences,delete-account"
      ]).toContain(`${prior[1]}|${current[1]}`);
    }
    const v131 = JSON.parse(readFileSync(V131, "utf8")) as Record<string,string>;
    const beforeV131 = {...golden,...overlay};
    for (const [key,value] of Object.entries(v131)) {
      expect(golden).toHaveProperty(key);
      const prior = beforeV131[key]!.split("|");
      const current = value.split("|");
      expect(current.slice(1), key).toEqual(prior.slice(1));
      if (prior[0] !== "") expect(current[0], key).not.toBe("");
    }
    const r22Public = JSON.parse(readFileSync(R22_PUBLIC, "utf8")) as Record<string,string>;
    const beforeR22 = {...golden,...overlay,...v131};
    expect(Object.keys(r22Public)).toHaveLength(18);
    for (const [key,value] of Object.entries(r22Public)) {
      const prior = beforeR22[key]!.split("|");
      const current = value.split("|");
      expect(current.slice(1), key).toEqual(prior.slice(1));
      expect(current[0]!.split(",").sort(), key).toEqual(prior[0]!.split(",").sort());
    }
    const companyDetails = JSON.parse(readFileSync(COMPANY_DETAILS, "utf8")) as Record<string,string>;
    const beforeCompanyDetails = {...beforeR22,...r22Public};
    expect(queriesIn("en")[7]).toBe(`${msg("en", "chrome:chrome.legal.notice")}?`);
    expect(Object.keys(companyDetails).sort()).toEqual(SUPPORT_LOCALES.filter((l) => l !== "en" && l !== "ro")
      .flatMap((language) => [`${language}|in|en7`, `${language}|out|en7`]).sort());
    const legalNoticeArticles = SUPPORT_CAPABILITIES.find(({ id }) => id === "legal-notice")!.articleIds;
    for (const [key,value] of Object.entries(companyDetails)) {
      const prior = beforeCompanyDetails[key]!.split("|");
      const current = value.split("|");
      expect(current.slice(1), key).toEqual(prior.slice(1));
      expect(current[0]!.split(","), key).toEqual([...legalNoticeArticles]);
      for (const source of current[0]!.split(",")) expect(prior[0]!.split(","), key).toContain(source);
    }
    const translations = JSON.parse(readFileSync(TRANSLATIONS, "utf8")) as Record<string,string>;
    const beforeTranslations = {...beforeCompanyDetails,...companyDetails};
    expect(Object.keys(translations)).toHaveLength(23);
    for (const [key,value] of Object.entries(translations)) {
      expect(["7", "10"], key).toContain(key.split("|")[2]);
      expect(value.split("|").slice(2), key).toEqual(beforeTranslations[key]!.split("|").slice(2));
    }
    const helpChatSaves = JSON.parse(readFileSync(HELP_CHAT_SAVES, "utf8")) as Record<string,string>;
    const beforeHelpChatSaves = {...beforeTranslations,...translations};
    expect(Object.keys(helpChatSaves)).toHaveLength(68);
    for (const [key,value] of Object.entries(helpChatSaves)) {
      expect(["5", "en5"], key).toContain(key.split("|")[2]);
      const prior = beforeHelpChatSaves[key]!.split("|");
      const current = value.split("|");
      expect(current.slice(1), key).toEqual(prior.slice(1));
      expect(current[0]!.split(",").sort(), key).toEqual(prior[0]!.split(",").sort());
    }
    const brandName = JSON.parse(readFileSync(BRAND_NAME, "utf8")) as Record<string,string>;
    const beforeBrandName = {...beforeHelpChatSaves,...helpChatSaves};
    const homeRows = ["de", "nl", "sv"].flatMap((language) => [`${language}|in|en31`, `${language}|out|en31`]);
    const orderRows = ["cs|in|23", "fr|in|23", "id|in|23", "pl|in|23", "sk|in|23", "cs|in|24", "sk|in|24"];
    const swapRows = ["fr|out|24", "pl|out|24"];
    expect(Object.keys(brandName).sort()).toEqual([...homeRows, ...orderRows, ...swapRows].sort());
    for (const key of homeRows) {
      const prior = beforeBrandName[key]!.split("|");
      const current = brandName[key]!.split("|");
      expect(current[0], key).toBe(prior[0]);
      expect(current[1], key).toBe(`home,${prior[1]}`);
      expect(current.slice(2), key).toEqual(prior.slice(2));
    }
    for (const key of orderRows) {
      const prior = beforeBrandName[key]!.split("|");
      const current = brandName[key]!.split("|");
      expect(current[0]!.split(",")[0], key).toBe("app-navigation");
      expect(current[0]!.split(",").sort(), key).toEqual(prior[0]!.split(",").sort());
      expect(current.slice(1), key).toEqual(prior.slice(1));
    }
    for (const key of swapRows) {
      const prior = beforeBrandName[key]!.split("|");
      const current = brandName[key]!.split("|");
      expect(prior[0], key).toBe("view-public-debate,browse-public-debates,public-answer-disclosure");
      expect(current[0], key).toBe("view-public-debate,browse-public-debates,app-navigation");
      expect(current[1], key).toBe(prior[1]);
      expect([prior[2], current[2]], key).toEqual(["", "app-navigation"]);
      expect(current[3], key).toBe(prior[3]);
    }
    expect(now).toEqual({...beforeBrandName,...brandName});
  });
});
