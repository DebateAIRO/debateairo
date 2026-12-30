// @vitest-environment jsdom
import { act } from "react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsNav, SettingsPage, type SettingsNavLabels, type SettingsPageId } from "../../apps/ui/components/settings/SettingsFrame.js";

/*
 * The links to the account's other pages (Security, Update your card, Moderation notices) were small outline tags under
 * the title, easy to overlook. Each is now a door: a tile, the page's name, one line that says what is behind it, and
 * an arrow. On a phone the doors stand again after the last section, and every page but Settings has the way back to
 * Settings above its title.
 */
vi.mock("@/lib/billing/serverBilling", () => ({ billingState: async () => ({ on: billing.on, testMode: false }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
const billing = { on: true };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; billing.on = true; });

const LABELS: SettingsNavLabels = {
  label: "Settings", settings: "Settings", security: "Security", card: "Update your card", notices: "Moderation notices",
  lines: { settings: "Subscription, Email, Privacy", security: "Two-step verification, Recovery email", card: "We check the new card.", notices: "If we remove or correct your text" }
};
const SECS = [["one", "One"], ["two", "Two"]] as const;

async function mount(page: SettingsPageId, card = false, labels: SettingsNavLabels = LABELS): Promise<HTMLDivElement> {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => {
    root!.render(
      <SettingsPage title="Title" nav={<SettingsNav page={page} secs={page === "notices" ? [] : SECS} labels={labels} card={card} />} pages={{ page, labels, card }}>
        <section id="one">One</section><section id="two">Two</section>
      </SettingsPage>
    );
  });
  return host;
}
const hrefs = (within: Element): string[] => [...within.querySelectorAll<HTMLAnchorElement>("a.st-door")].map((a) => a.getAttribute("href")!);

describe("the doors to the account's other pages", () => {
  it("Settings: a door to Security and one to Moderation notices, each with its name, its line and an arrow", async () => {
    const page = await mount("settings");
    const nav = page.querySelector(".st-nav")!;
    expect(hrefs(nav)).toEqual(["/settings/security", "/settings/notices"]);
    const security = nav.querySelector<HTMLAnchorElement>('a[href="/settings/security"]')!;
    expect(security.querySelector(".st-doorN")!.textContent).toBe("Security");
    expect(security.querySelector(".st-doorL")!.textContent).toBe("Two-step verification, Recovery email");
    expect(security.querySelector(".tile.tell svg")).not.toBeNull();
    expect(security.querySelector(".st-doorGo")!.getAttribute("aria-hidden")).toBe("true");
    expect(security.querySelector(".st-doorGo svg")).not.toBeNull();
    expect(nav.querySelector('a[href="/settings/notices"] .st-doorL')!.textContent).toBe("If we remove or correct your text");
    // Settings is not offered on Settings, and nothing is marked as the page the reader is on.
    expect(nav.querySelector('[aria-current="page"]')).toBeNull();
    expect(nav.classList.contains("sub")).toBe(false);
  });

  it("the doors come before the list of this page's sections", async () => {
    const nav = (await mount("settings")).querySelector(".st-nav")!;
    expect([...nav.children].map((child) => child.className)).toEqual(["st-doors", "menu st-toc"]);
    expect([...nav.querySelectorAll(".st-toc a")].map((a) => a.getAttribute("href"))).toEqual(["#one", "#two"]);
  });

  it("Update your card is a third door only where the card can change", async () => {
    expect(hrefs((await mount("settings", true)).querySelector(".st-nav")!)).toEqual(["/settings/security", "/settings/card", "/settings/notices"]);
    expect(document.querySelector('.st-nav a[href="/settings/card"] .st-doorL')!.textContent).toBe("We check the new card.");
  });

  it.each([["security", "/settings/security"], ["notices", "/settings/notices"]] as const)(
    "%s: every page keeps its place, and the page the reader is on is pushed in, with no line and no arrow", async (id, own) => {
      const nav = (await mount(id)).querySelector(".st-nav")!;
      expect(hrefs(nav)).toEqual(["/settings", "/settings/security", "/settings/notices"]);
      const here = nav.querySelector<HTMLAnchorElement>('a[aria-current="page"]')!;
      expect(here.getAttribute("href")).toBe(own);
      expect(here.classList.contains("here")).toBe(true);
      expect(here.querySelector(".st-doorL")).toBeNull();
      expect(here.querySelector(".st-doorGo")).toBeNull();
      expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
      expect(nav.querySelector('a[href="/settings"] .st-doorL')!.textContent).toBe("Subscription, Email, Privacy");
      // On a phone this list steps out on these pages (the way back and the doors at the end take its place).
      expect(nav.classList.contains("sub")).toBe(true);
    });

  it("a page with no line for a door shows the door's name alone", async () => {
    const { lines: _lines, ...bare } = LABELS;
    const door = (await mount("settings", false, bare)).querySelector('.st-nav a[href="/settings/security"]')!;
    expect(door.querySelector(".st-doorN")!.textContent).toBe("Security");
    expect(door.querySelector(".st-doorL")).toBeNull();
  });

  it("after the last section the other pages are offered again, never the page the reader is on", async () => {
    const settings = await mount("settings", true);
    const foot = settings.querySelector("nav.st-foot")!;
    expect(foot.getAttribute("aria-label")).toBe("Settings");
    expect(hrefs(foot)).toEqual(["/settings/security", "/settings/card", "/settings/notices"]);
    expect(foot.compareDocumentPosition(settings.querySelector(".st-col")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    act(() => root!.unmount()); host!.remove();
    const security = await mount("security");
    expect(hrefs(security.querySelector("nav.st-foot")!)).toEqual(["/settings", "/settings/notices"]);
    expect(security.querySelector('nav.st-foot [aria-current="page"]')).toBeNull();
  });

  it("the way back to Settings stands above the title of every page but Settings", async () => {
    expect((await mount("settings")).querySelector(".st-back")).toBeNull();
    act(() => root!.unmount()); host!.remove();
    const page = await mount("security");
    const back = page.querySelector<HTMLAnchorElement>(".pageHead > a.st-back")!;
    expect(back.getAttribute("href")).toBe("/settings");
    expect(back.textContent).toBe("Settings");
    expect(back.querySelector("svg")).not.toBeNull();
    expect(back.compareDocumentPosition(page.querySelector("h1")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a page that does not say which account page it is gets neither the way back nor the doors at the end", async () => {
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => { root!.render(<SettingsPage title="Title" nav={<SettingsNav page="settings" labels={LABELS} card={false} />}><p>Body</p></SettingsPage>); });
    expect(host.querySelector(".st-back")).toBeNull();
    expect(host.querySelector(".st-foot")).toBeNull();
  });
});

describe("the doors' drawing", () => {
  const css = readFileSync(join(import.meta.dirname, "../../apps/ui/app/design/screens/40-settings.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const phone = css.slice(css.indexOf("@media (max-width:759px){"));

  it("a door has an edge a person can see, a pressed look, a focus ring, and room for a thumb", () => {
    expect(css).toMatch(/\.st-doors\{--st-edge:color-mix\(in srgb,var\(--muted\) 85%,var\(--bg\)\)/);
    expect(css).toMatch(/\.st-door\{[^}]*min-height:66px[^}]*border:1px solid var\(--st-edge\)[^}]*box-shadow:0 3px 0 var\(--st-edge\)/);
    expect(css).toMatch(/\.st-door:not\(\.here\):active\{transform:translateY\(3px\)[^}]*transition-duration:\.07s\}/);
    expect(css).toMatch(/\.st-door:focus-visible\{outline:3px solid var\(--pro\);outline-offset:4px;border-radius:16px\}/);
    // The old outline tags are gone.
    expect(css).not.toMatch(/st-more/);
  });

  it("the arrows turn around where the page reads right to left", () => {
    expect(css).toMatch(/\[dir="rtl"\] \.st-doorGo svg,\[dir="rtl"\] \.st-back svg\{scale:-1 1\}/);
  });

  it("nothing moves for a person who asked for less motion", () => {
    const calm = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce){"));
    expect(calm).toMatch(/\.st-door,\.st-doorGo svg[^{]*\{transition:none\}/);
    expect(calm).toMatch(/\.st-door:not\(\.here\):hover,\.st-door:not\(\.here\):active,\.st-door:hover \.st-doorGo svg[^{]*\{transform:none\}/);
  });

  it("the way back and the doors at the end are a phone's; a computer has the wider list at the side", () => {
    const before = css.slice(0, css.indexOf("@media (max-width:759px){"));
    expect(before).toMatch(/\.st-back,\.st-foot\{display:none\}/);
    expect(phone).toMatch(/\.st-nav\.sub\{display:none\}/);
    expect(phone).toMatch(/\.st-back\{display:inline-flex;[^}]*min-height:44px/);
    expect(phone).toMatch(/\.st-foot\{display:block;/);
    expect(css).toMatch(/@media \(min-width:1000px\)\{\s*\.st-side\{grid-template-columns:272px minmax\(0,1fr\);gap:48px\}/);
  });

  it("between a phone and a computer the doors stand two in a row and the list of sections steps out", () => {
    expect(css).toMatch(/@media \(max-width:999px\)\{\s*\.st-nav\{position:static\}\s*\.st-toc\{display:none\}\s*\.st-nav \.st-doors\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:13px 12px\}\s*\}/);
    expect(phone).toMatch(/\.st-nav \.st-doors\{grid-template-columns:minmax\(0,1fr\)\}/);
  });
});

describe("the doors' lines", () => {
  const messages = join(import.meta.dirname, "../../apps/ui/messages");
  const read = (locale: string, name: string): Record<string, string> => JSON.parse(readFileSync(join(messages, locale, `${name}.json`), "utf8")) as Record<string, string>;
  const locales = readdirSync(messages);

  it("every language has its own line under Moderation notices", () => {
    expect(locales).toHaveLength(35);
    const english = read("en", "settings")["settings.nav.noticesLine"]!;
    expect(english).toBe("If we remove or correct your text");
    for (const locale of locales) {
      const line = read(locale, "settings")["settings.nav.noticesLine"];
      expect(line, locale).toBeTruthy();
      expect(line!.trim(), locale).toBe(line);
      if (locale !== "en") expect(line, locale).not.toBe(english);
    }
  });

  it("the lines are put together from the pages' own section titles", async () => {
    const { settingsNavLabels, settingsNavLines } = await import("../../apps/ui/lib/settingsNav.js");
    expect(await settingsNavLines("en")).toEqual({
      settings: "Subscription, Email, Privacy",
      security: "Two-step verification, Recovery email",
      card: "We check the new card with your bank before we save it.",
      notices: "If we remove or correct your text"
    });
    const ro = await settingsNavLines("ro");
    expect(ro.security).toBe(`${read("ro", "auth")["auth.security.title"]}, ${read("ro", "auth")["auth.recovery.emailTitle"]}`);
    expect(ro.notices).toBe("Dacă eliminăm sau corectăm textul dumneavoastră");
    // The comma is written as the language writes it.
    expect((await settingsNavLines("ar")).security).toBe(`${read("ar", "auth")["auth.security.title"]}، ${read("ar", "auth")["auth.recovery.emailTitle"]}`);
    expect((await settingsNavLines("ja")).security).toBe(`${read("ja", "auth")["auth.security.title"]}、${read("ja", "auth")["auth.recovery.emailTitle"]}`);
    expect((await settingsNavLabels("en")).lines).toEqual(await settingsNavLines("en"));
  });

  it("with no billing, Settings' line does not name Subscription", async () => {
    billing.on = false;
    const { settingsNavLines } = await import("../../apps/ui/lib/settingsNav.js");
    expect((await settingsNavLines("en")).settings).toBe("Email, Privacy");
  });
});
