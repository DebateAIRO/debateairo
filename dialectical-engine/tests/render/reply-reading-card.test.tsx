// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplyReadingState } from "@debateai/contract";
import { ReplyReadingCard } from "../../apps/ui/components/settings/ReplyReadingCard.js";
import settings from "../../apps/ui/messages/en/settings.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

/**
 * Settings → "Help us fix problems" (migration 0235): the person's own switch, off unless they turn it on, shown while the server
 * offers it; "On since {date}." while on; turning it on and off; how many times our team read a reply of their debates and when
 * last. While the server does not offer it, a yes still on is shown alone, with one sentence and Turn off, so it can be taken back.
 * The whole Settings page with the server's setting on and off is below. Dates are made up.
 */
const S = settings as Readonly<Record<string, string>>;
const reading = vi.hoisted(() => ({ value: { offered: false } as unknown }));
vi.mock("@/lib/contractClient", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/contractClient.js")>()),
  contractClient: { readReplyReading: async () => reading.value, switchOnReplyReading: async () => reading.value, switchOffReplyReading: async () => reading.value }
}));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: () => React.ReactNode }) => children() }));
vi.mock("@/components/consent/ConsentSettingsPanel", () => ({ ConsentSettingsPanel: () => <section aria-label="Privacy" /> }));
vi.mock("@/components/AccountErasureControls", () => ({ AccountErasureControls: () => null }));
vi.mock("@/components/DataExportCard", () => ({ DataExportCard: () => <section aria-label="Export" /> }));
vi.mock("@/components/SessionControls", () => ({ SessionControls: () => null }));
vi.mock("@/components/billing/SubscriptionControls", () => ({ SubscriptionControls: () => null }));
vi.mock("@/components/billing/UsageBars", () => ({ UsageBars: () => null }));
vi.mock("@/components/EmailSettings", () => ({ EmailSettingsCard: () => null, takeEmailChangeLink: () => null }));

beforeEach(() => holdSessionCookies().drop);
let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); reading.value = { offered: false }; });

type Offered = Extract<ReplyReadingState, { offered: true }>;
const OFF: Offered = { offered: true, state: "off", on_since: null, reads: 0, last_read_at: null };
const ON: Offered = { offered: true, state: "on", on_since: "2026-12-08T03:00:00.000Z", reads: 3, last_read_at: "2026-12-08T04:00:00.000Z" };
function fakeClient(first: ReplyReadingState, after: ReplyReadingState = first) {
  return {
    readReplyReading: vi.fn(async () => first),
    switchOnReplyReading: vi.fn(async () => after),
    switchOffReplyReading: vi.fn(async () => after)
  };
}
async function mount(view: React.ReactNode) { await act(async () => { root.render(view); }); await act(async () => { await Promise.resolve(); }); }
const button = () => host.querySelector<HTMLButtonElement>("#fixproblems button")!;

