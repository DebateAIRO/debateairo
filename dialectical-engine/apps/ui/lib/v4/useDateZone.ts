import { useSyncExternalStore } from "react";

/*
 * The time zone a page's dates are said in (screen flicker check, 1 Jan 2027). A page the server draws says its dates before it
 * knows the reader's zone, and the browser's first pass over that page must say the same words: where a date fell on another day
 * for the reader (a report written late in the evening), the two differed, and React then threw the server's page away and drew
 * the whole page again. So both say the date in UTC, and the browser's own zone takes over right after, in place.
 */

const never = (): (() => void) => () => undefined;
const browserZone = (): undefined => undefined;
const serverZone = (): "UTC" => "UTC";

/** "UTC" in the page the server draws and in the browser's first pass over it; undefined (the browser's own zone) from then on. */
export function useDateZone(): "UTC" | undefined {
  return useSyncExternalStore<"UTC" | undefined>(never, browserZone, serverZone);
}

/** The date options with the zone put in, when there is one to put in. */
export function inZone(options: Intl.DateTimeFormatOptions, zone: "UTC" | undefined): Intl.DateTimeFormatOptions {
  return zone === undefined ? options : { ...options, timeZone: zone };
}
