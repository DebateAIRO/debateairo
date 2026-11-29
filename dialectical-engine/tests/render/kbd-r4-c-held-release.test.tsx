// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import DebatePageClient from "../../apps/ui/app/debate/[id]/DebatePageClient";
import * as api from "../../apps/ui/lib/api";
import { debateDetailFromRunProjection } from "../../apps/ui/lib/v3/adapter";
import home from "../../apps/ui/messages/en/home.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import time from "../../apps/ui/messages/en/time.json";

/**
 * Keyboard audit round 4 (2026-11-12), C7: a held debate (the check still running) shows a short page; when the check
 * clears it, the full page replaces it. The account menu, language and theme are the layout's top bar now, outside the
 * page; the two pages share the debate's head row (build/app/screens/15-classic.js `head`), drawn in the same place, so
 * a person on its control (the AI line's link) must still be on it afterwards, not parked at the top of the page.
 * Mounted as synthesis-hold-page mounts the held page.
 */
const { stream, takeNotice } = vi.hoisted(() => ({ stream: vi.fn(), takeNotice: vi.fn() }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original() as Record<string, unknown>;
  return { ...actual, contractClient: { ...(actual.contractClient as object), takeRemovalNotice: takeNotice, streamEvents: stream } };
});
vi.mock("@/lib/i18n/I18nProvider", () => ({ useChromeI18n: () => ({ locale: "en", catalog: home }) }));

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); stream.mockReset(); takeNotice.mockReset(); document.body.innerHTML = ""; });

const held = debateDetailFromRunProjection({
  run_ref: "run-1", question_line: "Should the city change its plan?", state: "SETTLED",
  hold_until: null, waits_until: null, waits_for: null, synthesis_check: "CHECKING"
} as never);

describe("C7: releasing a held debate keeps focus on the head row's control that had it", () => {
  it("the held page's head-row link is still focused, and the same element, on the full page", async () => {
    vi.useFakeTimers();
    stream.mockImplementation((_id: string, _emit: unknown, signal: AbortSignal) =>
      new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })));
    const finished = { ...held, status: "complete", synthesis_check: undefined };
    vi.spyOn(api, "getDebateBundle")
      .mockResolvedValueOnce({ kind: "loading", detail: held, run: { state: "SETTLED", synthesis_check: "CHECKING" }, questionLanguage: null } as never)
      .mockResolvedValue({ kind: "loading", detail: finished, run: { state: "SETTLED" }, questionLanguage: null } as never);
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    await act(async () => { root.render(<DebatePageClient id="run-1" initialDebate={held} initialPending
      timeCatalog={time} publicCatalog={publicCatalog} homeCatalog={home}
      storyLocale="en" storyCatalog={publicCatalog} />); });
    expect(node.querySelector(".checkingNotice")).not.toBeNull();
    const controls = [...node.querySelectorAll<HTMLElement>("header.cl-head :is(a[href], button, summary, select)")];
    expect(controls.length).toBeGreaterThan(0);
    const control = controls.at(-1)!;
    act(() => control.focus());
    expect(document.activeElement).toBe(control);
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(node.querySelector(".checkingNotice")).toBeNull();
    expect(node.querySelector('header.cl-head .cl-tools button[aria-label="How it works"]')).not.toBeNull();
    expect(control.isConnected).toBe(true);
    expect(document.activeElement).toBe(control);
    act(() => root.unmount());
    node.remove();
  });
});
