// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import romanianAuth from "../../apps/ui/messages/ro/auth.json" with { type: "json" };
import { AuthCatalogProvider } from "../../apps/ui/components/AuthCatalogProvider.js";
import { CodesCardLater } from "../../apps/ui/components/auth/CodesCardLater.js";
import { SocialCompleteFlow } from "../../apps/ui/components/auth/SocialCompleteFlow.js";
import { SignInWindowCloser } from "../../apps/ui/components/auth/SignInWindowCloser.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { V4DeletePrivate } from "../../apps/ui/components/v4/V4DeletePrivate.js";
import { V4DigCheck } from "../../apps/ui/components/v4/V4DigCheck.js";
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { V4PrivateCopyDelete } from "../../apps/ui/components/v4/V4PrivateCopyDelete.js";
import { codesCardDue, codesCardOwed } from "../../apps/ui/lib/codesCardLater.js";
import { closeSignInWindow, confirmationRanOut, GOES_BY_ITSELF_MS, goesByItself, signInHasEnded, whoIsSignedIn } from "../../apps/ui/lib/signInWindow.js";
import { digCheckReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { click, input, mount, unmount } from "./task11-harness.js";

/** What the page's own client sends (it takes the browser's fetch as the page loads, so the stand-in is there first). */
const net = vi.hoisted(() => {
  const net = { asked: [] as string[], answer: (_address: string): Response => new Response(null, { status: 204 }), session: (): Response => new Response(null, { status: 503 }) };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    if (address === "/api/v1/session") return net.session();
    net.asked.push(`${init?.method ?? "GET"} ${address}`);
    return net.answer(address);
  }) as typeof fetch;
  return net;
});
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * The small sign-in window over the page (V4SignInWindow.tsx), through the four places that use it: the site's own sign-in page opens
 * beside the page, the page and everything typed on it stay, and only the page's own account, by the server's word, lets the request go on.
 * The stand-in server below answers by who is signed in on this browser, as the real one does: 401 to nobody, 404 to another account, and
 * the account's own id to the read that says who is signed in.
 */

const RUN = "11111111-1111-4111-8111-111111111111";
const PAGE = "22222222-2222-4222-8222-222222222222";
const HERE = `/debates/${RUN}`;
const C = v4 as Record<string, string>;
const P = publicCatalog as Record<string, string>;
const TITLE = "Sign in to go on";
const TEXT = "You were signed out. Everything on this page stays as it is.";
const OTHER = "This page belongs to another account, so nothing was sent. Sign in with that account to go on.";
const RAN_OUT = "Your security confirmation is good for five minutes, and it ran out. Confirm once more and we go on.";
const PASSWORD_WAY = auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", ");

const cleanups: Array<() => void | Promise<void>> = [];
let cookies: Readonly<{ drop(): void }> | null = null;
/** Who is signed in on this browser. */
let who: "OWNER" | "OTHER" | null = null;
const signedIn = (account: typeof who): void => {
  who = account;
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies();
};

const ACCOUNT = { OWNER: "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", OTHER: "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } as const;
const sessionAnswer = (): Response => (who === null ? Response.json({ error: "SESSION_REQUIRED" }, { status: 401 })
  : Response.json({ asker_id: ACCOUNT[who], session_id: PAGE, caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false }));

const http = (status: number, serverCode: string | null) => new ContractHttpError((status === 401 ? "SESSION_REQUIRED" : "HTTP_ERROR") as never, status, "x", serverCode);
/** The code the browser holds is refused, and the sign-in is over: the contract client's own word for an ended sign-in. */
const codeRefused = () => new ContractHttpError("SESSION_REQUIRED", 403, "x", "CSRF_VALIDATION_FAILED");
/** What the real server does before any route's own work. */
const mine = <T,>(answer: () => T | Promise<T>) => vi.fn(async (...given: unknown[]): Promise<T> => {
  void given;
  if (who === null) throw http(401, "SESSION_REQUIRED");
  if (who === "OTHER") throw http(404, "RUN_NOT_FOUND");
  return answer();
});
const signedInOnly = <T,>(answer: (...given: never[]) => T | Promise<T>) => vi.fn(async (...given: unknown[]): Promise<T> => {
  if (who === null) throw http(401, "SESSION_REQUIRED");
  return answer(...given as never[]);
});

const grantOf = (action: string, token: string) => ({ status: "step_up_complete", csrf_token: "c".repeat(43),
  step_up_grant: { action, target_run_id: RUN, token, expires_at: new Date(Date.now() + 300_000).toISOString() } });
function clientFor(action: "PUBLISH" | "DELETE_PRIVATE_DEBATE", over: Record<string, unknown> = {}) {
  let given = 0;
  return {
    readRunVisibility: mine(() => ({ state: "PRIVATE", public_ref: null, may_publish: true })),
    readAccountEmail: signedInOnly(() => ({ email: "ana@example.com", recovery_email: null, pending: null, pseudonym: "QuietHeron" })),
    authMethods: signedInOnly(() => ({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] })),
    stepUp: signedInOnly(() => { given += 1; return grantOf(action, String(given).repeat(43)); }),
    publishRun: mine(() => ({ state: "PUBLISHED", public_ref: PAGE })),
    deletePrivateDebate: mine(() => ({ status: "CLEANED" })),
    deletePrivateCopy: mine(() => ({ state: "DELETED", dig_count: 1 })),
    ...over
  };
}

