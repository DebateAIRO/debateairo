import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildFramedPrompt, readPromptFrame } from "@debateai/providers";
import {
  ASK_CLARIFY_INSTRUCTION, DIG_BRIEF_INSTRUCTION, Judge, PanelPathJudge, askComparingJudge, framedAskClarify, framedCleanCheck, framedCleanProposal, framedDigBrief, framedPublicContributionCheck, framedPublicDigCheck,
  framedPublicReportCheck
} from "@debateai/judgement";
import { buildSynthesisRolePrompt } from "@debateai/runner";
import { LENGTH_GUIDANCE_START, argumentLanguageDirective } from "@debateai/kernel";
import {
  ProviderContentUnacceptedError,
  type PromptPacket,
  type ProviderCallRequest,
  type ProviderGateway
} from "@debateai/providers";
import {
  DIGEST_LADDER,
  EVALUATOR_INSTRUCTIONS,
  SYNTHESIZER_INSTRUCTIONS,
  buildEvaluatorRequest,
  buildSynthesisDigest,
  buildSynthesizerRequest,
  synthesisDigestLadder,
  toSynthesisPromptMaterial,
  type SynthesisCodeLabel,
  type SynthesisDigest,
  type SynthesisLoopControls
} from "@debateai/serve";

/**
 * W7 / V-BLIND-CONTEXT (2026-09-03) — the model is blind to authorship; the
 * DATABASE is not.
 *
 * V's rule has two halves and both must hold: provenance is RECORDED in full,
 * and WITHHELD from every model. This guard owns the second half for the
 * judgement package's whole prompt surface. It renders EVERY prompt builder
 * with routing/provenance values that cannot occur naturally, and asserts none
 * of them reaches any message content sent to a provider.
 *
 * Why a surface guard rather than a per-site assertion: the `author_maker` leak
 * survived from 2026-09-03 because nothing checked. A per-site test only pins
 * the sites someone remembered. The coverage row below fails when a NEW builder
 * appears in the package and is not listed here, so the next builder cannot be
 * added blind. (Task 12 extends this file to the rest of the surface.)
 *
 * The repair packet is captured as well: it re-sends the original messages
 * (`buildContentRepairPacket`), so a leak in a first packet leaks again on
 * every repair attempt.
 */

const JUDGEMENT_SRC = fileURLToPath(new URL("../../packages/judgement/src", import.meta.url));

/**
 * Every value the CALLER supplies that is routing or provenance — who authored
 * the node, which run, which work item, which call site, which provider
 * identity, which contract. None of it is material the reviewing model needs to
 * answer, so none of it may appear in a message. Each sentinel is distinct so a
 * failure names the field that leaked.
 */
const WITHHELD = {
  authorMaker: "AUTHOR-SENTINEL-7f3a",
  runId: "RUNID-SENTINEL-7f3a",
  subjectItemId: "SUBJECT-SENTINEL-7f3a",
  callSiteKey: "CALLSITE-SENTINEL-7f3a",
  providerRef: "PROVIDERREF-SENTINEL-7f3a",
  contractHash: "CONTRACT-SENTINEL-7f3a"
} as const;

/** The material the model IS entitled to. Present-checks run against these. */
const QUESTION_LINE = "Should the proposal stand?";
const STATEMENT = "The proposal should stand on its own merits.";
const TARGET_STATEMENT = "The proposal fails on cost.";
const ARGUMENT_LANGUAGE_NAME = "Romanian";

/** The foreign-text framing V-BLIND-CONTEXT keeps: authored elsewhere, never by whom. */
const FOREIGN_TEXT_FRAMING = "authored by another participant";

const BOUND = { maxAttempts: 1, tokenCeiling: 256, deadlineMs: 5_000 } as const;

interface Capture {
  readonly builder: string;
  readonly stage: "initial" | "repair";
  readonly packet: PromptPacket;
}

function capturingGateway(builder: string, captures: Capture[]): ProviderGateway {
  return {
    call: async (request: ProviderCallRequest) => {
      captures.push({ builder, stage: "initial", packet: request.packet });
      const repair = request.buildRepairPacket?.({
        rawText: "not a JSON object",
        parseStatus: "SCHEMA_FAILED",
        parseError: "prompt-surface guard probe"
      });
      if (repair !== undefined) captures.push({ builder, stage: "repair", packet: repair });
      throw new ProviderContentUnacceptedError(
        1, "SCHEMA_FAILED", "prompt-surface guard probe", "artifact:guard", "ledger:guard"
      );
    }
  };
}

const SUBJECT = {
  runId: WITHHELD.runId,
  subjectItemId: WITHHELD.subjectItemId,
  callSiteKey: WITHHELD.callSiteKey,
  questionLine: QUESTION_LINE,
  argumentLanguageName: ARGUMENT_LANGUAGE_NAME,
  statement: STATEMENT,
  authorMaker: WITHHELD.authorMaker,
  providerRef: WITHHELD.providerRef,
  contractHash: WITHHELD.contractHash,
  bound: BOUND
} as const;

/**
 * One row per prompt builder in `packages/judgement/src`. `framing` is the
 * foreign-text sentence that builder must keep (`null` where the builder sends
 * no foreign statement at all). Base commit e6477f64 line numbers, for the
 * record only — the coverage row below counts the sites in the source, so this
 * table cannot silently fall behind the file.
 */
