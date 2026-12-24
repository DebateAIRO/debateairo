import { panelPathNodesBytes, panelPathWithFallback, type JudgeAssessment, type PanelPathNode } from "@debateai/judgement";

/**
 * GROUPED PANEL SCORING, THE RUNNER'S SIDE (register row panelScoringPolicy = PER_PATH): a path's arguments of one round are
 * scored by each grading model in ONE call, once every argument of that round has been written (or will never be), instead
 * of one call per argument right after it is written.
 *
 * Plain words:
 *  - A group is a path's arguments of one round (the root goes with its first round): the plan positions are known before
 *    the arguing starts (`open`). A position whose reply depends on another of the same group is never in it.
 *  - Each argument, once written, hands its panel's request to the group (`arrive`): its statement, cited passage and the
 *    grading models its panel would call. It then waits for the group.
 *  - The group is asked once every position arrived or was given up (`release`: a leg not asked, halted, stopped, dropped,
 *    or one about to wait for its parent's save, which waits on this very group). Then, per grading model, one grouped call
 *    over the arguments that model grades (`askGroup`); a model with one argument only is never grouped.
 *  - What each argument gets back, per model: the assessment, or nothing (its panel then asks today's single call for that
 *    model, with its own record), or the stop that ended the call (a run-level spend stop, a lane that stopped), which its
 *    panel meets as it would have met it on its own call.
 *  - A position that arrives after its group was asked, or that is in no group, gets nothing at once: its panel is today's.
 * Nothing here calls a model itself, reads the clock or keeps anything beyond the run.
 */

/** One grading model of one argument's panel: the model, and what its grouped call needs to reach it. */
export type PanelPathGrader<M> = Readonly<{ providerRef: string; member: M }>;

/** One argument's panel request: its node (key = its panel's call-site key) and the models its panel would call. */
export type PanelPathRequest<M> = Readonly<{ node: PanelPathNode; graders: readonly PanelPathGrader<M>[] }>;

/** What one argument's panel gets for one grading model. */
export type PanelPathAnswer =
  | Readonly<{ kind: "ASSESSED"; assessment: JudgeAssessment; judgementRef: string }>
  | Readonly<{ kind: "STOPPED"; error: unknown }>;

/**
 * One grading model's grouped call over some arguments of one group: the scored ones by key, with the call's artifact. `part`: its number, from
 * 1, when the group is too much for one call; absent when it is asked whole.
 */
export type PanelPathGroupCall<M> = (input: Readonly<{ groupKey: string; providerRef: string; member: M; nodes: readonly PanelPathNode[]; part?: number }>) =>
  Promise<Readonly<{ judgementRef: string; assessed: ReadonlyMap<string, JudgeAssessment>; missing: readonly string[] }>>;

export interface PanelPathBatcher<M> {
  /** A group of plan positions (its key names the path and the round). A position is in one group at most. */
  open(groupKey: string, positions: readonly number[]): void;
  /** The group a position belongs to; null for none. */
  groupOf(position: number): string | null;
  /**
   * The argument at `position` was written: its request joins its group, and the answers come once the group was asked
   * (by grading model; a model absent from the map gets today's single call). In no group, or too late: an empty map, at once.
   */
  arrive(position: number, request: PanelPathRequest<M>): Promise<ReadonlyMap<string, PanelPathAnswer>>;
  /** The position will not arrive (now): its group no longer waits for it. A later arrival is answered with nothing. */
  release(position: number): void;
}

type Waiting<M> = { position: number; request: PanelPathRequest<M>; resolve: (answers: ReadonlyMap<string, PanelPathAnswer>) => void };
type Group<M> = { key: string; expected: Set<number>; waiting: Waiting<M>[]; asked: boolean };

const EMPTY: ReadonlyMap<string, PanelPathAnswer> = new Map();

