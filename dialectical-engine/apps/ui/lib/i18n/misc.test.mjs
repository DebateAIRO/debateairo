import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

import { t, tPlural } from "./translate.ts";
import { assertLocalizedCatalog, assertTranslationSample } from "./catalogContractAssertions.mjs";

const root = process.cwd();
const namespace = "misc";
const ownedFiles = [
  "components/AnswerHonestyDrawer.tsx",
  "components/ModelPresentation.tsx",
  "components/ScoringErrorBoundary.tsx",
  "components/Toast.tsx",
  // S1b: the drawer's "Models chosen" job keys are literal here (MODEL_ASSIGNMENT_KEYS).
  "lib/modelStrength.ts"
];
const source = (path) => readFileSync(join(root, path), "utf8");
const sourceEntries = ownedFiles.map((path) => [path, source(path)]);
// The staff pages (the redesign's 60-staff screens, 28 Nov 2026) read a few shared words from misc.staff.*. Only the key
// check below covers them; their own words come from the staff catalogue, which has its own tests.
const staffFiles = [
  "components/PublicReviewPanel.tsx",
  "components/PublicationReviewsPanel.tsx",
  "components/StaffAccessPanel.tsx",
  "components/staff/TeamNav.tsx",
  "components/staff/staffWords.ts"
];
const keyEntries = [...sourceEntries, ...staffFiles.map((path) => [path, source(path)])];
const english = JSON.parse(source(`messages/en/${namespace}.json`));

function catalogKeysInSource(fileSource) {
  const keys = new Set();
  const pluralRoots = new Set(
    [...fileSource.matchAll(/\btPlural\(\s*catalog,\s*"(misc\.[^"]+)"/g)].map((match) => match[1])
  );
  for (const match of fileSource.matchAll(/"(misc\.[^"]+)"/g)) {
    const key = match[1];
    // a prefix a file builds its keys from ("misc.staff.") is not a key itself
    if (key.endsWith(".")) continue;
    if (pluralRoots.has(key)) {
      keys.add(`${key}.one`);
      keys.add(`${key}.other`);
    } else {
      keys.add(key);
    }
  }
  return keys;
}

// Keys the redesign no longer reads: the honesty drawer's "How to read this" eyebrow (build/app/screens/15-classic.js
// `honesty` has none). They stay in the 35 catalogues until the catalogue owner removes them; no source reads them.
const retiredKeys = new Set(["misc.answerHonesty.howToReadThis"]);

const brandOrToken = new Set(["AI"]);
const visibleAttributes = new Set(["alt", "aria-label", "placeholder", "title"]);

function visibleEnglish(path, fileSource) {
  const failures = [];
  const parsed = ts.createSourceFile(path, fileSource, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const add = (node, value) => {
    const text = value.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]{3,}/.test(text) && !brandOrToken.has(text)) {
      const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
      failures.push(`${path}:${line}: ${text}`);
    }
  };
  const inspect = (node) => {
    if (ts.isJsxText(node)) add(node, node.getText(parsed));
    if (ts.isJsxAttribute(node) && visibleAttributes.has(node.name.getText(parsed))) {
      const initializer = node.initializer;
      if (initializer && ts.isStringLiteral(initializer)) add(node, initializer.text);
      if (
        initializer && ts.isJsxExpression(initializer) && initializer.expression &&
        (ts.isStringLiteral(initializer.expression) || ts.isNoSubstitutionTemplateLiteral(initializer.expression))
      ) add(node, initializer.expression.text);
    }
    if (
      ts.isJsxExpression(node) && node.expression &&
      (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression))
    ) add(node, node.expression.text);
    ts.forEachChild(node, inspect);
  };
  inspect(parsed);
  return failures;
}

