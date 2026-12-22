# Owner sign-off: two Romanian help articles say „IA" (ai-transparency and product-identity)

Session: 97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, "Pending work before dezbatere.ro upload"; the owner answered the three questions in a question dialog on 2026-12-22)
Date: 2026-12-22

## The questions and the owner's answers, word for word

Question 1:

> Sign-off 1 of 3, the Romanian help page on how the site uses AI (it already carries your signature of 23 October). Six places change in the article, and the same wording in the help assistant's texts for it: the title „generat de AI" becomes „generat de IA"; „modele AI" becomes „modele de IA"; „Notificările privind AI" becomes „Notificările privind IA"; „o declarație privind AI" becomes „o declarație privind IA"; „generate de AI" becomes „generate de IA"; „un sistem AI" becomes „un sistem de IA". Nothing else in the text changes. Do you sign this page again with these changes?

The owner's answer:

> Yes, I sign these changes

Question 2:

> Sign-off 2 of 3, the short Romanian help page that says what the product is. Until now it was reviewed only by the project's editorial AI session (17 September), so it would carry your signature for the first time; please read all of it. The new text: „Dialectical Engine este numele produsului pentru acest instrument de raționament. Permite mai multor modele de IA să argumenteze o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate, dar nu poate autentifica vizitatori, modifica conturi sau efectua resetări de parolă." The only change is „modele AI" to „modele de IA" (also in the help assistant's two texts for this page). Do you sign this page?

The owner's answer:

> Yes, I sign this text

Question 3:

> Sign-off 3 of 3. One hidden search word in the help catalogue also says „generat de AI". No reader sees it, and it has no effect (the help chat ignores words shorter than three letters). Changing it would need your signature on the whole catalogue of help pages, names and search words. What do you want?

The owner's answer:

> Leave it (Recommended)

## What the signature covers

- ai-transparency, Romanian: the article and the help assistant's two texts for it. The question listed the six changes; the
  rest of the text is the one the owner signed on 2026-10-23 (docs/missions/synthesis-flag/OWNER-SIGNOFF-S05-support-kb.md).
- product-identity, Romanian: the article, whose body the question showed in full, and the help assistant's two texts for it.
  The question named the one change in those two texts („modele AI" to „modele de IA") and did not show them.
- The search word in the catalogue stays as it was, so the catalogue keeps its record of 2026-10-23.

Before recording, the texts were compared with the questions: the product-identity body equals the quoted text character for
character, and the named changes are the only differences in the two articles and the four assistant texts. The English
articles and their records are unchanged. Help articles exist in English and Romanian only.

## The signed bytes

### packages/support-kb/content/ai-transparency.ro.md

sha256 266457a205f0364d138e4654ca4bdee07a9b0962edda657d1545c052e97ac184

```markdown
---
id: ai-transparency
lang: ro
title: "Cum este etichetat conținutul generat de IA"
status: shipped
sources:
  - apps/ui/app/ai-transparency/page.tsx:13
  - apps/ui/app/ai-transparency/page.tsx:16
  - apps/ui/app/ai-transparency/page.tsx:19
  - apps/ui/app/ai-transparency/page.tsx:22
  - apps/ui/app/ai-transparency/page.tsx:26
  - apps/ui/app/ai-transparency/page.tsx:29
  - apps/ui/app/ai-transparency/page.tsx:32
  - apps/ui/components/AiNotice.tsx:24
  - apps/ui/lib/aiDisclosure.ts:5
verified_against: "776359c3"
ratified_by: ""
ratified_on: ""
---

Pagina Transparență privind IA, la care duce legătura Cum etichetăm conținutul generat de IA, arată că argumentele, recenziile, scorurile, verdictele și răspunsurile asistenței sunt generate de modele de IA și pot fi inexacte sau incomplete. Tratează-le ca pe un material de analizat, nu ca pe fapte, și verifică afirmațiile și sursele lor înainte să te bazezi pe ele. Scorurile și verdictele evaluează argumentele; nu sunt o garanție a adevărului. Publicarea nu este precedată de nicio revizuire editorială umană, iar nicio persoană anume nu poartă responsabilitatea editorială pentru conținutul generat.

Notificările privind IA apar înainte de pornirea unei dezbateri, în bibliotecă, în dezbaterile private și publicate și în conversațiile de asistență, iar atribuirea înregistrată a modelului însoțește argumentele atunci când există. Conținutul generat poartă și un marcaj într-un format citibil automat, iar descărcările JSON ale dezbaterilor includ o declarație privind IA. Întrebarea ta și mesajele tale către asistență nu sunt etichetate ca generate de IA. Aceste marcaje nu sunt un filigran și nici un certificat de autenticitate, iar copierea textului simplu le poate elimina. Asistentul de suport este un sistem de IA. Pentru a ajunge la o persoană, scrie la support@dezbatere.ro; „Vorbiți cu o persoană” din Ajutor afișează această adresă.
```

