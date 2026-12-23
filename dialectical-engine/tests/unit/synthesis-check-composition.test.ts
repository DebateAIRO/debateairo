import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
const loops = readFileSync(new URL("../../apps/api/src/release-loops.ts", import.meta.url), "utf8");

describe("synthesis check production composition", () => {
  it("uses the support target, registered deadline, local switch, worker, and publish gate", () => {
    expect(source).toContain("createSynthesisCheckTransport(supportModelTarget");
    expect(source).toContain("createLocalOffFlagSwitch(");
    expect(source).toContain("synthesisCheckOffFlagPath(environment.API_PORT)");
    expect(source).toContain("deadlineMs: publicationCheckPolicy.deadlineMs");
    expect(source).toContain("new SynthesisCheckWorker(");
    expect(source).toContain("createSynthesisPublishGate(");
    expect(source).toContain("synthesisPublishGate,");
  });

  it("unrefs and clears the worker timer without a process signal", () => {
    // Side-by-side C7 (origin/dev): the tick runs through gatedInterval, which unrefs its own timer.
    expect(source).toMatch(/synthesisCheckTimer = gatedInterval\(releaseWatcher, [^;]+;/);
    expect(loops).toMatch(/const timer = setInterval\(gatedTrigger\(gate, trigger\), ms\);\s*timer\.unref\(\);/);
    expect(source).toContain("clearInterval(synthesisCheckTimer)");
    expect(source).not.toMatch(/installSynthesisCheck.*Signal/);
  });

  it("wires answer access into API and exports and reconciles synthesis erasure first", () => {
    // The answer is held as long as the worker's check may run, counted from the debate's finish: the check's window and the
    // seal margin, which together are the background time, D plus the gate's slot wait on the preview gate
    // (tests/unit/content-checks-composition.test.ts).
    expect(source).toContain("createSynthesisAnswerAccess({ repository: synthesisCheckRepository, deadlineMs: synthesisCheckWindow })");
    expect(source).toContain("const synthesisCheckWindow = synthesisCheckWindowMs(backgroundCheckDeadlineMs);");
    expect(source).toContain("const backgroundCheckDeadlineMs = contentCheckBackgroundDeadlineMs(contentCheckRoute, publicationCheckPolicy.deadlineMs);");
    expect(source).toMatch(/const ownerDeps = \{[^}]*synthesisAnswerAccess[^}]*\}/);
    expect(source).toContain("synthesisAnswerAccess,");
    expect(source).toMatch(/try \{ await synthesisCheckErasure\.reconcile\(100\); \} catch \{[^}]*\}\s*await privateErasure\.reconcile/);
  });

  it("wires Publish and the worker to the owner-scoped answer read beneath the public hold", () => {
    const read = source.slice(source.indexOf("const readSynthesisAnswer ="),
      source.indexOf("const synthesisCheckWorker ="));
    // The application itself, without the debates their person is deleting: no check is asked about one.
    expect(source).toContain("const standingDebates = withoutLeavingDebates(application, debateDeletion);");
    expect(read).toContain("standingDebates.readAnswer(answerId, ownerSession(ownerRef");
    expect(read).not.toContain("readOwnerAnswer(");
    // An answer's first version is its debate's register version, so the versions are read down from the newest.
    expect(read).toContain("readSynthesisTexts(maxVersion,");
    expect(read).toContain("(version) => readSynthesisAnswer(runId, answerId, version, ownerRef)");
  });
});
