import { useSyncExternalStore } from "react";

const never = () => () => undefined;

/**
 * The time zone for a date in a page the server draws with its data (a debate, its public page, its report). The server does not know the
 * reader's zone, so it writes the day and the clock in UTC, and the browser's first draw writes them in UTC too: the two pages are the same
 * text. Right after that the browser writes them again in the reader's own zone (undefined: `formatDate`'s own default).
 */
export function useViewerZone(): "UTC" | undefined {
  return useSyncExternalStore<"UTC" | undefined>(never, () => undefined, () => "UTC");
}
