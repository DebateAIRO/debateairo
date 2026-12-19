import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * How you sign in, in the English Terms and Privacy Policy (18 November 2026; Terms 1.4 and Privacy Policy 1.6 add the
 * emailed 6-digit code after a password, apps/api/src/sessions.ts and migrations/0200, and no longer name X, which the
 * site does not offer). The texts named only a password, an
 * authenticator app and recovery codes, and said two-factor authentication is mandatory. The code also has passkeys,
 * which sign you in on their own (apps/api/src/consumer-webauthn.ts), an optional phone number that is never verified
 * and is not a way to sign in (packages/kernel/src/manualPhone.ts), and Google sign-in
 * (apps/api/src/social-providers/provider.ts), advertised only when the sign-in relay is configured. A password, or a
 * Google account, always needs a second step (apps/api/src/sessions.ts, migrations/0178). Apple, Facebook and X sign-in
 * were taken out of the code and of both texts on 16 December 2026 (still 1.0): Google is the one company.
 */

const root = process.cwd();

/** Each pair is [the wording that is gone, the wording the text carries now]. */
const PRIVACY_SIGN_IN: readonly (readonly [string, string])[] = [
  [
    "password (stored as a hash, never in clear); your two-factor authentication secret (encrypted); ten recovery codes (stored as hashes); your pseudonym | You, at registration |",
    "password (stored as a hash, never in clear), unless you signed up with Google and have none; your two-factor authentication secret (encrypted), if you use an authenticator app; ten recovery codes (stored as hashes); whether you have switched off sign-in codes by email; for each passkey you create, the public key and identifier your device gives us, a count of its uses, whether it can be synced between your devices and is backed up, how your device reaches it, the name you give it, if any, and when it was created, last used or removed (the face, fingerprint or PIN check of a passkey happens on your device, and nothing of it reaches us), and, for a passkey added right after a sign-in with an emailed code, the date from which it can confirm changes to your account; if you sign in with Google, the identifier it gives you there (that company also sends us your name and email address there: we use them only to fill in the sign-up form, keep them in our server's memory for at most 5 minutes and do not store them, and if the email address you give us is one Google has confirmed, we do not send you a verification email; that company learns that you use our service, under its own privacy policy); a phone number, if you choose to give one (stored encrypted, and Settings shows only its last four digits unless you confirm it is you and ask to see the whole number; we do not check that it is yours, it is not a way to sign in, and we send no text messages to it); your pseudonym | You, at registration and in Settings; Google, if you sign in with it |"
  ],
  // Privacy 1.8: "always" left, and a browser remembered after both checks signs in with the password alone (0208).
  [
    "Passwords are hashed with Argon2id. Two-factor authentication is mandatory.",
    "Passwords are hashed with Argon2id. Signing in takes two checks. A password is never enough on its own, except on a browser you asked us to remember (below), and neither is a Google account: after it you must also give a code from your authenticator app, use a passkey or enter one of your recovery codes. After your password you may instead type a 6-digit code we send to your email address, unless you have switched this off in Settings. After both checks you may tick “Remember this device for 30 days”: on that browser your password alone then signs you in, for 30 days at most. This ends sooner when you change your password, your sign-in address or your authenticator app, when you switch emailed codes off (for a browser remembered with one), when a recovery of your account starts, or when you choose Forget remembered devices or sign out everywhere in Settings. A sign-in made this way counts as the weaker kind: a passkey it adds waits 7 days, and it cannot confirm or remove a passkey that waits. A passkey added right after a sign-in with an emailed code can confirm changes to your account only after 7 days, unless an older way of signing in confirms it sooner. A passkey signs you in on its own because it makes both checks itself: you must have the device it is on, and unlock it with your face, fingerprint or PIN. Your account must always keep a passkey or an authenticator app."
  ]
];
const TERMS_SIGN_IN: readonly (readonly [string, string])[] = [
  // Terms 1.5: a browser remembered after both steps signs in with the password alone (0208).
  [
    "You register with an email address, a password, a recovery email address and two-factor authentication, which is mandatory. We give you a random **pseudonym**, which is the name shown on anything you publish. It cannot be changed. Keep your password, your authentication app and your recovery codes safe.",
    "You register with an email address, and you may add a recovery email address and a phone number; we do not check that the number is yours, and you cannot sign in with it. You sign in with a passkey, which uses your device's usual face, fingerprint or PIN check, or with your password, or, where the sign-in page offers it, with your Google account. A Google account is never enough on its own, and neither is a password, except on a browser you asked us to remember: you must also give a code from your authentication app, use a passkey or enter one of your recovery codes. After your password you may instead type a 6-digit code we send to your email address, unless you have switched this off in Settings. After both steps you may ask us to remember the browser you are using; your password alone then signs you in on it for up to 30 days, as section 9 of the Privacy Policy explains. Ask this only on a browser that no one else uses. Your account must always keep a passkey or an authentication app. If you sign in with Google, that company's own terms also apply between you and it. We give you a random **pseudonym**, which is the name shown on anything you publish. It cannot be changed. Keep your password, your passkeys, your authentication app and your recovery codes safe."
  ]
];
const legal = (name: string): string => readFileSync(resolve(root, "apps/ui/legal/en", name), "utf8");

