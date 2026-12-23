import { useEffect, useState } from "react";
import { PublicRefusalReasonSchema, RUN_VISIBILITY_PUBLIC_STAGES, type ContractClient, type OwnerPublicChanges, type PublicRefusalReason } from "@debateai/contract";
import { contractClient } from "../contractClient.js";

/*
 * V4 screen review (owner picks 3 Nov 2026), public-f26 and journey-f20: a debate's public state, for the small grey
 * globe line under the breadcrumb ("Public · See its page · Copy link") and the "This will be public." line under the
 * boxes where the person types words that go on its public page.
 *
 * What the server says: GET /v1/runs/{id}/visibility answers PUBLISHED with the public page's reference, or PRIVATE.
 * PUBLISHED is certain, so "Public" shows from it. PRIVATE alone cannot tell "will be public when finished" or "being
 * checked" from "kept private because it did not pass the check" or a paid debate that simply is private, so those three
 * stages come only from the read's OPTIONAL `public_stage` field, whose values the contract names
 * (RUN_VISIBILITY_PUBLIC_STAGES). The server sends KEPT_PRIVATE to the owner of a Free debate the publication check
 * refused (migration 0189), and neither stage before the check. PRIVATE without a stage shows nothing: the page never
 * guesses Free or paid, so a paid person is never told their debate is public. No browser storage.
 */

export type PublicStage =
  | Readonly<{ kind: "WILL_BE_PUBLIC" }>
  | Readonly<{ kind: "BEING_CHECKED" }>
  | Readonly<{ kind: "PUBLIC"; publicRef: string }>
  /** `reason`: why the check kept it private, when the server says it (migration 0206); absent, the page says only that it did not pass. */
  | Readonly<{ kind: "KEPT_PRIVATE"; reason?: PublicRefusalReason }>;

/** The visibility read's optional field naming the stages before and after the check. */
export const PUBLIC_STAGE_FIELD = "public_stage";
/** Beside KEPT_PRIVATE: why the check kept it private (migration 0206). */
export const PUBLIC_STAGE_REASON_FIELD = "public_stage_reason";
const PENDING_STAGES = RUN_VISIBILITY_PUBLIC_STAGES;
const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** While the stage may still change by itself (will be public, being checked), how often it is read again. */
export const PUBLIC_STAGE_REREAD_MS = 30_000;

/** The stage a visibility read says, or null: a private debate (or a read that says nothing more). */
export function publicStageOf(read: object): PublicStage | null {
  const loose = read as Readonly<Record<string, unknown>>;
  if (loose.state === "PUBLISHED" && typeof loose.public_ref === "string" && REF.test(loose.public_ref)) {
    return Object.freeze({ kind: "PUBLIC", publicRef: loose.public_ref });
  }
  const stage = loose[PUBLIC_STAGE_FIELD];
  if (stage === "KEPT_PRIVATE") {
    // Migration 0206: why, beside KEPT_PRIVATE only; anything without the contract's shape is left out, never guessed.
    const reason = PublicRefusalReasonSchema.safeParse(loose[PUBLIC_STAGE_REASON_FIELD]);
    return Object.freeze(reason.success ? { kind: "KEPT_PRIVATE" as const, reason: reason.data } : { kind: "KEPT_PRIVATE" as const });
  }
  return (PENDING_STAGES as readonly unknown[]).includes(stage) ? Object.freeze({ kind: stage as (typeof PENDING_STAGES)[number] }) as PublicStage : null;
}

/** True while the stage still changes by itself: the page reads it again now and then. */
export function stageMayChange(stage: PublicStage | null): boolean {
  return stage !== null && (stage.kind === "WILL_BE_PUBLIC" || stage.kind === "BEING_CHECKED");
}

/** Whether what the person types into a dig of this debate goes on its public page (journey-f20: "This will be public."). */
export function typedGoesPublic(stage: PublicStage | null): boolean {
  return stage !== null && stage.kind !== "KEPT_PRIVATE";
}

export function publicPageHref(publicRef: string): string {
  return `/public/debate/${encodeURIComponent(publicRef)}`;
}

