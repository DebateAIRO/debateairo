// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPathname } from "next/navigation";

/*
 * V4 screen review (owner's picks, 3 Nov 2026, OWNER-PICKS-2026-11-03.md), as the redesign builds it (build/app/kit.js top,
 * accountMenu): the app has one top bar for every page (components/TopBar.tsx), and a V4 page hands its header only its
 * own extras (components/v4/V4Header.tsx).
 *   ask-d6 A    one round account button with the person's initial. Its menu: "My questions" (the owner's answer to
 *               question 13, 5 Nov; it opens ask-d5 B's All my maps), "Language", "Light or dark", "Settings", "Report a
 *               problem", "Log out". Signed out: "Log in" in its place.
 *   ask-f5      only one header row on the V4 pages: the bar is the layout's, and the page draws no second one.
 *   journey-f19 / ask-f6  the classic view: no page hands one any more (on the main site every debate is a V4 one, since
 *               before the redesign), so the bar's menu has no classic item.
 *   The reading-level ruling (5 Nov): the menu's links and its way back carry no level, whatever the page's address holds.
 */
const server = vi.hoisted(() => ({
  session: "IN" as "IN" | "OUT",
  email: "maria@example.com" as string | null,
  pseudonym: null as string | null,
  sessionReads: 0,
  emailReads: 0,
  pageReads: 0,
  usageReads: 0
}));
vi.mock("@/lib/api", () => ({
  // The public page follows the session, and its live line asks whether the browser holds one: this one never shows its cookie.
  heldSessionCookie: () => null,
  // The public lane's ask hook (a whole public page, W2L-8) imports these; a press would use them, and no test presses.
  COOKIE_SESSION_MARKER: "cookie-session",
  createDebate: async () => { throw new Error("not in this test"); },
  // public-f13: the public page's one session read (V4PublicSessionProvider).
  validateSession: async () => {
    server.pageReads += 1;
    if (server.session === "OUT") throw new Error("SESSION_REQUIRED");
  },
  contractClient: {
    readSession: async () => {
      server.sessionReads += 1;
      if (server.session === "OUT") throw new Error("SESSION_REQUIRED");
      return { session_id: "synthetic" };
    },
    readAccountEmail: async () => {
      server.emailReads += 1;
      if (server.email === null) throw new Error("503: EMAIL_CHANGE_UNAVAILABLE");
      return { email: server.email, recovery_email: null, pending: null, ...(server.pseudonym === null ? {} : { pseudonym: server.pseudonym }) };
    },
    // A paid person's usage, so a page that should show no quota is seen to read none and draw no ring.
    getBillingUsage: async () => {
      server.usageReads += 1;
      return { plan_id: "PLUS", windows: [{ scope: "PERSON_DAY", percent: 15, resets_at: "2026-12-01T00:00:00.000Z" }] };
    },
    logout: async () => undefined,
    revokeAllSessions: async () => ({ revoked: 0 })
  }
}));

import { V4Header } from "../../apps/ui/components/v4/V4Header.js";
import { TopBar } from "../../apps/ui/components/TopBar.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { PublicDebateSchema } from "@debateai/contract";
import { onTabForgotten, resetTabKept, TAB_KEPT_ITEM, tabSessionChanged } from "../../apps/ui/lib/v4/tabKept.js";
import { bringDigKeptBack, openDigKept, resetDigKept, writeDigKept } from "../../apps/ui/lib/v4/digKept.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const CHROME = messages("chrome");
const MAP = "/debates/11111111-1111-4111-8111-111111111111";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  server.session = "IN";
  server.email = "maria@example.com";
  server.pseudonym = null;
  server.sessionReads = 0;
  server.emailReads = 0;
  server.pageReads = 0;
  server.usageReads = 0;
  window.history.replaceState(null, "", `${MAP}?level=plain`);
  setPathname(MAP);
  delete document.documentElement.dataset.mode;
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.replaceChildren();
  delete document.documentElement.dataset.mode;
  setPathname("/");
});

