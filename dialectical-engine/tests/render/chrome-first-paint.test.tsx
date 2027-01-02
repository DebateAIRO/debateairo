// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import newDebateEnglish from "../../apps/ui/messages/en/newDebate.json" with { type: "json" };

/*
 * The flicker check of 1 Jan 2027, the shared chrome: what every page draws is right at its first paint and does not move
 * afterwards. Pinned here:
 *  - a gated page's waiting line is ONE element from the session check to the end of the legal status read (each gate drew
 *    its own in turn: the spinner went, the line moved, and the second one, marked `data-no-quota`, took the quota ring
 *    out of the top bar for a moment), and it holds the window's height, so the one-line footer waits below the fold;
 *  - under the cookie notice the run bar's rules for the page's foot and the Help button do not apply (the bar is not
 *    drawn there and its room is 0: the footer and Help dropped behind the notice when the bar mounted);
 *  - a pressed link of the top bar draws its spinner without taking room;
 *  - the theme switch holds both marks and the stylesheet picks one, so a dark page never shows the moon first;
 *  - the top bar is in the page's first piece of HTML, and the server draws it signed in only with both session cookies;
 *  - whether support is offered is read by the server for the page and handed down, so the Help link, the help page and
 *    the contact page's card are in the server's page and in the first paint (asked by the browser only, each came in
 *    after the page was shown and moved it);
 *  - the full footer's Help item keeps its place, with no link, until it is known whether support is offered (put in once
 *    the answer came, it pushed the links after it sideways on every load);
 *  - a signed-out visitor is sent to the sign-in page at once while the waiting line stays (the "on its way" card, drawn at
 *    once, flashed between the two);
 *  - the layout's parts sit in a Fragment of their own inside the page's root element: React, waiting for a part whose data
 *    was still on its way, otherwise took the root element again at the wrong place, threw #418 and drew the document again;
 *  - on a first visit the one-line footer and the closed Help button are not drawn until the cookie notice, which lifts them,
 *    stands (drawn before it, they jumped up by its height);
 *  - the chosen theme is put back on <html> when React draws the document again (after a failed hydration it kept only
 *    the attributes React knows, and the page turned to the system's theme).
 */

const mocks = vi.hoisted(() => ({
  validateSession: vi.fn(),
  ageRequired: vi.fn(),
  client: { getLegalStatus: vi.fn(), acceptLegal: vi.fn(), logout: vi.fn() }
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/api.js")>()),
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: mocks.validateSession,
  contractClient: mocks.client
}));
vi.mock("@/lib/ageConfirmation", () => ({
  ageConfirmationRequired: mocks.ageRequired,
  ageConfirmationHref: () => "#age-confirmation"
}));

import { AuthGate } from "../../apps/ui/components/AuthGate.js";
import { LegalAcceptGate } from "../../apps/ui/components/billing/LegalAcceptGate.js";
import { AppShell } from "../../apps/ui/components/AppShell.js";
import { CookieConsent } from "../../apps/ui/components/consent/CookieConsent.js";
import { requestPreferences } from "../../apps/ui/lib/consent.js";
import { ModeKept } from "../../apps/ui/components/ModeKept.js";
import { renderToString } from "react-dom/server";
import { SiteFooter } from "../../apps/ui/components/SiteFooter.js";
import { HelpSupport } from "../../apps/ui/components/support/HelpSupport.js";
import { SupportOfferedFirst } from "../../apps/ui/components/support/SupportOfferedFirst.js";
import { WhenSupportOffered } from "../../apps/ui/components/support/WhenSupportOffered.js";
import { resetSupportOfferedForTests, SUPPORT_OFFERED_STORAGE_KEY } from "../../apps/ui/components/support/availability.js";

