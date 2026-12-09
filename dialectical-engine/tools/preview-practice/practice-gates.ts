/**
 * Preview practice: which model gates a run uses, and how each one is reached from the Mac.
 *
 * Plain words: the site calls each AI through the spending gate of its company: DeepInfra's (GLM, DeepSeek, MiMo),
 * Anthropic's (Claude Haiku), NanoGPT's (GPT-6 Luna) and Amazon Bedrock's (GPT-6 Luna through Amazon, not seated now).
 * A practice uses DeepInfra's and Anthropic's gates always (the settings must name both, as before) and NanoGPT's or
 * Bedrock's only when its line-up seats an AI there. For each gate it uses, the Mac needs that gate's forwarded socket
 * (relayed on the server as `<gate>.sock`, README S-4 and S-5) and root's fresh status of that gate (S-3). A gate the run
 * does not use is never asked, and its status flag is refused, so a stray flag cannot hide a missing one.
 *
 * The paid calls go through the app's own port for each gate, built as createPreviewBudgetRpcPorts builds it, on the
 * forwarded socket: the same request code, the same scope, only the socket path differs.
 */
import { lstatSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  createPreviewBudgetRpcPort,
  previewModelRow,
  previewProviderSocket,
  type PreviewBudgetPort,
  type PreviewBudgetPorts,
  type PreviewGateSettings
} from "@debateai/providers";
import { PRACTICE_ALWAYS_GATES, PRACTICE_GATE_NAMES, type PracticeGateName } from "./practice-gate-observer.js";
import { PracticeRefusal, type PracticeSockets } from "./practice-settings.js";

/** The environment key that names each gate's forwarded socket on the Mac. */
export const PRACTICE_SOCKET_ENV_KEYS: Readonly<Record<PracticeGateName, string>> = Object.freeze({
  deepinfra: "PRACTICE_DEEPINFRA_SOCKET", anthropic: "PRACTICE_ANTHROPIC_SOCKET",
  nanogpt: "PRACTICE_NANOGPT_SOCKET", bedrock: "PRACTICE_BEDROCK_SOCKET"
});

/** The flag that names root's fresh `status` of each gate (README S-3). */
export const PRACTICE_GATE_STATUS_FLAGS: Readonly<Record<PracticeGateName, string>> = Object.freeze({
  deepinfra: "--gate-status-deepinfra", anthropic: "--gate-status-anthropic",
  nanogpt: "--gate-status-nanogpt", bedrock: "--gate-status-bedrock"
});

/** The status flags of the gates a practice uses only when its line-up seats an AI there. */
export const PRACTICE_OPTIONAL_GATE_STATUS_FLAGS: readonly string[] = Object.freeze(
  PRACTICE_GATE_NAMES.filter((gate) => !PRACTICE_ALWAYS_GATES.includes(gate)).map((gate) => PRACTICE_GATE_STATUS_FLAGS[gate]));

/** The gate a reviewed model's calls go through (its row's provider), or undefined for a model the preview never calls. */
export function practiceGateOfModel(model: string): PracticeGateName | undefined {
  return previewModelRow(model)?.provider;
}

/**
 * The model gates a run uses, in PRACTICE_GATE_NAMES order: DeepInfra and Anthropic always, and the gate of every
 * model in `models` (the run's line-up, or the models a formats run asks). `optionalModels` are models the run may call
 * only where the settings name their gate (a Plus debate's web readers): their gate is added only when `gateSettings`
 * names its socket. A model of `models` whose gate the settings do not name is refused before anything is read.
 */
