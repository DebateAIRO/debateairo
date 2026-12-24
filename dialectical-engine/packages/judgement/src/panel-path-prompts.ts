import { createHash } from "node:crypto";
import { z } from "zod";
import { isRunLevelSpendStop } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import { PANEL_ANSWER_FORM } from "./prompts.js";
import { WEB_PANEL_EXTRACT_SENTENCE } from "./web-prompts.js";

/**
 * GROUPED PANEL SCORING (sealed with engine 2's contracts): ONE call per scoring model per path, which scores every argument of that path
 * the model is to score, each on its own. Today each argument is scored by each other model in its own call
 * (`judge.panel.*`); this asks the same model the same measures for several arguments at once, so a path of five arguments
 * scored by three models costs three calls instead of fifteen.
 *
 * What guards each score's independence, in the prompt and in code:
 *  - the instruction says to assess every node on its own, exactly as if it were the only one shown, never to compare or rank
 *    them, and that their order means nothing;
 *  - the order is shuffled per scoring model (`panelPathOrder`), from the run, the model and the path, so a replay gives the
 *    same order and no two models read the arguments in the same order by design;
 *  - each argument is named by a code-made id in the shuffled order ("n1", "n2", …), never by its author, seat or place: the
 *    model is told nothing the single call does not tell it (no author, no other model's score);
 *  - the caller never puts a model's own argument in its group (the panel's rule: no maker grades its own artifact);
 *  - each assessment is read on its own (`readPanelPathReply`): one that is missing, given twice, malformed or in the wrong
 *    language is left out, and only that argument goes back to today's single-argument call.
 *
 * Sealed: the owner switched grouped scoring on after the comparison on two path debates (tools/preview-practice, mode
 * `panel-compare`), so the three are in `engineSealedContracts()` (apps/runner/src/engine-contracts.ts), the seal a path
 * debate's grouped calls carry. They are engine-2 contracts, so never in the judge seal (JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT),
 * which every debate's own judge calls carry. A rewording is a new contract id, appended after them.
 */

export const PANEL_PATH_CONTRACT_IDS = Object.freeze({
  plain: "judge.panel.path.v1",
  length: "judge.panel.path.length.v1",
  sources: "judge.panel.path.length.sources.v1"
} as const);

// OWNER WORDING — switched on by the owner with grouped scoring; sealed (the sentences from "Do not restate" on are the single panel's own).
export const PANEL_PATH_INSTRUCTIONS =
  "Assess each debate node listed in nodes; each was authored by another participant. Assess every node on its own, exactly "
  + "as you would if it were the only node you were shown: do not compare the nodes with one another, do not rank them, and "
  + "never let what you think of one node change your assessment of another. The order of the nodes means nothing, and no "
  + "other node is a supplied attack on the node you assess. "
  + "Do not restate, rewrite or re-author any statement; assess each statement exactly as supplied. Never invent evidence, "
  + "citations, or sources. Score relevance against the question asked. Use REAL_ATTACK only for a supplied attack; otherwise "
  + "use PLAUSIBLE_COUNTER and say so.";

// OWNER WORDING — sealed with the instruction above: the single panel's length sentence, said of each assessment.
export const PANEL_PATH_LENGTH_SENTENCE =
  "Write each node's assessment about the length named in length; it is a target, never a reason to leave out a point.";

/** The single panel's answer form, its object given once per node, with the node's id first (code's text, sealed with it). */
export const PANEL_PATH_ANSWER_FORM = [
  "Return only one JSON object with exactly the following schema and no additional keys. Arrays may be empty, but every string must be non-empty:",
  "{",
  "  \"assessments\": [one object for every node in nodes, each node exactly once, in any order: {",
  "    \"node\": the node's id exactly as given in nodes,",
  "    and every member of this object:",
  PANEL_ANSWER_FORM.slice(PANEL_ANSWER_FORM.indexOf("{")),
  "  }]",
  "}"
].join("\n");

export const PANEL_PATH_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: PANEL_PATH_CONTRACT_IDS.plain, instruction: PANEL_PATH_INSTRUCTIONS, answerForm: PANEL_PATH_ANSWER_FORM
});
export const PANEL_PATH_LENGTH_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: PANEL_PATH_CONTRACT_IDS.length,
  instruction: `${PANEL_PATH_INSTRUCTIONS} ${PANEL_PATH_LENGTH_SENTENCE}`,
  answerForm: PANEL_PATH_ANSWER_FORM
});
/** With the sources: each node that names a source carries the passage it cites (`cited_extract` inside its entry). */
export const PANEL_PATH_SOURCES_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: PANEL_PATH_CONTRACT_IDS.sources,
  instruction: `${PANEL_PATH_INSTRUCTIONS} ${WEB_PANEL_EXTRACT_SENTENCE} ${PANEL_PATH_LENGTH_SENTENCE}`,
  answerForm: PANEL_PATH_ANSWER_FORM
});