const ui = (path: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui", path), "utf8");
const OWED_TERMS = { must_accept: [{ kind: "TERMS", version: TERMS_OF_SERVICE.version, sha256: TERMS_OF_SERVICE.sha256 }] };
let root: Root | null = null;
let host: HTMLElement;

async function settle(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  }
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.validateSession.mockReset();
  mocks.ageRequired.mockReset().mockResolvedValue(false);
  for (const method of Object.values(mocks.client)) method.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("a gated page's waiting line", () => {
  it("is one element from the session check to the end of the legal status read, with its spinner, and marks no gate", async () => {
    let sessionAnswers: () => void = () => undefined;
    let statusAnswers: (status: unknown) => void = () => undefined;
    mocks.validateSession.mockReturnValue(new Promise<void>((done) => { sessionAnswers = done; }));
    mocks.client.getLegalStatus.mockReturnValue(new Promise((done) => { statusAnswers = done; }));
    await act(async () => root!.render(<AuthGate catalog={newDebateEnglish}>{() => <p>the page</p>}</AuthGate>));
    await settle();

    const first = host.querySelector(".main.slim");
    expect(first).not.toBeNull();
    expect(first!.classList.contains("gateWait")).toBe(true);
    expect(first!.querySelector('[role="status"] svg.spin')).not.toBeNull();
    expect(first!.textContent).toBe(newDebateEnglish["newDebate.checkingSession"]);
    // Nobody is known to be signed in yet: the legal status is not asked for.
    expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();

    await act(async () => { sessionAnswers(); });
    await settle();
    // The session is good and the status is being read: the very same element, unchanged.
    expect(mocks.client.getLegalStatus).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".main.slim")).toBe(first);
    expect(first!.querySelector('[role="status"] svg.spin')).not.toBeNull();
    // It is not the gate: the top bar keeps its quota ring (shell.css hides it while a page carries data-no-quota).
    expect(host.querySelector("[data-no-quota]")).toBeNull();

    await act(async () => { statusAnswers({ must_accept: [] }); });
    await settle();
    expect(host.textContent).toBe("the page");
  });

  it("a page's own waiting view stays the same element through both checks too", async () => {
    let sessionAnswers: () => void = () => undefined;
    mocks.validateSession.mockReturnValue(new Promise<void>((done) => { sessionAnswers = done; }));
    mocks.client.getLegalStatus.mockReturnValue(new Promise(() => undefined));
    await act(async () => root!.render(
      <AuthGate catalog={newDebateEnglish} checkingView={<p className="outline">outline</p>}>{() => <p>the page</p>}</AuthGate>
    ));
    await settle();
    const outline = host.querySelector(".outline");
    expect(outline).not.toBeNull();
    await act(async () => { sessionAnswers(); });
    await settle();
    expect(mocks.client.getLegalStatus).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".outline")).toBe(outline);
    // The site's own line is not drawn beside a page's view, and a page's view is not given the held height.
    expect(host.querySelector(".gateWait")).toBeNull();
  });

  it("the legal gate alone draws the same line while it reads, and only the accept screen is marked data-no-quota", async () => {
    let statusAnswers: (status: unknown) => void = () => undefined;
    mocks.client.getLegalStatus.mockReturnValue(new Promise((done) => { statusAnswers = done; }));
    await act(async () => root!.render(
      <LegalAcceptGate catalog={newDebateEnglish} client={mocks.client as never}><p>the page</p></LegalAcceptGate>
    ));
    await settle();
    expect(host.querySelector(".main.slim.gateWait [role='status'] svg.spin")).not.toBeNull();
    expect(host.querySelector("[data-no-quota]")).toBeNull();
    await act(async () => { statusAnswers(OWED_TERMS); });
    await settle();
    expect(host.querySelector('[data-screen="legal-gate"][data-no-quota]')).not.toBeNull();
  });

  it("holds the window's height, so the one-line footer waits below the fold", () => {
    expect(ui("app/design/base.css")).toContain(".main.gateWait{min-height:100vh;min-height:100dvh}");
  });
});

