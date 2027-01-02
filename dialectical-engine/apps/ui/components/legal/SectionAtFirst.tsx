import { headers } from "next/headers";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";

/*
 * A legal page opened at one of its parts (`/terms#legal-section-12`). A browser goes to the part only once the whole document
 * has arrived, and after the text comes a second, longer copy of it for the page's scripts: on a slow line the reader saw the
 * top of the text for seconds, then a jump of thousands of pixels. So the page carries one small script before its text. It
 * brings the part into view as soon as the part is there, and again while the rest arrives (until then the page can be too
 * short to put it at the top, and what comes in above moves it). It stops as soon as the reader moves, or once the page has
 * loaded. A reload and Back are left to the browser, which returns to the place the reader had.
 *
 * The browser still makes its own move when the document is complete, also for a reader who has gone on reading by then, and took
 * them back to the part's first line. That one move, known by where it lands, is undone before it is painted.
 *
 * The part is looked up by its id alone, so a word in the address that names nothing here does nothing. The room above it is
 * its own `scroll-margin-top`, as for the browser's move.
 */
export const SECTION_AT_FIRST_SCRIPT = [
  "(function(){try{var d=document,w=window,n=performance.getEntriesByType('navigation')[0],id=decodeURIComponent(location.hash.slice(1)),moves=['wheel','touchmove','keydown','mousedown'];",
  "if(!id||(n&&n.type!=='navigate'))return;",
  "function go(){var e=d.getElementById(id);if(e)e.scrollIntoView({block:'start',behavior:'instant'});}",
  "function end(){o.disconnect();w.removeEventListener('load',last);moves.forEach(function(m){w.removeEventListener(m,left,true);});}",
  "function last(){go();end();}",
  "function left(){end();d.addEventListener('DOMContentLoaded',function(){var y=w.scrollY;",
  "function back(){var e=d.getElementById(id),t=e&&e.getBoundingClientRect().top-(parseFloat(getComputedStyle(e).scrollMarginTop)||0);",
  "if(e&&Math.abs(t)<2&&Math.abs(w.scrollY-y)>2){w.removeEventListener('scroll',back);w.scrollTo({top:y,behavior:'instant'});}else y=w.scrollY;}",
  "w.addEventListener('scroll',back);setTimeout(function(){w.removeEventListener('scroll',back);},1000);});}",
  "var o=new MutationObserver(go);o.observe(d.documentElement,{childList:true,subtree:true});",
  "w.addEventListener('load',last);moves.forEach(function(m){w.addEventListener(m,left,true);});}catch(e){}})();"
].join("");

/** The script, with the request's nonce. Drawn by the layouts of the legal pages, before the page (app/terms/layout.tsx). */
export async function SectionAtFirst() {
  const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
  // As the layout's own script: the browser blanks a nonce once read, so the two drawings are not compared on it.
  return <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: SECTION_AT_FIRST_SCRIPT }} />;
}