### recovery/components.json, ai-transparency.ro

modelProjection sha256 c8f4e1805a200f593e528e18866f506712c8d4ce57fe9d5a0feee5d7d3ae61ad

> Pagina Transparență privind IA, la care duce legătura Cum etichetăm conținutul generat de IA, precizează că argumentele, recenziile, scorurile, verdictele și răspunsurile asistenței sunt generate de modele de IA și pot fi inexacte sau incomplete. Pagina recomandă ca ele să fie tratate ca material de analizat, nu ca fapte, iar afirmațiile și sursele lor să fie verificate înainte de a fi folosite. Scorurile și verdictele evaluează argumentele și nu sunt o garanție a adevărului. Publicarea nu este precedată de nicio revizuire editorială umană, iar nicio persoană anume nu poartă responsabilitatea editorială pentru conținutul generat. Notificările privind IA apar înainte de pornirea unei dezbateri, în bibliotecă, în dezbaterile private și publicate și în conversațiile de asistență, iar atribuirea înregistrată a modelului însoțește argumentele atunci când există. Conținutul generat poartă un marcaj într-un format citibil automat, iar descărcările JSON ale dezbaterilor includ o declarație privind IA; întrebările și mesajele către asistență scrise de oameni nu sunt etichetate ca generate de IA. Aceste marcaje nu sunt un filigran sau un certificat de autenticitate, iar copierea textului simplu le poate elimina. Asistentul de suport este un sistem de IA; o persoană poate fi contactată prin email la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană” din Ajutor.

fallback sha256 1ed5b299185d47f438cc1eddf41b3f3838a2abc9ac9bb907d1460844d3520b0f

> Pagina Transparență privind IA explică faptul că argumentele, recenziile, scorurile, verdictele și răspunsurile asistenței sunt generate de modele de IA și pot fi inexacte sau incomplete, așa că analizează-le în loc să le tratezi ca fapte. Scorurile și verdictele nu sunt o garanție a adevărului, iar publicarea nu este precedată de nicio revizuire editorială umană. Conținutul generat poartă un marcaj într-un format citibil automat, care nu este un filigran. Pentru a vorbi cu o persoană, scrie la support@dezbatere.ro; „Vorbiți cu o persoană” din Ajutor afișează această adresă.

### packages/support-kb/content/product-identity.ro.md

sha256 b9a8b79cab22d3e8195022abb13df7361fca41fd7922a0b4196f471d2f473e0c

```markdown
---
id: product-identity
lang: ro
title: "Despre Dialectical Engine"
status: shipped
sources:
  - apps/ui/app/layout.tsx:29
  - apps/ui/app/layout.tsx:30
  - apps/api/src/support/templates.ts:48
verified_against: "475c5a7e"
ratified_by: ""
ratified_on: ""
---

Dialectical Engine este numele produsului pentru acest instrument de raționament. Permite mai multor modele de IA să argumenteze o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate, dar nu poate autentifica vizitatori, modifica conturi sau efectua resetări de parolă.
```

### recovery/components.json, product-identity.ro

modelProjection sha256 67f94d878035b81a592d1ca09bcd40ccf1487283ec6ef0daa5e9198852c66bea

> Dialectical Engine este numele produsului pentru un instrument de raționament în care mai multe modele de IA argumentează o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate, dar nu poate autentifica vizitatori, modifica conturi sau efectua resetări de parolă.

fallback sha256 b903b5ce7f9b0a8787c99236980de5590d2007e93afc9a85902013d10460f418

> Dialectical Engine este un instrument de raționament în care mai multe modele de IA argumentează o afirmație într-un arbore structurat de dezbatere. Asistența poate explica funcționarea verificată a produsului și poate indica pagini verificate. Nu te poate autentifica, nu îți poate modifica contul și nu poate efectua o resetare de parolă.

### recovery/components.json

componentFileSha256 92df4895aef9e6cad398898665d0ea9ad2832e022a9d07bef1cc08325eb57ebf
