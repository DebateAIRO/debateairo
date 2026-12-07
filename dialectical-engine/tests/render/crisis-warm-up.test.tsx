// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crisisWarmUp } from "../../apps/ui/lib/crisisWarmUp";

/**
 * Phone loading (6 Dec 2026). The crisis check's first run compiles about 1,570 patterns: close to a second on a laptop,
 * many seconds on a phone, and about 50 MB. It used to start 200 ms after every page with a question box opened, taking
 * half of the phone's main thread while the page was still loading, on pages where nobody then typed a question.
 * Now the warm-up waits for the page to finish loading AND for a sign that the person will write (a text field has the
 * focus or is typed in, or the page already holds a question). The check itself is unchanged: a press of Start runs it
 * whether the patterns are warm or not.
 */

const PATTERNS = 40;

/** A stand-in for the contract's warmCrisisCheck: one pattern per ask of keepGoing, done after PATTERNS. */
function fakeWarm(): { warm: (keepGoing: () => boolean) => boolean; done: () => number; calls: () => number } {
  let through = 0;
  let calls = 0;
  return {
    warm: (keepGoing) => {
      calls += 1;
      while (through < PATTERNS && keepGoing()) through += 1;
      return through >= PATTERNS;
    },
    done: () => through,
    calls: () => calls
  };
}

function readyState(state: DocumentReadyState): void {
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
}

function field(): HTMLTextAreaElement {
  const area = document.createElement("textarea");
  document.body.append(area);
  return area;
}

beforeEach(() => {
  vi.useFakeTimers();
  readyState("complete");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "readyState");
});

describe("the crisis check's warm-up waits for the page and for the person", () => {
  it("does nothing on a page where nobody writes", () => {
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    vi.advanceTimersByTime(60_000);
    expect(fake.calls()).toBe(0);
    expect(onWarm).not.toHaveBeenCalled();
    warmUp.cancel();
  });

  it("starts when a text field takes the focus, and says when every pattern is warm", () => {
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    const area = field();
    area.focus();
    vi.advanceTimersByTime(60_000);
    expect(fake.done()).toBe(PATTERNS);
    expect(onWarm).toHaveBeenCalledTimes(1);
    warmUp.cancel();
  });

  it("starts when a text field is typed in", () => {
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    field().dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(60_000);
    expect(onWarm).toHaveBeenCalledTimes(1);
    warmUp.cancel();
  });

  it("does not start for a press on a button or a link", () => {
    const fake = fakeWarm();
    const warmUp = crisisWarmUp(vi.fn(), fake.warm);
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    vi.advanceTimersByTime(60_000);
    expect(fake.calls()).toBe(0);
    warmUp.cancel();
  });

  it("counts a field that already has the focus when the page opens", () => {
    const fake = fakeWarm();
    const onWarm = vi.fn();
    field().focus();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    vi.advanceTimersByTime(60_000);
    expect(onWarm).toHaveBeenCalledTimes(1);
    warmUp.cancel();
  });

  it("starts when the page says a question is already there", () => {
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    warmUp.want();
    warmUp.want();
    vi.advanceTimersByTime(60_000);
    expect(onWarm).toHaveBeenCalledTimes(1);
    warmUp.cancel();
  });

  it("never runs while the page is still loading, and runs once it has loaded", () => {
    readyState("loading");
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    field().focus();
    vi.advanceTimersByTime(60_000);
    expect(fake.calls()).toBe(0);
    readyState("complete");
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(60_000);
    expect(onWarm).toHaveBeenCalledTimes(1);
    warmUp.cancel();
  });

  it("works in short slices with a rest between them, never in one long block", () => {
    const fake = fakeWarm();
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    // Each pattern takes 3 ms of the clock: a slice of a few milliseconds holds only a few of them.
    const slow = (keepGoing: () => boolean): boolean => fake.warm(() => { const go = keepGoing(); if (go) clock += 3; return go; });
    const warmUp = crisisWarmUp(vi.fn(), slow);
    warmUp.want();
    vi.advanceTimersByTime(60_000);
    expect(fake.done()).toBe(PATTERNS);
    expect(fake.calls()).toBeGreaterThanOrEqual(PATTERNS / 4);
    warmUp.cancel();
  });

  it("uses the browser's idle time where the browser offers it", () => {
    const idle: Array<(deadline: { didTimeout: boolean; timeRemaining: () => number }) => void> = [];
    vi.stubGlobal("requestIdleCallback", (run: (typeof idle)[number]) => { idle.push(run); return idle.length; });
    vi.stubGlobal("cancelIdleCallback", () => undefined);
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    warmUp.want();
    vi.advanceTimersByTime(60_000);
    expect(fake.calls()).toBe(0);
    expect(idle).toHaveLength(1);
    while (idle.length > 0 && onWarm.mock.calls.length === 0) idle.shift()!({ didTimeout: false, timeRemaining: () => 50 });
    expect(onWarm).toHaveBeenCalledTimes(1);
    warmUp.cancel();
  });

  it("stops when the page part that asked for it goes away", () => {
    const fake = fakeWarm();
    const onWarm = vi.fn();
    const warmUp = crisisWarmUp(onWarm, fake.warm);
    warmUp.cancel();
    field().focus();
    warmUp.want();
    vi.advanceTimersByTime(60_000);
    expect(fake.calls()).toBe(0);
    expect(onWarm).not.toHaveBeenCalled();
  });
});

