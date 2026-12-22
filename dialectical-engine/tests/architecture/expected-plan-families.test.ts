/**
 * The first figure's plan has one source of truth to answer to (packages/budget/src/expected-estimate.ts `plannedCallsOfPathDebate`):
 * every family of call the runner makes and every kind of call the gates' estimate enumerates is either counted by the plan or listed
 * as left out with its reason (`EXPECTED_PLAN_FAMILIES`, `EXPECTED_GATE_CALLS`). A new call site in the runner, the api, the map, the
 * kernel or the story, a new step code of the cost read-out, or a new kind of call in the gates' estimate turns this red until it is
 * counted or its reason is written down, so nothing is silently left out of what a person is shown before Start.
 *
 * A call site is found however its key is written: whole (`"MAP:merge"`), built from a template (`JUDGE:${role}:root…`,
 * `STORY:${role}:${round}`), or from a named prefix (`${START_CALL_SITE_PREFIX}list:…`). Its literal part, up to the first `${`, names
 * its family; a family named only by its word (`JUDGE:`, `STORY:`) must be a family of the list or the word of one.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  COST_STEP_NAMES, COST_STEP_WORDS, EXPECTED_GATE_CALLS, EXPECTED_PLAN_FAMILIES, TYPICAL_RUN_SPEND_SOURCES, callSiteFamily, plannedCallsOfPathDebate,
  webCallTokens, type PlannedDebate
} from "@debateai/budget";
import { webSitesOf, type DebateShapeV2Input } from "@debateai/register";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** Where call sites are written: the runner, the api, the map, the kernel's engine and the story. */
const CALL_SITE_SOURCES = ["apps/runner/src", "apps/api/src", "packages/map/src", "packages/kernel/src", "packages/story/src"];
/** One string or template literal on a line. */
const LITERAL = /"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\n]*)`/gu;
/** A literal shaped like a key: an upper-case word, then `:` or `${`. */
const KEY_SHAPED = /^([A-Z][A-Z0-9_]*)(?::|\$\{)/u;
/** A line that speaks of a call site, where any key-shaped literal is one. */
const CALL_SITE_LINE = /call_?site|site_?key/iu;
/** A refusal's code is shaped like a key; it is no call site. */
const REFUSAL_LINE = /Error\(/u;
/** A named prefix a template may start with: `const NAME = "…"`. */
const NAMED_TEXT = /\bconst ([A-Z][A-Z0-9_]*)\s*=\s*"([^"\\\n]*)"/gu;

type SourceText = Readonly<{ path: string; text: string }>;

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

async function scannedSources(): Promise<SourceText[]> {
  const sources: SourceText[] = [];
  for (const directory of CALL_SITE_SOURCES) {
    for (const path of await sourceFiles(directory)) sources.push({ path, text: await readFile(join(ROOT, path), "utf8") });
  }
  return sources;
}

/** The word a family or key starts with. */
const headOf = (key: string): string => key.split(":")[0]!;

/**
 * The literal part of every call-site key written in `sources`, with where: a key-shaped literal whose word is a known one (a family's
 * or a step code's), or any key-shaped literal on a line that speaks of a call site (which makes its word known for every other line).
 * A template's leading named prefix is read as its text first.
 */
function callSiteKeysOf(sources: readonly SourceText[]): ReadonlyMap<string, readonly string[]> {
  const named = new Map<string, string>();
  for (const { text } of sources) for (const match of text.matchAll(NAMED_TEXT)) named.set(match[1]!, match[2]!);
  const literals: { line: string; value: string; place: string }[] = [];
  for (const { path, text } of sources) {
    text.split("\n").forEach((line, index) => {
      for (const match of line.matchAll(LITERAL)) {
        let value = match[1] ?? match[2] ?? match[3]!;
        for (let lead = /^\$\{([A-Z][A-Z0-9_]*)\}/u.exec(value); lead !== null && named.has(lead[1]!); lead = /^\$\{([A-Z][A-Z0-9_]*)\}/u.exec(value)) {
          value = named.get(lead[1]!)! + value.slice(lead[0].length);
        }
        if (KEY_SHAPED.test(value)) literals.push({ line, value, place: `${path}:${String(index + 1)}` });
      }
    });
  }
  const words = new Set([...Object.keys(EXPECTED_PLAN_FAMILIES), ...Object.keys(COST_STEP_WORDS)].map(headOf));
  for (const { line, value } of literals) if (CALL_SITE_LINE.test(line) && !REFUSAL_LINE.test(line)) words.add(headOf(value.split("${")[0]!));
  const keys = new Map<string, string[]>();
  for (const { value, place } of literals) {
    const literal = value.split("${")[0]!.replace(/:+$/u, "");
    if (!words.has(headOf(literal))) continue;
    keys.set(literal, [...keys.get(literal) ?? [], place]);
  }
  return keys;
}

