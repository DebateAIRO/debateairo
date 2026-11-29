// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { DataExportCard } from "../../apps/ui/components/DataExportCard.js";
import { ExportDownloadClient } from "../../apps/ui/components/ExportDownloadClient.js";
import { AccountErasureControls } from "../../apps/ui/components/AccountErasureControls.js";
import { ContractHttpError } from "@debateai/contract";
import settings from "../../apps/ui/messages/en/settings.json" with { type: "json" };

// These pages are only shown to a signed-in person: each test starts in a browser that holds a session's cookies.
beforeEach(() => holdSessionCookies().drop);

let root: Root | null = null; let host: HTMLDivElement | null = null;
const source = (path: string) => readFileSync(resolve(process.cwd(), `apps/ui/${path}`), "utf8");
async function mount(view: React.ReactNode) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); await act(async () => root!.render(view));
  return host;
}
async function flush() { await act(async () => { await Promise.resolve(); }); }
function click(text: string) { const button = [...(host?.querySelectorAll("button") ?? [])].find((item) => item.textContent?.includes(text)); if (!button) throw new Error(`BUTTON_MISSING:${text}`); return act(async () => button.click()); }
const methods = { methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["passkey", "provider", "password_totp"], step_up_providers: ["google", "apple"] };
const exportClient = () => ({ readDataExportStatus: vi.fn(async () => ({ status: "NONE" })), requestDataExport: vi.fn(), authMethods: vi.fn(async () => methods) });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; host?.remove(); host = null; document.head.querySelectorAll("style").forEach((style) => style.remove()); sessionStorage.clear(); vi.unstubAllGlobals(); });

