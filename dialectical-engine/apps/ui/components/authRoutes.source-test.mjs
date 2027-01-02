import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => {
  try {
    return readFileSync(new URL(path, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

// The sign-in page and the steps it is put together from.
const login = ["./LoginFlow.tsx", "./auth/signInSteps.ts", "./auth/SignInStepParts.tsx", "./auth/PasskeyHereOffer.tsx"].map(read).join("\n");
const mfaRecovery = read("./MfaRecoveryFlow.tsx");
const loginPage = read("../app/login/page.tsx");
const signUp = read("./SignUpFlow.tsx");
const shell = read("./AuthShell.tsx");
const gate = read("./AuthGate.tsx");
// What the gate shows, and does, once nobody is signed in: a part of its own, which My questions also uses for a sign-in that ends later.
const toLogIn = read("./ToLogIn.tsx");
const topBar = read("./TopBar.tsx");
const settingsPage = read("../app/settings/page.tsx");
const settingsClient = read("./SettingsPageClient.tsx");
// The redesign's stylesheets (app/layout.tsx): the design's app.css, the app's glue, and the sign-in screens' own CSS.
const styles = ["../app/design/app.css", "../app/design/base.css", "../app/design/shell.css", "../app/design/screens/30-auth.css"].map(read).join("\n");
const home = read("../app/page.tsx");
const verifyEmail = read("../app/verify-email/page.tsx");
const enrollMfa = read("../app/enroll-mfa/page.tsx");
const returnPath = read("../lib/returnPath.ts");
const signInWayBack = read("../lib/signInWayBack.ts");
const packageJson = read("../package.json");
const authMessages = JSON.parse(read("../messages/en/auth.json"));

test("login offers passkeys and only server-offered secure continuations",()=>{
 assert.match(login,/client\.beginLogin/);assert.match(login,/client\.completeLogin/);assert.match(login,/client\.completePasskeyLogin/);assert.match(login,/available_methods/);assert.match(login,/cancelConditional/);assert.match(login,/ageConfirmationRequired/);assert.match(login,/safeReturnPath/);
 assert.doesNotMatch(login,/localStorage|sessionStorage|failure\.message|authRules/);assert.equal(authMessages["auth.login.signInFailed"],"Email or password are incorrect. Please try again.");
});
test("signup has one email, phone, password, age and displayed consent evidence",()=>{
 assert.doesNotMatch(signUp,/name="(?:confirm-email|confirm-password|recovery-email)"|localStorage|sessionStorage|failure\.message/);
 assert.match(signUp,/<PhoneField/);assert.match(signUp,/name="password"/);assert.match(signUp,/autoComplete="new-password"/);assert.match(signUp,/<AgeConfirmBox idPrefix="signup"/);assert.match(signUp,/age_confirmed: true/);assert.doesNotMatch(signUp,/checkAge|date_of_birth|DateOfBirthField/);assert.match(signUp,/validateSignup/);assert.match(signUp,/flight\.current/);assert.match(signUp,/termsDocument\.sha256/);assert.match(signUp,/privacyDocument\.sha256/);assert.match(signUp,/name="privacy-accepted"/);assert.match(signUp,/name="terms-accepted"/);assert.match(signUp,/<EmailPendingScreen/);
});

test("auth screens share the reference hierarchy and replace the inline gate", () => {
  // The redesign (build/app/kit.js shells.auth, 30-auth.js): the form on the left under its own top row, the threads on
  // the right carrying the screen's one large sentence (the eyebrow by default), the design's page title as the headline.
  assert.match(shell, /<div className="auth" data-own-chrome="">/);
  assert.match(shell, /<h1 className="h-page" id="auth-title"/);
  assert.match(shell, /\{say \?\? eyebrow\}/);
  assert.match(styles, /\.auth\{[^}]*display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(styles, /\.authBody\{/);
  assert.match(styles, /\.au-flow\{/);
  // Below 1000px the form takes the whole width and the threads' side steps back (it holds nothing a person needs).
  assert.match(styles, /@media \(max-width:999px\)\{[\s\S]*?\.auth\{grid-template-columns:minmax\(0,1fr\)\}[\s\S]*?\.authSide\{display:none\}/);
  // V4 review ask-f1 and public-f13, V4 screen review (map-f6, wait-f1): the gate sends a signed-out person to the
  // dedicated sign-in route with the way back to the page they opened, from its path and query only (the fragment never
  // travels). lib/returnPath decides which addresses sign-in may return to (signInHref); lib/signInWayBack only names
  // this page, and the sign-in page keeps only a path on this site (safeReturnPath).
  // Pin updated 2 Jan 2027 (flicker check): a signed-out person is sent on by the gate itself, and the part that says so (ToLogIn) shows
  // only when that takes long. The page's own content is drawn in two places, both only once nothing is waited for.
  assert.match(gate, /const leaving = !checking && !authenticated;/);
  assert.match(gate, /if \(!leaving\) return undefined;\s*window\.location\.replace\(signInHrefFor\(currentReturnPath\(\)\)\);/);
  assert.match(gate, /if \(leaving && leavingSlowly\) return <ToLogIn catalog=\{catalog\} started \/>;\s*const waiting = checking \|\| leaving;/);
  assert.match(gate, /sessionPending=\{waiting\}>\s*\{waiting \? null : children\(SESSION_MARKER\)\}/);
  assert.match(gate, /\n  if \(waiting\) return [^\n]*;\n  return <>\{children\(SESSION_MARKER\)\}<\/>;\n\}\s*$/);
  assert.equal(gate.split("children(SESSION_MARKER)").length - 1, 2);
  assert.match(toLogIn, /useEffect\(\(\) => \{\s*const href = signInHrefFor\(currentReturnPath\(\)\);\s*setSignIn\(href\);\s*if \(!started\) window\.location\.replace\(href\);\s*\}, \[started\]\);/);
  assert.doesNotMatch(gate, /window\.location\.hash/);
  assert.doesNotMatch(toLogIn, /window\.location\.hash/);
  assert.match(signInWayBack, /return signInHref\(returnPath\);/);
  assert.match(signInWayBack, /return `\$\{pathname\}\$\{search\}`;/);
  assert.match(returnPath, /export function signInHref\(here: string\): string/);
  assert.match(loginPage, /redirect\(safeReturnPath\(/);
  assert.doesNotMatch(gate, /beginLogin|completeLogin/);
  assert.doesNotMatch(toLogIn, /beginLogin|completeLogin/);
  // The sign-in pages draw their own chrome: the app's top bar and one-line footer step back there.
  assert.match(styles, /\.appShell:has\(\[data-own-chrome\]\) > \.topbar,\s*\.appShell:has\(\[data-own-chrome\]\) > \.footl\{display:none\}/);
});

test("every public and protected entry point reaches the dedicated auth routes", () => {
  // AccountMenu reads current session metadata; both account routes retain the real gate.
  assert.match(topBar, /<AccountMenu\s+catalog=\{catalog\}/);
  // The bar's Log in brings the visitor back to the page they were on, its query too, by the one rule of lib/returnPath.
  assert.match(topBar, /const wayBack = safeReturnPath\(/);
  assert.match(topBar, /`\/login\?next=\$\{encodeURIComponent\(wayBack\)\}`/);
  // Review F2 (REV-FIX-CATALOGS): the gate now receives the served newDebate
  // catalogue; the route (settings behind the AuthGate) is unchanged.
  // L4: the settings page is never covered by the accept screen.
  // B10c: the page also serves the billing catalogue, for the usage bars.
  // N19 (spec 2026-10-05 §2.18): and the card-saving sentence's manifest pair, for the upgrade's agreement.
  // 2026-11-28 redesign: the one plans read also gives each plan's quota line (`allowances`), beside the test mode.
  // 2026-12-29: and the line under each door to another account page (`navLines`, lib/settingsNav.ts).
  // 2027-01-02 flicker pass: and what the server read for this visit (`first`, lib/accountFirstScreen.ts), so the page is the first thing drawn.
  assert.match(settingsPage, /<SettingsPageClient catalog=\{catalog\} locale=\{locale\} newDebateCatalog=\{newDebateCatalog\} billingCatalog=\{billingCatalog\}\s+renewalConsent=\{currentDocument\("CONSENT_RENEWAL", locale\)\} testMode=\{plans\.testMode\} allowances=\{plans\.allowances\} navLines=\{navLines\} first=\{first\} \/>/);
  assert.match(settingsClient, /<AuthGate catalog=\{newDebateCatalog\} legalGate=\{false\} serverChecks=\{first\?\.checks\}>/);
  assert.match(home, /href="\/login"/);
  assert.match(home, /href="\/sign-up"/);
  assert.match(login, /useState\(["']\/sign-up["']\)/);
  assert.match(login, /href=\{signUpHref\}/);
  assert.match(signUp, /useState\(["']\/login["']\)/);
  assert.match(signUp, /href=\{loginHref\}/);
  // W11 fix 1: /login redirects a signed-in visitor to its ?next, which can be a card page
  // (/checkout?plan=…). A client-side <Link> would carry that redirect out inside the /sign-up
  // document, under the site's strict policy. A plain <a> makes /login a
  // full page load, so the card page arrives as a new document with its own policy.
  // 2026-11-28 redesign: the link wears the design's `link` class; it is still a plain <a>.
  assert.match(signUp, /<a (?:className="link" )?href=\{loginHref\}>/);
  assert.doesNotMatch(signUp, /<Link\b/);
  assert.doesNotMatch(signUp, /from "next\/link"/);
  // The same for the gate's own link to sign in, now that it carries ?next (V4 screen review): a plain <a>.
  assert.match(gate, /import \{ ToLogIn \} from "@\/components\/ToLogIn";/);
  assert.match(toLogIn, /window\.location\.replace\(href\)/);
  // 2026-11-28 redesign: the link wears the design's button class (40-settings SettingsGate); it is still a plain <a>.
  assert.match(toLogIn, /<a (?:className="btn" )?href=\{signIn\}>/);
  assert.doesNotMatch(gate, /from "next\/link"/);
  assert.doesNotMatch(toLogIn, /from "next\/link"/);
});

test("the project home confirms a real session before exposing its debate composer", () => {
  // The Turn 3 design replaced the "you're signed in" banner with the library
  // itself, so the session gate is now proven by the composer's own guard
  // rather than by that copy.
  // The session counts as confirmed only when the person's own list read answered (it runs beside the page's other reads).
  assert.match(home, /const \[publishedRead, ownRead, ageRead\] = await Promise\.all\(\[[\s\S]*?listDebatesPageServer\(token, undefined, userAgent, clientIp\)/);
  assert.match(home, /const sessionConfirmed = ownRead\.ok;/);
  // Task M8 (spec 2026-09-26 §14.4.7): the composer also reads the newDebate
  // catalogue, to say today's limit for new debates where the person typed.
  // Sensitive-data consent (V, 2026-09-29): it also records the interface locale with the consent.
  // Crisis check (V, 2026-09-30): and the edge's country, for the help-numbers screen.
  assert.match(home, /sessionConfirmed \? \([\s\S]*?<LibraryComposer catalog=\{catalog\} newDebateCatalog=\{newDebateCatalog\} roomCatalog=\{roomCatalog\} locale=\{locale\} crisisCountryHint=\{crisisCountryHint\} \/>/);
  // Task 16 (M8 review): only the two values the daily-limit message prints ship to the browser.
  assert.match(home, /const newDebateCatalog = dailyLimitMessageCatalog\(await loadNamespace\(locale, "newDebate"\)\);/);
  // 2026-11-28 redesign: the "start a debate" anchor is the composer's own section (20-lists-report.js), so it
  // still shows only once the session is confirmed.
  assert.match(read("./LibraryComposer.tsx"), /<section className="lb-comp[^"]*"[^>]*id="start-a-debate"/);
  assert.doesNotMatch(home, /<LibraryComposer catalog=\{catalog\} newDebateCatalog=\{newDebateCatalog\} roomCatalog=\{roomCatalog\} locale=\{locale\} crisisCountryHint=\{crisisCountryHint\} \/>[\s\S]*?\{error \?/);
});

test("the login route sends an already-authenticated browser back to its debate workspace", () => {
  // pin updated 2026-09-02: the page reads the session through readSessionCookie
  // (grammar-checked, L3-F5) instead of touching USER_TOKEN_COOKIE directly.
  assert.match(loginPage, /const cookieStore = await cookies\(\);[\s\S]*?readSessionCookie\(cookieStore\)/);
  assert.match(loginPage, /createServerContractClient/);
  assert.match(loginPage, /\.readSession\(\)/);
  assert.match(loginPage, /redirect\(safeReturnPath\(typeof requested === "string" \? requested : null\)\)/);
  assert.match(loginPage, /catch \{/);
  assert.match(loginPage, /return <LoginFlow catalog=\{catalog\} turnstile=\{turnstile\} providers=\{providers\} socialFailed=\{socialFailed\} \/>/);
});

test("verification remains one canonical mailed-link path and production builds gate every auth route", () => {
  assert.match(verifyEmail, /export \{ default \} from "\.\.\/enroll-mfa\/page"/);
  assert.match(packageJson, /assert-auth-front-door-routes\.mjs/);
});

test("ordinary top bar compacts without horizontal overflow at phone widths", () => {
  // The redesign (kit.top): one 64px row whose inner row is the page column less its gutters (16px on a phone); on a
  // phone the places a person goes step back (.hideS) and "Ask a question" says "Ask", so nothing runs off the screen.
  assert.match(styles, /\.topbar\{[^}]*height:64px/);
  assert.match(styles, /\.topIn\{height:100%;width:min\(1280px,calc\(100% - var\(--gut\) \* 2\)\);/);
  assert.match(styles, /@media \(max-width:759px\)\{\n\s*:root\{--gut:16px\}[\s\S]*?\.hideS\{display:none\}/);
  assert.match(styles, /@media \(max-width:759px\)\{\.showS\{display:inline\}\}/);
  assert.match(styles, /\.topLink\{[^}]*white-space:nowrap/);
  assert.match(topBar, /<span className="hideS">\{t\(catalog, "chrome\.startRound"\)\}<\/span><span className="showS">\{t\(catalog, "chrome\.askShort"\)\}<\/span>/);
});

test("auth headline is the design's page title, one size for every screen", () => {
  // The design's auth screens use the app's page title (app.css .h-page): a fixed size, not a viewport clamp.
  assert.match(styles, /\.h-page\{font-size:2\.25rem;line-height:1\.12\}/);
  assert.doesNotMatch(styles, /\.h-page\{[^}]*font-size:\s*clamp/);
});

test("desktop auth content is the design's 440px column", () => {
  assert.match(styles, /\.authBody\{[^}]*width:min\(440px,100%\);/);
});

test("auth failures retain public generic copy",()=>{assert.doesNotMatch(login,/failure\.message/);assert.doesNotMatch(signUp,/failure\.message/);assert.match(login,/auth\.login\.tooManyAttempts/);assert.match(login,/auth\.login\.recoveryCodeRejected/);assert.match(signUp,/auth\.signUp\.creationFailed/);});
test("signup uses password-manager autofill without recovery or confirmation fields",()=>{assert.match(signUp,/autoComplete="username"/);assert.match(signUp,/autoComplete="new-password"/);assert.doesNotMatch(signUp,/name="recovery-email"/);});

test("ordinary top bar delegates authenticated account navigation to the shared menu", () => {
  assert.match(topBar, /<AccountMenu\s+catalog=\{catalog\}/);
  assert.doesNotMatch(topBar, /chrome.askerRolePlaceholder|chrome.asker/);
  const menu = read("./AccountMenu.tsx");
  assert.match(menu, /client.readSession/);
  assert.match(menu, /href="\/settings\/security"/);
  assert.match(menu, /endSession/);
  assert.doesNotMatch(menu, /localStorage|sessionStorage/);
});

test("every credential-bearing auth form has an explicit query-free POST fallback", () => {
  const forms = [
    ...(login.match(/<form\b[^>]*>/g) ?? []).map((tag) => ({ route: "/login", tag })),
    ...(signUp.match(/<form\b[^>]*>/g) ?? []).map((tag) => ({ route: "/sign-up", tag }))
  ];

  assert.equal(forms.length, 3, "expected login credentials, login MFA, and sign-up forms");
  for (const { route, tag } of forms) {
    assert.match(tag, /\bmethod="post"/, `${route} form must never default to GET`);
    assert.match(tag, new RegExp(`\\baction="${route}"`), `${route} form must use a safe same-origin action`);
    assert.doesNotMatch(tag, /\baction="[^"]*\?/, `${route} action must not preserve a sensitive query`);
  }
});

test("mailed-token enrollment has no native form that could submit secrets before hydration", () => {
  const enrollment=read("./auth/SecurityEnrollment.tsx");
  assert.match(enrollment, /id="enrollment-code"/);
  assert.doesNotMatch(enrollMfa, /id="recovery-typeback"/);
  assert.match(enrollMfa, /<SecurityEnrollment/);
  assert.match(enrollment,/result.status\s*===\s*["']authenticated["']/);
  assert.doesNotMatch(enrollMfa, /<form\b/);
  assert.doesNotMatch(verifyEmail, /<form\b/);
});

// Review M4 2026-10-09: a used recovery code is never refilled, so sign-in shows no replacement code; the custody guard
// now covers the ten new codes shown during authenticator recovery.
test("new recovery-code custody synchronously blocks only home navigation", () => {
  assert.doesNotMatch(login, /replacement_recovery_code|EphemeralCodes|setRecoveryAcknowledgementPending\(true\)/);
  assert.match(mfaRecovery, /setRecoveryAcknowledgementPending\(true\)/);
  assert.match(mfaRecovery, /setRecoveryAcknowledgementPending\(false\)/);
  assert.match(topBar, /useRecoveryAcknowledgementPending\(\)/);
  assert.match(topBar, /homeNavigationAvailable=\{!recoveryAcknowledgementPending\}/);
  assert.match(topBar, /aria-disabled="true"/);
  assert.doesNotMatch(topBar, /href=\{href\}[\s\S]*?aria-disabled="true"/);
});
