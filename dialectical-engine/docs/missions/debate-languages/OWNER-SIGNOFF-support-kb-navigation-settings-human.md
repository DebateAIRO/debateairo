# Owner sign-off: three help articles, on finding one's way, on Settings and on reaching a person

Session: 97b94779-c86f-4bf5-992f-13f1bfb7ba34 (Claude Code desktop, "Pending work before dezbatere.ro upload")
Date: 2026-12-27

## The owner's answer, word for word

The owner was given the page "The three help articles, as they now read": the three articles whole, in English and in Romanian, on cards 1 to 3, and
three sentences of the first article on cards 4 to 6, today's beside the proposed.
He answered in the chat, 27 December 2026. The heading of the text he pasted carries the page's own date, 26 December 2026:

> 1 How to find your way around the site
>   Choice: Yes, I have read it; it is fine (Recommended)
>
> 2 The Settings and Help menus
>   Choice: Yes, I have read it; it is fine (Recommended)
>
> 3 How to reach a person
>   Choice: Yes, I have read it; it is fine (Recommended)
>
> 4 “Debates, in the top bar, opens the library”
>   Choice: Use the proposed wording (Recommended)
>
> 5 “A person can choose a plan there and goes on to pay”
>   Choice: Use the proposed wording (Recommended)
>
> 6 “which opens the list What we store”
>   Choice: Use the proposed wording (Recommended)

## What the signature covers

The page showed the texts of commit dcaa5be81b. Each card from 1 to 3 showed the article's title and text, and its shorter texts (what the assistant
reads, and what it shows when its reply is refused) behind the line "Open the two shorter texts, as they now read".

1. settings-help-menus and support-cases: the title and the text, as the page showed them.
2. app-navigation: the title and the text, as the page showed them, with the three wordings of cards 4 to 6 in place of the sentences
   they replace. Card 1 said: "If you take a new wording there, article 1 changes in that place, and you will have read that wording on its card." The page
   did not show the first article once more with the three wordings already in it.

The shorter texts stood on the same cards, behind the line "Open the two shorter texts, as they now read". The owner answered yes on those cards. It is
not known whether he opened the line, so their records do not name him.

The `sources` and `verified_against` lines at the top of each file are references for whoever checks the text next. The page did not show them, and the
signature is not about them.

## The three wordings of cards 4 to 6

Card 4, English, before:

> Debates, in the top bar, opens the library. It has two lists: Your debates, the signed-in person's own list, and Public debates. My questions, beside it, shows the questions that this person asked.

Chosen:

> For a signed-in person, Debates opens the library. It has two lists: Your debates, the person's own list, and Public debates. My questions shows the questions that this person asked. Both buttons are in the account menu, and on a wide screen also in the top bar. A visitor who is not signed in does not have them.

Card 4, Romanian, before:

> „Dezbateri”, în bara de sus, deschide biblioteca. Aceasta are două liste: „Dezbaterile dvs.”, lista persoanei autentificate, și „Dezbateri publice”. Alături, „Întrebările mele” arată întrebările puse de acea persoană.

Chosen:

> Pentru o persoană autentificată, „Dezbateri” deschide biblioteca. Aceasta are două liste: „Dezbaterile dvs.”, lista acelei persoane, și „Dezbateri publice”. „Întrebările mele” arată întrebările puse de acea persoană. Ambele butoane se află în meniul contului, iar pe un ecran lat și în bara de sus. Un vizitator neautentificat nu le are.

Card 5, English, before:

> Pricing opens the page with the plans. A person can choose a plan there and goes on to pay.

Chosen:

> Pricing opens the page with the plans. A person can choose a paid plan there and go on to pay, if paid plans are already open in their country and for their account.

Card 5, Romanian, before:

> „Tarife” deschide pagina cu planurile. O persoană poate alege acolo un plan și continuă cu plata.

Chosen:

> „Tarife” deschide pagina cu planurile. O persoană poate alege acolo un abonament plătit și poate continua cu plata, dacă abonamentele plătite sunt deja deschise în țara sa și pentru contul său.

Card 6, English, before:

> It can only say where they are: the small panel of the Help button, Cookies we store, which opens the list What we store, and the theme control.

Chosen:

> It can only say where they are: the small panel of the Help button, Cookies we store, which opens the list titled “Cookies and browser storage”, and the theme control.

Card 6, Romanian, before:

> Poate spune doar unde se află: panoul mic al butonului „Ajutor”, „Modulele cookie pe care le stocăm”, care deschide lista „Ce stocăm”, și controlul temei.

Chosen:

> Poate spune doar unde se află: panoul mic al butonului „Ajutor”, „Modulele cookie pe care le stocăm”, care deschide lista cu titlul „Module cookie și stocarea din browser”, și controlul temei.

## The signed bytes

### packages/support-kb/content/app-navigation.en.md

sha256 6686b4183623c60bd4823efc4faa4c8699aaddb52f0c33c754169e3b924387e3

```markdown
---
id: app-navigation
lang: en
title: "Find your way around the site"
status: shipped
sources:
  - apps/ui/components/landing/LandingChrome.tsx:29
  - apps/ui/components/landing/LandingPricing.tsx:317
  - apps/ui/lib/billing/format.ts:102
  - apps/ui/components/TopBar.tsx:290
  - apps/ui/components/TopBar.tsx:228
  - apps/ui/components/TopBar.tsx:306
  - apps/ui/components/TopBar.tsx:240
  - apps/ui/app/page.tsx:309
  - apps/ui/components/support/Assistant.tsx:928
  - apps/ui/components/support/Assistant.tsx:1032
  - apps/ui/components/consent/CookiePreferencesCard.tsx:92
  - apps/ui/components/SiteFooter.tsx:179
verified_against: "506668ff48"
ratified_by: ""
ratified_on: ""
---

The landing page links to Method and Pricing. Pricing opens the page with the plans. A person can choose a paid plan there and go on to pay, if paid plans are already open in their country and for their account. Ask a question opens the page where a person writes the question. A visitor who is not signed in first creates an account, or logs in.

For a signed-in person, Debates opens the library. It has two lists: Your debates, the person's own list, and Public debates. My questions shows the questions that this person asked. Both buttons are in the account menu, and on a wide screen also in the top bar. A visitor who is not signed in does not have them. Support can explain these tabs and offer their fixed navigation, but it cannot read either visitor-specific list or invent a debate link. The round button at the top right opens the account menu. Settings is in it. The theme control (☀/☾) changes only this browser's display.

Help opens the free-text Support conversation. Topic buttons and suggested questions are optional shortcuts that fill or send ordinary Support text; they are not the only questions Support accepts. The chat cannot press these for a person. It can only say where they are: the small panel of the Help button, Cookies we store, which opens the list titled “Cookies and browser storage”, and the theme control. Report a bug primes ordinary public-guide text in the Support composer and sends nothing to a person. To tell our team about a fault, use Report a problem, in the account menu and at the bottom of the pages. It opens an email to support@dezbatere.ro, and a person reads it. To reach a person, write to support@dezbatere.ro, the address Talk to a human shows.
```

### packages/support-kb/content/app-navigation.ro.md

sha256 2845fafc2f50f7c505cfa17020b24685bc7f5e26338f5db6002770c9845e3463