/** The small window as the page holds it. */
type Small = { closed: boolean; close: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn>; location: { pathname: string; href: string; replace: ReturnType<typeof vi.fn> } };
let opened: Array<Readonly<{ url: string; name: string; look: string; small: Small }>> = [];
const smallWindow = (url: string): Small => {
  const small: Small = { closed: false, close: vi.fn(() => { small.closed = true; }), focus: vi.fn(),
    location: { pathname: url === "" ? "blank" : new URL(url, "https://site.test").pathname, href: url === "" ? "about:blank" : url, replace: vi.fn((to: string) => {
      small.location.pathname = new URL(to, "https://site.test").pathname; small.location.href = to;
    }) } };
  return small;
};

beforeEach(() => {
  opened = [];
  window.name = "";
  net.session = sessionAnswer;
  net.answer = () => new Response(null, { status: 204 });
  window.history.replaceState(null, "", HERE);
  vi.spyOn(window, "open").mockImplementation((url, name, look) => {
    const small = smallWindow(String(url));
    opened.push({ url: String(url), name: String(name), look: String(look), small });
    return small as never;
  });
  signedIn("OWNER");
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  signedIn(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const press = async (selector: string) => {
  // A press puts the focus on the button first, as a browser does; a bare click() would not.
  await act(async () => {
    const button = document.querySelector<HTMLElement>(selector)!;
    button.focus();
    button.click();
  });
  await settle();
};
const windowDialog = () => document.querySelector<HTMLElement>("[data-sign-in-window]");
const words = () => windowDialog()?.textContent ?? "";
/** The person signs in in the small window: its page announces the change to every tab. */
const signsIn = async (account: "OWNER" | "OTHER") => {
  signedIn(account);
  await act(async () => { announceSessionChange(); });
  await settle();
};
const show = async (view: React.ReactNode) => {
  const { host, root } = await mount(view);
  cleanups.push(() => unmount(root, host));
  await settle();
  return host;
};
/** Confirms with a password and code. */
const prove = async () => {
  await click(document.body, PASSWORD_WAY);
  await input(document.body, "[name=security-password]", "test-password");
  await input(document.body, "[name=security-code]", "123456");
  await settle();
};

const showDelete = async (client: ReturnType<typeof clientFor>) => {
  const onDeleted = vi.fn();
  const host = await show(<V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never} onDeleted={onDeleted} retryMs={0} />);
  return { host, onDeleted };
};
const deleteUntilConfirm = async () => {
  await press("[data-delete-private-open]");
  await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
  await press("[data-delete-private-press]");
};

describe("Delete, the sign-in ended while the page was open", () => {
  it("before the press: the window opens over the page, and the same account goes straight on to the warning", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { onDeleted } = await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("SIGNED_OUT");
    expect(windowDialog()!.querySelector("h2")!.textContent).toBe(TITLE);
    expect(words()).toContain(TEXT);
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    // Nothing opens without a press of the person's.
    expect(opened).toHaveLength(0);
    await press("[data-sign-in-window-open]");
    expect(opened.map(({ url, name, look }) => [url, name, look])).toEqual([[`/login?next=${encodeURIComponent(HERE)}`, "debateai-sign-in", "popup,width=480,height=760"]]);
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    expect(opened[0]!.small.close).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it.each([["the sign-in ended (401)", () => http(401, "SESSION_REQUIRED")], ["a security code with no newer one", codeRefused]])(
    "on the delete itself, %s: after the same account's sign-in it asks the confirmation once more, then deletes once", async (_name, refusal) => {
      const client = clientFor("DELETE_PRIVATE_DEBATE");
      client.deletePrivateDebate = vi.fn().mockImplementationOnce(async () => { signedIn(null); throw refusal(); }).mockResolvedValue({ status: "CLEANED" });
      const { onDeleted } = await showDelete(client);
      await deleteUntilConfirm();
      await prove();
      expect(words()).toContain(TITLE);
      expect(document.querySelector("[data-delete-private-refused]")).toBeNull();
      await press("[data-sign-in-window-open]");
      await signsIn("OWNER");
      expect(document.querySelector("[data-delete-private-step=CONFIRM]")).not.toBeNull();
      expect(document.querySelector("[data-confirmation-ran-out]")).toBeNull();
      await prove();
      expect(client.deletePrivateDebate.mock.calls).toEqual([[RUN, "1".repeat(43)], [RUN, "2".repeat(43)]]);
      expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DONE");
    });

  it("another account: nothing is sent and the page says whose it is; Sign out signs that account out and only that, and the right one goes on", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    net.asked.length = 0;
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-window-open]");
    await signsIn("OTHER");
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("OTHER_ACCOUNT");
    expect(windowDialog()!.querySelector("[role=alert]")!.textContent).toBe(OTHER);
    expect(words()).not.toContain(TEXT);
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(client.stepUp).not.toHaveBeenCalled();
    // Nothing here says "Sign in" and signs somebody out instead.
    expect(document.querySelector("[data-sign-in-window-open]")).toBeNull();
    expect(net.asked).toEqual([]);
    const signOut = document.querySelector<HTMLButtonElement>("[data-sign-in-window-sign-out]")!;
    expect(signOut.textContent).toBe("Sign out");
    await press("[data-sign-in-window-sign-out]");
    expect(net.asked).toEqual(["POST /api/v1/auth/logout"]);
    expect(opened).toHaveLength(1);
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("SIGNED_OUT");
    expect(words()).toContain(TEXT);
    expect(document.activeElement).toBe(windowDialog()!.querySelector("h2"));
    await press("[data-sign-in-window-open]");
    expect(opened).toHaveLength(2);
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it("signing the other account out fails: the site's own sentence, nobody is signed out, and it can be pressed again", async () => {
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    signedIn(null);
    await press("[data-delete-private-open]");
    await signsIn("OTHER");
    net.answer = () => new Response(null, { status: 503 });
    await press("[data-sign-in-window-sign-out]");
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("OTHER_ACCOUNT");
    expect(document.querySelector("[data-sign-in-window-sign-out-failed]")!.textContent).toBe("Signing out did not complete. Please try again.");
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    await press("[data-sign-in-window-sign-out]");
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("SIGNED_OUT");
    expect(document.querySelector("[data-sign-in-window-sign-out-failed]")).toBeNull();
  });

  it("the other account signs out in another tab: the ordinary sign-in is asked", async () => {
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    signedIn(null);
    await press("[data-delete-private-open]");
    await signsIn("OTHER");
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("SIGNED_OUT");
  });

  it("the debate went meanwhile: its own person is never told it is another account's, and is signed out by nothing", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { host } = await showDelete(client);
    net.asked.length = 0;
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-window-open]");
    client.readRunVisibility.mockImplementation(async () => { throw http(404, "RUN_NOT_FOUND"); });
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-refused=READ_FAILED]")).not.toBeNull();
    expect(host.textContent).not.toContain(OTHER);
    expect(net.asked).toEqual([]);
  });

  it("a page whose own account is not known sends nothing by itself: the dialog closes, and the next press goes", async () => {
    net.session = () => new Response(null, { status: 503 });
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    net.session = sessionAnswer;
    signedIn(null);
    await press("[data-delete-private-open]");
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    await press("[data-delete-private-open]");
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it("closed by the person: nothing was deleted, and the line is as it was", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { host } = await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-window-close]");
    expect(windowDialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-said]")!.textContent).toBe(C["v4.deletePrivate.cancelled"]);
    expect(host.querySelector("[data-delete-private-open]")).not.toBeNull();
  });

  it("a sign-in made in another tab meanwhile needs no window at all", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    client.readRunVisibility.mockRejectedValueOnce(http(401, "SESSION_REQUIRED"));
    await press("[data-delete-private-open]");
    expect(windowDialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it("the page's own first read opens no window", async () => {
    signedIn(null);
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    expect(windowDialog()).toBeNull();
  });

  it("a browser that refuses the small window follows the link into a new tab instead: the page is never left", async () => {
    vi.mocked(window.open).mockReturnValue(null);
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    signedIn(null);
    await press("[data-delete-private-open]");
    const link = document.querySelector<HTMLAnchorElement>("[data-sign-in-window-open]")!;
    expect([link.target, link.getAttribute("href")]).toEqual(["debateai-sign-in", `/login?next=${encodeURIComponent(HERE)}`]);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    const stop = (one: Event) => { expect(one.defaultPrevented).toBe(false); one.preventDefault(); };
    window.addEventListener("click", stop, { once: true });
    await act(async () => { link.dispatchEvent(event); });
    expect.assertions(2);
  });
});

describe("Delete, the confirmation ran out", () => {
  it("says so above the check and asks it once more, then deletes", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const now = Date.now();
    client.deletePrivateDebate = vi.fn().mockImplementationOnce(async () => {
      vi.spyOn(Date, "now").mockReturnValue(now + 301_000);
      throw http(404, "NOT_FOUND");
    }).mockResolvedValue({ status: "CLEANED" });
    const { onDeleted } = await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    expect(document.querySelector("[data-confirmation-ran-out]")!.textContent).toBe(RAN_OUT);
    expect(document.querySelector("[data-delete-private-step=CONFIRM]")).not.toBeNull();
    await prove();
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DONE");
  });

  it("the same answer within the five minutes is not said to have run out", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE", { deletePrivateDebate: vi.fn().mockRejectedValue(http(404, "NOT_FOUND")) });
    await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    expect(document.querySelector("[data-confirmation-ran-out]")).toBeNull();
    expect(document.querySelector("[data-delete-private-refused=UNCONFIRMED]")).not.toBeNull();
  });
});

