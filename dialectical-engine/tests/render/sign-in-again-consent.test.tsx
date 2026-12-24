// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { mount, unmount } from "./task11-harness.js";

/** The stand-in server, by who is signed in, and whether that account agreed to the use of sensitive information. */
const server = vi.hoisted(() => {
  const server = { account: null as string | null, agreed: new Set<string>(), sent: [] as string[] };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    const path = address.split("?")[0]!;
    const method = init?.method ?? "GET";
    const { account } = server;
    if (path !== "/api/v1/session") server.sent.push(`${method} ${path.replace("/api/v1", "")} as ${account}`);
    if (server.account === null) return Response.json({ error: "SESSION_REQUIRED" }, { status: 401 });
    if (path === "/api/v1/session") return Response.json({ asker_id: account, session_id: "22222222-2222-4222-8222-222222222222", caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
    if (path === "/api/v1/account/sensitive-data-consent") {
      if (method === "POST") server.agreed.add(account!);
      return Response.json({ status: server.agreed.has(account!) ? "given" : "required" });
    }
    if (path === "/api/v1/asks") {
      return server.agreed.has(account!) ? Response.json({ run_ref: "11111111-1111-4111-8111-111111111111", status: "QUEUED" }, { status: 202 })
        : Response.json({ error: "SENSITIVE_DATA_CONSENT_REQUIRED", message: "SENSITIVE_DATA_CONSENT_REQUIRED" }, { status: 403 });
    }
    return Response.json({ error: "NOT_FOUND" }, { status: 503 });
  }) as typeof fetch;
  return server;
});
vi.mock("next/navigation", () => ({ usePathname: () => "/debates", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { useV4Ask, type V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";

/*
 * The first Start or dig of a freshly opened page asks the account whether it agreed to the use of sensitive information before anything else,
 * with the real screen for it here. When the sign-in has ended, the person is asked to sign in, once, and never to agree to what they agreed
 * to long ago; and an "I agree" pressed after the sign-in ended is kept and saved.
 */
const words = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = words("v4");
const HOME = words("home");
const RUN = "11111111-1111-4111-8111-111111111111";
const ANA = "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MARIA = "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let sessions = 0;
let cookies: Readonly<{ drop(): void }> | null = null;
const holds = (account: string | null): void => {
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(sessions += 1);
  server.account = account;
};
/** The session is over on the server; the browser still holds its cookie, as when its time ran out. */
const ends = (): void => { server.account = null; };
const settle = () => act(async () => { for (let i = 0; i < 25; i += 1) await new Promise((done) => setTimeout(done, 0)); });
const signsIn = async (account: string) => { holds(account); await act(async () => { announceSessionChange(); }); await settle(); };
const signInDialog = () => document.querySelector<HTMLElement>("[data-sign-in-again]");
const consentScreen = () => document.querySelector<HTMLElement>("[data-dialog=sensitive-data-consent]");
const press = async (selector: string) => { await act(async () => { document.querySelector<HTMLElement>(selector)!.click(); }); await settle(); };

const cleanups: Array<() => Promise<void>> = [];
beforeEach(() => {
  server.agreed = new Set();
  server.sent = [];
  holds(ANA);
  pageLoaded(heldSessionCookie, "/debates");
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  holds(null);
  vi.restoreAllMocks();
});

const page = async (dig: boolean) => {
  let submit: ReturnType<typeof useV4Ask>["submit"] | null = null;
  const Page = (): ReactNode => {
    const ask = useV4Ask({ catalog: V4, homeCatalog: HOME, newDebateCatalog: words("newDebate"), locale: "en", crisisCountryHint: null, mode: "quick",
      readingLevel: "plain", ...(dig ? { dig: { parentRunId: RUN, picks: 0 } } : {}) } as never);
    submit = ask.submit;
    return <>{ask.dialogs}</>;
  };
  const { host, root } = await mount(<><SignInAgainHost catalog={{ ...V4, ...words("auth") }} /><Page /></>);
  cleanups.push(() => unmount(root, host));
  await settle();
  server.sent = [];
  const result = { outcome: null as V4AskOutcome | null };
  return { result, start: async () => {
    await act(async () => {
      void submit!("What would the tram line cost each year?", "quick", dig ? "dig" : undefined, dig ? { parent_run_id: RUN, places: ["path:p1"], mode: "quick" } as never : undefined)
        .then((one) => { result.outcome = one; });
    });
    await vi.waitFor(async () => { await settle(); if (signInDialog() === null && consentScreen() === null && result.outcome === null) throw new Error("nothing yet"); }, 3_000);
  } };
};
const sentTo = (path: string): readonly string[] => server.sent.filter((one) => one.includes(path));

describe.each([["Start", false, "START"], ["a dig", true, "DIG"]] as const)("%s as the first press of a page whose sign-in has ended", (_name, dig, purpose) => {
  it("the account agreed long ago: the sign-in is asked, not the agreement, and the debate starts by itself", async () => {
    server.agreed.add(ANA);
    const { start, result } = await page(dig);
    ends();
    await start();
    expect(consentScreen()).toBeNull();
    expect(signInDialog()!.textContent).toContain(V4[`v4.signInAgain.after.${purpose}`]);
    await signsIn(ANA);
    expect(result.outcome).toMatchObject({ kind: "STARTED" });
    expect(consentScreen()).toBeNull();
    expect(sentTo("/asks as").filter((one) => one.endsWith(ANA))).toEqual([`POST /asks as ${ANA}`]);
  });

  it("the account never agreed: the sign-in, then the agreement, then the debate", async () => {
    const { start, result } = await page(dig);
    ends();
    await start();
    expect(consentScreen()).toBeNull();
    await signsIn(ANA);
    expect(signInDialog()).toBeNull();
    expect(consentScreen()).not.toBeNull();
    expect(result.outcome).toBeNull();
    await press("[data-part=agree]");
    expect(consentScreen()).toBeNull();
    expect(result.outcome).toMatchObject({ kind: "STARTED" });
  });

  it("the sign-in ends while the agreement is on screen: \"I agree\" asks for the sign-in and is then saved", async () => {
    const { start, result } = await page(dig);
    await start();
    expect(consentScreen()).not.toBeNull();
    ends();
    await press("[data-part=agree]");
    expect(consentScreen()!.textContent).not.toContain(HOME["home.sensitiveConsent.failed"]);
    expect(signInDialog()).not.toBeNull();
    await signsIn(ANA);
    expect(server.agreed.has(ANA)).toBe(true);
    expect(result.outcome).toMatchObject({ kind: "STARTED" });
  });

  it("another account signs in instead: it agrees to nothing and starts nothing", async () => {
    const { start, result } = await page(dig);
    await start();
    ends();
    await press("[data-part=agree]");
    server.sent = [];
    await signsIn(MARIA);
    expect(signInDialog()!.getAttribute("data-sign-in-again")).toBe("OTHER_ACCOUNT");
    expect(consentScreen()).toBeNull();
    expect(server.sent).toEqual([]);
    expect(server.agreed.size).toBe(0);
    expect(result.outcome).toBeNull();
  });

  it("the sign-in is closed: nothing was agreed or started, and the person may press again", async () => {
    server.agreed.add(ANA);
    const { start, result } = await page(dig);
    ends();
    await start();
    await press("[data-sign-in-again-close]");
    expect(result.outcome).toMatchObject(dig ? { kind: "REFUSED", message: V4["v4.undo.cancelled"] } : { kind: "STOPPED" });
    expect(consentScreen()).toBeNull();
    expect(sentTo("/asks").every((one) => one.endsWith("null"))).toBe(true);
  });
});
