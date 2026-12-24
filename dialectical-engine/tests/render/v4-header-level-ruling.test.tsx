// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The owner's answers of 5 Nov 2026 (OPEN-OWNER-QUESTIONS-2026-11-04.md, question 15 and its follow-ups), the header side:
 *  - The reading level is chosen only when asking and is kept for that debate, its digs and its report: no level menu and
 *    no "Plain words" label in any header (the V4 header, the report's header, All my maps), All my maps no longer reads
 *    the account's level, and no link of the header, the account menu, the shelf or All my maps carries a level.
 *  - Question 15 (with its follow-ups): on a phone the header is one row: the brand's mark (its name hidden on screen but
 *    still the link's name), the quota circle, the round account button. jsdom draws no layout, so the row's rules are read
 *    from the stylesheet here, and the browser check at 320 and 375 px looks at the row itself.
 *  - Not built here: question 18 A and the second follow-up (on a phone the top bar drops "Write my report" or "See my
 *    report" whenever the bottom bar shows it). The map's report item is the start-step session's (V4DebateClient,
 *    V4BottomStack); until it lands a phone at a good moment still shows the map's report button in this row too.
 *  - Not built here either: the ask page's level choice for every question (V4AskClient, the start-step session's). Until
 *    it lands, a person whose account already holds a level is offered no level choice anywhere.
 */
const LEVEL_WORDS = /Plain words|Some background|Expert|How much detail/u;
const server = vi.hoisted(() => ({ levelReads: 0, levelSaves: 0, signedIn: true }));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: async () => undefined,
  contractClient: {
    getBillingUsage: async () => ({ plan_id: "PLUS", windows: [{ scope: "PERSON_DAY", percent: 15, resets_at: "2026-12-01T00:00:00.000Z" }] }),
    // The account remembers "Expert": a page that still read it would show it, and carry it on its links.
    readReadingLevel: async () => { server.levelReads += 1; return { reading_level: "expert" }; },
    saveReadingLevel: async () => { server.levelSaves += 1; return { reading_level: "expert" }; },
    readSession: async () => {
      if (!server.signedIn) throw new Error("SESSION_REQUIRED");
      return { session_id: "synthetic" };
    },
    readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null }),
    logout: async () => undefined,
    revokeAllSessions: async () => ({ revoked: 0 })
  }
}));
// All my maps behind a gate that lets the person in at once (the gate has its own tests).
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: (marker: string) => React.ReactNode }) => children("cookie-session") }));
const MAP = "11111111-1111-4111-8111-111111111111";
const DIG = "22222222-2222-4222-8222-222222222222";
vi.mock("@/lib/v4/mapShelf", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/mapShelf.js")>()),
  readMapShelf: async () => ({
    maps: [{
      runId: MAP, question: "Should the city fund the tram line?", state: "READY", pause: null, startedAt: null, bar: null, changed: false,
      digs: [{ runId: DIG, pick: "Fares cover running costs.", more: false, state: "READY", pause: null, openAt: DIG }]
    }],
    more: false,
    anyRows: true
  })
}));

import { setPathname } from "next/navigation";
import { TopBar } from "../../apps/ui/components/TopBar.js";
import { V4Header } from "../../apps/ui/components/v4/V4Header.js";
import { ReportActsRow } from "../../apps/ui/components/v4/V4ReportActs.js";
import { ReportBack, ReportSteps } from "../../apps/ui/components/v4/V4ReportHeader.js";
import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";
import { V4MapShelf, allMapsHref } from "../../apps/ui/components/v4/V4MapShelf.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  server.levelReads = 0;
  server.levelSaves = 0;
  server.signedIn = true;
  window.history.replaceState(null, "", `/debates/${MAP}?level=expert`);
  setPathname(`/debates/${MAP}`);
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.replaceChildren();
  setPathname("/");
});

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await act(async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  });
  return host;
}

/** Every link on the page, with any level it carries. */
const hrefs = (page: ParentNode): string[] => [...page.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link) => link.getAttribute("href")!);