export function createPanelPathBatcher<M>(input: Readonly<{
  askGroup: PanelPathGroupCall<M>;
  /** An error that is the run's, not the call's (a spend stop, a lane that stopped): passed on, never a reason to fall back. */
  isStop: (error: unknown) => boolean;
}>): PanelPathBatcher<M> {
  const groups = new Map<string, Group<M>>();
  const groupOfPosition = new Map<number, Group<M>>();

  const ask = async (group: Group<M>): Promise<void> => {
    const byModel = new Map<string, { member: M; nodes: PanelPathNode[] }>();
    // Plan order, so the same arguments are grouped the same way on a replay (each model's own order is shuffled later).
    for (const waiting of [...group.waiting].sort((left, right) => left.position - right.position)) {
      for (const grader of waiting.request.graders) {
        const entry = byModel.get(grader.providerRef) ?? { member: grader.member, nodes: [] };
        entry.nodes.push(waiting.request.node);
        byModel.set(grader.providerRef, entry);
      }
    }
    const answers = new Map<string, Map<string, PanelPathAnswer>>(group.waiting.map((waiting) => [waiting.request.node.key, new Map()]));
    await Promise.all([...byModel].filter(([, entry]) => entry.nodes.length >= 2).map(async ([providerRef, entry]) => {
      try {
        // Split at the most one call scores; nothing is asked singly here (a missing argument is its own panel's to ask).
        const nodesOf = (keys: readonly string[]) => entry.nodes.filter((node) => keys.includes(node.key));
        await panelPathWithFallback({
          keys: entry.nodes.map((node) => node.key),
          bytesOf: (keys) => panelPathNodesBytes(nodesOf(keys)),
          askGroup: async (keys, part) => {
            const answered = await input.askGroup({ groupKey: group.key, providerRef, member: entry.member, nodes: nodesOf(keys),
              ...(part === undefined ? {} : { part }) });
            for (const [key, assessment] of answered.assessed) {
              answers.get(key)?.set(providerRef, Object.freeze({ kind: "ASSESSED", assessment, judgementRef: answered.judgementRef }));
            }
            return answered;
          },
          askOne: async () => { throw new Error("PANEL_PATH_SINGLE_IS_THE_PANELS"); }
        });
      } catch (error) {
        if (!input.isStop(error)) return;
        for (const node of entry.nodes) {
          const mine = answers.get(node.key);
          if (mine !== undefined && !mine.has(providerRef)) mine.set(providerRef, Object.freeze({ kind: "STOPPED", error }));
        }
      }
    }));
    for (const waiting of group.waiting) waiting.resolve(answers.get(waiting.request.node.key) ?? EMPTY);
  };

  const askWhenReady = (group: Group<M>): void => {
    if (group.asked || group.expected.size > 0) return;
    group.asked = true;
    // Never rejects: a failed call is a fallback, a stop is handed to each panel above.
    void ask(group).catch((error: unknown) => {
      for (const waiting of group.waiting) waiting.resolve(new Map(waiting.request.graders.map((grader) =>
        [grader.providerRef, Object.freeze({ kind: "STOPPED" as const, error })] as const)));
    });
  };

  return Object.freeze({
    open(groupKey: string, positions: readonly number[]) {
      if (groups.has(groupKey)) throw new TypeError("PANEL_PATH_GROUP_OPENED_TWICE");
      const group: Group<M> = { key: groupKey, expected: new Set(positions), waiting: [], asked: false };
      for (const position of positions) {
        if (groupOfPosition.has(position)) throw new TypeError("PANEL_PATH_POSITION_IN_TWO_GROUPS");
        groupOfPosition.set(position, group);
      }
      groups.set(groupKey, group);
      askWhenReady(group);
    },
    groupOf(position: number) {
      return groupOfPosition.get(position)?.key ?? null;
    },
    arrive(position: number, request: PanelPathRequest<M>) {
      const group = groupOfPosition.get(position);
      if (group === undefined || group.asked || !group.expected.has(position)) return Promise.resolve(EMPTY);
      return new Promise<ReadonlyMap<string, PanelPathAnswer>>((resolve) => {
        group.waiting.push({ position, request, resolve });
        group.expected.delete(position);
        askWhenReady(group);
      });
    },
    release(position: number) {
      const group = groupOfPosition.get(position);
      if (group === undefined || !group.expected.delete(position)) return;
      askWhenReady(group);
    }
  });
}

/**
 * The groups of a path debate's plan: per path (root index) and round, the root with its first round, each leg with a
 * parent outside its own group (a leg answering another leg of the same round stays per argument: its author waits for that
 * leg's statement only, but a hold or halt record would wait for its save). Rounds past `planned` (scrutiny) are never grouped.
 */
export function panelPathGroupsOf(input: Readonly<{
  roots: number;
  legs: readonly Readonly<{ rootIndex: number; round: number; parentIndex: number; childIndex: number; cross: boolean }>[];
  planned: number;
}>): readonly Readonly<{ key: string; rootIndex: number; round: number; positions: readonly number[] }>[] {
  const roundOf = new Map<number, number>();
  for (let root = 0; root < input.roots; root += 1) roundOf.set(root, 0);
  for (const leg of input.legs) roundOf.set(leg.childIndex, leg.round);
  const groups: { key: string; rootIndex: number; round: number; positions: number[] }[] = [];
  for (let root = 0; root < input.roots; root += 1) {
    for (let round = 1; round <= input.planned; round += 1) {
      const legs = input.legs.filter((leg) => leg.rootIndex === root && leg.round === round && !leg.cross
        && (roundOf.get(leg.parentIndex) ?? round) < round);
      const positions = [...(round === 1 ? [root] : []), ...legs.map((leg) => leg.childIndex)].sort((left, right) => left - right);
      if (positions.length >= 2) groups.push({ key: `root${String(root)}:r${String(round)}`, rootIndex: root, round, positions });
    }
  }
  return Object.freeze(groups.map((group) => Object.freeze({ ...group, positions: Object.freeze(group.positions) })));
}
