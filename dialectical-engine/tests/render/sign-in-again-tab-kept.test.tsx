// @vitest-environment jsdom

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import auth from "../../apps/ui/messages/en/auth.json" with { type: "json" };
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";
import { mount, unmount } from "./task11-harness.js";

const server = vi.hoisted(() => {
  const server = { account: null as string | null, sent: [] as string[] };
  globalThis.fetch = (async (address: string, init?: RequestInit) => {
    const { account } = server;
    if (address === "/api/v1/session") return account === null ? Response.json({ error: "SESSION_REQUIRED" }, { status: 401 })
      : Response.json({ asker_id: account, session_id: "22222222-2222-4222-8222-222222222222", caller_scope: "ASKER", ownership_provenance: "server_session", provisional_identity_model: false });
    server.sent.push(`${init?.method ?? "GET"} ${address.replace("/api/v1", "")} as ${account}`);
    if (address === "/api/v1/auth/logout") { server.leave(); return new Response(null, { status: 204 }); }
    if (account === null) return Response.json({ error: "SESSION_REQUIRED" }, { status: 401 });
    return address.endsWith("/continue") ? Response.json({ state: "CONTINUING" }) : Response.json({ error: "NOT_FOUND" }, { status: 503 });
  }) as typeof fetch;
  return Object.assign(server, { leave: (): void => undefined });
});
const nav = vi.hoisted(() => ({ path: "/debates/11111111-1111-4111-8111-111111111111" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: vi.fn() }) }));

import { SignInAgainDialog } from "../../apps/ui/components/SignInAgainDialog.js";
import { SignInAgainHost } from "../../apps/ui/components/SignInAgainHost.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { contractClient, heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { throughSignIn } from "../../apps/ui/lib/signInAgain.js";

/** What the tab keeps (lib/v4/tabKept.ts), where this site has it; without it the dialog's own half is still tried. */
type TabKept = Readonly<{ TAB_KEPT_ITEM: string; keepWordsInTab(words: string): void; onTabForgotten(heard: () => void): () => void; resetTabKept(): void; tabKeptReady(): Promise<unknown> }>;
const TAB_KEPT = resolve("apps/ui/lib/v4/tabKept.ts");
const tab: TabKept | null = existsSync(TAB_KEPT) ? await import(/* @vite-ignore */ TAB_KEPT) as TabKept : null;

/*
 * Two parts of the site let go of a page when somebody else signs in: what the tab keeps (lib/v4/tabKept.ts) loads it anew at once, and the
 * dialog that asks for an ended sign-in keeps it, off the screen, for its own person. While the dialog is open it is the dialog's.
 */
const RUN = "11111111-1111-4111-8111-111111111111";
const ANA = "owner:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MARIA = "owner:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TYPED = "My own clinic closes its night ward.";
let sessions = 0;
let cookies: Readonly<{ drop(): void }> | null = null;
const holds = (account: string | null): void => {
  cookies?.drop();
  cookies = account === null ? null : holdSessionCookies(sessions += 1);
  server.account = account;
};
server.leave = () => holds(null);
const settle = () => act(async () => { for (let i = 0; i < 25; i += 1) await new Promise((done) => setTimeout(done, 0)); });
const signsIn = async (account: string) => { holds(account); await act(async () => { announceSessionChange(); }); await settle(); };
const step = () => document.querySelector("[data-sign-in-again]")?.getAttribute("data-sign-in-again") ?? null;
const press = async (selector: string) => { await act(async () => { document.querySelector<HTMLElement>(selector)!.click(); }); await settle(); };
const field = () => document.querySelector<HTMLTextAreaElement>("[data-words]");
const kept = () => tab === null ? null : window.sessionStorage.getItem(tab.TAB_KEPT_ITEM);
const keepsTheWords = () => { if (tab !== null) expect(kept()).toContain(TYPED); };
const letGoOnce = () => expect(forgotten).toHaveBeenCalledTimes(tab === null ? 0 : 1);

