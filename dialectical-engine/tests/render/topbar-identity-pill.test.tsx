// @vitest-environment jsdom
/*
 * The top bar's account button (the redesign, build/app/kit.js `top` and 25-gates AccountMenuOpen): a round face with
 * the first letter of the account's own pseudonym, and the pseudonym itself at the head of its menu. The button's name
 * holds the pseudonym after the generic words. A read without a pseudonym leaves the generic words, and the face shows
 * the first letter of the address and nothing else of it. (Before the redesign this was the identity pill of Design
 * Document v2, 3a; the behaviour it guarded is the same.)
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPathname } from "next/navigation";

const account = vi.hoisted(() => ({ read: (): Promise<unknown> => Promise.reject(new Error("unset")) }));
vi.mock("@/lib/api", () => ({ contractClient: {
  readSession: () => Promise.resolve({ session_id: "synthetic" }),
  readAccountEmail: () => account.read(),
  logout: async () => {}
} }));

import { TopBar } from "../../apps/ui/components/TopBar.js";

let root: Root | undefined;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); vi.unstubAllGlobals(); });

async function renderBar(): Promise<HTMLElement> {
  setPathname("/");
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(<TopBar />); for (let turn = 0; turn < 8; turn++) await Promise.resolve(); });
  return host;
}
const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>("button.av");
async function openMenu(host: HTMLElement): Promise<HTMLElement | null> {
  await act(async () => { button(host)?.click(); for (let turn = 0; turn < 4; turn++) await Promise.resolve(); });
  return document.querySelector<HTMLElement>('[role="menu"]');
}

describe("the top bar's account button", () => {
  it("shows the account's pseudonym's first letter on the face, the pseudonym in the menu, and names the button with it", async () => {
    account.read = () => Promise.resolve({ email: "maria@example.com", recovery_email: null, pending: null, pseudonym: "CobaltFalcon4821" });
    const host = await renderBar();
    expect(button(host)?.textContent).toBe("C");
    expect(button(host)?.getAttribute("aria-label")).toBe("Your account: CobaltFalcon4821");
    const menu = await openMenu(host);
    expect(menu?.querySelector(".menuWho")?.textContent).toBe("CobaltFalcon4821");
    expect(document.body.textContent).not.toContain("maria");
  });

  it("keeps the generic words when the read carries no pseudonym, and shows only the address's first letter", async () => {
    account.read = () => Promise.resolve({ email: "maria@example.com", recovery_email: null, pending: null });
    const host = await renderBar();
    expect(button(host)?.textContent).toBe("M");
    expect(button(host)?.getAttribute("aria-label")).toBe("Your account");
    const menu = await openMenu(host);
    expect(menu?.querySelector(".menuWho")).toBeNull();
    expect(document.body.textContent).not.toContain("maria");
  });

  it("leaves a plain face and the generic words when the read fails", async () => {
    account.read = () => Promise.reject(new Error("EMAIL_CHANGE_UNAVAILABLE"));
    const host = await renderBar();
    expect(button(host)?.textContent).toBe("");
    expect(button(host)?.getAttribute("aria-label")).toBe("Your account");
  });
});
