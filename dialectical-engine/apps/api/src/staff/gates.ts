import { createHash } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { ActionBinding } from "@debateai/kernel";
import type { PostgresGateReopenRepository } from "@debateai/db";
import { createPreviewGateStateRpcPort, gateClearsItsCount, previewGateSocket, PreviewGateReopenRefusal, type PreviewGateSettings, type PreviewGateState,
  type PreviewGateStatePort } from "@debateai/providers";
import { parseCanonicalRegisterJson } from "@debateai/register";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";

/**
 * THE OWNER'S GATES over HTTP. The Team page's "Gates" tab: each spending gate this site has a socket for (a small root-owned
 * service on the server that caps what one AI vendor, or the web search, may be paid), as the gate itself answers its
 * read-only `/state`: on or stopped, since when, why, today's counts, its past halts, and whether the page may re-open it.
 * No amount of money. The gates are asked side by side, each with a short time limit; a gate that does not answer, or
 * answers anything but its own shape, is the row `{gate, reachable: false}` and never fails the page.
 *
 * Only the Owner: both routes ask TEAM_GRANT and the owner designation before a gate is asked. A re-open needs the Owner's
 * fresh touch of the staff key, made by the existing key ceremony under the action TEAM_GRANT and bound by the server to the
 * gate, the halt the page showed (its time and reason), the Owner's own account and the operation
 * (`canonicalGateReopenBinding`); the database computes the same digest again (migration 0209). In this order:
 *  1. before any key is touched, and again when the proof comes back: the gate is asked its `/state`, and a gate that is not
 *     halted, whose halt is not the one the page showed, or that would refuse a re-open now, is refused with the gate's own
 *     code; nothing is written;
 *  2. the database consumes the proof once and writes the staff audit row (GRANT, SECURITY_RESPONSE, "gate-reopen:<gate>")
 *     with its independent alert, in one transaction that commits;
 *  3. only then the gate is asked its `/reopen`, once. Its new state is the answer; its REOPEN_* refusal is a 409 with that
 *     code; no answer at all is 503 GATE_DID_NOT_ANSWER, because the gate may or may not have opened and only a new read
 *     can tell. Nothing is sent again by itself: the proof is spent, so another try needs another touch of the key.
 * The audit row records that the Owner asked; whether the gate opened is the gate's own record, shown on the tab.
 */
export type GateReopenIntent = Extract<contract.StaffActionIntent, { action: "GATE_REOPEN" }>;
export const isGateReopenIntent = (intent: { action: string }): intent is GateReopenIntent => intent.action === "GATE_REOPEN";
export class GatesHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface GatesStaffService {
  /** One port per gate this site has a socket for; a gate without a socket is not listed. */
  ports: Readonly<Partial<Record<contract.GateName, PreviewGateStatePort>>>;
  repository: Pick<PostgresGateReopenRepository, "record">;
}

/** The reference a re-open's audit row and alert carry, the same words the database writes (migration 0209). */
export const gateReopenAuditReference = (gate: contract.GateName): string => `gate-reopen:${gate}`;
/** The answer when the gate could not be asked, or its answer could not be read. */
export const GATE_DID_NOT_ANSWER = "GATE_DID_NOT_ANSWER" as const;
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const canonical = (body: unknown) => parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)));

/**
 * The proof's binding: the existing action TEAM_GRANT, the Owner's own account as its target (a gate is no account), revision 0
 * and the operation; the body names the intent, the gate and the halt. So a proof for one gate or one halt never opens another,
 * and no proof made for 0085's grant, 0186's buyers or 0188's decisions, whose bodies differ, opens this door.
 */
export function canonicalGateReopenBinding(gate: contract.GateName, haltedAt: string, reason: string, ownerUserId: string, operationId: string): ActionBinding {
  const body = { action: "TEAM_GRANT", intent: "GATE_REOPEN", target_id: ownerUserId, gate, halted_at: haltedAt, reason, expected_revision: 0, operation_id: operationId };
  return { action: "TEAM_GRANT", targetId: ownerUserId, expectedRevision: 0, operationId, bodySha256: sha(canonical(body)) };
}

