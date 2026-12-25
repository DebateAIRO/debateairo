// tests/unit/answer-judge-prompts.test.ts
// The end game, stage 2, Task 22 (spec 2026-12-22 §7, wording S; plan Rulings 45 and 46): in a debate that asks for a thing, the reviews
// and the scoring panel read what the person asked for (`wanted`, right after the question), under six new contracts. Each is today's
// contract with wording S before the length sentence, in the same answer form. A call without `wanted` keeps today's bytes, pinned here.
// This is the package half: the three calls themselves. Data is made up.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LENGTH_GUIDANCE_START, LENGTH_SENTENCE_WRITING, type LengthGuide, type QuestionLanguage } from "@debateai/kernel";
import { readPromptFrame, type PromptContract, type PromptPacket, type ProviderCallRequest, type ProviderGateway } from "@debateai/providers";
import {
  ANSWER_JUDGE_SEALED_CONTRACTS, JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT, Judge, PANEL_LENGTH_PROMPT_CONTRACT,
  PANEL_PATH_LENGTH_PROMPT_CONTRACT, PANEL_PATH_LENGTH_SENTENCE, PANEL_PATH_SOURCES_PROMPT_CONTRACT, PANEL_SOURCES_V2_PROMPT_CONTRACT,
  PanelPathJudge, REVIEW_ANSWER_MATERIAL_FIELDS, REVIEW_ANSWER_SOURCES_MATERIAL_FIELDS, framePanelPathCall, reviewAnswerPromptContract,
  reviewAnswerSourcesPromptContract, reviewPromptContract, reviewSourcesPromptContract
} from "@debateai/judgement";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";

