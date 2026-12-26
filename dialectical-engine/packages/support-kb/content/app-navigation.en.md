---
id: app-navigation
lang: en
title: "Find your way around the site"
status: shipped
sources:
  - apps/ui/components/landing/LandingChrome.tsx:29
  - apps/ui/components/landing/LandingPricing.tsx:317
  - apps/ui/components/TopBar.tsx:290
  - apps/ui/components/TopBar.tsx:306
  - apps/ui/components/TopBar.tsx:240
  - apps/ui/app/page.tsx:309
  - apps/ui/components/support/Assistant.tsx:928
  - apps/ui/components/support/Assistant.tsx:1032
  - apps/ui/components/SiteFooter.tsx:179
verified_against: "b29a0d844a"
ratified_by: ""
ratified_on: ""
---

The landing page links to Method and Pricing. Pricing opens the page with the plans. A person can choose a plan there and goes on to pay. Ask a question opens the page where a person writes the question. A visitor who is not signed in first creates an account, or logs in.

Debates, in the top bar, opens the library. It has two lists: Your debates, the signed-in person's own list, and Public debates. My questions, beside it, shows the questions that this person asked. Support can explain these tabs and offer their fixed navigation, but it cannot read either visitor-specific list or invent a debate link. The round button at the top right opens the account menu. Settings is in it. The theme control (☀/☾) changes only this browser's display.

Help opens the free-text Support conversation. Topic buttons and suggested questions are optional shortcuts that fill or send ordinary Support text; they are not the only questions Support accepts. The chat cannot press these for a person. It can only say where they are: the small panel of the Help button, Cookies we store, which opens the list What we store, and the theme control. Report a bug primes ordinary public-guide text in the Support composer and sends nothing to a person. To tell our team about a fault, use Report a problem, in the account menu and at the bottom of the pages. It opens an email to support@dezbatere.ro, and a person reads it. To reach a person, write to support@dezbatere.ro, the address Talk to a human shows.
