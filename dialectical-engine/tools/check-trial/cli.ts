/**
 * THE TRIAL OF THE TWO AI CHECKS, the command (./trial.ts says what it does and why).
 *
 *   start.ts [--only=publication | --only=question] [--from=<part>:<n>-<lang> | --cases=<part>:<n>-<lang>,…] [--confirm]
 *
 * Run on the site by root's launcher, deploy/preview-lifecycle/v1/check-trial.mjs, through ./start.ts, from the new
 * release's own API folder (its working folder, so the subjects file and the cases are that release's), as the API's own
 * user, so the Anthropic gate admits it as it admits the API. It reads one JSON object on stdin, which the launcher hands it:
 *
 *   {"previewConfig": "<the api file's PREVIEW_PROVIDER_TEST_CONFIG_JSON>",
 *    "policies": {"publication": {"value": …, "source": "…"}, "question": {"value": …, "source": "…"}}}
 *
 * `previewConfig` is the line of the API's env file the gate's route needs: the gate sockets and the scope, parsed by the
 * API's own parser (parsePreviewEnvironmentConfig). `policies` are the two check deadlines' register rows at the API file's
 * REGISTER_VERSION (the other line the launcher reads), which the API reads at start-up, parsed by the register's own
 * parsers. They come on stdin because a value from an env file never goes on a command line, and the source rules keep every
 * read of the process's environment in the register loader.
 *
 * Output: the trial's lines on stdout, nothing else; a refusal before the trial is one `CHECK TRIAL: NOT STARTED: <CODE>`
 * line, which names a code and never a value. Exit codes: trial.ts's CHECK_TRIAL_EXIT.
 */
import { createPreviewRemainingRpcPort, parsePreviewEnvironmentConfig, previewProviderSocket } from "@debateai/providers";
import { publicationCheckPolicyFromValue, questionCheckPolicyFromValue } from "@debateai/register";
import { CASES, REPEATS } from "../../acceptance/question-check-personal-details-cases.js";
import { createPreviewGateFetches, type PreviewGateFetches } from "../../apps/api/src/preview-gate-fetches.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import {
  CHECK_TRIAL_EXIT, CheckTrialRefusal, parseTrialArguments, readPublicationTrialCases, runCheckTrial, selectTrialCases,
  trialJudgesThrough, type CheckTrialRun
} from "./trial.js";

/** The hand-over is a few hundred bytes; anything far larger is not the launcher's. */
const HAND_OVER_MAX_BYTES = 64 * 1024;

type PolicyRow = Readonly<{ value: unknown; source: string }>;
export type CheckTrialHandOver = Readonly<{ previewConfig: string; policies: Readonly<{ publication: PolicyRow; question: PolicyRow }> }>;

const isRow = (value: unknown): value is PolicyRow => typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).sort().join() === "source,value" && typeof (value as { source?: unknown }).source === "string";

/** The launcher's hand-over: exactly its two members, each of the shape above. */
export function parseCheckTrialHandOver(text: string): CheckTrialHandOver {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new CheckTrialRefusal("CHECK_TRIAL_HAND_OVER_INVALID"); }
  const object = typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const policies = object !== null && typeof object.policies === "object" && object.policies !== null && !Array.isArray(object.policies)
    ? object.policies as Record<string, unknown> : null;
  if (object === null || Object.keys(object).sort().join() !== "policies,previewConfig" || typeof object.previewConfig !== "string"
    || policies === null || Object.keys(policies).sort().join() !== "publication,question" || !isRow(policies.publication) || !isRow(policies.question)) {
    throw new CheckTrialRefusal("CHECK_TRIAL_HAND_OVER_INVALID");
  }
  return Object.freeze({ previewConfig: object.previewConfig, policies: Object.freeze({ publication: policies.publication, question: policies.question }) });
}

export type CheckTrialIo = Readonly<{
  /** The hand-over's text (stdin on the server). */
  readHandOver(): Promise<string>;
  write(line: string): void;
  /** The gate's guarded fetches for this gate part; the server's are the API's own (createPreviewGateFetches). */
  fetchesFor?(gate: NonNullable<ReturnType<typeof parsePreviewEnvironmentConfig>>["gate"]): PreviewGateFetches;
  /** The Anthropic gate's read-only /remaining; the server's asks that gate's socket. */
  remainingFor?(socket: string, scopeId: string): CheckTrialRun["judges"]["remaining"];
  now?: () => number;
  stopRequested?: () => boolean;
  openGateConnections?: () => number;
  sleep?: (ms: number) => Promise<void>;
}>;

