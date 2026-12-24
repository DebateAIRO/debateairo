import { API_BASE, forgetEndedSession, heldSessionCookie } from "../contractClient.js";
import { throughPageDoor } from "../pageAccount.js";

/*
 * The live line's wire form, and nothing else: which address is opened, what a frame looks like, what each refusal means. The API's
 * side is apps/api/src/live; `liveLine.ts` knows only the types below.
 *
 *   GET /v1/public/debates/{ref}/live          a public debate, for a browser with no session
 *   GET /v1/live[?publication={ref}|?run={id}]  the account's own list, and with it the one debate on screen
 *   `?once=1` on either                        no line: the token now, for a page that cannot hold a line
 *
 * A frame is `event: PAGE|CARDS|DEBATE|LIST`, `id: <token>` and `data: {"spread_ms": n}`; a comment line (":") is a heartbeat. The token is
 * opaque: the page only compares it and sends it back as `last-event-id`, and the server then tells at once what changed since it. The
 * first frame of a line is a token alone.
 */

export const LIVE_KINDS = ["PAGE", "CARDS", "DEBATE", "LIST"] as const;
/** What reads differently: the public page, a card's state on it, the own debate on screen, the person's own list. */
export type LiveKind = typeof LIVE_KINDS[number];

/** The header the token travels in: on the public debate's read, on the line's opening and on `?once=1`. */
export const LIVE_TOKEN_HEADER = "x-debateai-live";
/** The server may ask the readers of a crowded debate to spread their reads over at most this long. */
export const LIVE_SPREAD_MAX_MS = 30_000;
/** No frame comes near this; an answer that does is not our line. */
const LONGEST_FRAME = 16_384;

/** The debate a line watches beside the account. A line watches one. */
export type LiveDebate = Readonly<{ publicRef: string } | { runId: string }>;
export type LiveAddress = Readonly<{ signedIn: boolean; debate: LiveDebate | null }>;

export type LiveReceiver = Readonly<{
  /** Any byte at all, a heartbeat included: the line is alive. */
  onByte: () => void;
  /** The token the server names, on the opening or with a frame. Comes before that frame's `onChange`. */
  onToken: (token: string) => void;
  onChange: (kind: LiveKind, spreadMs: number) => void;
}>;

/**
 * How a line ended. CLOSED: the server ended a line it had opened (its longest life, an upload). OVER: too many lines. MISSING: this server
 * does not know the route, or has no such debate to show this reader (404, or 410 while it is reviewed). SIGNED_OUT: the session is over.
 * UNREADABLE: the browser cannot read an answer as it arrives. FAILED: no connection, or a server fault (`answered`: a server did answer).
 */
export type LiveRefusal =
  | Readonly<{ kind: "MISSING" }>
  | Readonly<{ kind: "SIGNED_OUT" }>
  | Readonly<{ kind: "OVER"; retryAfterMs: number }>
  | Readonly<{ kind: "FAILED"; answered: boolean }>;
export type LiveEnd = LiveRefusal | Readonly<{ kind: "CLOSED" }> | Readonly<{ kind: "UNREADABLE" }>;
export type LiveOnce = LiveRefusal | Readonly<{ kind: "TOKEN"; token: string }>;

export type LiveWire = Readonly<{
  /** Opens the line and keeps reading it; answers when it has ended. Never rejects; an abort answers as CLOSED. */
  open: (address: LiveAddress, token: string | null, receiver: LiveReceiver, signal: AbortSignal) => Promise<LiveEnd>;
  once: (address: LiveAddress, token: string | null, signal: AbortSignal) => Promise<LiveOnce>;
}>;

/** Null when no line can be opened: nothing public on screen and no session. */
export function livePath(address: LiveAddress): string | null {
  const { debate } = address;
  if (!address.signedIn) return debate !== null && "publicRef" in debate ? `/v1/public/debates/${encodeURIComponent(debate.publicRef)}/live` : null;
  if (debate === null) return "/v1/live";
  return "publicRef" in debate ? `/v1/live?publication=${encodeURIComponent(debate.publicRef)}` : `/v1/live?run=${encodeURIComponent(debate.runId)}`;
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : 0;
}

