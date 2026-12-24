import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { GateName } from "@debateai/contract";
import { rightNowGateReadsOf, type RightNowGateReads } from "../../apps/api/src/right-now-writer.js";

/** What happens at a used-up gate in one minute: right_now_used_up_gate.py says what each does. */
export type UsedUpMinute = readonly ("start" | "small" | "running")[];
type Told = Readonly<{ refused_check_at: string | null; state: Record<string, unknown>; remaining: Record<string, unknown> }>;

/**
 * A used-up gate as the real gate program tells it, one minute after another from `from`. `checkAt` is when the gate refused a check in the
 * minute of that number, or null; `reads(minute)` are the site's own reads of the gate as it was in it, over a socket like the server's.
 * The program is one for every company; the story runs it with one company's AIs, and the answer names `gate` as its company.
 */
export async function usedUpGate(gate: GateName, from: Date, minutes: readonly UsedUpMinute[]) {
  const result = spawnSync("/usr/bin/python3", [resolve("tests/support/right_now_used_up_gate.py"), from.toISOString().replace("Z", "+00:00"), JSON.stringify(minutes)],
    { encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024, env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
  if (result.status !== 0) throw new Error(`The gate's story failed: ${String(result.error ?? "")} ${result.stderr.slice(-4000)}`);
  // The gate writes its own log lines first; the story is the last line.
  const told = JSON.parse(result.stdout.trim().split("\n").at(-1)!) as readonly Told[];
  let now = 0;
  const folder = mkdtempSync(join(tmpdir(), "rn-")), socket = join(folder, "gate.sock");
  const server = createServer((request, response) => {
    request.resume();
    const answer = request.url === "/state" ? { ...told[now]!.state, provider: gate } : told[now]!.remaining;
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  await new Promise<void>((done) => { server.listen(socket, done); });
  const reads = rightNowGateReadsOf({ scope_id: "scope", [gate === "deepinfra" ? "budget_socket" : `${gate}_budget_socket`]: socket } as never)[gate]!;
  return {
    checkAt: (minute: number): string | null => told[minute]!.refused_check_at,
    reads: (minute: number): NonNullable<RightNowGateReads[GateName]> => { now = minute; return reads; },
    close: async (): Promise<void> => { await new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }); rmSync(folder, { recursive: true, force: true }); }
  };
}
