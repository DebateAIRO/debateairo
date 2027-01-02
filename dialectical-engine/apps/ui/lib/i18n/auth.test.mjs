import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";

const root = process.cwd();
const ownedFiles = [
  "components/LoginFlow.tsx",
  "components/auth/signInSteps.ts",
  "components/auth/SignInStepParts.tsx",
  "components/auth/PasskeyHereOffer.tsx",
  "components/SignUpFlow.tsx",
  "components/auth/EmailPendingScreen.tsx",
  "components/auth/PhoneField.tsx",
  "components/PhoneProfileCard.tsx",
  "components/SecuritySettings.tsx",
  "components/auth/InlineFieldMessage.tsx",
  "components/auth/ItalyApprovalBox.tsx",
  "components/auth/SecurityEnrollment.tsx",
  "components/auth/OnboardingEvidence.tsx",
  "components/auth/EphemeralCodes.tsx",
  "components/auth/EmailCodeForm.tsx",
  "components/auth/LockoutPrompt.tsx",
  "components/auth/SecurityConfirmation.tsx",
  "components/auth/SecurityActionResume.tsx",
  "components/auth/SocialCompleteFlow.tsx",
  "components/auth/SocialProviderButtons.tsx",
  "components/auth/VerificationResend.tsx",
  "components/auth/RecoveryFlow.tsx",
  "components/auth/RecoveryHelpFlow.tsx",
  "lib/authFormValidation.ts",
  "app/recover/page.tsx",
  "app/recover/help/page.tsx",
  "app/verify-recovery-email/page.tsx",
  "app/settings/security/page.tsx",
  "app/social/complete/page.tsx",
  "components/AuthShell.tsx",
  "components/RegionField.tsx",
  "components/AgeConfirmationFlow.tsx",
  "components/auth/AgeConfirmBox.tsx",
  "app/login/page.tsx",
  "app/sign-up/page.tsx",
  "app/verify-email/page.tsx",
  "app/enroll-mfa/page.tsx",
];
const source = (path) => readFileSync(join(root, path), "utf8");
const englishPath = join(root, "messages/en/auth.json");
const visibleAttributes = new Set(["alt", "aria-label", "placeholder", "title"]);
const allowedVisibleLiterals = new Set([
  "DebateFirst",
  // Design Document v2: the auth card's wordmark sets "Engine" in its own span.
  "Dialectical",
  "Engine",
  "you@institution.edu",
  "XXXX-XXXX-XXXX-XXXX",
  "000000"
]);
const placeholders = (message) => [...message.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)]
  .map((match) => match[1])
  .sort();

function hardCodedVisibleEnglish(path) {
  const failures = [];
  const parsed = ts.createSourceFile(
    path,
    source(path),
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TSX
  );
  const add = (text) => {
    const normalized = text.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]{3,}/.test(normalized) && !allowedVisibleLiterals.has(normalized)) {
      failures.push(normalized);
    }
  };
  const inspect = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) add(node.getText(parsed));
    if (ts.isJsxAttribute(node) && visibleAttributes.has(node.name.getText(parsed))) {
      const initializer = node.initializer;
      if (initializer && ts.isStringLiteral(initializer)) add(initializer.text);
      if (
        initializer && ts.isJsxExpression(initializer) && initializer.expression &&
        (ts.isStringLiteral(initializer.expression) || ts.isNoSubstitutionTemplateLiteral(initializer.expression))
      ) add(initializer.expression.text);
    }
    if (
      ts.isJsxExpression(node) && node.expression &&
      (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression))
    ) add(node.expression.text);
    if (
      ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
      /^(?:setError|setMessage)$/.test(node.expression.text) &&
      node.arguments[0] &&
      (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))
    ) add(node.arguments[0].text);
    ts.forEachChild(node, inspect);
  };
  inspect(parsed);
  return failures;
}