/**
 * One port per gate the gate settings name a socket for, in the tab's order. Off the preview there are none. `details`: each state is asked
 * with what the gate says of its own calls, its own trial calls among them, which the tab shows.
 */
export function gateStatePortsOf(settings: PreviewGateSettings, asks: Readonly<{ details?: boolean }> = {}): Readonly<Partial<Record<contract.GateName, PreviewGateStatePort>>> {
  const ports: Partial<Record<contract.GateName, PreviewGateStatePort>> = {};
  for (const gate of contract.GATE_NAMES) {
    const socket = previewGateSocket(settings, gate);
    if (socket !== undefined) ports[gate] = createPreviewGateStateRpcPort({ budget_socket: socket, scope_id: settings.scope_id }, {}, asks);
  }
  return Object.freeze(ports);
}

/** A gate's answer in the contract's words (the gate's own snake-case names, kept). */
export function gateRowOf(gate: contract.GateName, state: PreviewGateState): contract.GateState {
  const entry = state.haltEntry;
  return {
    gate, reachable: true, state: state.state, reason: state.reason, halted_at: state.haltedAt, activated_at: state.activatedAt,
    open_until_utc: state.openUntilUtc, window_open: state.windowOpen, today: state.today, enabled_models: [...state.enabledModels],
    counts: { ...state.counts },
    halts: state.halts.map((halt) => ({ reason: halt.reason, at: halt.at, entry_id: halt.entryId })), halts_total: state.haltsTotal,
    halt_entry: entry === null ? null : { model: entry.model, entry_state: entry.entryState, entry_reason: entry.entryReason, http_status: entry.httpStatus,
      invalid_reason: entry.invalidReason, elapsed_seconds: entry.elapsedSeconds, reserved_at: entry.reservedAt },
    reopen: { offered: state.reopen.offered, allowed_now: state.reopen.allowedNow, refusal: state.reopen.refusal, used_today: state.reopen.usedToday,
      day_limit: state.reopen.dayLimit },
    reopens: state.reopens.map((reopened) => ({ at: reopened.at, reason: reopened.reason })),
    server_command: state.serverCommand,
    ...(state.trials?.waiting === true && state.trials.nextAt !== null ? { next_try_at: state.trials.nextAt } : {})
  };
}

/** A gate's answer as one row of the contract, or null when it is another gate's or does not fit (the socket points elsewhere). */
function checkedRow(gate: contract.GateName, state: PreviewGateState): contract.GateState | null {
  if (state.provider !== gate) return null;
  const row = contract.GateStateSchema.safeParse(gateRowOf(gate, state));
  return row.success ? row.data : null;
}

/** Every gate side by side, each with the port's own short limit; one that does not answer is a row that says so. */
export async function readGateRows(ports: GatesStaffService["ports"]): Promise<contract.GateRow[]> {
  const gates = contract.GATE_NAMES.filter((gate) => ports[gate] !== undefined);
  return Promise.all(gates.map(async (gate): Promise<contract.GateRow> => {
    try {
      return checkedRow(gate, await ports[gate]!.state()) ?? { gate, reachable: false };
    } catch {
      return { gate, reachable: false };
    }
  }));
}

/** Every gate's row, with the gates that switch the waiting line off (waiting-for-ais.ts `offered`): each state is asked once for both. */
export async function readGatesPage(ports: GatesStaffService["ports"]): Promise<contract.GatesPage> {
  const older = new Set<contract.GateName>();
  const gates = await readGateRows(Object.fromEntries(Object.entries(ports).map(([gate, port]) => [gate, { ...port, state: async () => {
    const state = await port.state();
    if (!gateClearsItsCount(state)) older.add(gate as contract.GateName);
    return state;
  } }])));
  // Only a gate that answered as itself: any other is a row that says it did not answer.
  const off = gates.filter((row) => row.reachable && older.has(row.gate)).map((row) => row.gate);
  return { gates, ...(off.length === 0 ? {} : { waiting_off: off }) };
}

/**
 * The binding for a re-open the Owner asks for, against the gate as it is now: a gate that is not halted, whose halt is not
 * the one the page showed, or that would refuse the re-open now, is refused with the gate's own code before any key is
 * touched (and before a proof is used). The gate decides again under its own lock when it is asked to re-open.
 */