```markdown
---
id: app-navigation
lang: ro
title: "Cum găsiți ce căutați pe site"
status: shipped
sources:
  - apps/ui/components/landing/LandingChrome.tsx:29
  - apps/ui/components/landing/LandingPricing.tsx:317
  - apps/ui/lib/billing/format.ts:102
  - apps/ui/components/TopBar.tsx:290
  - apps/ui/components/TopBar.tsx:228
  - apps/ui/components/TopBar.tsx:306
  - apps/ui/components/TopBar.tsx:240
  - apps/ui/app/page.tsx:309
  - apps/ui/components/support/Assistant.tsx:928
  - apps/ui/components/support/Assistant.tsx:1032
  - apps/ui/components/consent/CookiePreferencesCard.tsx:92
  - apps/ui/components/SiteFooter.tsx:179
verified_against: "506668ff48"
ratified_by: ""
ratified_on: ""
---

Pagina de prezentare oferă legături către „Metodă” și „Tarife”. „Tarife” deschide pagina cu planurile. O persoană poate alege acolo un abonament plătit și poate continua cu plata, dacă abonamentele plătite sunt deja deschise în țara sa și pentru contul său. „Puneți o întrebare” deschide pagina în care se scrie întrebarea. Un vizitator neautentificat își creează mai întâi un cont sau se autentifică.

Pentru o persoană autentificată, „Dezbateri” deschide biblioteca. Aceasta are două liste: „Dezbaterile dvs.”, lista acelei persoane, și „Dezbateri publice”. „Întrebările mele” arată întrebările puse de acea persoană. Ambele butoane se află în meniul contului, iar pe un ecran lat și în bara de sus. Un vizitator neautentificat nu le are. Asistența poate explica aceste file și poate oferi navigarea lor fixă, dar nu poate citi lista privată a vizitatorului și nu poate inventa o legătură către o dezbatere. Butonul rotund din dreapta sus deschide meniul contului. „Setări” se află în acest meniu. Controlul temei (☀/☾) schimbă numai aspectul din acest browser.

„Ajutor” deschide conversația liberă cu Asistența. Butoanele de subiect și întrebările sugerate sunt scurtături opționale care completează sau trimit text obișnuit; ele nu limitează întrebările acceptate. Chatul nu le poate apăsa în locul unei persoane. Poate spune doar unde se află: panoul mic al butonului „Ajutor”, „Modulele cookie pe care le stocăm”, care deschide lista cu titlul „Module cookie și stocarea din browser”, și controlul temei. „Raportați o eroare” completează text obișnuit pentru ghidul public în caseta Asistenței și nu trimite nimic unei persoane. Pentru a semnala echipei noastre o problemă, folosiți „Raportați o problemă”, din meniul contului și din josul paginilor. Se deschide un e-mail către support@dezbatere.ro, pe care îl citește o persoană. Pentru a ajunge la o persoană, scrieți la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană”.
```

### packages/support-kb/content/settings-help-menus.en.md

sha256 1f9d1e49c9ca519c8748b9068273bf7318f50dd93fbedcb0d807f212cb3aaba6

```markdown
---
id: settings-help-menus
lang: en
title: "Settings, and how to reach a person"
status: shipped
sources:
  - apps/ui/components/TopBar.tsx:228
  - apps/ui/components/SettingsPageClient.tsx:136
  - apps/ui/components/settings/SettingsFrame.tsx:72
  - apps/ui/components/SecuritySettings.tsx:17
  - apps/ui/components/PhoneProfileCard.tsx:13
  - apps/ui/components/consent/ConsentSettingsPanel.tsx:50
  - apps/ui/components/SiteFooter.tsx:179
verified_against: "b29a0d844a"
ratified_by: ""
ratified_on: ""
---

The round button at the top right opens the account menu: Debates, My questions, Language, Light or dark, Settings, Report a problem and Log out. Settings holds Subscription, Usage, Email, Active sessions, Privacy, Export your data and Delete account. The list beside it also leads to Security and Moderation notices. Security contains the phone profile and sign-in or recovery methods. The phone remains unverified; revealing the full number is explicit and temporary. Sensitive operations require action-specific confirmation. Help can offer fixed links and explain prerequisites, but cannot inspect private account state, receive credentials or codes, or operate these controls. Report a bug prepares ordinary public-guide text; to reach a person, write to support@dezbatere.ro, the address Talk to a human shows. To tell our team about a fault, use Report a problem, in the account menu and at the bottom of the pages. It opens an email to support@dezbatere.ro, and a person reads it.

Privacy, in Settings, has the button What we store. It opens the list of the cookies and of what is kept in the browser. Help cannot read the visitor’s sessions, deletion state or private account records. The support chat saves each conversation, encrypted, and keeps it for 12 months after its last message so the team can read it; it cannot pass a conversation to a person.
```

### packages/support-kb/content/settings-help-menus.ro.md

sha256 a1ba216e37d0fa78a48bf44859aa4dac6aba06d0f56a71892ac6572782ae879e

