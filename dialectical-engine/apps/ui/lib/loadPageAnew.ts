/** Loads this page again for whoever is signed in now, without the "Leave site?" that would speak of the other person's words. */
export function loadPageAnew(): void {
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.reload();
}