// The redesign (40-settings.js): the old scoped stylesheets (security-confirmation.css, data-export.css) went with the
// foundation. What they guarded stays: Settings' own stylesheet takes its colours from the tokens only, the identity
// check is the same dialog for Export data and Delete account, and its three ways and its fields are reachable and named.
it("Y-1 keeps Settings' own stylesheet on the tokens and inside its own names", () => {
  const css = source("app/design/screens/40-settings.css")
    // A QR code is black on white in both themes, or a phone cannot read it: the one colour that is not a token.
    .replace(/\.st-qr\.is-code\{[^}]*\}/u, "");
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|oklch\(/iu);
  const selectors = [...css.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/(^|\})\s*([^{}@]+)\s*\{/gu)].map((match) => match[2]!.trim());
  expect(selectors.length).toBeGreaterThanOrEqual(5);
  // Every rule names one of the screen's own parts (st-, or the sign-in group's au- parts the Security page shares).
  expect(selectors.every((selector) => /\.(st|au)-/u.test(selector))).toBe(true);
});
it("Y-2 gives export and Delete account the same identity-check dialog", async () => {
  const client = exportClient();
  await mount(<DataExportCard catalog={settings} locale="en" client={client as never} />); await click(settings["settings.export.request"]); await flush();
  const shape = () => {
    const dialog = document.querySelector<HTMLElement>('.scrim.st-scrim > .dlg[role="dialog"][aria-modal="true"]')!;
    const check = dialog.querySelector<HTMLElement>("section.authSecurityConfirmation")!;
    return [dialog.className, check.className, check.getAttribute("aria-label"), check.querySelector("button")?.className];
  };
  const exportShape = shape();
  expect(exportShape).toEqual(["dlg stack crest lit", "authSecurityConfirmation stack g12", "Two-step verification", "btn out wide"]);
  await act(async () => root!.unmount()); root = null; host?.remove(); host = null;
  const erasure = { readAccountErasure: vi.fn(async () => ({ status: "NONE" })), scheduleAccountErasure: vi.fn(), cancelAccountErasure: vi.fn(), authMethods: vi.fn(async () => methods) };
  await mount(<AccountErasureControls catalog={settings} locale="en" client={erasure as never} />); await flush();
  const input = host!.querySelector<HTMLInputElement>("#account-deletion-confirmation")!;
  await act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; setter.call(input, settings["settings.erasure.confirmationPhrase"]); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(settings["settings.erasure.schedule"]); await flush();
  expect(shape()).toEqual(exportShape);
  await click("Password");
  const deleteForm = document.querySelector<HTMLElement>(".authSecurityConfirmation form")!;
  const cancel = [...deleteForm.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Cancel")!;
  expect(cancel.type).toBe("button");
  expect(cancel.className).toBe("btn quiet");
});
it("Y-3 offers all three ways, the chosen password form and its named fields", async () => {
  await mount(<DataExportCard catalog={settings} locale="en" client={exportClient() as never} />); await click(settings["settings.export.request"]); await flush();
  const panel = document.querySelector<HTMLElement>(".authSecurityConfirmation")!;
  // The providers' row, then the passkey with the password way (the design's two wide buttons).
  expect(panel.querySelectorAll(".authSecurityActions").length).toBe(2);
  expect([...panel.querySelectorAll(".authSecurityActions button")].every((button) => button.classList.contains("btn") && button.classList.contains("wide"))).toBe(true);
  expect(panel.querySelector(".authSecurityActions")?.previousElementSibling?.className).toBe("sm t2");
  await click("Password");
  const selected = [...panel.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Password"))!;
  expect(selected.getAttribute("aria-pressed")).toBe("true");
  expect(selected.getAttribute("aria-expanded")).toBe("true");
  const form = panel.querySelector<HTMLElement>("form")!;
  // The design's fields: a visible label tied to its box (no placeholder standing in for it).
  for (const field of form.querySelectorAll<HTMLElement>(".field")) {
    const label = field.querySelector<HTMLLabelElement>("label.label")!; const box = field.querySelector<HTMLInputElement>("input.input")!;
    expect(label.htmlFor).toBe(box.id);
    expect(box.placeholder).toBe("");
  }
  expect(form.querySelector<HTMLInputElement>('[name="security-code"]')?.classList.contains("code")).toBe(true);
  expect(form.querySelector("button[type=submit]")?.className).toBe("btn");
  const cancel = [...panel.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Cancel")!;
  expect(cancel.className).toBe("btn quiet");
});
// The redesign (18-public-help.js, exp): the old title and hint declarations went with data-export.css. What they guarded
// stays: the page's title is the statement card's heading, the message is a status a screen reader is told, and
// a download that is not starting has no download control.
it("Y-4 computes DONE title and message declarations in L1 and L6", async () => {
  const token = "t".repeat(43);
  // A signed-in browser opens the link; one without a session goes to sign-in before any of this shows.
  const cookies = holdSessionCookies();
  onTestFinished(() => cookies.drop());
  for (const unavailable of [false, true]) {
    sessionStorage.setItem("debateai.exportPending", token);
    const client = { downloadDataExport: vi.fn(unavailable ? async () => { throw new ContractHttpError("HTTP_ERROR", 503, "unavailable", "EXPORT_UNAVAILABLE"); } : async () => ({ bytes: new Uint8Array([80, 75]).buffer, filename: "dialectical-engine-export-2026-10-08.zip" })) };
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:fixture") });
    await mount(<ExportDownloadClient catalog={settings} client={client as never} />);
    const card = host!.querySelector<HTMLElement>('.main.narrow section.says[role="status"]')!;
    expect(card.querySelector("p.sm.mut")?.textContent).toBe(settings["settings.export.download.title"]);
    expect(card.querySelector("h1.h-page")?.textContent).toBe(settings[unavailable ? "settings.export.download.unavailableTitle" : "settings.export.download.startingTitle"]);
    expect(card.querySelector(".spot.run") !== null).toBe(!unavailable);
    if (unavailable) expect(host!.querySelector('a.btn[href="/settings"]')).not.toBeNull();
    await act(async () => root!.unmount()); root = null; host?.remove(); host = null; click.mockRestore();
  }
});
