/**
 * Moves focus to a field a refused form points at, and brings it into view by a glide when it is off the screen: the
 * browser's own focus scroll went there in one frame, from the button pressed at the foot to the field at the top.
 * A field already on screen does not move the page, and with less motion asked for the page goes there at once.
 */
export function focusInView(target: HTMLElement | null | undefined): void {
  if (!target) return;
  target.focus({ preventScroll: true });
  if (typeof target.scrollIntoView !== "function") return;
  const box = target.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= window.innerHeight) return;
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
}
