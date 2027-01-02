// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Every page of a signed-in person, opened by somebody who is not signed in: it shows nothing of itself and goes to the sign-in page once,
 * with the way back to where they were (path and query), and the link shown meanwhile goes to the same place.
 * That link is on a card the gate shows when the move takes a second or more (flicker check, 1 Jan 2027: shown at once, the
 * card flashed between the waiting view and the sign-in page); until then the waiting view stays, and nothing of the page.
 */
const lane = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...await original<Record<string, unknown>>(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/lib/api", async (original) => ({ ...await original<Record<string, unknown>>(),
  validateSession: async () => { throw new Error("SESSION_REQUIRED"); } }));

import DebatePageGate from "../../apps/ui/app/debate/[id]/DebatePageGate.js";
import NewDebatePageClient from "../../apps/ui/app/new/NewDebatePageClient.js";
import { ModerationNoticesPageClient } from "../../apps/ui/components/ModerationNotices.js";
import { SecuritySettingsPageClient } from "../../apps/ui/components/SecuritySettings.js";
import { SettingsPageClient } from "../../apps/ui/components/SettingsPageClient.js";
import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";
import { V4DebateClient } from "../../apps/ui/components/v4/V4DebateClient.js";
import { V4ReportClient } from "../../apps/ui/components/v4/V4ReportClient.js";
import newDebate from "../../apps/ui/messages/en/newDebate.json" with { type: "json" };
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };

const RUN = "99999999-9999-4999-8999-999999999999";
/** What a page's gate does not read before somebody is signed in. */
const rest = {} as never;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
  lane.replace.mockReset();
  const native = window;
  // The browser's own `replace` cannot be written over, so the page reads a stand-in for the address.
  const location = {
    replace: lane.replace,
    get href() { return native.location.href; },
    get origin() { return native.location.origin; },
    get pathname() { return native.location.pathname; },
    get search() { return native.location.search; },
    get hash() { return native.location.hash; }
  };
  vi.stubGlobal("window", new Proxy(native, {
    get: (target, key) => {
      if (key === "location") return location;
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === "function" && !/^[A-Z]/u.test(String(key)) ? value.bind(target) : value;
    }
  }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

const PAGES: readonly (readonly [address: string, wayBack: string | null, page: () => ReactNode])[] = [
  ["/settings?tab=plan", "/settings?tab=plan", () => <SettingsPageClient {...rest} newDebateCatalog={newDebate} />],
  ["/settings/security", "/settings/security", () => <SecuritySettingsPageClient {...rest} newDebateCatalog={newDebate} />],
  ["/new?topic=Why%20now%3F", "/new?topic=Why%20now%3F", () => <NewDebatePageClient {...rest} catalog={newDebate} />],
  ["/debates?maps=all", "/debates?maps=all", () => <V4AllMaps catalog={v4} newDebateCatalog={newDebate} locale="en" />],
  [`/debates/${RUN}?path=n-1&level=plain`, `/debates/${RUN}?path=n-1&level=plain`, () => <V4DebateClient {...rest} id={RUN} locale="en" catalog={v4} newDebateCatalog={newDebate} />],
  [`/debates/${RUN}/report`, `/debates/${RUN}/report`, () => <V4ReportClient {...rest} id={RUN} locale="en" catalog={v4} newDebateCatalog={newDebate} />],
  // Sign-in returns to neither of these two (lib/returnPath.ts): the plain sign-in page.
  ["/settings/notices", null, () => <ModerationNoticesPageClient />],
  [`/debate/${RUN}`, null, () => <DebatePageGate {...rest} id={RUN} newDebateCatalog={newDebate} />]
];

describe("a signed-in person's pages, opened by somebody who is not signed in", () => {
  it.each(PAGES)("%s", async (address, wayBack, page) => {
    window.history.replaceState(null, "", `${address}#kept-here`);
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root!.render(page()); });
    await act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); });
    const signIn = wayBack === null ? "/login" : `/login?next=${encodeURIComponent(wayBack)}`;
    expect(lane.replace.mock.calls).toEqual([[signIn]]);
    expect(host.querySelector(".st-gate")).toBeNull();
    await act(async () => { await new Promise((done) => setTimeout(done, 1_050)); });
    // The card does not start the move again.
    expect(lane.replace.mock.calls).toEqual([[signIn]]);
    const gate = host.querySelector(".st-gate")!;
    expect(gate.querySelector("a.btn")!.getAttribute("href")).toBe(signIn);
    expect(gate.textContent).toContain(newDebate["newDebate.redirectingToLogIn"]);
    // Nothing of the page itself is beside it.
    expect(host.textContent).toBe(gate.textContent);
  });
});
