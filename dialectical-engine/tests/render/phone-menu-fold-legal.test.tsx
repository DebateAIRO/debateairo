// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EntersWithPage } from "../../apps/ui/components/EntersWithPage.js";
import { LegalNav } from "../../apps/ui/components/legal/LegalNav.js";
import { SECTION_AT_FIRST_SCRIPT } from "../../apps/ui/components/legal/SectionAtFirst.js";
import { endNavigationPending, useNavigationPending, watchLinkPresses } from "../../apps/ui/lib/navigationPending.js";

/*
 * On a phone the legal pages' menu is folded to the page a reader is on. The fold is a <details>, so a press opens it before
 * the page's script has loaded; it was a link to the page itself with a click handler, and a press that early loaded the page again.
 */
const LINKS = [
  { key: "notice", href: "/legal", text: "Company details", on: false },
  { key: "providers", href: "/providers", text: "Model providers", on: true },
  { key: "health", href: "/privacy/us-health-data", text: "US health data", on: false }
] as const;
const menu = <LegalNav label="Legal pages" head="Legal" links={LINKS} cookies="Cookies we store" />;
const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/50-legal.css"), "utf8");

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

describe("the legal pages' menu on a phone", () => {
  it("is sent folded in the server's page: a box with the current page's name beside the link to it, in the list's order", () => {
    const page = document.createElement("div");
    page.innerHTML = renderToStaticMarkup(menu);
    const items = [...page.querySelector(".menu")!.children];
    expect(items.map((item) => `${item.tagName} ${item.textContent}`)).toEqual([
      "A Company details", "DETAILS Model providers", "A Model providers", "A US health data", "A Cookies we store"
    ]);
    const box = page.querySelector("details")!;
    expect(box.hasAttribute("open")).toBe(false);
    expect(box.querySelector("summary")!.getAttribute("aria-current")).toBe("page");
    expect(page.querySelector("a.on")!.getAttribute("href")).toBe("/providers");
  });

  it("draws one of the two: the link on a wide screen, the box on a phone, and the list opens from the box alone", () => {
    const own = css.slice(css.indexOf(".legalNav .menu details{display:none}"));
    expect(own.startsWith(".legalNav .menu details{display:none}\n@media (max-width:759px){")).toBe(true);
    expect(own).toContain("  .legalNav .menu details{display:block}\n  .legalNav .menu a.on{display:none}\n");
    expect(own).toContain(".legalNav .menu:has(> details[open]) a:not(.on){display:flex}");
    expect(css).not.toContain("data-open");
  });

  it("keeps the box a reader opened when the script arrives, and folds it once the window is wide", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let change: (() => void) | undefined;
    const query = { matches: true, addEventListener: (_: string, listener: () => void) => { change = listener; }, removeEventListener: () => undefined };
    vi.stubGlobal("matchMedia", () => query);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(menu));
    const box = host.querySelector("details")!;
    box.open = true;
    await act(async () => root.render(menu));
    expect(box.open).toBe(true);
    query.matches = false;
    act(() => change!());
    expect(box.open).toBe(false);
    await act(async () => root.unmount());
  });
});

describe("the menu's \"Cookies we store\"", () => {
  it("takes focus when pressed, which Safari does not do by itself, so the card has the link to give focus back to", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(menu));
    const link = host.querySelector<HTMLAnchorElement>("a[data-cookie-preferences]")!;
    expect(document.activeElement).toBe(document.body);
    act(() => link.click());
    expect(document.activeElement).toBe(link);
    await act(async () => root.unmount());
  });
});

describe("the top bar's waiting sign", () => {
  it("does not turn for \"Cookies we store\", which opens a card and no page", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const Sign = () => <i data-pending={String(useNavigationPending())} />;
    const host = document.createElement("div");
    document.body.append(host);
    const stop = watchLinkPresses();
    const root = createRoot(host);
    await act(async () => root.render(<><Sign />{menu}</>));
    await act(async () => { host.querySelector<HTMLAnchorElement>("a[data-cookie-preferences]")!.click(); });
    expect(host.querySelector("i")!.dataset.pending).toBe("false");
    act(() => endNavigationPending());
    await act(async () => root.unmount());
    stop();
  });
});

