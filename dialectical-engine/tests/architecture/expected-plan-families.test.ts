/**
 * The first figure's plan has one source of truth to answer to (packages/budget/src/expected-estimate.ts `plannedCallsOfPathDebate`):
 * every family of call the runner makes and every kind of call the gates' estimate enumerates is either counted by the plan or listed
 * as left out with its reason (`EXPECTED_PLAN_FAMILIES`, `EXPECTED_GATE_CALLS`). A new call site in the runner, the map or the story, a
 * new step code of the cost read-out, or a new kind of call in the gates' estimate turns this red until it is counted or its reason is
 * written down, so nothing is silently left out of what a person is shown before Start.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  COST_STEP_WORDS, EXPECTED_GATE_CALLS, EXPECTED_PLAN_FAMILIES, TYPICAL_RUN_SPEND_SOURCES, callSiteFamily, plannedCallsOfPathDebate,
  webCallTokens, type PlannedDebate
} from "@debateai/budget";
import { webSitesOf, type DebateShapeV2Input } from "@debateai/register";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** Where the runner's call sites are written: the runner, the map, the kernel's engine and the story. */
const CALL_SITE_SOURCES = ["apps/runner/src", "packages/map/src", "packages/kernel/src", "packages/story/src"];
const CALL_SITE_LITERAL = /["'`]((?:JUDGE|PANEL|MAP|WEB|WEB_RESEARCHED|PATH_OUTCOME|COMPOSER|POST_COMPOSE_R9|STORY|VERDICT|STOPPING|PATH_REWRITE|PATH_CLIMB|ANSWER_UPDATE|REPAIR|CONTRIBUTION_CHECK|INVESTIGATION_REPORT|PUBLIC_REPORT)(?::[A-Za-z][A-Za-z0-9_-]*)+)/gu;

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(join(ROOT, directory), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (/\.ts$/u.test(entry.name) && !/\.test\.ts$/u.test(entry.name)) files.push(path);
  }
  return files;
}

/** Every family the runner names: the cost read-out's step codes and the call sites written in the runner's sources. */
async function runnerFamilies(): Promise<ReadonlySet<string>> {
  const families = new Set(Object.keys(COST_STEP_WORDS));
  for (const directory of CALL_SITE_SOURCES) {
    for (const file of await sourceFiles(directory)) {
      for (const match of (await readFile(join(ROOT, file), "utf8")).matchAll(CALL_SITE_LITERAL)) families.add(callSiteFamily(match[1]!));
    }
  }
  return families;
}

/** The gates' kinds of call: the members of apps/api/src/preview-budget-estimate.ts `PreviewCallType`. */
async function gateCallTypes(): Promise<readonly string[]> {
  const source = await readFile(join(ROOT, "apps/api/src/preview-budget-estimate.ts"), "utf8");
  const union = /export type PreviewCallType = ([^;]+);/u.exec(source)?.[1];
  expect(union, "PreviewCallType").toBeDefined();
  return [...union!.matchAll(/"([A-Z_]+)"/gu)].map((match) => match[1]!);
}

const COUNTED = new Set(Object.values(EXPECTED_PLAN_FAMILIES).flatMap((treatment) => "counted" in treatment ? [treatment.counted] : []));

function shape(paths: number, pathsSource: DebateShapeV2Input["pathsSource"], plan: DebateShapeV2Input["plan"] = "plus"): DebateShapeV2Input {
  return Object.freeze({ plan, depthMode: "adaptive", scrutiny: "deep", answerLength: "standard", paths, pathsSource,
    runListWriters: pathsSource === "RUN_BUILT" ? 3 : 0, graders: 2, pointsPerPath: 2, deeperTopPoints: 1, gapRounds: pathsSource === "MENU" ? 1 : 0,
    closeCallExtraGraders: 1, scrutinyRoundsPerPoint: 1, scrutinyPointsPerDebate: 2, scrutinyLeverageMin: 0.5, scrutinyWeakBelow: 0.5,
    answerWords: 300, writerBound: 4_096, mapMergeBound: 4_096 }) as DebateShapeV2Input;
}

describe("the first figure's plan answers to the runner and the gates", () => {
  it("every family the runner makes is counted by the plan or left out with a reason", async () => {
    const families = await runnerFamilies();
    const unknown = [...families].filter((family) => !Object.hasOwn(EXPECTED_PLAN_FAMILIES, family)).sort();
    expect(unknown).toEqual([]);
    for (const [family, treatment] of Object.entries(EXPECTED_PLAN_FAMILIES)) {
      if ("leftOut" in treatment) expect(treatment.leftOut.length, family).toBeGreaterThan(20);
    }
    // The list names only families the runner names, so a family that goes away leaves it too.
    expect(Object.keys(EXPECTED_PLAN_FAMILIES).filter((family) => !families.has(family)).sort()).toEqual([]);
  });

  it("every kind of call the gates' estimate enumerates, its web roles included, is counted under the plan's families or left out with a reason", async () => {
    const sites = webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 2, origin: "START" });
    const kinds = [...await gateCallTypes(), ...Object.keys(webCallTokens(sites))];
    expect(kinds.filter((kind) => !Object.hasOwn(EXPECTED_GATE_CALLS, kind)).sort()).toEqual([]);
    expect(Object.keys(EXPECTED_GATE_CALLS).filter((kind) => !kinds.includes(kind)).sort()).toEqual([]);
    for (const [kind, treatment] of Object.entries(EXPECTED_GATE_CALLS)) {
      if ("counted" in treatment) for (const family of treatment.counted) expect(COUNTED.has(family), `${kind}: ${family}`).toBe(true);
      else expect(treatment.leftOut.length, kind).toBeGreaterThan(20);
    }
  });

  it("every kind the plan prices is a family it counts", () => {
    const priced = new Set<string>();
    const panel = ["ai-one", "ai-two", "ai-three"];
    for (const origin of ["START", "DIG"] as const) {
      for (const pathsSource of ["MENU", "RUN_BUILT", "DIG_PICKS"] as const) {
        for (const depth of [1, 2]) {
          for (const web of [null, "QUICK", "THOROUGH"] as const) {
            for (const plan of ["plus", "free"] as const) {
              const debate: PlannedDebate = { shape: shape(3, pathsSource, plan), depth, panelModels: panel, comparingJudges: 2, investigations: 3,
                web: web === null ? null : webSitesOf({ kind: "PATHS", depth: web, paths: 3, origin }), origin, digLevel: 3 };
              for (const call of plannedCallsOfPathDebate(debate)) priced.add(call.kind);
            }
          }
        }
      }
    }
    expect([...priced].filter((kind) => !COUNTED.has(kind)).sort()).toEqual([]);
    // And every family it counts is priced by some plan: a counted family never stands for nothing.
    expect([...COUNTED].filter((kind) => !priced.has(kind)).sort()).toEqual([]);
  });

  it("step 0243 counts a run's own work by the same sources the samples and the person's own-work share count", async () => {
    const sql = await readFile(join(ROOT, "migrations/0243_run_expected_figure.sql"), "utf8");
    const lists = [...sql.matchAll(/spend_source IN \(([^)]+)\)/gu)].map((match) => match[1]!.replace(/'/gu, "").split(",").map((part) => part.trim()));
    expect(lists.length).toBeGreaterThanOrEqual(3);
    for (const list of lists) expect(list).toEqual([...TYPICAL_RUN_SPEND_SOURCES]);
  });
});
