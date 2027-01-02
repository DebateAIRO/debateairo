import { EXPORT_LINK_OUTCOME_KEY, PENDING_EXPORT_KEY } from "./dataExportPending";

/**
 * What /export is about stands after the "#" of the emailed link, or in this tab's storage; the server sees neither. Its
 * page therefore holds the card of a bare visit ("open the link from your email"), and a short script, run while the
 * page is being read, sorts out the visits that card is wrong for, before it can be painted (exportArrivalCode):
 *  - something else will be shown: the document is marked, and 45-plans.css keeps the card out of sight until
 *    ExportDownloadClient has chosen the view;
 *  - a good link in a browser with no session: the link is kept in this tab and the browser goes to sign-in, as
 *    ExportDownloadClient does, but before the page's bars are painted only to be replaced.
 * With no script, or with storage refused, ExportDownloadClient does all of it itself, as before.
 */
const ARRIVING = "data-export-arriving";
const LEAVING = "leaving";

/** `sessionCookie`: the readable cookie every session comes with (contractClient's holdsNoSession looks for the same). */
export function exportArrivalCode(sessionCookie: string): string {
  // The script's own names for the two keys are the module's, so the storage inventory's test can read what is written.
  const pending = JSON.stringify(PENDING_EXPORT_KEY), outcome = JSON.stringify(EXPORT_LINK_OUTCOME_KEY);
  return `try{(function(){var PENDING_EXPORT_KEY=${pending},EXPORT_LINK_OUTCOME_KEY=${outcome},`
    + "d=document.documentElement,s=sessionStorage,h=location.hash.slice(1),k=h||s.getItem(PENDING_EXPORT_KEY);"
    + `if(!k&&!s.getItem(EXPORT_LINK_OUTCOME_KEY))return;d.setAttribute("${ARRIVING}","");`
    + "if(!k||!/^[A-Za-z0-9_-]{43}$/.test(k)||document.cookie.split(\";\").some(function(c){"
    + `return c.trim().indexOf(${JSON.stringify(`${sessionCookie}=`)})===0}))return;`
    + "if(h){s.removeItem(EXPORT_LINK_OUTCOME_KEY);s.setItem(PENDING_EXPORT_KEY,h)}"
    + `d.setAttribute("${ARRIVING}","${LEAVING}");location.replace("/login?next=/export")})()}catch(e){}`;
}

/** The script has sent this browser to sign-in; the page is only waiting to be replaced. */
export function exportLeaving(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute(ARRIVING) === LEAVING;
}

/** The view is chosen: the card shows again. */
export function exportShown(): void {
  if (typeof document !== "undefined") document.documentElement.removeAttribute(ARRIVING);
}