/** The families of the keys in `sources` the list neither counts nor leaves out, with the first place each is written. */
function unknownFamiliesOf(sources: readonly SourceText[]): string[] {
  const listed = Object.keys(EXPECTED_PLAN_FAMILIES);
  const unknown = new Map<string, string>();
  for (const [literal, places] of callSiteKeysOf(sources)) {
    const family = callSiteFamily(literal);
    if (Object.hasOwn(EXPECTED_PLAN_FAMILIES, family)) continue;
    // A key named only by its word (`STORY:${role}`, a `startsWith("PATH_OUTCOME:")`): the word of a family on the list.
    if (!family.includes(":") && listed.some((key) => key.startsWith(`${family}:`))) continue;
    if (!unknown.has(family)) unknown.set(family, places[0]!);
  }
  return [...unknown.keys()].sort();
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
  it("every family a call site or a step code names is counted by the plan or left out with a reason", async () => {
    const sources = await scannedSources();
    expect(unknownFamiliesOf(sources)).toEqual([]);
    expect(Object.keys(COST_STEP_WORDS).filter((code) => !Object.hasOwn(EXPECTED_PLAN_FAMILIES, code)).sort()).toEqual([]);
    for (const [family, treatment] of Object.entries(EXPECTED_PLAN_FAMILIES)) {
      if ("leftOut" in treatment) expect(treatment.leftOut.length, family).toBeGreaterThan(20);
    }
    // The list names only families the sources or the step codes name, so a family that goes away leaves it too.
    const named = new Set([...Object.keys(COST_STEP_WORDS), ...[...callSiteKeysOf(sources).keys()].map(callSiteFamily)]);
    expect(Object.keys(EXPECTED_PLAN_FAMILIES).filter((family) => !named.has(family)).sort()).toEqual([]);
  });

  it("a call site of a family the list does not name is reported, however its key is written", () => {
    const fixture = [
      "const leg = { callSiteKey: `MADE_UP_STEP:${role}:r${String(round)}` };",
      "export const MADE_UP_PREFIX = \"OTHER_MADE_UP:\";",
      "const listed = { callSiteKey: `${MADE_UP_PREFIX}list:${String(listNo)}` };",
      "const review = { callSiteKey: \"JUDGE:made-up-step\" };",
      "const story = `STORY:${role}:${String(round)}`;",
      "const known = `JUDGE:review:${nodeId}`;",
      "throw new RangeError(`ENGINE_CALL_SITE_INDEX_INVALID:${String(index)}`);",
      "const code = `RUN_SETUP_FAILED:${step}`;"
    ].join("\n");
    expect(unknownFamiliesOf([{ path: "fixture.ts", text: fixture }])).toEqual(["JUDGE:made-up-step", "MADE_UP_STEP", "OTHER_MADE_UP",
      "OTHER_MADE_UP:list"]);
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
              // The end game, stage 1: a first debate where the person asked for a thing (Free: no attacker).
              for (const endGame of origin === "START" ? [null, { attackers: plan === "free" ? 0 : 2, attackerModels: panel }] : [null]) {
                // Task 8: a dig of a debate that has a result builds it again.
                for (const resultUpdate of origin === "DIG" ? [false, true] : [false]) {
                  const debate: PlannedDebate = { shape: shape(3, pathsSource, plan), depth, panelModels: panel, comparingJudges: 2, investigations: 3,
                    web: web === null ? null : webSitesOf({ kind: "PATHS", depth: web, paths: 3, origin }), origin, digLevel: 3,
                    ...(endGame === null ? {} : { endGame }), ...(resultUpdate ? { resultUpdate: true as const } : {}) };
                  for (const call of plannedCallsOfPathDebate(debate)) priced.add(call.kind);
                }
              }
            }
          }
        }
      }
    }
    expect([...priced].filter((kind) => !COUNTED.has(kind)).sort()).toEqual([]);
    // And every family it counts is priced by some plan: a counted family never stands for nothing.
    expect([...COUNTED].filter((kind) => !priced.has(kind)).sort()).toEqual([]);
  });

  // The end game, stage 1 (Task 6): the calls the old result step still writes keep their words in the read-out (a stored debate has
  // them) but no plan counts them; an attacker's call is counted, under the gates' own kind for it.
  it("every RESULT: family keeps its words and its name in the read-out, and is left out of the plan; an attack is counted, and the gates name it", () => {
    for (const family of ["RESULT:BUILD", "RESULT:TEST", "RESULT:REPAIR"] as const) {
      expect(COST_STEP_WORDS[family], family).toEqual(expect.any(String));
      expect(COST_STEP_NAMES[family], family).toEqual(expect.any(String));
      expect(EXPECTED_PLAN_FAMILIES[family], family).toHaveProperty("leftOut");
    }
    expect(EXPECTED_PLAN_FAMILIES["ENDGAME:ATTACK"]).toEqual({ counted: "ENDGAME:ATTACK" });
    expect(EXPECTED_GATE_CALLS.END_GAME_ATTACK).toEqual({ counted: ["ENDGAME:ATTACK"] });
    expect(EXPECTED_GATE_CALLS.ANSWER_CHECKER).toEqual({ counted: ["POST_COMPOSE_R9:EVALUATOR"] });
    expect(Object.keys(EXPECTED_GATE_CALLS).filter((kind) => kind.startsWith("RESULT_"))).toEqual([]);
    expect([COST_STEP_WORDS["RESULT:BUILD"], COST_STEP_WORDS["RESULT:TEST"], COST_STEP_WORDS["RESULT:REPAIR"]])
      .toEqual(["writing the result you asked for", "testing the result", "repairing the result"]);
  });

  it("step 0243 counts a run's own work by the same sources the samples and the person's own-work share count", async () => {
    const sql = await readFile(join(ROOT, "migrations/0243_run_expected_figure.sql"), "utf8");
    const lists = [...sql.matchAll(/spend_source IN \(([^)]+)\)/gu)].map((match) => match[1]!.replace(/'/gu, "").split(",").map((part) => part.trim()));
    expect(lists.length).toBeGreaterThanOrEqual(3);
    for (const list of lists) expect(list).toEqual([...TYPICAL_RUN_SPEND_SOURCES]);
  });
});
