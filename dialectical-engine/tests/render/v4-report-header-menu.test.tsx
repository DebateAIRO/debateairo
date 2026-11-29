// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The owner's answers of 5 Nov 2026 (OPEN-OWNER-QUESTIONS-2026-11-04.md, "Your answers"):
 *   question 12 B  "Open in the classic view" is in the account menu only (journey-f19, "nowhere else"): the report page's
 *                  foot link and its small link under "Ask a new question" went. Since every debate became a V4 one the
 *                  report handed its menu no classic view at all (v4-report-versions pins "no classic view anywhere").
 *   level ruling   the reading level is fixed for a debate: no link of the report's controls carries a ?level=.
 * The redesign (build/app/screens/22-report.js, 28 Nov 2026): the report draws no header row and no account button of its
 * own. The app's one top bar (components/TopBar.tsx, the shell's, with its own tests) holds the account menu above every
 * page; the report's own controls are its side column's parts: the way back, Share and Print, and the steps. Here: those
 * parts carry no account menu, no classic view and no level, and Share's list behaves as a menu does.
 */
vi.mock("@/lib/api", () => ({
  contractClient: {
    readSession: async () => ({ session_id: "synthetic" }),
    readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null }),
    logout: async () => undefined,
    revokeAllSessions: async () => ({ revoked: 0 })
  }
}));

import { ReportBack, ReportShare, ReportSteps, type ReportShareItem } from "../../apps/ui/components/v4/V4ReportHeader.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const RUN = "11111111-1111-4111-8111-111111111111";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  window.history.replaceState(null, "", `/v4/debate/${RUN}/report?level=expert`);
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.replaceChildren();
});

const chosen: string[] = [];
const SHARE: readonly ReportShareItem[] = [
  { id: "print", label: "Print", onSelect: () => { chosen.push("print"); } },
  { id: "copy", label: "Copy link (only you can open it)", onSelect: () => { chosen.push("copy"); } }
];

async function mount(): Promise<HTMLDivElement> {
  chosen.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <>
      <aside>
        <ReportBack catalog={CATALOG} href={`/v4/debate/${RUN}`} />
        <ReportShare catalog={CATALOG} share={SHARE} status={null} />
      </aside>
      <ReportSteps catalog={CATALOG} mapHref={`/v4/debate/${RUN}`} />
      <button type="button" id="elsewhere">Elsewhere</button>
    </>
  ));
  await act(async () => {
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  });
  return host;
}

const shareButton = (node: ParentNode) => node.querySelector<HTMLButtonElement>("[data-report-share-button]")!;
const choices = (node: ParentNode) => [...node.querySelectorAll<HTMLButtonElement>("[data-report-share] [data-share]")];

describe("the report's own controls (the redesign: the account menu is the top bar's)", () => {
  it("question 12 B and the level ruling: no account button, no classic view, and no link carries ?level=", async () => {
    const node = await mount();
    expect(node.querySelector("button.av, [role=menu]")).toBeNull();
    expect(node.querySelectorAll(`a[href="/debate/${RUN}"]`)).toHaveLength(0);
    await act(async () => shareButton(node).click());
    expect(node.querySelectorAll(`a[href="/debate/${RUN}"]`)).toHaveLength(0);
    const hrefs = [...node.querySelectorAll("a[href]")].map((link) => link.getAttribute("href")!);
    // The way back and the steps' "The map", to the debate's own map.
    expect(hrefs).toEqual([`/v4/debate/${RUN}`, `/v4/debate/${RUN}`]);
    expect(hrefs.filter((href) => href.includes("level="))).toEqual([]);
  });

  it("Share opens its list on its first choice; Escape closes it and gives focus back to Share", async () => {
    const node = await mount();
    const share = shareButton(node);
    expect(share.getAttribute("aria-expanded")).toBe("false");
    await act(async () => share.click());
    expect(share.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(choices(node)[0]);
    await act(async () => choices(node)[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(choices(node)).toHaveLength(0);
    expect(document.activeElement).toBe(share);
  });

  it("a choice closes the list, gives focus back to Share and does what it says; Print is a pill of its own too", async () => {
    const node = await mount();
    await act(async () => shareButton(node).click());
    await act(async () => choices(node)[1]!.click());
    expect(chosen).toEqual(["copy"]);
    expect(choices(node)).toHaveLength(0);
    expect(document.activeElement).toBe(shareButton(node));
    await act(async () => node.querySelector<HTMLButtonElement>("[data-report-print]")!.click());
    expect(chosen).toEqual(["copy", "print"]);
  });

  it("a press outside, or focus leaving it, closes the list", async () => {
    const node = await mount();
    await act(async () => shareButton(node).click());
    await act(async () => document.getElementById("elsewhere")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(choices(node)).toHaveLength(0);
    await act(async () => shareButton(node).click());
    expect(choices(node)).toHaveLength(2);
    await act(async () => document.getElementById("elsewhere")!.focus());
    expect(choices(node)).toHaveLength(0);
  });
});
