// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ArgumentMap } from "../../apps/ui/components/landing/ArgumentMap";
import { mapCopy } from "../../apps/ui/components/landing/mapCopy";
import { catalogLocale, OFFERED_LOCALE_PREFERENCES } from "../../apps/ui/lib/i18n/locales";

let root: Root;
const host = document.createElement("div");
const fetchSpy = vi.fn();
const motion = new EventTarget();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchSpy.mockClear());
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { queueMicrotask(() => fn(0)); return 1; });
  vi.stubGlobal("matchMedia", () => motion);
  Object.defineProperty(Element.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(fetchSpy).not.toHaveBeenCalled();
});
function render(locale = "ro") {
  act(() => root.render(<ArgumentMap copy={mapCopy({}, locale)} locale={locale}/>));
}
function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).toBeTruthy();
  act(() => button!.click());
}
function adjust(value: string) {
  const input = host.querySelector<HTMLInputElement>("#rush-demand")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const selected = () => host.querySelector(".mapRoute[aria-pressed=true]")?.getAttribute("data-trust");
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const verdict = () => host.querySelector(".rushHour [role=status] p")?.textContent;

it("keeps the answer in place, plays only on request, pauses and stops at the last branch", () => {
  render();
  const answer = host.querySelector("#ansText")!.textContent;
  expect(answer).toContain("Începeți");
  advance(30000);
  expect(selected()).toBe("sure");
  click(".mapTour");
  advance(6000);
  expect(selected()).toBe("argued");
  click(".mapTour");
  advance(30000);
  expect(selected()).toBe("argued");
  click(".mapTour");
  advance(6000);
  expect(selected()).toBe("case");
  advance(6000);
  advance(30000);
  expect(selected()).toBe("failed");
  expect(host.querySelector(".mapTour")?.textContent).toContain("Reluați turul");
  click(".mapTour");
  expect(selected()).toBe("sure");
  click('.mapRoute[data-trust="case"]');
  advance(12000);
  expect(selected()).toBe("case");
  expect(host.querySelector("#ansText")!.textContent).toBe(answer);
});

it("stops automatic steps when the motion preference changes", () => {
  render("en-GB");
  click(".mapTour");
  act(() => { motion.dispatchEvent(new Event("change")); });
  advance(6000);
  expect(selected()).toBe("sure");
  expect(host.querySelector(".mapTour")?.textContent).toContain("Resume");
});

it("tests capacity, restores focus and keeps the visitor's inputs on return", async () => {
  render("en-US");
  expect(host.querySelector(".rushHour")).toBeNull();
  click('.mapRoute[data-trust="case"]');
  const launch = '.mapDetail[data-trust="case"] button';
  click(launch);
  await Promise.resolve();
  expect(document.activeElement?.id).toBe("rush-title");
  expect(host.querySelector(".rushCapacity")?.textContent).toContain("2,400 places/hour");
  adjust("2400");
  expect(verdict()).toContain("delayed");
  adjust("4000");
  expect(host.querySelector(".rushCapacity")?.textContent).toContain("Short by 1,600");
  expect(verdict()).toContain("more frequent");
  click(".rushLayout button:last-child");
  expect(host.querySelector(".rushCapacity")?.textContent).toContain("800 places to spare");
  expect(verdict()).toContain("Try bus lanes");
  adjust("4900");
  expect(verdict()).toContain("metro");
  click(".rushHour .mapFooter .replayGo");
  await Promise.resolve();
  expect(document.activeElement).toBe(host.querySelector(launch));
  expect(selected()).toBe("case");
  click(launch);
  expect(host.querySelector<HTMLInputElement>("#rush-demand")?.value).toBe("4900");
  click(".rushHour .mapFooter .replayText");
  expect(host.querySelector<HTMLInputElement>("#rush-demand")?.value).toBe("2000");
  expect(host.querySelector(".rushCapacity")?.textContent).toContain("400 places to spare");
});

it.each(OFFERED_LOCALE_PREFERENCES)("has four translated branches and a complete answer in $code", ({ code }) => {
  const catalog = Object.assign({}, ...["home", "v4"].map(name =>
    JSON.parse(readFileSync(`apps/ui/messages/${catalogLocale(code)}/${name}.json`, "utf8"))));
  const copy = mapCopy(catalog, code);
  expect(copy.answer.length).toBeGreaterThan(10);
  expect(copy.branches).toHaveLength(4);
  expect(JSON.stringify(copy)).not.toMatch(/"(home|v4)\./);
  expect(Boolean(copy.controls)).toBe(["ro", "en-US", "en-GB"].includes(code));
});
