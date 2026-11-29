import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type HomePageModule = {
  default: (props: { searchParams: Promise<{ tab?: string }> }) => Promise<unknown>;
};

type StaticRendererModule = {
  renderToStaticMarkup: (node: unknown) => string;
};

type JSDOMModule = {
  JSDOM: new (html: string) => { window: { document: Document } };
};

const serverMocks = vi.hoisted(() => ({
  // pin updated 2026-09-02: readSessionCookie enforces the 43-char base64url grammar
  // (L3-F5), so the fixture carries a lawful opaque token instead of a label.
  sessionCookie: "pda-s03-render-test-token-00000000000000000" as string | null,
  readPublicDebates: vi.fn(async () => ({ items: [], total: 0 })),
  listDebatesPageServer: vi.fn(async () => ({ summaries: [], shown: 0, total: 0 }))
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: () => ({ readPublicDebates: serverMocks.readPublicDebates }),
  listDebatesPageServer: serverMocks.listDebatesPageServer
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "__Host-debateai-session" && serverMocks.sessionCookie !== null
        ? { value: serverMocks.sessionCookie }
        : undefined
  }),
  headers: async () => new Headers({ "user-agent": "pda-s03-render-test" })
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../render/stubs/next-navigation.js")>()),
  useRouter: () => ({ push: vi.fn() })
}));

vi.mock("@/lib/i18n/server", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  return {
    loadNamespace: async (_locale: string, namespace: string) => JSON.parse(
      readFileSync(resolve(process.cwd(), "apps/ui/messages/en", `${namespace}.json`), "utf8")
    )
  };
});

vi.mock("@/lib/i18n/I18nProvider", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const catalog = JSON.parse(
    readFileSync(resolve(process.cwd(), "apps/ui/messages/en/chrome.json"), "utf8")
  );
  return {
    I18nProvider: ({ children }: { children: unknown }) => children,
    useChromeI18n: () => ({ locale: "en", catalog })
  };
});

const expectedTabs = [
  { label: "Your debates", href: "/?tab=yours" },
  { label: "Public debates", href: "/?tab=public" }
] as const;

// The stylesheets the layout loads since the redesign (app/layout.tsx): the design's tokens and app.css, the app's glue, and
// the library's own screen CSS (build/app/screens/20-lists-report.js).
const globalStyles = ["tokens.css", "app.css", "base.css", "shell.css", "screens/20-lists-report.css"]
  .map((name) => readFileSync(resolve(process.cwd(), "apps/ui/app/design", name), "utf8")).join("\n");

