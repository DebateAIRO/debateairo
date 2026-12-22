import { describe, expect, it } from "vitest";
import { webPlannerSeats } from "../../apps/runner/src/web-planner.js";
import { webReaderOneLadder, webStepSeatsOf, webTopReaderCandidates } from "../../apps/runner/src/web-step.js";

/**
 * Who plans and reads in one run's web step (`webStepSeatsOf`). A run of several companies: exactly today's three pickers over every
 * configured member. A run admitted on the AIs of one company: only its own panel members, cheapest first; the first plans and reads,
 * the other model is the backup of both; readers 2 and 3 get no seat.
 */
type Member = Readonly<{ model: string; maker: string; providerRef: string }>;
const member = (model: string, maker: string, providerRef = `ref-${model}`): Member => Object.freeze({ model, maker, providerRef });
const HAIKU = member("claude-haiku-5-5", "Anthropic");
const GLM = member("zai-org/GLM-5.3-Flash", "Z.AI");
const DS = member("deepseek-ai/DeepSeek-V4.1-Flash-1017", "DeepSeek");
const DS_OLDER = member("deepseek-ai/DeepSeek-V4.1-Flash", "DeepSeek");
const LUNA = member("gpt-6-luna", "OpenAI");
const LUNA_NANO = member("openai/gpt-6-luna", "OpenAI");
const QWEN = member("Qwen/Qwen3.8-Flash", "Alibaba");
const MIMO = member("XiaomiMiMo/MiMo-V2.6-Pro", "Xiaomi");
const models = (seats: readonly Member[]) => seats.map((seat) => seat.model);

describe("webStepSeatsOf: a run of several companies", () => {
  const sets: readonly (readonly Member[])[] = [
    [DS, GLM, QWEN, HAIKU], [DS, GLM, QWEN], [DS, GLM], [DS, HAIKU], [HAIKU], [QWEN], [MIMO],
    [HAIKU, GLM, DS, LUNA, QWEN, MIMO], [LUNA_NANO, GLM, LUNA, DS], [DS_OLDER, DS, LUNA], []
  ];
  it("is today's three pickers, unchanged, over every member set the web tests use", () => {
    for (const members of sets) {
      for (const answered of [[], [DS.providerRef], [GLM.providerRef, DS.providerRef], [LUNA_NANO.providerRef]] as const) {
        const seats = webStepSeatsOf({ members, oneCompany: null, readerOneAnswered: answered, topReadersAnswered: answered });
        expect(seats.planners, models(members).join()).toEqual(webPlannerSeats(members));
        expect(seats.readersOne).toEqual(webReaderOneLadder(members, answered));
        expect(seats.topReaders).toEqual(webTopReaderCandidates(members, answered));
      }
    }
  });
  it("the answered lists left out: as given empty", () => {
    const members = [HAIKU, GLM, DS, LUNA];
    expect(webStepSeatsOf({ members, oneCompany: null })).toEqual(webStepSeatsOf({ members, oneCompany: null, readerOneAnswered: [], topReadersAnswered: [] }));
    expect(models(webStepSeatsOf({ members, oneCompany: null }).topReaders)).toEqual([DS.model, LUNA.model, GLM.model]);
  });
});

describe("webStepSeatsOf: a run of one company", () => {
  const everyone = [HAIKU, GLM, DS, DS_OLDER, LUNA, QWEN, MIMO];
  it("one model: it plans and reads, with no backup; readers 2 and 3 get no seat; nobody else, though every other company is configured", () => {
    for (const only of [HAIKU, LUNA, DS, MIMO, QWEN]) {
      const seats = webStepSeatsOf({ members: everyone, oneCompany: [only] });
      expect(seats).toEqual({ planners: [only], readersOne: [only], topReaders: [] });
    }
  });
  it("two models of the company: cheapest first (ties keep panel order), the other its backup, for the planner and reader 1 alike", () => {
    expect(webStepSeatsOf({ members: everyone, oneCompany: [DS, DS_OLDER] }))
      .toEqual({ planners: [DS, DS_OLDER], readersOne: [DS, DS_OLDER], topReaders: [] });
    expect(webStepSeatsOf({ members: everyone, oneCompany: [DS_OLDER, DS] }))
      .toEqual({ planners: [DS_OLDER, DS], readersOne: [DS_OLDER, DS], topReaders: [] });
    // A dearer model listed first in the panel still reads second.
    const dear = member("claude-sonnet-x", "Anthropic");
    expect(models(webStepSeatsOf({ members: everyone, oneCompany: [dear, HAIKU] }).readersOne)).toEqual([HAIKU.model, dear.model]);
  });
  it("a model the panel holds twice is one seat", () => {
    const again = member(DS.model, DS.maker, "ref-second-ds");
    expect(webStepSeatsOf({ members: everyone, oneCompany: [DS, again] })).toEqual({ planners: [DS], readersOne: [DS], topReaders: [] });
  });
  it("a resumed copy keeps a backup an earlier copy asked and got answered first, as reader 1's backup today", () => {
    const seats = webStepSeatsOf({ members: everyone, oneCompany: [DS, DS_OLDER], readerOneAnswered: [DS_OLDER.providerRef] });
    expect(seats.readersOne).toEqual([DS_OLDER, DS]);
    expect(seats.planners).toEqual([DS, DS_OLDER]);
    // Refs of other companies an earlier release asked are passed over: no AI of another company is seated.
    expect(webStepSeatsOf({ members: everyone, oneCompany: [DS], readerOneAnswered: [GLM.providerRef, HAIKU.providerRef], topReadersAnswered: [LUNA.providerRef] }))
      .toEqual({ planners: [DS], readersOne: [DS], topReaders: [] });
  });
  it("an empty company seats nobody (the step then says the part was not looked up)", () => {
    expect(webStepSeatsOf({ members: everyone, oneCompany: [] })).toEqual({ planners: [], readersOne: [], topReaders: [] });
  });
});