test("every misc key used by the owned components exists in English", () => {
  const used = new Set(keyEntries.flatMap(([, fileSource]) => [...catalogKeysInSource(fileSource)]));
  assert.ok(used.size >= 75, "expected the misc surfaces to migrate all user-visible copy");
  for (const key of retiredKeys) assert.ok(!used.has(key), `${key} is retired and read by no owned file`);
  assert.deepEqual(
    [...used].sort(),
    Object.keys(english).filter((key) => !retiredKeys.has(key)).sort(),
    "misc catalog has no missing or unused keys, apart from the retired ones"
  );
  assert.equal(t(english, "misc.model.houseUnavailable"), "House unavailable");
  assert.equal(t(english, "misc.answerHonesty.handle", { handle: "inspection-1" }), "Handle: inspection-1");
  assert.equal(
    tPlural(english, "misc.answerHonesty.executedLedgerEntries", 2, "en"),
    "2 executed ledger entries."
  );
});

test("all 35 locales carry the exact misc contract and translated sample", () => {
  const locales = readdirSync(join(root, "messages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.equal(locales.length, 35);
  const catalogs = new Map();
  for (const locale of locales) {
    const localized = JSON.parse(source(`messages/${locale}/misc.json`));
    catalogs.set(locale, localized);
    assertLocalizedCatalog({ english, localized, locale, namespace });
  }
  assertTranslationSample({ catalogs, english, namespace });
});

test("misc components contain no hard-coded user-visible English", () => {
  assert.deepEqual(sourceEntries.flatMap(([path, fileSource]) => visibleEnglish(path, fileSource)), []);
});

test("safe English fallbacks and existing component behavior remain intact", () => {
  // Named, not sliced from ownedFiles, so a later entry cannot move which files are checked.
  for (const path of [
    "components/AnswerHonestyDrawer.tsx",
    "components/ModelPresentation.tsx",
    "components/ScoringErrorBoundary.tsx"
  ]) {
    assert.match(source(path), /import miscEnglish from "@\/messages\/en\/misc\.json"/);
  }

  const honesty = source("components/AnswerHonestyDrawer.tsx");
  for (const contractField of [
    "condition_mark_records",
    "cost_envelope",
    "memory_disclosure",
    "inspection_handle",
    "ledger_digest_handle",
    "shadow_suppressions"
  ]) {
    assert.ok(honesty.includes(contractField), `honesty drawer keeps ${contractField}`);
  }
  // FIX-DEBATE-CATALOGS follow-up 2: the projection now runs in the reader's compose catalogue.
  assert.match(honesty, /unrepresentedEdges\(answer, composeCatalog\)/);
  assert.match(honesty, /data-ai-generated="true"/);

  const model = source("components/ModelPresentation.tsx");
  for (const maker of ["anthropic", "openai", "google", "xai", "alibaba"]) {
    assert.match(model, new RegExp(`case "${maker}"`));
  }
  // FIX-DEBATE-CATALOGS follow-up 2: the family name now reads the reader's compose catalogue.
  assert.match(model, /makerIdentityLabel\(\{ maker, modelId, catalog: composeCatalog \}\)/);
  assert.match(model, /data-maker-absence/);

  const boundary = source("components/ScoringErrorBoundary.tsx");
  assert.match(boundary, /this\.props\.fallback \?\?/);
  assert.match(boundary, /role="status" aria-live="polite"/);

  const toast = source("components/Toast.tsx");
  // The toast is spoken through the layout's always-mounted live region, not by a region that
  // mounts already holding its text (which several screen readers skip).
  // The redesign (app.css .toast): ink, a tick, the words; the drawn toast stays hidden from screen readers.
  assert.match(toast, /className="toast toastShown" aria-hidden="true"/);
  assert.match(toast, /announce\(message\)/);
  assert.match(source("app/layout.tsx"), /id="app-announcer" className="srOnly" role="status" aria-live="polite"/);
  assert.match(toast, /<I\.tick \/>/);
  assert.match(toast, /\{message\}/);
});

test("the English allowlist no longer exempts misc-owned files", () => {
  const allowlist = source("lib/i18n/english-allowlist.txt");
  for (const path of ownedFiles) {
    assert.doesNotMatch(
      allowlist,
      new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m")
    );
  }
});
