/*
 * How many requests that change something are on their way from this page. A full load of the page would cut them off, and the person
 * would not see how they ended (newVersionLoad.ts waits for them).
 */
let count = 0;

export function writesInFlight(): number {
  return count;
}

/** Counts one request until it is answered or fails. */
export async function countedWrite<T>(request: Promise<T>): Promise<T> {
  count += 1;
  try {
    return await request;
  } finally {
    count -= 1;
  }
}
