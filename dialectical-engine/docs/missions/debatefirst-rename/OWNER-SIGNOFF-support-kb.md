# The help chat's articles name the product DebateFirst: the owner's order and what each record says (app-navigation, privacy-consent, product-identity; en and ro)

Session: debatefirst-rename-2026-12-31 (Claude Code desktop; the rename first made on 2026-12-16 in session 802fac4e-2756-4018-b380-9af6b91bdfd9 was never committed, and was made again on the texts of 2026-12-31)
Date: 2026-12-31

## The owner's words

On 16 December 2026 the owner asked for the product's shown name to change: "everywhere in the app replace
Dialectical-Engine with DebateFirst (On the shown parts)". Asked the same day, on a question card, "Should I rename the
help articles next, with you recorded as their reviewer?", the owner answered, word for word:

> Yes, help articles

That work stayed uncommitted. On 31 December 2026 the owner ordered it brought onto the current texts, word for word:

> Dialectical-Engine must be changed into DebateFirst everywhere, including TOS and policies. and cookies.

and added: "DebateFirst" stays the name in all languages.

The knowledge base holds its articles in English and Romanian only; every other language is answered from the English corpus.
The only change is the name: every "Dialectical Engine" becomes "DebateFirst", in three article pairs (their titles, and the
body of privacy-consent and product-identity), in the two chat texts of privacy-consent and product-identity in each
language, and in the catalog's label of the product-identity area ("About DebateFirst", "Despre DebateFirst"). No other word,
source line or `verified_against` value changed. The app-navigation pair changed in its title only, so its chat texts are
the same bytes as before and only the article digest in their rows moved.

## What each record says

The owner was not shown the texts again on 31 December 2026; this file holds their bytes. A record names the owner only
where the owner had already signed the text and the name is the one thing that changed since that signature:

- **catalog: OWNER.** Before the rename: OWNER, 2026-10-23, docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **article app-navigation.en: SOL.** Before the rename: SOL, 2026-11-19, docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md. The owner never signed this text as it stands, so the record stays SOL and says the owner has not read it.
- **article app-navigation.ro: SOL.** Before the rename: SOL, 2026-11-19, docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md. The owner never signed this text as it stands, so the record stays SOL and says the owner has not read it.
- **article privacy-consent.en: OWNER.** Before the rename: OWNER, 2026-12-24, docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-9-storage-items.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **article privacy-consent.ro: OWNER.** Before the rename: OWNER, 2026-12-24, docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-9-storage-items.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **article product-identity.en: SOL.** Before the rename: SOL, 2026-09-17, docs/missions/support-conversation-20260914/reviews/PRODUCT-IDENTITY-EDITORIAL.md. The owner never signed this text as it stands, so the record stays SOL and says the owner has not read it.
- **article product-identity.ro: OWNER.** Before the rename: OWNER, 2026-12-22, docs/missions/translation/OWNER-SIGNOFF-support-kb-ro-ia.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **chat texts privacy-consent.en: OWNER.** Before the rename: OWNER, 2026-12-24, docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-9-storage-items.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **chat texts privacy-consent.ro: OWNER.** Before the rename: OWNER, 2026-12-24, docs/missions/debate-languages/OWNER-SIGNOFF-support-kb-9-storage-items.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **chat texts product-identity.en: SOL.** Before the rename: SOL, 2026-09-17, docs/missions/support-conversation-20260914/reviews/PRODUCT-IDENTITY-EDITORIAL.md. The owner never signed this text as it stands, so the record stays SOL and says the owner has not read it.
- **chat texts product-identity.ro: OWNER.** Before the rename: OWNER, 2026-12-22, docs/missions/translation/OWNER-SIGNOFF-support-kb-ro-ia.md. The bytes that differ from that signature are the product's name, which the owner ordered.
- **chat texts app-navigation (en, ro): unchanged.** They do not hold the name; their rows keep their record and only carry the article's new digest.

## The catalog

