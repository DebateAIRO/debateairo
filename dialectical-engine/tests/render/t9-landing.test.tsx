// @vitest-environment jsdom

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { LoginFlow } from "../../apps/ui/components/LoginFlow.js";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import billingEnglish from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import { ringWords } from "../../apps/ui/components/landing/LandingPricing.js";

type HomePageModule = {
  default: (props: { searchParams: Promise<{ tab?: string; country?: string; postal_code?: string }> }) => Promise<ReactNode>;
};

type TopBarModule = {
  TopBar: () => ReactNode;
};

type StaticRendererModule = {
  renderToStaticMarkup: (node: ReactNode) => string;
};

type JSDOMModule = {
  JSDOM: new (html: string) => { window: { document: Document } };
};

const routeMocks = vi.hoisted(() => ({
  sessionCookie: null as string | null,
  client: vi.fn(),
  readPublicDebates: vi.fn(async () => ({ items: [], total: 0 })),
  listDebatesPageServer: vi.fn(async () => ({ summaries: [], shown: 0, total: 0 })),
  getBillingPlans: vi.fn(async (): Promise<unknown> => {
    throw new ContractHttpError("NOT_FOUND", 404, "Not found");
  })
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (...args: unknown[]) => {
    routeMocks.client(...args);
    return { readPublicDebates: routeMocks.readPublicDebates, getBillingPlans: routeMocks.getBillingPlans };
  },
  listDebatesPageServer: routeMocks.listDebatesPageServer
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "__Host-debateai-session" && routeMocks.sessionCookie !== null
        ? { value: routeMocks.sessionCookie }
        : undefined
  }),
  headers: async () => new Headers({ "user-agent": "t9-c1-render-test" })
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stubs/next-navigation.js")>()),
  useRouter: () => ({ push: vi.fn() }),
  // The app's top bar reads the query (components/TopBar.tsx); the shared stub has no useSearchParams yet.
  useSearchParams: () => new URLSearchParams()
}));

async function renderRoute(
  sessionCookie: string | null, place: Readonly<{ country?: string; postal_code?: string }> = {}
): Promise<Document> {
  routeMocks.sessionCookie = sessionCookie;
  const [
    { default: HomePage },
    { TopBar },
    { renderToStaticMarkup },
    { JSDOM }
  ] = await Promise.all([
    vi.importActual<HomePageModule>("../../apps/ui/app/page.js"),
    vi.importActual<TopBarModule>("../../apps/ui/components/TopBar.js"),
    vi.importActual<StaticRendererModule>("react-dom/server"),
    vi.importActual<JSDOMModule>("jsdom")
  ]);
  const page = await HomePage({ searchParams: Promise.resolve({ tab: "yours", ...place }) });
  const html = renderToStaticMarkup(
    <>
      <TopBar />
      {page}
    </>
  );
  return new JSDOM(html).window.document;
}

