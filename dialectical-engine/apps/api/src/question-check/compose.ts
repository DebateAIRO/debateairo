import { askQuestionMaxBytes } from "@debateai/contract";
import { PREVIEW_GATE_SLOT_WAIT_MS, previewModelRow, type PreviewProviderName } from "@debateai/providers";
import type { DeploymentMode, QuestionCheckPolicy } from "@debateai/register";
import { hostedLanguageCheckPrice, reviewedRowCheckPrice } from "../question-language/boot.js";
import { reachableCheckBackups, type CheckBackupAi } from "../publication-check/gate-transport.js";
import { createLocalOffFlagSwitch, localOffFlagPath } from "../publication-check/judge-transport.js";
import type { SupportModelTarget } from "../support/model.js";
import type { AskQuestionCheck } from "./ask-gate.js";
import { createQuestionCheck, type QuestionCheckBackup, type QuestionCheckSpendEntry } from "./check.js";
import { questionCheckContract } from "./instruction.js";
import type { QuestionSubjects } from "./subjects.js";
import {
  createPreviewQuestionCheckBackupTransport, createPreviewQuestionCheckTransport, createQuestionCheckTransport, QUESTION_CHECK_BACKUP_AIS,
  QUESTION_CHECK_MODEL, questionCheckTarget, type QuestionCheckPort
} from "./transport.js";

export async function composeQuestionCheck(input: Readonly<{
  mode: DeploymentMode;
  apiPort: number;
  target: SupportModelTarget | undefined;
  readAuthorizationHeader(path: string): string;
  reportDiagnostic(diagnostic: Readonly<{ code: string }>): void;
  policy: QuestionCheckPolicy;
  subjects: QuestionSubjects;
  spend: {
    writerPresent(): Promise<boolean>;
    record(entry: QuestionCheckSpendEntry): Promise<void>;
  };
  dayPot: Readonly<{ ceilingMicros: number; spentMicros(day: string): Promise<number> }> | null;
  clock(): Date;
  report(line: Readonly<{ event: string; code: string }>): void;
  /**
   * Ruling L-ROUTE (question-language/boot.ts): with a preview configured (null = none) the check goes through the
   * Anthropic gate when both the guarded fetch and the gate's socket exist, and is off otherwise. It never takes the
   * support target there: the API holds no vendor key on the preview. The gate reserves, settles and caps each call in its
   * own daily pot, so the site's day pot is not asked; its book is the gate's own and is never added to the site's. Each
   * call a gate was paid for is recorded once: on the person's quota by the vendor's own counts (../check-charge.ts), or
   * as the site's own cost; one the gate refused was never paid and is not recorded. Time there is
   * the gate's too: a Start must not be refused because running debates hold the gate's slots, so the check also waits
   * out the gate's slot queue (PREVIEW_GATE_SLOT_WAIT_MS) on top of the policy's time limit.
   */
  preview: Readonly<{
    fetch: typeof fetch | undefined; anthropicSocket: string | undefined;
    /**
     * The other gates this site's API has a socket for (publication-check/gate-transport.ts checkBackupGatesOf). On the gate
     * route the check's backups (transport.ts QUESTION_CHECK_BACKUP_AIS) go through these gates only, over the same guarded
     * fetch; absent or empty, the check has no backup. The backups' money is their gates', as the first AI's is.
     */
    backupGates?: readonly PreviewProviderName[];
    /** The backups' order: the check's own (transport.ts QUESTION_CHECK_BACKUP_AIS) unless one is named; the site names none. */
    backupOrder?: readonly CheckBackupAi[];
  }> | null;
  /** False only for the operator's trial of the checks: each packet is sent once, to the first AI only (check.ts). The site leaves it out. */
  secondSend?: boolean;
}>): Promise<AskQuestionCheck> {
  const preview = input.preview;
  const target = preview === null ? questionCheckTarget(input.target) : null;
  const gateFetch = preview?.anthropicSocket === undefined ? undefined : preview.fetch;
  const deadlineMs = gateFetch === undefined ? input.policy.deadlineMs : input.policy.deadlineMs + PREVIEW_GATE_SLOT_WAIT_MS;
  const port: QuestionCheckPort | null = gateFetch !== undefined
    ? createPreviewQuestionCheckTransport({ fetch: gateFetch, deadlineMs })
    : target === null ? null : createQuestionCheckTransport(target, {
      readAuthorizationHeader: input.readAuthorizationHeader,
      reportDiagnostic: input.reportDiagnostic,
      deadlineMs: input.policy.deadlineMs
    });
  // Said once here, at boot: every ask is refused while the check is off (QUESTION_CHECK_UNAVAILABLE).
  if (port === null) input.report({ event: "api.question_check.not_configured", code: "QUESTION_CHECK_NOT_CONFIGURED" });
  const onGate = gateFetch !== undefined;
  const writerPresent = onGate || await input.spend.writerPresent().catch(() => false);
  if (!writerPresent) input.report({ event: "api.question_check.no_spend_writer", code: "QUESTION_CHECK_NOT_CONFIGURED" });

  // The size the price is chosen for: a question line's bytes at their most (bytes are at least its tokens) and the longest instruction
  // (a public dig's, judged text by text). A public dig's packet also carries its picks and the page's texts beside its line, so it can be
  // longer than this, as its one joined text could before; the price is then still the one chosen here.
  const projectedInput = askQuestionMaxBytes() + Math.max(Buffer.byteLength(questionCheckContract(input.subjects).instruction, "utf8"),
    Buffer.byteLength(questionCheckContract(input.subjects, true).instruction, "utf8"));
  let price: Readonly<{ input: number; output: number }> | null = null;
  if (port !== null) {
    try {
      price = hostedLanguageCheckPrice({ input: 0, output: 0 }, port.modelId, projectedInput);
    } catch {
      input.report({ event: "api.question_check.unpriced", code: "QUESTION_CHECK_NOT_CONFIGURED" });
    }
  }
  // The backups exist on the gate route only, and never for the operator's trial. An order the code got wrong refuses the boot
  // (reachableCheckBackups); a backup whose gate this site has no socket for is left out.
  const backups: readonly QuestionCheckBackup[] = gateFetch === undefined || input.secondSend === false ? []
    : reachableCheckBackups(QUESTION_CHECK_MODEL, preview?.backupOrder ?? QUESTION_CHECK_BACKUP_AIS, preview?.backupGates ?? [])
      .map(ai => Object.freeze({
        port: createPreviewQuestionCheckBackupTransport({ fetch: gateFetch, ai }),
        price: reviewedRowCheckPrice({ input: 0, output: 0 }, previewModelRow(ai.model)!, projectedInput)
      }));

  const switcher = createLocalOffFlagSwitch(
    port,
    { offFlagPath: input.mode === "hosted" ? null : localOffFlagPath(input.apiPort, "question-check") }
  );
  const checker = createQuestionCheck({
    subjects: input.subjects,
    port: switcher.current,
    deadlineMs,
    price: writerPresent ? price : null,
    spend: { record: input.spend.record },
    ...(onGate ? { gatesPay: true } : {}),
    dayPot: onGate ? null : input.dayPot,
    clock: input.clock,
    report: input.report,
    backups,
    ...(input.secondSend === undefined ? {} : { secondSend: input.secondSend })
  });
  return { check: checker.check };
}
