// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startHero, startPlanSizes, startSmooth } from "../../apps/ui/components/landing/motion.mjs";

/*
 * Two things the landing's motion met late and handled wrongly (the flicker check of 1 Jan 2027).
 *
 *  - The headline. The page shows it by itself 2.5s after the first paint, for a browser the script never reaches
 *    (landing.css, .de.boot). On a slow phone the script starts after that: it hid the headline again and revealed it
 *    letter by letter, so it showed, vanished and came back. A headline already on the screen stays there.
 *  - The plan sizes. Coming back to the page, the browser sets the radios as the person left them, after the script has
 *    run and with no change event: the radio said Max under a page showing Pro, and a press on Max did nothing.
 *  - Smooth scrolling. It was on from the page's first paint, so a page opened at one of its parts (the place form comes
 *    back to "/?country=…#pricing") painted its top and then ran down the whole page to the plans. It starts with the load's end.
 */
const animate = vi.fn(() => ({ cancel: () => undefined, finished: Promise.resolve() }));
let sheet: HTMLStyleElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Object.defineProperty(Element.prototype, "animate", { value: animate, configurable: true });
  animate.mockClear();
  sheet = document.head.appendChild(document.createElement("style"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "animate");
  sheet.remove();
  document.body.replaceChildren();
});

function landing(): HTMLElement {
  document.body.innerHTML = '<div class="de boot" data-de-root><section class="hero"><h1 id="headline"><span class="hv">'
    + '<span class="w"><span class="c">M</span><span class="c">a</span></span></span><span class="shine gone"><span class="sb"><span class="sCopy"></span></span></span></h1>'
    + '<div id="map"></div></section></div>';
  return document.querySelector<HTMLElement>("[data-de-root]")!;
}
const letters = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".c")];
const letterPlays = (root: HTMLElement): number => animate.mock.instances.filter((on) => letters(root).includes(on as unknown as HTMLElement)).length;

describe("the landing's headline when the script starts late", () => {
  it("in time: the letters wait hidden and are revealed one by one", async () => {
    sheet.textContent = ".de.boot .hv .c{opacity:0}.de .pre .c{opacity:0}";
    const root = landing(), hv = root.querySelector(".hv")!;
    const stop = startHero(root);
    expect(root.classList.contains("boot")).toBe(false);
    expect(hv.classList.contains("pre")).toBe(true);
    expect(getComputedStyle(letters(root)[0]!).opacity).toBe("0");
    await vi.advanceTimersByTimeAsync(900);
    expect(hv.classList.contains("pre")).toBe(false);
    expect(letterPlays(root)).toBe(4);
    stop();
  });

  it("late, with the headline already shown: it is never hidden again and no letter is replayed", async () => {
    // The page's own 2.5s rule has fired: the letters are on the screen although the page still says boot.
    sheet.textContent = ".de .pre .c{opacity:0}";
    const root = landing(), hv = root.querySelector(".hv")!;
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(hv.className));
    watch.observe(hv, { attributes: true, attributeFilter: ["class"] });
    const stop = startHero(root);
    expect(root.classList.contains("boot")).toBe(false);
    expect(hv.classList.contains("pre")).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    watch.disconnect();
    expect(seen.filter((name) => name.includes("pre"))).toEqual([]);
    expect(getComputedStyle(letters(root)[0]!).opacity).not.toBe("0");
    expect(letterPlays(root)).toBe(0);
    stop();
  });
});

