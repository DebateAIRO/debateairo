import { BeforeStartIdSchema, ContractHttpError, type BeforeStartId } from "@debateai/contract";

/*
 * WHICH QUESTION OR DIG BOX A CALL BEFORE START IS MADE FOR. The page gives each a random id of its own: a question at Next (its try,
 * lib/v4/startKept.ts), a dig's box when it first asks an AI for something. Every such call says the id, and Start says it too, so the server
 * can tell which of the calls it counted belong to the debate that starts. A dig box's id lives until its dig starts: in this page's memory
 * and, for a box this tab keeps over a reload, with that box (./digKept.ts).
 */

const boxes = new Map<string, BeforeStartId>();
let keptIdOf: (key: string) => string | null = () => null;

/** digKept.ts says the id a box it keeps has had since it opened, so that a box has one id, over a reload too. */
export function digBoxIdsAreKeptBy(idOf: (key: string) => string | null): void {
  keptIdOf = idOf;
}
/** A box that had asked for something came back with a reload: what was asked is still its own. */
export function digBoxHadAsked(key: string, id: string): void {
  const read = BeforeStartIdSchema.safeParse(id);
  if (read.success) boxes.set(key, read.data);
}

/** A dig's box, by its debate and its place on it. */
export const digBoxKey = (debate: string, place: string): string => `box|${debate}|${place}`;
/** The picks being put together for a dig of one place of a debate (null: its main question): digs of two places can be on their way at once. */
export const digPicksKey = (debate: string, place: string | null = null): string => `picks|${debate}|${place ?? ""}`;

/** The id of a box that asks an AI for something: made now unless it has one. */
export function digBoxId(key: string): BeforeStartId {
  const known = boxes.get(key);
  if (known !== undefined) return known;
  const kept = BeforeStartIdSchema.safeParse(keptIdOf(key));
  const id = kept.success ? kept.data : crypto.randomUUID();
  boxes.set(key, id);
  return id;
}

/** The id of a box that asked for something; undefined: it asked for nothing, or its dig has started. */
export function askedDigBoxId(key: string): BeforeStartId | undefined {
  return boxes.get(key);
}

/** The box's dig started: its calls are that dig's, and the next thing asked there is for another. */
export function dropDigBoxId(key: string): void {
  boxes.delete(key);
}

/** Test hook: the page is gone. */
export function resetDigBoxIds(): void {
  boxes.clear();
}

/** A question's try as the server takes it; undefined for none, or for one kept in a shape that is no id. */
export function questionIdOf(tried: Readonly<{ id: string }> | null | undefined): BeforeStartId | undefined {
  const read = BeforeStartIdSchema.safeParse(tried?.id);
  return read.success ? read.data : undefined;
}

/** A public page's dig box, or its private copy's: each has its own. `place`: the lane's own name of the place. */
export const publicDigBoxKey = (publicRef: string, place: string, inCopy: boolean): string => digBoxKey(`${inCopy ? "copy" : "public"}|${publicRef}`, place);

/** Cards linked under a public debate's main question, on its page or on its author's map: the same box for the same cards, in any order. */
export const linkedBoxKey = (debate: string, places: readonly string[]): string => digBoxKey(`public|${debate}`, `linked|${[...places].sort().join("|")}`);

/** The request with its id said, where there is one. */
export function saying<R extends object>(request: R, id: BeforeStartId | undefined): R & Readonly<{ before_start_id?: BeforeStartId }> {
  return id === undefined ? request : { ...request, before_start_id: id };
}

/** The API's 400 for a request whose shape it does not know (a server of a release before, which reads requests strictly). */
const isMalformedRequest = (failure: unknown): boolean =>
  failure instanceof ContractHttpError && failure.status === 400 && failure.serverCode === "MALFORMED_REQUEST";

/**
 * Sends each shape in turn until a server knows it: one of the release before reads its requests strictly and refuses a member it does not
 * know as malformed, before anything is asked or counted. `shapes`: the newest first; equal ones are sent once.
 */
export async function asServersKnowIt<R extends object, T>(shapes: readonly R[], send: (request: R) => Promise<T>): Promise<T> {
  const different = shapes.filter((shape, at) => shapes.findIndex((one) => JSON.stringify(one) === JSON.stringify(shape)) === at);
  for (const shape of different.slice(0, -1)) {
    try {
      return await send(shape);
    } catch (failure) {
      if (!isMalformedRequest(failure)) throw failure;
    }
  }
  return send(different.at(-1)!);
}
