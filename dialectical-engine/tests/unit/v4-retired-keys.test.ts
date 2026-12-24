import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { PurposeLinesSchema, purposeLinesMaterial } from "@debateai/contract";
import { describe, expect, it } from "vitest";

import { digQuestion, RETIRED_ANGLES_SENTENCE_EN } from "../../apps/ui/lib/v4/askText.js";
import type { V4OpenQuestion } from "../../apps/ui/lib/v4/types.js";

/*
 * V4 start step, Task 67 (decision 2): the own-angle box leaves step 2. A person's own angle is now a path added at the
 * choosing step, never a sentence added to the question, so the box's labels and the angle sentence retire in all 35
 * languages. An old debate that carries angles still reads: its stored purpose lines keep their angles, and its old
 * English angle sentence is still known, so a dig sent off English leaves it out.
 */

const ui = resolve(import.meta.dirname, "../../apps/ui");
const messages = join(ui, "messages");

/** The retired keys: the box's labels on step 2 and the sentence an angle added to the question. */
const RETIRED = [
  "v4.read.angles.label",
  "v4.read.angles.placeholder",
  "v4.read.angles.add",
  "v4.read.angles.remove",
  "v4.read.angles.full",
  "v4.askText.angles",
  "newDebate.askText.angles"
] as const;

const READS_RETIRED = /v4\.read\.angles\b|askText\.angles\b/u;

function sources(): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "messages" || entry === "public" || entry.startsWith(".")) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|mts|mjs)$/u.test(entry) && !/\.test\./u.test(entry)) out.push({ path: relative(ui, full), text: readFileSync(full, "utf8") });
    }
  };
  walk(ui);
  return out;
}

describe("decision 2: the own-angle keys are retired", () => {
  const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  it("35 languages", () => expect(locales).toHaveLength(35));

  it("no catalogue of any language keeps an angle key", () => {
    const kept: string[] = [];
    for (const locale of locales) {
      for (const file of readdirSync(join(messages, locale)).filter((name) => name.endsWith(".json"))) {
        const catalog = JSON.parse(readFileSync(join(messages, locale, file), "utf8")) as Record<string, unknown>;
        for (const key of Object.keys(catalog)) {
          if ((RETIRED as readonly string[]).includes(key) || key.startsWith("v4.read.angles.")) kept.push(`${locale}/${file}: ${key}`);
        }
      }
    }
    expect(kept).toEqual([]);
  });

  it("no source of the website reads them", () => {
    const found = sources();
    expect(found.length).toBeGreaterThan(100);
    expect(found.filter(({ text }) => READS_RETIRED.test(text)).map(({ path }) => path)).toEqual([]);
  });
});

describe("decision 2: an old debate's angles still read", () => {
  const v4 = JSON.parse(readFileSync(join(messages, "en", "v4.json"), "utf8")) as Record<string, string>;
  const open = (text: string): V4OpenQuestion => ({ id: "w", kind: "STILL_ARGUED", text, star: false, pathId: null });
  const OLD_PARENT = "Q?\n\nPlease also look at: jobs.";

  it("the stored lines keep their angles, and the later AIs still get them", () => {
    expect(PurposeLinesSchema.safeParse({ angles: ["jobs"] }).success).toBe(true);
    expect(purposeLinesMaterial("Q?", { angles: ["jobs"] }).purpose).toBe("jobs");
  });

  it("the old English sentence is still known by its words", () => {
    expect(RETIRED_ANGLES_SENTENCE_EN).toBe("Please also look at: {list}.");
  });

  it("a dig sent off English leaves an old English angle line out", () => {
    expect(digQuestion({ kind: "open", questions: [open("Cheaper storage")] }, OLD_PARENT, v4, "ro")).toBe("Cheaper storage\n\n“Q?”");
  });

  it("a dig sent in English carries it as the earlier question said it", () => {
    expect(digQuestion({ kind: "open", questions: [open("Cheaper storage")] }, OLD_PARENT, v4, "en"))
      .toBe("Does this hold up, and when? Cheaper storage\n\nThis follows from an earlier question: “Q?”\nPlease also look at: jobs.");
  });
});

/*
 * V4 start step, Task 75b (ask-d2; owner answer Q15 of 5 Nov): the level block is one row of pills and one grey line. The
 * label box over the changing sentence and the note that the level "sits as a small label at the top" retire: the level now
 * belongs to the question, and no header changes it.
 */
describe("Task 75b: the level block's label and old note are retired", () => {
  const LEVEL_RETIRED = ["v4.ask.levelShowsLabel", "v4.ask.levelNote", "v4.ask.levelChangeLater"] as const;
  const READS_LEVEL_RETIRED = /v4\.ask\.(levelShowsLabel|levelNote|levelChangeLater)\b/u;

  it("no catalogue keeps them", () => {
    const kept: string[] = [];
    for (const locale of readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
      for (const file of readdirSync(join(messages, locale)).filter((name) => name.endsWith(".json"))) {
        const catalog = JSON.parse(readFileSync(join(messages, locale, file), "utf8")) as Record<string, unknown>;
        kept.push(...Object.keys(catalog).filter((key) => (LEVEL_RETIRED as readonly string[]).includes(key)).map((key) => `${locale}/${file}: ${key}`));
      }
    }
    expect(kept).toEqual([]);
  });

  it("no source of the website reads them", () => {
    expect(sources().filter(({ text }) => READS_LEVEL_RETIRED.test(text)).map(({ path }) => path)).toEqual([]);
  });
});