/** A refusal, told apart by status alone; null for an answer that is not one. */
function refusalOf(address: LiveAddress, response: Response): LiveRefusal | null {
  if (response.ok) return null;
  if (response.status === 401 && address.signedIn) return { kind: "SIGNED_OUT" };
  if (response.status === 429) return { kind: "OVER", retryAfterMs: retryAfterMs(response) };
  if (response.status >= 500 || response.status === 408) return { kind: "FAILED", answered: true };
  return { kind: "MISSING" };
}

function spreadOf(data: string): number {
  try {
    const spread = Number((JSON.parse(data) as { spread_ms?: unknown } | null)?.spread_ms);
    return Number.isFinite(spread) ? Math.min(Math.max(spread, 0), LIVE_SPREAD_MAX_MS) : 0;
  } catch {
    return 0;
  }
}

/** One frame (the lines before a blank line). An event this page does not know still brings its token: a later release may add some. */
function readFrame(frame: string, receiver: LiveReceiver): void {
  let event = "";
  let data = "";
  let token = "";
  for (const line of frame.split(/\r?\n/u)) {
    if (line.startsWith("event:")) event = line.slice("event:".length).trim();
    else if (line.startsWith("data:")) data += line.slice("data:".length).trim();
    else if (line.startsWith("id:")) token = line.slice("id:".length).trim();
  }
  if (token.length > 0) receiver.onToken(token);
  const kind = LIVE_KINDS.find((known) => known === event);
  if (kind !== undefined) receiver.onChange(kind, spreadOf(data));
}

/**
 * Requests go out from here and not through the contract client, for two reasons. The client's reader drops heartbeats without a word, and a
 * line that died silently is known only by their absence. And the client reports each answer's release, on which the page asks to be
 * reloaded: a line that returns after an upload must not be what brings that note up on every open page.
 */
export function createLiveWire(fetchImplementation?: typeof fetch): LiveWire {
  const ask = async (address: LiveAddress, once: boolean, token: string | null, signal: AbortSignal): Promise<Response | null> => {
    const path = livePath(address);
    if (path === null) return null;
    const heldBefore = heldSessionCookie();
    const headers: Record<string, string> = { accept: once ? "application/json" : "text/event-stream" };
    if (token !== null) headers["last-event-id"] = token;
    const response = await throughPageDoor(fetchImplementation ?? fetch)(`${API_BASE}${path}${once ? `${path.includes("?") ? "&" : "?"}once=1` : ""}`,
      { headers, cache: "no-store", credentials: "same-origin", signal });
    if (address.signedIn) await forgetEndedSession(path, response, heldBefore);
    return response;
  };

  return Object.freeze({
    async open(address, token, receiver, signal) {
      try {
        const response = await ask(address, false, token, signal);
        if (response === null) return { kind: "MISSING" };
        const refusal = refusalOf(address, response);
        if (refusal !== null) return refusal;
        if (!(response.headers.get("content-type") ?? "").includes("text/event-stream")) return { kind: "MISSING" };
        const reader = response.body?.getReader?.();
        if (reader === undefined) return { kind: "UNREADABLE" };
        const opening = response.headers.get(LIVE_TOKEN_HEADER);
        const decoder = new TextDecoder();
        let rest = "";
        let first = true;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done || signal.aborted) return { kind: "CLOSED" };
            receiver.onByte();
            if (first && opening !== null) receiver.onToken(opening);
            first = false;
            rest += decoder.decode(value, { stream: true });
            const frames = rest.split(/\r?\n\r?\n/u);
            rest = frames.pop() ?? "";
            if (rest.length > LONGEST_FRAME) return { kind: "MISSING" };
            for (const frame of frames) readFrame(frame, receiver);
          }
        } finally {
          void reader.cancel().catch(() => undefined);
        }
      } catch {
        return signal.aborted ? { kind: "CLOSED" } : { kind: "FAILED", answered: false };
      }
    },
    async once(address, token, signal) {
      try {
        const response = await ask(address, true, token, signal);
        if (response === null) return { kind: "MISSING" };
        const refusal = refusalOf(address, response);
        if (refusal !== null) return refusal;
        const now = response.headers.get(LIVE_TOKEN_HEADER) ?? ((await response.json()) as { token?: unknown } | null)?.token;
        return typeof now === "string" && now.length > 0 ? { kind: "TOKEN", token: now } : { kind: "MISSING" };
      } catch {
        return { kind: "FAILED", answered: false };
      }
    }
  });
}
