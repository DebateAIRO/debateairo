/*
 * Where the pointer is on a card, told to the card's styles: --mx and --my (its place in pixels), --px and --py (its
 * place from -1 to 1, for the lean), and --tl and --tr (how long the blue thread and the orange thread are, as a
 * share of half the card, so the two meet where the pointer is).
 *
 * The pointer can move many times between two frames, and a frame can only show one place. So a move only notes where
 * the pointer is, and the card is told once, when the next frame is drawn. Measuring a card makes the browser work out
 * every style that is waiting, and while a card is moving there is always one waiting, so the card is not measured on
 * every frame: its place is kept until the pointer goes to another card, the page scrolls or changes size, or a
 * quarter of a second has passed. The styles turn the threads' lengths into a scale (transform), which the browser
 * can animate without laying out or painting the page.
 */

/** The gap the two threads leave around the pointer, from the styles (26px from each thread's own edge). */
const INSET = 26;
/** How long a card's measured place is trusted while nothing says it moved (ms). */
const KEEP_MS = 250;

/**
 * Starts telling every part under `root` that matches `selector` where the pointer is on it.
 * Returns what stops it.
 */
export function followPointer(root, selector) {
  let card = null, x = 0, y = 0, frame = 0;
  let box = null, boxAt = 0; // the card's measured place, and when it was measured
  const measure = (c, now) => {
    const r = c.getBoundingClientRect();
    // a card that leans or is scaled is drawn at another size than it is laid out at (k)
    box = { left: r.left, top: r.top, width: r.width, height: r.height, k: c.offsetWidth ? r.width / c.offsetWidth : 1, inner: c.clientWidth || c.offsetWidth };
    boxAt = now;
  };
  const tell = (now) => {
    frame = 0;
    const c = card;
    if (c === null || !c.isConnected) return;
    if (box === null || now - boxAt > KEEP_MS) measure(c, now);
    const b = box;
    if (b.width <= 0 || b.height <= 0) return;
    const mx = (x - b.left) / b.k, my = (y - b.top) / b.k;
    const half = b.inner / 2 - INSET;
    const share = (length) => (half > 0 ? Math.max(0, length / half).toFixed(3) : "1");
    const s = c.style;
    s.setProperty("--mx", `${Math.round(mx)}px`);
    s.setProperty("--my", `${Math.round(my)}px`);
    s.setProperty("--px", (((x - b.left) / b.width) * 2 - 1).toFixed(2));
    s.setProperty("--py", (((y - b.top) / b.height) * 2 - 1).toFixed(2));
    s.setProperty("--tl", share(mx - INSET));
    s.setProperty("--tr", share(b.inner - mx - INSET));
  };
  const move = (event) => {
    const target = event.target;
    const next = target && typeof target.closest === "function" ? target.closest(selector) : null;
    if (next !== card) { card = next; box = null; }
    if (card === null) return;
    x = event.clientX; y = event.clientY;
    if (!frame) frame = requestAnimationFrame(tell);
  };
  const moved = () => { box = null; };
  const doc = root.ownerDocument || root;
  root.addEventListener("pointermove", move, { passive: true });
  // a scroll anywhere (the page, or a list inside it) moves what is under the pointer; scroll events do not bubble
  doc.addEventListener("scroll", moved, { passive: true, capture: true });
  window.addEventListener("resize", moved, { passive: true });
  return () => {
    root.removeEventListener("pointermove", move);
    doc.removeEventListener("scroll", moved, { capture: true });
    window.removeEventListener("resize", moved);
    cancelAnimationFrame(frame);
    frame = 0; card = null; box = null;
  };
}
