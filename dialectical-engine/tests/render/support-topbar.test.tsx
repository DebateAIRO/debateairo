// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { setPathname } from "next/navigation";
import { TopBar } from "../../apps/ui/components/TopBar.js";

vi.mock("next/navigation",async () =>
  vi.importActual("./stubs/next-navigation.js")
);

function render(pathname:string): Document {
  setPathname(pathname);
  return new DOMParser().parseFromString(renderToStaticMarkup(<TopBar />),"text/html");
}

function linkByText(document:Document,label:string): HTMLAnchorElement | undefined {
  return [...document.querySelectorAll<HTMLAnchorElement>("a")]
    .find(link => link.textContent?.replace(/\s+/gu," ").trim() === label);
}

/*
 * The redesign (build/app/kit.js `top`) has one top bar for the whole app. Before the session is read it shows the
 * wordmark and nothing of an account: no synthetic identity, no role chip, nothing fetched while it renders. The
 * sign-in pages draw their own chrome (the auth shell marks itself data-own-chrome and the bar steps back), and the
 * debate pages, private and public, now carry the same bar as every other page (their designs' shell is "app").
 */
const shellCss = readFileSync(`${process.cwd()}/apps/ui/app/design/shell.css`, "utf8");

describe("Support-visible global Account navigation",() => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch",fetchMock);
  });

  it("shows the wordmark and no synthetic identity before the session is read",() => {
    const document = render("/");
    expect(document.querySelectorAll("header.topbar").length).toBe(1);
    expect(document.querySelector("header.topbar a.brand")).not.toBeNull();
    expect(document.querySelector(".roleChip")).toBeNull();
    expect(document.querySelector("button.av")).toBeNull();
    expect(linkByText(document,"Log in")).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["/login","/sign-up","/verify-email","/enroll-mfa"])(
    "offers no account controls on %s, and steps back for the page's own chrome",
    pathname => {
      const document = render(pathname);

      expect(document.querySelector("button.av")).toBeNull();
      expect(document.querySelector(".roleChip")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(shellCss).toMatch(/\.appShell:has\(\[data-own-chrome\]\) > \.topbar,\s*\.appShell:has\(\[data-own-chrome\]\) > \.footl\{display:none\}/u);
    }
  );

  it.each(["/debate/11111111-1111-4111-8111-111111111111","/public/debate/11111111-1111-4111-8111-111111111111"])(
    "draws the one bar on %s too",
    pathname => {
      const document = render(pathname);

      expect(document.querySelectorAll("header.topbar").length).toBe(1);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});
