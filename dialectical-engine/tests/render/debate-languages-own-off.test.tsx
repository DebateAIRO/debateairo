// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DebateLanguages } from "../../apps/ui/components/DebateLanguages.js";
import catalog from "../../apps/ui/messages/en/home.json";

/*
 * The Debates library's languages, V's word of 30 Dec 2026: the reader's own language is on at first and can be taken off like
 * any other, so a reader can look at one language that is not theirs, or take every language off and choose again. Its chip
 * stays first in the row, so one press puts it back.
 */

const router = vi.hoisted(() => ({ refreshed: 0 }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() { router.refreshed += 1; } }) }));

const counts = [{ code: "en", total: 5 }, { code: "ro", total: 2 }, { code: "de", total: 1 }];
const COOKIE = "debateai.debateLanguages";

let host: HTMLDivElement;
let root: Root;
const written: string[] = [];
const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  router.refreshed = 0;
  written.length = 0;
  Object.defineProperty(document, "cookie", { configurable: true, get: () => "", set: (value: string) => { written.push(value); } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  Object.defineProperty(document, "cookie", cookie);
  vi.unstubAllGlobals();
});

const draw = (ownOn: boolean, added: readonly string[]) => act(async () => root.render(
  <DebateLanguages own="en" ownOn={ownOn} added={added} counts={counts} catalog={catalog} locale="en" />));
const chip = (code: string) => host.querySelector<HTMLButtonElement>(`.lfChips button[data-language="${code}"]`)!;
const press = (code: string) => act(async () => chip(code).click());

describe("the reader's own language in the row of languages", () => {
  it("is a button, on at first, that says a press stops showing its debates", async () => {
    await draw(true, []);
    const own = chip("en");
    expect(own.tagName).toBe("BUTTON");
    expect(own.getAttribute("aria-pressed")).toBe("true");
    expect(own.hasAttribute("data-on")).toBe(true);
    expect(own.getAttribute("aria-label")).toBe("English, 5 public debates. Stop showing the debates asked in English");
    expect(own.querySelector(".lfX")).not.toBeNull();
    // It is the row's first chip, before any the reader can add.
    expect(host.querySelector(".lfChips > li")!.contains(own)).toBe(true);
    expect(host.textContent).not.toContain("always shown");
  });

  it("is taken off by a press, stays first in the row, and a second press puts it back", async () => {
    await draw(true, []);
    await press("en");
    expect(written.at(-1)).toBe(`${COOKIE}=-en; Path=/; SameSite=Lax; Max-Age=31536000`);
    expect(router.refreshed).toBe(1);
    const off = chip("en");
    expect(off.getAttribute("aria-pressed")).toBe("false");
    expect(off.hasAttribute("data-on")).toBe(false);
    expect(off.getAttribute("aria-label")).toBe("English, 5 public debates. Show the debates asked in English");
    expect(off.querySelector(".lfX")).toBeNull();
    expect(host.querySelector(".lfChips > li")!.contains(off)).toBe(true);
    // No language is on now: none of the row's chips is pressed.
    expect(host.querySelectorAll('.lfChips button[aria-pressed="true"]')).toHaveLength(0);

    await press("en");
    expect(written.at(-1)).toBe(`${COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`);
    expect(chip("en").getAttribute("aria-pressed")).toBe("true");
    expect(router.refreshed).toBe(2);
  });

  it("can be off while another language is on, and is never offered a second time among the languages to add", async () => {
    await draw(true, ["de"]);
    await press("en");
    expect(written.at(-1)).toBe(`${COOKIE}=-en.de; Path=/; SameSite=Lax; Max-Age=31536000`);
    expect([...host.querySelectorAll('.lfChips button[aria-pressed="true"]')].map((one) => one.getAttribute("data-language"))).toEqual(["de"]);
    expect(host.querySelectorAll('.lfChips button[data-language="en"]')).toHaveLength(1);

    // Adding and taking off other languages keeps the reader's own off.
    await press("ro");
    expect(written.at(-1)).toBe(`${COOKIE}=-en.de.ro; Path=/; SameSite=Lax; Max-Age=31536000`);
    await press("de");
    expect(written.at(-1)).toBe(`${COOKIE}=-en.ro; Path=/; SameSite=Lax; Max-Age=31536000`);
    await press("ro");
    expect(written.at(-1)).toBe(`${COOKIE}=-en; Path=/; SameSite=Lax; Max-Age=31536000`);
  });

  it("is drawn off when the server says so, and follows the server when the page is drawn again", async () => {
    await draw(false, ["ro"]);
    expect(chip("en").getAttribute("aria-pressed")).toBe("false");
    expect(chip("ro").getAttribute("aria-pressed")).toBe("true");
    await draw(true, ["ro"]);
    expect(chip("en").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("the words for a list with no language on", () => {
  const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
  const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  it("are written in every language of the site, and no language still says the reader's own is always shown", () => {
    expect(locales).toHaveLength(35);
    const said = new Set<string>();
    for (const locale of locales) {
      const home = JSON.parse(readFileSync(resolve(messages, locale, "home.json"), "utf8")) as Record<string, string>;
      const none = home["home.languages.none"];
      expect(none, locale).toBeTypeOf("string");
      expect(none!.trim().length, locale).toBeGreaterThan(10);
      expect(none, locale).not.toMatch(/[{}]/u);
      expect(home, locale).not.toHaveProperty("home.languages.yours");
      said.add(none!);
    }
    expect(said.size).toBe(35);
    expect(catalog["home.languages.none"]).toBe("No language is chosen. Choose a language above to see the debates asked in it.");
  });

  it("the library asks for them when the reader took every language off, and shows no debate then", () => {
    const page = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/page.tsx"), "utf8");
    expect(page).toContain('noLanguageOn ? t(catalog, "home.languages.none")');
    expect(page).toContain("noLanguageOn ? { ...publishedValue, items: [], total: 0 } : publishedValue");
    expect(page).toContain("<DebateLanguages own={ownLanguage} ownOn={ownLanguageOn} added={addedLanguages}");
  });
});
