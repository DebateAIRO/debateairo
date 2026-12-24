/*
 * A question on its way to the ask page in the address: the home page's box, or a link, opens `/debates?topic=…`. An address stays behind in
 * the tab's history, and the router writes a copy of it into the entry (its tree names a page by the address's parameters), so the ask page
 * takes the question out of both once it knows whose the page is (lib/v4/askHistory.ts), and nothing that leaves the page may carry it.
 */
export const QUESTION_IN_ADDRESS = "topic";

/** What the router puts before the parameters of a page in its tree. */
const PAGE = "__PAGE__";

/** `address` (a path with its parameters) without the question. */
export function addressWithoutQuestion(address: string): string {
  const at = address.indexOf("?");
  if (at === -1) return address;
  const hash = address.indexOf("#", at);
  const params = new URLSearchParams(address.slice(at + 1, hash === -1 ? undefined : hash));
  if (!params.has(QUESTION_IN_ADDRESS)) return address;
  params.delete(QUESTION_IN_ADDRESS);
  const rest = params.toString();
  return `${address.slice(0, at)}${rest === "" ? "" : `?${rest}`}${hash === -1 ? "" : address.slice(hash)}`;
}

/** An entry's state, as deep as it goes, with the router's copies of the address without the question; the state handed in is not changed. */
export function stateWithoutQuestion(state: unknown): unknown {
  if (Array.isArray(state)) return state.map(stateWithoutQuestion);
  if (state !== null && typeof state === "object") return Object.fromEntries(Object.entries(state).map(([name, value]) => [name, stateWithoutQuestion(value)]));
  if (typeof state !== "string" || !state.includes(QUESTION_IN_ADDRESS)) return state;
  if (!state.startsWith(`${PAGE}?`)) return addressWithoutQuestion(state);
  try {
    const { [QUESTION_IN_ADDRESS]: _question, ...rest } = JSON.parse(state.slice(PAGE.length + 1)) as Readonly<Record<string, unknown>>;
    return Object.keys(rest).length === 0 ? PAGE : `${PAGE}?${JSON.stringify(rest)}`;
  } catch {
    return PAGE;
  }
}
