/**
 * Preview practice: the owner's private gate-figures file for Task 90 (V4 start step, Task 90b; the paid sitting of 9 Nov wrote it by
 * hand). Task 90 (tests/integration/r22-private-figures.test.ts) reads it through DEBATEAI_PRIVATE_GATE_FIGURES
 * (tests/support/private-figures.ts, schema `debateai-private-gate-figures-v1`).
 *
 * Plain words: the file is built on the Mac from files the sitting already has in its practice folder, outside the
 * repository: each gate's status (README S-3: its pot, its paid calls a day and its models), each gate's two limits from its GO
 * file (README S-3b: calls at once and final-writer calls at once, which the status does not print) and the hosted billing (S-3b,
 * billing off, as the practice keeps it; Task 90's world runs it with billing on). Which gates: the DeepInfra and Anthropic gates
 * always, and the NanoGPT or OpenAI gate when the export's newest version (README S-1, `register-export.json`) seats an
 * AI there in its line-up, as every other part of the practice follows the gates its line-up uses; each such gate then needs its
 * own status file (`nanogpt-status.json` or `openai-status.json`, S-3) and its two limits in the limits file (S-3b given that gate's GO). Each gate's
 * largest holds (what its /remaining answers beside the pot) come from the code's own reviewed model rows and the tiers' caps
 * (Task 90c), as the gate computes them. It never prints anything: the file is its only output, private (0600), and never written
 * over. A refusal names the file and the member that is wrong, never a value. The repository is public, so no figure is ever
 * written into it; the tests use made-up ones.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  PREVIEW_CALL_TIER_LIMITS, previewChargedInputTokens, previewModelRow, previewReservationNanoUsd, previewTierOutputBound, type PreviewCallTier
} from "@debateai/providers";
import { PRACTICE_ALWAYS_GATES, PRACTICE_GATE_NAMES, type PracticeGateName } from "./practice-gate-observer.js";
import { parsePracticeRegisterExport, practiceRowsLineUp, practiceVersionRows } from "./practice-register-import.js";
import { PracticeRefusal } from "./practice-settings.js";

/** The schema of S-3b's limits file (gate-limits.json). */
export const PRACTICE_GATE_LIMITS_SCHEMA = "preview-practice-gate-limits-v1" as const;
/** The schema Task 90 reads (tests/support/private-figures.ts). */
export const PRACTICE_GATE_FIGURES_SCHEMA = "debateai-private-gate-figures-v1" as const;

/** The four input files every sitting has, by their names in the practice folder (README S-3 and S-3b). */
export const PRACTICE_GATE_FIGURES_INPUTS = Object.freeze({
  deepinfraStatus: "deepinfra-status.json", anthropicStatus: "anthropic-status.json", limits: "gate-limits.json", hostedBilling: "hosted-billing.json"
} as const);
/** Each model gate's status file in the practice folder (README S-3). */
export const PRACTICE_GATE_STATUS_FILES: Readonly<Record<PracticeGateName, string>> = Object.freeze({
  deepinfra: PRACTICE_GATE_FIGURES_INPUTS.deepinfraStatus, anthropic: PRACTICE_GATE_FIGURES_INPUTS.anthropicStatus,
  nanogpt: "nanogpt-status.json", openai: "openai-status.json"
});
/** The register export in the practice folder (README S-1): its newest version's line-up names the gates the run uses. */
export const PRACTICE_GATE_FIGURES_EXPORT = "register-export.json" as const;

type Gate = PracticeGateName;
type GateFigures = Readonly<{
  daily_budget_usd: string; max_paid_posts_per_day: number; max_concurrent_calls: number; final_writer_max_in_flight?: number;
  largest_reservation_usd: string; largest_final_writer_reservation_usd?: string; enabled_models: readonly string[];
}>;
export type PracticeGateFigures = Readonly<{
  schema: typeof PRACTICE_GATE_FIGURES_SCHEMA;
  /** The DeepInfra and Anthropic gates always; NanoGPT's and OpenAI's when the line-up seats an AI there. */
  gates: Readonly<Record<"deepinfra" | "anthropic", GateFigures> & Partial<Record<"nanogpt" | "openai", GateFigures>>>;
  hosted_billing: Readonly<Record<string, unknown>>;
}>;

/** A dollar figure as the gates write it (the reader's own rule): a plain decimal, at most six places. */
const DECIMAL_USD = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$/u;