describe("the page's smooth scrolling", () => {
  const LANDING_CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/landing.css"), "utf8");
  const loading = (state: DocumentReadyState): void => { Object.defineProperty(document, "readyState", { value: state, configurable: true }); };
  afterEach(() => { Reflect.deleteProperty(document, "readyState"); });

  it("is the sheet's only for a page the script has marked, and never for a reader who asked for less motion", () => {
    expect(LANDING_CSS).toContain("\nhtml:has(.de.scrolls){scroll-behavior:smooth}\n");
    expect(LANDING_CSS).not.toContain("html:has(.de){scroll-behavior:smooth}");
    // As strong a rule as the one it undoes: html:has(.de) alone lost to it, and the page scrolled smoothly for everybody.
    expect(LANDING_CSS).toContain("@media (prefers-reduced-motion: reduce){html:has(.de.scrolls){scroll-behavior:auto}}");
  });

  it("is not on while the page loads, so the browser goes to the address's part at once; it is on after the load", async () => {
    loading("loading");
    const root = landing();
    const stop = startSmooth(root);
    expect(root.classList.contains("scrolls")).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(root.classList.contains("scrolls")).toBe(false);
    window.dispatchEvent(new Event("load"));
    expect(root.classList.contains("scrolls")).toBe(false);
    await vi.advanceTimersByTimeAsync(50);
    expect(root.classList.contains("scrolls")).toBe(true);
    stop();
    expect(root.classList.contains("scrolls")).toBe(false);
  });

  it("is on at once on a page that had loaded before the script started, and a stopped part never turns it on", async () => {
    loading("complete");
    const root = landing();
    const stop = startSmooth(root);
    expect(root.classList.contains("scrolls")).toBe(true);
    stop();
    loading("interactive");
    const again = landing();
    const stopAgain = startSmooth(again);
    window.dispatchEvent(new Event("load"));
    stopAgain();
    await vi.advanceTimersByTimeAsync(200);
    expect(again.classList.contains("scrolls")).toBe(false);
  });
});

function plans(): HTMLElement {
  document.body.innerHTML = '<div data-plans-root><section class="plans" data-plan="pro"><div class="tiles">'
    + ["plus", "pro", "max"].map((size) => `<label class="tile tile-${size}"><input class="tileIn" type="radio" name="plan" value="${size}"${size === "pro" ? " checked" : ""}></label>`).join("")
    + "</div></section></div>";
  return document.querySelector<HTMLElement>("[data-plans-root]")!;
}
const radio = (root: HTMLElement, size: string): HTMLInputElement => root.querySelector<HTMLInputElement>(`.tileIn[value="${size}"]`)!;
const shown = (root: HTMLElement): string | undefined => root.querySelector<HTMLElement>(".plans")!.dataset.plan;
const checked = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLInputElement>(".tileIn")].filter((one) => one.checked).map((one) => one.value);

describe("the plan sizes after the browser put the radios back", () => {
  it("the radios follow the page again when the page is shown, so every press picks", () => {
    const root = plans();
    const stop = startPlanSizes(root);
    // The browser's own restoring: the radio is set, and nothing is told.
    radio(root, "max").checked = true;
    expect(checked(root)).toEqual(["max"]);
    expect(shown(root)).toBe("pro");
    window.dispatchEvent(new Event("pageshow"));
    expect(checked(root)).toEqual(["pro"]);
    expect(shown(root)).toBe("pro");
    radio(root, "max").click();
    expect(shown(root)).toBe("max");
    expect(checked(root)).toEqual(["max"]);
    stop();
  });

  it("a radio that was set after that still answers its press, although it fires no change", () => {
    const root = plans();
    const stop = startPlanSizes(root);
    window.dispatchEvent(new Event("pageshow"));
    radio(root, "max").checked = true;
    let changes = 0;
    radio(root, "max").addEventListener("change", () => { changes += 1; });
    radio(root, "max").click();
    expect(changes).toBe(0);
    expect(shown(root)).toBe("max");
    stop();
  });

  it("a plain pick is taken once", () => {
    const root = plans();
    const stop = startPlanSizes(root);
    const section = root.querySelector<HTMLElement>(".plans")!;
    const sets: string[] = [];
    const watch = new MutationObserver((records) => records.forEach(() => sets.push(section.dataset.plan ?? "")));
    watch.observe(section, { attributes: true, attributeFilter: ["data-plan"] });
    radio(root, "plus").click();
    expect(shown(root)).toBe("plus");
    expect(watch.takeRecords()).toHaveLength(1);
    watch.disconnect();
    stop();
    // stopped: the page no longer follows
    radio(root, "pro").click();
    expect(shown(root)).toBe("plus");
  });
});
