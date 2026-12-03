/**
 * What a path debate is priced for on the web, and what its runner searches with, read from one rule. The price (webSitesForAsk) and
 * the runner (pathsWebPlanOf) agree on the origin for every kind of ask (a new question, a private dig, a public dig), whether its paths
 * are a dig's picks or its own, Quick or Thorough, at any depth the request names; the one disagreement kept is a private dig that names
 * no pick, priced as a dig and searched as a start, as before, until the owner decides how such a dig searches. And the runner never
 * searches more than the receipt priced: its mode and its cap come from the receipt, not from the request's depth.
 */
import { describe, expect, it } from "vitest";
import { webOriginOfPaths, webSearchCapForPaths } from "@debateai/register";
import { digParentOfAsk, pathsWebOriginOfAsk, webSitesForAsk } from "../../apps/api/src/engine-ask.js";
import { pathsWebPlanOf } from "../../apps/runner/src/web-step.js";

const PICK = { kind: "OWN_VIEW", suggestion_id: null, place: "path:b1", text: "My own view." } as const;
const PUBLIC_REF = "11111111-1111-4111-8111-111111111111";
const PARENT_RUN = "22222222-2222-4222-8222-222222222222";
type Source = "MENU" | "RUN_BUILT" | "DIG_PICKS";

const priced = (input: Readonly<{ kind: "NEW" | "PRIVATE" | "PUBLIC"; source: Source; mode: "quick" | "thorough"; depth: number; paths: number }>) => {
  const ask = input.kind === "NEW" ? {}
    : input.kind === "PRIVATE" ? { parent: { parent_run_id: PARENT_RUN, places: ["path:b1"], mode: input.mode, ...(input.source === "DIG_PICKS" ? { picks: [PICK] } : {}) } }
      : { public_parent: { public_ref: PUBLIC_REF, places: ["path:b1"], mode: input.mode, ...(input.source === "DIG_PICKS" ? { picks: [PICK] } : {}) } };
  return webSitesForAsk({ searchGate: true, shape: null, shapeV2: { plan: "plus", paths: input.paths, pathsSource: input.source }, engine: {},
    depth: input.depth, parent: digParentOfAsk(ask) })!;
};

describe("one rule for the origin a path debate searches with", () => {
  it("a dig's chosen paths search as a dig; every other set of paths as a start", () => {
    expect(webOriginOfPaths("DIG_PICKS")).toBe("DIG");
    expect(webOriginOfPaths("RUN_BUILT")).toBe("START");
    expect(webOriginOfPaths("MENU")).toBe("START");
  });

  it("the price and the runner agree on the origin, the mode and the cap for every kind of ask, its paths, its mode and any depth", () => {
    const kinds = ["NEW", "PRIVATE", "PUBLIC"] as const;
    for (const kind of kinds) {
      const sources: readonly Source[] = kind === "NEW" ? ["MENU", "RUN_BUILT"] : ["RUN_BUILT", "DIG_PICKS"];
      for (const source of sources) {
        for (const mode of ["quick", "thorough"] as const) {
          for (const depth of [1, 2]) {
            const paths = source === "RUN_BUILT" && kind !== "NEW" ? 1 : 3;
            const web = priced({ kind, source, mode, depth, paths });
            const runner = pathsWebPlanOf({ web, expansionDepth: depth, pathsSource: source, paths });
            const label = `${kind} ${source} ${mode} depth ${String(depth)}`;
            // The mode searched is the mode priced; the searches allowed are the searches priced.
            expect(runner.mode, label).toBe(web.depth === "THOROUGH" ? "thorough" : "quick");
            expect(runner.cap, label).toBe(web.searches);
            // The one disagreement kept: a private dig with no pick is priced as a dig and searched as a start, as before.
            if (kind === "PRIVATE" && source === "RUN_BUILT") {
              expect([web.origin, runner.origin], label).toEqual(["DIG", "START"]);
            } else {
              expect(runner.origin, label).toBe(web.origin);
            }
          }
        }
      }
    }
  });

  it("a public dig: with picks, priced and searched as a dig in its own mode; without, as the start the runner searches, in its own mode", () => {
    expect(priced({ kind: "PUBLIC", source: "DIG_PICKS", mode: "thorough", depth: 1, paths: 2 })).toMatchObject({ origin: "DIG", depth: "THOROUGH", resultsPerSearch: 5 });
    expect(priced({ kind: "PUBLIC", source: "DIG_PICKS", mode: "quick", depth: 2, paths: 2 })).toMatchObject({ origin: "DIG", depth: "QUICK", resultsPerSearch: 5 });
    expect(priced({ kind: "PUBLIC", source: "RUN_BUILT", mode: "thorough", depth: 1, paths: 1 })).toMatchObject({ origin: "START", depth: "THOROUGH", resultsPerSearch: 10 });
    expect(priced({ kind: "PUBLIC", source: "RUN_BUILT", mode: "quick", depth: 2, paths: 1 })).toMatchObject({ origin: "START", depth: "QUICK", resultsPerSearch: 10 });
    // A private dig, as before: a dig's origin in its own mode, whatever its paths.
    expect(pathsWebOriginOfAsk({}, "RUN_BUILT")).toBe("DIG");
    expect(pathsWebOriginOfAsk(undefined, "DIG_PICKS")).toBe("START");
  });

  it("a request whose depth names Thorough on a Quick dig is searched at Quick's cap, never past what was priced", () => {
    const web = priced({ kind: "PUBLIC", source: "DIG_PICKS", mode: "quick", depth: 2, paths: 3 });
    expect(web).toMatchObject({ depth: "QUICK", searches: webSearchCapForPaths(3, "QUICK") });
    const runner = pathsWebPlanOf({ web, expansionDepth: 2, pathsSource: "DIG_PICKS", paths: 3 });
    expect(runner).toEqual({ mode: "quick", origin: "DIG", cap: webSearchCapForPaths(3, "QUICK") });
    expect(runner.cap).toBeLessThan(webSearchCapForPaths(3, "THOROUGH"));
    // A run whose receipt has no web part (Free, no search gate) keeps the depth's mode; it searches nothing anyway.
    expect(pathsWebPlanOf({ web: null, expansionDepth: 2, pathsSource: "RUN_BUILT", paths: 1 }).mode).toBe("thorough");
  });

  it("the dig priced is the one admitted: a public parent wins, as the asks route admits it", () => {
    const both = { parent: { parent_run_id: PARENT_RUN, places: ["path:b1"], mode: "thorough" as const },
      public_parent: { public_ref: PUBLIC_REF, places: ["path:b1"], mode: "quick" as const } };
    expect(digParentOfAsk(both)).toEqual({ mode: "quick", public: true });
    expect(digParentOfAsk({ parent: both.parent })).toEqual({ mode: "thorough" });
  });
});