```markdown
---
id: settings-help-menus
lang: ro
title: "Setările și cum puteți ajunge la o persoană"
status: shipped
sources:
  - apps/ui/components/TopBar.tsx:228
  - apps/ui/components/SettingsPageClient.tsx:136
  - apps/ui/components/settings/SettingsFrame.tsx:72
  - apps/ui/components/SecuritySettings.tsx:17
  - apps/ui/components/PhoneProfileCard.tsx:13
  - apps/ui/components/consent/ConsentSettingsPanel.tsx:50
  - apps/ui/components/SiteFooter.tsx:179
verified_against: "b29a0d844a"
ratified_by: ""
ratified_on: ""
---

Butonul rotund din dreapta sus deschide meniul contului: „Dezbateri”, „Întrebările mele”, „Limba”, „Luminos sau întunecat”, „Setări”, „Raportați o problemă” și „Deconectare”. „Setări” cuprinde „Abonament”, „Utilizare”, „E-mail”, „Sesiuni active”, „Confidențialitate”, „Exportați-vă datele” și „Ștergeți contul”. Lista de alături duce și la „Securitate” și la „Notificări de moderare”. Securitate include profilul telefonului și metodele de autentificare sau recuperare. Telefonul rămâne neverificat; afișarea numărului complet este explicită și temporară. Operațiile sensibile cer confirmarea acțiunii exacte. Ajutor poate oferi legături fixe și explica cerințele, dar nu inspectează date private ale contului, nu primește parole sau coduri și nu execută aceste operații. „Raportați o eroare” pregătește text obișnuit pentru ghidul public; pentru a ajunge la o persoană, scrieți la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană”. Pentru a semnala echipei noastre o problemă, folosiți „Raportați o problemă”, din meniul contului și din josul paginilor. Se deschide un e-mail către support@dezbatere.ro, pe care îl citește o persoană.

„Confidențialitate”, din „Setări”, are butonul „Ce stocăm”. Acesta deschide lista modulelor cookie și a datelor păstrate în browser. Ajutor nu poate citi sesiunile, starea ștergerii sau datele private ale contului. Chatul de asistență salvează fiecare conversație, criptată, și o păstrează 12 luni după ultimul ei mesaj, ca echipa să o poată citi; nu poate transmite o conversație unei persoane.
```

### packages/support-kb/content/support-cases.en.md

sha256 106b1a9b14bfac54ea5d2530cc0b8d7c08ebac6b91c4ad6756216c216134ec6f

```markdown
---
id: support-cases
lang: en
title: "Ask a human for help"
status: shipped
sources:
  - apps/ui/components/support/Assistant.tsx:748
  - apps/ui/components/support/Assistant.tsx:928
  - apps/ui/components/support/Assistant.tsx:979
  - apps/ui/app/contact/page.tsx:116
verified_against: "b29a0d844a"
ratified_by: ""
ratified_on: ""
---

To reach a person, write to support@dezbatere.ro. A person reads the mail sent to that address. In the small Help panel, Talk to a human shows this address; it sends nothing and opens no case. On the Help page, the address stands under “Need a person?”. The support chat saves each conversation and keeps it for 12 months after its last message so our team can read it, but it cannot pass a message on, so put everything a person needs to know in your email. If Support shows you a reference, quote it in your email, so our team can find the conversation. You can also call our team. The number is on the Contact page. We answer Monday to Friday, 9:00 to 18:00, Romanian time.
```

### packages/support-kb/content/support-cases.ro.md

sha256 d2ab7023e4662b6ef1aba0593e04fcb3d49045d22108a7547340351dd0ef817d