describe("the run bar under the cookie notice", () => {
  const css = ui("app/design/screens/96-run-dock.css");

  it("leaves the page's foot room and Help's place to the notice's own rules", () => {
    for (const rule of [
      ".appShell:has(> .runDock):not(:has(> .consentBar)){padding-bottom:var(--run-dock-room,0px)}",
      ".appShell:has(> .runDock):not(:has(> .consentBar)):has(.mp-sStackWide:not(:empty)){padding-bottom:calc(var(--run-dock-room,0px) + var(--v4-stack-room,0px) + 24px)}",
      ".appShell:has(> .runDock):not(:has(> .consentBar)):not(:has(.mp-sStackPhone)) .supportWidget.sw-dock{bottom:calc(24px + var(--run-dock-room,0px))}",
      ".appShell:has(> .runDock):not(:has(> .consentBar)):not(:has(.mp-sStackPhone)) .supportWidget .sw-panel{max-height:min(672px,calc(100vh - 112px - var(--run-dock-room,0px)))}",
      "@media (max-width:759px){.appShell:has(> .runDock):not(:has(> .consentBar)):not(:has(.mp-sStackPhone)) .supportWidget.sw-dock{bottom:calc(16px + var(--run-dock-room,0px))}}"
    ]) expect(css, rule).toContain(rule);
    // No rule of the bar gives the shell's foot room or Help's place without that condition.
    expect(css).not.toMatch(/\.appShell:has\(> \.runDock\)\{padding-bottom/u);
    expect(css).not.toMatch(/\.appShell:has\(> \.runDock\):not\(:has\(\.mp-sStackPhone\)\) \.supportWidget/u);
  });

  it("goes on waiting while the unanswered notice's own card is open, so the card's opening changes nothing at the window's foot", () => {
    expect(css).toContain(".appShell:has(> .consentBar) > .runDock{display:none}");
  });

  it("the notice's place and its measured room stay through its card, and go once it is answered", async () => {
    localStorage.clear();
    const room = (): string => document.documentElement.style.getPropertyValue("--consent-bar-room");
    await act(async () => root!.render(<CookieConsent />));
    const measured = room();
    expect(measured).not.toBe("");
    await act(async () => host.querySelector<HTMLButtonElement>(".consentBar .cc-barActs button.out")!.click());
    // The card is open and the notice is gone; a hidden mark of its class, a child of the shell as it was, keeps its place.
    expect(host.querySelector(".cc-bar")).toBeNull();
    expect(host.querySelector(":scope > .consentBar")?.hasAttribute("hidden")).toBe(true);
    expect(room()).toBe(measured);
    await act(async () => { requestPreferences(null); });
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(host.querySelector(".consentBar.cc-bar")).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>(".consentBar .cc-barActs button:not(.out)")!.click());
    expect(host.querySelector(".consentBar")).toBeNull();
    expect(room()).toBe("");
    localStorage.clear();
  });

  it("Help waits for the bar's first read, and a resting pointer does not open the band", () => {
    expect(css).toContain('.appShell:has(> [data-run-dock-reading]) .supportWidget.sw-dock[data-widget-state="collapsed"]{visibility:hidden}');
    // The mark is part of what the bar renders (so it is in the server's page), not an attribute set once the scripts run.
    expect(ui("components/v4/V4RunDock.tsx")).toContain('if (!anything) return reading ? <span hidden data-run-dock-reading="" /> : null;');
    expect(css).toContain("@media (hover:hover){.rdRun.pointed:hover .rdFull{opacity:1;transform:none;pointer-events:auto}}");
    expect(css).not.toContain(".rdRun:hover .rdFull");
    const dock = ui("components/v4/V4RunDock.tsx");
    // The bar's room is measured before the frame the bar is first painted in.
    expect(dock).toMatch(/useLayoutEffect\(\(\) => \{\s*const element = dock\.current;/u);
    // A reader at the foot of the page when the bar comes stays at the foot: read before the room is added, moved right after.
    expect(dock).toMatch(/const atFoot = window\.scrollY > 0 && [^;]*<= 1;\s*set\(\);\s*if \(atFoot && height\(\) > 0\) window\.scrollBy\(\{ top: height\(\), behavior: "instant" \}\);/u);
  });
});

describe("the top bar", () => {
  const shell = ui("app/design/shell.css");

  it("a pressed link draws its spinner without taking room", () => {
    expect(shell).toContain(".topNav .topLink > .busyMark{position:absolute;inset-inline-end:-5px;top:50%;margin:-8px 0 0}");
    expect(shell).toContain(".topSwitch .topLink > .busyMark{position:static;margin:0}");
    expect(shell).toContain(".topNav .btn > .busyMark{position:absolute;inset:0;justify-content:center}");
    // The Ask button's words keep their room and stay its name: drawn clear, never taken out.
    expect(shell).toContain(".topAskWords[data-waiting]{opacity:0}");
    const bar = ui("components/TopBar.tsx");
    // In the switch the spinner stands in the link's own mark.
    expect(bar).toContain("<PendingMark idle={icon} />");
  });

  it("the theme switch holds both marks and the stylesheet shows the one for the page's theme", () => {
    const toggle = ui("components/ModeToggle.tsx");
    expect(toggle).toContain('<I.sun className="ic modeSun" /><I.moon className="ic modeMoon" />');
    expect(shell).toContain(".modeToggle .modeSun{display:none}");
    expect(shell).toContain(':root[data-mode="chamber"] .modeToggle .modeSun{display:block}');
    expect(shell).toContain(':root[data-mode="chamber"] .modeToggle .modeMoon{display:none}');
    expect(shell).toMatch(/@media \(prefers-color-scheme: dark\)\{\s*:root:not\(\[data-mode="terracotta"\]\) \.modeToggle \.modeSun\{display:block\}\s*:root:not\(\[data-mode="terracotta"\]\) \.modeToggle \.modeMoon\{display:none\}\s*\}/u);
  });

  it("is in the page's first piece of HTML, drawn signed in only with both session cookies, and the theme is kept", () => {
    const layout = ui("app/layout.tsx");
    // No boundary around the bar: inside one it was sent after the page and moved in by a script.
    expect(layout).not.toContain("<Suspense");
    expect(layout).toContain("<TopBar sessionHint={session}");
    expect(layout).toContain('readSessionCookie(store) === null || sessionCookieValue(store.get(CSRF_COOKIE)?.value) === null ? "OUT" : "IN"');
    expect(layout).toContain("<ModeKept />");
  });
});

describe("the page's root element", () => {
  it("is the same markup as before, its parts its direct children", () => {
    expect(renderToString(<AppShell><header /><main /></AppShell>)).toBe('<div class="appShell page" data-app-root="1"><header></header><main></main></div>');
    expect(ui("app/layout.tsx")).toMatch(/<AppShell>[\s\S]*<\/AppShell>/u);
  });

  /**
   * Hydrates as Next does (its own copy of React, in a transition) with one part of the shell still on its way, as the
   * server's data brings it: a lazy node whose piece arrives a moment after React has met it.
   */
  const hydratedWithALatePart = async (shell: (parts: ReactNode) => ReactElement): Promise<{ errors: unknown[]; kept: boolean }> => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    const need = createRequire(resolve(import.meta.dirname, "../../apps/ui/package.json"));
    const { startTransition } = need("next/dist/compiled/react") as typeof import("react");
    const { hydrateRoot } = need("next/dist/compiled/react-dom/client") as typeof import("react-dom/client");
    const page = <main key="main">the page</main>;
    const piece = { status: "pending", value: page, waiting: [] as Array<() => void>, then(go: () => void) { this.waiting.push(go); } };
    const late = {
      $$typeof: Symbol.for("react.lazy"),
      _payload: piece,
      _init: (asked: typeof piece): ReactNode => {
        if (asked.status === "fulfilled") return asked.value;
        queueMicrotask(() => { asked.status = "fulfilled"; for (const go of asked.waiting) go(); });
        throw asked;
      }
    } as unknown as ReactNode;
    const parts = (main: ReactNode): ReactNode => [<a key="skip" href="#main">Skip</a>, main, <footer key="foot">foot</footer>];
    const place = document.createElement("div");
    document.body.append(place);
    place.innerHTML = renderToString(shell(parts(page)));
    const before = place.firstElementChild;
    const errors: unknown[] = [];
    let hydrated!: Root;
    startTransition(() => { hydrated = hydrateRoot(place, shell(parts(late)), { onRecoverableError: (error) => errors.push(error) }); });
    await new Promise((done) => setTimeout(done, 100));
    const kept = place.firstElementChild === before;
    hydrated.unmount();
    return { errors, kept };
  };

  it("is taken up whole by the browser when a part's data comes only after React has started", async () => {
    expect(await hydratedWithALatePart((parts) => <AppShell>{parts}</AppShell>)).toEqual({ errors: [], kept: true });
    // The same parts as the root element's own children: the fault of Next's copy of React that the Fragment is there for.
    // When this line fails, a newer Next has mended it and AppShell can be a plain element again.
    const plain = await hydratedWithALatePart((parts) => <div>{parts}</div>);
    expect(plain.errors.length).toBeGreaterThan(0);
  });

  it("waits for the end of the page before React takes it up, and no longer than a second", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    try {
      for (const end of [() => { document.dispatchEvent(new Event("DOMContentLoaded")); }, () => { vi.advanceTimersByTime(1_000); }]) {
        vi.resetModules();
        const { AppShell: Fresh } = await import("../../apps/ui/components/AppShell.js");
        const place = document.createElement("div");
        const mounted = createRoot(place);
        await act(async () => mounted.render(<Fresh><main>the page</main></Fresh>));
        expect(place.textContent).toBe("");
        await act(async () => { end(); });
        expect(place.textContent).toBe("the page");
        await act(async () => mounted.unmount());
      }
    } finally {
      reading.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("a first visit, before the cookie notice stands", () => {
  const html = document.documentElement;
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); localStorage.clear(); });
  afterEach(() => { localStorage.clear(); delete html.dataset.noticeDue; vi.useRealTimers(); });

  /** The layout's own inline script, put together from its source and run here. */
  const runInlineScript = (): void => {
    const source = ui("app/layout.tsx");
    const block = source.slice(source.indexOf("__html:"), source.indexOf("}}\n", source.indexOf("__html:")));
    const script = [...block.matchAll(/^\s*"((?:[^"\\]|\\.)*)"/gmu)].map((line) => line[1]).join("");
    expect(script).toContain("debateai.mode");
    (0, eval)(script);
  };

  it("is marked by the layout's inline script, and the notice takes the mark off when it stands", async () => {
    runInlineScript();
    expect(html.hasAttribute("data-notice-due")).toBe(true);
    await act(async () => root!.render(<CookieConsent />));
    expect(host.querySelector(".consentBar")).not.toBeNull();
    expect(html.hasAttribute("data-notice-due")).toBe(false);
  });

  it("does not wait for ever when the page's scripts never come, and is not marked when a record is stored", () => {
    // Counted from the end of the load: a slow phone's own notice may come later than 3 seconds from the start.
    runInlineScript();
    vi.advanceTimersByTime(5_000);
    expect(html.hasAttribute("data-notice-due")).toBe(true);
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(3_000);
    expect(html.hasAttribute("data-notice-due")).toBe(false);
    // A load that never ends does not hold it for ever either.
    runInlineScript();
    vi.advanceTimersByTime(15_000);
    expect(html.hasAttribute("data-notice-due")).toBe(false);
    localStorage.setItem("debateai.consent", "{}");
    runInlineScript();
    expect(html.hasAttribute("data-notice-due")).toBe(false);
  });

  it("draws neither the one-line footer nor the closed Help button meanwhile", () => {
    expect(ui("app/design/base.css")).toContain('html[data-notice-due] :is(.footl,.supportWidget[data-widget-state="collapsed"]){visibility:hidden}');
  });
});

describe("the chosen theme", () => {
  afterEach(() => {
    localStorage.removeItem("debateai.mode");
    delete document.documentElement.dataset.mode;
  });

  it("is put back on <html> from the stored choice when the document is drawn again without it", async () => {
    localStorage.setItem("debateai.mode", "chamber");
    delete document.documentElement.dataset.mode;
    await act(async () => root!.render(<ModeKept />));
    expect(document.documentElement.dataset.mode).toBe("chamber");
  });

  it("is left alone when nothing is stored, or something else is", async () => {
    await act(async () => root!.render(<ModeKept />));
    expect(document.documentElement.dataset.mode).toBeUndefined();
    localStorage.setItem("debateai.mode", "purple");
    await act(async () => root!.render(<><ModeKept key="again" /></>));
    expect(document.documentElement.dataset.mode).toBeUndefined();
  });
});

describe("the full footer's Help item", () => {
  beforeEach(() => { sessionStorage.clear(); resetSupportOfferedForTests(); });
  afterEach(() => { sessionStorage.clear(); resetSupportOfferedForTests(); });

  it("keeps its place with no link while the answer is not in, and is the link in the same place once support is offered", async () => {
    let answers: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => { answers = done; })));
    await act(async () => root!.render(<SiteFooter variant="full" />));
    await settle();
    const items = (): string[] => [...host.querySelectorAll(".fNav .fList:first-child > li")].map((item) => item.textContent ?? "");
    const before = items();
    const held = host.querySelector(".fList > li.fHeld");
    expect(held).not.toBeNull();
    expect(held!.getAttribute("aria-hidden")).toBe("true");
    // Nothing to press or reach before the answer: the words alone, and the stylesheet draws none of it.
    expect(held!.querySelector("a, button")).toBeNull();
    expect(host.querySelector('.siteFooterFull a[href="/help"]')).toBeNull();
    expect(ui("app/design/shell.css")).toContain(".fList > .fHeld{visibility:hidden}");

    await act(async () => { answers(new Response(JSON.stringify({ service: true }), { status: 200 })); });
    await settle();
    // The same list item, now the link: the items after it are where they were.
    expect(host.querySelector(".fList > li.fHeld")).toBeNull();
    expect(host.querySelector('.siteFooterFull a[href="/help"]')?.closest("li")).toBe(held);
    expect(items()).toEqual(before);
  });

  it("is taken out when support is not offered here", async () => {
    sessionStorage.setItem(SUPPORT_OFFERED_STORAGE_KEY, "false");
    await act(async () => root!.render(<SiteFooter variant="full" />));
    await settle();
    expect(host.querySelector(".fList > li.fHeld")).toBeNull();
    expect(host.querySelector('.siteFooterFull a[href="/help"]')).toBeNull();
  });
});

