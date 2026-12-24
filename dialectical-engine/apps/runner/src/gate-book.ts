/**
 * WHAT THE RUNNER KNOWS OF EACH GATE'S COUNT before it lets a check leave. A gate closes after five calls in a row that never reached its
 * company, and only the Owner opens it again. The gate's own answer may be a second old, so the undelivered calls it cannot show yet and
 * the checks under way at that gate, of every debate here, are counted with it. When the gate cannot be read, what was lost here since the
 * last answered call is the count. ONE book for the whole process, read by every rule that holds a check back (own-company-checks.ts,
 * checks-spare-gates.ts).
 */
import { GATE_COUNT, type PreviewGateState } from "@debateai/providers";
import { gateTakesCalls } from "./other-company-checkers.js";

/** Checks of another model's words that may be under way one by one at a gate, of every debate: were they all lost, the writer's own model could still be asked. */
const OTHERS_WORDS_AT_ONCE = 2;
/**
 * How far apart checks leave for a gate that counts nothing, of every debate: the news of a loss takes milliseconds from the gate, so it reaches
 * the next check before that one leaves, and news as late as twice this still leaves the gate under `GATE_COUNT.leaveAtMost`.
 */
export const LEAVES_APART_MS = 250;

/** What this runner knows of a gate before the gate's own answer shows it. */
interface GateNews {
  /**
   * The calls that could not be delivered, each at its moment; `fresh` while the gate's answer may not count one yet. An answer is heard
   * some time after it was given, so it says nothing of a loss heard while its call was under way: it clears those before the call left.
   */
  losses: { readonly at: number; fresh: boolean }[];
  /** When the last call that could not be delivered was heard of; it stays once the loss is cleared. */
  lostAt: number;
  /** When the last answered call was heard of. */
  answeredAt: number;
  /** The checks under way that left one by one; `young` for a turn's seconds. */
  readonly underWay: Set<{ young: boolean }>;
  /** A check of those that need not go alone left less than `LEAVES_APART_MS` ago and has not ended. */
  leaving: boolean;
  /** Settles at the next change of either; then there is a new one. */
  changed: Promise<void>;
  tell: () => void;
}

/** One look at a gate: its own answer, and what is known here beside it. */
export interface GateLook {
  /** The gate's answer; null: it could not be read. */
  readonly state: PreviewGateState | null;
  /** The undelivered calls in a row, those the answer may not show yet included. */
  readonly lost: number;
  /** Whether some of them may be in the answer too: a second later the count is the gate's alone. */
  readonly unsettled: boolean;
  /** The checks under way that have a place, and those of them that left a moment ago. */
  readonly underWay: number;
  readonly young: number;
  /** One of them is a check that need not go alone and left within the last second. */
  readonly leaving: boolean;
  /** Settles at the next news of the gate after this look; at once when there was some while the gate was read. */
  readonly changed: Promise<void>;
}

export interface GateBook {
  /** A call leaves now: its moment. What came first, a call that left or one that was lost, is known by it. */
  tick(): number;
  /** This call could not be delivered: told once for one failure, whoever tells it. */
  lost(gate: string | null, failure: unknown): void;
  /** When a call of the gate was last heard to be lost; minus infinity: never here. */
  lostAt(gate: string): number;
  /** A call that left at `leftAt` was answered. */
  answered(gate: string, leftAt: number): void;
  /** When a call of the gate was last heard to be answered; minus infinity: never here. */
  answeredAt(gate: string): number;
  /** Reads the gate, then `decide`s at that same moment: a place it takes is counted by whoever looks next. */
  look<T>(gate: string, decide: (seen: GateLook) => T): Promise<T>;
  /** A place for one check among those under way, young for `youngMs`. Gives it back. */
  take(gate: string, youngMs: number): () => void;
  /**
   * A place for one more check of a one-company debate, or null when it is not to be sent. A check of the writer's own model must not be
   * the call that closes the gate; one of another model's words is sent only to an open gate that counts nothing. The one that got a place
   * gives it back when it ended. `goAlone`: it is one of those that only leave a while apart, as long as nothing is lost; once something is,
   * it goes alone as every other, and this waits for its turn. Null: it has its turn. `stillThere` comes first, before every look at the
   * gate: it throws once the check's debate was deleted.
   */
  placeAt(gate: string, goAlone: (() => Promise<void>) | null, turnMs: number, ownWords: boolean, stillThere: () => Promise<void>): Promise<(() => void) | null>;
  /** The gate's own answer; null when it cannot be read. */
  stateOf(gate: string): Promise<PreviewGateState | null>;
}

