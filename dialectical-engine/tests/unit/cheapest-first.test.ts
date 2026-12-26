// A rescue is tried cheapest first: when an AI's call ends badly, the AIs that may stand in are asked in the order of the price the
// estimate before Start knows for each (the reviewed model rows, shipped with the release), ties and unpriced models in the order
// given. A newer release may change a row, so where a run's record may hold a backup's answer, who an earlier copy already asked
// comes first: a resumed copy and a replay choose as the first run did.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { previewModelRow } from "@debateai/providers";
import { askedFirstThenCheapest, cheapestFirst } from "../../apps/runner/src/cheapest-first.js";

const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const QWEN = "Qwen/Qwen3.8-Flash";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const LUNA = "openai/gpt-6-luna";

const member = (model: string, ref = `ref:${model}`) => Object.freeze({ providerRef: ref, model });
const order = (members: readonly ReturnType<typeof member>[]) => cheapestFirst(members, (entry) => entry.model).map((entry) => entry.providerRef);
const sumOf = (model: string): bigint => previewModelRow(model)!.inputNanoUsdPerToken + previewModelRow(model)!.outputNanoUsdPerToken;

describe("cheapestFirst: the order a rescue is tried in", () => {
  it("by the reviewed row's price for a token in and a token out, the cheapest first", () => {
    const panel = [MIMO, DEEPSEEK, QWEN, HAIKU, GLM, LUNA].map((model) => member(model));
    const expected = [...panel].sort((left, right) => (sumOf(left.model) < sumOf(right.model) ? -1 : sumOf(left.model) > sumOf(right.model) ? 1 : 0))
      .map((entry) => entry.providerRef);
    expect(order(panel)).toEqual(expected);
    // The rows as shipped give: Qwen, Haiku, Luna, GLM, DeepSeek, MiMo.
    expect(order(panel)).toEqual([QWEN, HAIKU, LUNA, GLM, DEEPSEEK, MIMO].map((model) => `ref:${model}`));
  });

  it("ties keep the order given: two refs of one model stay as the panel lists them", () => {
    expect(order([member(GLM, "ref:glm-b"), member(GLM, "ref:glm-a"), member(QWEN)])).toEqual([`ref:${QWEN}`, "ref:glm-b", "ref:glm-a"]);
  });

  it("a model with no reviewed row (local and hosted runs) comes after every priced one, in the order given; none priced: the order given", () => {
    expect(order([member("local/relay-b"), member(DEEPSEEK), member("local/relay-a"), member(HAIKU)]))
      .toEqual([`ref:${HAIKU}`, `ref:${DEEPSEEK}`, "ref:local/relay-b", "ref:local/relay-a"]);
    expect(order([member("local/b"), member("local/a")])).toEqual(["ref:local/b", "ref:local/a"]);
    expect(cheapestFirst([{ providerRef: "x" }], () => undefined)).toEqual([{ providerRef: "x" }]);
  });

  it("the same candidates always come out the same, whatever order the call is made in (a resumed copy, a replay)", () => {
    const panel = [member(MIMO), member(GLM), member(QWEN), member(DEEPSEEK)];
    const first = order(panel);
    for (let copy = 0; copy < 3; copy += 1) expect(order(panel)).toEqual(first);
    // Its prices are the shipped rows', never a price list read at run time: the module reads nothing but the rows.
    const source = readFileSync(join(process.cwd(), "apps/runner/src/cheapest-first.ts"), "utf8");
    expect(source).toContain("previewModelRow(model)");
    expect(source).not.toMatch(/providerPrices|ProviderPriceMap|process\.env/u);
  });
});

