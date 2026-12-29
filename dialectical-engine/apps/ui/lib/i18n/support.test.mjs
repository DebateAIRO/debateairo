import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { LOCALES } from "./locales.ts";
import { assertLocalizedCatalog } from "./catalogContractAssertions.mjs";

const root = process.cwd();
const source = (path) => readFileSync(join(root, path), "utf8");
const english = JSON.parse(source("messages/en/support.json"));
const expectedKeys = [
  "support.fullPage",
  "support.message",
  "support.send",
  "support.talkToHuman",
  "support.notice",
  // The notice's link to the Privacy Policy, drawn after the notice's sentence.
  "support.noticePrivacyLink",
  "support.humanAddress",
  // After the support address, when a saved conversation is held: quote its reference so the team can find it.
  "support.humanAddressReference",
  "support.tooLong",
  "support.helpUnavailable",
  "support.close",
  "support.placeholder",
  "support.sources",
  "support.actions",
  "support.unavailable",
  "support.topic.gettingStarted",
  "support.topic.gettingStarted.prompt",
  "support.topic.reading",
  "support.topic.reading.prompt",
  "support.topic.scores",
  "support.topic.scores.prompt",
  "support.topic.publishing",
  "support.topic.publishing.prompt",
  "support.topic.account",
  "support.topic.account.prompt",
  "support.topic.privacy",
  "support.topic.privacy.prompt",
  "support.suggestion.bug",
  "support.suggestion.conversation",
  "support.suggestion.unpublish",
  "support.browseByTopic",
  "support.serviceStatus",
  "support.debateEngine",
  "support.scoringQueue",
  "support.modelFleet",
  "support.status.unavailable",
  "support.status.checking",
  "support.status.online",
  "support.status.check",
  "support.status.normal",
  "support.status.inApp",
  "support.agentTitle",
  "support.aiLead",
  "support.newConversation",
  "support.timestamp",
  "support.conversation",
  "support.suggestions",
  "support.thisConversation",
  "support.opened",
  "support.thisVisit",
  "support.data",
  "support.publicGuidance",
  // The saved conversation's reference, shown under "This conversation" on the help page once the server saved one.
  "support.conversationReference",
  "support.needPerson",
  "support.escalateBody",
  "support.shortcuts",
  "support.bannerLead",
  // FIX-DEBATE-CATALOGS follow-up 4 (review F1/F4): the banner's own label key.
  "support.aiDisclosure",
  "support.action.openYourDebate",
  "support.action.openPublicDebate",
  // Dev's English help-desk copy, each under its own key (FIX-PORT-UI): the English UI keeps
  // dev's bytes rather than borrowing a neighbouring key's different English.
  "support.status.available",
  "support.assistantLabel",
  "support.docsProductGuide",
  "support.viewSource",
  "support.agentLead",
  "support.modelFleetStatus",
  "support.reportBug",
  "support.shortcutNote",
  "support.agentConversation",
  "support.conversationDetails",
  "support.shortcutsLabel",
  "support.privacyPreferences",
  "support.aiBanner",
  "support.cookiePreferences",
  "support.recoverAccount",
  "support.countryUnavailable",
  // The redesign (build/app/screens/18-public-help.js): a source card's line, the screen reader's "You asked:" before the
  // person's turn, a source link named by its source, and "Help could not be loaded." split into the red card's two parts.
  "support.docsGuide",
  "support.youAsked",
  "support.viewSourceNamed",
  "support.helpUnavailableTitle",
  "support.helpUnavailableText",
  // The help widget (build/app/screens/95-help-widget.js): what its mark says while the panel is shut, and the line of a
  // reply being written.
  "support.writing",
  "support.replyWaiting"
].sort();

test("all 35 locales expose the exact 83-key support chrome contract", () => {
  assert.deepEqual(Object.keys(english).sort(), expectedKeys);
  const locales = readdirSync(join(root, "messages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(locales, LOCALES.map(({ code }) => code).sort());
  for (const locale of locales) {
    const localized = JSON.parse(source(`messages/${locale}/support.json`));
    assertLocalizedCatalog({ english, localized, locale, namespace: "support" });
    assert.equal(localized["support.recoverAccount"],JSON.parse(source(`messages/${locale}/auth.json`))["auth.recovery.title"]);
    // Paid plans G3a: where support is not offered it says the sign-up page's own sentence.
    assert.equal(localized["support.countryUnavailable"],JSON.parse(source(`messages/${locale}/auth.json`))["auth.signUp.countryUnavailable"]);
  }
});

test("support chrome uses the shared catalogue and removes the language override", () => {
  const assistant = source("components/support/Assistant.tsx");
  const widget = source("components/support/SupportWidget.tsx");
  const notice = source("components/AiNotice.tsx");
  const help = source("app/help/page.tsx");

  assert.doesNotMatch(`${assistant}\n${widget}`, /Language override/);
  assert.doesNotMatch(assistant, /const (?:DISCLOSURE|WORDS|REQUEST_UNAVAILABLE)\b/);
  assert.doesNotMatch(notice, /language\s*===\s*"ro"|language\?:/);
  assert.doesNotMatch(help, /["'][A-Za-z][^"']*\s[^"']*["']/);
  assert.doesNotMatch(
    source("lib/i18n/english-allowlist.txt"),
    /^(?:components\/support\/\*\*|app\/help\/page\.tsx)$/m
  );
});

test("the root shared catalogue and English fallback include support", () => {
  const layout = source("app/layout.tsx");
  const translate = source("lib/i18n/translate.ts");
  assert.match(layout, /loadNamespace\(locale, "support"\)/);
  assert.match(layout, /\.\.\.support/);
  assert.match(translate, /import supportEnglish from "\.\.\/\.\.\/messages\/en\/support\.json"/);
  assert.match(translate, /\.\.\.supportEnglish/);
});
