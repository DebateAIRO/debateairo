"use client";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/*
 * What keeps a sign-in screen still once it is up (flicker pass, January 2027). Both shells use it: AuthShell and
 * AuthParts.tsx's AuthScreen.
 *
 * The shell centres the screen's block in the height of the window (app.css, .authBody). Left to the stylesheet alone,
 * every change of the block's height moved its top by half of it: an alert arriving pushed the title up and the fields
 * down, and a line going away let the whole screen drop. So the block is centred when its screen opens and then held
 * by its top: what comes later only pushes what is under it.
 */

/** How long a screen's parts take to arrive: the last part's delay and its fade (app.css, .rise). */
const ARRIVAL_MS = 900;

/** What is left between a block that has grown and the foot line before the page itself grows. */
const LEAST_UNDER = 16;

/**
 * Holds the screen's block (the one child of `body`, the shell's .authBody) where the stylesheet centred it. It is
 * centred again when `screen` changes (another step: a new title or tile, so the whole block is new) and when the
 * window's size does. While held, a block that grows takes the empty room under it first, and only then makes the page
 * longer: its top never moves for it.
 *
 * The stylesheet does all of that from four values set as the block is centred, so nothing watches its height. A
 * ResizeObserver that set the padding for each new height changed the page again while the browser was telling of the
 * first change, which Safari reports as an error of the page.
 *
 * Without a layout to read (no script yet, or a test's document) nothing is held and the stylesheet centres as before.
 */
export function useSteadyCentre(body: RefObject<HTMLElement | null>, screen: string | (() => string)): void {
  const centredIn = useRef<string | null>(null);
  const shown = useRef<string | null>(null);
  const centre = useRef<() => void>(() => { });
  centre.current = () => {
    const box = body.current;
    const block = box?.firstElementChild ?? null;
    centredIn.current = null;
    if (!box || !block) return;
    for (const property of ["justify-content", "padding-top", "padding-bottom", "min-height"]) box.style.removeProperty(property);
    const place = block.getBoundingClientRect();
    const room = box.getBoundingClientRect();
    const top = place.top - room.top;
    if (!(place.height > 0) || top < 0) return;
    const taller = pageIsTaller(box);
    centredIn.current = windowSize(box);
    box.style.justifyContent = "flex-start";
    box.style.paddingTop = `${top}px`;
    // In a page no taller than the window the body fills what is left of it, so the padding shows only once the block
    // has used up the room under it. A taller page keeps the length it was drawn with until then.
    box.style.paddingBottom = `${LEAST_UNDER}px`;
    if (taller) box.style.minHeight = `${room.height}px`;
  };
  // Before the paint, so the step that opens is never seen where the last one was held. A shell that cannot name its
  // step hands a function that reads it from the page, so this looks after every render.
  useLayoutEffect(() => {
    const now = typeof screen === "function" ? screen() : screen;
    if (now === shown.current) return;
    shown.current = now;
    centre.current();
  });
  useEffect(() => {
    const resized = () => {
      const box = body.current;
      if (box && centredIn.current !== null && windowSize(box) !== centredIn.current) centre.current();
    };
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, [body]);
}

/** Whether the shell is drawn taller than the window it fills at least (100vh, app.css .auth). */
function pageIsTaller(box: HTMLElement): boolean {
  const shell = box.closest(".auth");
  return shell !== null && shell.getBoundingClientRect().height > Number.parseFloat(getComputedStyle(shell).minHeight) + 0.5;
}

/**
 * The size the window gives the shell: its own width, and the shell's least height (100vh, app.css .auth) as the
 * browser works it out. The shell's drawn size would not do: it also changes when the block grows past the window, and
 * the page's width when that brings a scrollbar.
 */
function windowSize(box: HTMLElement): string {
  const shell = box.closest(".auth");
  return `${window.innerWidth}x${shell ? getComputedStyle(shell).minHeight : ""}`;
}

/**
 * Marks the screen's flow (`data-arrived`) once its parts have arrived. A part that comes after that (the next step's
 * fields, an alert) comes in at once and quickly (30-auth.css), where the arrival's own delays left the screen empty
 * under its title for a moment. The mark is set on the element itself, not through a render: nothing is drawn again.
 */
export function useArrivedMark(flow: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const timer = setTimeout(() => flow.current?.setAttribute("data-arrived", ""), ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [flow]);
}