describe("T9-C1 route split & chrome", () => {
  beforeEach(() => {
    routeMocks.sessionCookie = null;
    routeMocks.readPublicDebates.mockClear();
    routeMocks.listDebatesPageServer.mockClear();
  });

  it("renders the landing hero instead of the library for an anonymous request", async () => {
    // PROPERTY: a request without the session cookie renders the landing's
    // exact hero headline and does not leak the signed-in library surface.
    const document = await renderRoute(null);
    const hero = document.querySelector('[data-landing-section="hero"]');

    // The benefit and signup precede both the playable example and the full map.
    expect(Array.from(hero!.querySelectorAll("#cta, .replayGame, #map"), el => el.id)).toEqual(["cta", "example", "map"]);
    expect(hero?.querySelector("h1 .sr")?.textContent).toBe("Make a decision you can defend.");
    expect(document.querySelector('.lb-page .tabs[aria-label="Debate library"]')).toBeNull();
  });

  it("keeps the library document for a request carrying the session cookie", async () => {
    // PROPERTY: cookie presence selects the unchanged library branch, including
    // its discriminating library section, and excludes the landing-only headline.
    const document = await renderRoute("t".repeat(43));

    expect(
      document.querySelector('.lb-page .tabs[aria-label="Debate library"]'),
      "signed-in library discriminator"
    ).not.toBeNull();
    expect(document.body.textContent).not.toContain("Make a decision you can defend.");
    expect(document.querySelector(".landingDock")).toBeNull();
  });

  it("renders an accessibly named mode control on the anonymous document", async () => {
    // PROPERTY: the anonymous landing chrome mounts the real mode control,
    // identifiable by its marker and accessible name rather than its decorative glyph.
    const document = await renderRoute(null);
    const toggle = document.querySelector('[data-landing-section="chrome"] [data-mode-toggle]');
    const accessibleName = toggle?.getAttribute("aria-label") ?? toggle?.textContent?.trim() ?? "";

    expect(toggle?.tagName).toBe("BUTTON");
    expect(accessibleName).toMatch(/Switch to (dark|light) mode/);
  });

  it("composes the landing sections in contract order", async () => {
    // PROPERTY: the landing's structural sections stay in Chrome → Hero → Method → Twice → Pricing → Closing document
    // order; the question asked twice (Twice) and the plans (Pricing) only while billing is on. The sample exchange is not shown: it
    // showed an older kind of debate, with scores and model codes.
    const order = async (): Promise<(string | null)[]> => [...(await renderRoute(null)).querySelectorAll("[data-landing-section]")]
      .map((section) => section.getAttribute("data-landing-section"));

    expect(await order()).toEqual(["chrome", "hero", "method", "closing"]);
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD",
      plans: [{ plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" }]
    });
    expect(await order()).toEqual(["chrome", "hero", "method", "twice", "pricing", "closing"]);
  });

  it("sets one question on Free beside the same question on a paid plan, each with what it took and one point", async () => {
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD",
      plans: [{ plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" }]
    });
    const section = (await renderRoute(null)).querySelector('[data-landing-section="twice"]')!;
    // It says what the two debates are: practice debates on a test question, not a customer's.
    expect(section.querySelector(".twNote")?.textContent).toContain("practice debates on one of our own test questions");
    const free = section.querySelector('[data-twice="free"]')!;
    const paid = section.querySelector('[data-twice="paid"]')!;
    // What each took, in words, with one mark per AI call.
    expect(free.querySelector(".twTotals")?.textContent).toBe("3 AIs · 38 AI calls · not checked on the web · 3 minutes");
    expect(free.querySelectorAll(".twMarks i")).toHaveLength(38);
    expect(paid.querySelector(".twTotals")?.textContent).toBe("4 AIs · 172 AI calls · 10 web searches · 8 pages read · 11 minutes");
    expect(paid.querySelectorAll(".twMarks i")).toHaveLength(172);
    expect(paid.querySelector(".twMarks")?.getAttribute("aria-label")).toBe("172 marks, one for each AI call");
    // Free's point rests on what the AIs know; the paid one's on a page, quoted and linked.
    expect(free.querySelector(".twBasis")?.textContent).toBe("From the AIs' own knowledge · checked by a second AI");
    expect(free.querySelector("blockquote")).toBeNull();
    const source = paid.querySelector<HTMLAnchorElement>(".twBasis a")!;
    expect(source.getAttribute("href")).toBe("https://www.nationalacademies.org/read/27928/chapter/9");
    expect(source.textContent).toBe("nationalacademies.org");
    expect(source.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(paid.querySelector("blockquote")?.getAttribute("cite")).toBe(source.getAttribute("href"));
    // The quote is the page's own words, in the page's language.
    expect(paid.querySelector("blockquote")?.getAttribute("lang")).toBe("en");
    expect(paid.querySelector("blockquote")?.textContent).toContain("to collect $7 million in fares");
    expect(paid.querySelector(".twBasis")?.textContent).toContain("A second AI agreed, and the point rests on a page we looked up.");
    // Every sentence the AIs wrote is marked as theirs: the answer, how sure, and the point, on both cards.
    expect(section.querySelectorAll('[data-ai-generated="true"]')).toHaveLength(6);
    // Each card leads on: Free to sign-up, the paid one to the plans on this page.
    expect(free.querySelector("a.btn2")?.getAttribute("href")).toBe("/sign-up");
    expect(paid.querySelector("a.go")?.getAttribute("href")).toBe("#pricing");
    // Counts only: no score, no model code, no amount.
    expect(section.textContent).not.toMatch(/claude|gpt|deepseek|glm|mimo|BASE |FINAL |€|USD|RON/iu);
    // The only money on it is inside the quoted page's own words.
    const outsideQuote = section.cloneNode(true) as Element;
    outsideQuote.querySelector("blockquote")?.remove();
    expect(outsideQuote.textContent).not.toContain("$");
  });

  it("keeps the route branch immediate and the landing a server component", () => {
    // PROPERTY: the cookie read is followed by the landing branch before any
    // library work, AuthGate stays off `/`, and LandingPage remains server-rendered.
    const pageSource = readFileSync(resolve(process.cwd(), "apps/ui/app/page.tsx"), "utf8");
    const cookieReadIndex = pageSource.indexOf("const token = readSessionCookie(cookieStore);");
    // The redesign's round two (30 Nov 2026, 95-help-widget.js): the design draws no help widget on the signed-out
    // landing, so the branch returns the bare landing again (b300ee91 had mounted the support dock beside it). The
    // PROPERTY above holds: the branch is the first thing after the cookie read and ahead of any library work, and the
    // shape admits exactly the landing and nothing looser: an arbitrary body here would let real work sneak in front
    // of the landing and the ordering assertions below would stop meaning it.
    // Paid plans (P18, spec 2026-09-29 §2.10): the branch awaits the landing's own reads and nothing else, so no
    // library work can slip in front of the landing. P21: the plans read answers the price line AND the footer's billing
    // facts. Terms §12: the same read says whether that price already holds the visitor's tax. The same read also says
    // whether card payments are test-only (the price line's test-mode note), and fills the plan cards for the place the
    // visitor chose in their place form (the search parameters) or, with none chosen, for the connection's country.
    // The landing of 2026-11-27 (build/landing) also reads, beside it: the public list for the five most upvoted
    // debates, and the map's (v4) and the plans' (billing) words its hero and plans print.
    const landingBranch =
      /if\s*\(\s*token\s*===\s*null\s*\)\s*\{\s*const\s*\[\s*plans\s*,\s*top\s*,\s*v4Catalog\s*,\s*billingCatalog\s*\]\s*=\s*await\s+Promise\.all\(\s*\[\s*landingPlans\(\s*locale\s*,\s*await\s+headers\(\)\s*,\s*await\s+searchParams\s*\)\s*,\s*landingTop\(\s*await\s+headers\(\)\s*\)\s*,\s*loadNamespace\(\s*locale\s*,\s*"v4"\s*\)\s*,\s*loadNamespace\(\s*locale\s*,\s*"billing"\s*\)\s*\]\s*\)\s*;\s*return\s*<LandingPage\s+catalog=\{landingCatalog\(\s*catalog\s*,\s*v4Catalog\s*,\s*billingCatalog\s*\)\}\s+locale=\{locale\}\s+lowestPaidPrice=\{plans\.lowestPaidPrice\}\s+tax=\{plans\.tax\}\s+footerBilling=\{plans\.footer\}\s+testModeNote=\{plans\.testModeNote\}\s+plans=\{plans\.cards\}\s+top=\{top\}\s*\/>\s*;\s*\}/.exec(
        pageSource
      );
    const landingReturnIndex = landingBranch?.index ?? -1;
    const libraryWorkIndex = pageSource.indexOf("const requestedTab = (await searchParams).tab;");
    const landingPath = resolve(process.cwd(), "apps/ui/components/landing/LandingPage.tsx");

    expect(pageSource).not.toContain("AuthGate");
    expect(cookieReadIndex).toBeGreaterThanOrEqual(0);
    expect(landingReturnIndex).toBeGreaterThan(cookieReadIndex);
    expect(landingReturnIndex).toBeLessThan(libraryWorkIndex);
    expect(existsSync(landingPath)).toBe(true);

    const landingSource = readFileSync(landingPath, "utf8");
    expect(landingSource).not.toMatch(/^\s*["']use client["'];/m);
  });

  it("closes the anonymous landing with the colleague's full footer; with billing off it credits DB-IP and offers nothing to buy", async () => {
    const document = await renderRoute(null);
    const footer = document.querySelector("footer.siteFooterFull");
    expect(footer?.querySelector('a[href="https://db-ip.com"]')?.textContent).toBe("IP Geolocation by DB-IP");
    expect(footer?.querySelector('a[href="/legal"]')).not.toBeNull();
    for (const href of ["/pricing", "/cancel", "/withdraw"]) expect(footer?.querySelector(`a[href="${href}"]`), href).toBeNull();
  });

  it("with billing on, the landing's footer links pricing; cancel and withdraw stay in Settings", async () => {
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD",
      plans: [{ plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" }]
    });
    const footer = (await renderRoute(null)).querySelector("footer.siteFooterFull");
    expect(footer?.querySelector('a[href="/pricing"]')).not.toBeNull();
    for (const href of ["/cancel", "/withdraw"]) expect(footer?.querySelector(`a[href="${href}"]`), href).toBeNull();
  });

  it("says under the price line that payments are test-only exactly while the plans list names NETOPIA's sandbox", async () => {
    const note = (billingEnglish as Readonly<Record<string, string>>)["billing.testMode.notice"]!;
    const answer = (environment?: "sandbox" | "live") => ({
      currency: "USD",
      plans: [{ plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" }],
      ...(environment === undefined ? {} : { environment })
    });
    const notes = async (): Promise<string[]> => [
      ...(await renderRoute(null)).querySelectorAll('[data-landing-section="pricing"] [role="note"]')
    ].map((element) => element.textContent ?? "");
    routeMocks.getBillingPlans.mockResolvedValueOnce(answer("sandbox"));
    expect(await notes()).toEqual([note]);
    // Switched to live payments on the server: the next visit shows no note, with no new upload of the website.
    routeMocks.getBillingPlans.mockResolvedValueOnce(answer("live"));
    expect(await notes()).toEqual([]);
    routeMocks.getBillingPlans.mockResolvedValueOnce(answer());
    expect(await notes()).toEqual([]);
    // Billing off (the route's 404): no price line to carry it.
    expect(await notes()).toEqual([]);
  });
});

describe("T9-C2 chrome labels & CTAs", () => {
  it("renders the wordmark and exact navigation labels inside landing chrome", async () => {
    // PROPERTY: C2-owned labels are found only through the chrome subtree, so
    // content in later T9 sections cannot accidentally satisfy this contract.
    const document = await renderRoute(null);
    const chrome = document.querySelector('[data-landing-section="chrome"]');
    expect(chrome).not.toBeNull();

    const expectedLinks = [
      ["Method", "#method"],
      ["Pricing", "#pricing"]
    ] as const;

    for (const [label, href] of expectedLinks) {
      const link = [...chrome!.querySelectorAll("a")]
        .find((candidate) => candidate.textContent?.trim() === label);
      expect(link, `missing chrome link ${label}`).toBeDefined();
      expect(link?.getAttribute("href")).toBe(href);
    }
    // The sample exchange is not shown, so nothing links to it.
    expect(chrome!.querySelector('a[href="#transcripts"]')).toBeNull();
    expect(chrome!.textContent).not.toContain("Transcripts");

    // build/landing: the wordmark is the landing's own, drawn by a class, and leads to the top of the page.
    const wordmark = chrome!.querySelector<HTMLAnchorElement>("a.brand");
    expect(wordmark?.querySelector(".wm")?.textContent).toBe("DebateFirst");
    expect(wordmark?.getAttribute("href")).toBe("#top");
    // A visitor learns before signing up that the site is in Beta: the mark sits right after the name, once.
    expect(wordmark?.querySelector(".wm + .beta")?.textContent).toBe("Beta");
    expect(chrome!.querySelectorAll(".beta")).toHaveLength(1);
  });

  it("the chrome's Pricing link leads to the pricing page, or with billing off to the landing's price line", async () => {
    // PROPERTY: Owner, 2 Dec 2026: "Pricing" in the top bar opens the pricing page while billing is on; while billing
    // is off (the pricing page is "not found") it leads to the closing's "Start free" line, which then carries the id.
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD",
      plans: [{ plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" }]
    });
    const pricingLink = (document: Document): HTMLAnchorElement | undefined =>
      [...document.querySelectorAll<HTMLAnchorElement>('[data-landing-section="chrome"] a')]
        .find((candidate) => candidate.textContent?.trim() === "Pricing");
    const on = await renderRoute(null);
    expect(pricingLink(on)?.getAttribute("href")).toBe("/pricing");
    // On mobile the visitor can return to the same demo without a page load.
    const dock = on.querySelector(".landingDock")!;
    expect([...dock.querySelectorAll("a")].map(link => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Demo", "#example"], ["Method", "#method"], ["Pricing", "#pricing"], ["Log in", "/login"]
    ]);
    expect(dock.querySelector('a[href="/login"]')?.hasAttribute("data-passkey-first")).toBe(true);
    for (const link of dock.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
      expect(on.querySelectorAll(link.hash)).toHaveLength(1);
    }
    // The plans still stand on the landing, under their own id, for the closing's links.
    expect(on.querySelector("#pricing")?.getAttribute("data-landing-section")).toBe("pricing");
    expect(on.querySelectorAll("#pricing")).toHaveLength(1);
    const off = await renderRoute(null);
    expect(pricingLink(off)?.getAttribute("href")).toBe("#pricing");
    expect(off.querySelector('.landingDock a[href="#pricing"]')).not.toBeNull();
    expect(off.querySelector("#pricing")?.closest("[data-landing-section]")?.getAttribute("data-landing-section")).toBe("closing");
    expect(off.querySelector("#pricing")?.textContent).toBe("Start free. No card needed.");
  });

  it("renders the chrome primary CTA with the exact safe return target", async () => {
    // PROPERTY: the AM8-narrowed C2 CTA is asserted inside chrome only; hero
    // CTAs remain T9-C4's contract.
    const document = await renderRoute(null);
    const chrome = document.querySelector('[data-landing-section="chrome"]');
    const primary = chrome!.querySelector("a.navCta");
    expect(primary?.textContent).toBe("Ask a question");
    expect(document.querySelector(".hero a.cta")?.getAttribute("href")).toBe("/sign-up?next=%2Fdebates");
    expect(primary?.getAttribute("href")).toBe("/sign-up?next=%2Fdebates");
    expect(primary?.getAttribute("href")).not.toBe("#");
    expect(primary?.getAttribute("href")).not.toBe("/debates");
  });

  it("keeps every stub navigation link safe to click", async () => {
    // PROPERTY: both stub anchors can be activated on the real anonymous
    // document without replacing the page with an uncaught error surface.
    const document = await renderRoute(null);
    const chrome = document.querySelector('[data-landing-section="chrome"]');
    const errorEvents: ErrorEvent[] = [];
    document.defaultView?.addEventListener("error", (event) => errorEvents.push(event));

    for (const href of ["#method", "#pricing"]) {
      const link = chrome!.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
      expect(link, `missing stub ${href}`).not.toBeNull();
      expect(() => link!.click()).not.toThrow();
      expect(chrome!.textContent).toContain("DebateFirst");
      expect(document.querySelector("[data-nextjs-error-boundary]")).toBeNull();
    }

    expect(errorEvents).toEqual([]);
  });

  it("keeps Create one query-free when next is absent", async () => {
    // PROPERTY: the real LoginFlow transports next only when it exists, so the
    // absent branch stays the exact bare sign-up route rather than adding ?next=.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.history.replaceState({}, "", "/login");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => root.render(
        <LoginFlow client={{ beginLogin: vi.fn(), completeLogin: vi.fn() }} />
      ));
      const createOne = [...container.querySelectorAll("a")]
        .find((link) => link.textContent?.trim() === "Create one");

      expect(createOne?.getAttribute("href")).toBe("/sign-up");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      window.history.replaceState({}, "", "/");
      vi.unstubAllGlobals();
    }
  });

  it("preserves next through the login and sign-up round trip", async () => {
    // PROPERTY: both real pre-MFA cross-links transport the same raw next value,
    // so the sign-up branch returns to login with decoded next still equal to /new.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.history.replaceState({}, "", "/login?next=%2Fnew");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => root.render(
        <LoginFlow client={{ beginLogin: vi.fn(), completeLogin: vi.fn() }} />
      ));
      const createOne = [...container.querySelectorAll("a")]
        .find((link) => link.textContent?.trim() === "Create one");

      expect(createOne?.getAttribute("href")).toBe("/sign-up?next=%2Fnew");

      const signUpUrl = new URL(createOne!.href);
      window.history.replaceState({}, "", `${signUpUrl.pathname}${signUpUrl.search}`);
      await act(async () => root.render(
        <SignUpFlow client={{ register: vi.fn() }} />
      ));
      await act(async () => {
        await Promise.resolve();
      });

      const logIn = [...container.querySelectorAll("a")]
        .find((link) => link.textContent?.trim() === "Log in");
      const returnUrl = new URL(logIn!.href);

      expect(returnUrl.pathname).toBe("/login");
      expect(returnUrl.searchParams.get("next")).toBe("/new");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      window.history.replaceState({}, "", "/");
      vi.unstubAllGlobals();
    }
  });
});