describe("sign-in methods, in the English legal texts", () => {
  const terms = legal("terms-of-service.md");
  const privacy = legal("privacy-policy.md");

  it("each text carries the new sign-in wording, once, and the replaced wording is gone", () => {
    for (const [name, text, swaps] of [["privacy-policy.md", privacy, PRIVACY_SIGN_IN], ["terms-of-service.md", terms, TERMS_SIGN_IN]] as const) {
      for (const [gone, now] of swaps) {
        expect(text.split(now), name).toHaveLength(2);
        expect(text, `${name}: the old wording is gone`).not.toContain(gone);
      }
    }
  });

  it("neither text says flatly that two-factor authentication is mandatory, since a passkey signs you in on its own", () => {
    for (const [name, text] of [["terms-of-service.md", terms], ["privacy-policy.md", privacy]] as const) {
      expect(text, name).not.toMatch(/two-factor authentication[^.]*mandatory/iu);
      expect(text, name).toContain("never enough on its own");
      expect(text, name).toMatch(/passkey/u);
      expect(text, name).toMatch(/face, fingerprint or PIN/u);
    }
  });

  it("both texts name Google sign-in where the sign-in page offers it, never Apple or X, and the phone number as no way to sign in", () => {
    for (const [name, text] of [["terms-of-service.md", terms], ["privacy-policy.md", privacy]] as const) {
      expect(text, name).toContain("Google account");
      expect(text, name).not.toMatch(/Apple/u);
      expect(text, name).not.toContain("Google or");
      // X is named nowhere: the change summary that said the text no longer names it left at 1.0 (4 December 2026).
      expect(text.split("\n").filter((line) => /(?<![A-Za-z])X(?![A-Za-z])/u.test(line)), name).toHaveLength(0);
      expect(text, name).toMatch(/phone number[^.]*(not a way to sign in|cannot sign in with it)/u);
    }
    // The Privacy Policy said "where the sign-in page offers it" only in its 3.13 history entry, which the 1.0 text no
    // longer carries; the Terms say it in section 6.
    expect(terms).toContain("where the sign-in page offers it");
    expect(privacy).toContain("we send no text messages to it");
    expect(privacy).not.toContain("X's permission screen");
    // After a password, a 6-digit code emailed to the sign-in address may be the second step (migrations/0200).
    for (const text of [terms, privacy]) {
      expect(text).toContain("After your password you may instead type a 6-digit code we send to your email address, unless you have switched this off in Settings.");
    }
  });

  it("the one company the texts name is the one the code can offer: Google", () => {
    const provider = readFileSync(resolve(root, "apps/api/src/social-providers/provider.ts"), "utf8");
    expect(provider).toContain("export type SocialProvider = 'google';");
    // A settings line may still name the three old companies; only its Google entries are kept.
    expect(provider).toContain("const google = inputs.filter((input): input is typeof input & { provider: SocialProvider } => input.provider === 'google');");
    expect(provider).not.toMatch(/appleid|facebook\.com|x\.com/u);
    expect(readFileSync(resolve(root, "packages/contract/src/social-auth.ts"), "utf8")).toContain("export const SocialProviderSchema = z.enum(['google']);");
    for (const text of [terms, privacy]) expect(text).not.toContain("Facebook");
    // The cookie Apple's return needed is gone from the cookie table.
    expect(privacy).not.toContain("__Host-debateai-social-apple");
  });

  it("neither text carries a change history since both started again at 1.0 (owner's decision of 4 December 2026)", () => {
    const history = (text: string): string[] => [...text.matchAll(/(Version|version) \d+\.\d+ replaced/gu)].map((match) => match[0]);
    expect(history(terms)).toEqual([]);
    expect(history(privacy)).toEqual([]);
    expect(terms).toMatch(/^\*\*Version 1\.0 · Effective /mu);
    expect(privacy).toMatch(/^\*\*Version 1\.0 · Effective /mu);
  });

  it("says the recovery email address is optional, and that Settings shows the whole phone number only after you confirm it is you", () => {
    // Sign-up never asks for a recovery address (apps/api/src/registration.ts: RegisterInput's recoveryEmail is optional,
    // and social sign-up drops it); Settings adds one (apps/ui/components/EmailSettings.tsx).
    expect(terms).toContain("You register with an email address, and you may add a recovery email address and a phone number;");
    expect(terms).not.toContain("You register with an email address and a recovery email address");
    const registration = readFileSync(resolve(root, "apps/api/src/registration.ts"), "utf8");
    expect(registration).toContain("readonly recoveryEmail?: string | null;");
    expect(registration).toContain('export type SocialRegisterInput = Omit<RegisterInput, "password" | "recoveryEmail">;');
    // Settings masks the number to its last four digits (apps/api/src/account-profile.ts) and shows it whole only after a
    // security confirmation (the READ_PHONE_PROFILE step-up in apps/ui/components/PhoneProfileCard.tsx).
    expect(privacy).toContain("Settings shows only its last four digits unless you confirm it is you and ask to see the whole number;");
    expect(readFileSync(resolve(root, "apps/api/src/account-profile.ts"), "utf8")).toContain("phone.slice(-4)");
    expect(readFileSync(resolve(root, "apps/ui/components/PhoneProfileCard.tsx"), "utf8")).toContain("client.revealPhoneProfile(result.step_up_grant.token)");
  });
});
