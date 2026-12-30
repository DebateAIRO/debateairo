// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { AuthCatalogProvider } from "../../apps/ui/components/AuthCatalogProvider.js";
import { DocumentTitle } from "../../apps/ui/components/DocumentTitle.js";
import { SignInAgainDialog } from "../../apps/ui/components/SignInAgainDialog.js";
import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { CodesCardLater } from "../../apps/ui/components/auth/CodesCardLater.js";
import { SUPPORT_CONVERSATION_STORAGE_KEY } from "../../apps/ui/components/support/conversation.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { V4DeletePrivate } from "../../apps/ui/components/v4/V4DeletePrivate.js";
import { V4DigCheck } from "../../apps/ui/components/v4/V4DigCheck.js";
import { V4PublicFlag } from "../../apps/ui/components/v4/V4PublicFlag.js";
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { V4PrivateCopyDelete } from "../../apps/ui/components/v4/V4PrivateCopyDelete.js";
import { useSessionState } from "../../apps/ui/components/TopBar.js";
import { codesCardDue, codesCardOwed } from "../../apps/ui/lib/codesCardLater.js";
import { askSignInAgain, GOES_BY_ITSELF_MS, goesByItself, signInWasDeclinedSince, throughSignIn, whoIsSignedIn, type SignInAnswer } from "../../apps/ui/lib/signInAgain.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { accountOfPage, pageFetch, pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { confirmationRanOut, signInHasEnded } from "../../apps/ui/lib/signInEnded.js";
import { digCheckReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { click, input, mount, unmount } from "./task11-harness.js";

/** What the page's own client sends (it takes the browser's fetch as the page loads, so the stand-in is there first). */
const net = vi.hoisted(() => {
  const net = { asked: [] as string[], answer: (_address: string): Response => new Response(null, { status: 204 }), session: (): Response => new Response(null, { status: 503 }),
    /** The two requests of a passkey sign-in, answered here. */
    login: (_step: "options" | "complete"): Response | Promise<Response> => new Response(null, { status: 503 }), methods: ["passkey"] as readonly string[], password: true };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    if (address === "/api/v1/session") return net.session();
    net.asked.push(`${init?.method ?? "GET"} ${address}`);
    const login = /\/v1\/auth\/passkeys\/login\/(options|complete)$/u.exec(address);
    return login === null ? net.answer(address) : await net.login(login[1] as "options" | "complete");
  }) as typeof fetch;
  return net;
});
const device = vi.hoisted(() => ({ authenticate: null as unknown as ReturnType<typeof vi.fn>, cancel: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false,
  authenticate: (...given: unknown[]) => device.authenticate(...given), register: vi.fn(), cancel: () => { device.cancel(); } }) }));
const ending = vi.hoisted(() => ({ asked: [] as unknown[] }));
vi.mock("@/lib/endSession", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/endSession.js")>();
  return { ...real, endSession: (...given: Parameters<typeof real.endSession>) => { ending.asked.push(given[1]); return real.endSession(...given); } };
});
const nav = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn() }) }));

/*
 * The dialog that asks for an ended sign-in over the page (lib/signInAgain.ts), through the places that use it: the page and everything
 * typed on it stay, a passkey signs in right there, and only the page's own account, by the server's word, lets the request go on.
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
const PRESS_AGAIN = "You are signed in. Nothing was sent by itself. Press the button again when you are ready.";
const PASSKEY_FAILED = (auth as Record<string, string>)["auth.passkey.cancelled"]!;
const OTHER = "This page belongs to another account, so nothing was sent. Sign in with that account to go on.";
const RAN_OUT = "Your security confirmation is good for five minutes, and it ran out. Confirm once more and we go on.";
const PASSWORD_WAY = auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", ");

const cleanups: Array<() => void | Promise<void>> = [];
let cookies: Readonly<{ drop(): void }> | null = null;
/** Who is signed in on this browser. */
let who: "OWNER" | "OTHER" | null = null;
/** Every sign-in makes a session with a cookie value of its own, as the API does. */
let sessions = 0;
const signedIn = (account: typeof who): void => {
  who = account;
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(sessions += 1);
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
    readDebateDeletion: mine((): unknown => { throw http(404, "NOT_FOUND"); }),
    deletePrivateCopy: mine(() => ({ state: "DELETED", dig_count: 1 })),
    ...over
  };
}

const HANDLE = "h".repeat(43);
const HOST_WORDS = { ...C, ...auth };
/** What the server answers to a passkey: this account is signed in from then on. */
const passkeyOf = (account: "OWNER" | "OTHER") => (step: "options" | "complete"): Response => {
  if (step === "options") return Response.json({ challenge_handle: HANDLE, expires_at: "2099-01-01T00:00:00.000Z", options: { challenge: HANDLE, rpId: "site.test", userVerification: "required" } });
  signedIn(account);
  return Response.json({ status: "authenticated", csrf_token: "c".repeat(43),
    session: { asker_id: ACCOUNT[account], session_id: PAGE, caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false } });
};