/*
 * V4 start step, Task 76 (chat-one-place-for-answers, choose-f15; 4 Nov night read-f8): step 2's answers live in the question
 * box, so the bottom box "We'll ask the AIs:" and its label retire; Free's old cap sentence gives way to the one joined line
 * "Free: up to 3 answers above, up to 3 paths below." (v4.read.freeJoined).
 */
describe("Task 76: the sent-text box's label and Free's old cap sentence are retired", () => {
  const STEP_TWO_RETIRED = ["v4.read.sentLabel", "v4.read.freeChoices"] as const;
  const READS_STEP_TWO_RETIRED = /v4\.read\.(sentLabel|freeChoices)\b/u;

  it("no catalogue keeps them", () => {
    const kept: string[] = [];
    for (const locale of readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
      for (const file of readdirSync(join(messages, locale)).filter((name) => name.endsWith(".json"))) {
        const catalog = JSON.parse(readFileSync(join(messages, locale, file), "utf8")) as Record<string, unknown>;
        kept.push(...Object.keys(catalog).filter((key) => (STEP_TWO_RETIRED as readonly string[]).includes(key)).map((key) => `${locale}/${file}: ${key}`));
      }
    }
    expect(kept).toEqual([]);
  });

  it("no source of the website reads them", () => {
    expect(sources().filter(({ text }) => READS_STEP_TWO_RETIRED.test(text)).map(({ path }) => path)).toEqual([]);
  });
});

/*
 * Intent first (plan 2026-12-21, Task 4; spec §5: "On every plan the person may answer every question shown"): Free's cap of 3
 * answers is gone, so its cap line ("3 answers given. Clear one to change.", v4.read.capReached) retires, and Free's joined line
 * ("Free: up to 3 answers above, up to 3 paths below.", v4.read.freeJoined) gives way to one that names only the paths
 * (v4.read.freePaths).
 */
describe("intent first, Task 4: Free's answer cap line and its joined line are retired", () => {
  const FREE_CAP_RETIRED = ["v4.read.capReached", "v4.read.freeJoined"] as const;
  const READS_FREE_CAP_RETIRED = /v4\.read\.(capReached|freeJoined)\b/u;

  it("no catalogue keeps them", () => {
    const kept: string[] = [];
    for (const locale of readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
      for (const file of readdirSync(join(messages, locale)).filter((name) => name.endsWith(".json"))) {
        const catalog = JSON.parse(readFileSync(join(messages, locale, file), "utf8")) as Record<string, unknown>;
        kept.push(...Object.keys(catalog).filter((key) => (FREE_CAP_RETIRED as readonly string[]).includes(key)).map((key) => `${locale}/${file}: ${key}`));
      }
    }
    expect(kept).toEqual([]);
  });

  it("no source of the website reads them", () => {
    expect(sources().filter(({ text }) => READS_FREE_CAP_RETIRED.test(text)).map(({ path }) => path)).toEqual([]);
  });
});

/*
 * Intent first (plan 2026-12-21, Task 7; owner: "the paths are not waiting for the clarifying questions"): the paths are asked for
 * on step 2 with "Show me the paths", so step 1's line after Back ("Your paths are kept. Press Next to see them.", v4.ask.pathsKept)
 * gives way to one that names the button (v4.ask.pathsKeptShow).
 */
describe("intent first, Task 7: step 1's 'Your paths are kept' line is retired", () => {
  const PATHS_KEPT_RETIRED = ["v4.ask.pathsKept"] as const;
  const READS_PATHS_KEPT_RETIRED = /v4\.ask\.pathsKept\b(?!Show)/u;

  it("no catalogue keeps it", () => {
    const kept: string[] = [];
    for (const locale of readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
      for (const file of readdirSync(join(messages, locale)).filter((name) => name.endsWith(".json"))) {
        const catalog = JSON.parse(readFileSync(join(messages, locale, file), "utf8")) as Record<string, unknown>;
        kept.push(...Object.keys(catalog).filter((key) => (PATHS_KEPT_RETIRED as readonly string[]).includes(key)).map((key) => `${locale}/${file}: ${key}`));
      }
    }
    expect(kept).toEqual([]);
  });

  it("no source of the website reads it", () => {
    expect(sources().filter(({ text }) => READS_PATHS_KEPT_RETIRED.test(text)).map(({ path }) => path)).toEqual([]);
  });
});

describe("the older result block's keys are retired with it", () => {
  // The heading, its two lists' titles and "What testing changed". The other four of that block are words the end game still says.
  const GONE = ["heading", "stillArgued", "testingChanged", "notArgued"].flatMap((key) => [`v4.result.${key}`, `public.report.result.${key}`]);
  const KEPT = ["buildsOn", "ownKnowledge", "amountsNote", "notAdvice"];
  const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  it("no catalogue of any language keeps one of them, and each keeps the four still said", () => {
    expect(locales).toHaveLength(35);
    for (const locale of locales) {
      const v4 = JSON.parse(readFileSync(join(messages, locale, "v4.json"), "utf8")) as Record<string, unknown>;
      const page = JSON.parse(readFileSync(join(messages, locale, "public.json"), "utf8")) as Record<string, unknown>;
      expect(GONE.filter((key) => key in v4 || key in page), locale).toEqual([]);
      expect(KEPT.filter((key) => !(`v4.result.${key}` in v4) || !(`public.report.result.${key}` in page)), locale).toEqual([]);
    }
    const notes = JSON.parse(readFileSync(join(messages, "en", "_notes.json"), "utf8")) as Record<string, unknown>;
    expect(GONE.filter((key) => key in notes)).toEqual([]);
  });

  it("no source of the website reads them", () => {
    expect(sources().filter(({ text }) => GONE.some((key) => text.includes(`"${key}"`))).map(({ path }) => path)).toEqual([]);
  });
});
