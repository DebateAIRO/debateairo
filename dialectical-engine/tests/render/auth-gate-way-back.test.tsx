// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * V4 review ask-f1: a stranger sent to sign in from the new ask page never came back to it (the gate sent everyone to a
 * bare /login, which landed on the old new-debate page). The gate now sends people to sign in with the way back to the
 * page they were on, query included, so a question handed in by a link and the reading level come back too. A page sign-in
 * cannot return to gets the plain sign-in page, which lands on the new ask page.
 *
 * V4 screen review, 3 Nov (map-f6, wait-f1): a page behind AuthGate that finds the person signed out sends them to the
 * sign-in page WITH the way back (its path and query), so after signing in they land on the same question. The sign-in
 * page keeps only a path on this site (lib/returnPath.ts). While the session is checked, a page may show its own look
 * (the V4 map page's grey outline) instead of "Checking session…", through the legal check as well.
 *
 * Flicker check, 1 Jan 2027: the gate draws the legal gate from its first render and that gate holds the waiting view while
 * the session is checked (one element through both checks), so the stand-in below does the same. And a signed-out visitor
 * is sent on at once while the waiting view stays; the card with the link is only for a move that takes a second or more
 * (drawn at once it flashed between the waiting line and the sign-in page), so the tests let that second pass.
 */
const state = vi.hoisted(() => ({ replace: vi.fn(), validate: vi.fn() }));
vi.mock("@/lib/api", () => ({ COOKIE_SESSION_MARKER: "cookie-session", validateSession: () => state.validate() }));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationRequired: async () => false, ageConfirmationHref: (next: string) => next }));
vi.mock("@/components/billing/LegalAcceptGate", async () => {
  const { GateWaiting } = await import("../../apps/ui/components/GateWaiting.js");
  return {
    LegalAcceptGate: ({ children, checkingView, sessionPending, catalog }: { children: ReactNode; checkingView?: ReactNode; sessionPending?: boolean; catalog?: Record<string, string> }) => (
      <div className="legalStandIn">{sessionPending ? checkingView ?? <GateWaiting catalog={catalog} /> : <>{checkingView}{children}</>}</div>
    )
  };
});

import { AuthGate } from "../../apps/ui/components/AuthGate.js";

let root: Root | null = null;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  state.replace.mockReset();
  state.validate.mockReset().mockRejectedValue(new Error("SESSION_REQUIRED"));
  const native = window;
  const location = {
    get href() { return native.location.href; },
    get origin() { return native.location.origin; },
    get pathname() { return native.location.pathname; },
    get search() { return native.location.search; },
    get hash() { return native.location.hash; },
    replace: state.replace
  };
  vi.stubGlobal("window", new Proxy(native, {
    get(target, key) {
      if (key === "location") return location;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" && ["addEventListener", "removeEventListener", "dispatchEvent", "getComputedStyle", "setTimeout", "clearTimeout"].includes(String(key))
        ? value.bind(target) : value;
    }
  }));
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mountAt(address: string, node: ReactNode): Promise<HTMLElement> {
  window.history.replaceState(null, "", address);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(node);
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  });
  return host;
}

const signedOutAt = (address: string) => mountAt(address, <AuthGate>{() => <p>the page</p>}</AuthGate>);

/** The move to the sign-in page has taken a second: the gate now says so, with its own link. */
const aSecondLater = (): Promise<void> => act(async () => { vi.advanceTimersByTime(1_000); });

/** The session read waits until the test settles it (map-f6: what shows while it is checked). */
function heldSession(): (ok: boolean) => Promise<void> {
  let settle: ((ok: boolean) => void) | null = null;
  state.validate.mockImplementation(() => new Promise<void>((done, fail) => {
    settle = (ok: boolean) => (ok ? done() : fail(new Error("signed out")));
  }));
  return async (ok: boolean) => {
    await act(async () => {
      settle?.(ok);
      for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
    });
  };
}

const DEBATE = "/debates/11111111-1111-4111-8111-111111111111?path=n-renew&level=plain";

describe("AuthGate sends a signed-out visitor to sign in with the way back", () => {
  it.each([
    ["/debates", "/login?next=%2Fdebates"],
    ["/debates?topic=Why%20now%3F&level=plain", `/login?next=${encodeURIComponent("/debates?topic=Why%20now%3F&level=plain")}`],
    ["/settings", "/login?next=%2Fsettings"],
    // public-f13: a V4 debate's map is on the return list too; the classic debate page is not, so it gets the plain page.
    ["/debates/11111111-1111-4111-8111-111111111111", "/login?next=%2Fdebates%2F11111111-1111-4111-8111-111111111111"],
    ["/debate/11111111-1111-4111-8111-111111111111", "/login"]
  ])("from %s to %s, by the redirect and by the link shown meanwhile", async (address, href) => {
    const host = await signedOutAt(address);
    expect(state.replace.mock.calls).toEqual([[href]]);
    // The waiting line stays while the move is under way: no card flashes before the sign-in page.
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector('[role="status"] svg.spin')).not.toBeNull();
    await aSecondLater();
    expect(host.querySelector("a")?.getAttribute("href")).toBe(href);
    // The card does not start the move a second time.
    expect(state.replace.mock.calls).toEqual([[href]]);
    expect(host.textContent).not.toContain("the page");
  });

  it("shows the page and sends nobody away once the session is valid", async () => {
    state.validate.mockResolvedValue(undefined);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ status: "not_required" }), { status: 200 }));
    const host = await signedOutAt("/debates");
    expect(state.replace).not.toHaveBeenCalled();
    expect(host.textContent).toContain("the page");
  });

  it("map-f6: shows the page's own look while the session is checked, and the old line when the page gives none", async () => {
    heldSession();
    const page = await mountAt(DEBATE,
      <AuthGate catalog={{ "newDebate.checkingSession": "Checking session…" }} checkingView={<p className="outline">grey outline</p>}>
        {() => <p>inside</p>}
      </AuthGate>);
    expect(page.querySelector(".outline")?.textContent).toBe("grey outline");
    expect(page.textContent).not.toContain("Checking session…");
    await act(async () => root?.unmount());
    root = null;
    const plain = await mountAt(DEBATE, <AuthGate catalog={{ "newDebate.checkingSession": "Checking session…" }}>{() => <p>inside</p>}</AuthGate>);
    expect(plain.textContent).toContain("Checking session…");
  });

  it("wait-f1: signed out, the way to sign in carries the way back to this question, its open path and level included", async () => {
    const settle = heldSession();
    const page = await mountAt(DEBATE, <AuthGate catalog={{ "newDebate.continueToLogIn": "Continue to log in" }}>{() => <p>inside</p>}</AuthGate>);
    await settle(false);
    await aSecondLater();
    const link = page.querySelector("a")!;
    expect(link.textContent).toBe("Continue to log in");
    expect(link.getAttribute("href")).toBe(`/login?next=${encodeURIComponent(DEBATE)}`);
    expect(state.replace.mock.calls).toEqual([[`/login?next=${encodeURIComponent(DEBATE)}`]]);
    expect(page.textContent).not.toContain("inside");
  });

  it("map-f6: signed in, the page shows, and the legal check gets the same look while it reads", async () => {
    const settle = heldSession();
    const page = await mountAt(DEBATE, <AuthGate checkingView={<p className="outline">grey outline</p>}>{() => <p>inside</p>}</AuthGate>);
    await settle(true);
    expect(page.querySelector(".legalStandIn .outline")).not.toBeNull();
    expect(page.textContent).toContain("inside");
  });
});