/** Wording S of the spec's section 7, its quoted lines joined by single spaces. */
const S = "The person has said what they want the answer to give them. Judge relevance by how much a point bears on giving them exactly that.";
/** The judge family's seal as every register carries it today (the same value as in hs-s01-seal.test.ts). */
const TODAYS_JUDGE_HASH = "f8e966470ce67683982138e1d70e3ea0ff4114ff0abbb430d22655d1749050a9";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const Q = "Care este cea mai bună rețetă de panettone?";
const WANTED = "Rețeta completă de panettone, cu toate cantitățile și pașii, pentru un cuptor de acasă.";
const RO: QuestionLanguage = { code: "ro", name: "Romanian" };
const GUIDE: LengthGuide = { words: 60, languageCode: "ro", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
const CITED = "{\"id\":\"S1-1\",\"quote\":\"Let the dough rise for twelve hours.\"}";
const BOUND = { maxAttempts: 1, tokenCeiling: 64, deadlineMs: 5_000 };
const EDGES = [{ edgeId: "e1", targetStatement: "Aluatul crește douăsprezece ore.", polarity: "attack" as const }];
const NODES = [{ key: "k1", statement: "Untul se adaugă la sfârșit." }, { key: "k2", statement: "Douăsprezece ore sunt prea mult." }];
const NODES_CITED = [{ ...NODES[0]!, citedExtract: CITED }, NODES[1]!];

/** Today's instruction with `sentence` put right before the length sentence that ends it. */
const insertBeforeLengthSentence = (instruction: string, sentence: string, length: string): string => {
  expect(instruction.endsWith(` ${length}`)).toBe(true);
  return `${instruction.slice(0, -length.length)}${sentence} ${length}`;
};

/** The six: the new contract, today's, and the length sentence today's ends with (the grouped panel has one of its own). */
const PAIRS: () => readonly (readonly [string, PromptContract, string])[] = () => [
  ["judge.review.answer.v1", reviewPromptContract(0, true), LENGTH_SENTENCE_WRITING],
  ["judge.review.answer.sources.v1", reviewSourcesPromptContract(0, 2), LENGTH_SENTENCE_WRITING],
  ["judge.panel.answer.v1", PANEL_LENGTH_PROMPT_CONTRACT, LENGTH_SENTENCE_WRITING],
  ["judge.panel.answer.sources.v1", PANEL_SOURCES_V2_PROMPT_CONTRACT, LENGTH_SENTENCE_WRITING],
  ["judge.panel.path.answer.v1", PANEL_PATH_LENGTH_PROMPT_CONTRACT, PANEL_PATH_LENGTH_SENTENCE],
  ["judge.panel.path.answer.sources.v1", PANEL_PATH_SOURCES_PROMPT_CONTRACT, PANEL_PATH_LENGTH_SENTENCE]
];

/** The request a call hands the gateway, which then stops it. */
async function requestOf(ask: (gateway: ProviderGateway) => Promise<unknown>): Promise<ProviderCallRequest> {
  const seen: ProviderCallRequest[] = [];
  await ask({ call: async (request: ProviderCallRequest) => { seen.push(request); throw new Error("captured"); } } as ProviderGateway)
    .catch(() => undefined);
  expect(seen).toHaveLength(1);
  return seen[0]!;
}

type Extra = Readonly<{ wanted?: string; citedExtract?: string; length?: LengthGuide; questionLanguage?: QuestionLanguage }>;
const SUBJECT = { runId: "11111111-1111-4111-8111-111111111111", subjectItemId: "w", questionLine: Q, argumentLanguageName: "Romanian",
  statement: "Lasă aluatul să crească douăsprezece ore.", authorMaker: "maker-a", providerRef: "p", contractHash: "judge-stamp", bound: BOUND };
const review = (extra: Extra) => requestOf((gateway) =>
  new Judge(gateway).review({ ...SUBJECT, callSiteKey: "JUDGE:review:n1", edges: EDGES, ...extra }));
const assess = (extra: Extra) => requestOf((gateway) => new Judge(gateway).assess({ ...SUBJECT, callSiteKey: "JUDGE:panel:n1", ...extra }));
const grouped = ({ citedExtract, ...extra }: Extra) => requestOf((gateway) => new PanelPathJudge(gateway).assessPath({ runId: SUBJECT.runId,
  subjectItemId: "w", callSiteKey: "JUDGE:panel-path:b1", questionLine: Q, argumentLanguageName: "Romanian", pathRef: "b1", providerRef: "p",
  contractHash: "engine-stamp", bound: BOUND, nodes: citedExtract === undefined ? NODES : NODES_CITED, ...extra }));

/** The three calls; for each, its fields after the question (and `wanted`), without and with a cited passage, and the two new contracts. */
const CALLS = [
  { name: "the review", ask: review, plain: ["statement", "edges_sourced_by_this_node"],
    sourced: ["statement", "cited_extract", "edges_sourced_by_this_node"],
    ids: ["judge.review.answer.v1", "judge.review.answer.sources.v1"] },
  { name: "the single panel", ask: assess, plain: ["statement"], sourced: ["statement", "cited_extract"],
    ids: ["judge.panel.answer.v1", "judge.panel.answer.sources.v1"] },
  { name: "the grouped panel", ask: grouped, plain: ["nodes"], sourced: ["nodes"],
    ids: ["judge.panel.path.answer.v1", "judge.panel.path.answer.sources.v1"] }
] as const;

/** A packet's bytes with its two random per-call marks replaced by fixed words: everything else as it is sent. */
const bytesOf = (packet: PromptPacket): string => {
  const frame = readPromptFrame(packet);
  return JSON.stringify(packet).split(frame.fence).join("FENCE").split(frame.canary).join("CANARY");
};
/** What a request says beside its packet: the stamps, the seat, the bounds, the guided words. */
const besidePacket = (request: ProviderCallRequest): string => {
  const { packet: _packet, ...rest } = request;
  return JSON.stringify(rest);
};

describe("the six contracts", () => {
  it("are named in their fixed order, in a frozen list that the engine seal holds and the judge seal does not", () => {
    expect(ANSWER_JUDGE_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(PAIRS().map(([id]) => id));
    expect(Object.isFrozen(ANSWER_JUDGE_SEALED_CONTRACTS)).toBe(true);
    const engine = engineSealedContracts();
    for (const contract of ANSWER_JUDGE_SEALED_CONTRACTS) {
      expect(Object.isFrozen(contract)).toBe(true);
      expect(JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT).not.toContain(contract.contractId);
      expect(engine.filter((sealed) => sealed.contractId === contract.contractId)).toEqual([contract]);
    }
  });

  it("each is today's instruction with wording S right before the length sentence, in today's answer form", () => {
    PAIRS().forEach(([id, today, length], at) => {
      const mine = ANSWER_JUDGE_SEALED_CONTRACTS[at]!;
      expect(mine.instruction, id).toBe(insertBeforeLengthSentence(today.instruction, S, length));
      expect(mine.instruction.split(S), id).toHaveLength(2);
      expect(mine.answerForm, id).toBe(today.answerForm);
      expect(today.instruction, id).not.toContain(S);
    });
  });

  it("the two reviews ask for exactly as many bearings as the point has edges, as today's do", () => {
    for (const edges of [0, 1, 3]) {
      expect(reviewAnswerPromptContract(edges).answerForm).toBe(reviewPromptContract(edges, true).answerForm);
      expect(reviewAnswerSourcesPromptContract(edges).answerForm).toBe(reviewSourcesPromptContract(edges, 2).answerForm);
    }
  });

  it("leave the judge seal where it is", () => {
    expect(sha256(JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT)).toBe(TODAYS_JUDGE_HASH);
  });

  it("wording S is written once, marked as the owner's", () => {
    const source = readFileSync(join(process.cwd(), "packages/judgement/src/answer-judge-prompts.ts"), "utf8");
    expect(source.split("// OWNER WORDING — APPROVED 22 Dec 2026.")).toHaveLength(2);
    expect(source.split("The person has said what they want")).toHaveLength(2);
  });
});

describe("a call told what the person asked for", () => {
  for (const call of CALLS) {
    for (const sourced of [false, true]) {
      it(`${call.name}${sourced ? " with a cited passage" : ""} sends it right after the question, under its new contract`, async () => {
        const cited = sourced ? { citedExtract: CITED } : {};
        const mine = await call.ask({ wanted: WANTED, length: GUIDE, questionLanguage: RO, ...cited });
        const today = await call.ask({ length: GUIDE, questionLanguage: RO, ...cited });
        const frame = readPromptFrame(mine.packet);
        expect(frame.contractId).toBe(call.ids[sourced ? 1 : 0]);
        expect(frame.fields.map((field) => field.name))
          .toEqual(["question_line", "wanted", ...(sourced ? call.sourced : call.plain), "length", "question_language"]);
        // The question stays the bare question; every other field is the one today's call sends.
        expect(frame.fields[0]!.content).toBe(Q);
        expect(frame.fields[1]!.content).toBe(WANTED);
        expect(frame.fields.filter((field) => field.name !== "wanted")).toEqual(readPromptFrame(today.packet).fields);
        expect(mine.packet.messages[0]!.content).toContain(` ${S} `);
        // The same stamps, seat, bounds and guided words as today's call.
        expect(besidePacket(mine)).toBe(besidePacket(today));
      });
    }

    it(`${call.name} without a length is refused, never sent`, async () => {
      let sent = 0;
      const gateway = { call: async () => { sent += 1; throw new Error("sent"); } } as unknown as ProviderGateway;
      const asked = call.name === "the review"
        ? new Judge(gateway).review({ ...SUBJECT, callSiteKey: "JUDGE:review:n1", edges: EDGES, wanted: WANTED })
        : call.name === "the single panel"
          ? new Judge(gateway).assess({ ...SUBJECT, callSiteKey: "JUDGE:panel:n1", wanted: WANTED })
          : new PanelPathJudge(gateway).assessPath({ runId: "r", subjectItemId: "w", callSiteKey: "k", questionLine: Q, pathRef: "b1",
            providerRef: "p", contractHash: "h", bound: BOUND, nodes: NODES, wanted: WANTED });
      await expect(asked).rejects.toMatchObject({ code: "JUDGE_RESULT_LEG_UNLENGTHED" });
      expect(sent).toBe(0);
    });
  }

  it("the review's fields are its two closed tables", async () => {
    const names = async (extra: Extra) => readPromptFrame((await review({ wanted: WANTED, length: GUIDE, ...extra })).packet).fields.map((f) => f.name);
    expect(await names({})).toEqual(REVIEW_ANSWER_MATERIAL_FIELDS);
    expect(await names({ citedExtract: CITED })).toEqual(REVIEW_ANSWER_SOURCES_MATERIAL_FIELDS);
    expect(Object.isFrozen(REVIEW_ANSWER_MATERIAL_FIELDS) && Object.isFrozen(REVIEW_ANSWER_SOURCES_MATERIAL_FIELDS)).toBe(true);
  });

  it("the grouped panel takes a recorded length's own words for its length", () => {
    const { framed, contractId } = framePanelPathCall({ runId: "r", questionLine: Q, lengthText: "about 60 words", pathRef: "b1",
      providerRef: "p", nodes: NODES, wanted: WANTED });
    expect(contractId).toBe("judge.panel.path.answer.v1");
    expect(readPromptFrame(framed.packet).fields.map((field) => field.name)).toEqual(["question_line", "wanted", "nodes", "length"]);
  });
});

/** Every shape of the three calls, as sent, with only the two random per-call marks replaced; `given` rides on each. */
async function everyShapeSent(given: Extra): Promise<string> {
  const sent: string[] = [];
  for (const call of CALLS) {
    for (const extra of [{}, { questionLanguage: RO }, { length: GUIDE }, { length: GUIDE, questionLanguage: RO },
      { length: GUIDE, citedExtract: CITED }, { length: GUIDE, citedExtract: CITED, questionLanguage: RO }] satisfies Extra[]) {
      const request = await call.ask({ ...extra, ...given });
      const frame = readPromptFrame(request.packet);
      expect(frame.fields.map((field) => field.name)).not.toContain("wanted");
      expect(frame.contractId).not.toContain(".answer.");
      sent.push(bytesOf(request.packet), besidePacket(request));
    }
  }
  return sha256(JSON.stringify(sent));
}
/** Taken on the code before the three calls knew `wanted`. */
const TODAYS_REQUESTS = "10f1683fe40688bdc8e51c2fe8781808f942f5191d8c57cadee2b954ee589796";

describe("a call without it", () => {
  it("is sent byte for byte as before this change (every shape of the three calls, pinned)", async () => {
    expect(await everyShapeSent({})).toBe(TODAYS_REQUESTS);
  });

  it.each([["empty", ""], ["only white space", "  \n"]])("a blank one (%s) is none: today's bytes, with and without sources, and no refusal without a length",
    async (_name, wanted) => {
      expect(await everyShapeSent({ wanted })).toBe(TODAYS_REQUESTS);
    });

  it("one that says something is sent exactly as given, its outer white space too", async () => {
    const wanted = `  ${WANTED}\n`;
    for (const call of CALLS) {
      const frame = readPromptFrame((await call.ask({ wanted, length: GUIDE })).packet);
      expect(frame.fields[1], call.name).toEqual({ name: "wanted", content: wanted });
    }
  });
});
