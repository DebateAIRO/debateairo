import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded, sendAsThisPage, sessionNamed, sessionNotSaid } from "../../apps/ui/lib/pageAccount.js";

/*
 * Every request of an open page goes through one door that knows whose the page is (apps/ui/lib/pageAccount.ts). A test that stands in for the
 * contract client tells that door what the real client would: that a page was loaded, and what came of each session read.
 */

/** A page was loaded, with the session the browser holds now. */
export function loadedAt(path: string): void {
  pageLoaded(heldSessionCookie, path);
}

/** The stand-in's session read, heard by the door as the client's is. */
export async function namesWho(read: () => Promise<unknown>): Promise<unknown> {
  const cookie = heldSessionCookie();
  const session = await read().catch((failure: unknown) => {
    if ((failure as { status?: number } | null)?.status !== 401) sessionNotSaid(cookie);
    else if (heldSessionCookie() === cookie) sessionNamed(cookie, null);
    throw failure;
  }) as { asker_id?: unknown } | null;
  if (typeof session?.asker_id === "string" && heldSessionCookie() === cookie) sessionNamed(cookie, session.asker_id);
  return session;
}

/** `answer` for everything but the door's own question, who is signed in, which `read` answers. */
export function fetchWithSession(answer: typeof fetch, read: () => Promise<unknown>): typeof fetch {
  return (async (input, init) => {
    if (!/\/v1\/session$/u.test(String(input))) return answer(input, init);
    try {
      return new Response(JSON.stringify(await read()), { status: 200, headers: { "content-type": "application/json" } });
    } catch (failure) {
      const status = (failure as { status?: number }).status ?? 503;
      return new Response(JSON.stringify({ error: status === 401 ? "SESSION_REQUIRED" : "BUSY" }), { status, headers: { "content-type": "application/json" } });
    }
  }) as typeof fetch;
}

/** Whether a request of the open page would leave now; the door asks who is signed in when it does not know, of the stubbed `fetch`. */
export async function throughTheDoor(): Promise<"SENT" | "REFUSED"> {
  const answer = await sendAsThisPage("/v1/answers", () => fetch("/api/v1/session"), async () => new Response(null, { status: 204 }));
  return answer.status === 401 ? "REFUSED" : "SENT";
}
