import { createInterface } from "node:readline";
import type { PersonWindow } from "@debateai/budget";
import { API_DATABASE_POOLS, configureContentEncryption, createPool } from "@debateai/db";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, loadKek } from "../../packages/crypto/src/index.js";
import { waitingLineApi } from "./waitingLineApi.js";

/*
 * One release's API in a process of its own: its own connections on the API's logins, its own keys and memory, and one pass of its waker.
 * It is told everything on its first line of input (never in its arguments, which every process list shows), says READY, makes the pass at
 * the second line, says what came of it, and ends.
 */
export type WakerOrders = Readonly<{
  name: string; release: string; now: string; month: readonly (Omit<PersonWindow, "periodStart" | "resetsAt"> & Readonly<{ periodStart: string; resetsAt: string }>)[];
  urls: Readonly<{ runtime: string; system: string; contentProvision: string }>;
  secretRoot: string; kek: string; users: readonly (readonly [string, string])[];
}>;

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const say = (word: string, value: unknown = null): void => { process.stdout.write(`${word} ${JSON.stringify(value)}\n`); };

const orders = JSON.parse((await lines.next()).value as string) as WakerOrders;
const system = createPool(orders.urls.system, API_DATABASE_POOLS.system);
const runtime = createPool(orders.urls.runtime, { ...API_DATABASE_POOLS.runtime, crossAccount: system });
const legacyAskAdmission = createPool(orders.urls.runtime, { ...API_DATABASE_POOLS.legacyAskAdmission, crossAccount: system });
// Named after the process, so the test sees whose connection waits.
const roomDecision = createPool(orders.urls.system, { ...API_DATABASE_POOLS.roomDecision, name: orders.name });
const contentProvision = createPool(orders.urls.contentProvision, API_DATABASE_POOLS.contentProvision);
const serverAskAdmission = createPool(orders.urls.contentProvision, API_DATABASE_POOLS.serverAskAdmission);
const pools = [runtime, legacyAskAdmission, roomDecision, contentProvision, serverAskAdmission, system];
const users = new Map(orders.users);
const cipher = new ContentCipher(new FileRunContentKeyStore(orders.secretRoot, new FileUserDekStore(orders.secretRoot, loadKek(Buffer.from(orders.kek, "base64"))),
  async (ownerRef) => {
    const userId = users.get(ownerRef);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  }));
for (const pool of pools) configureContentEncryption(pool, cipher);
const now = new Date(orders.now);
const month = orders.month.map((window) => Object.freeze({ ...window, periodStart: new Date(window.periodStart), resetsAt: new Date(window.resetsAt) }));
const dispatched: string[] = [];
const application = waitingLineApi({ runtime, roomDecision, contentProvision, serverAskAdmission, legacyAskAdmission },
  { release: orders.release, now: () => now, month: () => month }, { dispatched });
await runtime.query("SELECT 1");
say("READY", process.pid);
await lines.next();
const tick = await application.wakeWaitingRuns();
say("DONE", { pid: process.pid, tick, dispatched });
for (const pool of pools) await pool.end();
process.exit(0);
