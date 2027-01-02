// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWaitNudge, WAIT_NUDGE_MS } from "../../apps/ui/lib/useWaitNudge.js";

/*
 * 2 Jan 2027: a press on a library tab often stayed on the grey outline for seconds after its list had come, until anything was drawn
 * again. While a wait on the router lasts, the waiting part draws itself again, and only then.
 */
let root: Root;
let drawn = 0;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.useFakeTimers(); drawn = 0; root = createRoot(document.createElement("div")); });
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Part({ waiting }: Readonly<{ waiting: boolean }>) { useWaitNudge(waiting); drawn += 1; return null; }

it("draws again while it waits, and stops with the wait", () => {
  act(() => root.render(<Part waiting={false} />));
  act(() => { vi.advanceTimersByTime(WAIT_NUDGE_MS * 5); });
  expect(drawn).toBe(1);
  act(() => root.render(<Part waiting />));
  for (let at = 0; at < 3; at += 1) act(() => { vi.advanceTimersByTime(WAIT_NUDGE_MS); });
  expect(drawn).toBe(5);
  act(() => root.render(<Part waiting={false} />));
  act(() => { vi.advanceTimersByTime(WAIT_NUDGE_MS * 5); });
  expect(drawn).toBe(6);
});

it("is in every part that waits for the router in a transition", () => {
  const ui = (path: string) => readFileSync(resolve(import.meta.dirname, "../../apps/ui", path), "utf8");
  for (const path of ["components/LibraryLists.tsx", "components/OwnHomeLive.tsx", "app/error.tsx", "app/public/debate/[id]/CouldNotLoad.tsx"]) {
    const source = ui(path);
    expect(source.match(/= useTransition\(\);\n {2}useWaitNudge\(/gu)?.length, path).toBe(source.match(/= useTransition\(\)/gu)?.length);
  }
});
