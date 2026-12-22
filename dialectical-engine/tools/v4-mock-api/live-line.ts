import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

/*
 * A stand-in for the live line's two routes (GET /v1/live and GET /v1/public/debates/{ref}/live, each with ?once=1): the mock serves it
 * over HTTP, and the website's unit tests run it with a driven clock. A change is made by hand (`change`, or /__mock/live-line?change=PAGE&ref=…);
 * nothing in the mock moves it by itself. The wire form it speaks is described in apps/ui/lib/v4/liveWire.ts.
 */

export const LIVE_LINE_MODES = ["ON", "OVER", "OLD", "DOWN", "HELD"] as const;
/** ON: as it should be. OVER: too many lines (429). OLD: an older API without the routes (404). DOWN: 503. HELD: opens, and never sends a byte. */
export type LiveLineMode = typeof LIVE_LINE_MODES[number];
export const LIVE_LINE_KINDS = ["PAGE", "CARDS", "DEBATE", "LIST"] as const;
export type LiveLineKind = typeof LIVE_LINE_KINDS[number];
export const LIVE_LINE_TOKEN_HEADER = "x-debateai-live";
const HEARTBEAT_MS = 15_000;

export type LiveLineRequest = Readonly<{ path: string; query: URLSearchParams; lastEventId: string | null; signedIn: boolean }>;
export type LiveLineSink = Readonly<{ write: (text: string) => void; end: () => void }>;
export type LiveLineAnswer = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  /** A whole body, or `open`: called with where to write; answers what to call when the reader leaves. */
  body?: string;
  open?: (sink: LiveLineSink) => () => void;
}>;

type Watched = Readonly<{ publicRef: string | null; runId: string | null; account: boolean }>;
type OpenLine = { watched: Watched; sink: LiveLineSink; end: () => void };

const PUBLIC_LIVE = /^\/v1\/public\/debates\/([^/]+)\/live$/u;

export class LiveLineStandIn {
  mode: LiveLineMode = "ON";
  /** `spread_ms` of every event from now on. */
  spreadMs = 0;
  retryAfterSeconds = 30;
  /** Every request to the two routes, oldest first. */
  readonly asked: Readonly<{ at: number; path: string; once: boolean; lastEventId: string | null; status: number }>[] = [];
  readonly #marks = new Map<string, number>();
  readonly #lines = new Set<OpenLine>();

  get openLines(): number {
    return this.#lines.size;
  }