describe("the security check itself, the sign-in ended during it", () => {
  it("its reading goes on by itself after the sign-in", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { onDeleted } = await showDelete(client);
    await press("[data-delete-private-open]");
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    signedIn(null);
    await press("[data-delete-private-press]");
    expect(words()).toContain(TITLE);
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    await prove();
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DONE");
  });

  it("a password and code given for the ended sign-in are never sent again: the check starts afresh", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    client.stepUp.mockImplementationOnce(async () => { signedIn(null); throw codeRefused(); });
    const { onDeleted } = await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    expect(words()).toContain(TITLE);
    await signsIn("OWNER");
    expect(client.stepUp).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[name=security-password]")).toBeNull();
    await prove();
    expect(client.stepUp).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DONE");
  });

  it("a wrong password is a wrong password: no window", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    client.stepUp.mockRejectedValueOnce(new ContractHttpError("SESSION_REQUIRED", 401, "x", "AUTH_CREDENTIALS_INVALID"));
    await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    expect(windowDialog()).toBeNull();
    expect(document.body.textContent).toContain(auth["auth.security.wrongPassword"]);
  });

  it("the window closed: the whole dialog closes, and nothing was deleted", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { host } = await showDelete(client);
    await press("[data-delete-private-open]");
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    signedIn(null);
    await press("[data-delete-private-press]");
    await press("[data-sign-in-window-close]");
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    expect(host.querySelector("[data-delete-private-said]")!.textContent).toBe(C["v4.deletePrivate.cancelled"]);
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
  });
});