const BUILDERS = [
  {
    name: "Judge.judge",
    framing: null,
    material: [QUESTION_LINE],
    render: async (judge: Judge): Promise<void> => {
      await expect(judge.judge({
        runId: SUBJECT.runId,
        subjectItemId: SUBJECT.subjectItemId,
        callSiteKey: SUBJECT.callSiteKey,
        questionLine: QUESTION_LINE,
        argumentLanguageName: ARGUMENT_LANGUAGE_NAME,
        leg: { kind: "primary-root" },
        providerRef: SUBJECT.providerRef,
        contractHash: SUBJECT.contractHash,
        bound: BOUND
      })).rejects.toBeDefined();
    }
  },
  {
    name: "Judge.review",
    framing: FOREIGN_TEXT_FRAMING,
    material: [QUESTION_LINE, STATEMENT, TARGET_STATEMENT],
    render: async (judge: Judge): Promise<void> => {
      await expect(judge.review({
        ...SUBJECT,
        edges: [{ edgeId: "edge:guard", targetStatement: TARGET_STATEMENT, polarity: "attack" }]
      })).rejects.toBeDefined();
    }
  },
  {
    name: "Judge.assess",
    framing: FOREIGN_TEXT_FRAMING,
    material: [QUESTION_LINE, STATEMENT],
    render: async (judge: Judge): Promise<void> => {
      await expect(judge.assess({ ...SUBJECT })).rejects.toBeDefined();
    }
  },
  {
    name: "Judge.investigatePoint",
    framing: null,
    material: [QUESTION_LINE, STATEMENT, TARGET_STATEMENT],
    render: async (judge: Judge): Promise<void> => {
      await expect(judge.investigatePoint({
        runId: SUBJECT.runId, subjectItemId: SUBJECT.subjectItemId, callSiteKey: SUBJECT.callSiteKey,
        providerRef: SUBJECT.providerRef, contractHash: SUBJECT.contractHash, bound: BOUND,
        argumentLanguageName: ARGUMENT_LANGUAGE_NAME,
        material: { question: QUESTION_LINE, answer: STATEMENT, point: STATEMENT, targetPoint: TARGET_STATEMENT,
          targetRelation: "ATTACKS", restsOn: null, reviewerReason: "The reviewer named no source." },
        length: { words: 60, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord }
      })).rejects.toBeDefined();
    }
  },
  {
    // Grouped panel scoring (drafts): one model's call over several arguments of one path. Each argument is a statement
    // under a code-made id; the authors (and the path's own id, a routing value) never reach the model.
    name: "PanelPathJudge.assessPath",
    framing: FOREIGN_TEXT_FRAMING,
    material: [QUESTION_LINE, STATEMENT, TARGET_STATEMENT],
    render: async (_judge: Judge, gateway: ProviderGateway): Promise<void> => {
      await expect(new PanelPathJudge(gateway).assessPath({
        runId: SUBJECT.runId, subjectItemId: SUBJECT.subjectItemId, callSiteKey: SUBJECT.callSiteKey, questionLine: QUESTION_LINE,
        argumentLanguageName: ARGUMENT_LANGUAGE_NAME, pathRef: "PATHREF-SENTINEL-7f3a", providerRef: SUBJECT.providerRef,
        contractHash: SUBJECT.contractHash, bound: BOUND,
        nodes: [{ key: `${WITHHELD.authorMaker}:one`, statement: STATEMENT }, { key: `${WITHHELD.authorMaker}:two`, statement: TARGET_STATEMENT }],
        length: { words: 60, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord }
      })).rejects.toBeDefined();
    }
  },
  {
    name: "askComparingJudge",
    framing: null,
    material: [QUESTION_LINE, STATEMENT, TARGET_STATEMENT],
    render: async (_judge: Judge, gateway: ProviderGateway): Promise<void> => {
      await expect(askComparingJudge(gateway, {
        runId: SUBJECT.runId, subjectItemId: SUBJECT.subjectItemId, callSiteKey: SUBJECT.callSiteKey,
        providerRef: SUBJECT.providerRef, contractHash: SUBJECT.contractHash, bound: BOUND,
        argumentLanguageName: ARGUMENT_LANGUAGE_NAME, seat: 1,
        material: {
          question: QUESTION_LINE,
          answers: [
            { letter: "A", rootNodeId: "node:guard-a", words: STATEMENT, caseText: null, supports: [], objections: [], assumptions: [] },
            { letter: "B", rootNodeId: "node:guard-b", words: TARGET_STATEMENT, caseText: null, supports: [], objections: [], assumptions: [] }
          ],
          disputed: []
        },
        length: { words: 80, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord }
      })).rejects.toBeDefined();
    }
  }
] as const;

async function captureAll(): Promise<Capture[]> {
  const captures: Capture[] = [];
  for (const builder of BUILDERS) {
    const gateway = capturingGateway(builder.name, captures);
    await builder.render(new Judge(gateway), gateway);
  }
  return captures;
}

function contentsOf(captures: readonly Capture[], builder: string): string[] {
  return captures
    .filter((capture) => capture.builder === builder)
    .flatMap((capture) => capture.packet.messages.map((message) => message.content));
}