sha256 8fe28e75468bef55334d4328b40339d0d7ef72a85b9553db702e1d9fc96a009a

The one change in `packages/support-kb/src/catalog.ts`: the labels of the `product-identity` area, from
`labels("About Dialectical Engine", "Despre Dialectical Engine")` to `labels("About DebateFirst", "Despre DebateFirst")`.

## The bytes

### packages/support-kb/content/app-navigation.en.md

sha256 b00e373cc32d65cf5030284ceb2b26944d6b59e804cdeb133b837b7e8b1a9110

```markdown
---
id: app-navigation
lang: en
title: "Navigate DebateFirst"
status: shipped
sources:
  - apps/ui/components/landing/LandingChrome.tsx:37
  - apps/ui/components/TopBar.tsx:98
  - apps/ui/app/page.tsx:136
  - apps/ui/components/support/Assistant.tsx:106
  - apps/ui/components/SiteFooter.tsx:49
verified_against: "e4a6cf202"
ratified_by: ""
ratified_on: ""
---

The landing page links to Method and Pricing. Pricing is an informational section, not a checkout. Ask a question and New debate open the debate creator after sign-in; a signed-out visitor is taken to sign in first.

Home is the debate library. Your debates is the signed-in visitor's private list, while Public debates is the published catalog. Support can explain these tabs and offer their fixed navigation, but it cannot read either visitor-specific list or invent a debate link. Account and Settings open account settings for a signed-in visitor. The theme control (☀/☾) changes only this browser's display.

Help opens the free-text Support conversation. Topic buttons and suggested questions are optional shortcuts that fill or send ordinary Support text; they are not the only questions Support accepts. The small panel that the Help button opens, Cookies we store (it opens the What we store list), and the theme control stay in the page or browser and are described in prose rather than as remote operations. Report a bug primes ordinary public-guide text in the Support composer and sends nothing to a person. To reach a person, write to support@dezbatere.ro, the address Talk to a human shows.
```

### recovery/components.json, app-navigation.en

modelProjection sha256 b01d868a22a45b301634464e927371f41dd3856ebe6f943d3c39df9e34ca5c30

> The landing page links to Method and Pricing; Pricing is informational, not checkout. Ask a question and New debate open the debate creator after authentication. Home is the library: Your debates is private to the authenticated visitor and Public debates is the published catalog. Account and Settings open account settings. The theme control, the small panel of the Help button, and Cookies we store (it opens the What we store list) are local page or browser controls. Help accepts free text; topic buttons and suggested questions are optional shortcuts. Support can explain and offer fixed navigation but cannot read visitor lists or invent debate links. Report a bug primes ordinary public-guide text in the Support composer and sends nothing to a person. To reach a person, write to support@dezbatere.ro, the address Talk to a human shows.

fallback sha256 5f72d0d447cb61481951585f2bc42d3a0c5450ab504c1c8204a0c1a78505360a

> Use Home for the debate library, Public debates for the published catalog, and Help for a free-text Support conversation. Sign in before opening New debate, Your debates, Account, or Settings. Pricing is informational; the theme control, the small Help panel, and Cookies we store (it opens the What we store list) are local controls. Support cannot read private lists or invent a debate link.

### packages/support-kb/content/app-navigation.ro.md

sha256 d961c01e8e5af0af35ffa7c0df8fddbb617998fe6b31b34cc65ca457ae5fcb47