describe("a page without a question box does not carry the crisis lists", () => {
  const read = (path: string): string => readFileSync(resolve(import.meta.dirname, "../..", path), "utf8");

  it("the help numbers' file does not import the check", () => {
    const help = read("apps/ui/components/CrisisHelp.tsx");
    expect(help).not.toMatch(/detectCrisis|warmCrisisCheck|crisisWarmUp/u);
    expect(help).not.toMatch(/from "@\/components\/CrisisSupport"|from "\.\/CrisisSupport/u);
  });

  it("the parts that only show help numbers read them from that file", () => {
    for (const path of [
      "apps/ui/components/support/Assistant.tsx", "apps/ui/components/support/HelpSupport.tsx",
      "apps/ui/components/HarmHelpLine.tsx", "apps/ui/components/CheckRemovalNotice.tsx", "apps/ui/components/QuestionRefusal.tsx"
    ]) {
      expect(read(path), path).not.toMatch(/components\/CrisisSupport"|\.\.\/CrisisSupport\.js"/u);
    }
  });

  it("the contract package lets a bundler leave out a file nothing reads", () => {
    expect(JSON.parse(read("packages/contract/package.json")).sideEffects).toBe(false);
  });

  // A public debate's page is read mostly by people who are not signed in. Only a signed-in reader can start a dig there,
  // so only that part needs the ask hook and, with it, the check and its lists.
  it("a public debate's page fetches the asking part only for a signed-in reader", () => {
    const lane = read("apps/ui/components/v4/V4PublicLane.tsx");
    expect(lane).toContain('import { SignedInActions } from "@/components/v4/V4PublicLaneSignedInLazy";');
    expect(lane).not.toMatch(/from "@\/components\/v4\/V4PublicLaneSignedIn"/u);
    expect(lane).not.toMatch(/useV4Ask|CrisisSupport/u);
    expect(lane).toMatch(/signedIn === true \? <SignedInActions /u);
    const lazy = read("apps/ui/components/v4/V4PublicLaneSignedInLazy.tsx");
    expect(lazy).toMatch(/lazy\(\(\) => import\("@\/components\/v4\/V4PublicLaneSignedIn"\)/u);
    // Only its type is imported plainly: a type costs the browser nothing.
    expect(lazy.match(/^import (?!type ).*V4PublicLaneSignedIn"/gmu)).toBeNull();
    expect(lazy).not.toMatch(/from "next\/dynamic"/u);
    expect(read("apps/ui/components/v4/V4PublicLaneSignedIn.tsx")).toContain('from "@/lib/v4/useV4Ask"');
  });

  // The home address is the landing page for a visitor and the library for a person who is signed in. Only the library
  // draws the question box; a plain import of it by the page sent its script (the check and its lists) to every visitor.
  it("the home page fetches the question box's script only where the box is drawn", () => {
    const home = read("apps/ui/app/page.tsx");
    expect(home).toContain('import { LibraryComposer } from "@/components/LibraryComposerLazy";');
    expect(home).not.toMatch(/from "@\/components\/LibraryComposer"/u);
    const lazy = read("apps/ui/components/LibraryComposerLazy.tsx");
    expect(lazy).toMatch(/lazy\(\(\) => import\("@\/components\/LibraryComposer"\)/u);
    // Only its type is imported plainly: a type costs the browser nothing.
    expect(lazy.match(/^import (?!type ).*LibraryComposer"/gmu)).toBeNull();
    // next/dynamic asks for the script ahead with a link the site's content security policy refuses.
    expect(lazy).not.toMatch(/from "next\/dynamic"/u);
  });
});
