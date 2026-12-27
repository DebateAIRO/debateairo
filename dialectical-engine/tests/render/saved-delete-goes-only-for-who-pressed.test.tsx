// @vitest-environment jsdom

import { act, useRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type SavedQuestionSummary } from "@debateai/contract";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { useSavedDeletes } from "../../apps/ui/lib/v4/useSavedQuestion.js";
import { openPageOf, type OpenPage } from "../support/open-page-of.js";
import { mount, unmount } from "./task11-harness.js";

/*
 * Delete and Undo of a question kept in the account are sent again by themselves while the site cannot be reached. They go only as whoever
 * pressed them: the next person's sign-in on this page never carries them. The hook is the page's own; the site below is made up.
 */
const ITEM = { id: "5a1c0f3e-2b7d-4c9e-8f00-000000000a01", saved_at: "2026-10-20T09:00:00.000Z" } as unknown as SavedQuestionSummary;
let here: OpenPage;
let offline = false;
let took: string[] = [];
let page: ReturnType<typeof useSavedDeletes>;
let back = 0;
let close: () => Promise<void> = async () => undefined;
const site = (what: string) => async (): Promise<undefined> => {
  if (offline) throw new ContractHttpError("NETWORK", 0, "NETWORK", "NETWORK");
  if (here.account() !== "ana") throw new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
  took.push(what);
  return undefined;
};
const client = { deleteSavedQuestion: site("delete"), keepSavedQuestion: site("keep") } as never;
function Page(): ReactNode {
  const lines = useRef<HTMLElement | null>(null);
  page = useSavedDeletes({ client, onGone: () => undefined, onBack: () => { back += 1; }, lines, whenEmpty: () => null });
  return null;
}
const time = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = (what: () => void): Promise<void> => act(async () => { what(); });

beforeEach(async () => {
  vi.useFakeTimers();
  offline = false;
  took = [];
  back = 0;
  here = await openPageOf("ana", "/debates", act);
  const { host, root } = await mount(<Page />);
  close = () => unmount(root, host);
});
afterEach(async () => {
  await close();
  here.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Delete of a kept question, while the site cannot be reached", () => {
  it.each([["Bogdan pressed", "bogdan"], ["pressed with nobody signed in", null]])("%s, and Ana signs in: her question is not deleted, and its line is back", async (_who, who) => {
    offline = true;
    await here.signsIn(who);
    await press(() => { page.deleteSaved(ITEM); });
    await time(1_000);
    expect(page.waiting).toHaveLength(1);
    await here.signsIn("ana");
    offline = false;
    await time(60_000);
    expect(took).toEqual([]);
    expect(page.waiting).toEqual([]);
    expect(back).toBe(1);
  });

  it("Ana pressed and her session was renewed: it is deleted, once", async () => {
    offline = true;
    await press(() => { page.deleteSaved(ITEM); });
    await time(1_000);
    await here.signsIn("ana");
    offline = false;
    await time(60_000);
    expect(took).toEqual(["delete"]);
    expect(back).toBe(0);
  });
});

describe("Undo of that Delete, while the site cannot be reached", () => {
  const undoneBy = async (who: string): Promise<void> => {
    await press(() => { page.deleteSaved(ITEM); });
    await time(100);
    expect(took).toEqual(["delete"]);
    offline = true;
    if (who !== "ana") await here.signsIn(who);
    await press(() => { page.undoDelete(ITEM.id); });
    await time(1_000);
    await here.signsIn("ana");
    offline = false;
    await time(60_000);
  };

  it("Ana pressed Delete and Bogdan pressed Undo: it is not taken back as hers", async () => {
    await undoneBy("bogdan");
    expect(took).toEqual(["delete"]);
  });

  it("Ana pressed both and her session was renewed: it is taken back", async () => {
    await undoneBy("ana");
    expect(took).toEqual(["delete", "keep"]);
  });
});

it("the Undo stands as long as a dig's", () => { expect(DIG_UNDO_MS).toBe(5_000); });