describe("a signed-out visitor at a gated page", () => {
  it("is sent on at once while the waiting line stays; the card comes only when the move takes a second", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      mocks.validateSession.mockRejectedValue(new Error("SESSION_REQUIRED"));
      await act(async () => root!.render(<AuthGate catalog={newDebateEnglish}>{() => <p>the page</p>}</AuthGate>));
      const line = host.querySelector(".main.slim.gateWait");
      await settle();
      expect(host.querySelector(".main.slim.gateWait")).toBe(line);
      expect(host.textContent).toBe(newDebateEnglish["newDebate.checkingSession"]);
      expect(mocks.client.getLegalStatus).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(1_000); });
      expect(host.textContent).toContain(newDebateEnglish["newDebate.redirectingToLogIn"]);
      expect(host.textContent).not.toContain("the page");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("whether support is offered, handed down by the server", () => {
  beforeEach(() => { sessionStorage.clear(); resetSupportOfferedForTests(); });
  afterEach(() => { sessionStorage.clear(); resetSupportOfferedForTests(); });

  const page = (answer: boolean | null) => <SupportOfferedFirst answer={answer}>
    <HelpSupport chat={<p data-the-chat="">the chat</p>} />
    <ul><WhenSupportOffered><li data-the-card="">the card</li></WhenSupportOffered></ul>
    <SiteFooter variant="full" />
  </SupportOfferedFirst>;

  it("is in the server's page: the help page's column, the contact card and the footer's link", () => {
    const offered = renderToString(page(true));
    expect(offered).toContain("data-the-chat");
    expect(offered).toContain("data-the-card");
    expect(offered).toContain('href="/help"');
    const closed = renderToString(page(false));
    expect(closed).not.toContain("data-the-chat");
    expect(closed).not.toContain("data-the-card");
    expect(closed).not.toContain('href="/help"');
    expect(closed).toContain("data-help-not-offered");
    // With no answer from the server the page is as it was: nothing offered yet, the footer's item held.
    const unknown = renderToString(page(null));
    expect(unknown).not.toContain("data-the-chat");
    expect(unknown).not.toContain('href="/help"');
    expect(unknown).toContain("fHeld");
  });

  it("stands in the browser's first render with no request of its own, and is kept for the tab", async () => {
    const fetched = vi.fn(() => new Promise<Response>(() => undefined));
    vi.stubGlobal("fetch", fetched);
    await act(async () => root!.render(page(true)));
    expect(host.querySelector("[data-the-chat]")).not.toBeNull();
    expect(host.querySelector("[data-the-card]")).not.toBeNull();
    const link = host.querySelector('.siteFooterFull a[href="/help"]');
    expect(link).not.toBeNull();
    await settle();
    // The same elements after the page's own effects: nothing is taken away and put back.
    expect(host.querySelector('.siteFooterFull a[href="/help"]')).toBe(link);
    expect(fetched).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SUPPORT_OFFERED_STORAGE_KEY)).toBe("true");
  });

  it("gives way to a tab that has learned support is not offered", async () => {
    sessionStorage.setItem(SUPPORT_OFFERED_STORAGE_KEY, "false");
    await act(async () => root!.render(page(true)));
    await settle();
    expect(host.querySelector("[data-the-chat]")).toBeNull();
    expect(host.querySelector('.siteFooterFull a[href="/help"]')).toBeNull();
    expect(host.querySelector("[data-help-not-offered]")).not.toBeNull();
  });

  it("is read by the root layout, which never fails or waits long for it", () => {
    const layout = ui("app/layout.tsx");
    expect(layout).toContain("<SupportOfferedFirst answer={await supportFirst}>");
    expect(layout).toContain("getGeoAvailability().then((availability) => availability.service, () => null)");
    expect(layout).toContain("Promise.race([read, late])");
    // The provider is a client file of its own: the store's module is read by server files too, and stays a plain one.
    expect(ui("components/support/SupportOfferedFirst.tsx").startsWith('"use client";')).toBe(true);
    expect(ui("components/support/availability.ts")).not.toContain('"use client"');
  });
});

describe("the help page's message box", () => {
  const assistant = ui("components/support/Assistant.tsx");
  it("is what a new turn keeps in view, above the run bar", () => {
    expect(assistant).toContain('kept.scrollIntoView({ block:"nearest",behavior:"instant" })');
    expect(assistant).not.toContain('end.scrollIntoView({ block:"end"');
    expect(ui("app/design/screens/96-run-dock.css")).toContain(".appShell:has(> .runDock) .hp-send{scroll-margin-bottom:calc(16px + var(--run-dock-room,0px))}");
  });
  it("is moved to, not cut to, when a topic fills it", () => {
    expect(assistant).toContain("inputRef.current.focus({ preventScroll: true });");
    expect(assistant).toContain('inputRef.current.scrollIntoView({ block:"center",behavior: still ? "auto" : "smooth" });');
  });
});