/** The whole command; returns its exit code. */
export async function main(argv: readonly string[], io: CheckTrialIo): Promise<number> {
  let run: CheckTrialRun;
  try {
    const args = parseTrialArguments(argv);
    const handOver = parseCheckTrialHandOver(await io.readHandOver());
    let gate;
    try { gate = parsePreviewEnvironmentConfig(handOver.previewConfig)?.gate; } catch { gate = undefined; }
    if (gate === undefined) throw new CheckTrialRefusal("CHECK_TRIAL_GATE_PART_INVALID");
    let policies;
    try {
      policies = {
        publication: publicationCheckPolicyFromValue(handOver.policies.publication.value, handOver.policies.publication.source),
        question: questionCheckPolicyFromValue(handOver.policies.question.value, handOver.policies.question.source)
      };
    } catch { throw new CheckTrialRefusal("CHECK_TRIAL_POLICIES_INVALID"); }
    const anthropicSocket = previewProviderSocket(gate, "anthropic");
    if (anthropicSocket === undefined) throw new CheckTrialRefusal("CHECK_TRIAL_NO_ANTHROPIC_GATE");
    let subjects;
    try { subjects = readQuestionSubjects(); } catch { throw new CheckTrialRefusal("CHECK_TRIAL_SUBJECTS_UNREADABLE"); }
    const publicationCases = readPublicationTrialCases();
    selectTrialCases(args, publicationCases, CASES);
    const judges = await trialJudgesThrough({
      fetches: (io.fetchesFor ?? createPreviewGateFetches)(gate),
      anthropicSocket,
      remaining: (io.remainingFor ?? ((socket, scopeId) => createPreviewRemainingRpcPort({ budget_socket: socket, scope_id: scopeId })))(anthropicSocket, gate.scope_id),
      policies,
      subjects
    });
    run = { args, judges, publicationCases, questionCases: CASES, repeats: REPEATS, write: io.write,
      ...(io.now === undefined ? {} : { now: io.now }),
      ...(io.stopRequested === undefined ? {} : { stopRequested: io.stopRequested }),
      ...(io.openGateConnections === undefined ? {} : { openGateConnections: io.openGateConnections }),
      ...(io.sleep === undefined ? {} : { sleep: io.sleep }) };
  } catch (error) {
    io.write(`CHECK TRIAL: NOT STARTED: ${error instanceof CheckTrialRefusal ? error.code : "CHECK_TRIAL_UNEXPECTED"}; nothing was called`);
    return CHECK_TRIAL_EXIT.NOT_STARTED;
  }
  // An unexpected failure during the run is not caught: the process ends without its last line, and the launcher says how far
  // it got (the RUNNING stage line), so it is never read as an answer of the AI.
  return runCheckTrial(run);
}

/** stdin, up to the hand-over's bound. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > HAND_OVER_MAX_BYTES) throw new CheckTrialRefusal("CHECK_TRIAL_HAND_OVER_INVALID");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Unix-socket connections this process holds open (each gate call is one), less those open before the trial began. */
function gateConnectionsAbove(baseline: number): () => number {
  return () => Math.max(0, process.getActiveResourcesInfo().filter(kind => kind === "PipeWrap").length - baseline);
}

/** The command as the server runs it (./start.ts): stdin, stdout, and a person's SIGTERM or SIGINT read as "stop after this call". */
export async function runFromProcess(argv: readonly string[]): Promise<number> {
  let stop = false;
  const asked = () => { stop = true; };
  process.on("SIGTERM", asked);
  process.on("SIGINT", asked);
  const handOver = await readStdin().catch(() => "");
  const baseline = process.getActiveResourcesInfo().filter(kind => kind === "PipeWrap").length;
  return main(argv, {
    readHandOver: async () => handOver,
    write: line => { process.stdout.write(`${line}\n`); },
    stopRequested: () => stop,
    openGateConnections: gateConnectionsAbove(baseline)
  });
}
