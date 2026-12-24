import type { AskParent, AskRequest } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import {
  ENGINE_ROW_REQUIRED, engineSettingsOf, webOriginOfPaths, webSitesOf, type EngineSettings, type EngineVersionPolicy, type LengthGuidance, type LengthGuidancePolicy,
  type WebOrigin, type WebSites
} from "@debateai/register";

/**
 * Engine redesign (spec 2026-10-15 §3.2; INTERFACE §1.4): engine 2's settings for one admitted panel, frozen on the
 * receipt by the composition. `makers` is the number of distinct makers on the admitted panel (the comparing judges are
 * capped by it); `mapOpening` is true when the shape is in force and resolved for this panel, so the map opens the debate
 * (the answer check is then a site). Without the row in force the ask is refused (ENGINE_ROW_REQUIRED: the older grading
 * is retired), and engine 2 reads its word targets from the length numbers, so without them it is refused too
 * (ENGINE_REQUIRES_LENGTH_POLICY). The version's loader refuses both first; these are belts for a direct caller.
 */
export function engineForAsk(input: Readonly<{
  policy: EngineVersionPolicy | undefined;
  length: LengthGuidance | null;
  makers: number;
  mapOpening: boolean;
}>): EngineSettings {
  if (input.policy === undefined) {
    throw new TypedDomainError(ENGINE_ROW_REQUIRED, "No engineVersionPolicy row is in force for this ask");
  }
  if (input.length === null) {
    throw new TypedDomainError("ENGINE_REQUIRES_LENGTH_POLICY", "Engine 2 is in force without length guidance for this ask");
  }
  return engineSettingsOf(input.policy, { makers: input.makers, mapOpening: input.mapOpening });
}

/**
 * THE WEB PART ON THE RECEIPT (plan W2-2, wired for R22): what a debate may do on the web, frozen with its ceiling, so the run's
 * attempt ceiling counts the web calls (they are in `countRunModelAttempts`) and the test site's gate check sees them. Only where the
 * web step can search: a debate whose map opens it, on a paid plan, on a site with the search gate. A dig with picks counts each
 * chosen path (its own mode); any other ask counts its answers, Thorough from depth 2 (the runner's `webModeOfDepth`).
 * V4 start step, Task 34 (spec 2026-11-03 §4.3, §4.4): a path debate (shape receipt v2) searches only on a paid plan, on a site
 * with the search gate; it has a pack per chosen path (PATHS, receipt v2), in a dig's own mode from a dig's origin (any ask with a
 * parent), else Thorough from depth 2 from a debate's start. Every debate is admitted with the engine row in force (the loader and
 * `engineForAsk` refuse an ask without it), so the engine is not asked here.
 */
export function webSitesForAsk(input: Readonly<{
  searchGate: boolean;
  shape: Readonly<{ plan: string; answers: number }> | null;
  /**
   * V4 start step, Task 34: a path debate's plan and chosen paths (receipt v2), else null (then `shape` decides, as today). `pathsSource`:
   * where its paths come from, which decides a public dig's origin (`webOriginOfPaths`); absent, a dig is priced as a dig.
   */
  shapeV2: Readonly<{ plan: string; paths: number; pathsSource?: "MENU" | "RUN_BUILT" | "DIG_PICKS" }> | null;
  depth: number;
  /** The dig's mode and picks; `public`: a dig named by a public page (`digParentOfAsk`). Undefined: a new question. */
  parent: (Pick<AskParent, "mode" | "picks"> & Readonly<{ public?: true }>) | undefined;
  /**
   * Task 28b (the end game, stage 2): the run's paths read their own examples (true only), for its price; the caller decides it. Only a path
   * debate's web part can say so, and no receipt holds it, so the receipt's own web part is asked without it.
   */
  ownExamples?: true;
}>): WebSites | null {
  if (input.shapeV2 !== null) {
    if (!input.searchGate || input.shapeV2.plan === "free") return null;
    const parent = input.parent;
    const depth = parent !== undefined ? (parent.mode === "thorough" ? "THOROUGH" : "QUICK") : input.depth >= 2 ? "THOROUGH" : "QUICK";
    return webSitesOf({ kind: "PATHS", depth, paths: input.shapeV2.paths, origin: pathsWebOriginOfAsk(parent, input.shapeV2.pathsSource),
      ...(input.ownExamples === true ? { ownExamples: true as const } : {}) });
  }
  if (!input.searchGate || input.shape === null || input.shape.plan === "free") return null;
  const digPicks = input.parent?.picks?.length ?? 0;
  if (digPicks > 0) return webSitesOf({ kind: "DIG", depth: input.parent?.mode === "thorough" ? "THOROUGH" : "QUICK", digPicks });
  return webSitesOf({ kind: "START", depth: input.depth >= 2 ? "THOROUGH" : "QUICK", paths: input.shape.answers });
}

/**
 * The origin a path debate's web part is priced with. A new question: a start. A dig named by a public page: the origin the runner really
 * searches its paths with (`webOriginOfPaths`, the one rule both read), so its price and its searches always match. A private dig: a
 * dig, as before. (A private dig that names no pick is still priced as a dig while the runner searches it as a start: kept as it is until
 * the owner decides how a dig without picks searches.)
 */
export function pathsWebOriginOfAsk(parent: Readonly<{ public?: true }> | undefined, pathsSource: "MENU" | "RUN_BUILT" | "DIG_PICKS" | undefined): WebOrigin {
  if (parent === undefined) return "START";
  return parent.public === true && pathsSource !== undefined ? webOriginOfPaths(pathsSource) : "DIG";
}

/**
 * The mode and picks of the debate an ask digs, as `webSitesForAsk` prices them: a dig on a public debate's `public_parent` (the one the
 * asks route admits whenever it is sent, publicParentOf), else a private dig's `parent`; undefined for a new question.
 */
export function digParentOfAsk(ask: Pick<AskRequest, "parent" | "public_parent">): (Pick<AskParent, "mode" | "picks"> & Readonly<{ public?: true }>) | undefined {
  const parent = ask.public_parent ?? ask.parent;
  return parent === undefined ? undefined : { mode: parent.mode, ...(parent.picks === undefined ? {} : { picks: parent.picks }),
    ...(ask.public_parent !== undefined ? { public: true as const } : {}) };
}

/**
 * The API loader's rule (INTERFACE §1.5 row 1), run by apps/api/src/admission-settings.ts after the engine row is found in force
 * (`engineRowInForce`): the engine row needs the length row, else the version is refused.
 */
export function assertEngineHasLengthPolicy(lengthPolicy: LengthGuidancePolicy | null): void {
  if (lengthPolicy === null) {
    throw new TypedDomainError("ENGINE_REQUIRES_LENGTH_POLICY",
      "The register's engineVersionPolicy row is in force without a lengthGuidancePolicy row");
  }
}
