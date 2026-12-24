import type { TrustMark } from "@debateai/contract";

/*
 * The marks a point with no trust word may carry, as this page knows them. The server may learn a new one before a page that is already
 * open does, and the contract refuses a body with a value it does not know: the whole debate would then fail to load for one point's mark.
 * So a mark this page does not know is taken off a point before the body is read, and the point stands with no word and no mark, as one
 * nobody has checked: the page never guesses what the mark says.
 */

const KNOWN_MARKS: Readonly<Record<TrustMark, true>> = { SAME_COMPANY_AGREED: true };

/** The body with every unknown mark taken off its points (changed in place: it was just read). A point is told by its empty word. */
export function dropUnknownMarks<T>(body: T): T {
  if (typeof body !== "object" || body === null) return body;
  if (Array.isArray(body)) {
    for (const item of body) dropUnknownMarks(item);
    return body;
  }
  const members = body as Record<string, unknown>;
  if (typeof members.mark === "string" && !Object.hasOwn(KNOWN_MARKS, members.mark) && (members.word === null || members.trust === null)) delete members.mark;
  for (const value of Object.values(members)) dropUnknownMarks(value);
  return body;
}

/** The same fetch, its answers' JSON read without the unknown marks. */
export function fetchWithKnownMarks(fetchImplementation: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetchImplementation(input, init);
    const read = response.json.bind(response);
    Object.defineProperty(response, "json", { configurable: true, value: async (): Promise<unknown> => dropUnknownMarks(await read()) });
    return response;
  };
}