describe("a legal page opened at one of its parts (components/legal/SectionAtFirst.tsx)", () => {
  /** Runs the script as the page does, at an address with this hash; what it brought into view, in order. */
  function open(hash: string, type = "navigate"): { shown: string[]; arrive: (id: string) => Promise<void>; load: () => void } {
    const shown: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { shown.push(this.id); };
    vi.stubGlobal("performance", { getEntriesByType: () => [{ type }] });
    window.history.replaceState(null, "", `/terms${hash}`);
    new Function(SECTION_AT_FIRST_SCRIPT)();
    return {
      shown,
      arrive: async (id) => { const part = document.createElement("section"); part.id = id; document.body.append(part); await Promise.resolve(); },
      load: () => { window.dispatchEvent(new Event("load")); }
    };
  }

  it("brings the part into view when it arrives, again while the rest arrives, and no more once the page has loaded", async () => {
    const page = open("#legal-section-12");
    await page.arrive("legal-section-11");
    expect(page.shown).toEqual([]);
    await page.arrive("legal-section-12");
    await page.arrive("legal-section-13");
    page.load();
    expect(page.shown).toEqual(["legal-section-12", "legal-section-12", "legal-section-12"]);
    await page.arrive("legal-section-14");
    expect(page.shown).toHaveLength(3);
  });

  it("keeps a reader who has gone on where they are when the browser makes its own move at the end of the document", async () => {
    const back: unknown[] = [];
    vi.stubGlobal("scrollTo", (to: unknown) => back.push(to));
    const page = open("#part");
    await page.arrive("part");
    window.dispatchEvent(new Event("wheel"));
    const part = document.querySelector<HTMLElement>("#part")!;
    part.style.scrollMarginTop = "24px";
    const at = (y: number, top: number): void => {
      vi.stubGlobal("scrollY", y);
      part.getBoundingClientRect = () => new DOMRect(0, top, 100, 100);
    };
    at(1700, -676);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    // The reader's own scrolling is left alone; the landing on the part's first line is undone, once.
    at(1760, -736);
    window.dispatchEvent(new Event("scroll"));
    expect(back).toEqual([]);
    at(1000, 24);
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));
    expect(back).toEqual([{ top: 1760, behavior: "instant" }]);
  });

  it("stops as soon as the reader moves", async () => {
    for (const move of ["wheel", "touchmove", "keydown", "mousedown"]) {
      const page = open("#part");
      window.dispatchEvent(new Event(move));
      await page.arrive("part");
      page.load();
      expect(page.shown, move).toEqual([]);
      document.body.replaceChildren();
    }
  });

  it("does nothing with no part, an unknown or broken one, and on a reload or Back", async () => {
    for (const [hash, type] of [["", "navigate"], ["#nothing-here", "navigate"], ["#%E0%A4%A", "navigate"], ["#part\"]<img>", "navigate"], ["#part", "reload"], ["#part", "back_forward"]] as const) {
      const page = open(hash, type);
      await page.arrive("part");
      page.load();
      expect(page.shown, `${hash} ${type}`).toEqual([]);
      document.body.replaceChildren();
    }
  });
});

describe("a card that rises with its page (components/EntersWithPage.tsx)", () => {
  it("rises in the server's page, and is drawn at once where the browser puts it in the place of something else", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const card = <EntersWithPage className="gt-msg">404</EntersWithPage>;
    expect(renderToStaticMarkup(card)).toBe('<div class="rise gt-msg">404</div>');
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(card));
    expect(host.innerHTML).toBe('<div class="gt-msg">404</div>');
    await act(async () => root.unmount());
  });
});
