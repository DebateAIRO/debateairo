# Owner sign-off: the help chat's cookie article (privacy-consent, en and ro), 14 cookies

Session: d7ecae5e-b696-46e6-8959-baa4c01cd7cf (Claude Code desktop, debate-languages session; the owner answered the help-article question on 2026-12-11)
Date: 2026-12-11

## The question and the owner's answer

The language filter on the Public debates tab (design of 11 Dec 2026, PR DebateAIRO/debateairo#600) adds one cookie,
`debateai.debateLanguages`, which keeps the languages a reader added. The cookie notice, the What we store card, /cookies and
Privacy Policy section 13 now say 14 cookies and 8 storage items in every language. The help chat's article still said 13.

Asked in the session, as a question card:

> Should I update the help-chat article to 14 cookies, with you signing it off?

The owner's answer, word for word:

> Yes, update it

The knowledge base holds this article in English and Romanian only; every other language is answered from the English corpus.
The only change is the count: 13 cookies becomes 14, in both articles and in their two recovery texts each. The rest of the
text, the sources and `verified_against` are unchanged, as in the 18 November 2026 sign-off
(docs/missions/cookie-copy/OWNER-SIGNOFF-support-kb.md).

## Why

The inventory of record (apps/ui/lib/legal/pages.ts, LEGAL_COOKIES and LEGAL_BROWSER_STORAGE) now holds 14 cookies and
8 browser-storage items; the new row is `debateai.debateLanguages` (1 year, set only when a reader adds a language to the
Public debates list).

## The signed bytes

### packages/support-kb/content/privacy-consent.en.md

sha256 85e9f86b0b1cf2bad07288424257190acc1bc577cb073daef983ec733664842b

```markdown
---
id: privacy-consent
lang: en
title: "What Dialectical Engine stores in your browser"
status: shipped
sources:
  - apps/ui/messages/en/consent.json:8
  - apps/ui/messages/en/consent.json:14
  - apps/ui/messages/en/legal.json:75
  - apps/ui/messages/en/legal.json:110
  - apps/ui/messages/en/legal.json:111
  - apps/ui/messages/en/chrome.json:60
  - apps/ui/messages/en/consent.json:2
  - apps/ui/components/consent/CookieBar.tsx:61
  - apps/ui/components/SiteFooter.tsx:49
  - apps/ui/components/consent/ConsentSettingsPanel.tsx:38
  - apps/ui/components/support/Assistant.tsx:864
  - apps/ui/app/cookies/page.tsx:8
  - apps/ui/app/privacy/page.tsx:9
  - apps/ui/app/terms/page.tsx:9
  - apps/ui/app/legal/page.tsx:9
verified_against: "2b42a8db6"
ratified_by: ""
ratified_on: ""
---

Dialectical Engine keeps 14 cookies and 8 items in your browser's storage, each needed for the service to work. Nothing is optional, and nothing is shared with anyone else. We set no analytics, advertising or tracking cookies. The full list, with how long each item is kept, is on the Cookies page at `/cookies` and in the What we store card. The card opens from the cookie notice, from the Cookies we store control in the site footer, from Settings, then Privacy, for signed-in users at `/settings#consent-privacy-heading`, and from the Cookies we store shortcut in the Help panel. `/privacy`, `/terms`, `/cookies` and `/legal` are pages of this site. There is no switch to turn any of these items off. To refuse them, block or delete cookies and site data for this site in your browser settings; signing in and the remembering of your language and display choices then stop working, and the cookie notice shows again.
```

### recovery/components.json, privacy-consent.en

modelProjection sha256 c3bea2abe737a875510c318efbca4eb9d1cc7f238b914a0997fad66977827aae

> Dialectical Engine keeps 14 cookies and 8 items in the browser's storage, each needed for the service to work; nothing is optional and nothing is shared with anyone else. We set no analytics, advertising or tracking cookies. The full list, with how long each item is kept, is on the Cookies page and in the What we store card, which opens from the cookie notice, from the Cookies we store control in the site footer, from Settings, then Privacy, for signed-in users, and from the Cookies we store shortcut in the Help panel. The Privacy policy, Terms of service, Cookies and Legal notice pages are pages of this site. There is no switch: to refuse these items, block or delete cookies and site data for this site in the browser settings; signing in and the remembering of language and display choices then stop working, and the cookie notice shows again.

fallback sha256 a5872c952ac871ff9a64bcae005565c86ba8a08a634719cc12ef778fdc994266

> Dialectical Engine keeps 14 cookies and 8 browser storage items, all needed for the service to work; none is optional and none is shared. We set no analytics, advertising or tracking cookies. See the full list on the Cookies page or in the What we store card, which opens from the cookie notice, the site footer, Settings then Privacy after sign in, or the Help panel. There is no switch: to refuse, block or delete cookies and site data in the browser settings; signing in and the remembered language and display choices then stop working, and the cookie notice shows again.

### packages/support-kb/content/privacy-consent.ro.md

sha256 9d9b9a1dcc5916d7d80c17f2796434cf90f6d7081a62040628a0b8a8ee2bb544

```markdown
---
id: privacy-consent
lang: ro
title: "Ce stochează Dialectical Engine în browserul tău"
status: shipped
sources:
  - apps/ui/messages/ro/consent.json:8
  - apps/ui/messages/ro/consent.json:14
  - apps/ui/messages/ro/legal.json:75
  - apps/ui/messages/ro/legal.json:110
  - apps/ui/messages/ro/legal.json:111
  - apps/ui/messages/ro/chrome.json:60
  - apps/ui/messages/ro/consent.json:2
  - apps/ui/components/consent/CookieBar.tsx:61
  - apps/ui/components/SiteFooter.tsx:49
  - apps/ui/components/consent/ConsentSettingsPanel.tsx:38
  - apps/ui/components/support/Assistant.tsx:864
  - apps/ui/app/cookies/page.tsx:8
  - apps/ui/app/privacy/page.tsx:9
  - apps/ui/app/terms/page.tsx:9
  - apps/ui/app/legal/page.tsx:9
verified_against: "2b42a8db6"
ratified_by: ""
ratified_on: ""
---

Dialectical Engine păstrează 14 module cookie și 8 elemente în spațiul de stocare al browserului tău, fiecare necesar pentru funcționarea serviciului. Nimic nu este opțional și nimic nu este partajat cu altcineva. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă, cu durata de păstrare a fiecărui element, se află pe pagina „Cookie-uri” la `/cookies` și în cardul „Ce stocăm”. Cardul se deschide din notificarea privind modulele cookie, din controlul „Modulele cookie pe care le stocăm” din subsolul site-ului, din „Setări”, apoi „Confidențialitate”, pentru utilizatorii autentificați, la `/settings#consent-privacy-heading`, și din scurtătura „Modulele cookie pe care le stocăm” din panoul „Ajutor”. `/privacy`, `/terms`, `/cookies` și `/legal` sunt pagini ale acestui site. Nu există niciun comutator pentru dezactivarea acestor elemente. Ca să le refuzi, blochează sau șterge modulele cookie și datele site-ului pentru acest site din setările browserului tău; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.
```

### recovery/components.json, privacy-consent.ro

modelProjection sha256 692bdf0fe3db9ece35347d2d9b9a9c2a314d6ec15e2304d1df23a066efa77a9e

> Dialectical Engine păstrează 14 module cookie și 8 elemente în spațiul de stocare al browserului, fiecare necesar pentru funcționarea serviciului; nimic nu este opțional și nimic nu este partajat cu altcineva. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă, cu durata de păstrare a fiecărui element, se află pe pagina „Cookie-uri” și în cardul „Ce stocăm”, care se deschide din notificarea privind modulele cookie, din controlul „Modulele cookie pe care le stocăm” din subsolul site-ului, din „Setări”, apoi „Confidențialitate”, pentru utilizatorii autentificați, și din scurtătura „Modulele cookie pe care le stocăm” din panoul „Ajutor”. Paginile „Politica de confidențialitate”, „Termenii serviciului”, „Cookie-uri” și „Informații legale” sunt pagini ale acestui site. Nu există niciun comutator: ca să refuzi aceste elemente, blochează sau șterge modulele cookie și datele site-ului pentru acest site din setările browserului; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.

fallback sha256 236e106c0442879765a4ece1470e11b08795c27b5b313c573c09daa6b98fc065

> Dialectical Engine păstrează 14 module cookie și 8 elemente de stocare în browser, toate necesare pentru funcționarea serviciului; niciunul nu este opțional și niciunul nu este partajat. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă este pe pagina „Cookie-uri” sau în cardul „Ce stocăm”, care se deschide din notificarea privind modulele cookie, din subsolul site-ului, din „Setări”, apoi „Confidențialitate” după autentificare, sau din panoul „Ajutor”. Nu există niciun comutator: ca să refuzi, blochează sau șterge modulele cookie și datele site-ului din setările browserului; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.

### recovery/components.json

componentFileSha256 876a7fd9b0b961621019de5e5d85593b9572684851715f361db9be4acc42035f
