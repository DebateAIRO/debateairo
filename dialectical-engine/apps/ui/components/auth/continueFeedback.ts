"use client";
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

/*
 * What a sign-in form's Continue does with the answer (V, 8 Dec 2026, draft "C + 2": ui_designs/auth-wrong-and-loading-draft.html).
 *
 * - While the site checks, the button fills from its start edge and slows near the end (30-auth.css, `data-fill="on"`).
 *   When the answer is right it fills to the end and shows a tick, and only then does the next step come (`right()`).
 *   When it is wrong it drains away in red (`wrong()`). The fill shows at least LEAST_MS, so a quick answer never flickers.
 * - A wrong answer shakes what it is about: each field, a red ring pulsing out of its box, and the button gives a small
 *   "no" (`shake()`, played once the refusal is on screen). With no field named, it shakes the screen's alert. On a phone
 *   that can, it buzzes too (Android: iPhones do not let a page vibrate).
 *
 * Nothing here changes what is said: the words, the alert and what screen readers hear stay as they were. With less
 * motion asked for, nothing moves: no fill (the button still says it is checking) and the fields flash red twice. Where
 * a browser cannot animate (jsdom), `right()` and `wrong()` answer null at once and `shake()` does nothing, so the
 * page goes on exactly as before.
 *
 * The fill is the button's ::before (and the tick its ::after), not a child: a button whose only child is its words has
 * them set as its text by React, which would wipe out an element put in it.
 */

/** The least time the fill shows, so a fast answer never makes it flicker. */
const LEAST_MS = 600;
/** The fill running to the end (auFillEnd in 30-auth.css), then the tick drawn and held a moment. */
const RIGHT_MS = 300 + 420;
/** The red fill draining away (auFillDrain). */
const DRAIN_MS = 320;
/** The phone's buzz on a wrong answer: two short pulses with a gap between them. */
const BUZZ_MS = 35, BUZZ_GAP_MS = 45;

export type ShakeTarget = string | Element | null | undefined;

export type ContinueFeedback = Readonly<{
    /** Put on the form's submit button (one at a time: a flow shows one form at once). */
    button: RefObject<HTMLButtonElement | null>;
    /** The answer is being asked for: the button starts filling. */
    start: () => void;
    /** The answer was right: resolves once the fill has reached the end and the tick shows. Null when nothing fills. */
    right: () => Promise<void> | null;
    /** The answer was wrong: resolves once the fill has shown its least time, then drains it in red. Null when nothing fills. */
    wrong: () => Promise<void> | null;
    /** The try is over without either (cancelled, or an early way out): a fill still running goes away. */
    stop: () => void;
    /** Shakes the named fields (selectors in the button's form or flow, or elements), or with none, every field marked invalid in the form, or else the alert. */
    shake: (targets?: readonly ShakeTarget[]) => void;
}>;

function lessMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animates(el: Element | null | undefined): el is HTMLElement {
    return !!el && typeof (el as HTMLElement).animate === 'function';
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** How far the fill has got, 0 to 1: the x scale of the ::before's transform as drawn now. */
function fillNow(button: HTMLElement): number {
    const drawn = /^matrix\(\s*([-\d.e]+)/.exec(getComputedStyle(button, '::before').transform);
    const scale = drawn ? Number.parseFloat(drawn[1]!) : 0;
    return Number.isFinite(scale) ? Math.min(1, Math.max(0, scale)) : 0;
}

function unfill(button: HTMLElement): void {
    delete button.dataset.fill;
    button.style.removeProperty('--fill-from');
}

/** A token read where the element is drawn (the theme may change it), as a colour with an alpha, or null. */
function tokenWithAlpha(el: Element, token: string, alpha: number): string | null {
    const value = getComputedStyle(el).getPropertyValue(token).trim();
    if (!/^#[0-9a-f]{6}$/iu.test(value))
        return null;
    return value + Math.round(alpha * 255).toString(16).padStart(2, '0');
}

/** The side-to-side "no", dying away: amplitudes in px, each a fraction of the first. */
function sway(amplitude: number): Keyframe[] {
    const steps = [0, -1, 0.86, -0.64, 0.42, -0.22, 0.08, 0];
    return steps.map((step, i) => ({ transform: `translateX(${(step * amplitude).toFixed(2)}px)`, offset: i / (steps.length - 1) }));
}

const SWAY_EASING = 'cubic-bezier(.36,.07,.19,.97)';

function resolveTargets(button: HTMLElement, targets: readonly ShakeTarget[] | undefined): Element[] {
    const form = button.closest('form');
    const flow = button.closest('.au-flow') ?? form;
    if (targets === undefined)
        return form ? [...form.querySelectorAll('[aria-invalid="true"]')] : [];
    return targets.flatMap(target => {
        if (!target)
            return [];
        if (typeof target !== 'string')
            return [target];
        const found = form?.querySelector(target) ?? flow?.querySelector(target);
        return found ? [found] : [];
    });
}

/** The ring and the flash go on the box a person types in or ticks: a drawn box (.chkBox) stands for a hidden checkbox. */
function boxOf(control: Element): Element | null {
    if (control instanceof HTMLInputElement && control.type === 'checkbox')
        return control.parentElement?.querySelector('.chkBox') ?? null;
    return control.matches('input, select, textarea, button') ? control : null;
}

function playShake(button: HTMLButtonElement | null, targets: readonly ShakeTarget[] | undefined): void {
    if (!animates(button))
        return;
    const controls = resolveTargets(button, targets);
    const flow = button.closest('.au-flow') ?? button.closest('form')?.parentElement ?? null;
    const alert = flow?.querySelector('.authAlert, .note.bad[role="alert"]') ?? null;
    // What shakes is the whole field (its label, box and message move together); with no field, the alert.
    const units = controls.length
        ? [...new Set(controls.map(control => control.closest('.field, .chk') ?? control))]
        : alert ? [alert] : [];
    const boxes = controls.map(boxOf).filter((box): box is Element => box !== null);
    if (lessMotion()) {
        // The still twin: nothing moves, the boxes (or the alert) flash red twice.
        for (const el of boxes.length ? boxes : units) {
            if (!animates(el))
                continue;
            const red = tokenWithAlpha(el, '--bad-bg', 1);
            const own = getComputedStyle(el).backgroundColor;
            if (red)
                el.animate([{ backgroundColor: red }, { backgroundColor: own, offset: 0.25 }, { backgroundColor: red, offset: 0.5 }, { backgroundColor: own, offset: 0.75 }, { backgroundColor: own }], { duration: 900, easing: 'linear' });
        }
        return;
    }
    for (const el of units)
        if (animates(el))
            el.animate(sway(9), { duration: 460, easing: SWAY_EASING });
    for (const el of boxes) {
        if (!animates(el))
            continue;
        const from = tokenWithAlpha(el, '--bad', 0.55), to = tokenWithAlpha(el, '--bad', 0);
        if (from && to)
            el.animate([{ boxShadow: `0 0 0 0 ${from}` }, { boxShadow: `0 0 0 12px ${to}` }], { duration: 700, easing: 'cubic-bezier(.23,1,.32,1)' });
    }
    button.animate(sway(5), { duration: 400, easing: SWAY_EASING });
    try {
        navigator.vibrate?.([BUZZ_MS, BUZZ_GAP_MS, BUZZ_MS]);
    }
    catch {
        // A browser may refuse it (no tap on the page yet): the shake says it anyway.
    }
}

export function useContinueFeedback(): ContinueFeedback {
    const button = useRef<HTMLButtonElement | null>(null);
    const filling = useRef<HTMLButtonElement | null>(null);
    const since = useRef(0);
    const [asked, setAsked] = useState<{ n: number; targets?: readonly ShakeTarget[] }>({ n: 0 });
    // The shake plays once the refusal is drawn: the field marked invalid, the alert shown, the button enabled again.
    useEffect(() => {
        if (asked.n)
            playShake(button.current, asked.targets);
    }, [asked]);
    return useMemo<ContinueFeedback>(() => {
        function settle(kind: 'right' | 'wrong'): Promise<void> | null {
            const el = filling.current;
            if (!el || el.dataset.fill !== 'on')
                return null;
            return (async () => {
                const left = LEAST_MS - (performance.now() - since.current);
                if (left > 0)
                    await wait(left);
                filling.current = null;
                if (!el.isConnected || el.dataset.fill !== 'on')
                    return;
                el.style.setProperty('--fill-from', fillNow(el).toFixed(3));
                if (kind === 'right') {
                    el.dataset.fill = 'done';
                    await wait(RIGHT_MS);
                    return;
                }
                el.dataset.fill = 'no';
                setTimeout(() => {
                    if (el.dataset.fill === 'no')
                        unfill(el);
                }, DRAIN_MS);
            })();
        }
        return {
            button,
            start() {
                const el = button.current;
                if (filling.current)
                    unfill(filling.current);
                filling.current = null;
                if (!animates(el) || lessMotion())
                    return;
                unfill(el);
                el.dataset.fill = 'on';
                since.current = performance.now();
                filling.current = el;
            },
            right: () => settle('right'),
            wrong: () => settle('wrong'),
            stop() {
                const el = filling.current;
                filling.current = null;
                if (el && el.dataset.fill === 'on')
                    unfill(el);
            },
            shake(targets) {
                setAsked(previous => ({ n: previous.n + 1, targets }));
            }
        };
    }, []);
}