describe("T9-C4 landing content", () => {
  it("renders the four method steps in order, each a title and one short line", async () => {
    // PROPERTY: the real anonymous method subtree owns all four steps, in the
    // order a question takes, so matching copy elsewhere cannot satisfy it.
    const document = await renderRoute(null);
    const method = document.querySelector('[data-landing-section="method"]');
    const steps = [...(method?.querySelectorAll("ol.mSteps > li") ?? [])];
    // The four steps are the V4 ask page's own four steps, in its words. The report step says what the
    // product does: the report is read on the site, can be downloaded as a PDF, and is emailed when the person asks for that.
    const expectedSteps = [
      ["Your question", "Ask in your own words."],
      ["What we'll look into", "Pick the paths to look into, or let the AIs choose."],
      ["The map", "Each point carries a word for how sure it is, such as Sure or Still argued."],
      ["Your report", "Read it on the site, download it as a PDF, or have it emailed to you."]
    ] as const;

    expect(method).not.toBeNull();
    expect(steps.map((step) => [step.querySelector("h3")?.textContent, step.querySelector("p")?.textContent]))
      .toEqual(expectedSteps);
  });

  it("shows one example of an answer in the hero, labelled as an example, with the map's trust words", async () => {
    const document = await renderRoute(null);
    const examples = document.querySelectorAll('[data-landing-section="hero"] [data-landing-example]');
    expect(examples).toHaveLength(1);
    const example = examples[0]!;
    expect(example.querySelector(".mapExample")?.textContent).toBe("Example");
    expect(example.querySelector("#map-question")?.textContent).toBe("Metro or bus lanes?");
    expect(example.querySelector(".mapAnswer .mapKicker")?.textContent).toBe("The answer");
    expect(example.querySelector("#ansText")?.textContent).toMatch(/^Start with dedicated bus lanes/u);
    const paths = [...example.querySelectorAll("button.mapRoute")];
    expect(paths.map(path => [path.getAttribute("data-trust"), path.querySelector("small")?.textContent]))
      .toEqual([["sure", "Sure"], ["argued", "Still argued"], ["case", "Sure, for the case named"], ["failed", "Didn't hold"]]);
    expect(example.querySelector("#sorter, .sfMarks")).toBeNull();
    expect(example.textContent).not.toMatch(/%|BASE|FINAL|claude|gpt|gemini/iu);
  });

  it("the example's trust words and answer heading are the map's and the report's own, in every language", () => {
    // PROPERTY: home repeats three of v4's words (the landing now also reads the map's own trust words, v4.trust.*);
    // they stay the same words in each language.
    const messages = resolve(process.cwd(), "apps/ui/messages");
    const read = (locale: string, namespace: string): Record<string, string> =>
      JSON.parse(readFileSync(resolve(messages, locale, `${namespace}.json`), "utf8")) as Record<string, string>;
    const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(locales.length).toBeGreaterThan(30);
    for (const locale of locales) {
      const home = read(locale, "home");
      const v4 = read(locale, "v4");
      expect(home["home.trustSure"], locale).toBe(v4["v4.trust.SURE"]);
      expect(home["home.trustStillArgued"], locale).toBe(v4["v4.trust.STILL_ARGUED"]);
      expect(home["home.exampleAnswerLabel"], locale).toBe(v4["v4.report.answerHeading"]);
    }
  });

  it("shows no sample debate: no scores, turns or model codes anywhere on the landing", async () => {
    // PROPERTY: the hand-made sample of an older debate (BASE/FINAL scores, Pro/Con turns,
    // model codes) is not on the page, and no link points at where it was.
    const document = await renderRoute(null);
    const landing = document.querySelector(".de");

    expect(landing).not.toBeNull();
    expect(document.querySelector('[data-landing-section="sample"]')).toBeNull();
    expect(document.querySelector("#transcripts")).toBeNull();
    expect(document.querySelector('a[href="#transcripts"]')).toBeNull();
    expect(landing?.querySelector("[data-bezel]")).toBeNull();
    const text = landing?.textContent ?? "";
    for (const retired of ["One round, four turns", "BASE ", "FINAL ", "REVIEW AGREED BY:", "Read a scored transcript"]) {
      expect(text, retired).not.toContain(retired);
    }
    expect(text).not.toMatch(/claude-opus|gpt-5|gemini/iu);
  });

  it("shows no placeholder counter in the hero and states the pricing plainly when billing is off", async () => {
    // PROPERTY: the "[PLACEHOLDER] rounds argued this week" counter is gone (auth UI repair,
    // 2026-10-09: no invented numbers), and so is the facts bar that followed it; the
    // pricing line is real copy (spec 2026-09-29 §2.10) and, with no plans to read, promises
    // nothing about paid plans.
    const document = await renderRoute(null);
    const hero = document.querySelector('[data-landing-section="hero"]');
    expect(hero?.textContent).not.toContain("[PLACEHOLDER]");
    expect(hero?.textContent).not.toContain("rounds argued this week");
    // With billing off there are no plans to show: the closing's price line says it plainly.
    expect(document.querySelector('[data-landing-section="pricing"]')).toBeNull();
    const closing = document.querySelector('[data-landing-section="closing"]');
    expect(closing?.querySelector(".cFree")?.textContent).toBe("Start free. No card needed.");
    // While billing is off no question is published, so nothing on the landing says questions are public.
    expect(document.querySelector(".de")?.textContent).not.toContain("are public");
    expect(closing?.textContent).not.toContain("[PLACEHOLDER]");
    expect(document.querySelector('.de a[href="/pricing"]')).toBeNull();
  });

  it("names the lowest paid price, with the visitor's country's tax in it, and links to the pricing page (Terms §12)", async () => {
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "EUR",
      place: { country: "DE", status: "PRICED" },
      tax: { country: "DE", tax_name: "MwSt.", tax_rate_bp: 1_900, tax_status: "TAXABLE" },
      plans: [
        { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: "0.00", allowance_vs_plus: "0.05" },
        { plan_id: "MAX", net_prices: { USD: "200.00", EUR: "200.00", RON: "1000.00" }, total_price: "238.00", allowance_vs_plus: "15" },
        { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: "23.80", allowance_vs_plus: "1" }
      ]
    });
    const pricing = (await renderRoute(null)).querySelector('[data-landing-section="pricing"]');
    // Spec 2026-10-05 §2.16.1: in the currency the visitor's connection pays in.
    expect(pricing?.textContent).toContain("Start free. Paid plans start at €23.80 a month, tax included. Cancel whenever.");
    expect(pricing?.querySelector('a[href="/pricing"]')?.textContent).toBe("See the plans");
    // The sentence names the total alone: never the price before tax, and no split (the plans under it show that).
    const sentence = pricing?.querySelector(".plansLede");
    expect(sentence?.textContent).toContain("€23.80 a month");
    expect(sentence?.textContent).not.toMatch(/plus tax|€20\.00|\+|MwSt\./u);
  });

  it("says no tax is added, never \"tax included\", where the visitor's country adds none", async () => {
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD",
      place: { country: "CH", status: "PRICED" },
      tax: { country: "CH", tax_name: "VAT", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" },
      plans: [
        { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: "0.00", allowance_vs_plus: "0.05" },
        { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: "20.00", allowance_vs_plus: "1" }
      ]
    });
    const pricing = (await renderRoute(null)).querySelector('[data-landing-section="pricing"]');
    expect(pricing?.textContent).toContain("Start free. Paid plans start at $20.00 a month, no tax added. Cancel whenever.");
    expect(pricing?.textContent).not.toMatch(/tax included|plus tax/u);
  });

  it("names our price before tax in the US and Canada, the tax added at checkout, and no postal code is asked", async () => {
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD", place: { country: "US", status: "TAX_AT_PAYMENT" }, tax: null,
      plans: [
        { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: null, allowance_vs_plus: "0.05" },
        { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: null, allowance_vs_plus: "1" },
        { plan_id: "PRO", net_prices: { USD: "50.00", EUR: "50.00", RON: "250.00" }, total_price: null, allowance_vs_plus: "3" }
      ]
    });
    const pricing = (await renderRoute(null)).querySelector('[data-landing-section="pricing"]');
    expect(pricing?.textContent).toContain("Start free. Paid plans start at $20.00 a month, plus tax at checkout. Cancel whenever.");
    expect(pricing?.querySelector('.tile[data-plan="PLUS"] .tAmt')?.textContent).toBe("$20");
    expect(pricing?.querySelector('.tile[data-plan="PLUS"] .tTax')?.textContent).toBe("Plus tax, added at checkout");
    expect(pricing?.querySelector('.tile[data-plan="PLUS"] .tVat')).toBeNull();
    expect(pricing?.querySelector('[name="postal_code"]')).toBeNull();
  });

  it("names no price, never one before tax, when the visitor's place outside the US and Canada is not priced yet", async () => {
    const unpriced = [
      { country: null, status: "COUNTRY_NEEDED" },
      { country: "DE", status: "TAX_UNAVAILABLE" }
    ];
    for (const place of unpriced) {
      routeMocks.getBillingPlans.mockResolvedValueOnce({
        currency: "USD", place, tax: null,
        plans: [
          { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: null, allowance_vs_plus: "0.05" },
          { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: null, allowance_vs_plus: "1" }
        ]
      });
      const pricing = (await renderRoute(null)).querySelector('[data-landing-section="pricing"]');
      expect(pricing?.textContent, place.status).toContain("Start free. Paid plans are priced with your country's tax included. Cancel whenever.");
      expect(pricing?.textContent, place.status).not.toMatch(/\$20\.00|plus tax/u);
      expect(pricing?.querySelector('a[href="/pricing"]')?.textContent).toBe("See the plans");
    }
    // A hand-made answer without the fields (the contract client always parses them in) names no price either.
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD",
      plans: [{ plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, allowance_vs_plus: "1" }]
    });
    expect((await renderRoute(null)).querySelector('[data-landing-section="pricing"]')?.textContent).not.toContain("$20.00");
  });

  /** A plans answer for Germany: every paid price holds its 19 %. */
  const GERMANY_PLANS = Object.freeze({
    currency: "EUR",
    place: { country: "DE", status: "PRICED" },
    tax: { country: "DE", tax_name: "MwSt.", tax_rate_bp: 1_900, tax_status: "TAXABLE" },
    plans: [
      { plan_id: "FREE", net_prices: { USD: "0.00", EUR: "0.00", RON: "0.00" }, total_price: "0.00", allowance_vs_plus: "0.05" },
      { plan_id: "PLUS", net_prices: { USD: "20.00", EUR: "20.00", RON: "100.00" }, total_price: "23.80", allowance_vs_plus: "1" },
      { plan_id: "PRO", net_prices: { USD: "50.00", EUR: "50.00", RON: "250.00" }, total_price: "59.50", allowance_vs_plus: "3" },
      { plan_id: "MAX", net_prices: { USD: "200.00", EUR: "200.00", RON: "1000.00" }, total_price: "238.00", allowance_vs_plus: "15" }
    ]
  });
  /** Whether `first` comes before `second` in the document. */
  const precedes = (first: Element | null | undefined, second: Element | null | undefined): boolean =>
    first != null && second != null
    && (first.compareDocumentPosition(second) & 4 /* DOCUMENT_POSITION_FOLLOWING */) !== 0;

  it("shows every plan's price, tax included, with the split under it, in the plans after the method (Terms §12)", async () => {
    // PROPERTY: a visitor sees the prices on the landing itself (build/landing, Plans): the paid plan's three sizes
    // on the slab and Free under it, each paid price first as the total with the visitor's country's tax in it,
    // then under it, smaller, our price and that tax apart, in the plans between the method and the closing.
    routeMocks.getBillingPlans.mockClear();
    routeMocks.client.mockClear();
    routeMocks.getBillingPlans.mockResolvedValueOnce(GERMANY_PLANS);
    const document = await renderRoute(null);
    const pricing = document.querySelector('[data-landing-section="pricing"]');
    // The landing's reads send no session.
    expect(routeMocks.client.mock.calls.length).toBeGreaterThan(0);
    for (const call of routeMocks.client.mock.calls) expect(call[1]).toBeUndefined();
    const plans = pricing?.querySelector("[data-landing-plans]");
    const sizes = [...(plans?.querySelectorAll("[data-pricing-cards] .tile[data-plan]") ?? [])];
    expect(sizes.map((size) => size.getAttribute("data-plan"))).toEqual(["PLUS", "PRO", "MAX"]);
    // The large figure is our price with the tax after it in brackets (owner, 7 Dec 2026: "RON 100 (+21 VAT) a month").
    expect(sizes.map((size) => [size.querySelector(".tAmt")?.textContent, size.querySelector(".tPer")?.textContent])).toEqual([
      ["€20 (+3.80 MwSt.)", "a month"], ["€50 (+9.50 MwSt.)", "a month"], ["€200 (+38 MwSt.)", "a month"]
    ]);
    expect(plans?.querySelector('[data-plan="FREE"] .frAmt')?.textContent).toBe("€0.00 a month");
    // Under it, in each size's own tile: the total a month the buyer pays, with the tax named (Terms §12). The size
    // picked does not say it a second time under its quota.
    expect(sizes.map((size) => size.querySelector(".tTax")?.textContent)).toEqual([
      "€23.80 in total, MwSt. included", "€59.50 in total, MwSt. included", "€238 in total, MwSt. included"
    ]);
    expect(["plus", "pro", "max"].map((id) => plans?.querySelector(`.pv-${id}.pNote`)?.textContent)).toEqual(["", "", ""]);
    expect(plans?.textContent).not.toMatch(/plus tax/u);
    // Each size is a choice named by its plan, and each leads to its own checkout.
    expect(sizes.map((size) => [size.querySelector('input[type="radio"]') !== null, size.querySelector(".tName")?.textContent]))
      .toEqual([[true, "Plus"], [true, "Pro"], [true, "Max"]]);
    expect([...(plans?.querySelectorAll("a.go") ?? [])].map((link) => link.getAttribute("href")))
      .toEqual(["/checkout?plan=PLUS", "/checkout?plan=PRO", "/checkout?plan=MAX"]);
    // Free is level 3 under the plans' level 2 title.
    expect(plans?.querySelector('article[data-plan="FREE"] h3')?.textContent).toBe("Free");
    expect(plans?.querySelector("h2")).toBeNull();
    expect(precedes(pricing?.querySelector("#plans-title"), plans)).toBe(true);
    // The method, then the plans, then the closing and its CTA.
    expect(precedes(document.querySelector('[data-landing-section="method"]'), pricing)).toBe(true);
    expect(precedes(plans, document.querySelector('[data-landing-section="closing"] a#cta2'))).toBe(true);
    // With plans on sale, free questions are published: Free says so.
    expect(plans?.querySelector('article[data-plan="FREE"]')?.textContent).toContain("Free questions and their debates are public.");
    expect(pricing?.textContent).toContain(billingEnglish["billing.pricing.currencyNote"]);
    // A visitor priced by their connection finds that country chosen in the place form above the plans (build/landing
    // keeps the form, to change the place), and the read names none.
    const form = plans?.querySelector("form[data-pricing-place]");
    expect(precedes(form, plans?.querySelector("[data-pricing-cards]"))).toBe(true);
    expect(form?.querySelector<HTMLSelectElement>('select[name="country"]')?.value).toBe("DE");
    expect(routeMocks.getBillingPlans).toHaveBeenCalledWith();
  });

  it("draws each size's multiple of Plus as a ring, not as bars (owner, 2 Dec 2026)", async () => {
    // PROPERTY: the slab hands the ring each size's multiple from the plans list (one turn is fifteen Plus quotas),
    // the ring's middle says the size picked's multiple large with "the Plus quota" under it, a screen reader hears the
    // whole sentence, and the fifteen quota bars are gone. Only Max's tile carries the gold ripple.
    routeMocks.getBillingPlans.mockResolvedValueOnce(GERMANY_PLANS);
    const plans = (await renderRoute(null)).querySelector("[data-landing-plans]");
    const slab = plans?.querySelector<HTMLElement>("[data-pricing-cards]");
    expect(["plus", "pro", "max"].map((id) => slab?.style.getPropertyValue(`--qr-${id}`))).toEqual(["1", "3", "15"]);
    const ring = plans?.querySelector("[data-quota-ring]");
    expect(ring?.querySelectorAll("circle")).toHaveLength(3);
    expect(ring?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(["plus", "pro", "max"].map((id) => ring?.querySelector(`.qrX .pv-${id} [aria-hidden="true"]`)?.textContent)).toEqual(["1×", "3×", "15×"]);
    expect(["plus", "pro", "max"].map((id) => ring?.querySelector(`.qrX .pv-${id} .srOnly`)?.textContent))
      .toEqual([billingEnglish["billing.pricing.allowancePlus"], "3× the Plus quota", "15× the Plus quota"]);
    expect(ring?.querySelector(".qrOf")?.textContent).toBe("the Plus quota");
    expect(ring?.querySelectorAll(".qrSparks i")).toHaveLength(12);
    expect(plans?.querySelector(".meter, .qc")).toBeNull();
    expect([...(plans?.querySelectorAll(".tileRip") ?? [])].map((rip) => rip.closest(".tile")?.getAttribute("data-plan"))).toEqual(["MAX"]);
  });

  it("takes the ring's words from the catalogue in every language, the figure first only where the sentence starts with it", () => {
    const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
    const billing = (locale: string): Record<string, string> =>
      JSON.parse(readFileSync(resolve(messages, locale, "billing.json"), "utf8")) as Record<string, string>;
    expect(ringWords(billing("en"), "en", "15")).toEqual({ figure: "15×", words: "the Plus quota", spoken: "15× the Plus quota" });
    expect(ringWords(billing("en"), "en", "1")).toEqual({ figure: "1×", words: "the Plus quota", spoken: "The Plus quota" });
    expect(ringWords(billing("de"), "de", "3").words).toBe("das Plus-Kontingent");
    // Japanese puts the multiple last ("Plus の利用枠の 15 倍"): the figure stays, the words are "The Plus quota"'s.
    const ja = billing("ja");
    expect(ringWords(ja, "ja", "15")).toEqual({ figure: "15×", words: ja["billing.pricing.allowancePlus"], spoken: "Plus の利用枠の 15 倍" });
    for (const locale of readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
      const words = ringWords(billing(locale), locale, "3");
      expect(words.words.length, locale).toBeGreaterThan(0);
      expect(words.words, locale).not.toContain("{");
      expect(words.spoken, locale).not.toContain("\u0000");
    }
  });

  it("asks for the place above the cards while they cannot be priced, and prices them here once it is chosen", async () => {
    // PROPERTY: with no priced place the paid sizes name no price and say what they need; the pricing page's
    // place form stands above them and sends the place back to the landing's own plans, never to another page.
    routeMocks.getBillingPlans.mockResolvedValueOnce({
      currency: "USD", place: { country: null, status: "COUNTRY_NEEDED" }, tax: null,
      plans: GERMANY_PLANS.plans.map((plan) => ({ ...plan, total_price: null }))
    });
    const unpriced = (await renderRoute(null)).querySelector("[data-landing-plans]");
    const form = unpriced?.querySelector("form[data-pricing-place]");
    expect(form?.getAttribute("action")).toBe("/#pricing");
    expect(form?.getAttribute("method")).toBe("get");
    expect(unpriced?.closest("section")?.getAttribute("id")).toBe("pricing");
    expect(precedes(form, unpriced?.querySelector("[data-pricing-cards]"))).toBe(true);
    // The select keeps the width of the words it asks with when a country is picked, so the row does not wrap anew and, on a phone,
    // pull the plans up.
    expect(form?.querySelector(".selWrap")?.getAttribute("data-room")).toBe(billingEnglish["billing.checkout.country"]);
    const landingCss = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/landing.css"), "utf8");
    expect(landingCss).toContain(".de .selWrap[data-room]::before{content:attr(data-room);height:0;overflow:hidden;visibility:hidden;");
    expect(landingCss).toContain(".de .selWrap[data-room] select{min-width:100%}");
    const paid = [...(unpriced?.querySelectorAll("[data-pricing-cards] .tile[data-plan]") ?? [])];
    expect(paid.length).toBe(3);
    for (const size of paid) expect(size.querySelector(".tAmt")).toBeNull();
    for (const id of ["plus", "pro", "max"]) {
      expect(unpriced?.querySelector(`.pv-${id}.pNote`)?.textContent).toBe(billingEnglish["billing.pricing.chooseCountry"]);
    }
    expect(unpriced?.querySelector("[data-pricing-cards]")?.textContent).not.toMatch(/\$20\.00|\$50\.00|\$200\.00/u);

    // The chosen place is the one the read asks for; the form stays so the place can be corrected.
    routeMocks.getBillingPlans.mockClear();
    routeMocks.getBillingPlans.mockResolvedValueOnce(GERMANY_PLANS);
    const chosen = (await renderRoute(null, { country: "DE" })).querySelector("[data-landing-plans]");
    expect(routeMocks.getBillingPlans).toHaveBeenCalledWith({ country: "DE" });
    expect(chosen?.querySelector('.tile[data-plan="PLUS"] .tAmt')?.textContent).toBe("€20 (+3.80 MwSt.)");
    expect(chosen?.querySelector('.tile[data-plan="PLUS"] .tTax')?.textContent).toBe("€23.80 in total, MwSt. included");
    expect(chosen?.querySelector("form[data-pricing-place]")?.getAttribute("action")).toBe("/#pricing");
    expect(chosen?.querySelector(".selWrap")?.hasAttribute("data-room")).toBe(false);
    routeMocks.getBillingPlans.mockClear();
    routeMocks.getBillingPlans.mockResolvedValueOnce(GERMANY_PLANS);
    // An old link's postal code is not passed on.
    await renderRoute(null, { country: "US", postal_code: "75201" });
    expect(routeMocks.getBillingPlans).toHaveBeenCalledWith({ country: "US" });
  });

  it("shows no plan cards while billing is off or the plans cannot be read", async () => {
    // PROPERTY: with nothing to sell (the route's 404) or no answer, the page keeps its closing, CTA and price line,
    // and invents no plan.
    const off = await renderRoute(null);
    expect(off.querySelector("[data-landing-plans]")).toBeNull();
    expect(off.querySelector('[data-landing-section="closing"] a#cta2')).not.toBeNull();
    routeMocks.getBillingPlans.mockRejectedValueOnce(new Error("upstream down"));
    const failed = (await renderRoute(null)).querySelector('[data-landing-section="pricing"]');
    expect(failed?.querySelector("[data-landing-plans]")).toBeNull();
    expect(failed?.querySelector("[data-pricing-cards]")).toBeNull();
    expect(failed?.textContent).toContain("Start free. Paid plans are priced with your country's tax included. Cancel whenever.");
  });

  it("says in the plans, before any checkout, when the paid plans cannot be bought, and shows OPEN as before", async () => {
    // PROPERTY: the plans list's `purchase`. OPEN is the page an answer without it gives. A place closed for payment
    // shows no paid figure, says so in place of each size's price, and offers no way to the checkout; the price line
    // names no price there either. An account not invited to buy (never on the landing, which reads with no session)
    // keeps the prices and reads the sentence where the choose links were. Free stays as it is.
    const section = async (plans: unknown) => {
      routeMocks.getBillingPlans.mockResolvedValueOnce(plans);
      return (await renderRoute(null)).querySelector('[data-landing-section="pricing"]');
    };
    const checkoutLinks = (root: Element | null | undefined) => [...(root?.querySelectorAll("a[href]") ?? [])]
      .map((link) => link.getAttribute("href") ?? "").filter((href) => href.includes("/checkout"));
    expect((await section({ ...GERMANY_PLANS, purchase: "OPEN" }))?.outerHTML).toBe((await section(GERMANY_PLANS))?.outerHTML);

    const korea = {
      ...GERMANY_PLANS, currency: "USD", purchase: "COUNTRY_CLOSED",
      place: { country: "KR", status: "PRICED" },
      tax: { country: "KR", tax_name: "VAT", tax_rate_bp: 0, tax_status: "NOT_REGISTERED" },
      plans: GERMANY_PLANS.plans.map((plan) => ({ ...plan, total_price: plan.net_prices.USD }))
    };
    const hawaii = { ...korea, purchase: "REGION_CLOSED", place: { country: "US", status: "PRICED" } };
    // The API prices no closed country, so this is the answer a closed country's visitor gets.
    const unasked = {
      ...korea, place: { country: "KR", status: "TAX_UNAVAILABLE" }, tax: null,
      plans: korea.plans.map((plan) => ({ ...plan, total_price: null }))
    };
    const cases: Array<[unknown, string]> = [
      [unasked, "Paid plans aren't available in South Korea yet. You can keep using the Free plan."],
      [korea, "Paid plans aren't available in South Korea yet. You can keep using the Free plan."],
      [hawaii, billingEnglish["billing.checkout.regionUnavailable"]],
      [{ ...hawaii, purchase: "REGION_TERMS_EXCLUDED" }, billingEnglish["billing.checkout.regionTermsExcluded"]]
    ];
    for (const [plans, sentence] of cases) {
      const closed = await section(plans);
      const cards = closed?.querySelector("[data-pricing-cards]");
      expect(cards?.querySelectorAll(".tAmt"), sentence).toHaveLength(0);
      expect(["plus", "pro", "max"].map((id) => cards?.querySelector(`.pv-${id}.pNote`)?.textContent), sentence)
        .toEqual([sentence, sentence, sentence]);
      expect(cards?.textContent, sentence).not.toMatch(/\$20\.00|\$50\.00|\$200\.00|No tax added|Choose/u);
      expect(checkoutLinks(closed), sentence).toEqual([]);
      expect(closed?.querySelector(".plansLede")?.textContent, sentence)
        .toBe("Start free. Paid plans are priced with your country's tax included. Cancel whenever.");
      expect(closed?.querySelector('[data-plan="FREE"] .frAmt')?.textContent, sentence).toBe("$0.00 a month");
      expect(closed?.querySelector('[data-plan="FREE"] a')?.getAttribute("href"), sentence).toBe("/sign-up");
    }

    const invited = await section({ ...GERMANY_PLANS, purchase: "INVITED_ONLY" });
    expect(invited?.querySelector('.tile[data-plan="PLUS"] .tAmt')?.textContent).toBe("€20 (+3.80 MwSt.)");
    expect(invited?.querySelector('.tile[data-plan="PLUS"] .tTax')?.textContent).toBe("€23.80 in total, MwSt. included");
    expect(invited?.querySelector(".pFoot > .pNote")?.textContent).toBe(billingEnglish["billing.checkout.invitedBuyersOnly"]);
    expect(invited?.querySelectorAll("a.go")).toHaveLength(0);
    expect(checkoutLinks(invited)).toEqual([]);
  });

  it("renders every binding landing paragraph verbatim in its owning subtree", async () => {
    // PROPERTY: V-approved landing prose survives verbatim and remains in the
    // region that owns it rather than being paraphrased or copied across regions.
    const document = await renderRoute(null);
    const hero = document.querySelector('[data-landing-section="hero"]');
    const method = document.querySelector('[data-landing-section="method"]');
    const closing = document.querySelector('[data-landing-section="closing"]');

    expect(hero?.querySelector(".row > .lede")?.textContent).toBe(
      "Ask one question. Several AI models challenge each other’s arguments. See what they recommend, where they disagree and what could change the answer."
    );
    // The headline is read once: its letters are drawn for sight only.
    expect(hero?.querySelector("h1 .sr")?.textContent).toBe("Make a decision you can defend.");
    for (const drawn of hero?.querySelectorAll("h1 > :not(.sr)") ?? []) expect(drawn.getAttribute("aria-hidden")).toBe("true");
    for (const gone of ["Several AIs, one plain answer", "Each point shows whether a second AI agreed"]) {
      expect(hero?.textContent, gone).not.toContain(gone);
    }
    expect(method?.querySelector("h2")?.textContent).toBe("Four steps, from your question to your report.");
    // build/landing (2026-11-27) gives the method its lede back.
    expect(method?.querySelector(".secLede")?.textContent).toBe("You choose what the AIs look into, and you can dig into any point.");
    expect(closing?.querySelector("h2")?.textContent).toBe("Why DebateFirst and not a single model subscription?");
    expect(closing?.textContent).not.toContain("Ask one question.");
    expect(closing?.textContent).not.toMatch(/minute/iu);
    // The page keeps the short AI notice and its link to the full text, after the closing and before the footer.
    const aiNotice = document.querySelector("#ai-transparency");
    expect(aiNotice?.textContent).toContain("DebateFirst is an AI system.");
    expect(aiNotice?.querySelector('a[href="/ai-transparency"]')?.textContent).toBe("How we label AI content");
    expect(precedes(closing, aiNotice)).toBe(true);
    expect(precedes(aiNotice, document.querySelector("footer.siteFooterFull"))).toBe(true);
    // None of the older product's promises is left on the landing.
    const landing = document.querySelector(".de")?.textContent ?? "";
    for (const retired of ["You argue", "Four turns", "turn is scored", "Five frontier models", "Verdict with receipts",
      "No audience", "weakest joint", "Take one round", "Start a round"]) {
      expect(landing, retired).not.toContain(retired);
    }
  });

  it("renders the hero's one CTA and sends it through the safe auth entry", async () => {
    // PROPERTY: the hero's CTA enters auth with the exact encoded /debates return path
    // rather than a dead or unsafe target. The second button, which opened the
    // sample exchange, is gone with it.
    const document = await renderRoute(null);
    const hero = document.querySelector('[data-landing-section="hero"]');
    const links = [...(hero?.querySelectorAll("a") ?? [])];
    // The CTA carries its three states' labels (build/landing ctaHtml), so compare the one it shows at rest.
    const label = (link: Element): string =>
      (link.querySelector('.lbl[data-s="idle"]')?.textContent ?? link.textContent ?? "").replace("→", "").trim();
    const primary = links.find((link) => label(link) === "Create free account");

    expect(primary).toBeDefined();
    expect(primary?.getAttribute("href")).toBe("/sign-up?next=%2Fdebates");
    expect(hero?.querySelectorAll("a.cta")).toHaveLength(1);
    expect(links.find((link) => label(link) === "Read a scored transcript")).toBeUndefined();
  });

  it("renders the closing CTA with the safe auth entry", async () => {
    // PROPERTY: the tertiary Start action belongs to the closing subtree (the
    // document moved it out of the method split) and uses the same encoded
    // /debates auth-entry contract as the other primaries.
    const document = await renderRoute(null);
    const closing = document.querySelector('[data-landing-section="closing"]');
    const primary = [...(closing?.querySelectorAll("a") ?? [])]
      .find((link) => (link.querySelector('.lbl[data-s="idle"]')?.textContent ?? "").trim() === "Ask a question");

    expect(primary).toBeDefined();
    expect(primary?.getAttribute("href")).toBe("/sign-up?next=%2Fdebates");
  });
});