function accessibleName(element: Element, document: Document): string {
  const labelledBy = element.getAttribute("aria-labelledby")?.trim();
  if (labelledBy) {
    return labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return (element.getAttribute("aria-label") ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
}

function knownConcealmentBarrier(element: Element): string | null {
  // JSDOM does not compute an accessibility tree. This is intentionally an
  // enumerated blacklist of standard self/ancestor concealment mechanisms,
  // not a claim that every way of making a control unreachable is modeled.
  for (let current: Element | null = element; current !== null; current = current.parentElement) {
    if (current.hasAttribute("hidden")) return "hidden";
    if (current.getAttribute("aria-hidden") === "true") return 'aria-hidden="true"';
    if (current.hasAttribute("inert")) return "inert";

    const style = current.ownerDocument.defaultView?.getComputedStyle(current);
    if (style?.display === "none") return "display:none";
    if (style?.visibility === "hidden" || style?.visibility === "collapse") return `visibility:${style.visibility}`;
    if (style?.contentVisibility === "hidden") return "content-visibility:hidden";
  }
  return null;
}

async function renderHomePage(
  selected: "yours" | "public",
  sessionCookie: string | null = "pda-s03-render-test-token-00000000000000000"
): Promise<Document> {
  serverMocks.sessionCookie = sessionCookie;
  const [{ default: HomePage }, { renderToStaticMarkup }, { JSDOM }] = await Promise.all([
    vi.importActual<HomePageModule>("../../apps/ui/app/page.js"),
    vi.importActual<StaticRendererModule>("react-dom/server"),
    vi.importActual<JSDOMModule>("jsdom")
  ]);
  const page = await HomePage({ searchParams: Promise.resolve({ tab: selected }) });
  return new JSDOM(renderToStaticMarkup(page)).window.document;
}

function applyGlobalStyles(document: Document): void {
  const style = document.createElement("style");
  style.textContent = globalStyles;
  document.head.append(style);
}

/**
 * The declared value of `property` on `element` from the stylesheets' plain rules, the later rule winning (the design's
 * rules for one part come base first, then its states). jsdom resolves no var(), so the computed colours of the design's
 * tokens would all read as unset; the declarations are what the browser cascades.
 */
function declared(element: Element, property: string): string {
  let value = "";
  for (const sheet of [...element.ownerDocument.styleSheets]) {
    for (const rule of [...sheet.cssRules]) {
      const style = (rule as CSSStyleRule).style;
      if ((rule as CSSStyleRule).selectorText === undefined || style === undefined) continue;
      let matches = false;
      try { matches = element.matches((rule as CSSStyleRule).selectorText); } catch { matches = false; }
      const next = style.getPropertyValue(property);
      if (matches && next !== "") value = next;
    }
  }
  return value;
}

describe("public debate navigation keyboard accessibility", () => {
  beforeEach(() => {
    serverMocks.sessionCookie = "pda-s03-render-test-token-00000000000000000";
    serverMocks.readPublicDebates.mockClear();
    serverMocks.listDebatesPageServer.mockClear();
  });

  it.each(["yours", "public"] as const)("renders enabled native links and current-page state for tab=%s", async (selected) => {
    // PROPERTY: the real HomePage render produces both named modes as enabled
    // navigation links with exact destinations and only the requested link
    // marked as the current page, without borrowing ARIA tab semantics, and
    // clears the enumerated `knownConcealmentBarrier` check -- this is a
    // blacklist, not proof the controls are exposed to a real user or
    // assistive technology; browser and assistive-technology exposure remain out of scope.
    const document = await renderHomePage(selected);
    // The redesign (20-lists-report.js, Library): the design's two tabs, named "Debate library", then the count.
    const navigation = document.querySelector('.lb-bar .tabs[aria-label="Debate library"]');
    expect(navigation).not.toBeNull();
    expect(navigation!.getAttribute("role"), "navigation must not claim tablist semantics").not.toBe("tablist");

    const links = [...navigation!.querySelectorAll("a")];
    expect(links).toHaveLength(2);
    expect(document.querySelector(".lb-bar [data-library-count]")?.textContent?.trim(), "rendered row count").toBe("0 total");

    for (const expected of expectedTabs) {
      const matches = links.filter((link) => link.textContent?.trim() === expected.label);
      expect(matches, `${expected.label} rendered link count`).toHaveLength(1);
      const link = matches[0]!;
      expect(link.tagName, `${expected.label} native element`).toBe("A");
      expect(accessibleName(link, document), `${expected.label} accessible name`).toBe(expected.label);
      expect(link.getAttribute("href"), `${expected.label} real destination`).toBe(expected.href);
      expect((link as HTMLAnchorElement).tabIndex, `${expected.label} keyboard tab order`).toBe(0);
      expect(link.hasAttribute("disabled"), `${expected.label} native disabled state`).toBe(false);
      expect(link.getAttribute("aria-disabled"), `${expected.label} ARIA disabled state`).not.toBe("true");
      expect(link.getAttribute("role"), `${expected.label} must not claim tab semantics`).not.toBe("tab");
      expect(link.hasAttribute("aria-selected"), `${expected.label} must not expose tab selection`).toBe(false);
      expect(knownConcealmentBarrier(link), `${expected.label} known concealment barrier`).toBeNull();
      expect(link.getAttribute("aria-current"), `${expected.label} current-page state`).toBe(
        expected.href.endsWith(selected) ? "page" : null
      );
    }
  });

  it("renders the anonymous landing without library controls and keeps its mode control keyboard-reachable", async () => {
    // PROPERTY: anonymous `/` removes the library navigation and hint, renders
    // the exact landing hero, and exposes the mode button to keyboard users.
    const document = await renderHomePage("yours", null);
    const hero = document.querySelector('[data-landing-section="hero"]');
    const toggle = document.querySelector('[data-landing-section="chrome"] [data-mode-toggle]');

    expect(document.querySelector('.lb-bar .tabs[aria-label="Debate library"]') === null).toBe(true);
    expect(document.querySelector(".tabEmptyHint") === null).toBe(true);
    // The landing's hero is the landing's (its words: t9-landing.test.tsx); here it only has to be the landing, not the library.
    expect(hero?.textContent?.trim()).not.toBe("");
    expect(toggle?.tagName, "mode control native element").toBe("BUTTON");
    expect((toggle as HTMLButtonElement | null)?.tabIndex, "mode control keyboard tab order").toBe(0);
    expect(toggle?.hasAttribute("disabled"), "mode control native disabled state").toBe(false);
    expect(toggle?.getAttribute("aria-disabled"), "mode control ARIA disabled state").not.toBe("true");
    expect(accessibleName(toggle!, document), "mode control accessible name").toMatch(
      /Switch to (dark|light) mode/
    );
    expect(knownConcealmentBarrier(toggle!), "mode control known concealment barrier").toBeNull();
  });

  it.each(["yours", "public"] as const)(
    "computes a grouped control treatment and a non-colour-only current state for tab=%s",
    async (selected) => {
      // PROPERTY: the real HomePage markup plus the real global stylesheet makes
      // both links read as one control group and distinguishes aria-current=page
      // through background, foreground, and shadow rather than colour alone.
      const document = await renderHomePage(selected);
      applyGlobalStyles(document);

      const navigation = document.querySelector<HTMLElement>('.lb-bar .tabs[aria-label="Debate library"]');
      const bar = document.querySelector<HTMLElement>(".lb-bar");
      const active = navigation?.querySelector<HTMLElement>('a[aria-current="page"]');
      const inactive = [...(navigation?.querySelectorAll<HTMLElement>("a") ?? [])].find(
        (link) => link !== active
      );
      const count = bar?.querySelector<HTMLElement>("[data-library-count]");

      expect(navigation, "debate navigation").not.toBeNull();
      expect(active, "current link").not.toBeNull();
      expect(inactive, "inactive link").not.toBeUndefined();
      expect(count, "debate count").not.toBeNull();

      const view = document.defaultView!;
      const navigationStyle = view.getComputedStyle(navigation!);
      const barStyle = view.getComputedStyle(bar!);
      const activeStyle = view.getComputedStyle(active!);
      const inactiveStyle = view.getComputedStyle(inactive!);

      // The design's tabs (app.css .tabs, .tab, .tab.on): one pill holding both links, the count at the bar's far end.
      expect.soft(navigationStyle.display, "tabs stay grouped").toBe("inline-flex");
      expect.soft(navigationStyle.gap, "group spacing").not.toBe("");
      expect.soft(navigationStyle.backgroundColor, "one shared ground").not.toBe("");
      expect.soft(barStyle.justifyContent, "count remains at the far edge").toBe("space-between");
      expect.soft(count!.previousElementSibling, "the count follows the tabs").toBe(navigation);
      // The current tab is told apart by its background, foreground and shadow checked below (and its weight), never
      // by colour alone.
      expect.soft(activeStyle.fontWeight, "current link weight").not.toBe(inactiveStyle.fontWeight);
      expect.soft(inactiveStyle.padding, "inactive link control padding").not.toBe("0");
      expect.soft(inactiveStyle.borderRadius, "inactive link control shape").not.toBe("");
      expect.soft(declared(active!, "background"), "current-state background").not.toBe(declared(inactive!, "background"));
      expect.soft(declared(active!, "color"), "current-state foreground").not.toBe(declared(inactive!, "color"));
      expect.soft(declared(active!, "box-shadow"), "current-state non-colour channel").not.toBe(declared(inactive!, "box-shadow"));
      expect.soft(declared(active!, "box-shadow"), "current-state shadow exists").not.toBe("");
      expect.soft(declared(active!, "box-shadow"), "current-state shadow is enabled").not.toBe("none");
    }
  );
});
