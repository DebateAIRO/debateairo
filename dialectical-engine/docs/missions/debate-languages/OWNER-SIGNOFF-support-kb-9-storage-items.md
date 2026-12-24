# Owner sign-off: the help chat's cookie article (privacy-consent, en and ro), 9 storage items

Session: 97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, Pending work before dezbatere.ro upload; the owner answered the help-article question on 2026-12-24; the question named the one change, 8 to 9, without showing the texts)
Date: 2026-12-24

## The question and the owner's answer, word for word

> The kept dig box adds one item to what the site stores in your browser, and you signed "9 items" for the English policy. The help chat's article on cookies still says 8 items, in English and Romanian, and four short chat texts say the same. Shall they say 9 too, when the kept dig box merges?

The owner's answer:

> Yes, 9 everywhere (Recommended)

## What the answer covers

- The number 8 becomes 9, once in each article and once in each of the four chat texts (two per language). Nothing else in
  them changes; `sources` and `verified_against` stay too. The question named the change and did not show the six texts;
  the owner signed them with 8 on 2026-12-16 (OWNER-SIGNOFF-support-kb-13-cookies.md beside this file).
- It holds together with the code that keeps the ninth item, `debateai.v4.kept`, which is in this tab's storage.

## The signed bytes

### packages/support-kb/content/privacy-consent.en.md

sha256 aa6f47584d51cff49379028e1efd2ba198a3a844f18cce048286c8055bd1b512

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

Dialectical Engine keeps 13 cookies and 9 items in your browser's storage, each needed for the service to work. Nothing is optional, and nothing is shared with anyone else. We set no analytics, advertising or tracking cookies. The full list, with how long each item is kept, is on the Cookies page at `/cookies` and in the What we store card. The card opens from the cookie notice, from the Cookies we store control in the site footer, from Settings, then Privacy, for signed-in users at `/settings#consent-privacy-heading`, and from the Cookies we store shortcut in the Help panel. `/privacy`, `/terms`, `/cookies` and `/legal` are pages of this site. There is no switch to turn any of these items off. To refuse them, block or delete cookies and site data for this site in your browser settings; signing in and the remembering of your language and display choices then stop working, and the cookie notice shows again.
```

### recovery/components.json, privacy-consent.en

modelProjection sha256 6b83068dbf26380cb3c58372ed956787ffd91fb5be7f08a99675488bc667ae9e

> Dialectical Engine keeps 13 cookies and 9 items in the browser's storage, each needed for the service to work; nothing is optional and nothing is shared with anyone else. We set no analytics, advertising or tracking cookies. The full list, with how long each item is kept, is on the Cookies page and in the What we store card, which opens from the cookie notice, from the Cookies we store control in the site footer, from Settings, then Privacy, for signed-in users, and from the Cookies we store shortcut in the Help panel. The Privacy policy, Terms of service, Cookies and Legal notice pages are pages of this site. There is no switch: to refuse these items, block or delete cookies and site data for this site in the browser settings; signing in and the remembering of language and display choices then stop working, and the cookie notice shows again.

fallback sha256 c62e60c481f3778ee0d3fd9ed524dd73941ee140f853ae2965c673666c32940f

> Dialectical Engine keeps 13 cookies and 9 browser storage items, all needed for the service to work; none is optional and none is shared. We set no analytics, advertising or tracking cookies. See the full list on the Cookies page or in the What we store card, which opens from the cookie notice, the site footer, Settings then Privacy after sign in, or the Help panel. There is no switch: to refuse, block or delete cookies and site data in the browser settings; signing in and the remembered language and display choices then stop working, and the cookie notice shows again.

### packages/support-kb/content/privacy-consent.ro.md

sha256 ce6c6f2ae163083b816fd15afcecd80dad5d34868c117067e77ac6ff8bb5d96a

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

Dialectical Engine păstrează 13 module cookie și 9 elemente în spațiul de stocare al browserului tău, fiecare necesar pentru funcționarea serviciului. Nimic nu este opțional și nimic nu este partajat cu altcineva. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă, cu durata de păstrare a fiecărui element, se află pe pagina „Cookie-uri” la `/cookies` și în cardul „Ce stocăm”. Cardul se deschide din notificarea privind modulele cookie, din controlul „Modulele cookie pe care le stocăm” din subsolul site-ului, din „Setări”, apoi „Confidențialitate”, pentru utilizatorii autentificați, la `/settings#consent-privacy-heading`, și din scurtătura „Modulele cookie pe care le stocăm” din panoul „Ajutor”. `/privacy`, `/terms`, `/cookies` și `/legal` sunt pagini ale acestui site. Nu există niciun comutator pentru dezactivarea acestor elemente. Ca să le refuzi, blochează sau șterge modulele cookie și datele site-ului pentru acest site din setările browserului tău; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.
```

### recovery/components.json, privacy-consent.ro

modelProjection sha256 d177fc77e71e204bfa548e8778738297ea99db6b35cc17b639040c95c878af1b

> Dialectical Engine păstrează 13 module cookie și 9 elemente în spațiul de stocare al browserului, fiecare necesar pentru funcționarea serviciului; nimic nu este opțional și nimic nu este partajat cu altcineva. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă, cu durata de păstrare a fiecărui element, se află pe pagina „Cookie-uri” și în cardul „Ce stocăm”, care se deschide din notificarea privind modulele cookie, din controlul „Modulele cookie pe care le stocăm” din subsolul site-ului, din „Setări”, apoi „Confidențialitate”, pentru utilizatorii autentificați, și din scurtătura „Modulele cookie pe care le stocăm” din panoul „Ajutor”. Paginile „Politica de confidențialitate”, „Termenii serviciului”, „Cookie-uri” și „Informații legale” sunt pagini ale acestui site. Nu există niciun comutator: ca să refuzi aceste elemente, blochează sau șterge modulele cookie și datele site-ului pentru acest site din setările browserului; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.

fallback sha256 d6d22b404cce7642cfd077e22b549023d1d99952b56b2e0c5efc26cc5fdd18a4

> Dialectical Engine păstrează 13 module cookie și 9 elemente de stocare în browser, toate necesare pentru funcționarea serviciului; niciunul nu este opțional și niciunul nu este partajat. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă este pe pagina „Cookie-uri” sau în cardul „Ce stocăm”, care se deschide din notificarea privind modulele cookie, din subsolul site-ului, din „Setări”, apoi „Confidențialitate” după autentificare, sau din panoul „Ajutor”. Nu există niciun comutator: ca să refuzi, blochează sau șterge modulele cookie și datele site-ului din setările browserului; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.

### recovery/components.json

componentFileSha256 eb4b3e456b9ca4cd8e91016ccfdabc9c60fd5decff98254e143ee8043f7fad2f
