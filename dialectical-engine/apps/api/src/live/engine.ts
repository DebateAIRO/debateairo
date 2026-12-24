import { AsyncLocalStorage } from "node:async_hooks";
import type { LiveLineEvent } from "@debateai/contract";
import { SYSTEM_RUN_EVENT_TAIL_CLOCK, type RunEventTailClock } from "../run-event-tail.js";
import type { LiveDebateMark, LivePublicMark } from "./marks.js";
import { LIVE_PART_KINDS, livePart, livePartsOf, liveTokenOf, type LivePartKind, type LiveParts, type LiveTokenKey } from "./token.js";

/**
 * What an open page is told the moment it changes. One loop for the whole process looks every `lookMs` at the marks (0276) of everything the
 * open lines watch, in one look however many lines there are, and writes to the lines whose marks moved. It runs only while a line is open.
 *
 * The marks are read from the rows the product writes anyway, so it does not matter who wrote them: this process, another one, the runner,
 * or the release before that is still finishing its debates. Nothing is counted or queued: a look that fails, or a line that was away, only
 * compares later, and what moved meanwhile is told then.
 */
export type LiveMarksSource = Readonly<{
  publicMarks: (publicationRefs: readonly string[]) => Promise<readonly LivePublicMark[]>;
  ownMarks: (ownerRefs: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  debateMarks: (pairs: readonly Readonly<{ ownerRef: string; runId: string }>[]) => Promise<readonly LiveDebateMark[]>;
  /** The account of each sign-in that is good now, by its token's hash. Never a use of the session. */
  sessions: (tokenHashes: readonly string[]) => Promise<ReadonlyMap<string, Readonly<{ ownerRef: string }>>>;
}>;

/** What one line watches: a public debate, or the account and with it at most one debate, public or the account's own. */
export type LiveWatch =
  | Readonly<{ ownerRef: null; publicationRef: string }>
  | Readonly<{ ownerRef: string; publicationRef?: string }>
  | Readonly<{ ownerRef: string; publicationRef?: undefined; runId: string;
    /** The id the page holds, and the run its own read serves for it now (null: none). The line asks at its opening and whenever the debate's mark moved. */
    askedId: string; served: () => Promise<string | null> }>;

/** What was there at one look. `debate` false: not this account's. `page` null: not public. */
export type LiveView = Readonly<{
  page: Readonly<{ publicationRef: string; state: LivePublicMark["state"] }> | null;
  debate: boolean;
  parts: LiveParts;
}>;

export type LiveLineTiming = Readonly<{
  lookMs: number;
  /** The longest a line stays silent: a page takes a line without a byte for 40 s as dead. */
  heartbeatMs: number;
  sessionMs: number;
  /** The sign-ins could not be checked for this long: the signed-in lines end, and each page's return is checked anew. */
  sessionGraceMs: number;
  /** A line's whole life, and a random part more, so that lines opened together do not end together. */
  lifeMs: number;
  lifeSpreadMs: number;
  /** How long an opening, or a slow look, waits for its look. */
  openingWaitMs: number;
  /** How long the read's own decision about a debate that moved may take: past it the line ends, and the page asks the read itself. */
  servedWaitMs: number;
}>;
export const LIVE_LINE_TIMING: LiveLineTiming = Object.freeze({
  lookMs: 2_000, heartbeatMs: 15_000, sessionMs: 15_000, sessionGraceMs: 60_000, lifeMs: 30 * 60_000, lifeSpreadMs: 5 * 60_000, openingWaitMs: 5_000, servedWaitMs: 10_000
});

/** Openings taken into one look; the rest go into the next, so a rush never makes one look large. */
const OPENINGS_IN_ONE_LOOK = 500;
/** The read's decisions asked at once: they cost as much as a page's read, so a burst of changes waits here and not at the database. */
const DECISIONS_AT_ONCE = 4;
/** A reader who takes nothing for so long that this much waits is cut: the page returns and is told what it missed. */
const WAITING_BYTES_LIMIT = 64 * 1_024;
/** One line in the journal for this long, with totals only. */
const JOURNAL_EVERY_MS = 10 * 60_000;
const HEARTBEAT_FRAME = ": keep-alive\n\n";
const EVENT_OF: Readonly<Record<LivePartKind, LiveLineEvent>> = Object.freeze({ d: "DEBATE", p: "PAGE", c: "CARDS", l: "LIST" });

/**
 * How long the readers of one debate spread their reads, from how many lines are on it here: about 20 reads a second, at most 30 s. A few
 * steps only, so that the number does not tell how many are reading.
 */
export function liveSpreadMs(readers: number): number {
  if (readers <= 5) return 0;
  if (readers <= 20) return 1_000;
  if (readers <= 60) return 3_000;
  return readers <= 200 ? 10_000 : 30_000;
}

/** The browser's end of one line. */
export type LivePeer = Readonly<{ write: (text: string) => void; end: () => void; destroy: () => void; waitingBytes: () => number }>;
export type LiveLineInput = Readonly<{ watch: LiveWatch; view: LiveView; presented: unknown; peer: LivePeer;
  /** The hash of the sign-in's token, checked again while the line is open; null for a visitor. */
  sessionTokenHash: string | null }>;

type Line = {
  readonly watch: LiveWatch; readonly peer: LivePeer; readonly sessionTokenHash: string | null; readonly endsAt: number;
  parts: LiveParts; page: LiveView["page"]; wroteAt: number;
  /** Its debate moved and the read's decision is awaited: the line is told with the answer, and what moves meanwhile is seen after it. */
  deciding: boolean;
};
type OwnDebateWatch = Extract<LiveWatch, { served: unknown }>;
type Decision = Readonly<{ served: OwnDebateWatch["served"]; settle: (runId: string | null) => void }>;
/** The parts as they stand between two frames: a part that is gone is there with no value. */
type LiveTelling = Readonly<Partial<Record<LivePartKind, string | undefined>>>;
type Opening = Readonly<{ watch: LiveWatch; found: (view: LiveView) => void; failed: (error: unknown) => void }>;

export class LiveLineUnavailable extends Error {
  constructor() { super("LIVE_LINE_UNAVAILABLE"); this.name = "LiveLineUnavailable"; }
}

const pairKey = (ownerRef: string, runId: string): string => `${ownerRef}:${runId}`;
const ownDebateOf = (watch: LiveWatch): OwnDebateWatch | null => "served" in watch ? watch : null;
const comment = (text: string): string => `: ${text}\n\n`;

export class LiveLineEngine {
  readonly #source: LiveMarksSource;
  readonly #key: LiveTokenKey;
  readonly #timing: LiveLineTiming;
  readonly #clock: RunEventTailClock;
  readonly #draining: () => boolean;
  readonly #publicReadsHeld: () => boolean;
  readonly #random: () => number;
  readonly #log: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  /** The loop and the looks are nobody's request: they run in the context the engine was made in, not in that of the opener that starts them. */
  readonly #apart = AsyncLocalStorage.snapshot();
  readonly #lines = new Set<Line>();
  readonly #openings: Opening[] = [];
  readonly #decisions: Decision[] = [];
  #decisionsRunning = 0;
  readonly #stop = new AbortController();
  #loopRuns = false;
  #lookRuns = false;
  #lookDue = false;
  #sessionsDueAt = Number.NEGATIVE_INFINITY;
  #sessionsGoodAt = 0;
  #failureToldUntil = Number.NEGATIVE_INFINITY;
  #journalAt = Number.NEGATIVE_INFINITY;

  constructor(options: Readonly<{
    source: LiveMarksSource;
    key: LiveTokenKey;
    timing?: Partial<LiveLineTiming>;
    clock?: RunEventTailClock;
    /** True once this process gives its traffic up: every line ends cleanly, and the pages return to whoever serves then. */
    draining?: () => boolean;
    /** True while the site holds every public read back: every public debate is then as if not public, here as on its page. */
    publicReadsHeld?: () => boolean;
    random?: () => number;
    log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  }>) {
    this.#source = options.source;
    this.#key = options.key;
    this.#timing = { ...LIVE_LINE_TIMING, ...options.timing };
    this.#clock = options.clock ?? SYSTEM_RUN_EVENT_TAIL_CLOCK;
    this.#draining = options.draining ?? (() => false);
    this.#publicReadsHeld = options.publicReadsHeld ?? (() => false);
    this.#random = options.random ?? Math.random;
    this.#log = options.log ?? ((event, detail) => { console.error(JSON.stringify({ event, ...detail })); });
  }

  get lines(): number { return this.#lines.size; }
  closed(): boolean { return this.#stop.signal.aborted || this.#draining(); }

  /** What stopped a read of the lines, for the journal: a code only, once a minute. */
  noteFailure(what: "LOOK" | "SESSIONS" | "DEBATE", error: unknown): void { this.#failed(what, error); }

  /** What is there now, from a look that begins after this call. Openings that come together share one look. */
  look(watch: LiveWatch, waitMs = this.#timing.openingWaitMs): Promise<LiveView> {
    return new Promise<LiveView>((resolve, reject) => {
      const timer = setTimeout(() => reject(new LiveLineUnavailable()), waitMs);
      const settled = <T>(then: (value: T) => void) => (value: T): void => { clearTimeout(timer); then(value); };
      this.#openings.push(Object.freeze({ watch, found: settled(resolve), failed: settled(reject) }));
      this.#apart(() => { void this.#looks(); });
    });
  }

  /** The token of a public debate, for its own read; null when there is none to give in time. Never fails the read it goes with. */
  async publicToken(publicationRef: string, waitMs: number): Promise<string | null> {
    try {
      const view = await this.look({ ownerRef: null, publicationRef }, waitMs);
      return view.page?.state === "SHOWN" ? liveTokenOf(view.parts) : null;
    } catch {
      return null;
    }
  }

  /**
   * Where a line stands when it opens. `token`: what the page may keep at the first byte; while something is still to be told it holds the
   * page's own older part, so a line cut in between loses nothing. `bytes`: what is written first, with a frame for each part that differs
   * from the page's. A part the page did not send is not a change.
   */
  opening(view: LiveView, presented: unknown): Readonly<{ token: string; bytes: string }> {
    const known = livePartsOf(presented);
    const moved = LIVE_PART_KINDS.filter((kind) => known[kind] !== undefined && view.parts[kind] !== undefined && known[kind] !== view.parts[kind]);
    let parts: LiveTelling = { ...view.parts, ...Object.fromEntries(moved.map((kind) => [kind, known[kind]])) };
    const token = liveTokenOf(parts);
    let bytes = `${comment("open")}id: ${token}\n\n`;
    for (const kind of moved) {
      parts = { ...parts, [kind]: view.parts[kind] };
      bytes += this.#frame(kind, parts, view.page);
    }
    return Object.freeze({ token, bytes });
  }

  /** Takes a line in, right after its look (no wait in between): from here on it is told. Answers how to let it go. */
  attach(input: LiveLineInput): Readonly<{ leave(): void }> {
    const now = this.#clock.now();
    const { bytes } = this.opening(input.view, input.presented);
    const line: Line = { watch: input.watch, peer: input.peer, sessionTokenHash: input.sessionTokenHash,
      endsAt: now + this.#timing.lifeMs + this.#random() * this.#timing.lifeSpreadMs, parts: input.view.parts, page: input.view.page, wroteAt: now, deciding: false };
    this.#lines.add(line);
    this.#write(line, bytes);
    if (!this.#loopRuns) {
      this.#loopRuns = true;
      this.#sessionsGoodAt = now;
      this.#sessionsDueAt = now + this.#timing.sessionMs;
      this.#apart(() => { void this.#loop(); });
    }
    return Object.freeze({ leave: () => { this.#lines.delete(line); } });
  }

  /** Ends every line and the loop. */
  close(): void {
    this.#stop.abort();
    for (const line of this.#lines) this.#end(line);
    for (const opening of this.#openings.splice(0)) opening.failed(new LiveLineUnavailable());
  }

  async #loop(): Promise<void> {
    while (this.#lines.size > 0 && !this.#stop.signal.aborted) {
      await this.#clock.sleep(this.#timing.lookMs, this.#stop.signal);
      this.#tend();
      if (this.#lines.size === 0) break;
      this.#lookDue = true;
      // Not waited for: a look that hangs must not silence the lines, and there is never a second one beside it.
      void this.#looks();
    }
    this.#loopRuns = false;
  }

  /** What a line needs whether or not something changed: an end when its time has come, a cut when nobody reads it, a sign of life. */
  #tend(): void {
    const now = this.#clock.now();
    const draining = this.#draining();
    const signedInTooOld = now - this.#sessionsGoodAt > this.#timing.sessionGraceMs;
    for (const line of this.#lines) {
      if (draining || now >= line.endsAt || (signedInTooOld && line.sessionTokenHash !== null)) this.#end(line);
      else if (line.peer.waitingBytes() > WAITING_BYTES_LIMIT) {
        this.#lines.delete(line);
        line.peer.destroy();
      } else if (now - line.wroteAt >= this.#timing.heartbeatMs) this.#write(line, HEARTBEAT_FRAME);
    }
    if (now >= this.#journalAt && this.#lines.size > 0) {
      this.#journalAt = now + JOURNAL_EVERY_MS;
      const signedIn = [...this.#lines].filter((line) => line.sessionTokenHash !== null).length;
      this.#log("api.live_lines.open", { visitors: this.#lines.size - signedIn, signedIn });
    }
  }

  /** One look at a time. Each takes the openings that wait and, when the loop asked, every open line. */
  async #looks(): Promise<void> {
    if (this.#lookRuns) return;
    this.#lookRuns = true;
    try {
      while (this.#openings.length > 0 || this.#lookDue) {
        const openings = this.#openings.splice(0, OPENINGS_IN_ONE_LOOK);
        const lines = this.#lookDue ? [...this.#lines] : [];
        this.#lookDue = false;
        try {
          if (lines.length > 0) await this.#checkSessions(lines);
          const viewOf = await this.#read([...openings, ...lines].map((one) => one.watch));
          for (const opening of openings) opening.found(viewOf(opening.watch));
          this.#tellAll(lines, viewOf);
        } catch (error) {
          for (const opening of openings) opening.failed(new LiveLineUnavailable());
          this.#failed("LOOK", error);
        }
      }
    } finally {
      this.#lookRuns = false;
    }
  }

  /** At most one statement a kind: the own debates first, because each names the public page it has. */
  async #read(watches: readonly LiveWatch[]): Promise<(watch: LiveWatch) => LiveView> {
    const pairs = new Map<string, Readonly<{ ownerRef: string; runId: string }>>();
    const pages = new Set<string>();
    const owners = new Set<string>();
    for (const watch of watches) {
      if (watch.publicationRef !== undefined) pages.add(watch.publicationRef);
      if (watch.ownerRef === null) continue;
      owners.add(watch.ownerRef);
      const own = ownDebateOf(watch);
      if (own !== null) pairs.set(pairKey(own.ownerRef, own.runId), { ownerRef: own.ownerRef, runId: own.runId });
    }
    const debates = new Map(pairs.size === 0 ? [] : (await this.#source.debateMarks([...pairs.values()]))
      .map((row) => [pairKey(row.ownerRef, row.runId), row] as const));
    for (const debate of debates.values()) if (debate.publicationRef !== null) pages.add(debate.publicationRef);
    const held = this.#publicReadsHeld();
    const shown = new Map(held || pages.size === 0 ? [] : (await this.#source.publicMarks([...pages])).map((row) => [row.publicationRef, row] as const));
    const lists = owners.size === 0 ? new Map<string, string>() : await this.#source.ownMarks([...owners]);
    return (watch) => {
      const own = ownDebateOf(watch);
      const debate = own === null ? undefined : debates.get(pairKey(own.ownerRef, own.runId));
      const page = shown.get(watch.publicationRef ?? debate?.publicationRef ?? "");
      const list = watch.ownerRef === null ? undefined : lists.get(watch.ownerRef);
      return Object.freeze({
        page: page === undefined ? null : Object.freeze({ publicationRef: page.publicationRef, state: page.state }),
        debate: debate !== undefined,
        parts: Object.freeze({
          ...(debate === undefined ? {} : { d: livePart(this.#key, "d", debate.runId, debate.mark) }),
          ...(page === undefined ? {} : { p: livePart(this.#key, "p", page.publicationRef, page.mark), c: livePart(this.#key, "c", page.publicationRef, page.cards) }),
          ...(list === undefined || watch.ownerRef === null ? {} : { l: livePart(this.#key, "l", watch.ownerRef, list) })
        })
      });
    };
  }

  /**
   * Tells each line what moved. A person's own debate that moved is told only with the read's own decision about it: whatever makes that read
   * refuse (hidden by a review, removed, deleted, replaced by a newer run) moves the mark first, so the decision is asked then, once for all
   * the lines of that account on it, and never while nothing moves. The other lines do not wait for it.
   */
  #tellAll(lines: readonly Line[], viewOf: (watch: LiveWatch) => LiveView): void {
    const asking = new Map<string, Readonly<{ watch: OwnDebateWatch; told: [Line, LiveView][] }>>();
    for (const line of lines) {
      if (!this.#lines.has(line) || line.deciding) continue;
      const [view, own] = [viewOf(line.watch), ownDebateOf(line.watch)];
      if (own === null || line.parts.d === view.parts.d) {
        this.#tell(line, view);
        continue;
      }
      const key = `${pairKey(own.ownerRef, own.runId)}:${own.askedId}`;
      const same = asking.get(key) ?? { watch: own, told: [] };
      asking.set(key, same);
      same.told.push([line, view]);
      line.deciding = true;
    }
    for (const { watch, told } of asking.values()) {
      const settle = (runId: string | null): void => {
        for (const [line, view] of told) {
          line.deciding = false;
          if (!this.#lines.has(line)) continue;
          this.#tell(line, view);
          // Nothing more is said of a debate the read no longer serves: the page reads, and has the read's own answer.
          if (runId !== watch.runId) this.#end(line);
        }
      };
      this.#decisions.push({ served: watch.served, settle });
    }
    this.#decide();
  }

  /**
   * The decisions that wait, a few at once, each with its limit, as nobody's request like the looks they follow. One that fails or takes too
   * long ends its lines like a refusal: never served on a guess.
   */
  #decide(): void {
    while (this.#decisionsRunning < DECISIONS_AT_ONCE && this.#decisions.length > 0) {
      const { served, settle } = this.#decisions.shift()!;
      this.#decisionsRunning += 1;
      void this.served(served).catch((error: unknown) => { this.#failed("DEBATE", error); return null; }).then((runId) => {
        this.#decisionsRunning -= 1;
        settle(runId);
        this.#decide();
      });
    }
  }

  /** The read's decision with its limit, asked in the caller's own context: an opening asks as its request, so on the database login the read itself has. */
  served(decision: OwnDebateWatch["served"]): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new LiveLineUnavailable()), this.#timing.servedWaitMs);
      Promise.resolve().then(decision).then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  #tell(line: Line, view: LiveView): void {
    // An own debate that becomes public or private says so by itself (DEBATE); its public page is then only taken up or let go.
    const ownPage = line.watch.publicationRef === undefined && (line.parts.p === undefined || view.parts.p === undefined);
    // The cards come and go with their page, which says that by itself: they are told only when they moved on a page that was there and still is.
    const cardsBefore = line.parts.c !== undefined && view.parts.c !== undefined;
    const moved = LIVE_PART_KINDS.filter((kind) => line.parts[kind] !== view.parts[kind] && !(kind === "p" && ownPage) && !(kind === "c" && !cardsBefore));
    let parts: LiveTelling = { ...line.parts, ...(ownPage ? { p: view.parts.p } : {}), ...(cardsBefore ? {} : { c: view.parts.c }) };
    let text = "";
    for (const kind of moved) {
      parts = { ...parts, [kind]: view.parts[kind] };
      text += this.#frame(kind, parts, view.page ?? line.page);
    }
    line.parts = view.parts;
    line.page = view.page;
    if (text !== "") this.#write(line, text);
    // A visitor's debate that is no longer public: told once, as any change, and nothing is left to watch.
    if (line.watch.ownerRef === null && view.page === null) this.#end(line);
  }

  #frame(kind: LivePartKind, parts: LiveTelling, page: LiveView["page"]): string {
    const spread = (kind === "p" || kind === "c") && page !== null ? liveSpreadMs(this.#readersOf(page.publicationRef)) : 0;
    return `event: ${EVENT_OF[kind]}\nid: ${liveTokenOf(parts)}\ndata: ${JSON.stringify({ spread_ms: spread })}\n\n`;
  }

  #readersOf(publicationRef: string): number {
    let readers = 0;
    for (const line of this.#lines) if (line.page?.publicationRef === publicationRef) readers += 1;
    return readers;
  }

  async #checkSessions(lines: readonly Line[]): Promise<void> {
    const now = this.#clock.now();
    if (now < this.#sessionsDueAt) return;
    this.#sessionsDueAt = now + this.#timing.sessionMs;
    const hashes = new Set(lines.flatMap((line) => line.sessionTokenHash ?? []));
    if (hashes.size > 0) {
      try {
        const good = await this.#source.sessions([...hashes]);
        for (const line of lines) {
          if (line.sessionTokenHash !== null && good.get(line.sessionTokenHash)?.ownerRef !== line.watch.ownerRef) this.#end(line);
        }
      } catch (error) {
        this.#failed("SESSIONS", error);
        return;
      }
    }
    this.#sessionsGoodAt = now;
  }

  #write(line: Line, text: string): void {
    line.wroteAt = this.#clock.now();
    line.peer.write(text);
  }

  #end(line: Line): void {
    if (this.#lines.delete(line)) line.peer.end();
  }

  /** One journal line a minute while looks fail, with a code only. The lines stay, and the next look that works tells what moved. */
  #failed(what: "LOOK" | "SESSIONS" | "DEBATE", error: unknown): void {
    const now = this.#clock.now();
    if (now < this.#failureToldUntil) return;
    this.#failureToldUntil = now + 60_000;
    const code = (error as { code?: unknown } | null)?.code;
    this.#log("api.live_lines.look_failed", { what, code: typeof code === "string" && /^[A-Z0-9_]{2,40}$/u.test(code) ? code : "UNKNOWN" });
  }
}
