import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";

/*
 * The account pages' servers read, with the session cookie of the very request they answer, the sign-in gate's checks and
 * the facts the page shows (lib/accountFirstScreen.ts). Two people asking at the same moment each get their own; a
 * request the server cannot confirm gets none; a fact that fails or is late is left to the browser.
 */

const request = vi.hoisted(() => ({ store: null as unknown as { getStore(): { token: string | null } | undefined; run<T>(value: { token: string | null }, work: () => T): T } }));
const api = vi.hoisted(() => ({ clientFor: null as unknown as (token: string) => unknown, made: [] as string[] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const token = request.store.getStore()?.token ?? null;
      return name === "__Host-debateai-session" && token !== null ? { value: token } : undefined;
    }
  }),
  headers: async () => new Headers({ "user-agent": "account-page-server-reads-test" })
}));
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (_fetch: unknown, token: string) => { api.made.push(token); return api.clientFor(token); }
}));

import { AsyncLocalStorage } from "node:async_hooks";
import { readNoticesFirstScreen, readSecurityFirstScreen, readSettingsFirstScreen } from "../../apps/ui/lib/accountFirstScreen.js";
import { useSeed } from "../../apps/ui/lib/firstScreenSeed.js";

request.store = new AsyncLocalStorage<{ token: string | null }>();
const ANA = "a".repeat(43), BOB = "b".repeat(43);
const as = <T,>(token: string | null, work: () => Promise<T>): Promise<T> => request.store.run({ token }, work);
const after = <T,>(ms: number, value: T): Promise<T> => new Promise((resolve) => { setTimeout(() => resolve(value), ms); });

/** The API as one person sees it; each answer carries that person's token, and takes a while, so two requests overlap. */
function personal(token: string, over: Record<string, () => Promise<unknown>> = {}): Record<string, () => Promise<unknown>> {
  const who = token[0]!, wait = who === "a" ? 30 : 5;
  return {
    readSession: () => after(wait, { user: who }), readAgeConfirmation: () => after(wait, { status: "confirmed" }),
    getBillingSubscription: () => after(wait, { subscription: { plan_id: `plan-${who}` } }), getBillingInvoices: () => after(wait, { invoices: [{ number: `inv-${who}` }] }),
    getBillingUsage: () => after(wait, { plan_id: "PLUS", windows: [] }), readImproveSetting: () => after(wait, { offered: false }),
    readAccountEmail: () => after(wait, { email: `${who}@example.com` }), authMethods: () => after(wait, { methods: [{ label: `key-${who}` }] }),
    authProviders: () => after(wait, { providers: [] }), linkedSocialProviders: () => after(wait, { providers: [] }),
    recoveryEmail: () => after(wait, { email: `r-${who}@example.com` }), pendingMfaRecovery: () => after(wait, { pending: null }),
    phoneProfile: () => after(wait, { phone_masked: `phone-${who}` }), readModerationStatements: () => after(wait, { statements: [{ statement_id: `st-${who}` }] }),
    ...over
  };
}

beforeEach(() => { api.made.length = 0; api.clientFor = (token) => personal(token); });
afterEach(() => { vi.useRealTimers(); });

describe("the account pages' server reads", () => {
  it("two people asking at once each get their own facts, read with their own session, and no one else's", async () => {
    const [ana, bob, anaSecurity, bobSecurity, anaNotices, bobNotices] = await Promise.all([
      as(ANA, readSettingsFirstScreen), as(BOB, readSettingsFirstScreen), as(ANA, readSecurityFirstScreen),
      as(BOB, readSecurityFirstScreen), as(ANA, readNoticesFirstScreen), as(BOB, readNoticesFirstScreen)
    ]);
    expect(api.made.filter((token) => token === ANA)).toHaveLength(3);
    expect(api.made.filter((token) => token === BOB)).toHaveLength(3);
    expect([ana!.email, bob!.email]).toEqual([{ email: "a@example.com" }, { email: "b@example.com" }]);
    for (const [mine, other] of [[ana, "b"], [anaSecurity, "b"], [anaNotices, "b"], [bob, "a"], [bobSecurity, "a"], [bobNotices, "a"]] as const) {
      expect(JSON.stringify(mine)).not.toMatch(new RegExp(`(?:plan|inv|key|phone|st|r)-${other}\\b|"${other}@example`));
    }
    // Asked again, the same person is read for again: nothing is kept between requests.
    api.clientFor = (token) => personal(token, { readAccountEmail: async () => ({ email: "changed@example.com" }) });
    expect((await as(ANA, readSettingsFirstScreen))!.email).toEqual({ email: "changed@example.com" });
    expect(new Set([ana!.stamp, bob!.stamp, anaSecurity!.stamp, bobSecurity!.stamp, anaNotices!.stamp, bobNotices!.stamp]).size).toBe(6);
  });

  it("no session cookie: nothing is asked, and the gate checks in the browser", async () => {
    for (const read of [readSettingsFirstScreen, readSecurityFirstScreen, readNoticesFirstScreen]) expect(await as(null, read)).toBeNull();
    expect(api.made).toEqual([]);
  });

  it("a session the server does not confirm, or the age check owed: no fact leaves the server", async () => {
    for (const over of [{ readSession: () => Promise.reject(new Error("401")) }, { readAgeConfirmation: async () => ({ status: "required" }) }, { readAgeConfirmation: () => Promise.reject(new Error("503")) }]) {
      api.clientFor = (token) => personal(token, over);
      for (const read of [readSettingsFirstScreen, readSecurityFirstScreen, readNoticesFirstScreen]) expect(await as(ANA, read)).toBeNull();
    }
  });

  it("a failed or late fact is left out, and the rest still goes", async () => {
    api.clientFor = (token) => personal(token, { recoveryEmail: () => Promise.reject(new Error("503")), phoneProfile: () => new Promise(() => undefined) });
    const first = await as(ANA, readSecurityFirstScreen);
    expect(first!.recovery).toBeUndefined();
    expect(first!.phone).toBeUndefined();
    expect(first!.methods).toEqual({ methods: [{ label: "key-a" }] });
  });

  it("no billing here is a fact of its own; any other failed plan read is left to the card", async () => {
    api.clientFor = (token) => personal(token, { getBillingSubscription: () => Promise.reject(new ContractHttpError("NOT_FOUND", 404, "HTTP 404")) });
    expect((await as(ANA, readSettingsFirstScreen))!.billing).toEqual({ billing: false });
    api.clientFor = (token) => personal(token, { getBillingSubscription: () => Promise.reject(new ContractHttpError("UNAVAILABLE" as never, 503, "HTTP 503")) });
    expect((await as(ANA, readSettingsFirstScreen))!.billing).toBeUndefined();
  });
});

describe("a seed on the server", () => {
  it("is what this request handed over, every time: the server keeps no list of them", () => {
    function Part({ seed }: { seed: { value: string; stamp: string } | undefined }): ReactElement {
      const { value, fresh } = useSeed(seed, "part");
      return <p>{`${value ?? "none"} ${fresh}`}</p>;
    }
    expect(typeof window).toBe("undefined");
    expect(renderToString(<Part seed={{ value: "ana", stamp: "one" }} />)).toBe("<p>ana true</p>");
    expect(renderToString(<Part seed={{ value: "bob", stamp: "one" }} />)).toBe("<p>bob true</p>");
    expect(renderToString(<Part seed={undefined} />)).toBe("<p>none false</p>");
  });
});
