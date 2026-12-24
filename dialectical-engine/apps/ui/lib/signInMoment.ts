/*
 * THE MOMENT THE SIGN-IN DIALOG IS OPEN (lib/signInAgain.ts). It keeps the page and what is typed on it, whoever signs in meanwhile, until the
 * person signs in with the page's own account or leaves; so whatever else on the site lets go of a page when its person is gone waits for it.
 */
let open = false;
const waiting = new Set<() => void>();

export function signInDialogIsOpen(): boolean {
  return open;
}

/** Runs `act` once the dialog is closed. */
export function onceSignInDialogIsOver(act: () => void): void {
  waiting.add(act);
}

export function signInDialogOpens(): void {
  open = true;
}

export function signInDialogIsOver(): void {
  if (!open) return;
  open = false;
  const acts = [...waiting];
  waiting.clear();
  for (const act of acts) act();
}
