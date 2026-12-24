// Engine redesign R1d, Task 5 (INTERFACE §1.5, §3.3): the runner reads the engine ONLY from each run's receipt; the row is
// read at boot alone (engine-boot.ts), to resolve the settings an engine-2 run needs. The wiring is pinned in the source.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCostEnvelopeBasis } from "@debateai/budget";
import { computeStructuralCeilingBasis, ENGINE_ONE, engineOfRun } from "@debateai/register";

const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");
const RUNNER = read("apps/runner/src/index.ts");
const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });

describe("the runner reads the engine from the receipt only", () => {
  it("row absent = today's run: a receipt without the member is engine 1", () => {
    const today = parseCostEnvelopeBasis(computeStructuralCeilingBasis({ ...TERMS, panelSize: 2, depth: 1 }));
    expect(engineOfRun(today)).toBe(ENGINE_ONE);
  });

  it("per run: engineOfRun over the parsed receipt, before the shape's per-run check; a receipt without the member is set aside, and every runner holds the engine seal", () => {
    // V4 start step, Task 53: a path debate's v2 sizes are read as a shape (`shapeViewOfV2`); every other run as before.
    const shapeAt = RUNNER.indexOf("const shapeShape = envelopeBasis.shape ?? (shapeV2 === null ? null : shapeViewOfV2(shapeV2));");
    const engineAt = RUNNER.indexOf("const engine = engineOfRun(envelopeBasis);");
    expect(shapeAt).toBeGreaterThan(0);
    expect(engineAt).toBeGreaterThan(shapeAt);
    expect(engineAt).toBeLessThan(RUNNER.indexOf("const shapeSettings = shapeShape === null ? null : debateShapeSettingsOf(run.depthParams);"));
    // The older grading is retired: a receipt without the engine member is refused at once, before any call, and the task's
    // catch sets it aside (RUN_SET_ASIDE:ENGINE_ONE_RETIRED with the SETTINGS_VERSION_UNSUPPORTED waiver).
    const retiredAt = RUNNER.indexOf("if (engine.engine !== 2) throw new TypedDomainError(\"ENGINE_ONE_RETIRED\", \"This run's receipt has no engine member\");",
      engineAt);
    expect(retiredAt).toBe(engineAt + "const engine = engineOfRun(envelopeBasis);\n    ".length);
    // Before the receipt's other claim-time refusals: a debate graded the older way with a shape, claimed by a runner without
    // the shape settings, is set aside too, never failed for the shape.
    expect(retiredAt).toBeLessThan(RUNNER.indexOf("throw new TypedDomainError(\"DEBATE_SHAPE_RUNNER_UNCONFIGURED\","));
    expect(RUNNER).toContain("reason: \"SETTINGS_VERSION_UNSUPPORTED\", cause: \"ENGINE_ONE_RETIRED\", readyOnly: false });");
    // Every runner holds the engine settings (the type requires them), so the claim has no refusal for a runner without
    // them; the run's one engine seal is read once, after the receipt's refusals, and no later step reads the settings'
    // seal itself.
    expect(RUNNER).toContain("  readonly engine: EngineRunnerSettings;\n");
    expect(RUNNER).not.toContain("settings.engine == null");
    expect(RUNNER).not.toContain("throw new TypedDomainError(\"ENGINE_RUNNER_UNCONFIGURED\"");
    const sealAt = RUNNER.indexOf("const engineSeal = settings.engine.engineContractHash;");
    expect(sealAt).toBeGreaterThan(RUNNER.indexOf("throw new TypedDomainError(\"DEBATE_SHAPE_RUNNER_UNCONFIGURED\","));
    expect(RUNNER.split("settings.engine.engineContractHash")).toHaveLength(2);
    expect(RUNNER).not.toMatch(/settings\.engine[!?]\./u);
  });

  it("a receipt that says one company is run, read once after its parse; one company left is set aside at the first pickup, a failure later", () => {
    // This release runs a debate admitted on the AIs of one company: the receipt's member is read once, after the receipt parsed (the
    // parse accepts it on a path debate with no grader only), into the run's one constant. Only a one-company receipt this release
    // cannot read is still set aside (never a stop of ours), from the parse's refusal, with the earlier cause and waiver.
    const unreadAt = RUNNER.indexOf("throw new TypedDomainError(\"ONE_COMPANY_NOT_SUPPORTED\",");
    expect(unreadAt).toBeGreaterThan(RUNNER.indexOf("envelopeBasis = parseCostEnvelopeBasis(run.envelopeBasis);"));
    expect(unreadAt).toBeLessThan(RUNNER.indexOf("\"RUN_ENVELOPE_BASIS_INVALID\","));
    expect(RUNNER).toContain("reason: \"SETTINGS_VERSION_UNSUPPORTED\", cause: \"ONE_COMPANY_NOT_SUPPORTED\", readyOnly: false });");
    const oneCompanyAt = RUNNER.indexOf("const oneCompany = receiptIsOneCompany(run.envelopeBasis);");
    expect(oneCompanyAt).toBeGreaterThan(RUNNER.indexOf("envelopeBasis = parseCostEnvelopeBasis(run.envelopeBasis);"));
    expect(oneCompanyAt).toBeLessThan(RUNNER.indexOf("const engine = engineOfRun(envelopeBasis);"));
    // The pickup stop: after every member absent is refused, before the off-panel roles are probed; its catch sets the run aside with
    // the owner's-stop waiver and ends the task as a version this release cannot run is, so nothing is written over the set-aside.
    const stopAt = RUNNER.indexOf("throw new TypedDomainError(\"ONE_COMPANY_AT_PICKUP\",");
    expect(stopAt).toBeGreaterThan(RUNNER.indexOf("\"RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM\","));
    expect(stopAt).toBeLessThan(RUNNER.indexOf("const synthesisMakers = [...configuredMakers];"));
    expect(RUNNER).toContain("reason: \"OWNER_STOPPED\", cause: \"ONE_COMPANY_AT_PICKUP\", readyOnly: false });");
    // Both stops: a debate admitted with several companies, with paths or without (under a scorecard's assignment, its debater seats).
    expect(RUNNER).toContain("if (!oneCompany && companiesAdmitted > 1 && companiesLeft === 1) {");
    // The later stop, a failure of ours: the same place, only where an AI call is on the record, and no catch sets it aside.
    const laterAt = RUNNER.indexOf("throw new TypedDomainError(\"ONE_COMPANY_LEFT_LATER\",");
    expect(laterAt).toBeGreaterThan(stopAt);
    expect(laterAt).toBeLessThan(RUNNER.indexOf("const synthesisMakers = [...configuredMakers];"));
    expect(RUNNER.split("\"ONE_COMPANY_LEFT_LATER\"")).toHaveLength(2);
    const branchAt = RUNNER.indexOf("if (error instanceof TypedDomainError && error.code === \"ONE_COMPANY_AT_PICKUP\") {");
    expect(branchAt).toBeGreaterThan(stopAt);
    expect(RUNNER.indexOf("throw new TypedDomainError(\"SETTINGS_VERSION_UNSUPPORTED\", \"SETTINGS_VERSION_UNSUPPORTED\");", branchAt))
      .toBeLessThan(RUNNER.indexOf("if (!isMonthPausedStop(error)) throw error;", branchAt));
  });

  it("no runner source reads the engine row except the boot read", () => {
    const dir = new URL("../../apps/runner/src/", import.meta.url);
    for (const name of readdirSync(dir).filter((file) => file.endsWith(".ts"))) {
      const source = readFileSync(new URL(name, dir), "utf8");
      expect(source.includes("readEngineVersionPolicy") && name !== "engine-boot.ts", name).toBe(false);
    }
    expect(RUNNER).not.toContain("ENGINE_VERSION_POLICY_ROW_KEY");
    expect(RUNNER).not.toContain("readEngineRunnerSettings");
  });

  it("W3-1: the web step runs from one call site, under the engine seal the boot settings carry", () => {
    expect(RUNNER.split("await runRunnerWebStep(")).toHaveLength(2);
    // The seal line is taken inside this web step's own call: a path debate's web step (later) has the same line.
    const stepAt = RUNNER.indexOf("if (settings.webSearch !== undefined && shapeMapArgued");
    expect(stepAt).toBeGreaterThan(0);
    const pathsStepAt = RUNNER.indexOf("const webStep = webSearch === undefined ? Promise.resolve(null) : runRunnerWebStep({", stepAt);
    expect(pathsStepAt).toBeGreaterThan(stepAt);
    expect(RUNNER.slice(stepAt, pathsStepAt)).toContain(
      "contractHash: engineSeal, openReplayStep: (members, contractHash) => replayBook.openStep(members, contractHash), bound: settings.judgeBound,");
    const step = read("apps/runner/src/web-step.ts");
    for (const name of ["readEngineVersionPolicy", "ENGINE_VERSION_POLICY_ROW_KEY", "readEngineRunnerSettings"]) {
      expect(step).not.toContain(name);
    }
  });

  it("W3-6: the planner's decision goes to 0134's store, from the step itself, on the runner's pool, under the step's lease", () => {
    const step = read("apps/runner/src/web-step.ts");
    // The runner's call keeps them by default; only a fixture hands in its own (`stepPorts`, W4-2's test seam).
    expect(step.split("recordPlanPathStatuses: stepPorts?.recordPlanPathStatuses ?? postgresWebPlanStatusRecorder(pool),")).toHaveLength(2);
    expect(step.split("prepare: stepPorts?.prepare ?? (() => postgresWebStepPorts(pool, rest.runId))")).toHaveLength(2);
    // V4 start step, Task 53 (item wait-d1): the one runner call that hands ports in is a path debate's, and they are the pool's own
    // (0132's store, 0134's recorder), the recorder only followed by the FINDING_SOURCES marks of the paths it recorded as planned.
    expect(RUNNER.split("stepPorts")).toHaveLength(2);
    expect(RUNNER).toContain("prepare: () => postgresWebStepPorts(this.pool, run.runId),");
    expect(RUNNER).toContain("await postgresWebPlanStatusRecorder(this.pool)(runId, statuses, cipher);\n"
      + "            for (const entry of statuses) if (entry.status === \"PLANNED\") pathMarks.step(entry.pathId as PathId, \"FINDING_SOURCES\");");
    // No second lease: the recorder seals with the cipher the step's own `prepare` opened, and opens none itself.
    expect(step.split("await keepDecision(ports.cipher);")).toHaveLength(2);
    expect(step.split("prepareLeasedContentEncryptionForRun(")).toHaveLength(2);
    const settings = read("apps/runner/src/run-settings.ts");
    expect(settings).not.toContain("WEB_PLAN_STATUS_STORE_PENDING");
    expect(settings).not.toContain("recordPlanPathStatuses");
  });

  it("W4-1: the packs are read once, after the web step kept one, and reach the legs and readers from that one read", () => {
    expect(RUNNER.split("const webStep = await runRunnerWebStep(")).toHaveLength(2);
    // W4-7: with the step's outcomes, so every path of a dig reads the one pack kept under its first path.
    expect(RUNNER.split("webPacks = await readDebateWebPacks({ pool: this.pool, runId: run.runId, paths: webStep.paths, abandon: keepAliveStop });"))
      .toHaveLength(2);
    expect(RUNNER.indexOf("if (webStep.paths.some((path) => path.packId !== null)) {"))
      .toBeLessThan(RUNNER.indexOf("webPacks = await readDebateWebPacks("));
    // The case writer, the defenders and critics, and the cross-replies (own path, then the rival's); V4 start step, Task 53: a path
    // debate's root writer, under its own path.
    expect(RUNNER.split("legWithWebSources(")).toHaveLength(5);
    // The opening of a run that argues for an answer, a dig's too, carries the result mark (tests/unit/result-debate-switch.test.ts); the leg is the same.
    expect(RUNNER).toContain(["return legWithWebSources({ kind: \"path-root\", ...pathRootLegMaterial(path), readingLevel, ...(runWords.arguing !== \"PLAIN\" ? { result: true as const } : {}) },",
      "          webPacks, { own: path.pathId });"].join("\n"));
    expect(RUNNER).toContain("{ own: webPathOfRoot(shapeLeg.rootIndex), rival: webPathOfRoot(target) }");
    // Task 28c: whether the paths read their own examples is settled once, before any leg is built, from the run's record and the mark; and an
    // earlier copy's opening keeps the room for them.
    expect(RUNNER.split("webPacks = packsWithOwnExamples(webPacks, { asked: ownExamples, recorded: replayBook.recordedWords, pathRefs: shares.map((share) => share.pathRef) });")).toHaveLength(2);
    expect(RUNNER.indexOf("ownExamples ||= replayBook.recordedWords.some(")).toBeLessThan(RUNNER.indexOf("webRootSourcesRoomBytes(ownExamples)"));
    // The locator check rides every authoring call; the reviewer, judges, writer and storyteller read the cited extract.
    expect(RUNNER.split("...webLocatorInput(),")).toHaveLength(3);
    expect(RUNNER).toContain("...webReviewInput(webPacks, authoredNode, lengthGuidance !== null),");
    expect(RUNNER).toContain("const webCited = webCitedExtractsOf(webPacks, authoredNodeList);");
    expect(RUNNER).toContain("source: engineSourceWithCitedExtracts(source, webCited),");
    expect(RUNNER).toContain("...(webCited.size === 0 ? {} : { citedExtracts: webCited }),");
    // No web search inside the debate: index.ts never names the search port or the store's writers.
    for (const name of ["PerplexitySearchPort", "recordPack(", "recordExtract(", ".search("]) expect(RUNNER).not.toContain(name);
    const packs = read("apps/runner/src/web-packs.ts");
    for (const name of ["search(", "recordPack(", "provider.call(", "gateway.call("]) expect(packs).not.toContain(name);
  });

  it("the runner's settings carry the boot settings beside the debate shape's", () => {
    const shapeAt = RUNNER.indexOf("readonly debateShape?: DebateShapeRunnerSettings | null;");
    expect(shapeAt).toBeGreaterThan(0);
    // Required: every runner holds the engine seal (no run reaches a call without it).
    expect(RUNNER.indexOf("readonly engine: EngineRunnerSettings;")).toBeGreaterThan(shapeAt);
  });

  it("main.ts and the practice runner read the boot settings once, after the shape's, and hand them on", () => {
    // Side-by-side spec §13: the read is the one per-version loader's (run-settings.ts), exactly once, after the shape's;
    // neither composition calls it, and both hand the version's engine on through runnerSettingsOfVersion.
    const loader = read("apps/runner/src/run-settings.ts");
    const engineRead = "const engine = await readEngineRunnerSettings(pool, version);";
    expect(loader.split(engineRead)).toHaveLength(2);
    const shapeAt = loader.indexOf("const debateShape = await readDebateShapeRunnerSettings(pool, version);");
    expect(shapeAt).toBeGreaterThan(-1);
    expect(loader.indexOf(engineRead)).toBeGreaterThan(shapeAt);
    // S6: the mapping is its own module (run-debate-members.ts), re-exported by the loader.
    expect(read("apps/runner/src/run-debate-members.ts")).toContain("engine: version.engine,");
    expect(loader).not.toContain("resolveEngineRunnerSettings(");
    for (const file of ["apps/runner/src/main.ts", "tools/preview-practice/practice-runner-composition.ts"]) {
      const text = read(file);
      expect(text, file).not.toContain("readEngineRunnerSettings(");
      expect(text, file).toContain("...runnerSettingsOfVersion(siteVersionSettings),");
      expect(text, file).not.toContain("resolveEngineRunnerSettings(");
    }
  });

  // W3-5 (dig-model revision): the path rewrite is a process member beside the story, and runs only in the after-settle
  // branch, after the run's lease, in the story's place for a dig; an engine-2 contract pair sealed with the rest.
  it("the path rewrite: settings beside the story's, one call in the after-settle branch, its contracts under the engine seal", () => {
    const storyAt = RUNNER.indexOf("  readonly story?: {");
    expect(storyAt).toBeGreaterThan(0);
    expect(RUNNER.indexOf("  readonly pathRewrite?: PathRewriteRunnerSettings;")).toBeGreaterThan(storyAt);
    const leaseClosed = RUNNER.indexOf('"The runner failed inside its private-content disclosure lease"');
    const call = RUNNER.indexOf("if (!(await runDigPathRewrite(settings.pathRewrite, settled.input))) {");
    expect(call).toBeGreaterThan(leaseClosed);
    expect(RUNNER.indexOf("await storyWriter.writeAfterSettle(", call)).toBeGreaterThan(call);
    const contracts = read("apps/runner/src/engine-contracts.ts");
    expect(contracts.indexOf("...PATH_REWRITE_SEALED_CONTRACTS")).toBeGreaterThan(contracts.indexOf("...WEB_WORDING_V2_SEALED_CONTRACTS"));
  });

  // W3-7: the rewrite is switched on in the shipped runner, and its calls are charged on the never-walled PATH_REWRITE seam.
  it("main.ts composes the path rewrite, hands it to the runner, runs its sweep, and charges it on W3-2's pathRewriteSeam", () => {
    const main = read("apps/runner/src/main.ts").replace(/\s+/gu, " ");
    expect(main).toContain("const pathRewrite = composePathRewrite({ pool, targets: providerTargets,");
    expect(main).toContain("...(pathRewrite === undefined ? {} : { pathRewrite: pathRewrite.settings }),");
    expect(main).toContain("buildPathRewriteCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).pathRewriteSeam({ runId, price, requireReportedUsage: true })");
    expect(main.indexOf("startPathRewriteSweep(")).toBeGreaterThan(main.indexOf("await worker.waitUntilReady("));
    expect(main.match(/pathRewriteSweep\?\.stop\(\);/gu)).toHaveLength(2);
    // The composition: Haiku writes and GLM checks, the store's sources, the dig's replay book, the sweep's list.
    const composition = read("apps/runner/src/path-rewrite-composition.ts");
    for (const piece of ['PATH_REWRITE_WRITER_MODEL = "claude-haiku-5-5"', 'PATH_REWRITE_CHECKER_MODEL = "zai-org/GLM-5.3-Flash"',
      "postgresPathRewriteSources(pool)", "new PostgresDigModelRunnerRepository(pool)", "readReplayBook(pool, runId, workItemId)",
      "picks.readUnwritten(before, limit)", "PATH_REWRITE_CARRIER", "createPathRewriteInFlight()"]) expect(composition).toContain(piece);
    // One call-site pattern: the runner's scope reads packages/story's.
    const scope = read("apps/runner/src/path-rewrite-scope.ts");
    expect(scope).toContain('from "@debateai/story"');
    expect(scope).not.toMatch(/\/\^PATH_REWRITE/u);
  });

  // Ruling R3-T14.1: R3 adds ENGINE_MAP_CHECK_UNBUDGETED in its alphabetical place beside R1d's refusal, so the pin reads
  // the declared list (both codes, in both alphabets) and its order, not one adjacency.
  it("the per-run refusals are declared diagnostic codes in both alphabets, each alphabet in sorted order", () => {
    for (const file of ["apps/runner/src/index.ts", "apps/api/src/index.ts"]) {
      const source = read(file);
      const block = source.slice(source.indexOf("// ─── BEGIN OPERATIONAL DIAGNOSTIC ALPHABET"),
        source.indexOf("// ─── END OPERATIONAL DIAGNOSTIC ALPHABET"));
      const declaration = block.slice(block.indexOf("const KNOWN_DOMAIN_CODES"));
      const codes = [...declaration.slice(declaration.indexOf("["), declaration.indexOf("]);")).matchAll(/"([A-Z][A-Z0-9_]*)"/gu)]
        .map((match) => match[1]!);
      expect(codes.length, file).toBeGreaterThan(100);
      expect(codes, file).toEqual(expect.arrayContaining(["ENGINE_RUNNER_UNCONFIGURED", "ENGINE_MAP_CHECK_UNBUDGETED"]));
      // R3 final wave P14: truly sorted, with no allowance (no pin or hash reads the order: every other reader sorts first).
      expect(codes, file).toEqual([...codes].sort());
    }
  });
});
