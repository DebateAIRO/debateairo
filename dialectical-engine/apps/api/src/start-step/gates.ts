import { GATE_COUNT, previewModelRow, type PreviewGateName, type PreviewGateState, type PreviewGateStatePort } from "@debateai/providers";

/**
 * The spending gates before a call that the server makes by itself, with nobody pressing anything (resume.ts). A gate counts the calls that
 * never reached its vendor. At four of them with no answer in between it holds everybody's calls back and makes a small one of its own, and
 * when that one fails too it stops until a later call of its own is answered or the Owner opens it. So the server's own calls may never be
 * what brings one there. Three rules, over every question of every pass:
 *
 *  1. Before each call its gate is asked for its own count: a gate that is stopped, whose window is shut, that has counted, or that does not
 *     answer gets no call. The count is the gate's, so it holds across questions, passes, restarts and servers. One exception, as only an
 *     answered call sets a count back and at night there may be nobody else's: GATE_TRIES.
 *  2. One call at a time through one gate: each holds one of the gate's few places, and one that takes its place just after another's failure
 *     was counted counts beside it. The passes of all the site's servers are made one at a time (resume.ts), and a pass whose turn is over
 *     sends nothing more.
 *  3. The first call of a pass that is not answered ends the pass: nothing more is sent to any vendor.
 *
 * So between two answered calls of a gate this adds two to its count at the most, and nothing to a count of two or more.
 *
 * Rule 2 holds within one `createStartGates` of one server process. Each process has one for the server's own calls, whose passes are made
 * one at a time over all processes, and one for people's presses on public debates, which are not. Each asks the gate's count, but calls of
 * two in the same moment read the same count and may both go. Failures of calls that were open together count once at the gate, whatever
 * their number, for a call that took its place before the last counted failure is not counted again. So the count grows by more than one
 * only when a call that had already read the count takes its place just after another's failure was counted. Were every such call counted,
 * the upper limit with nobody else's calls would be: two processes bring a count of none to three (one press each and one call of a pass),
 * and a count of one, an hour later, to four; a fifth would take three processes in the same moment.
 */
export interface StartGates {
  /** The rules for one pass; `mine`: whether it is still this pass's turn. */
  pass(mine?: () => boolean): StartPassGates;
}
export type StartGateCall<T> = Readonly<{
  /** Whether it waits for its turn at the gate, or is held when another of our calls is there. */
  queue: boolean;
  /**
   * How long it may keep others waiting at the gate, from when it was sent. It is not cut then, for it is paid: whoever waits, or comes
   * later, is told HELD at once instead, until it has ended. No second call goes beside it: each call that hangs keeps one of the gate's few
   * places, which debates need too. (For the gate's count a second would be harmless: calls open together count once, and one that was sent
   * and ran out of time counts not at all.)
   * Absent: they wait for its end.
   */
  keepsOthersMs?: number;
  /** Asked when its turn comes: whether it is still wanted. */
  wanted(): boolean;
  /**
   * Whether the call may still wait for its turn on its way, or be kept back there (person-gates.ts). `send` then says itself when it really
   * goes (`left`). One that never went counts as not sent: HELD, and no try.
   */
  saysWhenItLeft?: true;
  /** The call itself. `answered`: null when the call cannot say, and then the gate's own count does. */
  send(left: () => void): Promise<Readonly<{ value: T; answered: boolean | null }>>;
}>;
export interface StartPassGates {
  /** Whether every one of these models could be called now: no gate of theirs is shut, or has one of our calls. None, or one with no gate: no. */
  ready(models: readonly string[]): Promise<boolean>;
  /** Whether this model's gate would let a call through now, whoever else of ours is at it: `call` then waits for its turn there. */
  lets(model: string): Promise<boolean>;
  /** One call; HELD: it was not sent. */
  call<T>(model: string, asked: StartGateCall<T>): Promise<Readonly<{ value: T }> | "HELD">;
  /** A call of this pass was not answered: it sends no other. */
  over(): boolean;
}

/** A gate answers its state from a reading up to a second old; this long after a call of ours has ended, the reading counts that call. */
export const GATE_READING = Object.freeze({ settlesMs: GATE_COUNT.settlesMs });
/**
 * When a gate that has counted gets one call of ours as a try: `afterMs` by its count (the first for a count of one, and none for more than
 * there are), since our own last call through it, or since this process first found it counting. Answered, the count is gone and the pass
 * goes on; not answered, the count is one more.
 */