describe("Help us fix problems", () => {
  it("shows nothing while the server does not offer it, and says so to the page", async () => {
    const offered = vi.fn();
    await mount(<ReplyReadingCard catalog={S} locale="en" client={fakeClient({ offered: false })} onShown={offered}/>);
    expect(host.innerHTML).toBe("");
    expect(offered).toHaveBeenLastCalledWith(false);
  });

  it("not offered but the person's own yes still on: one sentence that nothing is read now, and Turn off as the only action", async () => {
    const client = fakeClient({ offered: false, on_since: "2026-12-08T03:00:00.000Z" }, { offered: false });
    const shown = vi.fn();
    await mount(<ReplyReadingCard catalog={S} locale="en" client={client} onShown={shown}/>);
    expect(shown).toHaveBeenLastCalledWith(true);
    expect(host.querySelector("#reply-reading-heading")!.textContent).toBe("Help us fix problems");
    expect(host.querySelector("#reply-reading-state")!.textContent).toBe(
      "Our team is not reading any replies now; your yes from 8 December 2026 is still on, and turning it off keeps it that way.");
    expect([...host.querySelectorAll("#fixproblems button")].map((item) => item.textContent)).toEqual(["Turn off"]);
    expect(host.querySelector("#reply-reading-text")).toBeNull();
    expect(host.querySelector("[data-reply-reading-count]")).toBeNull();
    await act(async () => { button().click(); });
    expect(client.switchOffReplyReading).toHaveBeenCalledTimes(1);
    expect(client.switchOnReplyReading).not.toHaveBeenCalled();
    // Taken back: nothing new is left on the page.
    expect(host.innerHTML).toBe("");
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it("shows nothing when the read fails or there is no session", async () => {
    const failing = { ...fakeClient(OFF), readReplyReading: vi.fn(async () => { throw new Error("NETWORK"); }) };
    await mount(<ReplyReadingCard catalog={S} locale="en" client={failing}/>);
    expect(host.innerHTML).toBe("");
  });

  it("off: the title, the words, Off, and Turn on, which turns it on with the person's own yes", async () => {
    const client = fakeClient(OFF, { ...ON, reads: 0, last_read_at: null });
    const offered = vi.fn();
    await mount(<ReplyReadingCard catalog={S} locale="en" client={client} onShown={offered}/>);
    expect(offered).toHaveBeenLastCalledWith(true);
    expect(host.querySelector("#reply-reading-heading")!.textContent).toBe("Help us fix problems");
    expect(host.querySelector("#reply-reading-text")!.textContent).toBe("When something goes wrong in one of your debates, let our team read what the AIs replied in that debate, to find the fault. We read nothing while this is off. Every time someone reads a reply, it is written down. You can turn this off at any time.");
    expect(host.querySelector("#reply-reading-state")!.textContent).toBe("Off.");
    expect(button().textContent).toBe("Turn on");
    expect(host.querySelector("[data-reply-reading-count]")!.textContent).toBe("Our team has not read any reply from your debates.");
    await act(async () => { button().click(); });
    expect(client.switchOnReplyReading).toHaveBeenCalledTimes(1);
    expect(client.switchOffReplyReading).not.toHaveBeenCalled();
    expect(host.querySelector("#reply-reading-state")!.textContent).toBe("On since 8 December 2026.");
    expect(button().textContent).toBe("Turn off");
  });

  it("on: On since the date, the count and the last time, and Turn off, which always works", async () => {
    const client = fakeClient(ON, { ...ON, state: "off", on_since: null });
    await mount(<ReplyReadingCard catalog={S} locale="en" client={client}/>);
    expect(host.querySelector("#reply-reading-state")!.textContent).toBe("On since 8 December 2026.");
    expect(host.querySelector("[data-reply-reading-count]")!.textContent).toBe("Our team has read replies from your debates 3 times. Last time: 8 December 2026.");
    await act(async () => { button().click(); });
    expect(client.switchOffReplyReading).toHaveBeenCalledTimes(1);
    expect(host.querySelector("#reply-reading-state")!.textContent).toBe("Off.");
    // Still counted after it was turned off.
    expect(host.querySelector("[data-reply-reading-count]")!.textContent).toContain("3 times");
  });

  it("one reading in the singular; a change that failed says so and keeps the state shown", async () => {
    const client = { ...fakeClient({ ...ON, reads: 1 }), switchOffReplyReading: vi.fn(async () => { throw new Error("NETWORK"); }) };
    await mount(<ReplyReadingCard catalog={S} locale="en" client={client}/>);
    expect(host.querySelector("[data-reply-reading-count]")!.textContent).toBe("Our team has read replies from your debates 1 time. Last time: 8 December 2026.");
    await act(async () => { button().click(); });
    expect(host.textContent).toContain(S["settings.replyReading.failed"]);
    expect(button().textContent).toBe("Turn off");
  });

  it("every language file holds the new words, in English until the release translation, with its own plural forms", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const base = resolve(import.meta.dirname, "../../apps/ui/messages");
    const plural = "settings.replyReading.reads.";
    const keys = Object.keys(S).filter((key) => key.startsWith("settings.replyReading.") && !key.startsWith(plural));
    expect(keys).toHaveLength(9);
    expect(readdirSync(base)).toHaveLength(35);
    for (const locale of readdirSync(base)) {
      const catalog = JSON.parse(readFileSync(resolve(base, locale, "settings.json"), "utf8")) as Record<string, string>;
      for (const key of keys) expect(catalog[key], `${locale} ${key}`).toBe(S[key]);
      // The count line's forms are the language's own plural categories, each in English for now.
      const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
      expect(Object.keys(catalog).filter((key) => key.startsWith(plural)).sort(), locale).toEqual(forms.map((form) => `${plural}${form}`).sort());
      for (const form of forms) expect(catalog[`${plural}${form}`], `${locale} ${form}`).toBe(S[`${plural}${form === "one" ? "one" : "other"}`]);
    }
  });
});

describe("the Settings page", () => {
  const sections = () => [...host.querySelectorAll("nav a, nav button")].map((item) => item.textContent);
  it("with the server's setting off: nothing new, in the page or its list of sections", async () => {
    reading.value = { offered: false };
    const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
    await mount(<SettingsPageClient />);
    expect(host.querySelector("#fixproblems")).toBeNull();
    expect(host.textContent).not.toContain("Help us fix problems");
  });

  it("with the server's setting off and the person's own yes still on: the section, only to take it back, and in the list", async () => {
    reading.value = { offered: false, on_since: "2026-12-08T03:00:00.000Z" };
    const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
    await mount(<SettingsPageClient />);
    expect(host.querySelector("#fixproblems [data-reply-reading=paused]")).not.toBeNull();
    expect([...host.querySelectorAll("#fixproblems button")].map((item) => item.textContent)).toEqual(["Turn off"]);
    expect(sections()).toContain("Help us fix problems");
  });

  it("with the server's setting on: the section after Privacy, and in the list of sections", async () => {
    reading.value = OFF;
    const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
    await mount(<SettingsPageClient />);
    const html = host.innerHTML;
    expect(html.indexOf('aria-label="Privacy"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="fixproblems"')).toBeGreaterThan(html.indexOf('aria-label="Privacy"'));
    expect(html.indexOf('id="fixproblems"')).toBeLessThan(html.indexOf('aria-label="Export"'));
    expect(sections()).toContain("Help us fix problems");
  });
});