```markdown
---
id: support-cases
lang: ro
title: "Cereți ajutorul unei persoane"
status: shipped
sources:
  - apps/ui/components/support/Assistant.tsx:748
  - apps/ui/components/support/Assistant.tsx:928
  - apps/ui/components/support/Assistant.tsx:979
  - apps/ui/app/contact/page.tsx:116
verified_against: "b29a0d844a"
ratified_by: ""
ratified_on: ""
---

Pentru a ajunge la o persoană, scrieți la support@dezbatere.ro. O persoană citește mesajele trimise la această adresă. În panoul mic „Ajutor”, „Vorbiți cu o persoană” arată această adresă; nu trimite nimic și nu deschide niciun caz. Pe pagina „Ajutor”, adresa se află la „Aveți nevoie de o persoană?”. Chatul de asistență salvează fiecare conversație și o păstrează 12 luni după ultimul ei mesaj, ca echipa noastră să o poată citi, dar nu poate transmite un mesaj mai departe, așa că puneți în e-mail tot ce trebuie să știe o persoană. Dacă Asistența vă arată o referință, menționați-o în e-mail, pentru ca echipa noastră să găsească conversația. Puteți și să sunați echipa noastră. Numărul se află pe pagina „Contact”. Răspundem de luni până vineri, 9:00–18:00, ora României.
```

## The shorter texts, not signed

These are the shorter texts as they now stand in packages/support-kb/recovery/components.json.

### app-navigation, en

What the assistant reads (app-navigation, en), sha256 b15932d1e5a1c923ac4700141ec5846a1c0e69133446813d8adb6cc108d59375

> The landing page links to Method and Pricing. Pricing opens the page with the plans. A person can choose a paid plan there and go on to pay, if paid plans are already open in their country and for their account. Ask a question opens the page where a person writes the question. A visitor who is not signed in first creates an account, or logs in. For a signed-in person, Debates opens the library. It has two lists: Your debates, the person's own list, and Public debates. My questions shows the questions that this person asked. Both buttons are in the account menu, and on a wide screen also in the top bar. A visitor who is not signed in does not have them. The round button at the top right opens the account menu. Settings is in it. Help accepts free text; topic buttons and suggested questions are optional shortcuts. The chat cannot press these for a person. It can only say where they are: the small panel of the Help button, Cookies we store, which opens the list titled “Cookies and browser storage”, and the theme control. Support can explain and offer fixed navigation but cannot read visitor lists or invent debate links. Report a bug primes ordinary public-guide text in the Support composer and sends nothing to a person. To tell our team about a fault, use Report a problem, in the account menu and at the bottom of the pages. It opens an email to support@dezbatere.ro, and a person reads it. To reach a person, write to support@dezbatere.ro, the address Talk to a human shows.

What it shows when its reply is refused, sha256 a209a9b290d382ae6c45582a8d075f3da581fa5cc80c2c98cc05730eebed96f1

> For a signed-in person, Debates opens the library. It has two lists: Your debates, the person's own list, and Public debates. My questions shows the questions that this person asked. Both buttons are in the account menu, and on a wide screen also in the top bar. A visitor who is not signed in does not have them. Ask a question opens the page where a person writes the question. A visitor who is not signed in first creates an account, or logs in. Pricing opens the page with the plans. A person can choose a paid plan there and go on to pay, if paid plans are already open in their country and for their account. The round button at the top right opens the account menu. Settings is in it. Help opens the free-text Support conversation. The chat cannot press these for a person. It can only say where they are: the small panel of the Help button, Cookies we store, which opens the list titled “Cookies and browser storage”, and the theme control. To tell our team about a fault, use Report a problem, in the account menu and at the bottom of the pages. It opens an email to support@dezbatere.ro, and a person reads it. Support cannot read private lists or invent a debate link.

### app-navigation, ro

What the assistant reads (app-navigation, ro), sha256 b2a54fc33097e802cce1bdd225d070ad9a758574a56869e5681d56dae8e6ecdb

