// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ContractHttpError, createContractClient } from "@debateai/contract";
import { ExportDownloadClient } from "../../apps/ui/components/ExportDownloadClient.js";
import { SocialCompleteFlow } from "../../apps/ui/components/auth/SocialCompleteFlow.js";
import { PENDING_EXPORT_KEY } from "../../apps/ui/lib/dataExportPending.js";
import { endSession, finishSessionCleanup } from "../../apps/ui/lib/endSession.js";
import { safeReturnPath } from "../../apps/ui/lib/returnPath.js";
import settings from "../../apps/ui/messages/en/settings.json" with { type: "json" };
import { holdSessionCookies } from "../support/sessionCookie.js";

const token = "t".repeat(43);
const filename = "dialectical-engine-export-2026-10-08.zip";
const bytes = new Uint8Array([80, 75, 3, 4]).buffer;
const browser = vi.hoisted(() => ({ authenticate: vi.fn(async () => ({})), register: vi.fn(), cancel: vi.fn(), supportsConditional: vi.fn() }));
const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => browser }));
let root: Root | null = null;
let host: HTMLDivElement | null = null;
const stub = () => ({ downloadDataExport: vi.fn(async () => ({ bytes, filename })) });
async function mount(view: React.ReactNode) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => { root!.render(view); });
  return host;
}
async function flush() { await act(async () => { await Promise.resolve(); }); }
function button(text: string) { const found = [...(host?.querySelectorAll("button") ?? [])].find((item) => item.textContent?.includes(text)); if (!found) throw new Error(`BUTTON_MISSING:${text}`); return found; }
// The emailed link is opened in a signed-in browser unless a test says otherwise (D-13 opens it in one with no session).
let cookies: ReturnType<typeof holdSessionCookies> | null = null;
beforeEach(() => { sessionStorage.clear(); window.history.replaceState(null, "", "/export"); cookies = holdSessionCookies(); });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; host?.remove(); host = null; sessionStorage.clear(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); cookies?.drop(); cookies = null; });