  #mark(kind: LiveLineKind, ref: string): string {
    return createHash("sha256").update(`stand-in ${kind} ${ref} ${this.#marks.get(`${kind} ${ref}`) ?? 0}`).digest("base64url").slice(0, 10);
  }

  /** One part per kind, so a returning page is told what changed; a public read's token has the first two only. */
  #parts(watched: Watched): readonly (readonly [LiveLineKind, string])[] {
    const shown = watched.publicRef ?? watched.runId ?? "";
    const page = [["PAGE", this.#mark("PAGE", shown)], ["CARDS", this.#mark("CARDS", shown)]] as const;
    return watched.account ? [...page, ["DEBATE", this.#mark("DEBATE", watched.runId ?? "")], ["LIST", this.#mark("LIST", "")]] : page;
  }

  #token(watched: Watched): string {
    return this.#parts(watched).map(([, mark]) => mark).join(".");
  }

  /** The token of a public debate's read, for its `x-debateai-live` header; null as an older API answers. */
  publicToken(publicRef: string): string | null {
    return this.mode === "OLD" ? null : this.#token({ publicRef, runId: null, account: false });
  }

  /** Something changed: the lines that watch it are told. `ref` names the debate; the list needs none. */
  change(kind: LiveLineKind, ref = ""): void {
    const key = kind === "LIST" ? "LIST " : `${kind} ${ref}`;
    this.#marks.set(key, (this.#marks.get(key) ?? 0) + 1);
    for (const line of [...this.#lines]) {
      const { publicRef, runId, account } = line.watched;
      const concerned = kind === "LIST" ? account : kind === "DEBATE" ? runId === ref : (publicRef ?? runId) === ref;
      if (concerned) line.sink.write(this.#frame(kind, line.watched));
    }
  }

  #frame(kind: LiveLineKind, watched: Watched): string {
    return `event: ${kind}\nid: ${this.#token(watched)}\ndata: ${JSON.stringify({ spread_ms: this.spreadMs })}\n\n`;
  }

  /** Ends every open line cleanly, as an API that hands over to the next one does. */
  closeAll(): void {
    for (const line of [...this.#lines]) line.end();
  }

  /** Null: not one of the two routes. */
  answer(request: LiveLineRequest): LiveLineAnswer | null {
    const publicPath = PUBLIC_LIVE.exec(request.path);
    if (publicPath === null && request.path !== "/v1/live") return null;
    const once = request.query.get("once") === "1";
    const answer = this.#answer(request, publicPath === null ? null : decodeURIComponent(publicPath[1]!), once);
    this.asked.push({ at: Date.now(), path: `${request.path}${request.query.size === 0 ? "" : `?${request.query}`}`, once, lastEventId: request.lastEventId,
      status: answer.status });
    return answer;
  }

  #answer(request: LiveLineRequest, publicRef: string | null, once: boolean): LiveLineAnswer {
    const refuse = (status: number, error: string, headers: Readonly<Record<string, string>> = {}): LiveLineAnswer =>
      ({ status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }, body: JSON.stringify({ error }) });
    if (this.mode === "OLD") return refuse(404, "NOT_FOUND");
    if (this.mode === "DOWN") return refuse(503, "UNAVAILABLE");
    if (publicRef === null && !request.signedIn) return refuse(401, "SESSION_REQUIRED");
    if (this.mode === "OVER" && !once) return refuse(429, "RATE_LIMITED", { "retry-after": String(this.retryAfterSeconds) });
    const watched: Watched = publicRef !== null ? { publicRef, runId: null, account: false }
      : { publicRef: request.query.get("publication"), runId: request.query.get("run"), account: true };
    const token = this.#token(watched);
    if (once) {
      return { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", [LIVE_LINE_TOKEN_HEADER]: token },
        body: JSON.stringify({ token }) };
    }
    const headers = { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", [LIVE_LINE_TOKEN_HEADER]: token };
    if (this.mode === "HELD") return { status: 200, headers, open: () => () => undefined };
    const before = request.lastEventId?.split(".") ?? [];
    const missed = this.#parts(watched).filter(([, mark], place) => before[place] !== undefined && before[place] !== mark).map(([kind]) => kind);
    return {
      status: 200,
      headers,
      open: (sink) => {
        sink.write(": open\n\n");
        for (const kind of missed) sink.write(this.#frame(kind, watched));
        const heartbeat = setInterval(() => sink.write(": still here\n\n"), HEARTBEAT_MS);
        const leave = (): void => {
          clearInterval(heartbeat);
          this.#lines.delete(line);
        };
        const line: OpenLine = { watched, sink, end: () => {
          leave();
          sink.end();
        } };
        this.#lines.add(line);
        return leave;
      }
    };
  }
}

/** GET /__mock/live-line: sets the scene, makes a change, drops every line. Answers what stands now, or null for a word it does not know. */
export function controlLiveLine(standIn: LiveLineStandIn, query: URLSearchParams): Readonly<Record<string, unknown>> | null {
  const [mode, spread, change, drop] = ["mode", "spread", "change", "drop"].map((name) => query.get(name));
  const known = LIVE_LINE_MODES.find((one) => one === mode);
  const kind = LIVE_LINE_KINDS.find((one) => one === change);
  if ((mode !== null && known === undefined) || (change !== null && kind === undefined) || (spread !== null && !/^\d{1,5}$/u.test(spread!))) return null;
  if (known !== undefined) standIn.mode = known;
  if (typeof spread === "string") standIn.spreadMs = Number(spread);
  if (kind !== undefined) standIn.change(kind, query.get("ref") ?? "");
  if (drop === "ALL") standIn.closeAll();
  return { mode: standIn.mode, spread_ms: standIn.spreadMs, open_lines: standIn.openLines, asked: standIn.asked.slice(-20) };
}

/** Serves an answer over HTTP. */
export function sendLiveLine(req: IncomingMessage, res: ServerResponse, answer: LiveLineAnswer): void {
  res.writeHead(answer.status, answer.headers);
  if (answer.open === undefined) {
    res.end(answer.body);
    return;
  }
  // The headers go out at once, also on a line that never sends a byte.
  res.flushHeaders();
  const leave = answer.open({ write: (text) => void res.write(text), end: () => void res.end() });
  res.on("close", leave);
}

/** The stand-in as the browser's fetch, for a test: a same-origin `/api/v1/…` address in, a streamed answer out. */
export function liveLineFetch(standIn: LiveLineStandIn, signedIn: () => boolean = () => false): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://stand-in.invalid");
    const answer = standIn.answer({ path: url.pathname.replace(/^\/api/u, ""), query: url.searchParams,
      lastEventId: new Headers(init?.headers).get("last-event-id"), signedIn: signedIn() });
    if (answer === null) return new Response(null, { status: 404 });
    if (answer.open === undefined) return new Response(answer.body ?? null, { status: answer.status, headers: answer.headers });
    let leave: () => void = () => undefined;
    const signal = init?.signal ?? null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        let over = false;
        const stop = (end: () => void) => (): void => {
          if (over) return;
          over = true;
          leave();
          end();
        };
        leave = answer.open!({ write: (text) => { if (!over) controller.enqueue(encoder.encode(text)); }, end: stop(() => controller.close()) });
        signal?.addEventListener("abort", stop(() => controller.error(new DOMException("Aborted", "AbortError"))));
      },
      cancel: () => leave()
    });
    return new Response(body, { status: answer.status, headers: answer.headers });
  }) as typeof fetch;
}