> Pagina de prezentare oferă „Metodă” și „Tarife”. „Tarife” deschide pagina cu planurile. O persoană poate alege acolo un abonament plătit și poate continua cu plata, dacă abonamentele plătite sunt deja deschise în țara sa și pentru contul său. „Puneți o întrebare” deschide pagina în care se scrie întrebarea. Un vizitator neautentificat își creează mai întâi un cont sau se autentifică. Pentru o persoană autentificată, „Dezbateri” deschide biblioteca. Aceasta are două liste: „Dezbaterile dvs.”, lista acelei persoane, și „Dezbateri publice”. „Întrebările mele” arată întrebările puse de acea persoană. Ambele butoane se află în meniul contului, iar pe un ecran lat și în bara de sus. Un vizitator neautentificat nu le are. Butonul rotund din dreapta sus deschide meniul contului. „Setări” se află în acest meniu. „Ajutor” acceptă text liber; butoanele de subiect și întrebările sugerate sunt scurtături opționale. Chatul nu le poate apăsa în locul unei persoane. Poate spune doar unde se află: panoul mic al butonului „Ajutor”, „Modulele cookie pe care le stocăm”, care deschide lista cu titlul „Module cookie și stocarea din browser”, și controlul temei. Asistența poate explica și oferi navigare fixă, dar nu poate citi listele vizitatorului sau inventa legături către dezbateri. „Raportați o eroare” completează text obișnuit pentru ghidul public în caseta Asistenței și nu trimite nimic unei persoane. Pentru a semnala echipei noastre o problemă, folosiți „Raportați o problemă”, din meniul contului și din josul paginilor. Se deschide un e-mail către support@dezbatere.ro, pe care îl citește o persoană. Pentru a ajunge la o persoană, scrieți la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană”.

What it shows when its reply is refused, sha256 20bf1d4ee3354add660f595545958fef995caf8d7fadfceaf85dcaf37d9663ed

> Pentru o persoană autentificată, „Dezbateri” deschide biblioteca. Aceasta are două liste: „Dezbaterile dvs.”, lista acelei persoane, și „Dezbateri publice”. „Întrebările mele” arată întrebările puse de acea persoană. Ambele butoane se află în meniul contului, iar pe un ecran lat și în bara de sus. Un vizitator neautentificat nu le are. „Puneți o întrebare” deschide pagina în care se scrie întrebarea. Un vizitator neautentificat își creează mai întâi un cont sau se autentifică. „Tarife” deschide pagina cu planurile. O persoană poate alege acolo un abonament plătit și poate continua cu plata, dacă abonamentele plătite sunt deja deschise în țara sa și pentru contul său. Butonul rotund din dreapta sus deschide meniul contului. „Setări” se află în acest meniu. „Ajutor” deschide conversația liberă cu Asistența. Chatul nu le poate apăsa în locul unei persoane. Poate spune doar unde se află: panoul mic al butonului „Ajutor”, „Modulele cookie pe care le stocăm”, care deschide lista cu titlul „Module cookie și stocarea din browser”, și controlul temei. Pentru a semnala echipei noastre o problemă, folosiți „Raportați o problemă”, din meniul contului și din josul paginilor. Se deschide un e-mail către support@dezbatere.ro, pe care îl citește o persoană. Asistența nu poate citi liste private sau inventa o legătură către o dezbatere.

### settings-help-menus, en

What the assistant reads, and what it shows when its reply is refused (settings-help-menus, en), sha256 36febaeabab1733866bd2216f55c1c643212264fa3157d37530bffd32ab723e4

> The round button at the top right opens the account menu: Debates, My questions, Language, Light or dark, Settings, Report a problem and Log out. Settings holds Subscription, Usage, Email, Active sessions, Privacy, Export your data and Delete account. The list beside it also leads to Security and Moderation notices. Security contains the phone profile and sign in or recovery methods. The phone remains unverified; revealing the full number is explicit and temporary. Sensitive operations require action-specific confirmation. Help can offer fixed links and explain prerequisites, but cannot inspect private account state, receive credentials or codes, or operate these controls. Report a bug prepares ordinary public-guide text; to reach a person, write to support@dezbatere.ro, the address Talk to a human shows. To tell our team about a fault, use Report a problem, in the account menu and at the bottom of the pages. It opens an email to support@dezbatere.ro, and a person reads it.

### settings-help-menus, ro

What the assistant reads, and what it shows when its reply is refused (settings-help-menus, ro), sha256 078d7287216557c614cefcfed58b3a3946a0ac60e6e83d8c5cc78a19ba48d5dd