it("D-1 stashes the fragment token and strips it from browser history", async () => {
  window.history.replaceState(null, "", `/export#${token}`);
  const replace = vi.spyOn(window.history, "replaceState");
  const pending = { downloadDataExport: vi.fn(() => new Promise<never>(() => {})) };
  await mount(<ExportDownloadClient catalog={settings} client={pending as never} />);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(token);
  expect(window.location.hash).toBe("");
  expect(replace).toHaveBeenCalledWith(null, "", "/export");
  replace.mockRestore();
});
it("D-2 sends signed-out users to login without the token in the URL", async () => {
  for (const error of [new ContractHttpError("SESSION_REQUIRED", 401, "signed out"), new ContractHttpError("HTTP_ERROR", 401, "signed out", "COOKIE_SESSION_REQUIRED")]) {
    sessionStorage.setItem(PENDING_EXPORT_KEY, token);
    const client = stub(); client.downloadDataExport.mockRejectedValue(error);
    const assign = vi.fn(); const replacement = Object.create(window); Object.defineProperty(replacement, "location", { value: { ...window.location, assign, pathname: "/export", hash: "" } });
    vi.stubGlobal("window", replacement);
    await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
    expect(assign).toHaveBeenCalledWith("/login?next=/export");
    expect(JSON.stringify(assign.mock.calls)).not.toContain(token);
    await act(async () => root!.unmount()); root = null; host?.remove(); host = null; vi.unstubAllGlobals();
  }
});
it("D-13 a browser that holds no session goes to sign-in without sending the link, and keeps it for afterwards", async () => {
  // No session cookies: the download could only be refused, and that refusal makes the browser forget the site password.
  cookies?.drop(); cookies = null;
  const realHistory = window.history;
  for (const arrival of ["fragment", "kept"] as const) {
    if (arrival === "kept") sessionStorage.setItem(PENDING_EXPORT_KEY, token); else sessionStorage.clear();
    const client = stub();
    const assign = vi.fn(); const replacement = Object.create(window);
    Object.defineProperty(replacement, "location", { value: { ...window.location, assign, pathname: "/export", search: "", hash: arrival === "fragment" ? `#${token}` : "" } });
    Object.defineProperty(replacement, "history", { value: realHistory });
    vi.stubGlobal("window", replacement);
    await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
    expect(client.downloadDataExport, arrival).not.toHaveBeenCalled();
    expect(assign, arrival).toHaveBeenCalledWith("/login?next=/export");
    expect(JSON.stringify(assign.mock.calls)).not.toContain(token);
    expect(sessionStorage.getItem(PENDING_EXPORT_KEY), arrival).toBe(token);
    await act(async () => root!.unmount()); root = null; host?.remove(); host = null; vi.unstubAllGlobals();
  }
});
it("D-3 starts the ZIP download and the button downloads it again", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const create = vi.fn(() => "blob:export-fixture"); Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.title"]);
  // The redesign: the sentence is the card's title, its second sentence the line under it.
  expect(host?.querySelector("h1")?.textContent).toBe(settings["settings.export.download.startingTitle"]);
  expect(host?.textContent).toContain(settings["settings.export.download.startingText"]);
  expect(button(settings["settings.export.download.button"])).toBeTruthy();
  expect(click).toHaveBeenCalled();
  expect(click.mock.instances[0]?.download).toBe(filename);
  await act(async () => button(settings["settings.export.download.button"]).click());
  expect(click).toHaveBeenCalledTimes(2);
  expect(client.downloadDataExport).toHaveBeenCalledWith(token);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  click.mockRestore();
});
it("FIX-UI U-N3 clears a pending link on completed sign-out but preserves it on failure", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  await expect(endSession({ logout: vi.fn(async () => { throw new Error("OFFLINE"); }) }, { redirectTo: null })).rejects.toThrow("OFFLINE");
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(token);
  await endSession({ logout: vi.fn(async () => {}) }, { redirectTo: null });
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  await endSession({ logout: vi.fn(async () => {}), revokeAllSessions: vi.fn(async () => {}) }, { all: true, redirectTo: null });
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  await endSession({ logout: vi.fn(async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "ended"); }) }, { redirectTo: null });
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  finishSessionCleanup(null);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
});
it("D-4 clears a wrong-account token and omits Back to Settings", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); client.downloadDataExport.mockRejectedValue(new ContractHttpError("HTTP_ERROR", 403, "wrong", "EXPORT_WRONG_ACCOUNT"));
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.wrongAccountTitle"]);
  expect(host?.textContent).toContain(settings["settings.export.download.wrongAccountText"]);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  expect(host?.querySelector('a[href="/settings"]')).toBeNull();
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.wrongAccountTitle"]);
  expect(host?.textContent).not.toContain(settings["settings.export.download.reopenTitle"]);
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  expect(client.downloadDataExport).toHaveBeenCalledTimes(1);
});
it("D-5 keeps the L4 refusal after reload and offers a confirmed new request", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); client.downloadDataExport.mockRejectedValue(new ContractHttpError("HTTP_ERROR", 404, "invalid", "EXPORT_LINK_INVALID"));
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.invalid"]);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  const request = button(settings["settings.export.requestAgain"]);
  expect(request.closest("form")?.getAttribute("action")).toBe("/settings");
  expect(request.getAttribute("name")).toBe("request-export");
  expect(request.getAttribute("value")).toBe("1");
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.invalid"]);
  expect(host?.textContent).not.toContain(settings["settings.export.download.reopenTitle"]);
  expect(button(settings["settings.export.requestAgain"])).toBeTruthy();
  expect(client.downloadDataExport).toHaveBeenCalledTimes(1);
});
for (const [name, fragment] of [
  ["cut-off token", "t".repeat(42)],
  ["short fragment", "abc"],
  ["stray character", "t".repeat(42) + "!"],
] as const) {
  it(`V-37 ${name} shows an incomplete-link message without replacing the emailed link`, async () => {
    window.history.replaceState(null, "", `/export#${fragment}`);
    const client = stub(); await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
    expect(host?.textContent).toContain(settings["settings.export.download.incompleteTitle"]); expect(host?.textContent).toContain(settings["settings.export.download.incompleteText"]);
    expect(host?.textContent).not.toContain(settings["settings.export.download.invalid"]);
    expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
    expect(host?.querySelector('a.btn[href="/settings"]')).not.toBeNull();
    expect(client.downloadDataExport).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    if (name === "short fragment") {
      await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
      await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
      expect(host?.textContent).toContain(settings["settings.export.download.incompleteTitle"]); expect(host?.textContent).toContain(settings["settings.export.download.incompleteText"]);
    }
  });
}
it("V-37 a malformed fragment pasted on the open page shows the incomplete-link message", async () => {
  const client = stub(); await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  await act(async () => {
    window.history.replaceState(null, "", "/export#abc");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(host?.textContent).toContain(settings["settings.export.download.incompleteTitle"]); expect(host?.textContent).toContain(settings["settings.export.download.incompleteText"]);
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  expect(client.downloadDataExport).not.toHaveBeenCalled();
});
it("V-37 a damaged saved token uses the incomplete-link message", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, "t".repeat(42));
  const client = stub(); await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.incompleteTitle"]); expect(host?.textContent).toContain(settings["settings.export.download.incompleteText"]);
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  expect(client.downloadDataExport).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
});
it("N3 sign-out forgets a refused link outcome before the next bare export visit", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); client.downloadDataExport.mockRejectedValue(new ContractHttpError("HTTP_ERROR", 404, "invalid", "EXPORT_LINK_INVALID"));
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.invalid"]);
  await endSession({ logout: vi.fn(async () => {}) }, { redirectTo: null });
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain("Open the download link from your email.");
  expect(host?.textContent).not.toContain(settings["settings.export.download.invalid"]);
  expect(host?.textContent).not.toContain(settings["settings.export.download.reopenTitle"]);
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  expect(client.downloadDataExport).toHaveBeenCalledTimes(1);
});
it("D-6 keeps a held link and provides Back to Settings", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); client.downloadDataExport.mockRejectedValue(new ContractHttpError("HTTP_ERROR", 423, "held", "EXPORT_ACCOUNT_HELD"));
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.held"]);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(token);
  expect(host?.querySelector('a.btn[href="/settings"]')).not.toBeNull();
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.held"]);
  expect(client.downloadDataExport).toHaveBeenCalledTimes(2);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(token);
});
it("D-7 allows the exact export return path", () => {
  expect(safeReturnPath("/export")).toBe("/export");
});
it("D-8 resumes pending export after social sign-in and otherwise uses the old destination", async () => {
  for (const pending of [true, false]) {
    if (pending) sessionStorage.setItem(PENDING_EXPORT_KEY, token); else sessionStorage.removeItem(PENDING_EXPORT_KEY);
    window.history.replaceState(null, "", `/social/complete#kind=login&token=${"a".repeat(43)}&next=/settings`);
    browser.authenticate.mockResolvedValue({});
    const client = { socialLoginStatus: vi.fn(async () => ({ expires_at: new Date(Date.now() + 300000).toISOString(), available_methods: ["passkey"] })), beginPasskeyLogin: vi.fn(async () => ({ challenge_handle: "h".repeat(43), options: {} })), completePasskeyLogin: vi.fn(async () => ({ status: "authenticated", csrf_token: "c".repeat(43) })) };
    await mount(<SocialCompleteFlow client={client as never} />);
    const assign = vi.fn(); const replacement = Object.create(window); Object.defineProperty(replacement, "location", { value: { ...window.location, assign } });
    vi.stubGlobal("window", replacement);
    await act(async () => button("Use a passkey").click()); await flush();
    if (pending) { expect(navigation.push).toHaveBeenCalledWith("/export"); expect(assign).not.toHaveBeenCalled(); }
    else { expect(assign).toHaveBeenCalledWith("/settings"); expect(navigation.push).not.toHaveBeenCalled(); }
    await act(async () => root!.unmount()); root = null; host?.remove(); host = null; vi.unstubAllGlobals(); navigation.push.mockClear();
  }
});
it("D-9 sends the token in a POST body and never in a fetch URL", async () => {
  const urls: string[] = []; const bodies: string[] = [];
  const fetcher = vi.fn(async (url: URL, init: RequestInit) => { urls.push(String(url)); bodies.push(String(init.body)); return new Response(bytes, { status: 200, headers: { "content-disposition": `attachment; filename="${filename}"` } }); });
  const client = createContractClient("https://app.test", fetcher as never);
  await client.downloadDataExport(token);
  expect(urls).toEqual(["https://app.test/v1/account/export/download"]);
  expect(urls.join(" ")).not.toContain(token);
  expect(JSON.parse(bodies[0]!)).toEqual({ token });
});
it("D-10 keeps an unavailable link, shows a status and no download control", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); client.downloadDataExport.mockRejectedValue(new ContractHttpError("HTTP_ERROR", 503, "unavailable", "EXPORT_UNAVAILABLE"));
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.title"]);
  expect(host?.querySelector('[role="status"]')?.textContent).toContain(settings["settings.export.download.unavailableTitle"]);
  expect(host?.querySelector('[role="status"]')?.textContent).toContain(settings["settings.export.download.unavailableText"]);
  expect(host?.querySelector('a.btn[href="/settings"]')).not.toBeNull();
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  expect(host?.querySelector("a[download]")).toBeNull();
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(token);
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.unavailableTitle"]);
  expect(client.downloadDataExport).toHaveBeenCalledTimes(2);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBe(token);
});
it("D-11 tells a bare export visitor to open the emailed link without asserting it works", async () => {
  const client = stub(); await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain("Open the download link from your email.");
  expect(host?.textContent).not.toContain(settings["settings.export.download.reopenTitle"]);
  expect(host?.textContent).not.toContain(settings["settings.export.download.invalid"]);
  expect(host?.querySelector('a.btn[href="/settings"]')).not.toBeNull();
  expect(client.downloadDataExport).not.toHaveBeenCalled();
});