export function createGateBook(input: Readonly<{
  /** Reads a gate (`createPreviewGateStateRpcPort(...).state`). */
  readGate: (gate: string) => Promise<PreviewGateState>;
  now?: () => number;
}>): GateBook {
  const now = input.now ?? Date.now;
  let moment = 0;
  const told = new WeakSet<object>();
  const newsByGate = new Map<string, GateNews>();
  const expectChange = (news: GateNews): void => { news.changed = new Promise<void>((resolve) => { news.tell = resolve; }); };
  const tellChange = (news: GateNews): void => { const tell = news.tell; expectChange(news); tell(); };
  const newsOf = (gate: string): GateNews => {
    const kept = newsByGate.get(gate);
    if (kept !== undefined) return kept;
    const made: GateNews = { losses: [], lostAt: Number.NEGATIVE_INFINITY, answeredAt: Number.NEGATIVE_INFINITY, underWay: new Set(), leaving: false, changed: Promise.resolve(), tell: () => undefined };
    newsByGate.set(gate, made);
    expectChange(made);
    return made;
  };
  const lost = (gate: string | null, failure: unknown): void => {
    if (gate === null) return;
    if (typeof failure === "object" && failure !== null) {
      if (told.has(failure)) return;
      told.add(failure);
    }
    const news = newsOf(gate);
    news.lostAt = now();
    const loss = { at: moment += 1, fresh: true };
    news.losses.push(loss);
    setTimeout(() => { loss.fresh = false; tellChange(news); }, GATE_COUNT.settlesMs).unref();
  };
  const answered = (gate: string, leftAt: number): void => {
    const news = newsOf(gate);
    news.answeredAt = now();
    news.losses = news.losses.filter((loss) => loss.at > leftAt);
    tellChange(news);
  };
  /**
   * One read of a gate at a time, and one more after it for all that ask meanwhile: a gate serves few connections, and many checks may wait
   * for it. Nobody is handed a read that began before it asked.
   */
  const reading = new Map<string, Promise<unknown>>();
  const nextRead = new Map<string, Promise<PreviewGateState | null>>();
  const stateOf = (gate: string): Promise<PreviewGateState | null> => {
    const waiting = nextRead.get(gate);
    if (waiting !== undefined) return waiting;
    const next = (reading.get(gate) ?? Promise.resolve()).then(() => {
      nextRead.delete(gate);
      return input.readGate(gate);
    }).catch(() => null);
    nextRead.set(gate, next);
    reading.set(gate, next);
    return next;
  };
  const look = async <T>(gate: string, decide: (seen: GateLook) => T): Promise<T> => {
    const news = newsOf(gate);
    const freshBefore = news.losses.filter((loss) => loss.fresh);
    const state = await stateOf(gate);
    const unseen = news.losses.filter((loss) => loss.fresh || freshBefore.includes(loss));
    return decide({
      state, unsettled: unseen.length > 0,
      lost: (state === null ? news.losses.length - unseen.length : state.counts.unsent_streak) + unseen.length,
      underWay: news.underWay.size + (news.leaving ? 1 : 0), young: [...news.underWay].filter((one) => one.young).length + (news.leaving ? 1 : 0),
      leaving: news.leaving,
      // One that settled while the gate was read has told its change already: the next look counts it.
      changed: unseen.every((loss) => loss.fresh) ? news.changed : Promise.resolve()
    });
  };
  const take = (gate: string, youngMs: number): (() => void) => {
    const news = newsOf(gate);
    const mine = { young: true };
    news.underWay.add(mine);
    const aged = setTimeout(() => { mine.young = false; tellChange(news); }, youngMs);
    aged.unref();
    return () => { clearTimeout(aged); news.underWay.delete(mine); tellChange(news); };
  };
  /** Leaves now, a moment before the next of them may. */
  const leave = (gate: string): (() => void) => {
    const news = newsOf(gate);
    news.leaving = true;
    let gone = false;
    const over = (): void => {
      if (gone) return;
      gone = true;
      clearTimeout(apart);
      news.leaving = false;
      tellChange(news);
    };
    const apart = setTimeout(over, LEAVES_APART_MS);
    apart.unref();
    return over;
  };
  const placeAt = async (gate: string, goAlone: (() => Promise<void>) | null, turnMs: number, ownWords: boolean, stillThere: () => Promise<void>): Promise<(() => void) | null> => {
    let turnTaken = goAlone === null;
    const room = ownWords ? GATE_COUNT.leaveAtMost : OTHERS_WORDS_AT_ONCE;
    for (;;) {
      await stillThere();
      const next = await look(gate, (seen): Readonly<{ place: (() => void) | null }> | Readonly<{ after: Promise<void> }> | "ALONE" => {
        if (seen.state !== null && !ownWords && !gateTakesCalls(gate, seen.state)) return { place: null };
        if (!turnTaken) {
          if (seen.lost > 0) return "ALONE";
          // Those that went alone a moment ago may all be lost with it: together they must not take the gate over its limit either.
          return !seen.leaving && seen.young < GATE_COUNT.leaveAtMost ? { place: leave(gate) } : { after: seen.changed };
        }
        const underWay = seen.lost > 0 ? seen.underWay : seen.young;
        if (seen.lost + underWay < room) return { place: take(gate, turnMs) };
        return !seen.unsettled && underWay === 0 ? { place: null } : { after: seen.changed };
      });
      if (next === "ALONE") {
        await goAlone!();
        turnTaken = true;
        continue;
      }
      if ("place" in next) return next.place;
      await next.after;
    }
  };
  return Object.freeze({ tick: () => (moment += 1), lost,
    lostAt: (gate: string) => newsOf(gate).lostAt, answered, answeredAt: (gate: string) => newsOf(gate).answeredAt, look, take, placeAt, stateOf });
}
