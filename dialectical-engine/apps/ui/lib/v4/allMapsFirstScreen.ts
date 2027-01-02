import { ContractHttpError, type ContractClient } from "@debateai/contract";
import type { MessageCatalog } from "../i18n/translate.js";
import { lateIsNull } from "../lateIsNull.js";
import { createServerContractClient, readSessionChecks, readSessionCookie, readTrustedClientIp, settled } from "../serverApi.js";
import { ALL_MAPS_STEP, type AllMapsFirstScreen } from "./allMaps.js";
import { homeSessionMark } from "./homeList.js";
import { isKeptOff, mayBeKeptOff, type KeptOff } from "./keptOffDigs.js";
import { readMapShelf, type ShelfRead } from "./mapShelf.js";
import type { PrivateCopyListRead } from "./privateCopy.js";

/*
 * "My questions" as the server reads it for the page it sends (the flicker check of 1 Jan 2027). The page used to be drawn
 * only in the browser, behind three waits that each painted their own look: the session check, the legal status and the
 * list's own read. Read here with the session cookie, side by side, the list is the first thing the person sees, and the
 * browser's own reads (which still run, and follow every later change) find the page already drawn.
 *
 * Server only: the page's file calls it. Nothing here can fail the page: a read that fails hands over nothing, and the
 * browser asks for that part itself, as it always did.
 */

/** The readable cookie the API sets beside the session's own; the browser compares its mark with the drawing's. */
const READABLE_SESSION_COOKIE = "__Host-debateai-csrf";

/**
 * The person's private copies as the browser's own read says them (lib/v4/privateCopy.ts readPrivateCopyList, which a
 * server file cannot call: that file holds the browser's hooks). An API that does not offer them says ABSENT; any other
 * failure hands over nothing, so the browser's read decides what to say.
 */
async function readCopies(client: Pick<ContractClient, "readPrivateCopies">): Promise<PrivateCopyListRead | null> {
  try {
    return { kind: "READ", list: await client.readPrivateCopies() };
  } catch (failure) {
    return failure instanceof ContractHttpError && failure.status === 404 ? { kind: "ABSENT" } : null;
  }
}

/** The page's server asks about this many such digs at most, all at once; with more, the browser asks, a few at a time, as before. */
const KEPT_OFF_ASKED_HERE = 6;

/**
 * The list's first page and, of its cards, the digs that were kept off a public page: each such dig's own answer says so (the
 * answer list does not). Read here, their cards stand apart from the first look; read only in the browser, each left the list
 * a moment after it was drawn, and the cards under it jumped up. A dig whose answer cannot be read stays in the list, and the
 * browser asks again.
 */
async function readShelf(client: ContractClient, catalog: MessageCatalog): Promise<Pick<AllMapsFirstScreen, "shelf" | "keptOff">> {
  let shelf: ShelfRead;
  try {
    shelf = await readMapShelf(ALL_MAPS_STEP, catalog, { client });
  } catch {
    return { shelf: null, keptOff: null };
  }
  const asked = shelf.maps.filter(mayBeKeptOff);
  if (asked.length > KEPT_OFF_ASKED_HERE) return { shelf, keptOff: null };
  const keptOff: Record<string, KeptOff> = {};
  await Promise.all(asked.map(async (map) => {
    const answer = await settled(() => client.readRunAnswer(map.runId));
    if (answer.ok && isKeptOff(answer.value.contribution)) keptOff[map.runId] = answer.value.contribution;
  }));
  return { shelf, keptOff };
}

/** How long the page waits for each of its lists (ms), as the report waits for its own (app/debates/[id]/report/page.tsx); then the browser reads it. */
const LIST_WAIT_MS = 2_500;

export async function readAllMapsFirstScreen(input: Readonly<{
  cookieStore: Readonly<{ get(name: string): Readonly<{ value: string }> | undefined }>;
  headerStore: Headers;
  locale: string;
  /** The `v4` catalogue: the list's cards are named in the page's language. */
  catalog: MessageCatalog;
  /** The website's own switch for private copies: off, they are not read. */
  privateCopyOn: boolean;
}>): Promise<AllMapsFirstScreen> {
  const { cookieStore, headerStore, locale, catalog, privateCopyOn } = input;
  const token = readSessionCookie(cookieStore);
  const session = homeSessionMark(cookieStore.get(READABLE_SESSION_COOKIE)?.value ?? null);
  const nothing: AllMapsFirstScreen = {
    name: crypto.randomUUID(), session, cookie: token !== null, checks: null, shelf: null, keptOff: null, saved: null, copies: null
  };
  // Without the readable cookie the browser cannot tell whose drawing this is, so it would show none of it.
  if (token === null || session === null) return nothing;
  let client: ContractClient;
  try {
    client = createServerContractClient(fetch, token, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore));
  } catch {
    return nothing;
  }
  const [checks, list, saved, copies] = await Promise.all([
    readSessionChecks(client, locale),
    lateIsNull(readShelf(client, catalog), LIST_WAIT_MS),
    lateIsNull(settled(() => client.listSavedQuestions()), LIST_WAIT_MS),
    privateCopyOn ? lateIsNull(readCopies(client), LIST_WAIT_MS) : null
  ]);
  // The lists go only with the checks: a session the server could not confirm, or an age check still owed, shows nothing of them.
  if (checks === null) return nothing;
  return { ...nothing, checks, ...list, saved: saved?.ok ? saved.value.questions : null, copies };
}