```markdown
---
id: app-navigation
lang: ro
title: "Navighează în DebateFirst"
status: shipped
sources:
  - apps/ui/components/landing/LandingChrome.tsx:37
  - apps/ui/components/TopBar.tsx:98
  - apps/ui/app/page.tsx:136
  - apps/ui/components/support/Assistant.tsx:106
  - apps/ui/components/SiteFooter.tsx:49
verified_against: "e4a6cf202"
ratified_by: ""
ratified_on: ""
---

Pagina de prezentare oferă legături către „Metodă” și „Tarife”. „Tarife” este o secțiune informativă, nu o pagină de plată. „Puneți o întrebare” și „Dezbatere nouă” deschid creatorul de dezbateri după autentificare; un vizitator neautentificat este trimis mai întâi la autentificare.

„Acasă” este biblioteca de dezbateri. „Dezbaterile dvs.” este lista privată a vizitatorului autentificat, iar „Dezbateri publice” este catalogul publicat. Asistența poate explica aceste file și poate oferi navigarea lor fixă, dar nu poate citi lista privată a vizitatorului și nu poate inventa o legătură către o dezbatere. „Cont” și „Setări” deschid setările contului pentru un vizitator autentificat. Controlul temei (☀/☾) schimbă numai aspectul din acest browser.

„Ajutor” deschide conversația liberă cu Asistența. Butoanele de subiect și întrebările sugerate sunt scurtături opționale care completează sau trimit text obișnuit; ele nu limitează întrebările acceptate. Panoul mic deschis de butonul „Ajutor”, „Modulele cookie pe care le stocăm” (deschide lista „Ce stocăm”) și tema rămân controale locale ale paginii sau browserului și sunt explicate în text, nu executate de la distanță. „Raportați o eroare” completează text obișnuit pentru ghidul public în caseta Asistenței și nu trimite nimic unei persoane. Pentru a ajunge la o persoană, scrieți la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană”.
```

### recovery/components.json, app-navigation.ro

modelProjection sha256 1b38d0bba1e67870e7fcb1862b6cc3dc7731f4ffc338f897115e78b14c9b906e

> Pagina de prezentare oferă „Metodă” și „Tarife”; „Tarife” este informativ, nu o pagină de plată. „Puneți o întrebare” și „Dezbatere nouă” deschid creatorul după autentificare. „Acasă” este biblioteca: „Dezbaterile dvs.” este lista privată a vizitatorului autentificat, iar „Dezbateri publice” este catalogul publicat. „Cont” și „Setări” deschid setările contului. Tema, panoul mic al butonului „Ajutor” și „Modulele cookie pe care le stocăm” (deschide lista „Ce stocăm”) sunt controale locale. „Ajutor” acceptă text liber; butoanele de subiect și întrebările sugerate sunt scurtături opționale. Asistența poate explica și oferi navigare fixă, dar nu poate citi listele vizitatorului sau inventa legături către dezbateri. „Raportați o eroare” completează text obișnuit pentru ghidul public în caseta Asistenței și nu trimite nimic unei persoane. Pentru a ajunge la o persoană, scrieți la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană”.

fallback sha256 ce9355e41bd2e02b7197e69b09391bc44c4e3f5dfd57859ae54aca289df630c1

> Folosește „Acasă” pentru bibliotecă, „Dezbateri publice” pentru catalogul publicat și „Ajutor” pentru o conversație liberă cu Asistența. Autentifică-te înainte de „Dezbatere nouă”, „Dezbaterile dvs.”, „Cont” sau „Setări”. „Tarife” este informativ; tema, panoul mic al butonului „Ajutor” și „Modulele cookie pe care le stocăm” (deschide lista „Ce stocăm”) sunt controale locale. Asistența nu poate citi liste private sau inventa o legătură către o dezbatere.

### packages/support-kb/content/privacy-consent.en.md

sha256 ef7789c77b0d1c8a93a69072f391ca79ef3274e6d5c84417d8b8cd8af507790d