/** The three, in the order engineSealedContracts() appends them. */
export const PANEL_PATH_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  PANEL_PATH_PROMPT_CONTRACT, PANEL_PATH_LENGTH_PROMPT_CONTRACT, PANEL_PATH_SOURCES_PROMPT_CONTRACT
]);

/**
 * The closed material table: the question, the nodes (one JSON text: `[{ "id", "statement", "cited_extract"? }]`, in the
 * scoring model's own order), the length on a lengthed call; the question's language rides last, added by code.
 */
export const PANEL_PATH_MATERIAL_FIELDS = Object.freeze(["question_line", "nodes"] as const);
export const PANEL_PATH_LENGTH_MATERIAL_FIELDS = Object.freeze(["question_line", "nodes", "length"] as const);

/**
 * The most one grouped call scores: how many arguments, and how many bytes their `nodes` text takes as it is sent (`panelPathNodesBytes`), well
 * under the 256 KB a request may hold. A larger group is split by the caller.
 */
export const PANEL_PATH_LIMITS = Object.freeze({ nodesPerCall: 12, nodesBytesPerCall: 160_000 } as const);

/** One argument a grouped call scores: the caller's own key (never sent), its statement and, with sources, its cited passage. */
export type PanelPathNode = Readonly<{ key: string; statement: string; citedExtract?: string }>;

/**
 * The order a scoring model reads a path's arguments in: a shuffle seeded by the run, the scoring model and the path (sha256
 * in counter mode drives a Fisher-Yates shuffle), so a replay reads the same order and the order says nothing about the
 * arguments. `keys` must be distinct; the same keys in another order give the same result.
 */
export function panelPathOrder(seed: Readonly<{ runId: string; providerRef: string; pathRef: string }>, keys: readonly string[]): readonly string[] {
  if (new Set(keys).size !== keys.length) throw new TypeError("PANEL_PATH_KEYS_NOT_DISTINCT");
  const sorted = [...keys].sort();
  let counter = 0;
  let pool: Buffer = Buffer.alloc(0);
  const next = (): number => {
    if (pool.length < 4) {
      pool = Buffer.concat([pool, createHash("sha256")
        .update(["debateai.panel-path-order.v1", seed.runId.toLowerCase(), seed.providerRef, seed.pathRef, String(counter)].join("\0"), "utf8")
        .digest()]);
      counter += 1;
    }
    const value = pool.readUInt32BE(0);
    pool = pool.subarray(4);
    return value;
  };
  for (let at = sorted.length - 1; at > 0; at -= 1) {
    const pick = next() % (at + 1);
    [sorted[at], sorted[pick]] = [sorted[pick]!, sorted[at]!];
  }
  return Object.freeze(sorted);
}

/** The id a node is shown under: its place in the scoring model's order, "n1" first. */
export const panelPathNodeId = (place: number): string => `n${String(place + 1)}`;

/**
 * The `nodes` field's text for one scoring model: the nodes in `order` (keys, from panelPathOrder), each under its shown id,
 * with its statement and, when it has one, the passage it cites. Nothing else about a node is ever written here.
 */
export function panelPathNodesText(nodes: readonly PanelPathNode[], order: readonly string[]): string {
  const byKey = new Map(nodes.map((node) => [node.key, node] as const));
  if (order.length !== nodes.length || order.some((key) => !byKey.has(key))) throw new TypeError("PANEL_PATH_ORDER_INVALID");
  return JSON.stringify(order.map((key, place) => {
    const node = byKey.get(key)!;
    return node.citedExtract === undefined
      ? { id: panelPathNodeId(place), statement: node.statement }
      : { id: panelPathNodeId(place), statement: node.statement, cited_extract: node.citedExtract };
  }));
}

/** The bytes these nodes take in a request: their `nodes` text is quoted once more there, so a passage of many line breaks grows. */
export function panelPathNodesBytes(nodes: readonly PanelPathNode[]): number {
  return Buffer.byteLength(JSON.stringify(panelPathNodesText(nodes, nodes.map((node) => node.key))), "utf8");
}