beforeEach(() => {
  nav.path = HERE;
  net.asked.length = 0;
  ending.asked.length = 0;
  net.session = sessionAnswer;
  net.login = passkeyOf("OWNER");
  net.methods = ["passkey"];
  net.password = true;
  net.answer = (address) => (address.endsWith("/auth-methods")
    ? Response.json({ methods: net.methods.map((type) => ({ factor_id: PAGE, type, label: null, created_at: "2026-01-01T00:00:00.000Z", last_used_at: null, removable: true })),
      recovery_codes_remaining: 7, ...(net.password ? { available_step_up_methods: ["password_totp"], step_up_providers: [] }
        : { available_step_up_methods: ["provider"], step_up_providers: ["google"], email_codes: "not_offered" }) })
    : new Response(null, { status: 204 }));
  device.authenticate = vi.fn(async () => ({ id: "AQID", rawId: "AQID", type: "public-key", response: { userHandle: "AQID" } }));
  device.cancel = vi.fn();
  vi.stubGlobal("PublicKeyCredential", class {});
  window.history.replaceState(null, "", HERE);
  signedIn("OWNER");
  pageLoaded(heldSessionCookie, HERE);
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  signedIn(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
const dialog = () => document.querySelector<HTMLElement>("[data-sign-in-again]");
const words = () => dialog()?.textContent ?? "";
/** The person signs in in another tab: its page announces the change to every tab. */
const signsIn = async (account: "OWNER" | "OTHER") => {
  signedIn(account);
  await act(async () => { announceSessionChange(); });
  await settle();
};
const show = async (view: React.ReactNode) => {
  const { host, root } = await mount(<><SignInAgainHost catalog={HOST_WORDS} />{view}</>);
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
  const host = await show(<V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never} onDeleted={onDeleted} waits={[0]} />);
  return { host, onDeleted };
};
const deleteUntilConfirm = async () => {
  await press("[data-delete-private-open]");
  await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
  await press("[data-delete-private-press]");
};

describe("Delete, the sign-in ended while the page was open", () => {
  it("before the press: one press on the passkey, and the same account goes straight on to the warning", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { onDeleted } = await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
    expect(dialog()!.querySelector("h2")!.textContent).toBe(TITLE);
    expect(words()).toContain(TEXT);
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    expect(words()).toContain(C["v4.signInAgain.after.CONFIRM"]);
    // The device is asked nothing without a press of the person's.
    expect(device.authenticate).not.toHaveBeenCalled();
    net.asked.length = 0;
    await press("[data-sign-in-again-passkey]");
    expect(net.asked.slice(0, 2)).toEqual(["POST /api/v1/auth/passkeys/login/options", "POST /api/v1/auth/passkeys/login/complete"]);
    expect(device.authenticate).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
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
      await press("[data-sign-in-again-passkey]");
      expect(document.querySelector("[data-delete-private-step=CONFIRM]")).not.toBeNull();
      expect(document.querySelector("[data-confirmation-ran-out]")).toBeNull();
      await prove();
      expect(client.deletePrivateDebate.mock.calls).toEqual([[RUN, "1".repeat(43)], [RUN, "2".repeat(43)]]);
      expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DONE");
    });

  it("another account: nothing is sent and the page says whose it is; Sign out signs that account out and only that, and the right one goes on", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    signedIn(null);
    await press("[data-delete-private-open]");
    net.login = passkeyOf("OTHER");
    await press("[data-sign-in-again-passkey]");
    net.asked.length = 0;
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("OTHER_ACCOUNT");
    expect(dialog()!.querySelector("[role=alert]")!.textContent).toBe(OTHER);
    expect(words()).not.toContain(TEXT);
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(client.stepUp).not.toHaveBeenCalled();
    // Nothing here says "Sign in" and signs somebody out instead.
    expect(document.querySelector("[data-sign-in-again-passkey]")).toBeNull();
    expect(document.querySelector("[data-sign-in-again-page]")).toBeNull();
    expect(net.asked).toEqual([]);
    const signOut = document.querySelector<HTMLButtonElement>("[data-sign-in-again-sign-out]")!;
    expect(signOut.textContent).toBe("Sign out");
    await press("[data-sign-in-again-sign-out]");
    expect(net.asked).toEqual(["POST /api/v1/auth/logout"]);
    // The page is not left for the sign-in page.
    expect(ending.asked).toEqual([{ redirectTo: null }]);
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
    expect(words()).toContain(TEXT);
    expect(document.activeElement).toBe(dialog()!.querySelector("h2"));
    net.login = passkeyOf("OWNER");
    await press("[data-sign-in-again-passkey]");
    expect(dialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it("signing the other account out fails: the site's own sentence, nobody is signed out, and it can be pressed again", async () => {
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    signedIn(null);
    await press("[data-delete-private-open]");
    await signsIn("OTHER");
    net.answer = () => new Response(null, { status: 503 });
    await press("[data-sign-in-again-sign-out]");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("OTHER_ACCOUNT");
    expect(document.querySelector("[data-sign-in-again-failed]")!.textContent).toBe("Signing out did not complete. Please try again.");
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    await press("[data-sign-in-again-sign-out]");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
    expect(document.querySelector("[data-sign-in-again-failed]")!.textContent).toBe("");
  });

  it("the other account signs out in another tab: the ordinary sign-in is asked", async () => {
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    signedIn(null);
    await press("[data-delete-private-open]");
    await signsIn("OTHER");
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
  });

  it("the debate went meanwhile: its own person is never told it is another account's, and is signed out by nothing", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { host } = await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    net.asked.length = 0;
    client.readRunVisibility.mockImplementation(async () => { throw http(404, "RUN_NOT_FOUND"); });
    await signsIn("OWNER");
    expect(dialog()).toBeNull();
    // Whatever this page can no longer read, the server decides at the press.
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
    expect(host.textContent).not.toContain(OTHER);
    expect(net.asked).toEqual([]);
  });

  it("a page whose own account is not known sends nothing by itself: the dialog says to press again, and that press goes", async () => {
    net.session = () => new Response(null, { status: 503 });
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    net.session = sessionAnswer;
    signedIn(null);
    await press("[data-delete-private-open]");
    await signsIn("OWNER");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("PRESS_AGAIN");
    expect(dialog()!.querySelector("[role=status]")!.textContent).toBe(PRESS_AGAIN);
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    await press("[data-sign-in-again-close]");
    await press("[data-delete-private-open]");
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it.each(["OWNER", "OTHER"] as const)("the page's first reading of its account was lost and %s signs in elsewhere: a later press never goes by itself as them", async (account) => {
    net.session = () => new Response(null, { status: 503 });
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    net.session = sessionAnswer;
    await signsIn(account);
    expect(dialog()).toBeNull();
    client.readRunVisibility.mockRejectedValueOnce(http(401, "SESSION_REQUIRED"));
    await press("[data-delete-private-open]");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("PRESS_AGAIN");
    expect(client.readRunVisibility.mock.calls.length).toBeLessThanOrEqual(2);
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
  });

  it("closed by the person: nothing was deleted, and the line is as it was", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { host } = await showDelete(client);
    signedIn(null);
    await press("[data-delete-private-open]");
    await press("[data-sign-in-again-close]");
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-said]")!.textContent).toBe(C["v4.deletePrivate.cancelled"]);
    expect(host.querySelector("[data-delete-private-open]")).not.toBeNull();
  });

  it("a sign-in made in another tab meanwhile needs no dialog at all", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    await showDelete(client);
    client.readRunVisibility.mockRejectedValueOnce(http(401, "SESSION_REQUIRED"));
    await press("[data-delete-private-open]");
    expect(dialog()).toBeNull();
    expect(document.querySelector("[data-delete-private-step=WARN]")).not.toBeNull();
  });

  it("the page's own first read opens no dialog", async () => {
    signedIn(null);
    await showDelete(clientFor("DELETE_PRIVATE_DEBATE"));
    expect(dialog()).toBeNull();
  });

});

describe("Delete, the answer to the press was lost and then the sign-in ended", () => {
  const UNSURE = C["v4.deletePrivate.unconfirmed"]!;
  /** The press arrives or not; its answer never comes, and nobody is signed in when the page asks what became of it. */
  const lostClient = (held: () => unknown) => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    client.deletePrivateDebate = vi.fn().mockImplementationOnce(async () => { signedIn(null); throw new ContractHttpError("NETWORK_FAILURE", 0, "x"); })
      .mockResolvedValue({ status: "CLEANED" });
    client.readDebateDeletion = mine(held);
    return client;
  };
  const nothingHeld = () => { throw http(404, "NOT_FOUND"); };

  it.each([["DONE", "DONE"], ["MARKED", "PENDING"]])("signed in again, and the site had taken it (%s): nothing to confirm once more", async (state, news) => {
    const client = lostClient(() => ({ state, asked_at: "2026-12-24T09:00:00.000Z" }));
    const { onDeleted } = await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    expect(words()).toContain(TITLE);
    await signsIn("OWNER");
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith(news);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
  });

  it("signed in again, and the site holds nothing: the confirmation once more, then deleted", async () => {
    const client = lostClient(nothingHeld);
    const { onDeleted } = await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    await signsIn("OWNER");
    expect(document.querySelector("[data-delete-private-step=CONFIRM]")).not.toBeNull();
    await prove();
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith("DONE");
  });

  it("the sign-in dialog closed: the page cannot say whether it was deleted, and says so, never that nothing was", async () => {
    const client = lostClient(nothingHeld);
    const { host, onDeleted } = await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    await press("[data-sign-in-again-close]");
    expect(document.querySelector("[data-delete-private-dialog]")).toBeNull();
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe(UNSURE);
    expect(host.textContent).not.toContain(C["v4.deletePrivate.cancelled"]);
    expect(onDeleted).not.toHaveBeenCalled();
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
    expect(document.querySelector("[data-delete-private-step=CONFIRM]")).not.toBeNull();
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
    expect(dialog()).toBeNull();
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

  it("a wrong password is a wrong password: no dialog", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    client.stepUp.mockRejectedValueOnce(new ContractHttpError("SESSION_REQUIRED", 401, "x", "AUTH_CREDENTIALS_INVALID"));
    await showDelete(client);
    await deleteUntilConfirm();
    await prove();
    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain(auth["auth.security.wrongPassword"]);
  });

  it("the sign-in cancelled: the whole dialog closes, and nothing was deleted", async () => {
    const client = clientFor("DELETE_PRIVATE_DEBATE");
    const { host } = await showDelete(client);
    await press("[data-delete-private-open]");
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    signedIn(null);
    await press("[data-delete-private-press]");
    await press("[data-sign-in-again-close]");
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

  it("the press after the sign-in ended: the dialog, then the warning with the pen name, and the publish goes on", async () => {
    const client = clientFor("PUBLISH");
    const { onPublished } = await showPublic(client);
    signedIn(null);
    await press("[data-make-public-open]");
    expect(words()).toContain(TITLE);
    expect(document.querySelectorAll("[data-sign-in-again]")).toHaveLength(1);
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
      expect(document.body.textContent).not.toContain(C["v4.publishRequest.notAccepted"]);
      await signsIn("OWNER");
      expect(document.querySelector("[data-make-public-step=CONFIRM]")).not.toBeNull();
      await prove();
      expect(client.publishRun).toHaveBeenCalledTimes(2);
      expect(onPublished).toHaveBeenCalledTimes(1);
    });

  it("the sign-in closed: nothing was published, and nothing is said to have failed", async () => {
    const client = clientFor("PUBLISH");
    const { host, onPublished } = await showPublic(client);
    signedIn(null);
    await press("[data-make-public-open]");
    await press("[data-sign-in-again-close]");
    expect(dialog()).toBeNull();
    expect(document.querySelector("[data-make-public-dialog]")).toBeNull();
    expect(host.querySelector("[role=alert]")?.textContent ?? "").toBe("");
    expect(host.querySelector("[data-make-public-open]")).not.toBeNull();
    expect(onPublished).not.toHaveBeenCalled();
  });

  it("another account signs in: nothing is published, before or after closing", async () => {
    const client = clientFor("PUBLISH");
    const { host } = await showPublic(client);
    signedIn(null);
    await press("[data-make-public-open]");
    await signsIn("OTHER");
    expect(dialog()!.querySelector("[role=alert]")!.textContent).toBe(OTHER);
    await press("[data-sign-in-again-close]");
    expect(client.publishRun).not.toHaveBeenCalled();
    expect(host.querySelector("[data-make-public-dialog]")).toBeNull();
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

  it("an ended sign-in: the dialog, the same account by the server's word, one more confirmation, one delete", async () => {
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
    expect(document.querySelector("[data-sign-in-again-scrim]")!.parentElement).toBe(document.body);
    expect(words()).toContain(C["v4.signInAgain.after.VERSION"]);
    await press("[data-sign-in-again-passkey]");
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(2);
    expect(client.sendDigCheckVersion.mock.calls[1]).toEqual(client.sendDigCheckVersion.mock.calls[0]);
    expect(JSON.stringify(client.sendDigCheckVersion.mock.calls[1])).toContain(TYPED);
    expect(host.textContent).toContain(C["v4.digCheck.sent"]);
  });

  it("another account signs in and is signed out, then the page's own: the words were never lost, and go once", async () => {
    const { host, client } = await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    await signsIn("OTHER");
    expect(words()).toContain(OTHER);
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    await press("[data-sign-in-again-sign-out]");
    expect(document.body.hasAttribute("data-other-account")).toBe(false);
    expect(typed(host)).toBe(TYPED);
    await press("[data-sign-in-again-passkey]");
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(client.sendDigCheckVersion.mock.calls[1])).toContain(TYPED);
  });

  it.each([["the button", async () => press("[data-sign-in-again-close]")],
    ["Escape", async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle(); }]])(
    "Cancel by %s leaves everything as it was, with the words, and the next press asks again", async (_name, cancel) => {
      const { host, client } = await showDig();
      signedIn(null);
      await press("[data-dig-check-send]");
      await cancel();
      expect(dialog()).toBeNull();
      expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
      expect(typed(host)).toBe(TYPED);
      await signsIn("OWNER");
      expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
      signedIn(null);
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
      await press("[data-dig-check-send]");
      expect(dialog()).not.toBeNull();
      expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(2);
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
      expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(sends);
      expect(dialog()?.getAttribute("data-sign-in-again")).toBe(sends === 2 ? undefined : "PRESS_AGAIN");
      if (sends === 2) return;
      expect(words()).toContain(PRESS_AGAIN);
      await press("[data-sign-in-again-close]");
      clock.mockReturnValue(now + waited + 1);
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
    expect(dialog()).toBeNull();
    await signsIn("OWNER");
    expect(client.sendDigCheckVersion).toHaveBeenCalledTimes(1);
  });

  it("nothing typed is written to the browser's storage or put in the address of the sign-in page", async () => {
    await showDig();
    signedIn(null);
    await press("[data-dig-check-send]");
    expect(JSON.stringify({ ...window.sessionStorage, ...window.localStorage })).not.toContain("bus runs emptier");
    await press("[data-sign-in-again-password]");
    const links = [...dialog()!.querySelectorAll("a")].map((link) => link.href);
    expect(links).toHaveLength(1);
    expect(links.join()).not.toContain("bus");
  });
});

describe("a report about a public debate", () => {
  const CLAIM = "The main answer names a person who asked not to be named.";
  const showForm = async () => {
    const send = signedInOnly(() => ({ state: "WITH_A_PERSON" }));
    const host = await show(<V4PublicFlag publicRef={PAGE} catalog={C} locale="en" where="The main answer" send={send as never} readSession={async () => ({})} />);
    await act(async () => { host.querySelector<HTMLButtonElement>("button")!.click(); });
    await settle();
    const claim = document.querySelector<HTMLTextAreaElement>("[data-public-flag-scrim] textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(claim, CLAIM);
      claim.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { document.querySelector<HTMLInputElement>("[data-public-flag-scrim] input[type=checkbox]")!.click(); });
    signedIn(null);
    await press("[data-public-flag-scrim] button[type=submit]");
    expect(words()).toContain(C["v4.signInAgain.after.REQUEST"]);
    return send;
  };

  it("signed in again: the same report goes once more", async () => {
    const send = await showForm();
    await press("[data-sign-in-again-passkey]");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(JSON.stringify(send.mock.calls[1])).toContain(CLAIM);
  });

  it("Escape closes the sign-in alone: the report's own dialog stays, with the words in it", async () => {
    const send = await showForm();
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(dialog()).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>("[data-public-flag-scrim] textarea")!.value).toBe(CLAIM);
    expect(send).toHaveBeenCalledTimes(1);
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
    expect(dialog()).not.toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1100)); });
    await settle();
    expect(dialog()).toBeNull();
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

describe("the dialog", () => {
  /** One request pressed on a page of typed words, sent through the shared asking. */
  const showPage = async (props: Partial<React.ComponentProps<typeof SignInAgainHost>> = {}, sends = signedInOnly(() => "done")) => {
    const answers: string[] = [];
    const Page = () => {
      const button = useRef<HTMLButtonElement | null>(null);
      return <main id="main-content"><h1>Are buses emptier?</h1><textarea defaultValue="typed words" data-words="" />
        <button type="button" ref={button} data-go="" onClick={() => { void throughSignIn(sends, { purpose: "START", returnFocus: button }).then(() => answers.push("done"), () => answers.push("refused")); }}>Go</button></main>;
    };
    const { host, root } = await mount(<><SignInAgainHost catalog={HOST_WORDS} {...props} /><Page /><DocumentTitle brand="DebateAI" /></>);
    cleanups.push(() => unmount(root, host));
    await settle();
    return { host, sends, answers };
  };
  const endAndPress = async () => { signedIn(null); await press("[data-go]"); };
  const failure = () => document.querySelector("[data-sign-in-again-failed]")!.textContent;

  it("keeps the focus, is read by its title and its text, and gives the focus back to the button pressed", async () => {
    const { sends, answers } = await showPage();
    await endAndPress();
    const box = dialog()!;
    expect([box.getAttribute("role"), box.getAttribute("aria-modal")]).toEqual(["dialog", "true"]);
    expect(document.getElementById(box.getAttribute("aria-labelledby")!)!.textContent).toBe(TITLE);
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toBe(`${TEXT} ${C["v4.signInAgain.after.START"]}`);
    expect(document.activeElement).toBe(box.querySelector("h2"));
    // The rest of the page is not reachable behind it.
    expect(document.querySelector("[data-words]")!.closest("[aria-hidden=true],[inert]")).not.toBeNull();
    // From the last control Tab goes to the first, in reading order.
    expect([...box.querySelectorAll("a,button")].map((one) => one.textContent)).toEqual([
      auth["auth.passkey.signIn"], C["v4.signInAgain.usePassword"], C["v4.makePublic.cancel"]]);
    box.querySelector<HTMLElement>("[data-sign-in-again-close]")!.focus();
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(box.querySelector("[data-sign-in-again-passkey]"));
    await press("[data-sign-in-again-passkey]");
    expect(document.activeElement).toBe(document.querySelector("[data-go]"));
    expect(sends).toHaveBeenCalledTimes(2);
    expect(answers).toEqual(["done"]);
  });

  it("two presses on the passkey ask the device once, and the request goes once more, not twice", async () => {
    let touched: (credential: unknown) => void = () => undefined;
    device.authenticate = vi.fn(() => new Promise((resolve) => { touched = resolve; }));
    const { sends } = await showPage();
    await endAndPress();
    await press("[data-sign-in-again-passkey]");
    const button = document.querySelector<HTMLButtonElement>("[data-sign-in-again-passkey]")!;
    expect([button.disabled, button.getAttribute("aria-busy"), button.textContent, document.activeElement === button]).toEqual([false, "true", auth["auth.login.checking"], true]);
    await press("[data-sign-in-again-passkey]");
    expect(device.authenticate).toHaveBeenCalledTimes(1);
    await act(async () => { touched({ response: {} }); });
    await settle();
    // The announcement, the window's focus and the page being seen again each look once more: still one send.
    await act(async () => { announceSessionChange(); window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(sends).toHaveBeenCalledTimes(2);
  });

  it("the passkey step refused by the person or the device: said, the words stay, and it can be pressed again", async () => {
    device.authenticate = vi.fn().mockRejectedValueOnce(new Error("PASSKEY_CANCELLED")).mockResolvedValue({ response: {} });
    const { host, sends, answers } = await showPage();
    await endAndPress();
    expect(failure()).toBe("");
    await press("[data-sign-in-again-passkey]");
    expect(failure()).toBe(PASSKEY_FAILED);
    expect(document.querySelector("[data-sign-in-again-failed]")!.getAttribute("role")).toBe("alert");
    expect(document.activeElement).toBe(document.querySelector("[data-sign-in-again-passkey]"));
    expect(sends).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLTextAreaElement>("[data-words]")!.value).toBe("typed words");
    await press("[data-sign-in-again-passkey]");
    expect(answers).toEqual(["done"]);
  });

  it("a passkey the server refuses is said the same, and nobody is looked up as signed in", async () => {
    const { sends } = await showPage();
    await endAndPress();
    net.login = (step) => (step === "options" ? passkeyOf("OWNER")("options") : Response.json({ error: "AUTH_CREDENTIALS_INVALID" }, { status: 401 }));
    await press("[data-sign-in-again-passkey]");
    expect(failure()).toBe(PASSKEY_FAILED);
    expect(sends).toHaveBeenCalledTimes(1);
  });

  it("the answer to the passkey was lost, but the sign-in was made: the server is asked, and the request goes", async () => {
    const { sends, answers } = await showPage();
    await endAndPress();
    net.login = (step) => {
      const answer = passkeyOf("OWNER")(step);
      return step === "options" ? answer : new Response(null, { status: 502 });
    };
    await press("[data-sign-in-again-passkey]");
    expect(dialog()).toBeNull();
    expect(sends).toHaveBeenCalledTimes(2);
    expect(answers).toEqual(["done"]);
  });

  it.each([["it has no passkey", () => { net.methods = ["totp"]; }],
    ["the browser has none", () => { vi.stubGlobal("PublicKeyCredential", undefined); }]])(
    "an account that signs in with Google alone, and %s: the button is the sign-in page in a new tab, and the page goes on after it", async (_name, prepare) => {
      prepare();
      net.password = false;
      const { sends, answers } = await showPage();
      await endAndPress();
      expect(document.querySelector("[data-sign-in-again-passkey], [data-sign-in-again-password], [name=password]")).toBeNull();
      const link = document.querySelector<HTMLAnchorElement>("[data-sign-in-again-page]")!;
      expect([link.target, link.rel, link.getAttribute("href")]).toEqual(["_blank", "noopener", `/login?next=${encodeURIComponent(HERE)}`]);
      expect(link.className).toContain("btn wide");
      await signsIn("OWNER");
      expect(sends).toHaveBeenCalledTimes(2);
      expect(answers).toEqual(["done"]);
    });

  it("whether the account has a passkey is asked while it is signed in, and an account that could not say is offered it", async () => {
    net.answer = () => new Response(null, { status: 503 });
    await showPage();
    expect(net.asked).toEqual(["GET /api/v1/account/auth-methods"]);
    await endAndPress();
    expect(document.querySelector("[data-sign-in-again-passkey]")).not.toBeNull();
  });

  it("another account: nothing of the page is drawn, not even its title, and closing loads the page anew for that account", async () => {
    const load = vi.fn();
    const { sends, answers } = await showPage({ load: async () => (props) => <SignInAgainDialog {...props} load={load} /> });
    expect(document.title).toContain("Are buses emptier?");
    await endAndPress();
    net.login = passkeyOf("OTHER");
    await press("[data-sign-in-again-passkey]");
    expect(document.body.hasAttribute("data-other-account")).toBe(true);
    expect(document.title).toBe("DebateAI");
    expect(document.activeElement).toBe(dialog()!.querySelector("h2"));
    await press("[data-sign-in-again-close]");
    expect(load).toHaveBeenCalledTimes(1);
    expect(answers).toEqual(["refused"]);
    // Until the page has loaded anew it stays off the screen, and a second press does not start again.
    expect(document.body.hasAttribute("data-other-account")).toBe(true);
    await press("[data-sign-in-again-close]");
    expect(load).toHaveBeenCalledTimes(1);
    await signsIn("OWNER");
    expect(sends).toHaveBeenCalledTimes(1);
  });

  it("another account: the page is out of the document, with what is typed on it, and back as it was when that account is signed out", async () => {
    await showPage();
    const field = document.querySelector<HTMLTextAreaElement>("[data-words]")!;
    await act(async () => { field.value = "a driver told me"; });
    field.scrollTop = 40;
    await endAndPress();
    expect(document.contains(field)).toBe(true);
    await signsIn("OTHER");
    expect(document.contains(field)).toBe(false);
    expect(document.body.innerHTML).not.toMatch(/Are buses emptier|typed words|a driver told me/u);
    expect([...document.body.children].map((one) => one.hasAttribute("data-sign-in-again-scrim"))).toEqual([true]);
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    await press("[data-sign-in-again-sign-out]");
    expect(document.querySelector("[data-words]")).toBe(field);
    expect([field.value, field.scrollTop]).toEqual(["a driver told me", 40]);
  });

  it("the top bar follows: signed out in the dialog, and signed in again once the page's own person is back", async () => {
    function Bar() { return <i data-bar={useSessionState("IN")} />; }
    const { host, root } = await mount(<Bar />);
    cleanups.push(() => unmount(root, host));
    const bar = () => host.querySelector("[data-bar]")!.getAttribute("data-bar");
    const { answers } = await showPage();
    await endAndPress();
    await signsIn("OTHER");
    net.answer = () => { signedIn(null); return new Response(null, { status: 204 }); };
    await press("[data-sign-in-again-sign-out]");
    expect(bar()).toBe("OUT");
    await signsIn("OWNER");
    expect(answers).toEqual(["done"]);
    expect(bar()).toBe("IN");
  });

  it("another account: Escape does nothing, so the words are not lost by a key; Close still leaves", async () => {
    const load = vi.fn();
    await showPage({ load: async () => (props) => <SignInAgainDialog {...props} load={load} /> });
    await endAndPress();
    await signsIn("OTHER");
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("OTHER_ACCOUNT");
    expect(load).not.toHaveBeenCalled();
    await press("[data-sign-in-again-close]");
    expect(load).toHaveBeenCalledTimes(1);
    expect(document.body.innerHTML).not.toContain("Are buses emptier");
  });

  it.each([["before the press", "OTHER"], ["while the dialog is fetched", null]] as const)(
    "another account, signed in %s, and the dialog's script cannot be fetched: the page does not stay for them, it loads anew, once", async (_name, before) => {
      const loadAnew = vi.fn();
      let fail: () => void = () => undefined;
      const { sends, answers } = await showPage({ loadAnew, load: () => new Promise((_done, no) => { fail = () => { no(new TypeError("Failed to fetch")); }; }) },
        // The page's door refuses for any other account as well (lib/pageAccount.ts).
        vi.fn(async () => { if (who !== "OWNER") throw http(401, "SESSION_REQUIRED"); return "done"; }));
      signedIn(before);
      await press("[data-go]");
      if (before === null) await signsIn("OTHER");
      expect(loadAnew).not.toHaveBeenCalled();
      await act(async () => { fail(); });
      await settle();
      expect(loadAnew).toHaveBeenCalledTimes(1);
      expect(document.body.innerHTML).not.toMatch(/Are buses emptier|typed words/u);
      expect(answers).toEqual(["refused"]);
      expect(sends).toHaveBeenCalledTimes(1);
    });

  it("nobody signed in, and the dialog's script cannot be fetched: the page stays with its words, and says the refusal itself", async () => {
    const loadAnew = vi.fn();
    const { answers } = await showPage({ loadAnew, load: async () => { throw new TypeError("Failed to fetch"); } });
    await endAndPress();
    expect(loadAnew).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toMatch(/Are buses emptier/u);
    expect(answers).toEqual(["refused"]);
  });

  it("the helper's conversation of whoever was here before is gone once somebody signs in with the dialog", async () => {
    await showPage();
    window.sessionStorage.setItem(SUPPORT_CONVERSATION_STORAGE_KEY, "what was asked before");
    await endAndPress();
    await press("[data-sign-in-again-passkey]");
    expect(dialog()).toBeNull();
    expect(window.sessionStorage.getItem(SUPPORT_CONVERSATION_STORAGE_KEY)).toBeNull();
  });

  it("the page's rule hides everything but the dialog, and keeps its place", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/shell.css"), "utf8");
    const rule = /(body\[data-other-account\][^{]*)\{([^}]*)\}/u.exec(css)!;
    expect(rule[1]!.trim()).toBe("body[data-other-account] > :not([data-sign-in-again-scrim]),\nbody[data-other-account] > :not([data-sign-in-again-scrim]) *");
    expect(rule[2]).toBe("visibility:hidden !important");
  });

  it("the page went to another debate: the dialog closes, and a later sign-in sends nothing of the old page", async () => {
    const { host, root } = await mount(<SignInAgainHost catalog={HOST_WORDS} />);
    cleanups.push(() => unmount(root, host));
    await settle();
    signedIn(null);
    const sends = signedInOnly(() => "done");
    const sent = throughSignIn(sends).then(() => "done", () => "refused");
    await settle();
    expect(dialog()).not.toBeNull();
    nav.path = "/debates/33333333-3333-4333-8333-333333333333";
    await act(async () => { root.render(<SignInAgainHost catalog={HOST_WORDS} />); });
    await settle();
    expect(dialog()).toBeNull();
    await signsIn("OWNER");
    expect(await sent).toBe("refused");
    expect(sends).toHaveBeenCalledTimes(1);
  });

  it("a page opened by nobody: whoever signs in meanwhile, what was pressed before does not go by itself, and the next press does", async () => {
    signedIn(null);
    pageLoaded(heldSessionCookie, HERE);
    const { sends } = await showPage();
    await press("[data-go]");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
    // Another part of the page reads who that is first, so the page is theirs before the dialog looks.
    signedIn("OTHER");
    await contractClient.readSession();
    expect(accountOfPage()).toBe(ACCOUNT.OTHER);
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("PRESS_AGAIN");
    expect(sends).toHaveBeenCalledTimes(1);
    await press("[data-sign-in-again-close]");
    await press("[data-go]");
    expect(sends).toHaveBeenCalledTimes(2);
  });

  it("the page's person was never known: its other requests wait too, until the person has read that they are to press again", async () => {
    net.session = () => new Response(null, { status: 503 });
    await showPage();
    net.session = sessionAnswer;
    await endAndPress();
    await signsIn("OWNER");
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("PRESS_AGAIN");
    expect((await pageFetch("/api/v1/runs")).status).toBe(401);
    expect(net.asked).not.toContain("GET /api/v1/runs");
    await press("[data-sign-in-again-close]");
    expect(accountOfPage()).toBe(ACCOUNT.OWNER);
    await pageFetch("/api/v1/runs");
    expect(net.asked).toContain("GET /api/v1/runs");
  });

  it("the person moves to another page with another account signed in by now: the page is loaded anew; with their own it is not", async () => {
    const loadAnew = vi.fn();
    const { host, root } = await mount(<SignInAgainHost catalog={HOST_WORDS} loadAnew={loadAnew} />);
    cleanups.push(() => unmount(root, host));
    await settle();
    const moves = async (path: string) => { nav.path = path; await act(async () => { root.render(<SignInAgainHost catalog={HOST_WORDS} loadAnew={loadAnew} />); }); await settle(); };
    signedIn("OWNER");
    await moves("/settings");
    expect(loadAnew).not.toHaveBeenCalled();
    signedIn("OTHER");
    await moves("/debates");
    expect(loadAnew).toHaveBeenCalledTimes(1);
  });

  it("the person moves while the server cannot say who is signed in: it is asked again by itself, and another account's page is then loaded anew", async () => {
    for (const [account, times] of [["OWNER", 0], ["OTHER", 1]] as const) {
      const loadAnew = vi.fn();
      const { host, root } = await mount(<SignInAgainHost catalog={HOST_WORDS} loadAnew={loadAnew} />);
      await settle();
      signedIn(account);
      net.session = () => new Response(null, { status: 503 });
      nav.path = `/settings/${account}`;
      await act(async () => { root.render(<SignInAgainHost catalog={HOST_WORDS} loadAnew={loadAnew} />); });
      await settle();
      expect(loadAnew, account).not.toHaveBeenCalled();
      net.session = sessionAnswer;
      await act(async () => { await new Promise((done) => setTimeout(done, 1_300)); });
      expect(loadAnew, account).toHaveBeenCalledTimes(times);
      await unmount(root, host);
    }
  });

  it("the tab was hidden for an hour: nothing goes by itself, the page says to press again, and that press goes", async () => {
    const { sends } = await showPage();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    await endAndPress();
    const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    clock.mockReturnValue(now + 3_600_000);
    signedIn("OWNER");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
    seen.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(words()).toContain(PRESS_AGAIN);
    expect(sends).toHaveBeenCalledTimes(1);
    await press("[data-sign-in-again-close]");
    clock.mockReturnValue(now + 3_600_001);
    await press("[data-go]");
    expect(sends).toHaveBeenCalledTimes(2);
  });

  it("two requests at once are one dialog, and each goes once more; a Cancel answers both, and one waiting from before it", async () => {
    await showPage();
    signedIn(null);
    const first = signedInOnly(() => 1);
    const second = signedInOnly(() => 2);
    const both = Promise.allSettled([throughSignIn(first), throughSignIn(second)]);
    await settle();
    expect(document.querySelectorAll("[data-sign-in-again]")).toHaveLength(1);
    await press("[data-sign-in-again-passkey]");
    expect(await both).toEqual([{ status: "fulfilled", value: 1 }, { status: "fulfilled", value: 2 }]);
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([2, 2]);

    signedIn(null);
    const pressedAtMs = Date.now();
    let how: SignInAnswer | null = null;
    void askSignInAgain({ pressedAtMs }).then((answer) => { how = answer; });
    await settle();
    await press("[data-sign-in-again-close]");
    expect(how).toBe("CLOSED");
    expect(signInWasDeclinedSince(pressedAtMs)).toBe(true);
    expect(await askSignInAgain({ pressedAtMs })).toBe("CLOSED");
    expect(dialog()).toBeNull();
    expect(signInWasDeclinedSince(Date.now() + 1)).toBe(false);
  });

  it("a request refused again after the sign-in is not sent a third time, and any other refusal asks nothing", async () => {
    await showPage();
    const ends = vi.fn(async () => { throw http(401, "SESSION_REQUIRED"); });
    await expect(throughSignIn(ends)).rejects.toMatchObject({ status: 401 });
    expect(ends).toHaveBeenCalledTimes(2);
    const refused = vi.fn(async () => { throw http(429, "RATE_LIMITED"); });
    await expect(throughSignIn(refused)).rejects.toMatchObject({ status: 429 });
    expect(refused).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("the dialog's own script cannot be fetched: the request fails with its own refusal, and the next press can ask", async () => {
    const { answers } = await showPage({ load: async () => { throw new Error("no script"); } });
    await endAndPress();
    expect(answers).toEqual(["refused"]);
    expect(signInWasDeclinedSince(Date.now() - 1000)).toBe(false);
  });

  it("a page with no such part of itself says the refusal as before", async () => {
    signedIn(null);
    expect(await askSignInAgain({ pressedAtMs: Date.now() })).toBe("CANNOT_ASK");
  });

  it("two tabs: the sign-in in one lets each page's own request go, once each", async () => {
    // The other tab's sign-in reaches this one as the site's own announcement; a page asks the server, whatever the announcement says.
    const { sends } = await showPage();
    await endAndPress();
    await act(async () => { announceSessionChange(); });
    await settle();
    expect(dialog()!.getAttribute("data-sign-in-again")).toBe("SIGNED_OUT");
    expect(sends).toHaveBeenCalledTimes(1);
    await signsIn("OWNER");
    await signsIn("OWNER");
    expect(sends).toHaveBeenCalledTimes(2);
  });
});

describe("the recovery-codes card a sign-in in the dialog owes", () => {
  const card = () => document.querySelector<HTMLElement>("[data-codes-card]");
  const codesLeft = (left: number) => {
    net.answer = (address) => (address.endsWith("/auth-methods")
      ? Response.json({ methods: [{ factor_id: PAGE, type: "passkey", label: null, created_at: "2026-01-01T00:00:00.000Z", last_used_at: null, removable: true }], recovery_codes_remaining: left, available_step_up_methods: ["password_totp"], step_up_providers: [] })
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
    await press("[data-sign-in-again-passkey]");
    net.asked.length = 0;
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
    await press("[data-sign-in-again-passkey]");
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

  it("waits for a request that goes again by itself, until that one is answered", async () => {
    codesLeft(0);
    let answered: (value: unknown) => void = () => undefined;
    await show(<AuthCatalogProvider catalog={auth}><CodesCardLater /></AuthCatalogProvider>);
    signedIn(null);
    const request = vi.fn().mockRejectedValueOnce(http(401, "SESSION_REQUIRED")).mockImplementation(() => new Promise((resolve) => { answered = resolve; }));
    void throughSignIn(request);
    await settle();
    await press("[data-sign-in-again-passkey]");
    expect(request).toHaveBeenCalledTimes(2);
    expect([codesCardOwed(), codesCardDue()]).toEqual([true, false]);
    await act(async () => { answered("done"); });
    await settle();
    expect(codesCardDue()).toBe(true);
  });

  it("an account with codes sees no card", async () => {
    codesLeft(7);
    await showPage();
    await press("[data-sign-in-again-passkey]");
    net.asked.length = 0;
    await press("[data-delete-private-cancel]");
    await arrive();
    await settle();
    expect(card()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });

  it("a sign-in made in another tab shows its own card there, so none is owed here", async () => {
    codesLeft(0);
    await showPage();
    await signsIn("OWNER");
    expect(dialog()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });

  it("another account's sign-in owes none, nor does one the person closed the dialog on", async () => {
    codesLeft(0);
    await showPage();
    net.login = passkeyOf("OTHER");
    await press("[data-sign-in-again-passkey]");
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await settle();
    await signsIn("OWNER");
    expect(dialog()).toBeNull();
    expect(codesCardOwed()).toBe(false);
  });
});

describe("the sentences, as approved", () => {
  it("in English and Romanian, character for character", () => {
    expect([C["v4.signInAgain.title"], C["v4.signInAgain.text"], C["v4.signInAgain.otherAccount"], C["v4.signInAgain.confirmationRanOut"]]).toEqual([TITLE, TEXT, OTHER, RAN_OUT]);
    const ro = romanian as Record<string, string>;
    expect([ro["v4.signInAgain.title"], ro["v4.signInAgain.text"], ro["v4.signInAgain.otherAccount"], ro["v4.signInAgain.confirmationRanOut"]]).toEqual([
      "Autentificați-vă pentru a continua",
      "Ați fost deconectat. Tot ce este pe această pagină rămâne așa cum este.",
      "Această pagină aparține altui cont, așa că nu s-a trimis nimic. Autentificați-vă cu acel cont pentru a continua.",
      "Confirmarea de securitate este valabilă cinci minute și a expirat. Confirmați încă o dată și continuăm."
    ]);
  });

  it("what goes on after the sign-in: one sentence for each purpose, and one for everything the person confirms once more", () => {
    const after = (words: Record<string, string>) => Object.fromEntries(Object.entries(words).filter(([key]) => /^v4\.signInAgain\.(?:after\.|pressAgain$)/u.test(key)).map(([key, text]) => [key.slice("v4.signInAgain.".length), text]));
    expect(after(C)).toEqual({
      "after.VERSION": "Once you are signed in, your version is sent by itself.",
      "after.START": "Once you are signed in, your question starts by itself.",
      "after.DIG": "Once you are signed in, your dig starts by itself.",
      "after.CONFIRM": "Once you are signed in, you confirm once more.",
      "after.REQUEST": "Once you are signed in, what you asked for goes on by itself.",
      pressAgain: PRESS_AGAIN
    });
    expect(after(romanian as Record<string, string>)["after.CONFIRM"]).toBe("După ce vă autentificați, confirmați încă o dată.");
  });

  it("a sign-out that failed is said with the sentence the site already has for it, in every language", () => {
    const folder = resolve(import.meta.dirname, "../../apps/ui/messages");
    const languages = readdirSync(folder);
    expect(languages.length).toBeGreaterThan(30);
    for (const language of languages) {
      const [mine, theirs] = ["v4", "newDebate"].map((name) => JSON.parse(readFileSync(resolve(folder, language, `${name}.json`), "utf8")) as Record<string, string>);
      expect(mine!["v4.signInAgain.signOutFailed"], language).toBe(theirs!["newDebate.legalGate.signOutFailed"]);
    }
  });
});