/** The run's stage; null when private, when it cannot be read, or when the read is not offered (never throws). */
export async function readPublicStage(runId: string, client: Pick<ContractClient, "readRunVisibility"> = contractClient): Promise<PublicStage | null> {
  try {
    return publicStageOf(await Promise.resolve().then(() => client.readRunVisibility(runId)));
  } catch {
    return null;
  }
}

/** Who can see a debate now, for the report's Share. UNKNOWN is never drawn as private: a person must not be told "only you" on a guess. */
export type ShareWho =
  | Readonly<{ kind: "PUBLIC"; publicRef: string }>
  /** `mayPublish`: the server offers "Make public" on it. `stage`: it will be public, or is being checked. */
  | Readonly<{ kind: "PRIVATE"; mayPublish: boolean; stage: PublicStage | null }>
  | Readonly<{ kind: "UNKNOWN" }>;

export async function readShareWho(runId: string, client: Pick<ContractClient, "readRunVisibility"> = contractClient): Promise<ShareWho> {
  try {
    const read = await Promise.resolve().then(() => client.readRunVisibility(runId));
    const stage = publicStageOf(read);
    if (stage?.kind === "PUBLIC") return { kind: "PUBLIC", publicRef: stage.publicRef };
    return read.state === "PRIVATE" ? { kind: "PRIVATE", mayPublish: read.may_publish === true, stage } : { kind: "UNKNOWN" };
  } catch {
    return { kind: "UNKNOWN" };
  }
}

/**
 * The stage of `runId` (null: none to show; undefined: its first read has not answered yet), read when the debate on screen changes
 * and when `readAgain` changes (the answer settled), then every PUBLIC_STAGE_REREAD_MS while it may still change and the page is visible.
 */
export function usePublicStage(runId: string | null, readAgain: unknown = null,
  client?: Pick<ContractClient, "readRunVisibility">): PublicStage | null | undefined {
  const [state, setState] = useState<Readonly<{ runId: string; stage: PublicStage | null }> | null>(null);
  useEffect(() => {
    if (runId === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      void readPublicStage(runId, client).then((stage) => {
        if (!active) return;
        setState((previous) => (previous !== null && previous.runId === runId && sameStage(previous.stage, stage) ? previous : { runId, stage }));
        if (stageMayChange(stage)) timer = setTimeout(again, PUBLIC_STAGE_REREAD_MS);
      });
    };
    const again = (): void => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        timer = setTimeout(again, PUBLIC_STAGE_REREAD_MS);
        return;
      }
      read();
    };
    read();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [runId, readAgain, client]);
  if (runId === null) return null;
  return state !== null && state.runId === runId ? state.stage : undefined;
}

function sameStage(a: PublicStage | null, b: PublicStage | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && (a.kind !== "PUBLIC" || (b.kind === "PUBLIC" && a.publicRef === b.publicRef))
    && (a.kind !== "KEPT_PRIVATE" || (b.kind === "KEPT_PRIVATE" && JSON.stringify(a.reason ?? null) === JSON.stringify(b.reason ?? null)));
}

/** Makes `read` of what the page of `runId` changed and draws it; `wanted` says whether that is still asked for once it answers. */
export type ReadOwnerChanges = (runId: string, read: () => Promise<OwnerPublicChanges>, wanted: () => boolean) => void;

/**
 * The owner's own map of a public debate: what its page shows that the answer does not (GET /v1/runs/{id}/public-changes: the paths digs
 * added from its cards, and whether its report is older), read when `runId` changes (null: not a public debate's first map, so nothing is
 * read) and when `readAgain` changes. The read is handed to `take`, which makes it and draws it by the page's own rules (pageRedraw.ts
 * readTimed: held while someone writes). A read that fails changes nothing.
 */
export function useOwnerPublicChanges(runId: string | null, readAgain: unknown, take: ReadOwnerChanges,
  client: Pick<ContractClient, "readOwnerPublicChanges"> = contractClient): void {
  useEffect(() => {
    if (runId === null) return;
    let active = true;
    take(runId, async () => client.readOwnerPublicChanges(runId), () => active);
    return () => {
      active = false;
    };
  }, [runId, readAgain, take, client]);
}