const cleanups: Array<() => void | Promise<void>> = [];
const loadedAnew = vi.fn();
const forgotten = vi.fn();
const answers: string[] = [];
function Page() {
  const [text, setText] = useState(TYPED);
  return <main><textarea data-words="" value={text} onChange={(event) => setText(event.target.value)} />
    <button data-go="" onClick={() => { void throughSignIn(() => contractClient.continueRun(RUN)).then(() => answers.push("sent"), () => answers.push("not sent")); }}>Go</button></main>;
}
beforeEach(async () => {
  window.sessionStorage.clear();
  tab?.resetTabKept();
  loadedAnew.mockClear();
  forgotten.mockClear();
  answers.length = 0;
  holds(ANA);
  pageLoaded(heldSessionCookie, nav.path);
  if (tab !== null) cleanups.push(tab.onTabForgotten(forgotten));
  const { host, root } = await mount(<><SignInAgainHost catalog={{ ...v4, ...auth } as Record<string, string>} loadAnew={loadedAnew}
    load={async () => (props) => <SignInAgainDialog {...props} load={loadedAnew} />} /><Page /></>);
  cleanups.push(() => unmount(root, host));
  await tab?.tabKeptReady();
  tab?.keepWordsInTab(TYPED);
  await settle();
  keepsTheWords();
  server.sent = [];
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  holds(null);
  vi.restoreAllMocks();
});
/** The sign-in is over on the server, and the person presses. */
const endAndPress = async () => { server.account = null; await press("[data-go]"); expect(step()).toBe("SIGNED_OUT"); };

describe("another account signs in while the sign-in dialog is open", () => {
  it("the dialog says so and keeps the page: nothing loads anew, nothing is left in the tab's storage, and the page's own person finds the words again", async () => {
    await endAndPress();
    await signsIn(MARIA);
    expect(step()).toBe("OTHER_ACCOUNT");
    expect([forgotten.mock.calls.length, loadedAnew.mock.calls.length]).toEqual([0, 0]);
    expect(kept()).toBeNull();
    expect(field()).toBeNull();
    await press("[data-sign-in-again-sign-out]");
    expect(step()).toBe("SIGNED_OUT");
    expect(forgotten).not.toHaveBeenCalled();
    expect(field()!.value).toBe(TYPED);
    await signsIn(ANA);
    expect(step()).toBeNull();
    expect(answers).toEqual(["sent"]);
    expect(server.sent.filter((one) => one.includes("continue"))).toEqual([`POST /runs/${RUN}/continue as null`, `POST /runs/${RUN}/continue as ${ANA}`]);
    expect([forgotten.mock.calls.length, loadedAnew.mock.calls.length]).toEqual([0, 0]);
    expect(field()!.value).toBe(TYPED);
    keepsTheWords();
  });

  it("Close: the page loads anew, once, and the tab keeps nothing of it", async () => {
    await endAndPress();
    await signsIn(MARIA);
    await press("[data-sign-in-again-close]");
    expect(loadedAnew).toHaveBeenCalledTimes(1);
    expect(forgotten).not.toHaveBeenCalled();
    expect(kept()).toBeNull();
    expect(field()).toBeNull();
    expect(answers).toEqual(["not sent"]);
  });

  it("that account is signed out and the dialog closed with nobody signed in: the tab lets go of the page then", async () => {
    await endAndPress();
    await signsIn(MARIA);
    await press("[data-sign-in-again-sign-out]");
    expect(forgotten).not.toHaveBeenCalled();
    await press("[data-sign-in-again-close]");
    letGoOnce();
    expect(kept()).toBeNull();
  });
});

it("the page's own person signs in with the dialog: nothing loads anew, and the tab goes on keeping the words", async () => {
  await endAndPress();
  await signsIn(ANA);
  expect(answers).toEqual(["sent"]);
  expect(forgotten).not.toHaveBeenCalled();
  keepsTheWords();
});

it.runIf(tab !== null)("with no dialog open, another account's sign-in lets go of the page at once, as before", async () => {
  await signsIn(MARIA);
  expect(step()).toBeNull();
  letGoOnce();
  expect(kept()).toBeNull();
});

