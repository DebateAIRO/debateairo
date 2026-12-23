import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { InvestigationReportVersion, OtherCompanyChecked, RunTotals } from "@debateai/contract";

/**
 * THE REPORT BY EMAIL, how the API gets the PDF. The report's PDF is made only by the website's own report code
 * (apps/ui/lib/report), which the release folder carries beside the API. So the API runs the website's report worker file
 * (apps/ui/report-worker.mjs) in a worker thread of its own, one mail at a time, and the worker makes the file with
 * apps/ui/lib/report/mailReportPdf.ts: the same content, AI marking, language rule and file name as the owner's download.
 * No network call is made and no website route is opened: the API already holds the report it mails, and nothing leaves
 * this process but the finished mail. The thread is ended after each file, so its memory goes with it.
 */
export type ReportPdfInput = Readonly<{
  question: string;
  version: InvestigationReportVersion;
  free: boolean;
  questionTag: string | null;
  interfaceLocale: string;
  now: Date;
  /** The debate's and its digs' totals as they stand when the file is made; null: the file has no totals line. */
  totals?: RunTotals | null;
  /** Only AIs from one company took part in the first debate (its receipt's member): the file says so. Absent: it does not. */
  oneCompany?: true;
  /** Only beside `oneCompany`: what AIs of another company checked in it since. */
  otherCompanyChecked?: OtherCompanyChecked;
}>;
export type ReportPdf =
  | Readonly<{ kind: "PDF"; filename: string; bytes: Buffer }>
  | Readonly<{ kind: "UNSUPPORTED" }>;
export type ReportPdfMaker = (input: ReportPdfInput) => Promise<ReportPdf>;

/** Past this a file is given up and its thread ended: the download's own limit for one report. */
const REPORT_PDF_DEADLINE_MS = 120_000;

/**
 * The website's report worker, found from the working directory the way the website finds it (no machine path): the API runs
 * from the release's dialectical-engine folder, as the root test suite does. Throws REPORT_WORKER_UNRESOLVED when it is not there.
 */
export function resolveReportWorkerFile(cwd: string = process.cwd()): string {
  const candidate = resolve(cwd, "apps/ui/report-worker.mjs");
  if (!existsSync(candidate)) throw new Error("REPORT_WORKER_UNRESOLVED");
  return candidate;
}

/** The part of a worker_threads Worker this uses. */
export type ReportPdfWorker = Readonly<{
  postMessage(message: unknown): void;
  once(event: "message", listener: (message: unknown) => void): unknown;
  once(event: "error" | "exit", listener: (value: unknown) => void): unknown;
  terminate(): Promise<number>;
}>;

/**
 * The default spawn. `execArgv: []`, for the reason the website gives (lib/report/reportRenderWorker.ts): the worker must not
 * inherit this process's loader flags; the worker file loads the website folder's own tsx itself.
 */
function spawnReportPdfWorker(): ReportPdfWorker {
  return new Worker(resolveReportWorkerFile(), { execArgv: [], name: "report-mail" }) as unknown as ReportPdfWorker;
}

/** One file in a fresh worker thread, ended afterwards whatever happened. Rejects REPORT_PDF_FAILED (a thrown render, a crash, the deadline). */
export function reportPdfMaker(options: Readonly<{ spawn?: () => ReportPdfWorker; deadlineMs?: number }> = {}): ReportPdfMaker {
  const spawn = options.spawn ?? spawnReportPdfWorker;
  const deadlineMs = options.deadlineMs ?? REPORT_PDF_DEADLINE_MS;
  return async (input) => {
    const worker = spawn();
    try {
      return await new Promise<ReportPdf>((resolvePdf, rejectPdf) => {
        const fail = (): void => rejectPdf(new Error("REPORT_PDF_FAILED"));
        const timer = setTimeout(fail, deadlineMs);
        timer.unref?.();
        worker.once("error", () => { clearTimeout(timer); fail(); });
        worker.once("exit", () => { clearTimeout(timer); fail(); });
        worker.once("message", (message) => {
          clearTimeout(timer);
          const reply = message as { ok?: unknown; unsupported?: unknown; bytes?: unknown; filename?: unknown } | null;
          if (reply?.ok === true && reply.unsupported === true) resolvePdf(Object.freeze({ kind: "UNSUPPORTED" }));
          else if (reply?.ok === true && reply.bytes instanceof Uint8Array && typeof reply.filename === "string") {
            resolvePdf(Object.freeze({ kind: "PDF", filename: reply.filename,
              bytes: Buffer.from(reply.bytes.buffer, reply.bytes.byteOffset, reply.bytes.byteLength) }));
          } else fail();
        });
        worker.postMessage({ id: 0, kind: "mail-investigation", input: { ...input, now: input.now.toISOString() } });
      });
    } finally {
      await worker.terminate().catch(() => 0);
    }
  };
}
