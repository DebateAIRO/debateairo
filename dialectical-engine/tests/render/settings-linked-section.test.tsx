// @vitest-environment jsdom
// The help panel's Privacy row (2026-12-29) links to `/settings#consent-privacy-heading`. Settings is drawn only after
// the sign-in check, so the browser arrived before the section existed, had nothing to scroll to, and the person was
// left at the top of the page. Settings now goes to the linked section itself, once it has drawn it, and stays on it
// while the sections above it fill in, until the person scrolls or presses something.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveSupportActions } from "../../packages/support-kb/src/navigation.js";

vi.mock("@/lib/api", () => ({ contractClient: {}, getSettingsView: vi.fn() }));
vi.mock("@/components/AuthGate", () => ({ AuthGate: ({ children }: { children: () => React.ReactNode }) => children() }));
vi.mock("@/components/AccountErasureControls", () => ({ AccountErasureControls: () => null }));
vi.mock("@/components/DataExportCard", () => ({ DataExportCard: () => null }));
vi.mock("@/components/EmailSettings", () => ({ EmailSettingsCard: () => null, ChangeEmailScreen: () => null, EmailChangeLinkScreen: () => null, takeEmailChangeLink: () => null }));
vi.mock("@/components/settings/ImproveSettingCard", () => ({ IMPROVE_SECTION: "improve", ImproveSettingCard: () => null }));
vi.mock("@/components/SessionControls", () => ({ SessionControls: () => null }));
vi.mock("@/components/billing/SubscriptionControls", () => ({ SubscriptionControls: () => null }));
vi.mock("@/components/billing/UsageBars", () => ({ UsageBars: () => null }));
// The Privacy section is the real one: the link's id and the page's id are checked against each other.
const { SettingsPageClient } = await import("../../apps/ui/components/SettingsPageClient.js");

/** Where the help panel's Privacy row points, read from the catalogue that draws it. */
function privacyLink(): string {
  const href = resolveSupportActions(["privacy-preferences"], { signedIn: true, language: "en" }).at(0)?.href;
  expect(href, "the Privacy row has a link").toBeDefined();
  return href as string;
}

let root: Root | null = null;
let scrolled: Element[] = [];
let sized: Array<() => void> = [];
async function settle() { await act(async () => { for (let index = 0; index < 6; index += 1) await Promise.resolve(); }); }
async function openSettingsAt(href: string) {
  window.history.replaceState(null, "", href);
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => { root!.render(<SettingsPageClient />); }); await settle();
}
/** The sections above the linked one fill in: the column changes size. */
async function columnChangesSize() { await act(async () => { for (const tell of sized) tell(); }); }

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scrolled = []; sized = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly tell: () => void) {}
    observe() { sized.push(this.tell); }
    unobserve() { /* nothing to drop */ }
    disconnect() { sized = sized.filter((tell) => tell !== this.tell); }
  });
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null; document.body.replaceChildren(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); vi.useRealTimers();
});

describe("a link to a section of Settings", () => {
  it("the help panel's Privacy row lands on the Privacy section", async () => {
    const href = privacyLink();
    expect(href.startsWith("/settings#")).toBe(true);
    await openSettingsAt(href);
    const section = document.getElementById("privacy");
    expect(section, "Settings draws the Privacy section").not.toBeNull();
    expect(section!.contains(document.getElementById(href.split("#")[1]!))).toBe(true);
    expect(scrolled).toEqual([section]);
  });

  it("stays on the section while the sections above it fill in", async () => {
    await openSettingsAt(privacyLink());
    await columnChangesSize();
    expect(scrolled).toEqual([document.getElementById("privacy"), document.getElementById("privacy")]);
  });

  it("lets go as soon as the person scrolls or presses something", async () => {
    await openSettingsAt(privacyLink());
    window.dispatchEvent(new Event("wheel"));
    await columnChangesSize();
    expect(scrolled).toHaveLength(1);
  });

  it("lets go by itself after a few seconds", async () => {
    vi.useFakeTimers();
    await openSettingsAt(privacyLink());
    await act(async () => { vi.advanceTimersByTime(20_000); });
    await columnChangesSize();
    expect(scrolled).toHaveLength(1);
  });

  it("puts keyboard focus on the section's heading, for this visit only", async () => {
    const href = privacyLink();
    await openSettingsAt(href);
    const heading = document.getElementById(href.split("#")[1]!)!;
    expect(document.activeElement).toBe(heading);
    await act(async () => { heading.blur(); });
    expect(heading.hasAttribute("tabindex")).toBe(false);
  });

  it("leaves focus where it is when the person's focus is somewhere real", async () => {
    const field = document.createElement("input"); document.body.append(field); field.focus();
    await openSettingsAt(privacyLink());
    expect(document.activeElement).toBe(field);
    expect(scrolled).toEqual([document.getElementById("privacy")]);
  });

  it("lands on the section when the row is pressed on Settings itself", async () => {
    await openSettingsAt("/settings");
    window.history.replaceState(null, "", privacyLink());
    await act(async () => { window.dispatchEvent(new Event("hashchange")); });
    expect(scrolled).toEqual([document.getElementById("privacy")]);
  });

  it("moves nothing when the link names no section", async () => {
    await openSettingsAt("/settings");
    await columnChangesSize();
    expect(scrolled).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });

  it("moves nothing when the link names something this page does not hold", async () => {
    await openSettingsAt("/settings#no-such-part%ZZ");
    await columnChangesSize();
    expect(scrolled).toEqual([]);
  });
});