```markdown
---
id: privacy-consent
lang: en
title: "What DebateFirst stores in your browser"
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

DebateFirst keeps 13 cookies and 9 items in your browser's storage, each needed for the service to work. Nothing is optional, and nothing is shared with anyone else. We set no analytics, advertising or tracking cookies. The full list, with how long each item is kept, is on the Cookies page at `/cookies` and in the What we store card. The card opens from the cookie notice, from the Cookies we store control in the site footer, from Settings, then Privacy, for signed-in users at `/settings#consent-privacy-heading`, and from the Cookies we store shortcut in the Help panel. `/privacy`, `/terms`, `/cookies` and `/legal` are pages of this site. There is no switch to turn any of these items off. To refuse them, block or delete cookies and site data for this site in your browser settings; signing in and the remembering of your language and display choices then stop working, and the cookie notice shows again.
```

### recovery/components.json, privacy-consent.en

modelProjection sha256 84049e4db4f1404b4a1e265522fcf1aa7d77c4cb2d99fd51e5bd0ea158944e73

> DebateFirst keeps 13 cookies and 9 items in the browser's storage, each needed for the service to work; nothing is optional and nothing is shared with anyone else. We set no analytics, advertising or tracking cookies. The full list, with how long each item is kept, is on the Cookies page and in the What we store card, which opens from the cookie notice, from the Cookies we store control in the site footer, from Settings, then Privacy, for signed-in users, and from the Cookies we store shortcut in the Help panel. The Privacy policy, Terms of service, Cookies and Legal notice pages are pages of this site. There is no switch: to refuse these items, block or delete cookies and site data for this site in the browser settings; signing in and the remembering of language and display choices then stop working, and the cookie notice shows again.

fallback sha256 7dec4e531a38f501f7703d13c8b42a2cf502c97b5a1d8a2daae52d73bcdd5a59

> DebateFirst keeps 13 cookies and 9 browser storage items, all needed for the service to work; none is optional and none is shared. We set no analytics, advertising or tracking cookies. See the full list on the Cookies page or in the What we store card, which opens from the cookie notice, the site footer, Settings then Privacy after sign in, or the Help panel. There is no switch: to refuse, block or delete cookies and site data in the browser settings; signing in and the remembered language and display choices then stop working, and the cookie notice shows again.

### packages/support-kb/content/privacy-consent.ro.md

sha256 f8cf35d1d4434295e82d0b8206bed4aed4ea86ce6a77bb4d66278a0c6356b490

```markdown
---
id: privacy-consent
lang: ro
title: "Ce stochează DebateFirst în browserul tău"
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

DebateFirst păstrează 13 module cookie și 9 elemente în spațiul de stocare al browserului tău, fiecare necesar pentru funcționarea serviciului. Nimic nu este opțional și nimic nu este partajat cu altcineva. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă, cu durata de păstrare a fiecărui element, se află pe pagina „Cookie-uri” la `/cookies` și în cardul „Ce stocăm”. Cardul se deschide din notificarea privind modulele cookie, din controlul „Modulele cookie pe care le stocăm” din subsolul site-ului, din „Setări”, apoi „Confidențialitate”, pentru utilizatorii autentificați, la `/settings#consent-privacy-heading`, și din scurtătura „Modulele cookie pe care le stocăm” din panoul „Ajutor”. `/privacy`, `/terms`, `/cookies` și `/legal` sunt pagini ale acestui site. Nu există niciun comutator pentru dezactivarea acestor elemente. Ca să le refuzi, blochează sau șterge modulele cookie și datele site-ului pentru acest site din setările browserului tău; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.
```

### recovery/components.json, privacy-consent.ro

modelProjection sha256 cd2a0a382aa2d9dc6052fb2ec648535410adb08e5e792be6976ef9092fa056b0

> DebateFirst păstrează 13 module cookie și 9 elemente în spațiul de stocare al browserului, fiecare necesar pentru funcționarea serviciului; nimic nu este opțional și nimic nu este partajat cu altcineva. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă, cu durata de păstrare a fiecărui element, se află pe pagina „Cookie-uri” și în cardul „Ce stocăm”, care se deschide din notificarea privind modulele cookie, din controlul „Modulele cookie pe care le stocăm” din subsolul site-ului, din „Setări”, apoi „Confidențialitate”, pentru utilizatorii autentificați, și din scurtătura „Modulele cookie pe care le stocăm” din panoul „Ajutor”. Paginile „Politica de confidențialitate”, „Termenii serviciului”, „Cookie-uri” și „Informații legale” sunt pagini ale acestui site. Nu există niciun comutator: ca să refuzi aceste elemente, blochează sau șterge modulele cookie și datele site-ului pentru acest site din setările browserului; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.

fallback sha256 56493b72dcf62a722e7e80bf4ce1ad647b01e28d9d74e505f659b38fc8045057

> DebateFirst păstrează 13 module cookie și 9 elemente de stocare în browser, toate necesare pentru funcționarea serviciului; niciunul nu este opțional și niciunul nu este partajat. Nu setăm cookie-uri analitice, publicitare sau de urmărire. Lista completă este pe pagina „Cookie-uri” sau în cardul „Ce stocăm”, care se deschide din notificarea privind modulele cookie, din subsolul site-ului, din „Setări”, apoi „Confidențialitate” după autentificare, sau din panoul „Ajutor”. Nu există niciun comutator: ca să refuzi, blochează sau șterge modulele cookie și datele site-ului din setările browserului; atunci autentificarea și memorarea limbii și a opțiunilor de afișare nu mai funcționează, iar notificarea privind modulele cookie apare din nou.

### packages/support-kb/content/product-identity.en.md

sha256 9052fe5d14c37f5507667bc3ec524837455722d8ae440d0c0bb20b49684dd022

```markdown
---
id: product-identity
lang: en
title: "About DebateFirst"
status: shipped
sources:
  - apps/ui/app/layout.tsx:29
  - apps/ui/app/layout.tsx:30
  - apps/api/src/support/templates.ts:47