export const GATE_TRIES = Object.freeze({ afterMs: Object.freeze([3_600_000]) });

export function createStartGates(ports: Readonly<Partial<Record<PreviewGateName, Pick<PreviewGateStatePort, "state">>>>,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), now: () => number = () => Date.now()): StartGates {
  /** The gates one of our calls is at: `calling` until it has ended, `free` once the gate's reading counts it too. */
  const taken = new Map<PreviewGateName, { calling: boolean; overdue: boolean; readonly free: Promise<void>; readonly late: Promise<void> }>();
  /** Since when each gate that counts was left alone by us. */
  const alone = new Map<PreviewGateName, number>();
  const gateOf = (model: string): PreviewGateName | null => previewModelRow(model)?.provider ?? null;
  const open = async (gate: PreviewGateName): Promise<boolean> => {
    let state: PreviewGateState | undefined;
    try {
      state = await ports[gate]?.state();
    } catch {
      return false;
    }
    if (state === undefined || state.provider !== gate || state.state !== "active" || !state.windowOpen) return false;
    const count = state.counts.unsent_streak;
    if (count === 0) {
      alone.delete(gate);
      return true;
    }
    const since = alone.get(gate);
    if (since === undefined) alone.set(gate, now());
    const after = GATE_TRIES.afterMs[count - 1];
    return since !== undefined && after !== undefined && now() - since >= after;
  };
  return Object.freeze({
    pass(mine: () => boolean = () => true): StartPassGates {
      let ended = false;
      const over = (): boolean => ended || !mine();
      /** Found shut in this pass: not asked again before the next one. */
      const shut = new Set<PreviewGateName>();
      const lets = async (gate: PreviewGateName): Promise<boolean> => {
        if (shut.has(gate)) return false;
        if (await open(gate)) return true;
        shut.add(gate);
        return false;
      };
      return Object.freeze({
        over,
        async ready(models: readonly string[]): Promise<boolean> {
          const gates = [...new Set(models.map(gateOf))].filter((gate) => gate !== null);
          if (gates.length === 0 || models.some((model) => gateOf(model) === null) || gates.some((gate) => taken.get(gate)?.calling === true)) return false;
          await Promise.all(gates.map((gate) => taken.get(gate)?.free));
          return !over() && (await Promise.all(gates.map(lets))).every(Boolean);
        },
        async lets(model: string): Promise<boolean> {
          const gate = gateOf(model);
          return gate !== null && !over() && await lets(gate);
        },
        async call<T>(model: string, { queue, keepsOthersMs, saysWhenItLeft, wanted, send }: StartGateCall<T>): Promise<Readonly<{ value: T }> | "HELD"> {
          const gate = gateOf(model);
          if (gate === null) return "HELD";
          for (let before = taken.get(gate); before !== undefined; before = taken.get(gate)) {
            if (before.overdue || (!queue && before.calling)) return "HELD";
            await Promise.race([before.free, before.late]);
          }
          let release = (): void => undefined;
          let becomesLate = (): void => undefined;
          const turn = { calling: true, overdue: false, free: new Promise<void>((resolve) => { release = () => { taken.delete(gate); resolve(); }; }),
            late: new Promise<void>((resolve) => { becomesLate = () => { turn.overdue = true; resolve(); }; }) };
          taken.set(gate, turn);
          let sent = false;
          let limit: ReturnType<typeof setTimeout> | undefined;
          const left = (): void => {
            if (sent) return;
            sent = true;
            if (keepsOthersMs !== undefined) limit = setTimeout(becomesLate, keepsOthersMs);
          };
          try {
            if (over() || !wanted() || !await lets(gate) || over() || !wanted()) return "HELD";
            if (saysWhenItLeft !== true) left();
            const { value, answered } = await send(left);
            if (!sent) return "HELD";
            alone.set(gate, now());
            if (answered === false) ended = true;
            else if (answered === null) {
              await pause(GATE_READING.settlesMs);
              if (!await lets(gate)) ended = true;
            }
            return Object.freeze({ value });
          } catch (error) {
            if (sent) alone.set(gate, now());
            ended = true;
            throw error;
          } finally {
            clearTimeout(limit);
            turn.calling = false;
            turn.overdue = false;
            if (!sent) release();
            else void pause(GATE_READING.settlesMs).then(release, release);
          }
        }
      });
    }
  });
}
