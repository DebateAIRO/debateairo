// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import { LanguageOfferStrip, QuestionLanguageOffer } from "../../apps/ui/components/QuestionLanguageOffer.js";
import { LANGUAGE_OFFER_DISMISSED_ATTRIBUTE, dismissedOfferMarkScript } from "../../apps/ui/lib/i18n/languageOfferMark.js";
import { LANGUAGE_OFFER_DISMISSED_KEY } from "../../apps/ui/lib/i18n/localeChoice.js";
import { languageNameIn } from "../../apps/ui/lib/i18n/questionLocale.js";
import { getLocale, LOCALE_COOKIE, type LocaleCode } from "../../apps/ui/lib/i18n/locales.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import chromeRomanian from "../../apps/ui/messages/ro/chrome.json" with { type: "json" };

/**
 * R2 (spec 2026-09-26 §14.3): when the question's language differs from the
 * interface's, the debate page offers to show itself in the question's
 * language, in the interface's words, and "No, thanks" holds for the session.
 */

const mocks = vi.hoisted(() => ({
  getDebateServer: vi.fn(),
  locale: "en",
  readPublicDebate: vi.fn()
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  getDebateServer: mocks.getDebateServer,
  createServerContractClient: () => ({ readPublicDebate: mocks.readPublicDebate })
}));
vi.mock("@/components/AuthGate", () => ({
  AuthGate: ({ children }: { children: (token: string) => React.ReactNode }) => children("t".repeat(43))
}));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => ({ value: name === LOCALE_COOKIE ? mocks.locale : "t".repeat(43) })
  }),
  headers: async () => new Headers({ "user-agent": "vitest-render-browser" })
}));

let root: Root | null = null;

async function mount(element: ReactElement): Promise<HTMLElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  return container;
}

async function unmount(): Promise<void> {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
}

beforeEach(() => {
  sessionStorage.clear();
  document.documentElement.removeAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE);
});

afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("QuestionLanguageOffer", () => {
  it("names the question's language in the interface's words, with its own name in brackets (fix round 1)", async () => {
    const container = await mount(<QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} />);
    const offer = container.querySelector("[data-part='language-offer']")!;
    expect(offer.getAttribute("aria-label")).toBe("Page language");
    expect(offer.querySelector("[data-part='offer-text']")?.textContent).toBe("This debate is in Romanian (Română). Show the page in Romanian?");
    // Only the language's own name is isolated, in its own language: the rest is the interface's.
    expect([...offer.querySelectorAll("bdi")].map((name) => [name.getAttribute("lang"), name.textContent])).toEqual([["ro", "Română"]]);
    expect([...offer.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Switch to Romanian", "No, thanks"]);
  });

  it("writes the offer in the interface's language, not the question's", async () => {
    const container = await mount(<QuestionLanguageOffer questionLocale="en" interfaceLocale="ro" catalog={chromeRomanian} />);
    expect(container.querySelector("[data-part='offer-text']")?.textContent)
      .toBe("Această dezbatere este în limba engleză (English). Afișați pagina în limba engleză?");
    expect(container.querySelector("[data-part='offer-switch']")?.textContent).toBe("Treceți la limba engleză");
  });

  it("falls back to the language's own name, once, where the interface cannot name it", async () => {
    const unnamed = class { constructor() { throw new RangeError("no display names"); } } as unknown as typeof Intl.DisplayNames;
    expect(languageNameIn("ro", "en")).toBe("Romanian");
    expect(languageNameIn("en", "ro")).toBe("engleză");
    expect(languageNameIn("ro", "en", unnamed)).toBeNull();
    // A name the interface only echoes back (the code, or the native name itself) is no name either.
    const echo = class { of(code: string) { return code; } } as unknown as typeof Intl.DisplayNames;
    expect(languageNameIn("de", "en", echo)).toBeNull();
    // The strip, with a DisplayNames that throws, says the one-name sentence (chrome.languageOffer.textNative).
    const container = await mount(
      <LanguageOfferStrip target={getLocale("ro")} interfaceLocale="en" catalog={chromeEnglish} displayNames={unnamed} />
    );
    expect(container.querySelector("[data-part='offer-text']")?.textContent).toBe("This debate is in Română. Show the page in Română?");
    expect(container.querySelector("[data-part='offer-text']")?.textContent)
      .toBe(chromeEnglish["chrome.languageOffer.textNative"].replaceAll("{language}", "Română"));
    expect([...container.querySelectorAll("[data-part='offer-text'] bdi")].map((name) => name.textContent)).toEqual(["Română", "Română"]);
    expect(container.querySelector("[data-part='offer-switch']")?.textContent).toBe("Switch to Română");
  });

  it("renders nothing on the server, so a dismissed offer never flashes on reload (fix round 1)", async () => {
    expect(renderToString(<QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} />)).toBe("");
  });

  // The site offers all 35 catalogue languages (owner, 24 November 2026), so a debate in any of them on a page in
  // another is offered; the tests below mostly use a Romanian debate on an English page, or the reverse.
  it("stays hidden through hydration once dismissed, and never appears even for a moment", async () => {
    sessionStorage.setItem(LANGUAGE_OFFER_DISMISSED_KEY, JSON.stringify(["ro"]));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = <QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.append(container);
    const seen: string[] = [];
    const observer = new MutationObserver(() => { if (container.querySelector("[data-part='language-offer']") !== null) seen.push("offer"); });
    observer.observe(container, { childList: true, subtree: true });
    await act(async () => { root = hydrateRoot(container, element); });
    observer.disconnect();
    expect(seen).toEqual([]);
    expect(container.querySelector("[data-part='language-offer']")).toBeNull();
  });

  it("appears after hydration when it was not dismissed", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = <QuestionLanguageOffer questionLocale="en" interfaceLocale="ro" catalog={chromeRomanian} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.append(container);
    await act(async () => { root = hydrateRoot(container, element); });
    expect(container.querySelector("[data-part='offer-text']")?.textContent)
      .toBe("Această dezbatere este în limba engleză (English). Afișați pagina în limba engleză?");
  });

  // Flicker check, 1 Jan 2027 (debate-classic-3): on the owner's page the offer arrived after the page and pushed the
  // answer down (125 px on a PC, 194 px on a phone in Arabic). Where the page asks for it (`serverDrawn`), the server
  // draws the offer; the page's own line of script, sent ahead of it, keeps it unseen for a reader who dismissed it.
  it("is drawn by the server where the page asks for it, and the browser's first render changes nothing", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = <QuestionLanguageOffer questionLocale="en" interfaceLocale="ro" catalog={chromeRomanian} serverDrawn />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.append(container);
    expect(container.querySelector("[data-part='offer-text']")?.textContent)
      .toBe("Această dezbatere este în limba engleză (English). Afișați pagina în limba engleză?");
    const before = container.innerHTML;
    const mismatches: unknown[] = [];
    await act(async () => { root = hydrateRoot(container, element, { onRecoverableError: (error) => mismatches.push(error) }); });
    expect(mismatches).toEqual([]);
    expect(container.innerHTML).toBe(before);
    // With no offer to make, the server still draws nothing.
    expect(renderToString(<QuestionLanguageOffer questionLocale="ro" interfaceLocale="ro" catalog={chromeRomanian} serverDrawn />)).toBe("");
  });

  it("a reader who dismissed it is marked before the offer is drawn, and hydration then takes the offer away", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // The line marks nothing for a language this reader did not dismiss.
    sessionStorage.setItem(LANGUAGE_OFFER_DISMISSED_KEY, JSON.stringify(["de"]));
    new Function(dismissedOfferMarkScript("ro"))();
    expect(document.documentElement.hasAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE)).toBe(false);
    // Nor when the storage holds something it cannot read: it fails without a sound.
    sessionStorage.setItem(LANGUAGE_OFFER_DISMISSED_KEY, "{not json");
    expect(() => new Function(dismissedOfferMarkScript("ro"))()).not.toThrow();
    expect(document.documentElement.hasAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE)).toBe(false);
    // The line the page sends ahead of the offer, run as the browser runs it while it reads the document.
    sessionStorage.setItem(LANGUAGE_OFFER_DISMISSED_KEY, JSON.stringify(["ro"]));
    new Function(dismissedOfferMarkScript("ro"))();
    expect(document.documentElement.getAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE)).toBe("ro");
    const element = <QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} serverDrawn />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.append(container);
    // The server's page holds the offer; the stylesheet keeps it unseen on a marked page (jsdom draws nothing, so the
    // rules are read from the sheet), with the notes' own room when it is the only note.
    expect(container.querySelector("[data-part='language-offer']")).not.toBeNull();
    const sheet = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/15-classic.css"), "utf8");
    expect(sheet).toContain(`html[${LANGUAGE_OFFER_DISMISSED_ATTRIBUTE}] .cl-notes > .gt-offer{display:none}`);
    expect(sheet).toContain(`html[${LANGUAGE_OFFER_DISMISSED_ATTRIBUTE}] .cl-notes:has(> .gt-offer:only-child){display:none}`);
    await act(async () => { root = hydrateRoot(container, element); });
    expect(container.querySelector("[data-part='language-offer']")).toBeNull();
    // The mark stays while this offer is the dismissed one: taken off before the strip is gone, the strip would show.
    expect(document.documentElement.getAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE)).toBe("ro");
  });

  it("a mark left by another debate's offer goes before this offer is painted", async () => {
    // The browser moved here without a new document: the mark is the last document's, for a language dismissed there.
    document.documentElement.setAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE, "ro");
    const container = await mount(<QuestionLanguageOffer questionLocale="en" interfaceLocale="ro" catalog={chromeRomanian} serverDrawn />);
    expect(container.querySelector("[data-part='language-offer']")).not.toBeNull();
    expect(document.documentElement.hasAttribute(LANGUAGE_OFFER_DISMISSED_ATTRIBUTE)).toBe(false);
  });

  it("shows nothing when the locales agree, or the question's language is not known", async () => {
    expect(renderToStaticMarkup(<QuestionLanguageOffer questionLocale="en" interfaceLocale="en" catalog={chromeEnglish} />)).toBe("");
    expect(renderToStaticMarkup(<QuestionLanguageOffer questionLocale={null} interfaceLocale="en" catalog={chromeEnglish} />)).toBe("");
  });

  it("offers the switch for every catalogue language the site now offers: a German or Italian debate is offered in its own language", async () => {
    const expected = {
      de: ["This debate is in German (Deutsch). Show the page in German?", "Switch to German", "Deutsch"],
      it: ["This debate is in Italian (Italiano). Show the page in Italian?", "Switch to Italian", "Italiano"]
    } as const;
    for (const questionLocale of ["de", "it"] as const) {
      const container = await mount(<QuestionLanguageOffer questionLocale={questionLocale} interfaceLocale="en" catalog={chromeEnglish} />);
      const offer = container.querySelector("[data-part='language-offer']");
      expect(offer, questionLocale).not.toBeNull();
      expect(offer!.querySelector("[data-part='offer-text']")?.textContent, questionLocale).toBe(expected[questionLocale][0]);
      expect(offer!.querySelector("[data-part='offer-switch']")?.textContent, questionLocale).toBe(expected[questionLocale][1]);
      expect([...offer!.querySelectorAll("bdi")].map((name) => [name.getAttribute("lang"), name.textContent]), questionLocale)
        .toEqual([[questionLocale, expected[questionLocale][2]]]);
      await unmount();
    }
    // On a Romanian page the German offer is written in Romanian.
    const onRomanian = await mount(<QuestionLanguageOffer questionLocale="de" interfaceLocale="ro" catalog={chromeRomanian} />);
    expect(onRomanian.querySelector("[data-part='offer-text']")?.textContent)
      .toBe("Această dezbatere este în limba germană (Deutsch). Afișați pagina în limba germană?");
    expect(onRomanian.querySelector("[data-part='offer-switch']")?.textContent).toBe("Treceți la limba germană");
  });

  it("offers no switch to a value that names no offered language", async () => {
    // Every catalogue language is offered now; a value outside the catalogue (an unknown code, a regional English the
    // site has no choice for, a malformed tag) still keeps the page as it is.
    for (const questionLocale of ["xx", "en-AU", "DE", ""]) {
      const container = await mount(
        <QuestionLanguageOffer questionLocale={questionLocale as LocaleCode} interfaceLocale="en" catalog={chromeEnglish} />
      );
      expect(container.querySelector("[data-part='language-offer']"), questionLocale).toBeNull();
      await unmount();
    }
    // A regional English on an English page is the same language: no offer either.
    const regional = await mount(<QuestionLanguageOffer questionLocale="en-GB" interfaceLocale="en" catalog={chromeEnglish} />);
    expect(regional.querySelector("[data-part='language-offer']")).toBeNull();
  });

  it("never uses the retired 'interface only' caption (dev decision D1)", async () => {
    const container = await mount(<QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} />);
    expect(container.textContent).not.toMatch(/Interface only|stays in the language/iu);
  });

  it("remembers 'No, thanks' for the session, per language", async () => {
    const first = await mount(<QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} />);
    const dismiss = [...first.querySelectorAll("button")].find((button) => button.textContent === "No, thanks")!;
    await act(async () => dismiss.click());
    expect(first.querySelector("[data-part='language-offer']")).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(LANGUAGE_OFFER_DISMISSED_KEY) ?? "[]")).toEqual(["ro"]);
    await unmount();
    const again = await mount(<QuestionLanguageOffer questionLocale="ro" interfaceLocale="en" catalog={chromeEnglish} />);
    expect(again.querySelector("[data-part='language-offer']")).toBeNull();
    await unmount();
    // Another offered language is still offered: the dismissal is per language.
    const english = await mount(<QuestionLanguageOffer questionLocale="en" interfaceLocale="ro" catalog={chromeRomanian} />);
    expect(english.querySelector("[data-part='language-offer']")).not.toBeNull();
    await unmount();
    const german = await mount(<QuestionLanguageOffer questionLocale="de" interfaceLocale="en" catalog={chromeEnglish} />);
    expect(german.querySelector("[data-part='language-offer']")).not.toBeNull();
    // Not a cookie: nothing about the choice reaches the server.
    expect(document.cookie).not.toContain('data-part="language-offer"');
  });

  it("switches with the locale cookie (the same cookie the language switcher writes)", async () => {
    // The reload that follows cannot be observed here: jsdom does not navigate,
    // and its Location is unforgeable, so it cannot be spied on either.
    // English: an offered language this file has not dismissed (a dismissal also lasts in memory for the page's life).
    const container = await mount(<QuestionLanguageOffer questionLocale="en" interfaceLocale="ro" catalog={chromeRomanian} />);
    const switchButton = container.querySelector<HTMLButtonElement>("[data-part='offer-switch']")!;
    expect(switchButton.textContent).toBe("Treceți la limba engleză");
    await act(async () => switchButton.click());
    expect(document.cookie).toContain(`${LOCALE_COOKIE}=en`);
  });
});