describe("Make public", () => {
  const showPublic = async (client: ReturnType<typeof clientFor>) => {
    const onPublished = vi.fn();
    const placeRef = { current: null };
    const host = await show(<V4MakePublic runId={RUN} catalog={C} client={client as never} onPublished={onPublished} onRemoved={vi.fn()} placeRef={placeRef} />);
    return { host, onPublished };
  };

  it("the press after the sign-in ended: the window, then the warning with the pen name, and the publish goes on", async () => {
    const client = clientFor("PUBLISH");
    const { onPublished } = await showPublic(client);
    signedIn(null);
    await press("[data-make-public-open]");
    expect(words()).toContain(TITLE);
    expect(document.querySelectorAll("[data-sign-in-window]")).toHaveLength(1);
    await signsIn("OWNER");
    expect(document.querySelector("[data-make-public-step=WARN]")!.textContent).toContain("QuietHeron");
    await press("[data-make-public-press]");
    await prove();
    expect(client.publishRun).toHaveBeenCalledExactlyOnceWith(RUN, "1".repeat(43));
    expect(onPublished).toHaveBeenCalledTimes(1);
  });

  it.each([["401", () => http(401, "SESSION_REQUIRED")], ["a security code with no newer one", codeRefused]])(
    "the publish itself refused for an ended sign-in (%s): one more confirmation, one publish, and never \"not accepted\"", async (_name, refusal) => {
      const client = clientFor("PUBLISH");
      client.publishRun = vi.fn().mockImplementationOnce(async () => { signedIn(null); throw refusal(); }).mockResolvedValue({ state: "PUBLISHED", public_ref: PAGE });
      const { onPublished } = await showPublic(client);
      await press("[data-make-public-open]");
      await press("[data-make-public-press]");
      await prove();
      expect(words()).toContain(TITLE);
      expect(document.body.textContent).not.toContain(C["v4.makePublic.notAccepted"]);
      await signsIn("OWNER");
      expect(document.querySelector("[data-make-public-step=CONFIRM]")).not.toBeNull();
      await prove();
      expect(client.publishRun).toHaveBeenCalledTimes(2);
      expect(onPublished).toHaveBeenCalledTimes(1);
    });

  it("another account signs in: nothing is published, and closing leaves the mark as it was", async () => {
    const client = clientFor("PUBLISH");
    const { host } = await showPublic(client);
    signedIn(null);
    await press("[data-make-public-open]");
    await signsIn("OTHER");
    expect(windowDialog()!.querySelector("[role=alert]")!.textContent).toBe(OTHER);
    await press("[data-sign-in-window-close]");
    expect(client.publishRun).not.toHaveBeenCalled();
    expect(host.querySelector("[data-make-public-said]")!.textContent).toBe(C["v4.makePublic.cancelled"]);
    expect(host.querySelector("[data-make-public-open]")).not.toBeNull();
  });

  it("the confirmation ran out during the press: said, asked once more, published", async () => {
    const client = clientFor("PUBLISH");
    const now = Date.now();
    client.publishRun = vi.fn().mockImplementationOnce(async () => { vi.spyOn(Date, "now").mockReturnValue(now + 301_000); throw http(404, "RUN_NOT_FOUND"); })
      .mockResolvedValue({ state: "PUBLISHED", public_ref: PAGE });
    const { onPublished } = await showPublic(client);
    await press("[data-make-public-open]");
    await press("[data-make-public-press]");
    await prove();
    expect(document.querySelector("[data-confirmation-ran-out]")!.textContent).toBe(RAN_OUT);
    await prove();
    expect(client.publishRun).toHaveBeenCalledTimes(2);
    expect(onPublished).toHaveBeenCalledTimes(1);
  });
});

describe("the Delete of a private copy", () => {
  const showCopy = async (client: ReturnType<typeof clientFor>) => {
    const onDeleted = vi.fn();
    const onRefused = vi.fn();
    await show(<V4PrivateCopyDelete publicRef={PAGE} deleteTarget={RUN} digRunning={false} catalog={C} client={client as never} onDeleted={onDeleted} onRefused={onRefused} />);
    await press("[data-private-copy-delete-open]");
    await act(async () => document.querySelector<HTMLInputElement>("[data-private-copy-delete-ack]")!.click());
    await press("[data-private-copy-delete-press]");
    return { onDeleted, onRefused };
  };

  it("an ended sign-in: the window, the same account by the server's word, one more confirmation, one delete", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    client.deletePrivateCopy = vi.fn().mockImplementationOnce(async () => { signedIn(null); throw http(401, "SESSION_REQUIRED"); }).mockResolvedValue({ state: "DELETED", dig_count: 1 });
    const { onDeleted, onRefused } = await showCopy(client);
    await prove();
    expect(words()).toContain(TITLE);
    await signsIn("OTHER");
    expect(words()).toContain(OTHER);
    expect(client.deletePrivateCopy).toHaveBeenCalledTimes(1);
    await signsIn("OWNER");
    // Never by a read of the copy's first dig: a review may have hidden it, and then its own person is refused it too.
    expect(client.readRunVisibility).not.toHaveBeenCalled();
    await prove();
    expect(client.deletePrivateCopy).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DELETED");
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("a confirmation that ran out is said and asked once more; one that did not is refused in the old sentence", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const now = Date.now();
    client.deletePrivateCopy = vi.fn().mockImplementationOnce(async () => { vi.spyOn(Date, "now").mockReturnValue(now + 301_000); return { state: "NOT_CONFIRMED", dig_count: 1 }; })
      .mockResolvedValue({ state: "NOT_CONFIRMED", dig_count: 1 });
    await showCopy(client);
    await prove();
    expect(document.querySelector("[data-confirmation-ran-out]")!.textContent).toBe(RAN_OUT);
    await prove();
    expect(document.querySelector("[data-private-copy-delete-refused=NOT_CONFIRMED]")).not.toBeNull();
  });
});

