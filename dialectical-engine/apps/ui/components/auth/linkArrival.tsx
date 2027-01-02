import type { JSX } from "react";

/*
 * A page opened from an emailed link carries its step after the "#" of the address, which only the browser sees. The
 * server therefore always sends the page's first step (the form that asks for an email, say), and the flow chose the
 * link's step in an effect: the wrong form was on screen first, then it was swapped, and the new headline got a focus
 * frame as if the person had moved there.
 *
 * One way for every such flow:
 *  - `LinkArrivalScript`, drawn by the page's server file before the flow, runs as the page's HTML is read, before the
 *    form under it can be painted. When the address has a fragment (or the browser holds the cookie named in `held`) it
 *    marks the document, and under that mark 30-auth.css draws the shell alone: no form that is about to be wrong. With
 *    no fragment nothing is marked and the server's page shows as it always did.
 *  - The flow (useLinkArrival.ts) reads the fragment in a layout effect, so its step is chosen before the browser paints
 *    what the page's script drew. The shell it draws then takes the mark away in the same paint.
 *  - While the flow is `arriving`, useStepFocus (timedStep.tsx) takes the step that comes out as the first one: no focus
 *    moves to the headline for a step nobody left.
 *
 * The script never reads the fragment's text, only whether there is one; taking it out of the address stays the flow's.
 * This is a plain module on purpose: the server's files draw the script from it and the browser's import the mark.
 */
export const LINK_ARRIVING = "data-link-arriving";

/** When the page's own scripts never come, the server's page shows after this long, as it did before. */
const GIVE_UP_MS = 10_000;

/**
 * `nonce`: the request's script nonce; without one no script is drawn and only the layout effect helps. `held`: a
 * readable cookie whose presence means the browser holds a step the server will name (a reset or a recovery in
 * progress), so a plain reload waits for it too. `always`: a page whose every step comes from the address, where a
 * missing link is an answer as well.
 */
export function LinkArrivalScript({ nonce, held, always = false }: Readonly<{ nonce: string | undefined; held?: string; always?: boolean }>): JSX.Element | null {
  if (!nonce) return null;
  const cookie = held === undefined ? "" : `||document.cookie.split("; ").some(function(c){return c.indexOf(${JSON.stringify(`${held}=`)})===0})`;
  const mark = `var d=document.documentElement;d.setAttribute("${LINK_ARRIVING}","");setTimeout(function(){d.removeAttribute("${LINK_ARRIVING}")},${GIVE_UP_MS})`;
  const code = `try{${always ? mark : `if(location.hash.length>1${cookie}){${mark}}`}}catch(e){}`;
  // Browsers blank a nonce attribute once parsed, so hydration would see another value than the server's (app/layout.tsx).
  return <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: code }} />;
}

/** Keeps the shell alone on screen while a flow waits for the server to name its first step. */
export function linkWaits(): void {
  document.documentElement.setAttribute(LINK_ARRIVING, "");
}

/** The flow's step is drawn: the shell shows its column again. */
export function linkShown(): void {
  document.documentElement.removeAttribute(LINK_ARRIVING);
}
