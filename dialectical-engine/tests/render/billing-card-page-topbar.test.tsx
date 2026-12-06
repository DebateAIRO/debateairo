// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPathname } from "next/navigation";

/**
 * Spec 2026-10-05 §2.18: no page of ours carries a card form any more (NETOPIA's page is NETOPIA's own site), so the
 * card pages keep the site's normal policy and the top bar moves client-side there like everywhere else. `next/link`
 * is stubbed with a marker (the file the UI package resolves).
 */
vi.mock("../../apps/ui/node_modules/next/link.js", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => (
    <a data-client-navigation="next/link" {...props}>{children}</a>
  ),
  // The pressed link's spinner (components/ui/PendingMark.tsx) reads its link's state: no page is on its way here.
  useLinkStatus: () => ({ pending: false })
}));
vi.mock("@/lib/api", () => ({ contractClient: { readSession: async () => ({ session_id: "synthetic-authenticated" }) } }));

import { TopBar } from "../../apps/ui/components/TopBar.js";

let root: Root | undefined;
beforeEach(()=>vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true));
afterEach(async()=>{await act(async()=>root?.unmount());root=undefined;document.body.replaceChildren();vi.unstubAllGlobals();});
async function render(pathname: string): Promise<Document> {
  setPathname(pathname);
  const host=document.createElement("div");document.body.append(host);root=createRoot(host);
  await act(async()=>{root!.render(<TopBar />);for(let turn=0;turn<4;turn++)await Promise.resolve();});
  const trigger=document.querySelector<HTMLButtonElement>('button.av[aria-haspopup="menu"]');
  expect(trigger).not.toBeNull();await act(async()=>trigger!.click());
  return document;
}

/**
 * The bar's links once the account menu is open (the redesign, build/app/kit.js `top`): the brand and the Ask button
 * (both to the ask page), the menu's My questions and Settings.
 */
function topBarLinks(document: Document): readonly (HTMLAnchorElement | null | undefined)[] {
  return [
    document.querySelector<HTMLAnchorElement>('header.topbar a.brand'),
    document.querySelector<HTMLAnchorElement>('header.topbar a.btn.cta'),
    document.querySelector<HTMLAnchorElement>('a[role="menuitem"][href="/debates?maps=all"]'),
    document.querySelector<HTMLAnchorElement>('a[role="menuitem"][href="/settings"]')
  ];
}

describe("N19 the card pages' top bar is the site's own", () => {
  it.each(["/checkout", "/checkout/return", "/settings/card", "/", "/settings", "/new", "/pricing"])(
    "renders the same top bar on %s: the brand and Ask move client-side, the account menu's exits load a document",
    async pathname => {
      const document = await render(pathname);
      const [brand, ask, questions, settings] = topBarLinks(document);

      expect(document.querySelectorAll("header.topbar").length).toBe(1);
      expect(brand?.getAttribute("aria-label")).toBe("Dialectical Engine — home");
      // The wordmark leads home (the header has no Library link); Ask leads to the ask page.
      expect(brand?.getAttribute("href")).toBe("/");
      expect(ask?.getAttribute("href")).toBe("/debates");
      expect(questions).not.toBeNull();
      expect(settings).not.toBeNull();
      // No card page is special any more (spec 2026-10-05 §2.18): the brand and Ask use next/link everywhere.
      expect([brand, ask].every(link => link?.getAttribute("data-client-navigation") === "next/link")).toBe(true);
      // The account menu's exits are always full-document navigations (dev's account menu), on every page.
      expect([questions, settings].every(link => link?.getAttribute("data-client-navigation") === null)).toBe(true);
    }
  );
});
