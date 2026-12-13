// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LandingHero } from "../../apps/ui/components/landing/LandingHero";
import { startNav } from "../../apps/ui/components/landing/motion.mjs";
import en from "../../apps/ui/messages/en/billing.json" with { type: "json" };
import ro from "../../apps/ui/messages/ro/billing.json" with { type: "json" };
import { TWICE } from "../../apps/ui/components/landing/twice";

let root: Root;
const host = document.createElement("div");
const fetchSpy = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchSpy.mockClear());
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { queueMicrotask(() => fn(0)); return 1; });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 800, 600));
  Object.defineProperty(Element.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(fetchSpy).not.toHaveBeenCalled();
});
function render(locale = "en", billing = true) {
  act(() => root.render(<LandingHero locale={locale} catalog={locale === "ro" ? ro : en} plansHref={billing ? "#pricing" : undefined}/>));
}
async function press(text: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent?.includes(text));
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
function adjust(value: string) {
  const input = host.querySelector("input[type=range]")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const walk = () => host.querySelector<HTMLElement>("#replay-walk")!;
it("returns from the mobile dock to the selected round, then to the live walkthrough step", async () => {
  render("en");
  host.insertAdjacentHTML("afterbegin", '<header class="navBar"></header><nav class="landingDock"><a href="#example"><small></small></a></nav>');
  const demo = host.querySelector<HTMLAnchorElement>(".landingDock a")!;
  const stop = startNav(host);
  try {
    expect(demo.textContent).toBe("");
    await press("Bus lanes");
    expect(demo.textContent).toBe("2/3");
    await press("Reveal the verdict");
    expect(demo.textContent).toBe("3/3");
    await press("See how the debate");
    expect(demo.hash).toBe("#replay-walk");
    expect(demo.textContent).toBe("1/4");
    await press("First answer");
    expect(demo.textContent).toBe("2/4");
    await press("Play again");
    expect(demo.hash).toBe("#example");
    expect(demo.textContent).toBe("");
  } finally {
    stop();
    host.querySelector(".navBar")?.remove();
    host.querySelector(".landingDock")?.remove();
  }
});
it("challenges either side, carries the choice into the walkthrough and lets a visitor test train waits", async () => {
  render("en-GB");
  await press("Bus lanes");
  expect(host.textContent).toContain("waiting at the stop");
  await press("Switch sides");
  expect(host.textContent).toContain("losing time in traffic");
  await press("Reveal the verdict");
  await press("See how the debate");
  expect(walk().textContent).toContain("Your choice · Wait for M6");
  await press("First answer");
  await press("It depends");
  expect(walk().textContent).toContain("The missing number");
  expect(walk().querySelectorAll('a[href^="https://"]')).toHaveLength(3);
  expect(walk().textContent).toContain("≈ 50 min");
  adjust("5");
  expect(walk().textContent).toContain("≈ 20 min");
  await press("Compare");
  expect(walk().textContent).toContain("≈ 20 min");
  expect(walk().querySelector("a.replayGo")?.getAttribute("href")).toBe("/sign-up?next=%2Fdebates");
  expect(walk().querySelector('a[href="#pricing"]')).toBeTruthy();
  await press("Play again");
  expect(walk().hidden).toBe(true);
  expect(host.textContent).toContain("Pick a side");
});
it("keeps the Romanian recorded answers verbatim, tests the 75% threshold and resets when switching example", async () => {
  render("ro");
  await press("Vedeți răspunsul");
  await press("Vedeți cum a decurs");
  await press("Bilete");
  await press("Răspuns");
  await press("Costul încasării");
  expect(walk().querySelector("blockquote")?.getAttribute("cite")).toBe(TWICE.paid.source.href);
  expect(walk().textContent).toContain("Corect.");
  expect(walk().textContent).toContain("Peste bugetul");
  adjust("75");
  expect(walk().textContent).toContain("În limita bugetului");
  await press("Comparați");
  for (const key of ["billing.twice.free.answer", "billing.twice.paid.answer", "billing.twice.paid.point"] as const) {
    expect([...walk().querySelectorAll("[data-ai-generated]")].some(el => el.textContent === ro[key])).toBe(true);
  }
  await press("Aeroport");
  await press("Surse");
  expect(walk().textContent).toContain("≈ 50 min");
  expect(walk().textContent).not.toContain("Costul încasării");
});
it("keeps the exercise available without advertising paid plans when billing is off", async () => {
  render("en", false);
  await press("See the answer");
  await press("See how the debate");
  await press("Verdict");
  expect(walk().textContent).not.toMatch(/Free ·|Plus|Real debates|private research/);
  expect(walk().querySelector('a[href="#pricing"]')).toBeNull();
});
it("keeps the translated pitch, signup and complete map outside the two walkthrough languages", () => {
  render("fr");
  expect(host.querySelector(".replayGame")).toBeNull();
  expect(host.querySelector("#map")).toBeTruthy();
  expect(host.querySelector("#cta")).toBeTruthy();
});