describe("a dig's words", () => {
  const TYPED = "The dig looked at small towns. A driver says the bus runs emptier.";
  const showDig = async () => {
    const client = {
      readOwnDigCheck: mine(() => digCheckReadOf("REFUSED")),
      sendDigCheckVersion: mine((): unknown => ({ state: "CHECKING", round: 2 }))
    };
    const host = await show(<V4DigCheck runId={RUN} publicRef={PAGE} noteState="KEPT_PRIVATE" catalog={C} locale="en" client={client as never} recheckMs={60_000} />);
    await press("[data-dig-check-text=summary] [data-dig-check-choice=OWN]");
    const field = host.querySelector<HTMLTextAreaElement>("[data-dig-check-text=summary] [data-dig-check-own]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, TYPED);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return { host, client };
  };
  const typed = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>("[data-dig-check-text=summary] [data-dig-check-own]")!.value;

  it("the same account signs in: the same version goes by itself, with the words as typed", async () => {
    const { host, client } = await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    expect(words()).toContain(TITLE);
    expect(typed(host)).toBe(TYPED);
    // Over the whole page: inside the form's card, which moves, it would be held to the card.
    expect(document.querySelector("[data-sign-in-window-scrim]")!.parentElement).toBe(document.body);
    await press("[data-sign-in-window-open]");
    await signsIn("OWNER");
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(2);
    expect(client.sendDigCheckVersion.mock.calls[1]).toEqual(client.sendDigCheckVersion.mock.calls[0]);
    expect(JSON.stringify(client.sendDigCheckVersion.mock.calls[1])).toContain(TYPED);
    expect(host.textContent).toContain(C["v4.digCheck.sent"]);
  });

  it("another account signs in: nothing is sent, and the words are still there after closing", async () => {
    const { host, client } = await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    await signsIn("OTHER");
    expect(words()).toContain(OTHER);
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
    await press("[data-sign-in-window-close]");
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
    expect(typed(host)).toBe(TYPED);
    expect(host.querySelector("[data-dig-check-form-error=SIGNED_OUT]")).not.toBeNull();
  });

  it.each([["just within half an hour", GOES_BY_ITSELF_MS, 2], ["later than that", GOES_BY_ITSELF_MS + 1, 1]] as const)(
    "the sign-in comes %s after the press", async (_name, waited, sends) => {
      const { host, client } = await showDig();
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      signedIn(null);
      await press("[data-dig-check-send]");
      clock.mockReturnValue(now + waited);
      await signsIn("OWNER");
      expect(windowDialog()).toBeNull();
      expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(sends);
      if (sends === 2) return;
      // The words stay, nothing says they are signed out, and Send is there, in focus, to press again.
      expect(typed(host)).toBe(TYPED);
      expect(host.querySelector("[data-dig-check-form-error]")).toBeNull();
      expect(document.activeElement).toBe(host.querySelector("[data-dig-check-send]"));
      await press("[data-dig-check-send]");
      expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(2);
      expect(client.sendDigCheckVersion.mock.calls[1]).toEqual(client.sendDigCheckVersion.mock.calls[0]);
    });

  it("the person left the page while the dialog was up: a later sign-in sends nothing", async () => {
    const { client } = await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    await cleanups.pop()!();
    expect(windowDialog()).toBeNull();
    await signsIn("OWNER");
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
  });

  it("the small window cannot close itself: the words go all the same", async () => {
    const { host, client } = await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    await press("[data-sign-in-window-open]");
    // It went on to another site and back: this page may not look at it or close it.
    Object.defineProperty(opened[0]!.small, "location", { get: () => { throw new DOMException("denied", "SecurityError"); } });
    await signsIn("OWNER");
    expect(opened[0]!.small.closed).toBe(false);
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain(C["v4.digCheck.sent"]);
  });

  it("nothing typed is written to the browser's storage or put in the window's address", async () => {
    await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    await press("[data-sign-in-window-open]");
    expect(JSON.stringify({ ...window.sessionStorage, ...window.localStorage })).not.toContain("bus runs emptier");
    expect(opened[0]!.url).not.toContain("bus");
  });
});

describe("who is signed in, by the server's word", () => {
  it("the page's account, another, nobody, or not known", async () => {
    const named = (account: string) => async () => ({ asker_id: account });
    expect(await whoIsSignedIn(named(ACCOUNT.OWNER), ACCOUNT.OWNER)).toBe("SAME");
    expect(await whoIsSignedIn(named(ACCOUNT.OTHER), ACCOUNT.OWNER)).toBe("OTHER");
    expect(await whoIsSignedIn(named(ACCOUNT.OWNER), null)).toBe("SOMEBODY");
    expect(await whoIsSignedIn(async () => { throw http(401, "SESSION_REQUIRED"); }, ACCOUNT.OWNER)).toBe("NOBODY");
    // No refusal of another kind says another account is signed in.
    for (const failure of [http(404, "RUN_NOT_FOUND"), http(503, null), new Error("no connection")]) {
      expect(await whoIsSignedIn(async () => { throw failure; }, ACCOUNT.OWNER)).toBe("UNKNOWN");
    }
    signedIn(null);
    const read = vi.fn(named(ACCOUNT.OWNER));
    expect(await whoIsSignedIn(read, ACCOUNT.OWNER)).toBe("NOBODY");
    expect(read).not.toHaveBeenCalled();
  });

  it("an answer that could not be had is asked for again by itself, and nothing is sent meanwhile", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    net.session = () => { net.session = sessionAnswer; return new Response(null, { status: 503 }); };
    await signsIn("OWNER");
    expect(windowDialog()).not.toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1100)); });
    await settle();
    expect(windowDialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it("a refused code is an ended sign-in only when the server says the sign-in is over", async () => {
    const { contractClient } = await import("../../apps/ui/lib/contractClient.js");
    const written = vi.spyOn(document, "cookie", "set").mockImplementation(() => undefined);
    net.answer = () => Response.json({ error: "CSRF_VALIDATION_FAILED" }, { status: 403 });
    const failureNow = () => contractClient.deletePrivateDebate(RUN, "g".repeat(43)).catch((error: unknown) => error);
    // The site's own address set wrongly: the sign-in stands, so no dialog asks for one, and the browser keeps what it holds.
    expect(signInHasEnded(await failureNow())).toBe(false);
    expect(written).not.toHaveBeenCalled();
    net.session = () => Response.json({ error: "SESSION_REQUIRED" }, { status: 401 });
    expect(signInHasEnded(await failureNow())).toBe(true);
  });

  it("a request goes by itself for half an hour after its press, and not when the clock went back", () => {
    expect(GOES_BY_ITSELF_MS).toBe(1_800_000);
    expect([goesByItself(1000, 1000), goesByItself(1000, 1_801_000), goesByItself(1000, 1_801_001), goesByItself(1000, 999)]).toEqual([true, true, false, false]);
  });

  it("an ended sign-in is told from every other refusal", () => {
    for (const [failure, ended] of [
      [http(401, "SESSION_REQUIRED"), true], [http(401, null), true], [http(409, "COOKIE_SESSION_REQUIRED"), true], [codeRefused(), true],
      [http(401, "AUTH_CREDENTIALS_INVALID"), false], [http(403, "CSRF_VALIDATION_FAILED"), false], [http(403, "OPERATOR_REQUIRED"), false],
      [http(404, "NOT_FOUND"), false], [new Error("x"), false]
    ] as const) expect(signInHasEnded(failure), JSON.stringify(failure)).toBe(ended);
  });

  it("a confirmation runs out by the time since it was given", () => {
    expect(confirmationRanOut(0, 289_999)).toBe(false);
    expect(confirmationRanOut(0, 290_000)).toBe(true);
  });
});

