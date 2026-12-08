// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdSessionCookies } from "../support/sessionCookie.js";

/**
 * Settings → "Help us improve" for a new buyer (migration 0235): a person on a paid plan now with no debate yet, whom the database
 * does not show the switch (`shown` false: no row, no run). The page's own plan reading (the real UsageBars, inside the plan panel
 * as the real SubscriptionControls draws it) names the paid plan, so the switch is shown, and the buyer can turn it off before the
 * first debate. On the Free plan with no debate it stays hidden. Data is made up.
 */
const state = vi.hoisted(() => ({
  plan: "PLUS" as string,
  setting: { offered: true, shown: false, state: "on", off_since: null } as Record<string, unknown>,
  turnedOff: 0
}));
vi.mock("@/lib/contractClient", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/contractClient.js")>()),
  contractClient: {
    getBillingUsage: async () => ({ plan_id: state.plan, windows: [] }),
    readImproveSetting: async () => state.setting,
    turnOffImproveSetting: async () => {
      state.turnedOff++;
      state.setting = { offered: true, shown: true, state: "off", off_since: "2026-12-08T03:00:00.000Z" };
      return state.setting;
    },
    turnOnImproveSetting: async () => state.setting
  }
}));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: () => React.ReactNode }) => children() }));
vi.mock("@/components/consent/ConsentSettingsPanel", () => ({ ConsentSettingsPanel: () => <section aria-label="Privacy" /> }));
vi.mock("@/components/AccountErasureControls", () => ({ AccountErasureControls: () => null }));
vi.mock("@/components/DataExportCard", () => ({ DataExportCard: () => null }));
vi.mock("@/components/SessionControls", () => ({ SessionControls: () => null }));
vi.mock("@/components/EmailSettings", () => ({ EmailSettingsCard: () => null, takeEmailChangeLink: () => null }));
// The plan panel as the real one draws it once its billing read is in: the plan's usage reading inside it.
vi.mock("@/components/billing/SubscriptionControls", async () => {
  const { useEffect } = await import("react");
  return { SubscriptionControls: ({ usage, onPlan }: { usage?: React.ReactNode; onPlan?: (value: { billing: boolean; card: boolean }) => void }) => {
    useEffect(() => { onPlan?.({ billing: true, card: false }); }, [onPlan]);
    return <section aria-label="Subscription">{usage}</section>;
  } };
});

beforeEach(() => holdSessionCookies().drop);
let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  state.plan = "PLUS";
  state.setting = { offered: true, shown: false, state: "on", off_since: null };
  state.turnedOff = 0;
});
async function mount() {
  const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");
  await act(async () => { root.render(<SettingsPageClient />); });
  for (let round = 0; round < 3; round++) await act(async () => { await Promise.resolve(); });
}

describe("Help us improve for a new buyer", () => {
  it("is shown to a person on a paid plan with no debate yet, who can turn it off before the first one", async () => {
    await mount();
    const section = host.querySelector("#improve");
    expect(section).not.toBeNull();
    expect(host.querySelector("#improve-state")!.textContent).toBe("On.");
    const button = host.querySelector<HTMLButtonElement>("#improve button")!;
    expect(button.textContent).toBe("Turn off");
    await act(async () => { button.click(); });
    expect(state.turnedOff).toBe(1);
    expect(host.querySelector("#improve-state")!.textContent).toBe("Off since 8 December 2026.");
  });

  it("stays hidden on the Free plan with no debate", async () => {
    state.plan = "FREE";
    await mount();
    expect(host.querySelector("#improve")).toBeNull();
  });
});
