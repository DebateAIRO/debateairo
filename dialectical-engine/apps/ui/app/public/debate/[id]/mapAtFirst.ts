/*
 * A public debate's page opened at its map (`?view=map`, or a place named in the address: `at`, `path`, `dig`). The server draws the page
 * from its top, and the page's own scripts bring the map into view only once they run, so the reader saw the top of the page first and
 * then a jump down (flicker check, 1 Jan 2027). The server's page therefore carries one small script of its own, run as the browser reads
 * it: it brings the map into view before the page is first painted. The page arrives out of sight and is put in its place a moment later
 * (React's streaming), so the script waits for that moment; a reader who has started to move by then is left where they are.
 *
 * A plain module, not a "use client" one: the server page reads these as values.
 */

/** The address's words that open the page at the map: the same ones components/v4/V4PublicPage.tsx reads once the page runs. */
const MAP_WORDS = ["at", "path", "dig"] as const;

type Query = Readonly<Record<string, string | string[] | undefined>>;

const one = (value: string | string[] | undefined): string | null => (typeof value === "string" ? value : Array.isArray(value) ? value[0] ?? null : null);

/**
 * The part of the address's query the page reads for its open place and its map ("?at=path:p-fares"), for the page's first drawing; ""
 * when it names none of them.
 */
export function firstAddressOf(query: Query): string {
  const kept = new URLSearchParams();
  for (const word of [...MAP_WORDS, "under", "view"]) {
    const value = one(query[word]);
    if (value !== null) kept.set(word, value);
  }
  const text = kept.toString();
  return text === "" ? "" : `?${text}`;
}

/** Whether the address asks for the map to be in view when the page opens. */
export function asksForMapAtFirst(query: Query): boolean {
  return one(query.view) === "map" || MAP_WORDS.some((word) => one(query[word]) !== null);
}

/**
 * The script. It tells the page that the map is in view already (`__debateaiMapAtFirst`, read once by V4PublicPage.tsx), so the page does
 * not bring it there a second time under a reader who has scrolled since. It gives up after ten seconds, or as soon as the reader moves.
 */
export const MAP_AT_FIRST_SCRIPT = [
  "(function(){var d=document,w=window,o=null,over=false;",
  "function end(){over=true;if(o)o.disconnect();w.removeEventListener('wheel',end,true);w.removeEventListener('touchmove',end,true);w.removeEventListener('keydown',end,true);}",
  "function go(){if(over)return;var m=d.getElementById('public-map');if(!m||m.getClientRects().length===0)return;end();m.scrollIntoView({block:'start'});w.__debateaiMapAtFirst=true;}",
  "try{go();if(over)return;o=new MutationObserver(go);o.observe(d.documentElement,{childList:true,subtree:true});",
  "w.addEventListener('wheel',end,true);w.addEventListener('touchmove',end,true);w.addEventListener('keydown',end,true);setTimeout(end,10000);}catch(e){}",
  "})();"
].join("");
