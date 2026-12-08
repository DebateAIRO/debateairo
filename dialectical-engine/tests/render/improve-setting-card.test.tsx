// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImproveSetting } from "@debateai/contract";
import { ImproveSettingCard } from "../../apps/ui/components/settings/ImproveSettingCard.js";
import settings from "../../apps/ui/messages/en/settings.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

/**
 * Settings → "Help us improve" (migration 0235): on unless the person turned it off; shown while the server offers the reading and
 * the server says it is about this person (a paid-plan debate, or turned off once), or the page knows the plan is a paid one now.
 * "On." or "Off since {date}."; Turn off and Turn on; nothing about whether anyone looked. The whole Settings page with the server's
 * setting on and off is below. Dates are made up.
 */
const S = settings as Readonly<Record<string, string>>;
const reading = vi.hoisted(() => ({ value: { offered: false } as unknown, plan: null as string | null }));
vi.mock("@/lib/contractClient", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/contractClient.js")>()),
  contractClient: { readImproveSetting: async () => reading.value, turnOffImproveSetting: async () => reading.value, turnOnImproveSetting: async () => reading.value }
}));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: () => React.ReactNode }) => children() }));
vi.mock("@/components/consent/ConsentSettingsPanel", () => ({ ConsentSettingsPanel: () => <section aria-label="Privacy" /> }));
vi.mock("@/components/AccountErasureControls", () => ({ AccountErasureControls: () => null }));
vi.mock("@/components/DataExportCard", () => ({ DataExportCard: () => <section aria-label="Export" /> }));
vi.mock("@/components/SessionControls", () => ({ SessionControls: () => null }));
// No billing here, so the page draws the plan's usage reading on its own, which names the plan.
vi.mock("@/components/billing/SubscriptionControls", async () => {
  const { useEffect } = await import("react");
  return { SubscriptionControls: ({ onPlan }: { onPlan?: (state: { billing: boolean; card: boolean }) => void }) => {
    useEffect(() => { onPlan?.({ billing: false, card: false }); }, [onPlan]);
    return null;
  } };
});
vi.mock("@/components/billing/UsageBars", async () => {
  const { useEffect } = await import("react");
  return { UsageBars: ({ onPlan }: { onPlan?: (planId: string | null) => void }) => {
    useEffect(() => { if (reading.plan !== null) onPlan?.(reading.plan); }, [onPlan]);
    return null;
  } };
});
vi.mock("@/components/EmailSettings", () => ({ EmailSettingsCard: () => null, takeEmailChangeLink: () => null }));

beforeEach(() => holdSessionCookies().drop);
let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); reading.value = { offered: false }; reading.plan = null; });

type Offered = Extract<ImproveSetting, { offered: true }>;
const ON: Offered = { offered: true, shown: true, state: "on", off_since: null };
const OFF: Offered = { offered: true, shown: true, state: "off", off_since: "2026-12-08T03:00:00.000Z" };
function fakeClient(first: ImproveSetting, after: ImproveSetting = first) {
  return {
    readImproveSetting: vi.fn(async () => first),
    turnOffImproveSetting: vi.fn(async () => after),
    turnOnImproveSetting: vi.fn(async () => after)
  };
}
async function mount(view: React.ReactNode) { await act(async () => { root.render(view); }); await act(async () => { await Promise.resolve(); }); }
const button = () => host.querySelector<HTMLButtonElement>("#improve button")!;