describe("V-BLIND-CONTEXT — the judgement prompt surface withholds authorship", () => {
  it("covers every prompt builder in packages/judgement/src", async () => {
    // A `role: "system"` site is one prompt builder. If someone adds a fourth,
    // this row fails before any of the withholding rows can report a coverage
    // it never had. (S-LANG: the argument-language directive adds no site — it
    // rides INSIDE each builder's one system message, `messages[0]`, appended to
    // the contract's instruction; the row below pins exactly that.)
    // F3: RECURSIVE. The package is flat today, and the non-recursive read was
    // therefore correct and blind at the same time — a builder added under any
    // subdirectory escaped the row silently, and the withholding rows below
    // would then have reported a coverage they never had. Depth is not a
    // property of today's tree that this row may rely on.
    // `encoding` is not decoration: the `recursive` overload without it is
    // typed `string[] | Buffer[]`, and `tsc` — never vitest — is what says so.
    // RUN1 (V-11 addendum): a prompt builder is no longer a `role: "system"`
    // literal — the ONE frame builder owns that string, and a hand-off is a
    // `buildFramedPrompt` call. The row counts the same thing it always did:
    // how many prompts this package can produce.
    const source = readdirSync(JUDGEMENT_SRC, { encoding: "utf8", recursive: true })
      .filter((entry) => entry.endsWith(".ts"))
      .map((entry) => readFileSync(`${JUDGEMENT_SRC}/${entry}`, "utf8"))
      .join("\n");
    // Plus step 2's small call, framed before any debate exists, the check on a contribution to a public debate, the one check on a dig of
    // a public debate, the check on a report of one, the dig brief, and the two calls of a cleaned version: their own rows below.
    expect(source.split(/\bbuildFramedPrompt\(\{/u).length - 1).toBe(BUILDERS.length + 7);
    // ...and no builder may go back to assembling a packet by hand.
    expect(source.split(/\brole: "system"/u).length - 1).toBe(0);
    expect(source).toContain("argumentLanguageDirective");

    // And the instrument must actually have run: one initial packet plus one
    // repair packet per builder, every packet carrying messages.
    const captures = await captureAll();
    expect(captures.map(({ builder, stage }) => `${builder}:${stage}`)).toEqual(
      BUILDERS.flatMap(({ name }) => [`${name}:initial`, `${name}:repair`])
    );
    expect(captures.every(({ packet }) => packet.messages.length > 0)).toBe(true);
  });

  it("step 2's small call takes the question and nothing else, so it can name no author (decision 29)", () => {
    // Its one input is the question's own line: there is no parameter a maker, a seat or a provider could come in by.
    expect(framedAskClarify).toHaveLength(1);
    const packet = framedAskClarify(QUESTION_LINE);
    const frame = readPromptFrame(packet);
    expect(frame.contractId).toBe("ask.clarify.v1");
    expect(packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
    const contents = packet.messages.map((message) => message.content);
    expect(contents.some((content) => content.includes(QUESTION_LINE))).toBe(true);
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
    expect(ASK_CLARIFY_INSTRUCTION).not.toMatch(/\bmaker\b|\bauthor\b|\bprovider\b/iu);
  });

  it("the dig brief reads the point and what stands beside it inside the fence, and names no author", () => {
    const packet = framedDigBrief({ question: QUESTION_LINE, language: "English",
      point: { kind: "WOULD_CHANGE", text: STATEMENT, under: null },
      beside: { under: "MAIN_QUESTION", main_answer: "The answer in short.", paths: [{ finding: TARGET_STATEMENT, changed: [], own_view: true }], other_points: [] } });
    expect(readPromptFrame(packet).contractId).toBe("dig.brief.v2");
    expect(packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
    const contents = packet.messages.map((message) => message.content);
    for (const text of [QUESTION_LINE, STATEMENT, TARGET_STATEMENT, "a person's own view, to be checked"]) expect(contents.some((content) => content.includes(text))).toBe(true);
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
    expect(packet.messages.find((message) => message.role === "system")!.content).not.toContain(STATEMENT);
    expect(DIG_BRIEF_INSTRUCTION).not.toMatch(/\bmaker\b|\bauthor\b|\bprovider\b/iu);
  });

  it("the two calls of a cleaned version read the debate's texts inside the fence, and name no author and no company", () => {
    const propose = framedCleanProposal({ language: "en", question: QUESTION_LINE, refusedFor: ["PERSONAL"], known: [], texts: [{ ref: "t1", text: STATEMENT, mayGo: false }], sources: [], refused: [] });
    const check = framedCleanCheck({ texts: [{ ref: "t1", text: STATEMENT, was: TARGET_STATEMENT }], takenOut: [], context: [] });
    expect([propose, check].map((packet) => readPromptFrame(packet).contractId)).toEqual(["publication.debate-clean.v1", "publication.debate-clean-check.v1"]);
    for (const packet of [propose, check]) {
      expect(packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
      const contents = packet.messages.map((message) => message.content);
      expect(contents[0]).not.toContain(STATEMENT);
      expect(contents[1]).toContain(STATEMENT);
      expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
      expect(contents[0]).not.toMatch(/\bmaker\b|\bprovider\b|claude|anthropic|openai|gpt|deepseek/iu);
    }
  });

  it("the check on a contribution to a public debate reads the text it judges and names no one (decision 13)", () => {
    const { packet } = framedPublicContributionCheck({ question: QUESTION_LINE, pathBefore: STATEMENT, personWrote: ["A view the person wrote."],
      line: TARGET_STATEMENT, summary: "A summary.", whatChanged: ["What changed."], digPaths: [] });
    expect(readPromptFrame(packet).contractId).toBe("public.contribution-check.v1");
    expect(packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
    const contents = packet.messages.map((message) => message.content);
    for (const text of [QUESTION_LINE, STATEMENT, TARGET_STATEMENT, "A view the person wrote."]) expect(contents.some((content) => content.includes(text))).toBe(true);
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
  });

  it("the one check on a dig of a public debate reads every text that would go public and what the person wrote, and names no one", () => {
    const { packet } = framedPublicDigCheck({ question: QUESTION_LINE, pathBefore: STATEMENT, personWrote: ["A view the person wrote."],
      call: { part: "REWRITTEN_PATH", texts: [{ pointer: "line", text: TARGET_STATEMENT }, { pointer: "summary", text: "A summary." }], sources: [] } });
    expect(readPromptFrame(packet).contractId).toBe("public.dig-check.v1");
    expect(packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
    const contents = packet.messages.map((message) => message.content);
    for (const text of [QUESTION_LINE, STATEMENT, TARGET_STATEMENT, "A view the person wrote."]) expect(contents.some((content) => content.includes(text))).toBe(true);
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
  });

  it("the check on a report of a public debate reads the text and the report inside the fence, and names no one (decision 35)", () => {
    const { packet } = framedPublicReportCheck({ question: QUESTION_LINE, publicText: [STATEMENT, TARGET_STATEMENT], where: "The second paragraph.", claim: "This line gives a home address." });
    expect(readPromptFrame(packet).contractId).toBe("public.report-check.v1");
    expect(packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
    const contents = packet.messages.map((message) => message.content);
    for (const text of [QUESTION_LINE, "The second paragraph.", "This line gives a home address."]) expect(contents.some((content) => content.includes(text))).toBe(true);
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
    // The report's words stay in the material: the system message carries none of them.
    expect(packet.messages.find((message) => message.role === "system")!.content).not.toContain("This line gives a home address.");
  });

  it("the panel's sources variant reads the cited extract as code built it, and names no author (decision 10)", async () => {
    const captures: Capture[] = [];
    const gateway = capturingGateway("panel-sources", captures);
    await expect(new Judge(gateway).assess({ ...SUBJECT,
      citedExtract: JSON.stringify({ id: "S1-1", quote: "A quoted line.", title: "A page", site: "example.org", date: null, note: "It counts riders." }),
      length: { words: 60, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord } })).rejects.toBeDefined();
    const contents = captures.flatMap((capture) => capture.packet.messages.map((message) => message.content));
    expect(contents.join("\n")).toContain("judge.panel.length.sources.v2");
    expect(contents.some((content) => content.includes("A quoted line."))).toBe(true);
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
    expect(contents.join("\n")).not.toMatch(/different maker|another maker/u);
  });

  // V4 start step, Task 46: a path's root rides Judge.judge's one framing (no new builder); its path words, the person's own
  // among them, are material only, and no author, seat or company reaches the model.
  it("the path root writer reads the path's words as code built them, and names no author (V4 start step)", async () => {
    const captures: Capture[] = [];
    const gateway = capturingGateway("path-root", captures);
    const OWN_WORDS = "The old pier is enough if it is repaired.";
    await expect(new Judge(gateway).judge({ runId: SUBJECT.runId, subjectItemId: SUBJECT.subjectItemId, callSiteKey: SUBJECT.callSiteKey,
      questionLine: QUESTION_LINE, argumentLanguageName: ARGUMENT_LANGUAGE_NAME,
      leg: { kind: "path-root", pathTitle: "Whole-system costs", pathQuestion: TARGET_STATEMENT, viewpoints: `Costs: ${STATEMENT}\n${OWN_WORDS}`,
        pointsRaised: "What about winter storms?", readingLevel: "plain" },
      providerRef: SUBJECT.providerRef, contractHash: SUBJECT.contractHash, bound: BOUND,
      length: { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord } })).rejects.toBeDefined();
    expect(captures.map((capture) => capture.stage)).toEqual(["initial", "repair"]);
    const contents = captures.flatMap((capture) => capture.packet.messages.map((message) => message.content));
    expect(contents.join("\n")).toMatch(/judge\.path-root\.(unknown|resolved)\.v2/u);
    for (const text of [QUESTION_LINE, STATEMENT, TARGET_STATEMENT, OWN_WORDS, "Whole-system costs", "What about winter storms?"]) {
      expect(contents.some((content) => content.includes(text)), text).toBe(true);
    }
    expect(Object.entries(WITHHELD).filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))).toEqual([]);
    for (const capture of captures) {
      const system = capture.packet.messages.filter((message) => message.role === "system");
      expect(system).toHaveLength(1);
      expect(system[0]!.content).toContain(argumentLanguageDirective(ARGUMENT_LANGUAGE_NAME));
      expect(system[0]!.content).not.toContain(OWN_WORDS);
      expect(system[0]!.content).not.toMatch(/different maker|another maker/u);
    }
  });

  it.each(BUILDERS.map(({ name }) => name))(
    "%s sends no withheld routing or provenance value to the model",
    async (builder) => {
      const contents = contentsOf(await captureAll(), builder);
      const leaked = Object.entries(WITHHELD)
        .filter(([, sentinel]) => contents.some((content) => content.includes(sentinel)))
        .map(([field]) => field);
      expect(leaked).toEqual([]);
    }
  );

  it.each(BUILDERS.filter((builder) => builder.framing !== null).map(({ name, framing }) => [name, framing] as const))(
    "%s keeps the foreign-text framing without naming the author",
    async (builder, framing) => {
      const captures = await captureAll();
      const system = captures
        .filter((capture) => capture.builder === builder && capture.stage === "initial")
        .flatMap((capture) => capture.packet.messages.filter((message) => message.role === "system"))
        .map((message) => message.content);
      expect(system).toHaveLength(1);
      expect(system[0]).toContain(framing);
      // V-S11-GRADER: the same model may review, so the prompt may not assert
      // that the reviewer differs from the author.
      expect(system[0]).not.toMatch(/different maker|another maker/);
    }
  );

  it.each(BUILDERS.map(({ name }) => name))(
    "%s carries the language directive inside its one system message (messages[0]) in initial and repair packets",
    async (builder) => {
      const captures = (await captureAll()).filter((capture) => capture.builder === builder);
      expect(captures).toHaveLength(2);
      for (const capture of captures) {
        expect(capture.packet.messages.filter((message) => message.role === "system")).toHaveLength(1);
        expect(capture.packet.messages[0]?.role).toBe("system");
        expect(capture.packet.messages[0]?.content).toContain(
          argumentLanguageDirective(ARGUMENT_LANGUAGE_NAME)
        );
        expect(readPromptFrame(capture.packet).contractId).not.toBe("");
      }
    }
  );

  it.each(BUILDERS.map(({ name, material }) => [name, material] as const))(
    "%s still carries the material the model needs",
    async (builder, material) => {
      // Known-GOOD input: a guard that passes because the packet is empty
      // would report withholding it never measured.
      const contents = contentsOf(await captureAll(), builder);
      for (const expected of material) {
        expect(contents.some((content) => content.includes(expected))).toBe(true);
      }
    }
  );
});

/* ===================================================================== W9 ==
 * Task 12 extends this file from the JUDGEMENT prompt surface to the SYNTHESIS
 * prompt surface. Same instrument, same failure it exists to catch: a value the
 * caller needs and the model does not, riding to a provider because serialising
 * the whole object was easier than naming what the task depends on.
 * ======================================================================== */

/**
 * W9 / V-MINIMUM-PAYLOAD (2026-09-03) — the model gets its TASK, not the
 * machinery that routes it.
 *
 * V withheld four values from every model-facing synthesis payload:
 *  · `roleRef`      — the routing address. The runner resolves the provider from
 *                     it one line ABOVE the prompt, then serialised it anyway.
 *  · `round`        — `evaluatorLoopMaxRounds` is configured, so "round 3 of 3"
 *                     tells a model this is its last attempt. That changes the
 *                     decision both roles face, and neither task depends on the
 *                     count. This is the one that actively BIASES.
 *  · `stage`        — already redundant: a retry carries `priorObjection`, which
 *                     shows the situation more directly than the flag states it.
 *  · `registerVersion` inside `codeLabel` — settings metadata, useless to a writer.
 *
 * The REQUEST OBJECT keeps every one of them. `assertFreshContextRequest`
 * inspects the request, not the prompt, so the frozen key sets are untouched and
 * the audit record keeps full provenance — V's rule is RECORDED and WITHHELD,
 * never forgotten. That is why this guard renders the PAYLOAD while the T9 suite
 * still pins the RECORD: they are two different objects and both are asserted.
 *
 * `priorCandidateRef` is withheld here as well, and that is this seat's reading
 * rather than a fifth name in the ruling: it is an artifact ADDRESS, the same
 * class as `roleRef`, and the ruling's kept-list ("KEPT, because the tasks
 * depend on them") does not contain it. The heartbeat's finding law says to fix
 * the CLASS and sweep every member, so the projection is a named allow-list and
 * every address falls outside it. Overturning that costs one entry in the row's
 * `projectedKeys` — the pin is exact, so the decision cannot rot silently.
 */

const RUNNER_SRC = fileURLToPath(new URL("../../apps/runner/src/index.ts", import.meta.url));
const SYNTHESIS_SRC = fileURLToPath(new URL("../../packages/serve/src/synthesis.ts", import.meta.url));

/**
 * Two CALL SITES in the runner (`synthesize`, `evaluate`) render four PAYLOAD
 * SHAPES, because the synthesizer site serves both of its stages and, on a run
 * with a debate shape, the answer-length variant (spec 2026-10-12 §3.3 step 8).
 * The coverage row counts the sites in the source; the table below enumerates
 * the shapes.
 */
const SYNTHESIS_CALL_SITES = 2;

/**
 * Machinery values that cannot occur naturally, so a failure names the field
 * that leaked rather than a plausible-looking number. `stage` cannot carry a
 * sentinel — it is the literal union `"INITIAL" | "RETRY"` — so it is pinned by
 * KEY NAME and by both of its values.
 */
const MACHINERY = {
  synthesizerRoleRef: "SYNTH-ROLEREF-SENTINEL-4c1d",
  evaluatorRoleRef: "EVAL-ROLEREF-SENTINEL-4c1d",
  round: 424_242,
  registerVersion: 515_151,
  priorCandidateRef: "PRIOR-CANDREF-SENTINEL-4c1d"
} as const;

/** Key names that may not appear anywhere in a model-facing synthesis payload. */
const WITHHELD_SYNTHESIS_KEYS = ["roleRef", "round", "stage", "registerVersion", "priorCandidateRef"] as const;

/** The material each task depends on. Present-checks run against these. */
const DIGEST_NODE_TEXT = "The measured p95 regression is twelve percent on the RAN path.";
const CANDIDATE_STATEMENT = "The proposal holds, with the cost objection unresolved.";
const PRIOR_OBJECTION = "Round 1 overstates the RAN evidence: node position:a is inconclusive.";
const VERDICT_LABEL = "CONTESTED";
const SERVED_NODE_ID = "position:a";
const SERVED_STRENGTH = 0.7321;
const MARGIN = 0.1234;
/** The debate shape's answer length (spec §3.3 step 8): the one field the length variant appends. */
const ANSWER_WORDS = 777;

/**
 * Tokens four provider doubles classify requests by
 * (`tests/integration/t17-envelope-ledger.test.ts:199-210`,
 * `tests/integration/database.test.ts:472-494`, `acceptance/ceremony.test.ts:72-94`,
 * `acceptance/panel-multi-maker.test.ts:129-172`). TOOLING-TRAPS `:5015`: a
 * prompt sentence IS a dispatch key, and a payload that grows a foreign organ's
 * token re-routes the call silently — the double answers with the wrong organ's
 * artifact and the suite reports a schema error about something else entirely.
 * Each row below lists the tokens of organs that are NOT its own.
 */
const FOREIGN_ORGAN_TOKENS = ["edge_bearings", "restatement_text", "fatalFlags", "conforms,findings", "{pass}"] as const;

const SYNTHESIS_CONTROLS: SynthesisLoopControls = {
  synthesizerRoleRef: MACHINERY.synthesizerRoleRef,
  evaluatorRoleRef: MACHINERY.evaluatorRoleRef,
  evaluatorLoopMaxRounds: 3
};

const SYNTHESIS_CODE_LABEL: SynthesisCodeLabel = {
  verdictLabel: VERDICT_LABEL,
  servedNodeId: SERVED_NODE_ID,
  servedStrength: SERVED_STRENGTH,
  margin: MARGIN,
  registerVersion: MACHINERY.registerVersion
};

/** Built by the SHIPPED digest builder, so the fixture cannot drift from the type. */
function guardDigest(): SynthesisDigest {
  const outcome = buildSynthesisDigest({
    nodes: [{
      nodeId: SERVED_NODE_ID,
      statement: DIGEST_NODE_TEXT,
      finalStrength: SERVED_STRENGTH,
      wayOfKnowing: "RAN",
      marks: [],
      polarityRelations: [],
      isPosition: true,
      isSurvivingObjection: false
    }],
    servedRootNodeId: SERVED_NODE_ID,
    budgetBound: 8_192
  });
  if (outcome.kind !== "DIGEST") throw new Error("the guard's digest fixture must exist");
  return outcome.digest;
}

/**
 * One row per model-facing synthesis payload shape. `projectedKeys` is the EXACT
 * top-level key set the projection may emit — the assertion that makes a
 * re-added machinery key loud even if nobody remembers to name it in
 * `WITHHELD_SYNTHESIS_KEYS`. It is the payload mirror of the T9 suite's
 * recorded-request key pin (`tests/unit/t09-synthesis.test.ts:336-339`), which
 * stays intact because that one is about the RECORD.
 */
const SYNTHESIS_PAYLOADS = [
  {
    name: "SYNTHESIZER:INITIAL",
    projectedKeys: ["code_label", "digest"],
    material: [DIGEST_NODE_TEXT, VERDICT_LABEL, String(SERVED_STRENGTH), String(MARGIN)],
    foreignOrganTokens: FOREIGN_ORGAN_TOKENS,
    render: (): string => renderMaterial(toSynthesisPromptMaterial(buildSynthesizerRequest({
      controls: SYNTHESIS_CONTROLS,
      round: MACHINERY.round,
      digest: guardDigest(),
      codeLabel: SYNTHESIS_CODE_LABEL,
      prior: null
    })))
  },
  {
    name: "SYNTHESIZER:RETRY",
    projectedKeys: ["code_label", "digest", "prior_objection"],
    // D71 boundary: `priorObjection` is ADMITTED (without it a rewrite is blind
    // and can only repeat itself); `round` is REJECTED from the same payload.
    material: [DIGEST_NODE_TEXT, VERDICT_LABEL, PRIOR_OBJECTION],
    foreignOrganTokens: FOREIGN_ORGAN_TOKENS,
    render: (): string => renderMaterial(toSynthesisPromptMaterial(buildSynthesizerRequest({
      controls: SYNTHESIS_CONTROLS,
      round: MACHINERY.round,
      digest: guardDigest(),
      codeLabel: SYNTHESIS_CODE_LABEL,
      prior: { objection: PRIOR_OBJECTION, candidateRef: MACHINERY.priorCandidateRef }
    })))
  },
  {
    // Debate shape (spec §3.3 step 8, commit 040ddb9fd): the writer's answer-length variant. Rendered through the
    // runner's ONE builder (not the projection alone), so the field it appends is held to the same withholding.
    name: "SYNTHESIZER:LENGTH",
    projectedKeys: ["answer_length", "code_label", "digest"],
    material: [DIGEST_NODE_TEXT, VERDICT_LABEL, `about ${String(ANSWER_WORDS)} words`],
    foreignOrganTokens: FOREIGN_ORGAN_TOKENS,
    render: (): string => buildSynthesisRolePrompt(buildSynthesizerRequest({
      controls: SYNTHESIS_CONTROLS,
      round: MACHINERY.round,
      digest: guardDigest(),
      codeLabel: SYNTHESIS_CODE_LABEL,
      prior: null
    }), ARGUMENT_LANGUAGE_NAME, undefined, { answerWords: ANSWER_WORDS, ownWords: null, languageCode: null, charactersPerWord:
      LENGTH_GUIDANCE_START.charactersPerWord }).packet.messages[1]!.content
  },
  {
    name: "EVALUATOR",
    projectedKeys: ["candidate_statement", "code_label", "digest"],
    material: [DIGEST_NODE_TEXT, VERDICT_LABEL, CANDIDATE_STATEMENT],
    foreignOrganTokens: FOREIGN_ORGAN_TOKENS,
    render: (): string => renderMaterial(toSynthesisPromptMaterial(buildEvaluatorRequest({
      controls: SYNTHESIS_CONTROLS,
      round: MACHINERY.round,
      digest: guardDigest(),
      codeLabel: SYNTHESIS_CODE_LABEL,
      candidateStatement: CANDIDATE_STATEMENT
    })))
  }
] as const;

/**
 * RUN1: the projection returns MATERIAL FIELDS, and what the provider sees is
 * the fenced block the frame builder renders around them. The guard renders the
 * real thing, so nothing it asserts about is a shape the engine does not send.
 */
function renderMaterial(fields: readonly { readonly name: string; readonly content: string }[]): string {
  const framed = buildFramedPrompt({
    contract: {
      contractId: "guard.synthesis.v1",
      instruction: "Guard instruction.",
      answerForm: "Guard answer form."
    },
    material: fields
  });
  return framed.packet.messages[1]!.content;
}

function parsedFields(block: string): readonly { readonly name: string; readonly content: string }[] {
  const envelope = JSON.parse(block.split("\n").slice(1, -1).join("\n")) as {
    fields: { name: string; content: string }[];
  };
  return envelope.fields;
}

/** Every key name in a parsed payload, at every depth, arrays included. */
function everyKeyIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(everyKeyIn);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([key, child]) => [key, ...everyKeyIn(child)]);
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function payloadRow(name: string): (typeof SYNTHESIS_PAYLOADS)[number] {
  const row = SYNTHESIS_PAYLOADS.find((payload) => payload.name === name);
  if (row === undefined) throw new Error(`no synthesis payload row named ${name}`);
  return row;
}

describe("V-MINIMUM-PAYLOAD — the synthesis prompt surface withholds the machinery", () => {
  it("routes every model-facing synthesis payload through the one projection", () => {
    const runner = readFileSync(RUNNER_SRC, "utf8");
    // The defect this ticket repairs, stated as a source fact: no synthesis site
    // may serialise the request whole. A third call site added later is caught
    // by the same two counts, in either direction.
    expect(occurrences(runner, "JSON.stringify(request)")).toBe(0);
    // A17: both call sites build through the ONE exported synthesis builder,
    // which `moment:replay` (`replayMoment`) also calls, through
    // `captureMomentPacket` and `invokeMomentBuilder` in
    // acceptance/moment-tools.ts, and that builder is the only place the
    // projection is applied.
    // Debate shape (Task 14): the WRITER's site passes the row's answer length as a fourth argument (null on today's
    // run), so the count reads the shared head of both calls. Question language (P2L Task 17): both pass the run's lock
    // as the fifth (null on a run without a shape: today's packet).
    // Length guidance (LG-C Task 7): the fourth argument is now the run's `synthesisLength` (a RoleLength: the length
    // row's words, else the shape's, else null), and the length field is built by `answerLengthField(length)`; this test
    // keeps guarding the moved text (tests-that-are-not-testing control 1). Length guidance (LG-C Task 13): the checker's
    // fourth argument is the run's `checkerLength` (the writer's words and its own, with the receipt's `length`, else null).
    expect(occurrences(runner, "buildSynthesisRolePrompt(request, run.argumentLanguageName")).toBe(SYNTHESIS_CALL_SITES);
    // V4 reading level (owner N6, 2026-10-29): both pass the run's level as the sixth (null on every V3 ask: today's
    // packet), and the reader field joins after the length fields, inside the language wrapper (`withReaderField`).
    expect(occurrences(runner,
      "buildSynthesisRolePrompt(request, run.argumentLanguageName, undefined, checkerLength, shapeLanguage,\n          readingLevel)")).toBe(1);
    expect(occurrences(runner,
      "buildSynthesisRolePrompt(request, run.argumentLanguageName, undefined, synthesisLength,\n          shapeLanguage, readingLevel)")).toBe(1);
    expect(occurrences(runner, "material: withQuestionLanguageField(withReaderField(")).toBe(1);
    // W4-7: the one projection is told whether the checker reads the cited extracts (its sources variant), nothing else.
    expect(occurrences(runner, "toSynthesisPromptMaterial(request, { checkerReadsExtracts: checkerSourced })")).toBe(1);
    expect(occurrences(runner, "toSynthesisPromptMaterial(")).toBe(1);
    // Debate shape (040ddb9fd): the answer-length variant adds ONE field after that one projection, nothing else.
    // Question language (P2L Task 13, PF-L40): a shaped run's lock adds ONE code-owned field after those, last; the
    // wrapper returns the same array without a lock, so today's material is that one projection still.
    // Length guidance (LG-C Task 13): three arms — the lengthed writer (`answer_length`), the lengthed checker
    // (`answer_length` then its own `length`), else the one projection itself.
    expect(occurrences(runner, "material: withQuestionLanguageField(")).toBe(1);
    expect(runner).toContain("writerLengthed ? [...material, answerLengthField(length)]");
    expect(runner).toContain(
      ": checkerLengthed ? [...material, answerLengthField(length),\n          lengthGuidanceField(length.ownWords!, length.languageCode, length.charactersPerWord)]\n          : material,"
    );
    // ...and there is exactly ONE projection, so the allow-list cannot be forked
    // into a second copy that quietly readmits a field.
    expect(occurrences(readFileSync(SYNTHESIS_SRC, "utf8"), "export function toSynthesisPromptMaterial")).toBe(1);
    // RUN1: and the one builder frames the packet with the ONE frame builder.
    expect(occurrences(runner, "buildFramedPrompt({")).toBe(1);
  });

  it.each(SYNTHESIS_PAYLOADS.map(({ name }) => name))(
    "%s sends no routing, ordinal or settings machinery to the model",
    (name) => {
      const raw = payloadRow(name).render();

      // By KEY, at every depth — this is what catches `codeLabel.registerVersion`.
      const leakedKeys = parsedFields(raw)
        .flatMap((field) => {
          try { return everyKeyIn(JSON.parse(field.content) as unknown); } catch { return []; }
        })
        .filter((key) => (WITHHELD_SYNTHESIS_KEYS as readonly string[]).includes(key));
      expect(leakedKeys).toEqual([]);

      // By VALUE, over the raw bytes — this catches a machinery value smuggled
      // into prose, where no key name would betray it.
      const leakedValues = Object.entries(MACHINERY)
        .filter(([, sentinel]) => raw.includes(String(sentinel)))
        .map(([field]) => field);
      expect(leakedValues).toEqual([]);

      // `stage` has no sentinel: both of its values are pinned directly.
      expect(raw).not.toContain("INITIAL");
      expect(raw).not.toContain("RETRY");
    }
  );

  /**
   * ENGINE MONEY RULE, Task M4 review fix M-6: the digest's SPINE rung (short
   * refs, `omittedPoints`) goes through the same projection, and is held to the
   * same withholding, in each of the three payload shapes. The rows above render
   * the guard's one-node digest, which never reaches that rung.
   */
  it("the spine rung's payload withholds the machinery too, in every shape (Task M4)", () => {
    const chain = Array.from({ length: 12 }, (_unused, index) => ({
      nodeId: `point:${String(index)}`,
      statement: `${DIGEST_NODE_TEXT} Point ${String(index)} carries it further. `.repeat(4),
      finalStrength: 0.4,
      wayOfKnowing: "REASONING" as const,
      marks: [],
      polarityRelations: [{ polarity: "support" as const, targetNodeId: index === 0 ? SERVED_NODE_ID : `point:${String(index - 1)}` }],
      isPosition: false,
      isSurvivingObjection: false
    }));
    const nodes = [{
      nodeId: SERVED_NODE_ID, statement: DIGEST_NODE_TEXT, finalStrength: SERVED_STRENGTH, wayOfKnowing: "RAN" as const,
      marks: [], polarityRelations: [], isPosition: true, isSurvivingObjection: false
    }, ...chain];
    const firstSpine = [...synthesisDigestLadder({ nodes, servedRootNodeId: SERVED_NODE_ID })]
      .find((attempt) => attempt.digest.compressionLevel === DIGEST_LADDER.spineRung)!;
    const outcome = buildSynthesisDigest({ nodes, servedRootNodeId: SERVED_NODE_ID, budgetBound: firstSpine.digest.byteSize });
    if (outcome.kind !== "DIGEST") throw new Error("the spine fixture must exist");
    const spine = outcome.digest;
    expect(spine.compressionLevel).toBe(DIGEST_LADDER.spineRung);
    const shapes = [
      { keys: ["code_label", "digest"], request: buildSynthesizerRequest({
        controls: SYNTHESIS_CONTROLS, round: MACHINERY.round, digest: spine, codeLabel: SYNTHESIS_CODE_LABEL, prior: null
      }) },
      { keys: ["code_label", "digest", "prior_objection"], request: buildSynthesizerRequest({
        controls: SYNTHESIS_CONTROLS, round: MACHINERY.round, digest: spine, codeLabel: SYNTHESIS_CODE_LABEL,
        prior: { objection: PRIOR_OBJECTION, candidateRef: MACHINERY.priorCandidateRef }
      }) },
      { keys: ["candidate_statement", "code_label", "digest"], request: buildEvaluatorRequest({
        controls: SYNTHESIS_CONTROLS, round: MACHINERY.round, digest: spine, codeLabel: SYNTHESIS_CODE_LABEL,
        candidateStatement: CANDIDATE_STATEMENT
      }) }
    ];
    for (const { keys, request } of shapes) {
      const raw = renderMaterial(toSynthesisPromptMaterial(request));
      const fields = parsedFields(raw);
      expect(fields.map(({ name }) => name).sort()).toEqual(keys);
      // L30 (LG-B): the field that changes between tries and rounds rides after the stable digest and label (a run's
      // answer_length and question_language, the same on every try, follow it in the built prompt).
      expect(fields.at(-1)!.name).toBe(keys.includes("prior_objection") ? "prior_objection"
        : keys.includes("candidate_statement") ? "candidate_statement" : "code_label");
      const digestField = JSON.parse(fields.find(({ name }) => name === "digest")!.content) as Record<string, unknown>;
      expect(Array.isArray(digestField.omittedPoints)).toBe(true);
      const leakedKeys = fields
        .flatMap((field) => {
          try { return everyKeyIn(JSON.parse(field.content) as unknown); } catch { return []; }
        })
        .filter((key) => (WITHHELD_SYNTHESIS_KEYS as readonly string[]).includes(key));
      expect(leakedKeys).toEqual([]);
      expect(Object.entries(MACHINERY).filter(([, sentinel]) => raw.includes(String(sentinel))).map(([field]) => field)).toEqual([]);
      expect(raw).not.toContain("INITIAL");
      expect(raw).not.toContain("RETRY");
      expect(FOREIGN_ORGAN_TOKENS.filter((token) => raw.includes(token))).toEqual([]);
    }
  });

  it.each(SYNTHESIS_PAYLOADS.map(({ name, projectedKeys }) => [name, projectedKeys] as const))(
    "%s emits EXACTLY its projected key set",
    (name, projectedKeys) => {
      const fields = parsedFields(payloadRow(name).render());
      expect(fields.map(({ name: field }) => field).sort()).toEqual([...projectedKeys]);
      // The code label's REAL NUMBERS, and only those: the ruling keeps the
      // label, the node, the strength and the margin, and drops the version.
      const codeLabel = fields.find(({ name: field }) => field === "code_label");
      expect(Object.keys(JSON.parse(codeLabel!.content) as Record<string, unknown>).sort())
        .toEqual(["margin", "servedNodeId", "servedStrength", "verdictLabel"]);
    }
  );

  it.each(SYNTHESIS_PAYLOADS.map(({ name, material }) => [name, material] as const))(
    "%s still carries the material its task depends on",
    (name, material) => {
      // Known-GOOD input (TOOLING-TRAPS `:214`): a projection that returned
      // `"{}"` would satisfy every withholding row above while withholding the
      // task as well. These rows are what make the absence above MEASURED.
      const raw = payloadRow(name).render();
      for (const expected of material) expect(raw).toContain(expected);
    }
  );

  it.each(SYNTHESIS_PAYLOADS.map(({ name, foreignOrganTokens }) => [name, foreignOrganTokens] as const))(
    "%s carries no other organ's dispatch token",
    (name, foreignOrganTokens) => {
      const raw = payloadRow(name).render();
      expect(foreignOrganTokens.filter((token) => raw.includes(token))).toEqual([]);
    }
  );

  it("states the label obligation to the party judged on it (F-W9-1)", () => {
    // The evaluator is instructed to check agreement with the label and
    // overstatement. Before F-W9-1 the SYNTHESIZER received `codeLabel` and was
    // never told what to do with it — a rule enforced against a party that was
    // never told it was bound by it. The property is that the obligation is
    // STATED, so these assertions are about the duties, never about a sentence
    // someone may legitimately reword. serve.synthesizer.v3 (owner-approved
    // wording, practice debate 3, 2026-10-12) states them in the reader's words:
    // "the label in the material" is `code_label.verdictLabel`, "a point" a
    // digest node, "the options that lost" the losing positions.
    expect(SYNTHESIZER_INSTRUCTIONS).toMatch(/agree\w*\b[^.]*\blabel|label[^.]*\bagree/iu);
    expect(SYNTHESIZER_INSTRUCTIONS).toMatch(/certain/iu);
    // ...and the duties the evaluator grades stay stated as well, for both roles.
    expect(SYNTHESIZER_INSTRUCTIONS).toMatch(/point in the material/iu);
    expect(SYNTHESIZER_INSTRUCTIONS).toMatch(/options that lost fairly/iu);
    expect(EVALUATOR_INSTRUCTIONS).toMatch(/fair to the options that lost/iu);
    expect(EVALUATOR_INSTRUCTIONS).toMatch(/agrees with the label/iu);
    expect(EVALUATOR_INSTRUCTIONS).toMatch(/does not overstate/iu);
  });
});