describe("closing the small window", () => {
  it("the page closes it on the sign-in page only: a window that went on to a new account stays", () => {
    const onLogin = smallWindow("/login?next=%2F");
    const elsewhere = smallWindow("/social/complete");
    const away = { closed: false, close: vi.fn(), get location(): never { throw new DOMException("denied", "SecurityError"); } };
    closeSignInWindow(onLogin as never);
    closeSignInWindow(elsewhere as never);
    expect(() => closeSignInWindow(away as never)).not.toThrow();
    expect(onLogin.close).toHaveBeenCalledTimes(1);
    expect(elsewhere.close).not.toHaveBeenCalled();
    expect(away.close).not.toHaveBeenCalled();
  });

  /** Another page of the site in this browser, on the channel: what it hears, and what it answers "who-waits" with. */
  const otherPage = (answer: string | null) => {
    const channel = new BroadcastChannel("debateai.sign-in-window");
    const heard: unknown[] = [];
    channel.onmessage = (event) => { heard.push(event.data); if (event.data === "who-waits" && answer !== null) channel.postMessage(answer); };
    cleanups.push(() => channel.close());
    return { channel, heard };
  };
  const breathe = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
  const OURS = "debateai-sign-in";

  it.each([
    ["the small window, a page waiting", OURS, "/login?next=%2F", "page-waits", "OWNER", 1],
    ["the small window, no page waiting any more", OURS, "/login", null, "OWNER", 0],
    ["the small window, a sign-out elsewhere: the form stays", OURS, "/login", "page-waits", null, 0],
    ["the small window, any other word on the channel is not a page that waits", OURS, "/login", "window-closes", "OWNER", 0],
    ["the small window, its own word back is not one either", OURS, "/login", "who-waits", "OWNER", 0],
    ["a tab the person opened, a page waiting", "", "/login?next=%2F", "page-waits", "OWNER", 0],
    ["a tab from a link that says it is the small window", "", "/login?next=%2F&name=debateai-sign-in&popup=1#debateai-sign-in", "page-waits", "OWNER", 0],
    ["a window of another name", "debateai", "/login", "page-waits", "OWNER", 0]
  ] as const)("closes itself or not: %s", async (_name, name, address, answer, account, times) => {
    const close = vi.spyOn(window, "close").mockImplementation(() => undefined);
    window.name = name;
    window.history.replaceState(null, "", address);
    const { heard } = otherPage(answer);
    await show(<SignInWindowCloser />);
    await breathe();
    signedIn(account);
    await act(async () => { announceSessionChange(); });
    await breathe();
    expect(close).toHaveBeenCalledTimes(times);
    // Only the small window says anything, and it says it closes only when it does.
    expect(heard).toEqual(name === OURS ? (times === 1 ? ["who-waits", "window-closes"] : ["who-waits"]) : []);
  });

  it("the page answers a window that asks only once Sign in was pressed in its dialog, and only that word", async () => {
    const { channel, heard } = otherPage(null);
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    signedIn(null);
    await press("[data-delete-private-open]");
    channel.postMessage("who-waits");
    await breathe();
    expect(heard).toEqual([]);
    await press("[data-sign-in-window-open]");
    channel.postMessage("hello");
    channel.postMessage("who-waits");
    await breathe();
    expect(heard).toEqual(["page-waits"]);
    await press("[data-sign-in-window-close]");
    channel.postMessage("who-waits");
    await breathe();
    expect(heard).toEqual(["page-waits"]);
  });

  it("no word on the channel makes the page send: it only ever asks the server", async () => {
    const { channel } = otherPage(null);
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-window-open]");
    for (const word of ["window-closes", "page-waits", "who-waits", "signed-in"]) channel.postMessage(word);
    await breathe();
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("SIGNED_OUT");
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
  });
});

