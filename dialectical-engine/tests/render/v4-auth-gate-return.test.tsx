// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import newDebateEnglish from "../../apps/ui/messages/en/newDebate.json" with { type: "json" };

/*
 * public-f13 (owner screen review, 3 Nov): a signed-out person who opens a link to a V4 debate (or its report) is sent to sign in with the way back to
 * that page, from its address only, and sign-in accepts it, so they land where the link pointed.
 * The link is on the card the gate shows when the move to the sign-in page takes a second or more (flicker check, 1 Jan 2027:
 * shown at once, the card flashed before the sign-in page), so the test waits that second.
 */
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => { throw new Error("no session"); }
}));

import { AuthGate } from "../../apps/ui/components/AuthGate.js";
import { safeReturnPath } from "../../apps/ui/lib/returnPath.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const RUN = "99999999-9999-4999-8999-999999999999";
let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  window.history.replaceState(null, "", "/");
});

async function signInLinkAt(address: string): Promise<string> {
  window.history.replaceState(null, "", address);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(<AuthGate catalog={newDebateEnglish}>{() => <p>inside</p>}</AuthGate>); });
  await act(async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); });
  await act(async () => { await new Promise((done) => setTimeout(done, 1_050)); });
  const link = [...host.querySelectorAll("a")].find((one) => one.textContent === newDebateEnglish["newDebate.continueToLogIn"])!;
  return link.getAttribute("href")!;
}

describe("signing in from a V4 page comes back to it", () => {
  it.each([
    [`/debates/${RUN}?level=plain`],
    [`/debates/${RUN}/report`]
  ])("%s", async (address) => {
    const href = await signInLinkAt(address);
    expect(href).toBe(`/login?next=${encodeURIComponent(address)}`);
    expect(host!.textContent).not.toContain("inside");
    // Sign-in takes it as it is.
    expect(safeReturnPath(new URL(href, "https://example.test").searchParams.get("next"))).toBe(address);
  });

  it("a fragment never travels in the way back", async () => {
    const href = await signInLinkAt(`/debates/${RUN}#private`);
    expect(href).toBe(`/login?next=${encodeURIComponent(`/debates/${RUN}`)}`);
  });
});
