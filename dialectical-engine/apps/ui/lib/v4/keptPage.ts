import type { DebateGone } from "./pageRedraw.js";

/*
 * What this tab knows of the public debates it has drawn. The router keeps a page the server once drew, and Back or Forward puts the same
 * drawing on the screen again, however old it is: the debate may have been hidden for a review since, or made private. So a drawing that
 * was on the screen before is not believed until the debate has been read again, and one whose debate is known to be gone starts as gone.
 *
 * Nothing of a debate is kept here: the public address of one that is gone and why, until it is seen again; and which drawings were shown,
 * by a mark that does not hold them.
 */
type Drawing = Readonly<{ public_ref: string }>;
const gone = new Map<string, DebateGone>();
let shown = new WeakSet<Drawing>();

/** NEW: the server drew it just now. SHOWN_BEFORE: kept by the router; to be read before anything of it is shown. Else: known to be gone. */
export type KeptAs = "NEW" | "SHOWN_BEFORE" | DebateGone;

export function keptAs(drawing: Drawing): KeptAs {
  return shown.has(drawing) ? gone.get(drawing.public_ref) ?? "SHOWN_BEFORE" : "NEW";
}

/** This drawing is on the page now, and its debate is there (`why` null) or gone. */
export function rememberDrawing(drawing: Drawing, why: DebateGone | null): void {
  shown.add(drawing);
  if (why === null) gone.delete(drawing.public_ref);
  else gone.set(drawing.public_ref, why);
}

/** For tests: a tab that has drawn nothing yet. */
export function resetKeptPages(): void {
  gone.clear();
  shown = new WeakSet();
}