describe("the recovery-codes card a closed window owes", () => {
  const card = () => document.querySelector<HTMLElement>("[data-codes-card]");
  const says = async (word: string) => {
    const channel = new BroadcastChannel("debateai.sign-in-window");
    channel.postMessage(word);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
    channel.close();
  };
  const codesLeft = (left: number) => {
    net.answer = (address) => (address === "/api/v1/account/auth-methods"
      ? Response.json({ methods: [], recovery_codes_remaining: left, available_step_up_methods: ["password_totp"], step_up_providers: [] })
      : new Response(null, { status: 204 }));
  };
  const showPage = async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await show(<AuthCatalogProvider catalog={auth}>
      <V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never} onDeleted={vi.fn()} retryMs={0} />
      <CodesCardLater />
    </AuthCatalogProvider>);
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-window-open]");
  };
  /** Longer than the card needs to arrive once it is due: its script is here already. */
  const cardWouldHaveCome = async () => {
    await import("../../apps/ui/components/auth/RecoveryCodesCard.js");
    for (let round = 0; round < 10; round += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  };
  /** The card's own script is on its way too. */
  const arrive = async () => {
    for (let round = 0; round < 80 && net.asked.every((one) => !one.includes("auth-methods")); round += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  };

  it("an account with no codes: once the dialog is closed and the request has finished, and not before", async () => {
    codesLeft(0);
    await showPage();
    net.asked.length = 0;
    await says("window-closes");
    await signsIn("OWNER");
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
    expect(codesCardOwed()).toBe(true);
    expect(card()).toBeNull();
    expect(net.asked).toEqual([]);
    await press("[data-delete-private-cancel]");
    await arrive();
    await settle();
    expect(card()!.querySelector("h2")!.textContent).toBe(auth["auth.codesReminder.title"]);
    expect(document.activeElement).toBe(card()!.querySelector("h2"));
    await click(document.body, auth["auth.afterSignIn.notNow"]);
    expect(card()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });

  it("waits for the whole request: the warning, the security check and the delete itself", async () => {
    codesLeft(0);
    let deleted: (answer: unknown) => void = () => undefined;
    const client = clientFor("DELETE_PRIVATE_DEBATE", { deletePrivateDebate: vi.fn(() => new Promise((resolve) => { deleted = resolve; })) });
    // As the page does: the dialog is gone once the debate is deleted.
    const Page = () => {
      const [gone, setGone] = useState(false);
      return gone ? null : <V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never} onDeleted={() => setGone(true)} retryMs={0} />;
    };
    await show(<AuthCatalogProvider catalog={auth}><Page /><CodesCardLater /></AuthCatalogProvider>);
    const held = async (): Promise<void> => {
      await cardWouldHaveCome();
      expect(codesCardOwed()).toBe(true);
      expect(codesCardDue()).toBe(false);
      expect(card()).toBeNull();
    };
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-window-open]");
    await says("window-closes");
    await signsIn("OWNER");
    await held();
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await press("[data-delete-private-press]");
    await held();
    await prove();
    expect(client.deletePrivateDebate).toHaveBeenCalledOnce();
    await held();
    await act(async () => { deleted({ status: "CLEANED" }); });
    await cardWouldHaveCome();
    expect(card()).not.toBeNull();
    await click(document.body, auth["auth.afterSignIn.notNow"]);
  });

  it("an account with codes sees no card", async () => {
    codesLeft(7);
    await showPage();
    net.asked.length = 0;
    await says("window-closes");
    await signsIn("OWNER");
    await press("[data-delete-private-cancel]");
    await arrive();
    await settle();
    expect(card()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });

  it("a window that went on by itself shows its own card, so none is owed here", async () => {
    codesLeft(0);
    await showPage();
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });

  it("another account's sign-in owes none, nor does one the person closed the dialog on", async () => {
    codesLeft(0);
    await showPage();
    await says("window-closes");
    await signsIn("OTHER");
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    await signsIn("OWNER");
    expect(windowDialog()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });
});

describe("a sign-in that went to Google, in a window nothing tells from an ordinary tab", () => {
  const SENTENCE = "You are signed in. Go back to the page you came from; you can close this window.";
  const showPage = (client = clientFor("DELETE_PRIVATE_DEBATE")) =>
    show(<V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never} onDeleted={vi.fn()} retryMs={0} />);
  const asksToSignIn = async () => {
    signedIn(null);
    await press("[data-delete-private-open]");
    expect(windowDialog()).not.toBeNull();
  };
  /** The page Google comes back to, up to its second step. */
  const backFromGoogle = async (account: "OWNER" | "OTHER", codes = 7) => {
    window.history.replaceState(null, "", `/social/complete#kind=login&token=${"a".repeat(43)}&next=%2F`);
    const goesOnHere = vi.fn();
    const client = {
      socialLoginStatus: vi.fn().mockResolvedValue({ expires_at: new Date(Date.now() + 300_000).toISOString(), available_methods: ["totp", "recovery_code"] }),
      completeLogin: vi.fn(async () => { signedIn(account); return { status: "authenticated" }; }),
      authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: codes, available_step_up_methods: ["password_totp"], step_up_providers: [] })
    };
    const host = await show(<SocialCompleteFlow client={client as never} onAuthenticated={goesOnHere} />);
    return { host, goesOnHere, code: async () => { await input(host, "[name=code]", "123456"); await settle(); } };
  };
  const sentence = () => document.querySelector("[data-page-behind=WENT_ON]")?.textContent ?? null;

  beforeEach(() => { vi.spyOn(window, "close").mockImplementation(() => undefined); });
  afterEach(() => { expect(window.close).not.toHaveBeenCalled(); });

  it("the page behind went on: the window says to go back to it, and offers to go on here", async () => {
    await showPage();
    await asksToSignIn();
    await press("[data-sign-in-window-open]");
    const window = await backFromGoogle("OWNER");
    expect(sentence()).toBeNull();
    await window.code();
    expect(windowDialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
    expect(sentence()).toBe(SENTENCE);
    const link = window.host.querySelector("a.authPrimary")!;
    expect([link.textContent, link.getAttribute("href")]).toEqual([auth["auth.continue"], "/"]);
    expect(window.host.querySelector("form")).toBeNull();
    expect(window.goesOnHere).not.toHaveBeenCalled();
  });

  it("an account with no recovery codes answers that card first", async () => {
    await showPage();
    await asksToSignIn();
    await press("[data-sign-in-window-open]");
    const window = await backFromGoogle("OWNER", 0);
    await window.code();
    expect(window.host.querySelector("h1")!.textContent).toBe(auth["auth.codesReminder.title"]);
    expect(sentence()).toBeNull();
    await click(window.host, auth["auth.afterSignIn.notNow"]);
    await settle();
    expect(sentence()).toBe(SENTENCE);
    expect(document.activeElement).toBe(window.host.querySelector("h1"));
    expect(window.goesOnHere).not.toHaveBeenCalled();
  });

  it("an ordinary tab, with no page waiting, goes on as it always did", async () => {
    const window = await backFromGoogle("OWNER");
    await window.code();
    expect(window.goesOnHere).toHaveBeenCalledOnce();
    expect(sentence()).toBeNull();
  });

  // With the recovery-codes card in between, the page's answer is long there when this window goes on.
  it.each([["", 7], [", after its recovery-codes card", 0]] as const)("so does one beside a page whose dialog never opened a sign-in window%s", async (_when, codes) => {
    await showPage();
    await asksToSignIn();
    const window = await backFromGoogle("OWNER", codes);
    await window.code();
    if (codes === 0) await click(window.host, auth["auth.afterSignIn.notNow"]);
    expect(windowDialog()).toBeNull();
    expect(window.goesOnHere).toHaveBeenCalledOnce();
    expect(sentence()).toBeNull();
  });

  it.each([["", 7], [", after its recovery-codes card", 0]] as const)("so does one signed in to another account than the page that waits, and at once%s", async (_when, codes) => {
    await showPage();
    await asksToSignIn();
    await press("[data-sign-in-window-open]");
    const window = await backFromGoogle("OTHER", codes);
    await window.code();
    if (codes === 0) await click(window.host, auth["auth.afterSignIn.notNow"]);
    expect(windowDialog()!.getAttribute("data-sign-in-window")).toBe("OTHER_ACCOUNT");
    expect(window.goesOnHere).toHaveBeenCalledOnce();
    expect(sentence()).toBeNull();
  });

  it("so does one beside a page whose own account is not known", async () => {
    net.session = () => new Response(null, { status: 503 });
    await showPage();
    net.session = sessionAnswer;
    await asksToSignIn();
    await press("[data-sign-in-window-open]");
    const window = await backFromGoogle("OWNER");
    await window.code();
    expect(windowDialog()).toBeNull();
    expect(window.goesOnHere).toHaveBeenCalledOnce();
    expect(sentence()).toBeNull();
  });

  it("a page that went on before this sign-in was not waiting for it; one that then says nothing holds nobody for long", async () => {
    const page = new BroadcastChannel("debateai.sign-in-window");
    cleanups.push(() => page.close());
    const window = await backFromGoogle("OWNER");
    page.postMessage("page-waits");
    page.postMessage("page-goes-on");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
    await window.code();
    expect(sentence()).toBeNull();
    expect(window.goesOnHere).not.toHaveBeenCalled();
    expect(window.host.querySelector("[data-page-behind=DECIDING]")!.textContent).toBe(auth["auth.lockout.checking"]);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 4_100)); });
    expect(window.goesOnHere).toHaveBeenCalledOnce();
    expect(sentence()).toBeNull();
  }, 15_000);

  it("in English and Romanian", () => {
    expect(auth["auth.social.pageWentOn"]).toBe(SENTENCE);
    expect(romanianAuth["auth.social.pageWentOn"]).toBe("V-ați autentificat. Reveniți la pagina de pe care ați venit; puteți închide această fereastră.");
  });
});