describe("a run that already chose keeps its choice (askedFirstThenCheapest)", () => {
  it("who an earlier copy asked and got answered comes first, in the order asked; the others follow cheapest first", () => {
    const panel = [member(MIMO), member(DEEPSEEK), member(QWEN), member(GLM)];
    const ordered = (asked: readonly string[]) => askedFirstThenCheapest(panel, (entry) => entry.providerRef, (entry) => entry.model, asked)
      .map((entry) => entry.providerRef);
    expect(ordered([])).toEqual(order(panel));
    // An upload changed the rows so that Qwen sorts first; the earlier copy had asked MiMo, then DeepSeek: they keep their places.
    expect(ordered([`ref:${MIMO}`, `ref:${DEEPSEEK}`])).toEqual([`ref:${MIMO}`, `ref:${DEEPSEEK}`, `ref:${QWEN}`, `ref:${GLM}`]);
    // A ref asked twice counts once; a ref that is no candidate is passed over.
    expect(ordered([`ref:${GLM}`, "ref:gone", `ref:${GLM}`])).toEqual([`ref:${GLM}`, `ref:${QWEN}`, `ref:${DEEPSEEK}`, `ref:${MIMO}`]);
  });
});

describe("the rescues that read it", () => {
  const runner = readFileSync(join(process.cwd(), "apps/runner/src/index.ts"), "utf8");
  const webStep = readFileSync(join(process.cwd(), "apps/runner/src/web-step.ts"), "utf8");

  it("the rescues whose answers a record may hold: what was asked first, then cheapest first", () => {
    // A classic answer's backup writers and checkers: every member's calls go through the run's replay, so who an earlier copy asked
    // at the site and got answered comes first; the rest by the run's stored panel models.
    expect(runner).toContain("const askedHere = replayBook.answeredBy((key) => seatBaseCallSiteKey(key) === siteKey);");
    expect(runner).toContain("candidates: () => askedFirstThenCheapest(storyBackupCandidatesFrom({");
    expect(runner).toContain("(member) => panelModelIds.get(member.providerRef), askedHere),");
    expect(runner).toContain("const provider = replayingGateway(replayBook, maker.provider, () => keepAlive.assertMayCall(), structureReplay, waiveCalls, waiveMadeAgain);");
    // The stored panel: the models frozen with the run at Start.
    expect(runner).toContain("const storedModelOf = (ref: string): string | undefined => run.discoveredPanel.find((member) => member.provider_ref === ref)?.model_id;");
    // A path debate's main-answer backup writers and backup checkers, each by its own sites in its own record.
    expect(runner).toContain("candidates: Object.freeze(askedFirstThenCheapest(answerBackups.candidates, (candidate) => candidate.providerRef,");
    // A path's own answer the same way; both lists are the members', with whoever has an answer on record there and is away now.
    expect(runner).toContain("candidates: Object.freeze(askedFirstThenCheapest(pathBackups.candidates, (candidate) => candidate.providerRef,");
    expect(runner).toContain("const pathBackups = members === pathsFinalMembers ? pathsCheckerBackups : pathsCheckerBackupsOf(members);");
    // (A one-company debate keeps the writers' order with its own rule, and has no backup checker.)
    expect(runner).toContain("const writersAsked = mainAnswerBackupsOf(mainAnswerBook.answeredBy((key) => key.startsWith(\"COMPOSER:SYNTHESIZER:\")));");
    expect(runner).toContain("const backupsAnswered = mainAnswerBook.answeredBy((key) => firstCheckerKeyOfBackup(key) !== null)");
    expect(runner).toContain(": mainAnswerBackupsOf(backupsAnswered);");
    // A stand-in at pickup: who answered in that role on an earlier copy, then the sealed ref, then cheapest first.
    expect(runner).toContain("const inOrder = [...new Set([...answered.filter((ref) => ref !== pinnedRef && claimEligibleRef(ref)), ...sealedFirst,");
    // Reader 1's backup, from the run's record at reader 1's sites.
    expect(webStep).toContain("const backups = askedFirstThenCheapest(WEB_READER_ONE_BACKUP_MODELS.flatMap(");
    expect(runner.split("readerOneAnswered: replayBook.answeredBy(isWebReaderOneCallSiteKey),").length - 1).toBe(2);
  });
});