describe("Help us improve", () => {
  it("shows nothing while the server does not offer the reading, and says so to the page", async () => {
    const shown = vi.fn();
    await mount(<ImproveSettingCard catalog={S} locale="en" client={fakeClient({ offered: false })} paidPlan onShown={shown}/>);
    expect(host.innerHTML).toBe("");
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it("shows nothing to a person it is not about, unless the page knows the plan is a paid one now", async () => {
    const shown = vi.fn();
    const client = fakeClient({ ...ON, shown: false });
    await mount(<ImproveSettingCard catalog={S} locale="en" client={client} onShown={shown}/>);
    expect(host.innerHTML).toBe("");
    expect(shown).toHaveBeenLastCalledWith(false);
    await mount(<ImproveSettingCard catalog={S} locale="en" client={client} paidPlan onShown={shown}/>);
    expect(host.querySelector("#improve-heading")!.textContent).toBe("Help us improve");
    expect(shown).toHaveBeenLastCalledWith(true);
  });

  it("shows nothing when the read fails", async () => {
    const failing = { ...fakeClient(ON), readImproveSetting: vi.fn(async () => { throw new Error("NETWORK"); }) };
    await mount(<ImproveSettingCard catalog={S} locale="en" client={failing} paidPlan/>);
    expect(host.innerHTML).toBe("");
  });

  it("on: the title, the words, On., and Turn off, which turns it off and says since when", async () => {
    const client = fakeClient(ON, OFF);
    const shown = vi.fn();
    await mount(<ImproveSettingCard catalog={S} locale="en" client={client} onShown={shown}/>);
    expect(shown).toHaveBeenLastCalledWith(true);
    expect(host.querySelector("#improve-heading")!.textContent).toBe("Help us improve");
    expect(host.querySelector("#improve-text")!.textContent).toBe("Our team may look at how the AIs worked on your private debates, to find faults and make the answers better. Nothing leaves our team. You can turn this off at any time.");
    expect(host.querySelector("#improve-state")!.textContent).toBe("On.");
    expect(button().textContent).toBe("Turn off");
    await act(async () => { button().click(); });
    expect(client.turnOffImproveSetting).toHaveBeenCalledTimes(1);
    expect(client.turnOnImproveSetting).not.toHaveBeenCalled();
    expect(host.querySelector("#improve-state")!.textContent).toBe("Off since 8 December 2026.");
    expect(button().textContent).toBe("Turn on");
  });

  it("off: Off since the date, and Turn on, which turns it back on; nothing says whether anyone looked", async () => {
    const client = fakeClient(OFF, ON);
    await mount(<ImproveSettingCard catalog={S} locale="en" client={client}/>);
    expect(host.querySelector("#improve-state")!.textContent).toBe("Off since 8 December 2026.");
    await act(async () => { button().click(); });
    expect(client.turnOnImproveSetting).toHaveBeenCalledTimes(1);
    expect(host.querySelector("#improve-state")!.textContent).toBe("On.");
    expect(host.textContent).not.toMatch(/read|looked|times/iu);
  });

  it("a change that failed says so and keeps the state shown", async () => {
    const client = { ...fakeClient(ON), turnOffImproveSetting: vi.fn(async () => { throw new Error("NETWORK"); }) };
    await mount(<ImproveSettingCard catalog={S} locale="en" client={client}/>);
    await act(async () => { button().click(); });
    expect(host.textContent).toContain(S["settings.improve.failed"]);
    expect(button().textContent).toBe("Turn off");
  });

  it("every language file holds the new words, with the date's place kept, and none of the old ones", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const base = resolve(import.meta.dirname, "../../apps/ui/messages");
    const keys = Object.keys(S).filter((key) => key.startsWith("settings.improve."));
    expect(keys).toHaveLength(7);
    expect(readdirSync(base)).toHaveLength(35);
    for (const locale of readdirSync(base)) {
      const catalog = JSON.parse(readFileSync(resolve(base, locale, "settings.json"), "utf8")) as Record<string, string>;
      for (const key of keys) {
        expect((catalog[key] ?? "").trim(), `${locale} ${key}`).not.toBe("");
        expect(catalog[key]!.includes("{date}"), `${locale} ${key}`).toBe(S[key]!.includes("{date}"));
      }
      expect(Object.keys(catalog).filter((key) => key.startsWith("settings.replyReading.")), locale).toEqual([]);
    }
  });
});

describe("the Settings page", () => {
  const sections = () => [...host.querySelectorAll("nav a, nav button")].map((item) => item.textContent);
  it("with the server's setting off: nothing new, in the page or its list of sections", async () => {
    reading.value = { offered: false };
    reading.plan = "PLUS";
    const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
    await mount(<SettingsPageClient />);
    expect(host.querySelector("#improve")).toBeNull();
    expect(host.textContent).not.toContain("Help us improve");
  });

  it("with the server's setting on: the section after Privacy, and in the list of sections", async () => {
    reading.value = ON;
    const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
    await mount(<SettingsPageClient />);
    const html = host.innerHTML;
    expect(html.indexOf('aria-label="Privacy"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="improve"')).toBeGreaterThan(html.indexOf('aria-label="Privacy"'));
    expect(html.indexOf('id="improve"')).toBeLessThan(html.indexOf('aria-label="Export"'));
    expect(sections()).toContain("Help us improve");
  });

  it("with the server's setting on for a person it is not about yet: shown once the plan's usage reading names a paid plan", async () => {
    reading.value = { ...ON, shown: false };
    const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
    await mount(<SettingsPageClient />);
    expect(host.querySelector("#improve")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    reading.plan = "FREE";
    await mount(<SettingsPageClient />);
    expect(host.querySelector("#improve")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    reading.plan = "PRO";
    await mount(<SettingsPageClient />);
    expect(host.querySelector("#improve")).not.toBeNull();
    expect(sections()).toContain("Help us improve");
  });
});