> Butonul rotund din dreapta sus deschide meniul contului: „Dezbateri”, „Întrebările mele”, „Limba”, „Luminos sau întunecat”, „Setări”, „Raportați o problemă” și „Deconectare”. „Setări” cuprinde „Abonament”, „Utilizare”, „E-mail”, „Sesiuni active”, „Confidențialitate”, „Exportați-vă datele” și „Ștergeți contul”. Lista de alături duce și la „Securitate” și la „Notificări de moderare”. Securitate include profilul telefonului și metodele de autentificare sau recuperare. Telefonul rămâne neverificat; afișarea numărului complet este explicită și temporară. Operațiile sensibile cer confirmarea acțiunii exacte. Ajutor poate oferi legături fixe și explica cerințele, dar nu inspectează date private ale contului, nu primește parole sau coduri și nu execută aceste operații. „Raportați o eroare” pregătește text obișnuit pentru ghidul public; pentru a ajunge la o persoană, scrieți la support@dezbatere.ro, adresa afișată de „Vorbiți cu o persoană”. Pentru a semnala echipei noastre o problemă, folosiți „Raportați o problemă”, din meniul contului și din josul paginilor. Se deschide un e-mail către support@dezbatere.ro, pe care îl citește o persoană.

### support-cases, en

What the assistant reads (support-cases, en), sha256 932f1191173a71cb233df4da26a761a6c142305e718c2481d4d42c0861f7fccb

> To reach a person, write to support@dezbatere.ro; a person reads the mail sent there. In the small Help panel, Talk to a human shows this address, sends nothing and opens no case. On the Help page, the address stands under “Need a person?”. The support chat saves each conversation and keeps it for 12 months after its last message so the team can read it, but it cannot pass a message on, so the email itself must say everything a person needs to know. If Support shows you a reference, quote it in your email, so our team can find the conversation. You can also call our team. The number is on the Contact page. We answer Monday to Friday, 9:00 to 18:00, Romanian time.

What it shows when its reply is refused, sha256 0ac79543a64caf13785b581605ec1aa9c02c96789f4c64d9b52371bd65c8a876

> Write to support@dezbatere.ro to reach a person. In the small Help panel, Talk to a human shows this address. On the Help page, the address stands under “Need a person?”. The support chat keeps each conversation for 12 months after its last message but cannot pass a message on. If Support shows you a reference, quote it in your email, so our team can find the conversation. You can also call our team. The number is on the Contact page. We answer Monday to Friday, 9:00 to 18:00, Romanian time.

### support-cases, ro

What the assistant reads (support-cases, ro), sha256 dd3cb1671f072bb1bf8f5d7de595f3c47020de80366cd2c6ea00857d16739199

> Pentru a ajunge la o persoană, scrieți la support@dezbatere.ro; o persoană citește mesajele trimise acolo. În panoul mic „Ajutor”, „Vorbiți cu o persoană” arată această adresă, nu trimite nimic și nu deschide niciun caz. Pe pagina „Ajutor”, adresa se află la „Aveți nevoie de o persoană?”. Chatul de asistență salvează fiecare conversație și o păstrează 12 luni după ultimul ei mesaj, ca echipa să o poată citi, dar nu poate transmite un mesaj mai departe, așa că puneți în e-mail tot ce trebuie să știe o persoană. Dacă Asistența vă arată o referință, menționați-o în e-mail, pentru ca echipa noastră să găsească conversația. Puteți și să sunați echipa noastră. Numărul se află pe pagina „Contact”. Răspundem de luni până vineri, 9:00–18:00, ora României.

What it shows when its reply is refused, sha256 432133985c6c51d1b5fad878dcdb24412b3cf590feb94ec598cc7cd574c8e2b3

> Scrieți la support@dezbatere.ro pentru a ajunge la o persoană. În panoul mic „Ajutor”, „Vorbiți cu o persoană” arată această adresă. Pe pagina „Ajutor”, adresa se află la „Aveți nevoie de o persoană?”. Chatul de asistență păstrează fiecare conversație 12 luni după ultimul ei mesaj, dar nu poate transmite un mesaj mai departe. Dacă Asistența vă arată o referință, menționați-o în e-mail, pentru ca echipa noastră să găsească conversația. Puteți și să sunați echipa noastră. Numărul se află pe pagina „Contact”. Răspundem de luni până vineri, 9:00–18:00, ora României.