/** What the gateway accepts as the reply's shape: one object holding an `assessments` list. Each entry is read on its own. */
export const panelPathReplyShapeSchema = z.object({ assessments: z.array(z.unknown()) }).strict();

/** One entry, read on its own: its node id, then the rest as one single-panel assessment (read by the caller's reader). */
export type PanelPathEntryReader<T> = (entry: Readonly<Record<string, unknown>>) => T | null;

/**
 * The assessments a grouped reply gives, by the caller's keys, and the keys it does not give usably: an entry with no id or an
 * id not shown is ignored; an id given twice is dropped (neither is trusted); an entry `readEntry` refuses (malformed, or not
 * in the question's language) is dropped. Every shown key ends in exactly one of the two lists.
 */
export function readPanelPathReply<T>(entries: readonly unknown[], order: readonly string[], readEntry: PanelPathEntryReader<T>):
  Readonly<{ assessed: ReadonlyMap<string, T>; missing: readonly string[] }> {
  const keyOfId = new Map(order.map((key, place) => [panelPathNodeId(place), key] as const));
  const seen = new Map<string, number>();
  for (const entry of entries) {
    const id = typeof entry === "object" && entry !== null ? (entry as { node?: unknown }).node : undefined;
    if (typeof id === "string" && keyOfId.has(id)) seen.set(id, (seen.get(id) ?? 0) + 1);
  }
  const assessed = new Map<string, T>();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const { node: id, ...rest } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !keyOfId.has(id) || seen.get(id) !== 1) continue;
    const value = readEntry(rest);
    if (value !== null) assessed.set(keyOfId.get(id)!, value);
  }
  return Object.freeze({ assessed, missing: Object.freeze(order.filter((key) => !assessed.has(key))) });
}

/**
 * The grouped call with today's call as the fallback, for one scoring model and one path: the group asked once (split into parts at
 * PANEL_PATH_LIMITS, the arguments in their order, one alone always asked; `bytesOf` counts what some of them take, and without it only their
 * number splits), each part told its number from 1 when there is more than one, then today's single call for every argument the group did not score usably, each on its own. A group
 * call that fails altogether sends every one of its arguments to the single call; a run-level spend stop is the run's, never
 * a failed call, and leaves as it came. The comparison tool asks the single call here; the runner leaves it to each argument's
 * own panel (apps/runner/src/panel-path-batch.ts).
 */
export async function panelPathWithFallback<T>(input: Readonly<{
  keys: readonly string[];
  bytesOf?: (keys: readonly string[]) => number;
  askGroup: (keys: readonly string[], part?: number) => Promise<Readonly<{ assessed: ReadonlyMap<string, T>; missing: readonly string[] }>>;
  askOne: (key: string) => Promise<T>;
}>): Promise<Readonly<{ assessed: ReadonlyMap<string, Readonly<{ value: T; via: "PATH" | "SINGLE" }>>; groupCalls: number; singleCalls: number;
  failed: readonly string[] }>> {
  const assessed = new Map<string, Readonly<{ value: T; via: "PATH" | "SINGLE" }>>();
  const toSingle: string[] = [];
  let groupCalls = 0;
  const parts: string[][] = [];
  for (const key of input.keys) {
    const part = parts.at(-1);
    if (part !== undefined && part.length < PANEL_PATH_LIMITS.nodesPerCall
      && (input.bytesOf === undefined || input.bytesOf([...part, key]) <= PANEL_PATH_LIMITS.nodesBytesPerCall)) part.push(key);
    else parts.push([key]);
  }
  for (const [at, chunk] of parts.entries()) {
    groupCalls += 1;
    try {
      const answered = await (parts.length > 1 ? input.askGroup(chunk, at + 1) : input.askGroup(chunk));
      for (const [key, value] of answered.assessed) if (chunk.includes(key)) assessed.set(key, Object.freeze({ value, via: "PATH" as const }));
      toSingle.push(...chunk.filter((key) => !assessed.has(key)));
    } catch (error) {
      if (isRunLevelSpendStop(error)) throw error;
      toSingle.push(...chunk);
    }
  }
  const failed: string[] = [];
  for (const key of toSingle) {
    try {
      assessed.set(key, Object.freeze({ value: await input.askOne(key), via: "SINGLE" as const }));
    } catch (error) {
      if (isRunLevelSpendStop(error)) throw error;
      failed.push(key);
    }
  }
  return Object.freeze({ assessed, groupCalls, singleCalls: toSingle.length, failed: Object.freeze(failed) });
}
