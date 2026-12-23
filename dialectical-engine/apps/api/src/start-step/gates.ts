import { previewModelRow, type PreviewGateName, type PreviewGateState, type PreviewGateStatePort } from "@debateai/providers";

/**
 * The spending gates before a call that the server makes by itself, with nobody pressing anything (resume.ts). A gate counts the calls that
 * never reached its vendor, and five of them with no answer in between stop it until the Owner opens it by hand. So the server's own calls
 * may never be what stops one. Three rules, over every question of every pass:
 *
 *  1. Before each call its gate is asked for its own count: a gate that is stopped, whose window is shut, whose count is above zero, or that
 *     does not answer gets no call. The count is the gate's, so it holds across questions, passes, restarts and servers.
 *  2. One call at a time through one gate, in this process: two beside each other could both fail, and count twice.
 *  3. The first call of a pass that is not answered ends the pass: nothing more is sent to any vendor.
 *
 * So between two answered calls of a gate this adds one to its count at the most, and nothing to a count that is not zero.
 */
export interface StartGates {
  /** The rules for one pass. */
  pass(): StartPassGates;
}
export type StartGateCall<T> = Readonly<{
  /** Whether it waits for its turn at the gate, or is held when another of our calls is there. */
  queue: boolean;
  /** Asked when its turn comes: whether it is still wanted. */
  wanted(): boolean;
  /** The call itself. `answered`: null when the call cannot say, and then the gate's own count does. */
  send(): Promise<Readonly<{ value: T; answered: boolean | null }>>;
}>;
export interface StartPassGates {
  /** Whether every one of these models could be called now: no gate of theirs is shut, or has one of our calls. None, or one with no gate: no. */
  ready(models: readonly string[]): Promise<boolean>;
  /** One call; HELD: it was not sent. */
  call<T>(model: string, asked: StartGateCall<T>): Promise<Readonly<{ value: T }> | "HELD">;
  /** A call of this pass was not answered: it sends no other. */
  over(): boolean;
}

/** A gate answers its state from a reading up to a second old; this long after a call of ours has ended, the reading counts that call. */
export const GATE_READING_SETTLES_MS = 1_100;

export function createStartGates(ports: Readonly<Partial<Record<PreviewGateName, Pick<PreviewGateStatePort, "state">>>>,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); })): StartGates {
  /** The gates one of our calls is at: `calling` until it has ended, `free` once the gate's reading counts it too. */
  const taken = new Map<PreviewGateName, { calling: boolean; readonly free: Promise<void> }>();
  const gateOf = (model: string): PreviewGateName | null => previewModelRow(model)?.provider ?? null;
  const open = async (gate: PreviewGateName): Promise<boolean> => {
    let now: PreviewGateState | undefined;
    try {
      now = await ports[gate]?.state();
    } catch {
      return false;
    }
    return now !== undefined && now.provider === gate && now.state === "active" && now.windowOpen && now.counts.unsent_streak === 0;
  };
  return Object.freeze({
    pass(): StartPassGates {
      let over = false;
      /** Found shut in this pass: not asked again before the next one. */
      const shut = new Set<PreviewGateName>();
      const lets = async (gate: PreviewGateName): Promise<boolean> => {
        if (shut.has(gate)) return false;
        if (await open(gate)) return true;
        shut.add(gate);
        return false;
      };
      return Object.freeze({
        over: () => over,
        async ready(models: readonly string[]): Promise<boolean> {
          const gates = [...new Set(models.map(gateOf))].filter((gate) => gate !== null);
          if (gates.length === 0 || models.some((model) => gateOf(model) === null) || gates.some((gate) => taken.get(gate)?.calling === true)) return false;
          await Promise.all(gates.map((gate) => taken.get(gate)?.free));
          return !over && (await Promise.all(gates.map(lets))).every(Boolean);
        },
        async call<T>(model: string, { queue, wanted, send }: StartGateCall<T>): Promise<Readonly<{ value: T }> | "HELD"> {
          const gate = gateOf(model);
          if (gate === null) return "HELD";
          for (let before = taken.get(gate); before !== undefined; before = taken.get(gate)) {
            if (!queue && before.calling) return "HELD";
            await before.free;
          }
          let release = (): void => undefined;
          const mine = { calling: true, free: new Promise<void>((resolve) => { release = () => { taken.delete(gate); resolve(); }; }) };
          taken.set(gate, mine);
          let sent = false;
          try {
            if (over || !wanted() || !await lets(gate) || over || !wanted()) return "HELD";
            sent = true;
            const { value, answered } = await send();
            if (answered === false) over = true;
            else if (answered === null) {
              await pause(GATE_READING_SETTLES_MS);
              if (!await lets(gate)) over = true;
            }
            return Object.freeze({ value });
          } catch (error) {
            over = true;
            throw error;
          } finally {
            mine.calling = false;
            if (!sent) release();
            else void pause(GATE_READING_SETTLES_MS).then(release, release);
          }
        }
      });
    }
  });
}