verified_against: "475c5a7e"
ratified_by: ""
ratified_on: ""
---

DebateFirst is the product name for this reasoning instrument. It lets several AI models argue a claim in a structured debate tree. Support can explain reviewed product behavior and point to verified pages, but it cannot sign visitors in, change accounts, or perform password resets.
```

### recovery/components.json, product-identity.en

modelProjection sha256 45ef3286815bc6b42a91a89125851a2a84cd8a8e19515473799ff37b4999b4fe

> DebateFirst is the product name for a reasoning instrument in which several AI models argue a claim in a structured debate tree. Support can explain reviewed product behavior and point to verified pages, but it cannot sign visitors in, change accounts, or perform password resets.

fallback sha256 9f6e1021574fe6d27116b437573019f1ec68f14a50873b10f1c10567ad106513

> DebateFirst is a reasoning instrument where several AI models argue a claim in a structured debate tree. Support can explain reviewed product behavior and point to verified pages. It cannot sign you in, change your account, or perform a password reset.

### packages/support-kb/content/product-identity.ro.md

sha256 034c2442a4480f0a4262f06397441070c0fd1fe508efccc22d9494774f4d18ae

```markdown
---
id: product-identity
lang: ro
title: "Despre DebateFirst"
status: shipped
sources:
  - apps/ui/app/layout.tsx:29
  - apps/ui/app/layout.tsx:30
  - apps/api/src/support/templates.ts:48
verified_against: "475c5a7e"
ratified_by: ""
ratified_on: ""
---

DebateFirst este numele produsului pentru acest instrument de raționament. Permite mai multor modele de IA să argumenteze o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate, dar nu poate autentifica vizitatori, modifica conturi sau efectua resetări de parolă.
```

### recovery/components.json, product-identity.ro

modelProjection sha256 599cd894098a207d776519c6eb23749b22c45a52020520671c925ebe66366752

> DebateFirst este numele produsului pentru un instrument de raționament în care mai multe modele de IA argumentează o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate, dar nu poate autentifica vizitatori, modifica conturi sau efectua resetări de parolă.

fallback sha256 cc4d1252dea2679fa791ba8f9f2cb8b2a56de634875e4172fa1598f9cdcd6698

> DebateFirst este un instrument de raționament în care mai multe modele de IA argumentează o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate. Nu te poate autentifica, nu îți poate modifica contul și nu poate efectua o resetare de parolă.

### recovery/components.json

componentFileSha256 63ca3558810eb4ca4337ac8dcdcdcd95278d6c906aa1ab18779871d820c46847