const refuse = (file: string, member: string): never => {
  throw new PracticeRefusal("PRACTICE_GATE_FIGURES_INPUT_INVALID", `${file}:${member}`);
};
/** A JSON object from a file's text, else a refusal naming the file (`$`). */
function objectOf(file: string, text: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return refuse(file, "$"); }
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : refuse(file, "$");
}
/**
 * Task 90c: the largest full-size hold of a tier among a gate's models, as the gate's /remaining answers it
 * (preview_budget_authority.py: largest_reservation, largest_final_writer_reservation): the tier's largest request at the
 * dearest prices the row can ever reserve at (an Anthropic row's upper step with its cache-write price), from the code's own
 * reviewed rows, rounded UP to a micro-dollar (the private file's six places; the gate's nine are rounded up too, never in the
 * app's favour). A model the code does not review, or another gate's, has no hold the gate would answer (its /remaining refuses).
 */
function largestHoldUsd(gate: Gate, file: string, models: readonly string[], tier: PreviewCallTier): string {
  const bytes = PREVIEW_CALL_TIER_LIMITS[tier].requestBodyMaxBytes;
  let most = 0n;
  for (const model of models) {
    const row = previewModelRow(model);
    if (row === undefined || row.provider !== gate) return refuse(file, "enabled_models");
    let cacheWrite = 0n;
    try { cacheWrite = previewReservationNanoUsd(row, bytes, { tier, cacheWrite: true }); } catch { cacheWrite = 0n; }
    const plain = previewReservationNanoUsd(row, bytes, { tier });
    // The gate holds at the row's highest prices whatever the request's size (its ceiling_prices): a row whose upper price
    // step starts above the tier's largest request (GPT-6 Luna's) is still held at that step's prices.
    const upper = row.upperStep === undefined ? 0n : previewChargedInputTokens(bytes)
      * (row.upperStep.cacheWriteInputNanoUsdPerToken ?? row.upperStep.inputNanoUsdPerToken)
      + BigInt(previewTierOutputBound(row, tier)) * row.upperStep.outputNanoUsdPerToken;
    for (const hold of [plain, cacheWrite, upper]) if (hold > most) most = hold;
  }
  const micros = (most + 999n) / 1000n;
  return `${String(micros / 1_000_000n)}.${String(micros % 1_000_000n).padStart(6, "0")}`;
}
const isCount = (value: unknown, min: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min
  && value <= 1_000_000_000;

/** One gate's figures: the status's pot, paid calls a day and models; the limits file's calls at once and final-writer calls. */
function gateOf(gate: Gate, statusText: string, limits: Record<string, unknown>): GateFigures {
  const file = PRACTICE_GATE_STATUS_FILES[gate];
  const status = objectOf(file, statusText);
  const budget = status.daily_budget_usd;
  if (typeof budget !== "string" || !DECIMAL_USD.test(budget)) refuse(file, "daily_budget_usd");
  if (!isCount(status.max_paid_posts_per_day, 0)) refuse(file, "max_paid_posts_per_day");
  const models = status.enabled_models;
  if (!Array.isArray(models) || models.length > 64 || !models.every((model) => typeof model === "string" && model.length >= 1 && model.length <= 200)) {
    refuse(file, "enabled_models");
  }
  const own = limits[gate];
  const goLimits = typeof own === "object" && own !== null && !Array.isArray(own) ? own as Record<string, unknown> : {};
  if (!isCount(goLimits.max_concurrent_calls, 1)) refuse(PRACTICE_GATE_FIGURES_INPUTS.limits, `${gate}.max_concurrent_calls`);
  const finalWriter = goLimits.max_final_writer_calls;
  if (finalWriter !== undefined && !isCount(finalWriter, 1)) refuse(PRACTICE_GATE_FIGURES_INPUTS.limits, `${gate}.max_final_writer_calls`);
  const enabled = models as string[];
  return Object.freeze({
    daily_budget_usd: budget as string, max_paid_posts_per_day: status.max_paid_posts_per_day as number,
    max_concurrent_calls: goLimits.max_concurrent_calls as number,
    largest_reservation_usd: largestHoldUsd(gate, file, enabled, "STANDARD"),
    // The gate answers its final-writer room only under a GO that names max_final_writer_calls (preview_budget_authority.py), and
    // always as a pair (Task 90c: the doubles refuse half of it, STUB_REMAINING_FINAL_WRITER_PAIR).
    ...(finalWriter === undefined ? {} : { final_writer_max_in_flight: finalWriter as number,
      largest_final_writer_reservation_usd: largestHoldUsd(gate, file, enabled, "FINAL_WRITER") }),
    enabled_models: Object.freeze([...enabled])
  });
}

/**
 * The gates the run uses, read from the register export's text (README S-1): the DeepInfra and Anthropic gates always, and the gate
 * of every AI its newest version's line-up seats (Free and Premium). No export text (none in the folder), or a newest version
 * without the line-up row: the two. An export that does not read refuses, naming the export and never a value.
 */
export function practiceGateFiguresGates(exportText: string | null): readonly Gate[] {
  if (exportText === null) return PRACTICE_ALWAYS_GATES;
  let models: readonly string[];
  try {
    const document = parsePracticeRegisterExport(exportText);
    const lineUp = practiceRowsLineUp(practiceVersionRows(document, document.versions[document.versions.length - 1]!.register_version));
    models = lineUp === null ? [] : [...lineUp.free_model_ids, ...lineUp.premium_model_ids];
  } catch {
    return refuse(PRACTICE_GATE_FIGURES_EXPORT, "$");
  }
  const seated = new Set<string>([...PRACTICE_ALWAYS_GATES, ...models.flatMap((model) => {
    const gate = previewModelRow(model)?.provider;
    return gate === undefined ? [] : [gate];
  })]);
  return Object.freeze(PRACTICE_GATE_NAMES.filter((gate) => seated.has(gate)));
}

/**
 * The figures from the files' texts (pure); a refusal names the file and the member, never a value. `more.gates`: the gates the run
 * uses (the DeepInfra and Anthropic gates whatever it says); a gate beyond the two needs its status text in `more.statuses` (else
 * PRACTICE_GATE_FIGURES_INPUT_UNREADABLE naming its file) and its two limits in the limits file.
 */
export function practiceGateFiguresOf(texts: Readonly<Record<keyof typeof PRACTICE_GATE_FIGURES_INPUTS, string>>,
  more: Readonly<{ gates?: readonly Gate[]; statuses?: Readonly<Partial<Record<Gate, string>>> }> = {}): PracticeGateFigures {
  const limits = objectOf(PRACTICE_GATE_FIGURES_INPUTS.limits, texts.limits);
  if (limits.schema !== PRACTICE_GATE_LIMITS_SCHEMA) refuse(PRACTICE_GATE_FIGURES_INPUTS.limits, "schema");
  const statusOf = (gate: Gate): string => {
    if (gate === "deepinfra") return texts.deepinfraStatus;
    if (gate === "anthropic") return texts.anthropicStatus;
    const text = more.statuses?.[gate];
    if (text === undefined) throw new PracticeRefusal("PRACTICE_GATE_FIGURES_INPUT_UNREADABLE", PRACTICE_GATE_STATUS_FILES[gate]);
    return text;
  };
  const gates = PRACTICE_GATE_NAMES.filter((gate) => PRACTICE_ALWAYS_GATES.includes(gate) || (more.gates ?? []).includes(gate));
  return Object.freeze({
    schema: PRACTICE_GATE_FIGURES_SCHEMA,
    gates: Object.freeze(Object.fromEntries(gates.map((gate) => [gate, gateOf(gate, statusOf(gate), limits)]))) as PracticeGateFigures["gates"],
    hosted_billing: objectOf(PRACTICE_GATE_FIGURES_INPUTS.hostedBilling, texts.hostedBilling)
  });
}

/**
 * Writes Task 90's gate-figures file from the practice folder's files (README S-1, S-3, S-3b): a new file only, private; nothing is
 * printed, the file is the only output. The gates are the ones the export's line-up uses (`practiceGateFiguresGates`; no export in
 * the folder: the two). A missing input refuses PRACTICE_GATE_FIGURES_INPUT_UNREADABLE naming the file.
 */
export function writePracticeGateFiguresFile(folder: string, outPath: string): void {
  const read = (file: string): string => {
    try { return readFileSync(join(folder, file), "utf8"); } catch { throw new PracticeRefusal("PRACTICE_GATE_FIGURES_INPUT_UNREADABLE", file); }
  };
  let exportText: string | null;
  try { exportText = readFileSync(join(folder, PRACTICE_GATE_FIGURES_EXPORT), "utf8"); } catch { exportText = null; }
  const gates = practiceGateFiguresGates(exportText);
  const statuses = Object.fromEntries(gates.filter((gate) => !PRACTICE_ALWAYS_GATES.includes(gate))
    .map((gate) => [gate, read(PRACTICE_GATE_STATUS_FILES[gate])]));
  const figures = practiceGateFiguresOf({
    deepinfraStatus: read(PRACTICE_GATE_FIGURES_INPUTS.deepinfraStatus), anthropicStatus: read(PRACTICE_GATE_FIGURES_INPUTS.anthropicStatus),
    limits: read(PRACTICE_GATE_FIGURES_INPUTS.limits), hostedBilling: read(PRACTICE_GATE_FIGURES_INPUTS.hostedBilling)
  }, { gates, statuses });
  writeFileSync(outPath, `${JSON.stringify(figures, null, 2)}\n`, { mode: 0o600, flag: "wx" });
}
