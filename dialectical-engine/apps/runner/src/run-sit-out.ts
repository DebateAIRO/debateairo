import { TypedDomainError } from "@debateai/kernel";
import {
  ProviderCallFailedError,
  providerCallEndedVendorRefusedUnbilled,
  providerCallGateUnavailable,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";

/**
 * Run resilience (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md, fix (d); orchestrator
 * rulings R-a and R-b) — A BUSY MEMBER SITS OUT THE REST OF THE RUN.
 *
 * On 2026-10-11 (run b53b9a9e) a busy GLM was asked again and again: every panel seat, its own root, a ten-minute
 * hold, a final retry, and then the serve fallback, each refusal one more unbilled release of the DeepInfra gate,
 * until the gate halted and the run died. Asking a model the gate has just proved busy only spends the gate's
 * patience. So, on the preview only, ONE call that ends in the VENDOR's gate-proven unbilled refusal (the call and its
 * one 60-second resend, `withPreviewProviderCallPolicy`) makes that MODEL sit out for the rest of the run, on every
 * ref that serves it (R-a). Review amendment R-d (orchestrator, 2026-10-12): the gate's OWN unbilled refusals — its
 * slots were full (CONCURRENCY_LIMIT_REACHED), or the vendor was never reached (PROVIDER_NOT_REACHED) — say nothing
 * about the model: they never make it sit out, and the cooldown keeps its hold and final retry for them. A gate
 * that answers it is unavailable (fix (c), PROVIDER_GATE_UNAVAILABLE) makes every
 * member behind that gate sit out. A reply that named another model than the seat's (the gateway's
 * PROVIDER_MODEL_IDENTITY_CHANGED: a gate that routed the request elsewhere) makes that MODEL sit out on every ref that
 * serves it, as a busy model does: every later call of it would pay for the wrong model's reply and then for the backup's,
 * so the backup is asked directly, and the team is alarmed once (the gateway's alarm on the one call that met it). A
 * member that sits out is never asked again: its gateway refuses before anything is sent and no ledger row is written
 * (`MAKER_SAT_OUT`).
 *
 * The book is built once per claim, beside the run's other per-run gateways (`bodyGatewayFor`), and lives in memory
 * only: a re-claimed pass starts with every member back in. It never decides WHAT the run does about a member that
 * sits out — the roots, panels, reviews, expansion and serve read `sitsOut` and keep their own disclosures (R-b).
 *
 * Hosted and local never build one (the runner's `runResilience` setting is the preview's alone), so their calls
 * are byte for byte today's.
 */

/** The code a member that sits out is refused with, as the CAUSE of a `ProviderCallFailedError` (see below). */
export const MAKER_SAT_OUT = "MAKER_SAT_OUT" as const;

/** The gateway's code for a reply that named another model than the seat's, the cause of the vendor failure it ends as. */
const PROVIDER_MODEL_IDENTITY_CHANGED = "PROVIDER_MODEL_IDENTITY_CHANGED" as const;

/** Why a member sits out, as the answer's disclosure names it (`RUN_PANEL_REVISED:<ref>=<reason>`). */
export type RunSitOutReason = "PROVIDER_BUSY" | "PROVIDER_GATE_UNAVAILABLE" | typeof PROVIDER_MODEL_IDENTITY_CHANGED;

/** Whether a call ended because the reply named another model than the seat's (never used; the seat's backup is asked). */
function otherModelAnswered(error: ProviderCallFailedError): boolean {
  return error.cause instanceof TypedDomainError && error.cause.code === PROVIDER_MODEL_IDENTITY_CHANGED;
}

/**
 * The preview's facts the book needs about a provider ref, handed in by the composition root (main.ts builds them
 * from the reviewed rows, `previewRunResilience`): the gate its calls go through and the model it serves. Either may
 * be undefined for a ref the composition does not know; such a ref only ever sits out by its own ref.
 */
export interface RunResilienceSettings {
  readonly gateOf: (providerRef: string) => string | undefined;
  readonly modelOf: (providerRef: string) => string | undefined;
}

/** What the serve fallback reads of the book (`callServeRoleWithFallback`, `servePhaseFallbackOrder`). */
export interface RunSitOutView {
  sitsOut(providerRef: string): boolean;
  gateOf(providerRef: string): string | undefined;
}

export interface RunSitOutBook extends RunSitOutView {
  /**
   * True for a failure after which the runner's ten-minute cooldown hold, and its final retry, would only ask a
   * member that now sits out (R-a): the failure is of a kind that makes a member sit out (a call that ended in the
   * vendor's gate-proven unbilled refusal, a gate that is unavailable, or the refusal of a member already sitting
   * out) AND it came through this book's own gateway for a member that does sit out now (finding 4, 2026-10-12: a
   * busy failure from a gateway the book never wrapped keeps the hold). Read by `withCooldownRetry`'s `haltsAtOnce`
   * on the preview only.
   */
  haltsAtOnce(error: unknown): boolean;
  /** Why `providerRef` sits out, or null while it may still be asked. */
  reasonOf(providerRef: string): RunSitOutReason | null;
  /**
   * The member's gateway for this run: refused before anything is sent once the member sits out, and watched for
   * the two failures that make members sit out. Every other outcome passes through untouched.
   */
  gateway(providerRef: string, provider: ProviderGateway): ProviderGateway;
}

interface SitOutMark {
  readonly reason: RunSitOutReason;
  /** The ledger row of the failure that made the member sit out: what a halt on its behalf cites. */
  readonly ledgerEntryRef: string;
  /** Marks are compared by when they were made, so a member's reason is the first that applied to it. */
  readonly order: number;
}

/** The kinds of failure that make a member sit out (or show it already does): the type half of `haltsAtOnce`. */
function sitOutFailureKind(error: unknown): boolean {
  if (!(error instanceof ProviderCallFailedError)) return false;
  if (providerCallEndedVendorRefusedUnbilled(error) || providerCallGateUnavailable(error) || otherModelAnswered(error)) return true;
  return error.cause instanceof TypedDomainError && error.cause.code === MAKER_SAT_OUT;
}

/**
 * The answer's disclosure of the members that sat out (R-b: merged into the existing CRITIQUE-UNAVAILABLE record,
 * beside CLAIM_PANEL_REVISED), or null when none did. Codes only, in the order `providerRefs` lists them.
 */
export function runPanelRevisedReason(book: RunSitOutBook | null, providerRefs: readonly string[]): string | null {
  if (book === null) return null;
  const entries = [...new Set(providerRefs)].flatMap((providerRef) => {
    const reason = book.reasonOf(providerRef);
    return reason === null ? [] : [`${providerRef}=${reason}`];
  });
  return entries.length === 0 ? null : `RUN_PANEL_REVISED:${entries.join(",")}`;
}

/**
 * The reason of the answer's record of the AIs that were not there to its end, in codes; null when all were. One that never took part
 * (`CLAIM_PANEL_REVISED`, a gate that could not be reached at the start) is told apart from one that stopped answering
 * (`RUN_PANEL_REVISED`): an AI that is away now but answered in an earlier copy of the debate (`tookPart`) is of the second kind, since what
 * it wrote is in the debate. `satOut`: `runPanelRevisedReason`'s own list.
 */
export function panelNotWholeReason(absent: readonly Readonly<{ providerRef: string; failureCode: string }>[], tookPart: (providerRef: string) => boolean,
  satOut: string | null): string | null {
  const named = (kept: boolean): readonly string[] => absent.filter((one) => tookPart(one.providerRef) === kept)
    .map((one) => `${one.providerRef}=${one.failureCode}`);
  const [neverThere, stopped] = [named(false), named(true)];
  const parts = [
    ...(neverThere.length === 0 ? [] : [`CLAIM_PANEL_REVISED:${neverThere.join(",")}`]),
    ...(stopped.length === 0 ? (satOut === null ? [] : [satOut]) : [[satOut ?? "RUN_PANEL_REVISED:", ...stopped].join(satOut === null ? "" : ",")])
  ];
  return parts.length === 0 ? null : parts.join("|");
}

export function createRunSitOutBook(settings: RunResilienceSettings): RunSitOutBook {
  const modelMarks = new Map<string, SitOutMark>();
  const closedGates = new Map<string, SitOutMark>();
  // Finding 4: the failures this book's gateways raised or passed on for a member that sits out because of them (or
  // already did) — the only ones `haltsAtOnce` may halt at once.
  const satOutFailures = new WeakSet<object>();
  let marks = 0;
  // A ref whose model the composition does not know is its own model: it sits out alone.
  const modelKey = (providerRef: string): string => settings.modelOf(providerRef) ?? `ref:${providerRef}`;
  const markOf = (providerRef: string): SitOutMark | undefined => {
    const gate = settings.gateOf(providerRef);
    const candidates = [modelMarks.get(modelKey(providerRef)), gate === undefined ? undefined : closedGates.get(gate)]
      .filter((mark): mark is SitOutMark => mark !== undefined);
    return candidates.sort((left, right) => left.order - right.order)[0];
  };
  /** The three failures that make members sit out; anything else leaves the book as it was. */
  const note = (providerRef: string, error: unknown): void => {
    // Only a failure the gateway recorded can be cited by a halt made on the member's behalf later.
    if (!(error instanceof ProviderCallFailedError)) return;
    if (providerCallGateUnavailable(error)) {
      const gate = settings.gateOf(providerRef);
      if (gate !== undefined && !closedGates.has(gate)) {
        closedGates.set(gate, Object.freeze({ reason: "PROVIDER_GATE_UNAVAILABLE", ledgerEntryRef: error.lastLedgerEntryRef, order: marks++ }));
      }
      // A gate this composition cannot name still loses this member.
      if (gate === undefined && !modelMarks.has(modelKey(providerRef))) {
        modelMarks.set(modelKey(providerRef), Object.freeze({ reason: "PROVIDER_GATE_UNAVAILABLE", ledgerEntryRef: error.lastLedgerEntryRef, order: marks++ }));
      }
      return;
    }
    // Another model answered for this one: the model sits out on every ref that serves it, the backup asked directly from now on.
    if (otherModelAnswered(error)) {
      if (!modelMarks.has(modelKey(providerRef))) {
        modelMarks.set(modelKey(providerRef), Object.freeze({ reason: PROVIDER_MODEL_IDENTITY_CHANGED, ledgerEntryRef: error.lastLedgerEntryRef, order: marks++ }));
      }
      return;
    }
    // R-d: only the vendor's unbilled refusal says the model is busy; the gate's own unbilled refusals leave the book.
    if (providerCallEndedVendorRefusedUnbilled(error) && !modelMarks.has(modelKey(providerRef))) {
      modelMarks.set(modelKey(providerRef), Object.freeze({ reason: "PROVIDER_BUSY", ledgerEntryRef: error.lastLedgerEntryRef, order: marks++ }));
    }
  };
  const book: RunSitOutBook = Object.freeze({
    sitsOut: (providerRef: string) => markOf(providerRef) !== undefined,
    gateOf: (providerRef: string) => settings.gateOf(providerRef),
    reasonOf: (providerRef: string) => markOf(providerRef)?.reason ?? null,
    haltsAtOnce: (error: unknown) => sitOutFailureKind(error) && satOutFailures.has(error as object),
    gateway: (providerRef: string, provider: ProviderGateway): ProviderGateway => Object.freeze({
      call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const mark = markOf(providerRef);
        if (mark !== undefined) {
          // Typed as the transport failure every caller already handles (a panel seat left out, a cooldown that
          // halts, a serve role that moves on), with the reason as its cause; zero attempts were made, and the halt
          // record cites the row that made the member sit out.
          const refusal = new ProviderCallFailedError(
            new TypedDomainError(MAKER_SAT_OUT, `${providerRef} sits out the rest of this run (${mark.reason})`),
            0,
            "FAILED",
            mark.ledgerEntryRef
          );
          satOutFailures.add(refusal);
          throw refusal;
        }
        try {
          return await provider.call(request);
        } catch (error) {
          note(providerRef, error);
          if (error instanceof ProviderCallFailedError && markOf(providerRef) !== undefined) satOutFailures.add(error);
          throw error;
        }
      }
    })
  });
  return book;
}

/**
 * Finding 3 (review, 2026-10-12): may a review that has no reviewer of another maker left end the arguing as
 * MEMBERS_SAT_OUT? Only on the preview (a book), only when every remaining candidate is the author's own maker (none
 * at all included), and only when at least one member of the REVIEWER seats actually sits out. A review that never
 * had a reviewer of another maker keeps today's DIFFERENT_MAKER_REVIEWER_UNAVAILABLE, book or not.
 */
export function reviewEndsForMembersSatOut(input: Readonly<{
  book: RunSitOutView | null;
  /** Every member of the run's reviewer seats, whether or not it may still be asked. */
  reviewerRefs: readonly string[];
  /** The makers the reviewer choice could still call for this node. */
  candidateMakers: readonly string[];
  authorMaker: string;
}>): boolean {
  const book = input.book;
  return book !== null
    && input.reviewerRefs.some((providerRef) => book.sitsOut(providerRef))
    && input.candidateMakers.every((maker) => maker === input.authorMaker);
}
