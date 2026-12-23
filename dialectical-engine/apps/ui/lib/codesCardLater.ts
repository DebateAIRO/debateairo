/*
 * The "You have no recovery codes" card comes after every sign-in of an account with none. A sign-in made in the small window (signInWindow.ts)
 * closes that window before the card, so the card is owed to the page that opened it: it shows once nothing on the page holds it back (the
 * sign-in dialog is gone and the request that waited has finished). Kept in this page's memory only; a page that leaves by itself waits for it.
 */

let hosts = 0;
let owed = false;
let holds = 0;
const listeners = new Set<() => void>();
const changed = (): void => { for (const listener of [...listeners]) listener(); };

/** The card is owed. Without the part of the page that shows it (components/auth/CodesCardLater.tsx) nothing is. */
export function oweCodesCard(): void {
  if (hosts === 0) return;
  owed = true;
  changed();
}

/** Holds the card back while the page is in the middle of something; returns the release. */
export function holdCodesCard(): () => void {
  holds += 1;
  changed();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds -= 1;
    changed();
  };
}

/** The card was answered, or was not needed. */
export function codesCardDone(): void {
  owed = false;
  changed();
}

export const codesCardOwed = (): boolean => owed;
/** Owed, and nothing holds it back. */
export const codesCardDue = (): boolean => owed && holds === 0;

export function onCodesCard(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The part of the page that shows the card is there. Once it is gone nothing is owed, so nothing waits for a card that cannot come. */
export function hostCodesCard(): () => void {
  hosts += 1;
  return () => {
    hosts -= 1;
    if (hosts === 0) codesCardDone();
  };
}

/** Calls `then` once no card is owed: at once when none is. Returns the canceller. */
export function afterCodesCard(then: () => void): () => void {
  if (!owed) {
    then();
    return () => undefined;
  }
  const stop = onCodesCard(() => {
    if (owed) return;
    stop();
    then();
  });
  return stop;
}