describe("the debate pages mount the offer", () => {
  const queuedRun = {
    run_ref: "run:queued",
    question_line: "Ar trebui să ne mutăm la Cluj?",
    state: "QUEUED" as const,
    terminal_reason: null,
    hold_until: null
  };

  /** The owner page's element: the offer renders only in the browser, so the wiring is read from the props it hands down. */
  async function ownerPage(language: { tag: string; name: string } | null | undefined): Promise<ReactElement<{ questionLocale?: string | null }>> {
    const { default: DebatePage } = await import("../../apps/ui/app/debate/[id]/page.js");
    mocks.getDebateServer.mockResolvedValue({
      ok: false,
      kind: "loading",
      run: language === undefined ? queuedRun : { ...queuedRun, argument_language: language }
    });
    return await DebatePage({ params: Promise.resolve({ id: queuedRun.run_ref }) }) as ReactElement<{ questionLocale?: string | null }>;
  }

  it("hands the run's language to the owner's page, which offers it when it differs from the interface's", async () => {
    mocks.locale = "en";
    expect((await ownerPage({ tag: "ro", name: "Romanian" })).props.questionLocale).toBe("ro");
    expect((await ownerPage({ tag: "en", name: "English" })).props.questionLocale).toBe("en");
    // und keeps the reader's locale; no language read keeps none. Either way no offer shows.
    expect((await ownerPage({ tag: "und", name: "the same language as the question" })).props.questionLocale).toBe("en");
    expect((await ownerPage(null)).props.questionLocale).toBeNull();
    expect((await ownerPage(undefined)).props.questionLocale).toBeNull();
    // Flicker check, 1 Jan 2027 (debate-classic-3): this used to pin that the server render carries no offer, which
    // made the offer arrive after the page and push the answer down. The owner's server now sends the line that marks
    // a reader who dismissed that language, ahead of the page, and only where there is an offer to make.
    expect(renderToStaticMarkup(await ownerPage({ tag: "ro", name: "Romanian" }))).toContain(`<script>${dismissedOfferMarkScript("ro")}</script>`);
    expect(renderToStaticMarkup(await ownerPage({ tag: "en", name: "English" }))).not.toContain("<script");
    expect(renderToStaticMarkup(await ownerPage(null))).not.toContain("<script");
    // Both pages mount the one offer from the workspace, with the question's and the interface's locales; only the
    // owner's page, which sends that line, has its server draw the offer.
    const client = readFileSync(resolve(process.cwd(), "apps/ui/app/debate/[id]/DebatePageClient.tsx"), "utf8");
    expect(client).toContain("<QuestionLanguageOffer questionLocale={questionLocale} interfaceLocale={locale} catalog={chromeCatalog} serverDrawn={!publicMode} />");
  });

  it("hands the snapshot's language to the public page, and shows the short story in it", async () => {
    const { default: PublicDebatePage } = await import("../../apps/ui/app/public/debate/[id]/page.js");
    mocks.locale = "en";
    mocks.readPublicDebate.mockResolvedValue(PublicDebateSchema.parse({
      public_ref: "22222222-2222-4222-8222-222222222222",
      author_pseudonym: "Stable Public Author",
      question: "Ar trebui să ne mutăm la Cluj?",
      published_at: "2026-09-26T10:00:00.000Z",
      language: "ro",
      answer: {
        terminal: "SERVED", verdict: "CONTESTED", verdict_available: true, confidence_band: "CAPPED",
        summary_segments: [{ text: "Rezumatul vechi." }], badges: [], residual_objections: [],
        reversal_point: "O locuință mai ieftină.", as_of: "2026-09-26T09:00:00.000Z"
      },
      story_short: {
        headline: "Răspunsul nostru: mutați-vă treptat.",
        summary: "Merită, dar în doi pași.",
        confidence: "Destul de siguri.",
        paths: [{ position_ref: "n-1", fate: "PARTLY_HELD", line: "Mutare treptată.", node_refs: [] }],
        change: { text: "Dacă angajatorul refuză.", node_refs: [] },
        reviewer_note: null
      }
    }));
    const element = await PublicDebatePage({ params: Promise.resolve({ id: "22222222-2222-4222-8222-222222222222" }) }) as ReactElement<{ storyLocale: string }>;
    expect(element.props.storyLocale).toBe("ro");
    const html = renderToStaticMarkup(element);
    // The page loads the `public` catalogue of the snapshot's language for the short story (R2 §14.3): the story leads the answer card in it.
    // The redesign's answer card (18-public-help PublicDebate) gives the story's block its class.
    expect(html).toMatch(/<div (?:class="[^"]*" )?data-ai-generated="true" lang="ro" dir="auto" data-public-story="true">/u);
    expect(html).toContain("Răspunsul nostru: mutați-vă treptat.");
    // Owner's screen review, 3 Nov 2026 (public-f1, r2-20 A): no outcome tag on the path and no label pill, in any language.
    expect(html).not.toContain(">A rezistat parțial<");
    expect(html).not.toContain("Decizie strânsă");
    // What would change the answer is still there, in the question's words.
    expect(html).toContain("Dacă angajatorul refuză.");
  });
});