export function practiceRunGates(gateSettings: PreviewGateSettings, models: readonly string[],
  optionalModels: readonly string[] = []): readonly PracticeGateName[] {
  const used = new Set<PracticeGateName>(PRACTICE_ALWAYS_GATES);
  for (const model of models) {
    const gate = practiceGateOfModel(model);
    if (gate === undefined) throw new PracticeRefusal("PRACTICE_MODEL_NOT_REVIEWED", model);
    if (previewProviderSocket(gateSettings, gate) === undefined) {
      throw new PracticeRefusal("PRACTICE_GATE_NOT_IN_SETTINGS", `${gate}: the settings name no socket for the gate of ${model}`);
    }
    used.add(gate);
  }
  for (const model of optionalModels) {
    const gate = practiceGateOfModel(model);
    if (gate !== undefined && previewProviderSocket(gateSettings, gate) !== undefined) used.add(gate);
  }
  return Object.freeze(PRACTICE_GATE_NAMES.filter((gate) => used.has(gate)));
}

/**
 * The forwarded socket of every gate the run uses beyond DeepInfra and Anthropic (whose sockets `sockets` already
 * holds), checked as those two are: given, absolute, a socket on this computer, and none of the others (the search
 * gate's included). A missing one is refused naming its key and the gate, before anything is sent.
 */
export function practiceRunSockets(env: Readonly<Record<string, string | undefined>>, gates: readonly PracticeGateName[],
  sockets: PracticeSockets, searchSocket: string | null,
  isSocket: (path: string) => boolean = (path) => {
    try { return lstatSync(path).isSocket(); } catch { return false; }
  }): PracticeSockets {
  const all: Record<string, string> = { deepinfra: sockets.deepinfra, anthropic: sockets.anthropic };
  for (const gate of gates) {
    if (PRACTICE_ALWAYS_GATES.includes(gate)) continue;
    const key = PRACTICE_SOCKET_ENV_KEYS[gate];
    const path = env[key];
    const why = `${key} (this run seats an AI on the ${gate} gate: forward the relay's ${gate}.sock, README S-5)`;
    if (path === undefined || path.trim() === "") throw new PracticeRefusal("PRACTICE_SOCKET_MISSING", why);
    if (!isAbsolute(path)) throw new PracticeRefusal("PRACTICE_SOCKET_NOT_ABSOLUTE", key);
    if (!isSocket(path)) throw new PracticeRefusal("PRACTICE_SOCKET_NOT_FOUND", key);
    all[gate] = path;
  }
  const paths = [...Object.values(all), ...(searchSocket === null ? [] : [searchSocket])];
  if (new Set(paths).size !== paths.length) throw new PracticeRefusal("PRACTICE_SOCKETS_SAME");
  return Object.freeze(all) as PracticeSockets;
}

/** The model gates `sockets` holds a forwarded socket for, in PRACTICE_GATE_NAMES order. */
export function practiceSocketGates(sockets: PracticeSockets): readonly PracticeGateName[] {
  return PRACTICE_GATE_NAMES.filter((gate) => typeof sockets[gate] === "string");
}

/**
 * The paid-call port of every gate the run uses (and the search gate's, for a debate that searches): the app's own port,
 * built exactly as createPreviewBudgetRpcPorts builds each gate's (createPreviewBudgetRpcPort over the settings' gate
 * part, which gives the scope), on that gate's forwarded socket instead of the server's path; its read-only /remaining is
 * the same forwarded socket's (the port's default). `watch` wraps each model gate's port (the practice's observer); the
 * search gate's port is left as it is, as before. Built in PRACTICE_GATE_NAMES order, then the search gate's.
 */
export function practiceBudgetPorts(gateSettings: PreviewGateSettings, sockets: PracticeSockets, searchSocket: string | null,
  watch: (gate: PracticeGateName, port: PreviewBudgetPort) => PreviewBudgetPort): PreviewBudgetPorts {
  const ports: Partial<Record<PracticeGateName | "perplexity", PreviewBudgetPort>> = {};
  for (const gate of practiceSocketGates(sockets)) ports[gate] = watch(gate, createPreviewBudgetRpcPort(gateSettings, sockets[gate]!));
  if (searchSocket !== null) ports.perplexity = createPreviewBudgetRpcPort(gateSettings, searchSocket);
  return Object.freeze(ports);
}