test("every auth translation key used by the owned source exists in English", () => {
  assert.ok(existsSync(englishPath), "messages/en/auth.json must exist");
  const english = JSON.parse(readFileSync(englishPath, "utf8"));
  const used = new Set();
  for (const path of ownedFiles) {
    for (const match of source(path).matchAll(/["'](auth\.[A-Za-z0-9.]+)["']/g)) {
      used.add(match[1]);
    }
  }
  assert.ok(used.size > 0, "expected auth source files to use translation keys");
  assert.deepEqual([...used].sort(), Object.keys(english).sort());
});

test("all 35 locales expose the final auth key set and interpolation contract", () => {
  assert.ok(existsSync(englishPath), "messages/en/auth.json must exist");
  const english = JSON.parse(readFileSync(englishPath, "utf8"));
  const localeDirectories = readdirSync(join(root, "messages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.equal(localeDirectories.length, 35);
  for (const locale of localeDirectories) {
    const catalog = JSON.parse(source(`messages/${locale}/auth.json`));
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(english).sort(), `${locale}/auth keys`);
    for (const [key, englishMessage] of Object.entries(english)) {
      assert.equal(typeof catalog[key], "string", `${locale}/${key} must be a string`);
      assert.ok(catalog[key].trim().length > 0, `${locale}/${key} must not be empty`);
      assert.deepEqual(placeholders(catalog[key]), placeholders(englishMessage), `${locale}/${key} placeholders`);
    }
  }
});

test("S2-auth source has no hard-coded user-visible English", () => {
  const failures = ownedFiles.flatMap((path) =>
    hardCodedVisibleEnglish(path).map((text) => `${path}: ${text}`)
  );
  assert.deepEqual(failures, []);
});

test("auth server routes load the auth namespace and pass it to client flows", () => {
  assert.match(source("app/login/page.tsx"), /loadNamespace\(locale, "auth"\)/);
  // Auth UI repair (2026-10-09): the page also hands over the public Turnstile config for the
  // "Didn't get the verification email?" entry.
  assert.match(source("app/login/page.tsx"), /<LoginFlow catalog=\{catalog\} turnstile=\{turnstile\} providers=\{providers\} socialFailed=\{socialFailed\} \/>/);
  assert.match(source("app/sign-up/page.tsx"), /loadNamespace\(locale, "auth"\)/);
  assert.match(source("app/sign-up/page.tsx"), /<SignUpFlow catalog=\{catalog\} turnstile=\{turnstile\} suggestedCountry=\{signup\.country\} providers=\{providers\} \/>/);
  // Age gate: the home page stands in for itself with the one-time check while it is owed.
  assert.match(source("app/page.tsx"), /const authCatalog = await loadNamespace\(locale, "auth"\)/);
  assert.match(source("app/page.tsx"), /<AgeConfirmationFlow catalog=\{authCatalog\} \/>/);
});

test("client-only auth surfaces resolve the selected auth catalogue", () => {
  // dev has no app/error.tsx or app/global-error.tsx (those pages live on integration/all only).
  const enrollment = source("app/enroll-mfa/page.tsx");
  assert.doesNotMatch(enrollment, /messages\/en\/auth\.json/);
  assert.match(enrollment, /useSelectedAuthCatalog/);
  assert.match(enrollment, /useChromeI18n\(\)/);
});

// register-form F1 (slice/register-form-s01 26d2eec8) removed the Verify-email button and its
// resend path, so the resend response is now pinned ABSENT rather than localized.
test("sign-up localizes the successful registration response and has no resend response", () => {
  const signUp = source("components/SignUpFlow.tsx");
  assert.doesNotMatch(signUp, /result\.message/);
  assert.match(source("components/auth/EmailPendingScreen.tsx"), /auth\.signUp\.registrationSent/);
  assert.doesNotMatch(signUp, /auth\.signUp\.resendSent/);
});

test("the canonical verification route still delegates to MFA enrollment", () => {
  assert.match(source("app/verify-email/page.tsx"), /export \{ default \} from "\.\.\/enroll-mfa\/page"/);
});

test("all 35 signup headlines match the approved Appendix A exactly",()=>{const spec=readFileSync(join(root,"../../docs/superpowers/specs/2026-10-04-account-onboarding-passkeys-design.md"),"utf8");const rows=[...spec.matchAll(/^\| ([a-z]{2}) \| (.*?) \|$/gm)];assert.equal(rows.length,35);for(const [,locale,headline] of rows)assert.equal(JSON.parse(source(`messages/${locale}/auth.json`))["auth.signUp.title"],headline);});

// Italy clause approval S01 (final review): nothing may stand before the clause number. ItalyApprovalBox.tsx's
// clauseCells puts whatever the template has before {number} into the bold number cell, so in every catalog the
// clause template starts with {number}, names {title}, and carries no "§".
test("all 35 Italy approval clause templates start with {number}, name {title} and carry no §", () => {
  const localeDirectories = readdirSync(join(root, "messages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.equal(localeDirectories.length, 35);
  for (const locale of localeDirectories) {
    const clause = JSON.parse(source(`messages/${locale}/auth.json`))["auth.signUp.italyApprovalClause"];
    assert.equal(typeof clause, "string", `${locale}/auth.signUp.italyApprovalClause must be a string`);
    assert.ok(clause.startsWith("{number}"), `${locale}/auth.signUp.italyApprovalClause must start with {number}: ${clause}`);
    assert.ok(clause.includes("{title}"), `${locale}/auth.signUp.italyApprovalClause must contain {title}: ${clause}`);
    assert.ok(!clause.includes("§"), `${locale}/auth.signUp.italyApprovalClause must not contain §: ${clause}`);
  }
});