export async function gateReopenBinding(service: GatesStaffService, authentication: StaffAuthentication, intent: GateReopenIntent): Promise<ActionBinding> {
  const port = service.ports[intent.gate];
  if (port === undefined) throw new GatesHttpError(404, "NOT_FOUND");
  let state: PreviewGateState;
  try { state = await port.state(); } catch { throw new GatesHttpError(503, GATE_DID_NOT_ANSWER); }
  if (checkedRow(intent.gate, state) === null) throw new GatesHttpError(503, GATE_DID_NOT_ANSWER);
  if (state.state !== "halted") throw new GatesHttpError(409, "REOPEN_NOT_HALTED");
  if (state.haltedAt !== intent.halted_at || state.reason !== intent.reason) throw new GatesHttpError(409, "REOPEN_HALT_CHANGED");
  if (!state.reopen.allowedNow) throw new GatesHttpError(409, state.reopen.refusal ?? "REOPEN_NOT_OFFERED");
  // The binding alone, with no key beside its five: the key ceremony refuses a binding that carries anything more.
  return canonicalGateReopenBinding(intent.gate, intent.halted_at, intent.reason, authentication.context.userId, intent.operation_id);
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new GatesHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}
const REFUSED = () => new GatesHttpError(403, "STAFF_REQUEST_REFUSED");

export function registerGateRoutes(route: Route, service: () => GatesStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication,
  actionAuthority: (request: FastifyRequest, intent: GateReopenIntent) => Promise<{ authentication: StaffAuthentication; binding: ActionBinding }>): void {
  /** The Owner and nobody else, before any gate is asked. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }
  /** Off the preview the site has no gate: main.ts hands no service and the routes answer 404. */
  const present = (): GatesStaffService => {
    const value = service();
    if (value === undefined) throw new GatesHttpError(404, "NOT_FOUND");
    return value;
  };
  route("GET", "/v1/admin/gates", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    await owner(request);
    const page = contract.GatesPageSchema.safeParse(await readGatesPage(present().ports));
    if (!page.success) throw new GatesHttpError(503, "STAFF_UNAVAILABLE");
    return page.data;
  });
  route("POST", "/v1/admin/gates/:gate/reopen", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { gate } = parsed(contract.GateParamsSchema, request.params);
    const input = parsed(contract.GateReopenRequestSchema, request.body);
    const intent: GateReopenIntent = { action: "GATE_REOPEN", gate, halted_at: input.halted_at, reason: input.reason, operation_id: input.operation_id };
    // The Owner, the team tools unlocked and the gate's current halt, all before the proof is read (actionAuthority).
    const { authentication, binding } = await actionAuthority(request, intent);
    const proof = await access().readActionProof(authentication, input.proof_handle, binding);
    if (proof === null) throw REFUSED();
    const value = present();
    const port = value.ports[gate];
    if (port === undefined) throw new GatesHttpError(404, "NOT_FOUND");
    const alertIntent = await intents().mutation({ event: "GRANT", operationId: binding.operationId,
      keyUserId: authentication.context.userId, actorStaffId: authentication.context.staffId, subjectStaffId: authentication.context.staffId,
      reason: { code: "SECURITY_RESPONSE", ticketRef: gateReopenAuditReference(gate) } });
    // The proof is used and the press is in the audit trail, committed, before the gate hears of it.
    await value.repository.record({ actor: authentication.context, proof, gate, haltedAt: input.halted_at, reason: input.reason,
      operationId: binding.operationId, alertIntent });
    let state: PreviewGateState;
    try {
      state = await port.reopen({ haltedAt: input.halted_at, reason: input.reason });
    } catch (error) {
      if (error instanceof PreviewGateReopenRefusal) throw new GatesHttpError(409, error.refusal);
      throw new GatesHttpError(503, GATE_DID_NOT_ANSWER);
    }
    const row = checkedRow(gate, state);
    if (row === null) throw new GatesHttpError(503, GATE_DID_NOT_ANSWER);
    return row;
  });
}
