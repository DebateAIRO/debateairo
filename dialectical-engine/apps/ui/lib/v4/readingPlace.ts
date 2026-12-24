import { isFocusParked } from "../focusGuard.js";

/*
 * What a person is reading stays where it is on the screen while the page around it is drawn again. Some browsers do this by themselves and
 * some do not, so it is done here for all, and the browser's own way is off meanwhile: the two together would move the page twice.
 */

/** The pieces of a page one reads, or writes in. */
const PIECES = "h1, h2, h3, h4, p, li, blockquote, summary, button, a, textarea, input";
/** So many pieces are remembered for each part that scrolls: the drawing may take some of them away. */
const REMEMBERED = 30;
/** By then the browser has laid the new page out, and its own way is on again. */
const SETTLED_MS = 150;

type Piece = Readonly<{ element: HTMLElement; text: string; top: number }>;
/** The pieces in view of one part that scrolls; null: the page itself. */
type Place = Readonly<{ scroller: HTMLElement | null; pieces: Piece[] }>;

const textOf = (element: HTMLElement): string => element.textContent ?? "";
const topIn = (element: HTMLElement, scroller: HTMLElement | null): number =>
  element.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0);

/** The part that scrolls `element`, or "PINNED" when it does not move with the page at all. */
function scrollerOf(element: HTMLElement): HTMLElement | null | "PINNED" {
  for (let node: HTMLElement | null = element; node !== null && node !== document.body; node = node.parentElement) {
    const { position, overflowY } = getComputedStyle(node);
    if (position === "fixed" || position === "sticky") return "PINNED";
    if (node !== element && (overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** What is in view now, from the top; the piece that has focus comes first. */
function placesInView(): readonly Place[] {
  const places: Place[] = [];
  const focused = document.activeElement;
  const inView = [...document.querySelectorAll<HTMLElement>(PIECES)].filter((element) => {
    const { top, bottom, height } = element.getBoundingClientRect();
    return height > 0 && bottom > 0 && top < window.innerHeight;
  });
  for (const element of [...inView.filter((one) => one === focused), ...inView.filter((one) => one !== focused)]) {
    if (places.length > 0 && places.every((place) => place.pieces.length >= REMEMBERED)) break;
    const scroller = scrollerOf(element);
    if (scroller === "PINNED") continue;
    let place = places.find((one) => one.scroller === scroller);
    if (place === undefined) places.push(place = { scroller, pieces: [] });
    if (place.pieces.length < REMEMBERED) place.pieces.push({ element, text: textOf(element), top: topIn(element, scroller) });
  }
  // The page first: what scrolls inside it is measured from its own top.
  return places.sort((a, b) => Number(a.scroller !== null) - Number(b.scroller !== null));
}

const stillThere = ({ element }: Piece): boolean => element.isConnected && element.getBoundingClientRect().height > 0;

/**
 * Runs `draw`, which must be on screen when it returns, and scrolls so that the first piece in view that is still there with the same words
 * stands where it stood. A drawing that moves focus somewhere has taken the person there on purpose: then nothing is scrolled.
 */
export function keepReadingPlace(draw: () => void): void {
  const places = placesInView();
  const focused = document.activeElement;
  const held = places.map(({ scroller }) => scroller ?? document.documentElement);
  for (const part of held) part.style.setProperty("overflow-anchor", "none");
  try {
    draw();
    const now = document.activeElement;
    if (now !== focused && now !== null && now !== document.body && !isFocusParked(now)) return;
    for (const { scroller, pieces } of places) {
      if (scroller !== null && !scroller.isConnected) continue;
      const piece = pieces.find((one) => stillThere(one) && textOf(one.element) === one.text) ?? pieces.find(stillThere);
      if (piece === undefined) continue;
      const moved = topIn(piece.element, scroller) - piece.top;
      if (Math.abs(moved) >= 1) (scroller ?? window).scrollBy({ top: moved, behavior: "instant" });
    }
  } finally {
    setTimeout(() => { for (const part of held) part.style.removeProperty("overflow-anchor"); }, SETTLED_MS);
  }
}

/** Runs `draw`, which may take the whole page off and put it back, and leaves the window scrolled as far as it was. */
export function keepPageOffset(draw: () => void): void {
  const { scrollX, scrollY } = window;
  draw();
  if (window.scrollY !== scrollY) window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
}
