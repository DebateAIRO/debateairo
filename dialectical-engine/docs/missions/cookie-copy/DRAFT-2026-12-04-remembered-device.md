# Draft for the owner: "Remember this device" in the help article and the Terms (2026-12-04)

Nothing in this file is signed. Change 1 waits for the owner's signature; change 2 is drafted. No one but the owner records a sign-off.

## 1. The help chat's cookie article (privacy-consent, en and ro): needs the owner's signature

Migration 0208 adds a 14th cookie, `__Host-debateai-device` (HttpOnly, 30 days), set only when a person ticks "Remember this device for 30 days" after both sign-in steps. The inventory of record (apps/ui/lib/legal/pages.ts), /cookies, the cookie notice, the What we store card and Privacy Policy §13 (v1.8) now say 14 cookies and 22 items in every language.

The signed article still says 13. The API refuses to boot with a changed article unless the owner signs the new bytes, as in OWNER-SIGNOFF-support-kb.md, so the article was not changed.

Proposed change: only the number, on line 27 of each file, and the same in each file's recovery text.

- packages/support-kb/content/privacy-consent.en.md:
  "Dialectical Engine keeps **13** cookies and 8 items…" becomes "Dialectical Engine keeps **14** cookies and 8 items…"
- packages/support-kb/content/privacy-consent.ro.md:
  "Dialectical Engine păstrează **13** module cookie și 8 elemente…" becomes "Dialectical Engine păstrează **14** module cookie și 8 elemente…"

Everything else stays the same. Deleting cookies still signs a person out, and a remembered browser is forgotten with them.

## 2. Terms of Service §6, and both texts back to 1.0 (owner's decisions, 2026-12-04)

The owner chose first to change the Terms rather than hold the feature, then to keep both texts at 1.0, since the site is not launched. Section 6 of the Terms now reads, in all 35 languages:

> A Google or Apple account is never enough on its own, and neither is a password, except on a browser you asked us to remember: you must also give a code from your authentication app, use a passkey or enter one of your recovery codes. After your password you may instead type a 6-digit code we send to your email address, unless you have switched this off in Settings. After both steps you may ask us to remember the browser you are using; your password alone then signs you in on it for up to 30 days, as section 9 of the Privacy Policy explains. Ask this only on a browser that no one else uses.

Both texts start again at 1.0, as on 20 November: every language says 1.0, neither carries a change history (the Terms' section 14 ends on the versions page; the Privacy Policy's says only when it was last updated), the archive holds only the 70 texts at 1.0, /terms/versions lists 1.0 alone, and both re-acceptance floors stay 1.0, so nobody is asked to accept again. The wording is otherwise the drafted Privacy Policy 1.8 and Terms 1.5, the remembered browser and its cookie included. Both take effect on 4 December 2026 (legal:redate); if the upload is on a later day, run `pnpm run legal:redate --date <upload day>` again before it.