async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  });
}

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await settle();
  return host;
}
async function unmount(): Promise<void> {
  await act(async () => root!.unmount());
  root = null;
  host?.remove();
}

const accountButton = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>("header.topbar button.av");
const menu = (): HTMLElement | null => document.querySelector<HTMLElement>("[role=menu]");
const items = (): HTMLElement[] => [...(menu()?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];

async function openMenu(): Promise<void> {
  await act(async () => accountButton()!.click());
  expect(menu()).not.toBeNull();
}

describe("ask-d6 A: the round account button", () => {
  it("ends the bar's row and shows the person's initial; its name says what it is, and whose", async () => {
    const page = await mount(<TopBar />);
    const nav = page.querySelector("header.topbar nav.topNav")!;
    expect(nav.lastElementChild!.className).toBe("topAccount");
    const button = accountButton()!;
    expect(nav.lastElementChild!.contains(button)).toBe(true);
    expect(button.textContent).toBe("M");
    expect(button.getAttribute("aria-label")).toBe(CHROME["chrome.yourAccount"]);
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(server.emailReads).toBe(1);
    await unmount();
    // With a pseudonym, the initial is the pseudonym's, and the name holds it (the face shows only its letter).
    server.pseudonym = "CobaltFalcon4821";
    await mount(<TopBar />);
    expect(accountButton()!.textContent).toBe("C");
    expect(accountButton()!.getAttribute("aria-label")).toBe(`${CHROME["chrome.yourAccount"]}: CobaltFalcon4821`);
    await openMenu();
    // The menu says who is logged in, above its items (25-gates AccountMenuOpen).
    expect(menu()!.querySelector(".menuWho")!.textContent).toBe("CobaltFalcon4821");
    expect(menu()!.getAttribute("aria-label")).toBe(`${CHROME["chrome.yourAccount"]}: CobaltFalcon4821`);
  });

  it("the page's own header extras come after the account button in the page, so the keyboard meets them where they are seen", async () => {
    const page = await mount(
      <>
        <TopBar />
        <main>
          <V4Header catalog={CATALOG} after={<section className="m4RepStrip m4RepStrip-top"><button type="button">Write it</button></section>}>
            <button type="button" className="v4ExtraBefore">Extra</button>
          </V4Header>
        </main>
      </>
    );
    const account = accountButton()!;
    const extras = page.querySelector("main > .v4Extras")!;
    const before = extras.querySelector(".v4ExtraBefore")!;
    const strip = extras.querySelector(".m4RepStrip-top")!;
    // The bar draws no second header: the page's extras are the page's, in its own part of the page.
    expect(page.querySelectorAll("header")).toHaveLength(1);
    expect(account.compareDocumentPosition(before) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(before.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(extras.lastElementChild).toBe(strip);
  });

  it("an address that cannot be read shows a plain person mark, never a guess", async () => {
    server.email = null;
    await mount(<TopBar />);
    expect(accountButton()!.textContent).toBe("");
    expect(accountButton()!.querySelector("svg")).not.toBeNull();
    expect(accountButton()!.getAttribute("aria-label")).toBe(CHROME["chrome.yourAccount"]);
  });

  it("the initial is the first letter or digit of the address's name part, as a capital", async () => {
    for (const [email, initial] of [["maria@example.com", "M"], ["_.4you@example.com", "4"], ["ștefan@example.ro", "Ș"], ["@example.com", null]] as const) {
      server.email = email;
      await mount(<TopBar />);
      expect(accountButton()!.textContent, email).toBe(initial ?? "");
      expect(accountButton()!.querySelector("svg") !== null, email).toBe(initial === null);
      await unmount();
    }
  });

  it("the menu holds Debates, My questions, Language, Light or dark, Settings, Report a problem, then Log out, and no classic view", async () => {
    await mount(<TopBar />);
    await openMenu();
    expect(items().map((item) => item.textContent)).toEqual([
      CHROME["chrome.debates"],
      CHROME["chrome.myQuestions"],
      CHROME["chrome.language"],
      CHROME["chrome.lightOrDark"],
      CHROME["chrome.settings"],
      CHROME["chrome.beta.report"],
      CHROME["chrome.logout"]
    ]);
    expect(["Debates", "My questions", "Language", "Light or dark", "Settings", "Report a problem", "Log out"]).toEqual(items().map((item) => item.textContent));
    expect(menu()!.getAttribute("aria-label")).toBe(CHROME["chrome.yourAccount"]);
    // Owner, 9 Dec 2026 (draft B): Debates is the library at the home page; on a phone the menu is the only way to it.
    expect(items()[0]!.getAttribute("href")).toBe("/");
    // ask-d5 B: "My questions" is All my maps, with no level (the 5 Nov ruling), though the page's address holds one.
    expect(items()[1]!.getAttribute("href")).toBe("/debates?maps=all");
    expect(items()[4]!.getAttribute("href")).toBe("/settings");
    // While the site is in Beta: a report starts as a mail to the support address.
    expect(items()[5]!.getAttribute("href")).toMatch(/^mailto:support@dezbatere\.ro\?subject=/u);
    expect(items()[6]!.hasAttribute("data-account-logout")).toBe(true);
    expect(document.querySelectorAll("[data-v4-menu=classic], a[href^='/debate/']")).toHaveLength(0);
  });

  it("the reading-level ruling (5 Nov): a level in the page's address goes on none of the bar's or the menu's links", async () => {
    window.history.replaceState(null, "", `${MAP}?level=expert`);
    await mount(<TopBar />);
    await openMenu();
    const hrefs = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].map((link) => link.getAttribute("href")!);
    // The report's mail is not a page of the site, and carries no level either.
    // The wordmark (home), Debates (home), My questions, Help and Ask; the menu's Debates, My questions and Settings.
    expect(hrefs.filter((href) => !href.startsWith("mailto:")).sort()).toEqual(["/", "/", "/", "/help", "/debates", "/debates?maps=all", "/debates?maps=all", "/settings"].sort());
    expect(hrefs.every((href) => !/level|expert/u.test(href))).toBe(true);
  });

  it("Language closes the menu and opens the site's language list under the button; Escape gives focus back to it", async () => {
    await mount(<TopBar />);
    await openMenu();
    await act(async () => items()[2]!.click());
    expect(menu()).toBeNull();
    await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
    const list = document.querySelector<HTMLElement>("[role=dialog]")!;
    expect(list).not.toBeNull();
    const search = list.querySelector<HTMLInputElement>("[role=combobox]")!;
    expect(document.activeElement).toBe(search);
    await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(document.activeElement).toBe(accountButton());
  });

  // Owner, 10 Dec 2026: the switch was too sudden for the eye, so the header's item eases the page across like every other switch.
  it("Light or dark eases the site into the other mode and keeps the choice", async () => {
    await mount(<TopBar />);
    const transition = vi.fn((update: () => void) => { update(); return { finished: Promise.resolve() }; });
    (document as Document & { startViewTransition?: unknown }).startViewTransition = transition;
    try {
      await openMenu();
      // ACCESS-13 (WCAG 2.5.3): its name says what a press does, after the words it shows.
      expect(items()[3]!.getAttribute("aria-label")).toBe(CHROME["chrome.lightOrDarkToDark"]);
      expect(items()[3]!.getAttribute("aria-label")!.startsWith(items()[3]!.textContent!)).toBe(true);
      await act(async () => items()[3]!.click());
      expect(document.documentElement.dataset.mode).toBe("chamber");
      expect(localStorage.getItem("debateai.mode")).toBe("chamber");
      expect(transition).toHaveBeenCalledTimes(1);
      expect(menu()).toBeNull();
      await openMenu();
      expect(items()[3]!.getAttribute("aria-label")).toBe(CHROME["chrome.lightOrDarkToLight"]);
      expect(items()[3]!.getAttribute("aria-label")!.startsWith(items()[3]!.textContent!)).toBe(true);
      await act(async () => items()[3]!.click());
      expect(document.documentElement.dataset.mode).toBe("terracotta");
    } finally {
      delete (document as Document & { startViewTransition?: unknown }).startViewTransition;
      localStorage.removeItem("debateai.mode");
    }
  });

  it("every language's Light or dark name starts with the words the item shows", () => {
    const dir = resolve(import.meta.dirname, "../../apps/ui/messages");
    for (const locale of ["en", "ro", "de", "ar", "ja", "zh"]) {
      const chrome = JSON.parse(readFileSync(resolve(dir, locale, "chrome.json"), "utf8")) as Record<string, string>;
      for (const key of ["chrome.lightOrDarkToDark", "chrome.lightOrDarkToLight"]) expect(chrome[key]!.startsWith(chrome["chrome.lightOrDark"]!), `${locale}:${key}`).toBe(true);
    }
  });
});

describe("W2L-8 (the wave-2 checks): a whole public page under the bar", () => {
  const debate = PublicDebateSchema.parse({
    public_ref: "22222222-2222-4222-8222-222222222222",
    author_pseudonym: "Stable Public Author",
    question: "Should public readers receive the complete answer surface?",
    published_at: "2026-08-24T00:00:00.000Z",
    answer: {
      terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate",
      summary_segments: [{ text: "The public summary remains readable." }], badges: ["Evidence checked"],
      residual_objections: ["A later primary source could change the result."], reversal_point: "A replicated contrary result.",
      as_of: "2026-08-24T00:00:00.000Z"
    }
  });
  // The redesign: the bar reads the session for itself (it is the layout's, above every page) and the public page reads its
  // own once for its body (public-f13 inside the page). Signed in, the bar shows the quota ring there as on every page (one
  // usage read); signed out there is no ring and no usage read.
  it.each([["IN", 1, 1], ["OUT", 0, 0]] as const)("signed %s: the page's one session read, the bar's own, %i email read, and %i usage read", async (session, emails, usage) => {
    server.session = session;
    const path = `/public/debate/${debate.public_ref}`;
    window.history.replaceState(null, "", path);
    setPathname(path);
    await mount(
      <>
        <TopBar />
        <PublicDebatePageClient debate={debate} locale="en" storyLocale="en" storyCatalog={messages("public")} publicCatalog={messages("public")}
          homeCatalog={{}} timeCatalog={messages("time")} debateChromeCatalog={messages("debateChrome")} v4Catalog={CATALOG} />
      </>
    );
    expect(server.pageReads).toBe(1);
    expect(server.sessionReads).toBe(1);
    expect(server.emailReads).toBe(emails);
    if (session === "IN") expect(accountButton()!.textContent).toBe("M");
    else expect(document.querySelector<HTMLAnchorElement>("header.topbar a.topLink[href^='/login']")!.getAttribute("href"))
      .toBe(`/login?next=${encodeURIComponent(path)}`);
    expect(document.querySelector("header.topbar button.quota") !== null).toBe(usage === 1);
    expect(server.usageReads).toBe(usage);
  });
});

describe("whose page it is, for what the tab keeps", () => {
  it("the bar's one read says it: a page with dig boxes reads the session no more, and is let go when another person takes the place", async () => {
    const { contractClient } = await import("@/lib/api");
    let who = "maria";
    const read = vi.spyOn(contractClient, "readSession").mockImplementation(async () => ({ asker_id: who }) as never);
    resetTabKept();
    resetDigKept();
    let gone = 0;
    const stop = onTabForgotten(() => { gone += 1; });
    try {
      await mount(<TopBar />);
      bringDigKeptBack();
      openDigKept("box|run|path");
      writeDigKept();
      await settle();
      expect(read).toHaveBeenCalledTimes(1);
      expect(window.sessionStorage.getItem(TAB_KEPT_ITEM)).toContain('"owner":"maria"');
      who = "ion";
      tabSessionChanged();
      await settle();
      expect(gone).toBe(1);
      expect(window.sessionStorage.getItem(TAB_KEPT_ITEM)).toBeNull();
    } finally {
      stop();
      read.mockRestore();
      resetTabKept();
      resetDigKept();
      window.sessionStorage.clear();
    }
  });
});

describe("ask-d6 A: signed out, and while the bar still checks", () => {
  it("signed out, Log in stands in the button's place, with the way back to this page as it is", async () => {
    server.session = "OUT";
    window.history.replaceState(null, "", "/debates?topic=nuclear");
    setPathname("/debates");
    await mount(<TopBar />);
    expect(accountButton()).toBeNull();
    const signIn = [...document.querySelectorAll<HTMLAnchorElement>("header.topbar a")].find((link) => link.textContent === CHROME["chrome.logIn"])!;
    // A plain bar link (owner, 28 Nov 2026: topLogIn draws it as a person mark on a phone, its words still its name).
    expect(signIn.className).toBe("topLink topLogIn");
    // The 5 Nov reading-level ruling: nothing is added to the way back; it is the page's address as it is.
    expect(signIn.getAttribute("href")).toBe(`/login?next=${encodeURIComponent("/debates?topic=nuclear")}`);
    // Nothing of the account or the quota is read for a stranger.
    expect(server.sessionReads).toBe(1);
    expect(server.emailReads).toBe(0);
    expect(server.usageReads).toBe(0);
  });

  it("the way back is only one sign-in may return to: another page's address goes to the ask page instead", async () => {
    server.session = "OUT";
    for (const [path, search, back] of [["/reset-password", "?token=one-time-code", "/debates"], ["/pricing", "", "/debates"], [MAP, "?dig=abc", `${MAP}?dig=abc`]] as const) {
      window.history.replaceState(null, "", `${path}${search}`);
      setPathname(path);
      await mount(<TopBar />);
      const signIn = [...document.querySelectorAll<HTMLAnchorElement>("header.topbar a")].find((link) => link.textContent === CHROME["chrome.logIn"])!;
      expect(signIn.getAttribute("href"), path).toBe(`/login?next=${encodeURIComponent(back)}`);
      expect(signIn.getAttribute("href")).not.toContain("one-time-code");
      await unmount();
    }
  });

  it("while the session is still checked, neither the button nor Log in shows, and nothing of the account is read", async () => {
    server.session = "IN";
    let answer: () => void = () => undefined;
    const { contractClient } = await import("@/lib/api");
    const read = vi.spyOn(contractClient, "readSession").mockImplementation(() => new Promise((done) => { answer = () => done({ session_id: "synthetic" } as never); }));
    try {
      const page = await mount(<TopBar />);
      expect(page.querySelector("nav.topNav")!.children).toHaveLength(0);
      expect(server.emailReads).toBe(0);
      expect(server.usageReads).toBe(0);
      // The answer comes: the ring's place and the account button arrive together.
      await act(async () => answer());
      await settle();
      expect(page.querySelector(".topQuota")).not.toBeNull();
      expect(accountButton()).not.toBeNull();
    } finally {
      read.mockRestore();
    }
  });
});

describe("ask-f5: one header row on every page", () => {
  it("the bar is the same one on /debates, every page under it and the others, and a V4 page draws no header of its own", async () => {
    for (const path of ["/debates", MAP, `${MAP}/report`, "/pricing"]) {
      setPathname(path);
      const page = await mount(<><TopBar /><V4Header catalog={CATALOG} /></>);
      expect(page.querySelectorAll("header"), path).toHaveLength(1);
      expect(page.querySelector("header.topbar"), path).not.toBeNull();
      await unmount();
    }
  });
});
