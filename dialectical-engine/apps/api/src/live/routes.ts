import type { FastifyReply, FastifyRequest } from "fastify";
import { LIVE_TOKEN_HEADER, LiveLineLookSchema } from "@debateai/contract";
import type { LiveLineEngine, LivePeer, LiveWatch } from "./engine.js";
import type { LiveLineRefusal, LiveLineSlots } from "./limits.js";
import type { LiveSession } from "./marks.js";
import { liveTokenOf } from "./token.js";

/** What the API composes for the lines: the engine, the limits, and the sign-in's read that is never a use of the session. */
export type LiveLinePorts = Readonly<{
  engine: LiveLineEngine;
  slots: LiveLineSlots;
  readSession: (tokenHash: string) => Promise<LiveSession | null>;
}>;

export type LiveLineRoute = "GET /v1/public/debates/{id}/live" | "GET /v1/live";
export type LiveLineRequest = Readonly<{
  route: LiveLineRoute;
  request: FastifyRequest;
  reply: FastifyReply;
  /** The reader's network, as the other budgets count it. */
  address: string;
  person: Readonly<{ sessionId: string; ownerRef: string; tokenHash: string }> | null;
  /** The debate asked for, public or own; null for the list alone. */
  debate: string | null;
  /** A slow look: the token as it is now, and no line. */
  once: boolean;
  /** What to watch. Asked after the limits, so a refused opening reads nothing. */
  watch: () => Promise<LiveWatch>;
  /** The answer for nothing to see: the same words as the page's own read. */
  missing: string;
  /** The headers every raw answer of the API carries. */
  headers: Readonly<Record<string, string>>;
}>;

const LIVE_HEADERS = Object.freeze({ "cache-control": "no-store" });

/**
 * One opening, or one slow look. The order matters: a place is taken before anything is read, and given back on every way out, so neither a
 * refusal, a failure nor a reader who has already left keeps one.
 */
export function createLiveLineAnswer(ports: LiveLinePorts, now: () => number = () => Date.now()): (input: LiveLineRequest) => Promise<FastifyReply> {
  const { engine, slots } = ports;
  const toldUntil = new Map<string, number>();
  const refuse = (input: LiveLineRequest, reason: LiveLineRefusal, retryAfterSeconds: number): FastifyReply => {
    // One journal line for each reason and window; never an address, an account or a debate.
    const at = now();
    if ((toldUntil.get(reason) ?? 0) <= at) {
      toldUntil.set(reason, at + slots.limits.windowSeconds * 1_000);
      console.error(JSON.stringify({ event: "api.live_line.refused", route: input.route, reason, windowMs: slots.limits.windowSeconds * 1_000 }));
    }
    return input.reply.status(429).headers({ ...LIVE_HEADERS, "retry-after": String(Math.max(1, Math.ceil(retryAfterSeconds))) })
      .send({ error: "LIVE_LINES_LIMITED", message: "LIVE_LINES_LIMITED" });
  };
  const unavailable = (reply: FastifyReply): FastifyReply =>
    reply.status(503).headers({ ...LIVE_HEADERS, "retry-after": "5" }).send({ error: "LIVE_LINE_UNAVAILABLE", message: "LIVE_LINE_UNAVAILABLE" });

  return async (input) => {
    const { reply, request, person } = input;
    if (engine.closed()) return unavailable(reply);
    const place = input.once ? null : slots.open({ address: input.address, debate: input.debate, person });
    if (typeof place === "string") return refuse(input, place, slots.limits.retryAfterSeconds);
    let kept = false;
    try {
      const what = input.once ? "LOOKS" : "OPENINGS";
      const waitMs = slots.ask(what, person === null ? "VISITORS" : "SIGNED_IN", input.address, now());
      if (waitMs !== null) return refuse(input, what, waitMs / 1_000);
      const unread = (error: unknown): undefined => { engine.noteFailure("DEBATE", error); return undefined; };
      const watch = await input.watch().catch(unread);
      if (watch === undefined) return unavailable(reply);
      const view = await engine.look(watch).catch(() => null);
      if (view === null) return unavailable(reply);
      if (watch.publicationRef !== undefined && view.page === null) return reply.status(404).headers(LIVE_HEADERS).send({ error: input.missing });
      if (watch.publicationRef !== undefined && view.page?.state === "HELD") {
        return reply.status(410).headers(LIVE_HEADERS).send({ error: "DEBATE_UNDER_REVIEW" });
      }
      if ("served" in watch) {
        // Asked after the look: a debate hidden in between has moved its mark, and the line's next look finds that. Asked in this request,
        // so the database itself holds the read to the reader's own rows.
        const served = await engine.served(watch.served).catch(unread);
        if (served === undefined) return unavailable(reply);
        if (served !== watch.runId || !view.debate) return reply.status(404).headers(LIVE_HEADERS).send({ error: input.missing });
      }
      if (input.once) {
        const token = liveTokenOf(view.parts);
        return reply.headers({ ...LIVE_HEADERS, [LIVE_TOKEN_HEADER]: token }).send(LiveLineLookSchema.parse({ token }));
      }
      const { raw } = reply;
      // A reader who left meanwhile has already emitted the only 'close' there is.
      if (raw.destroyed) return reply;
      if (engine.closed()) return unavailable(reply);
      // From here the answer is the line's own: the engine writes to it, and nothing else does.
      reply.hijack();
      raw.writeHead(200, {
        ...input.headers, ...LIVE_HEADERS, "content-type": "text/event-stream", connection: "keep-alive",
        [LIVE_TOKEN_HEADER]: engine.opening(view, request.headers["last-event-id"]).token
      });
      const peer: LivePeer = {
        write: (text) => { if (!raw.destroyed && !raw.writableEnded) raw.write(text); },
        end: () => { if (!raw.destroyed) raw.end(); },
        destroy: () => { raw.destroy(); },
        waitingBytes: () => raw.writableLength
      };
      const line = engine.attach({ watch, view, presented: request.headers["last-event-id"], peer, sessionTokenHash: person?.tokenHash ?? null });
      kept = true;
      raw.once("close", () => { line.leave(); place?.release(); });
      // A write to a reader who is gone is that reader's end, not an error of the process.
      raw.on("error", () => { raw.destroy(); });
      return reply;
    } finally {
      if (!kept) place?.release();
    }
  };
}