describe("the reading-level ruling (5 Nov): no level in any header, and no link carries one", () => {
  it("the top bar and a V4 page's header extras draw no level menu or label even when a page hands one, and no link carries one", async () => {
    // The redesign (build/app/kit.js top): the app's one top bar is above every page; a V4 page hands its header only its
    // extras (V4Header), and the level it holds goes on none of the bar's links.
    const chosen: string[] = [];
    const page = await mount(
      <>
        <TopBar />
        <V4Header catalog={CATALOG} readingLevel="expert" linkLevel="expert" onReadingLevel={(level) => chosen.push(level)} session="IN" />
      </>
    );
    const header = page.querySelector("header.topbar")!;
    // Its only controls are the quota ring and the round account button: no level menu or label of any kind.
    expect([...header.querySelectorAll("button")].map((button) => button.className)).toEqual(["quota", "av"]);
    expect(page.textContent).not.toMatch(LEVEL_WORDS);
    expect([...page.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label")).join(" ")).not.toMatch(LEVEL_WORDS);
    // The page's own header part is empty when the page hands it nothing.
    expect(page.querySelector(".v4Extras")).toBeNull();
    expect(header.querySelector("a.brand")!.getAttribute("href")).toBe("/");
    // The account menu's links too (the menu opens outside the bar's own box).
    await act(async () => header.querySelector<HTMLButtonElement>("button.av")!.click());
    expect(document.querySelector("[role=menu]")).not.toBeNull();
    expect(hrefs(document).filter((href) => href.includes("level="))).toEqual([]);
    expect(hrefs(document)).toContain("/debates?maps=all");
    expect(chosen).toEqual([]);
  });

  it("the report's side column has no level menu (the way back, Share and More, the steps), whatever level the page holds", async () => {
    // The redesign (build/app/screens/22-report.js): the report's own controls are its side column's parts; the account menu
    // is the app's top bar's (components/TopBar.tsx), so the report draws no account button of its own.
    const page = await mount(
      <aside>
        <ReportBack catalog={CATALOG} href={`/debates/${MAP}`} />
        <ReportActsRow acts={{ pdf: "IDLE", save: () => undefined, note: null, copy: () => undefined, print: () => undefined }} pdf={false} ownPage
          readWho={async () => ({ kind: "UNKNOWN" })} mapHref={`/debates/${MAP}`}
          publicAddress={(ref) => `/public/debate/${ref}`} privateAddress={`/debates/${MAP}/report`} catalog={CATALOG} />
        <ReportSteps catalog={CATALOG} mapHref={`/debates/${MAP}`} />
      </aside>
    );
    expect(page.querySelector("[data-report-back]")!.getAttribute("href")).toBe(`/debates/${MAP}`);
    expect(page.querySelector(".v4RepLevel, [aria-pressed], select")).toBeNull();
    expect(page.textContent).not.toMatch(LEVEL_WORDS);
    expect(hrefs(page).filter((href) => href.includes("level="))).toEqual([]);
    expect(page.querySelector("button.av, [role=menu]")).toBeNull();
  });

  it("All my maps has no level menu, never reads the account's level, and its links carry none", async () => {
    window.history.replaceState(null, "", "/debates?maps=all");
    const page = await mount(<V4AllMaps catalog={CATALOG} newDebateCatalog={{}} locale="en" initialLevel={null} />);
    expect(page.querySelector(".mq-card")).not.toBeNull();
    expect(server.levelReads).toBe(0);
    expect(server.levelSaves).toBe(0);
    // The redesign (build/app/screens/20-lists-report.js, MyQuestions): the page draws no header of its own; the app's one
    // top bar (components/TopBar.tsx, with its own tests) is above it, "My questions" marked there, with the quota ring, as on
    // every page while signed in: the page does not ask the bar to hide it.
    expect(page.querySelector("header")).toBeNull();
    expect(page.querySelector("[data-no-quota]")).toBeNull();
    expect(page.textContent).not.toMatch(LEVEL_WORDS);
    // The page's own links: each map, then its digs, each opening its question's map with the dig open (the design has no "new
    // question" button beside the title: the top bar's "Ask a question" is the way to one).
    expect(hrefs(page)).toEqual([`/debates/${MAP}`, `/debates/${MAP}?dig=${DIG}`]);
  });

  it("a level handed to All my maps or to the ask page's shelf goes on none of their links", async () => {
    const page = await mount(<V4AllMaps catalog={CATALOG} newDebateCatalog={{}} locale="en" initialLevel="expert" />);
    expect(hrefs(page).filter((href) => href.includes("level="))).toEqual([]);
    await act(async () => root!.unmount());
    root = null;
    const shelf = await mount(
      <V4MapShelf
        load={{ status: "READ", read: { maps: [{ runId: MAP, question: "Q", state: "READY", pause: null, startedAt: null, bar: null, changed: false, digs: [] }], more: false, anyRows: true } }}
        catalog={CATALOG} locale="en" level="expert"
      />
    );
    expect(hrefs(shelf).sort()).toEqual([`/debates/${MAP}`, "/debates?maps=all"].sort());
    expect(allMapsHref("expert")).toBe("/debates?maps=all");
  });
});

describe("question 15 (5 Nov): the phone header is one row", () => {
  const sheet = (name: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  const app = sheet("app.css");
  /** The body of the rule whose selector list is exactly `selector`. */
  const rule = (css: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const found = new RegExp(`(?:^|[{}\\s])${escaped}\\{([^}]*)\\}`, "u").exec(css);
    expect(found, selector).not.toBeNull();
    return found![1]!;
  };

  it("on a phone the bar's links step back, and the brand, the ring, Ask and the account stay on one row that never wraps", () => {
    // The design's bar (kit.top): the places a person goes sit in .hideS, which a phone hides; the rest stays.
    const phoneAt = app.indexOf("@media (max-width:759px){\n  :root{--gut:16px}");
    expect(phoneAt).toBeGreaterThan(-1);
    expect(app.slice(phoneAt)).toMatch(/\n\s*\.hideS\{display:none\}/u);
    // One row: neither the bar's inner row nor its controls wrap.
    expect(rule(app, ".topIn")).toMatch(/display:flex;align-items:center;justify-content:space-between/u);
    expect(rule(app, ".topIn")).not.toMatch(/flex-wrap/u);
    expect(rule(app, ".topNav")).toMatch(/display:flex;align-items:center/u);
    expect(rule(app, ".topNav")).not.toMatch(/flex-wrap/u);
    expect(rule(app, ".brand")).toMatch(/white-space:nowrap/u);
    // The ring is the same at every size (no phone rule for it, nor for the brand).
    for (const media of app.matchAll(/@media[^{]*\{((?:[^{}]*\{[^}]*\})*)\s*\}/gu)) expect(media[1]).not.toMatch(/\.(?:quota|brand|wm|beta)\b/u);
    // "Ask a question" becomes "Ask" on a phone (two whole phrases, so every language keeps its own order).
    expect(sheet("shell.css")).toMatch(/@media \(max-width:759px\)\{\.showS\{display:inline\}\}/u);
  });

  it("the brand link names the site for screen readers, holds the wordmark and the Beta mark, and goes home (/) signed in or out", async () => {
    const chrome = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/chrome.json"), "utf8")) as Record<string, string>;
    for (const [signedIn, href] of [[true, "/"], [false, "/"]] as const) {
      server.signedIn = signedIn;
      // Billing on: the root layout's plans read hands the bar `pricing` (without it, no Pricing link: the page is "not found").
      const page = await mount(<TopBar pricing />);
      const brand = page.querySelector<HTMLAnchorElement>("header.topbar a.brand")!;
      expect(brand.getAttribute("aria-label")).toBe(chrome["chrome.brandHome"]);
      expect(brand.querySelector(".wm")!.textContent).toBe("Dialectical Engine");
      expect(brand.querySelector(".beta")!.textContent).toBe("Beta");
      expect(brand.getAttribute("href")).toBe(href);
      // One row: the brand (with, in a place kept beside it, the sign that another page is on its way), then the bar's controls.
      const row = page.querySelector("header.topbar > .topIn")!;
      expect([...row.children].map((child) => child.className)).toEqual(["topHome", "topNav"]);
      expect([...row.children[0]!.children].map((child) => child.className)).toEqual(["brand", "topWait"]);
      // The bar's own links: signed in Debates and My questions (one switch, owner's draft B, 9 Dec 2026) and Help; signed out
      // Pricing and Help (and Log in, which a phone keeps). On a map page none of them is the current one.
      const links = [...row.querySelectorAll<HTMLAnchorElement>("nav.topNav a.topLink")];
      expect(links.map((link) => [link.textContent, link.getAttribute("aria-current")])).toEqual(signedIn
        ? [[chrome["chrome.debates"], null], [chrome["chrome.myQuestions"], null], [chrome["chrome.help"], null]]
        : [[chrome["chrome.footer.pricing"], null], [chrome["chrome.help"], null], [chrome["chrome.logIn"], null]]);
      await act(async () => root!.unmount());
      root = null;
      host?.remove();
    }
  });

  it("signed out with billing off, the bar draws no Pricing link (the pricing page is \"not found\" then)", async () => {
    const chrome = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/chrome.json"), "utf8")) as Record<string, string>;
    server.signedIn = false;
    const page = await mount(<TopBar />);
    const links = [...page.querySelectorAll<HTMLAnchorElement>("header.topbar nav.topNav a.topLink")].map((link) => link.textContent);
    expect(links).toEqual([chrome["chrome.help"], chrome["chrome.logIn"]]);
    expect(page.querySelector('header.topbar a[href="/pricing"]')).toBeNull();
  });

  it("the bar marks the page the person is on: Debates (the library, a public debate), My questions, the ask page (its Ask button), Help", async () => {
    const chrome = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/chrome.json"), "utf8")) as Record<string, string>;
    for (const [path, search, current] of [
      ["/", "", chrome["chrome.debates"]], ["/", "?tab=yours", chrome["chrome.debates"]], ["/public/debate/abc", "", chrome["chrome.debates"]],
      ["/debates", "?maps=all", chrome["chrome.myQuestions"]], ["/help", "", chrome["chrome.help"]]
    ] as const) {
      setPathname(path);
      window.history.replaceState(null, "", `${path}${search}`);
      const page = await mount(<TopBar />);
      const marked = [...page.querySelectorAll<HTMLAnchorElement>("a[aria-current='page']")];
      expect(marked.map((link) => link.textContent), path).toEqual([current]);
      expect(marked[0]!.classList.contains("on")).toBe(true);
      await act(async () => root!.unmount());
      root = null;
      host?.remove();
    }
    setPathname("/debates");
    window.history.replaceState(null, "", "/debates");
    const page = await mount(<TopBar />);
    const ask = page.querySelector<HTMLAnchorElement>("a.btn[aria-current='page']")!;
    expect(ask.getAttribute("href")).toBe("/debates");
    expect(ask.classList.contains("out")).toBe(true);
  });
});