it("V-33 reload after a successful download keeps the reopen line without a request button", async () => {
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const client = stub(); const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:export-fixture") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(host?.textContent).toContain(settings["settings.export.download.reopenTitle"]);
  expect(host?.textContent).not.toContain(settings["settings.export.requestAgain"]);
  expect(client.downloadDataExport).toHaveBeenCalledTimes(1);
  click.mockRestore();
});

it("D-12 accepts a new emailed fragment on the already open export page", async () => {
  const client = stub();
  sessionStorage.setItem(PENDING_EXPORT_KEY, token);
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:export-fixture") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
  expect(client.downloadDataExport).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem(PENDING_EXPORT_KEY)).toBeNull();
  await act(async () => {
    window.history.replaceState(null, "", `/export#${token}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(client.downloadDataExport).toHaveBeenCalledTimes(2);
  expect(client.downloadDataExport).toHaveBeenLastCalledWith(token);
  expect(window.location.hash).toBe("");
  expect(click).toHaveBeenCalledTimes(2);
  // The redesign: the sentence is the card's title, its second sentence the line under it.
  expect(host?.querySelector("h1")?.textContent).toBe(settings["settings.export.download.startingTitle"]);
  expect(host?.textContent).toContain(settings["settings.export.download.startingText"]);
  click.mockRestore();
});