describe("the four sentences, as approved", () => {
  it("in English and Romanian, character for character", () => {
    expect([C["v4.signInWindow.title"], C["v4.signInWindow.text"], C["v4.signInWindow.otherAccount"], C["v4.signInWindow.confirmationRanOut"]]).toEqual([TITLE, TEXT, OTHER, RAN_OUT]);
    const ro = romanian as Record<string, string>;
    expect([ro["v4.signInWindow.title"], ro["v4.signInWindow.text"], ro["v4.signInWindow.otherAccount"], ro["v4.signInWindow.confirmationRanOut"]]).toEqual([
      "Autentificați-vă pentru a continua",
      "Ați fost deconectat. Tot ce este pe această pagină rămâne așa cum este.",
      "Această pagină aparține altui cont, așa că nu s-a trimis nimic. Autentificați-vă cu acel cont pentru a continua.",
      "Confirmarea de securitate este valabilă cinci minute și a expirat. Confirmați încă o dată și continuăm."
    ]);
  });

  it("a sign-out that failed is said with the sentence the site already has for it, in every language", () => {
    const folder = resolve(import.meta.dirname, "../../apps/ui/messages");
    const languages = readdirSync(folder);
    expect(languages.length).toBeGreaterThan(30);
    for (const language of languages) {
      const [mine, theirs] = ["v4", "newDebate"].map((name) => JSON.parse(readFileSync(resolve(folder, language, `${name}.json`), "utf8")) as Record<string, string>);
      expect(mine!["v4.signInWindow.signOutFailed"], language).toBe(theirs!["newDebate.legalGate.signOutFailed"]);
    }
  });
});
