// Grouped panel scoring in the practice tool: a grouped reply (PANEL:path:...) passes the format re-check on its shape and is
// no single grader's reading; the debate verdict fails a path debate whose settings version asks for grouped scoring when no
// grouped call was answered; and `--register-panel-scoring` names the mode the practised next version writes. Made-up data.
import { describe, expect, it } from "vitest";
import { practiceJudgeReadingOf, recheckReply } from "../../tools/preview-practice/practice-lanes.js";
import { practiceVerdict } from "../../tools/preview-practice/practice-verdict.js";
import { parsePracticeNextRegisterInputs } from "../../tools/preview-practice/practice-register-import.js";
import { readPracticePanelScoring } from "../../tools/preview-practice/practice-debate.js";

const assessment = { steelman: { summary: "Fair to it.", fidelity: 0.6 }, critic: { summary: "One counter.", counterargumentStrength: 0.4,
  basis: "PLAUSIBLE_COUNTER" }, evidence: { quality: 0.5, relevance: 0.5 }, context: { fit: 0.5, ambiguityFlags: [] }, fallacy: { severity: 0.2, fatalFlags: [] } };
const grouped = JSON.stringify({ assessments: [{ node: "n1", ...assessment }, { node: "n2", ...assessment }] });

describe("a grouped panel reply in the practice", () => {
  it("passes the re-check on its shape; a single panel reply is still read as one assessment", () => {
    expect(recheckReply("PANEL:path:b1:r1:m1", grouped)).toEqual({ family: "PANEL", issues: [] });
    expect(recheckReply("PANEL:path:b1:r1:m1:part2", grouped)).toEqual({ family: "PANEL", issues: [] });
    expect(recheckReply("PANEL:path:b1:r1:m1", "{\"nothing\":1}").issues).not.toEqual([]);
    expect(recheckReply("PANEL:root:m1", JSON.stringify(assessment))).toEqual({ family: "PANEL", issues: [] });
    expect(recheckReply("PANEL:root:m1", grouped).issues).not.toEqual([]);
  });

  it("is no single grader's reading", () => {
    expect(practiceJudgeReadingOf("PANEL:path:b1:r1:m1", grouped, "stop")).toBeNull();
    expect(practiceJudgeReadingOf("PANEL:root:m1", JSON.stringify(assessment), "stop")?.assessment.evidence.quality).toBe(0.5);
  });
});

const base = { harnessError: null, completed: true, servedAnswer: true, storyOutcome: "READY", formatFailures: 0, failedCalls: 0,
  gateHalted: false, gateStopped: false, notExercisedModels: [], unbilledRefusals: 0, p90ByModel: {} } as const;

describe("the debate verdict on grouped scoring", () => {
  it("fails with PANEL_NOT_GROUPED when asked; passes otherwise", () => {
    expect(practiceVerdict({ ...base, panelNotGrouped: true })).toMatchObject({ verdict: "FAIL", reasons: ["PANEL_NOT_GROUPED"] });
    expect(practiceVerdict({ ...base, panelNotGrouped: false }).verdict).toBe("PASS");
    expect(practiceVerdict(base).verdict).toBe("PASS");
  });

  it("reads the mode from the run's settings version and counts answered panel calls by kind", async () => {
    const pool = { query: async (sql: string) => sql.includes("register.register_row")
      ? { rows: [{ value_json: { kind: "PANEL_SCORING_POLICY", mode: "PER_PATH" } }] }
      : { rows: [{ grouped: "4", single: "1" }] } };
    expect(await readPracticePanelScoring(pool as never, "run-1", 7, true)).toEqual({ mode: "PER_PATH", paths: true, groupedCalls: 4, singleCalls: 1 });
  });
});

describe("--register-panel-scoring", () => {
  it("names the mode the next version writes; anything else is refused", async () => {
    expect((await parsePracticeNextRegisterInputs({ panelScoring: "per-path" })).choices).toEqual({ panelScoring: "PER_PATH" });
    expect((await parsePracticeNextRegisterInputs({ panelScoring: "per-argument" })).choices).toEqual({ panelScoring: "PER_ARGUMENT" });
    expect((await parsePracticeNextRegisterInputs({})).choices).toEqual({});
    await expect(parsePracticeNextRegisterInputs({ panelScoring: "PER_PATH" })).rejects.toMatchObject({ code: "PRACTICE_REGISTER_NEXT_INPUT_INVALID" });
  });
});
