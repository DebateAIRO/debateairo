import { READ_AGAIN_LONGEST_MS, READ_AGAIN_MS } from "./liveReading.js";

/** How many more times a read that failed is made: with the waits below, for about six minutes. */
const READS_AGAIN = 8;

/**
 * Makes a read as a part of the page opens, and makes it again by itself when it fails, so nobody has to reload the page for what a short
 * outage kept from it: first after ten seconds, then twice as long each time up to a minute, only while the page is looked at. `take`
 * gets each answer; false: it is not one yet, and the read is made again. Returns the stop, after which nothing is read or taken.
 */
export function readTillAnswered<Answer>(read: () => Promise<Answer>, take: (answer: Answer) => boolean): () => void {
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (): void => {
    if (stopped || failures >= READS_AGAIN) return;
    const wait = Math.min(READ_AGAIN_LONGEST_MS, READ_AGAIN_MS * 2 ** failures);
    failures += 1;
    const due = (): void => {
      if (document.visibilityState === "hidden") timer = setTimeout(due, wait);
      else once();
    };
    timer = setTimeout(due, wait);
  };
  const once = (): void => {
    void (async () => read())().then((answer) => {
      if (!stopped && !take(answer)) later();
    }, later);
  };
  once();
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}
