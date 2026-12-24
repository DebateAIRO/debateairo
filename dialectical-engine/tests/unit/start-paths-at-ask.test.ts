/**
 * V4 start step, Task 33 (spec 2026-11-03 §4.2; read-d2, choose-d2; owner answer Q8 of 4 Nov): VERIFICATION AT START
 * AND THE AUTHOR RULE. `POST /v1/asks` carries the paths the person chose with the references signed at Next. The
 * verifier reads them back from the signed menu (or a dig's picks), checks every reference through Task 26b's
 * StartRefCheck, enforces How wide and Free's 3, and records who wrote each path: an AI's suggestion, an AI's combined
 * question, the person's edit or the person's own view.
 *
 * read-d2: the person may change the question on step 2 (answers flown in, words typed). Nothing is read again and the
 * paths are kept: the references are verified without comparing the question, all from one reading, and the verified set
 * says the question was edited, so the whole line is checked once at Start (Task 36). Answer Q8 ("Your rule, no time
 * limit"): nothing expires, and paths signed under an older settings version are kept as signed; only fewer allowed
 * paths are refused (START_PATHS_NARROWED) so the page can ask to combine or remove. A dig's picks become one path each.
 * Every question, path, pick and figure here is made up.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AskRequestSchema, StartListSchema, StartMenuSchema, type AskRequest, type DigPick, type DigSuggestion, type SignedStartList, type SignedStartMenu,
  type StartList, type StartMenu, type StartPathChoice, type StartPaths
} from "@debateai/contract";
import { digPathPlanOf, digStartPaths } from "../../apps/ui/lib/v4/digPathPlan.js";
import { suggestionPick } from "../../apps/ui/lib/v4/suggestions.js";
import { TypedDomainError, joinedPathWords } from "@debateai/kernel";
import type { DebateShapePlanKey, DebateShapeWidths } from "@debateai/register";
import {
  pathPlanCombineMembers, pathPlanFromMenu, pathPlanReduce, pathPlanRows, pathPlanToStartPaths, pathPlanToWrite, pathPlanWithOwnFrom, type PathPlan, type PathPlanAction
} from "../../apps/ui/lib/v4/pathPlan.js";
import type { DigPickAuthor } from "../../apps/api/src/dig-admission.js";
import type { QuestionLanguageLock } from "../../apps/api/src/question-language/decider.js";
import {
  digPathTitleOf, startQuestionCheckText, storedSetOf, verifyStartCheckAtAsk, verifyStartPathsAtAsk
} from "../../apps/api/src/start-paths-at-ask.js";
import {
  newStartStepKey, signStartCheck, signStartCombine, signStartList, signStartMenu, startDigTryRefOf, startMembersHash, startPickTextsHash, startPublicDigContextOf, type StartStepKey
} from "../../apps/api/src/start-step/signing.js";

const KEY = newStartStepKey();
const NOW = new Date("2026-11-04T10:00:00.000Z");
const FORTY_DAYS = 40 * 86_400_000;
const OWNER = "owner:44444444-4444-4444-8444-444444444444";
const OTHER_OWNER = "owner:55555555-5555-4555-8555-555555555555";
const BINDING = Object.freeze({ ownerScope: OWNER, planKey: "premium" as const, settingsVersion: 31 });
const WIDTHS: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 5, 7]), default: 5 });
const PARENT_RUN_ID = "77777777-7777-4777-8777-777777777777";

const Q = "Should Romania build new nuclear plants?";
const OTHER_Q = "Should Romania close its nuclear plants?";
const Q_EDITED = `${Q}\n\nUp to 2050.\nAnd what about jobs?`;

const LOCK: QuestionLanguageLock = Object.freeze({
  language: Object.freeze({ code: "en", name: "English" }), source: "ELD_SITE", siteLanguage: "en", rewriteAccepted: false,
  originalQuestionLine: null, trace: Object.freeze({ eld: null, fast: null, contractHash: null }), recordCode: "ELD_SITE", localReason: null
});

/* The made-up nuclear reading: two lists merged into one menu, a third list late. */
const WHY = "Made-up reason.";
const ANGLES = [
  { angle_id: "g1", kind: "ASKER_WORRY", label: "Costs to households" },
  { angle_id: "g2", kind: "PRACTICAL", label: "Keeping the lights on" },
  { angle_id: "g3", kind: "SPECIFIC", label: "Security" },
  { angle_id: "g4", kind: "GENERAL", label: "The wider energy plan" }
] as const;
const PT11_Q = "What would new nuclear plants cost households once the whole power system is counted?";
const vp = (viewpoint_id: string, title: string, question: string, angle_id: string) => ({ viewpoint_id, title, question, why: WHY, angle_id });
const PT11 = vp("pt11", "Whole-system costs", PT11_Q, "g1");
const PT12 = vp("pt12", "A calm winter week", "What happens to Romania's power in a cold winter week with little wind or sun?", "g2");
const PT13 = vp("pt13", "Grid reserves", "Does Romania hold enough reserve power for its hardest weeks?", "g2");
const PT14 = vp("pt14", "Imports of fuel", "Would new plants make Romania depend on imported fuel?", "g3");
const PT21 = vp("pt21", "Using less power first", "Would using less power first do more good than building new plants?", "g4");
const PT22 = vp("pt22", "Unproven designs", "Are the new reactor designs proven enough to build?", "g3");
const PT23 = vp("pt23", "Building delays", "How likely are long building delays, and who would pay for them?", "g1");
const PT24 = vp("pt24", "Jobs in the regions", "What would new plants mean for jobs in Romania's regions?", "g4");
const LIST1: StartList = StartListSchema.parse({ list_no: 1, angles: ANGLES, viewpoints: [PT11, PT12, PT13, PT14] });
const LIST2: StartList = StartListSchema.parse({ list_no: 2, angles: ANGLES, viewpoints: [PT21, PT22, PT23, PT24] });
const LIST3: StartList = StartListSchema.parse({ list_no: 3, angles: [ANGLES[1]], viewpoints: [
  vp("pt31", "Cooling water in hot summers", "Will rivers stay cool enough in hot summers to cool the plants?", "g2")] });

const KP02 = { title: "Keeping the lights on", question: "How would Romania keep the lights on through its hardest winter weeks?" };
const AS_QUESTION = "Should Romania keep its current reactors running longer instead of building new ones?";
const CD1 = { title: "Running today's reactors longer", question: "Would running today's reactors longer serve Romania better than building new ones?" };
const menuPath = (path_ref: string, title: string, question: string, viewpoint_ids: string[]) =>
  ({ path_ref, title, question, viewpoint_ids, put_together: viewpoint_ids.length > 1, is_new: false });
const MENU: StartMenu = StartMenuSchema.parse({
  menu_id: "nuclearMenuMadeUp00001", revision: 1, language: { code: "en", name: "English" }, angles: ANGLES,
  viewpoints: [...LIST1.viewpoints, ...LIST2.viewpoints].map((one) => ({ ...one, repeat_ids: [] })), repeats: [],
  paths: [
    menuPath("kp01", PT11.title, PT11.question, ["pt11"]),
    menuPath("kp02", KP02.title, KP02.question, ["pt12", "pt13"]),
    menuPath("kp03", PT14.title, PT14.question, ["pt14"]),
    menuPath("kp04", PT21.title, PT21.question, ["pt21"]),
    menuPath("kp05", PT22.title, PT22.question, ["pt22"]),
    menuPath("kp06", PT23.title, PT23.question, ["pt23"]),
    menuPath("kp07", PT24.title, PT24.question, ["pt24"])
  ],
  cards: [
    { card_id: "cd1", kind: "CHOICE_NOT_WEIGHED", sentence: "A choice you may not have weighed: keep today's reactors running longer.",
      new_path: CD1, fits_path_ref: null, as_question: AS_QUESTION },
    { card_id: "cd2", kind: "WHAT_WOULD_CHANGE_IT", sentence: "What would change the answer: much cheaper storage of power.",
      new_path: { title: "Cheaper storage", question: "Would much cheaper storage of power make new plants less needed?" },
      fits_path_ref: "kp01", as_question: null }
  ],
  suggestions: []
});

type Signing = Readonly<{ ownerScope: string; questionLine: string; planKey: DebateShapePlanKey; settingsVersion: number }>;
const SIGNED_FOR: Signing = Object.freeze({ ...BINDING, questionLine: Q });
const checkRef = (over: Partial<Signing> = {}) => signStartCheck(KEY, { ...SIGNED_FOR, ...over, lock: LOCK, originalQuestionLine: null });
/** The check of a reading whose language rewrite was accepted at Next: it binds the original line too. */
const REWRITE_ORIGINAL = "Ar trebui România să construiască centrale nucleare noi?";
const rewriteCheckRef = () => signStartCheck(KEY, { ...SIGNED_FOR, originalQuestionLine: REWRITE_ORIGINAL,
  lock: { ...LOCK, source: "CHOICE", rewriteAccepted: true, originalQuestionLine: REWRITE_ORIGINAL, recordCode: "CHOICE_USE_REWRITE" } });
const signedMenu = (over: Partial<Signing> = {}, menu: StartMenu = MENU): SignedStartMenu =>
  ({ menu, ref: signStartMenu(KEY, { ...SIGNED_FOR, ...over, menu }) });
const signedLate = (over: Partial<Signing> = {}): SignedStartList => ({ list: LIST3, ref: signStartList(KEY, { ...SIGNED_FOR, ...over, list: LIST3 }) });

/* The five paths the person shaped (How wide 5). */
const OWN_TEXT = "I worry about earthquakes near the plants.";
const COMBINED = { title: "Supply and imports", question: "Can Romania keep its power supplied without depending on imported fuel?" };
const combineRefOf = (members: readonly (typeof PT11)[], words = COMBINED) => signStartCombine(KEY, {
  ownerScope: OWNER, context: { kind: "MENU", menuId: MENU.menu_id }, title: words.title, question: words.question,
  membersHash: startMembersHash(members.map((one) => ({ viewpoint_id: one.viewpoint_id, pick_no: null, title: one.title, question: one.question })))
});
const P_KP01: StartPathChoice = { title: PT11.title, question: PT11.question, members: [{ viewpoint_id: "pt11" }] };
/** kp02's group, its members sent in the other order. */
const P_KP02_REVERSED: StartPathChoice = { ...KP02, members: [{ viewpoint_id: "pt13" }, { viewpoint_id: "pt12" }] };
const P_CARD: StartPathChoice = { ...CD1, members: [{ viewpoint_id: "cd1" }] };
const P_OWN: StartPathChoice = { title: "Earthquakes", question: OWN_TEXT, members: [{ own_text: OWN_TEXT }] };
const P_COMBINED: StartPathChoice = { ...COMBINED, members: [{ viewpoint_id: "pt14" }, { viewpoint_id: "pt21" }],
  combine_ref: combineRefOf([PT14, PT21]) };
const FIVE = [P_KP01, P_KP02_REVERSED, P_CARD, P_OWN, P_COMBINED] as const;
const AUTHORS = ["AI_SUGGESTION", "AI_SUGGESTION", "AI_SUGGESTION", "PERSON_OWN_VIEW", "AI_COMBINED"];
const one = (title: string, question: string, viewpointId: string): StartPathChoice => ({ title, question, members: [{ viewpoint_id: viewpointId }] });
const SEVEN = [P_KP01, P_KP02_REVERSED, P_CARD, P_OWN, P_COMBINED, one(PT22.title, PT22.question, "pt22"), one(PT23.title, PT23.question, "pt23")];

const baseAsk = (extra: Partial<AskRequest> = {}): AskRequest => ({ question_line: Q, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker:start", composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "start paths at ask",
  as_of: "2026-11-04T00:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [], ...extra });
const paths = (over: Partial<StartPaths> = {}, signing: Partial<Signing> = {}): StartPaths => ({
  source: "MENU", menu: signedMenu(signing), late_lists: [signedLate(signing)], paths: [...FIVE], width: 5, chosen_by: "PERSON", ...over });
/** A Start from the reading of Q: its check and its chosen paths; `signing` moves every reference's binding at once. */
const ask = (extra: Partial<AskRequest> = {}, over: Partial<StartPaths> = {}, signing: Partial<Signing> = {}): AskRequest =>
  baseAsk({ start_check: { ref: checkRef(signing) }, start_paths: paths(over, signing), ...extra });

/** The same Start without its check (an old or broken page): the reading is then the menu's. */
const withoutCheck = (request: AskRequest): AskRequest => {
  const { start_check: _check, ...rest } = request;
  void _check;
  return rest;
};

type VerifyInput = Parameters<typeof verifyStartPathsAtAsk>[0];
const verify = (request: AskRequest, over: Partial<VerifyInput> = {}) => verifyStartPathsAtAsk({ key: KEY, ownerScope: OWNER, ask: request,
  planKey: "premium", settingsVersion: 31, widths: WIDTHS, dig: null, now: NOW, ...over });
const codeOf = (run: () => unknown): string => {
  try { run(); } catch (error) { return error instanceof TypedDomainError ? error.code : `UNTYPED:${String(error)}`; }
  return "NO_THROW";
};
/** One character of the signature changed. */
const flippedMac = (ref: string) => `${ref.slice(0, -2)}${ref.at(-2) === "A" ? "B" : "A"}${ref.at(-1)!}`;

/* A dig of a debate: two picks, the second the person's own view. */
const P1: DigPick = { kind: "CONTRADICTING", suggestion_id: "sg-1", place: "w", text: "Who pays if building runs years late?" };
const P2: DigPick = { kind: "OWN_VIEW", suggestion_id: null, place: "w", text: OWN_TEXT };
const dig = Object.freeze({ parentRunId: PARENT_RUN_ID, picks: Object.freeze([P1, P2]),
  pickAuthors: Object.freeze(["AI_SUGGESTION", "PERSON_OWN_VIEW"] as DigPickAuthor[]) });
const digAsk = (extra: Partial<AskRequest> = {}): AskRequest =>
  baseAsk({ parent: { parent_run_id: PARENT_RUN_ID, places: [], mode: "quick", picks: [P1, P2] }, ...extra });
const P_PICK1: StartPathChoice = { title: "Building delays", question: P1.text, members: [{ pick_no: 1 }] };
const P_PICK2: StartPathChoice = { title: "Earthquakes", question: P2.text, members: [{ pick_no: 2 }] };
const EIGHT_PICKS = Object.freeze(Array.from({ length: 8 }, (_, index): DigPick =>
  ({ kind: "OWN_VIEW", suggestion_id: null, place: "w", text: `Made-up pick ${index + 1}?` })));
const EIGHT_AUTHORS = Object.freeze(EIGHT_PICKS.map((): DigPickAuthor => "PERSON_OWN_VIEW"));

afterEach(() => {
  vi.useRealTimers();
});

describe("verifyStartPathsAtAsk: the paths signed at Next, read back at Start (spec 2026-11-03 §4.2)", () => {
  it("reads each path from the signed menu, in the person's order, b1 first", () => {
    const v = verify(ask());
    expect(v.paths[0]).toEqual({ pathId: "b1", pathNo: 1, author: "AI_SUGGESTION", title: "Whole-system costs", question: PT11_Q,
      viewpoints: [{ viewpointId: "pt11", pickNo: null, title: "Whole-system costs", question: PT11_Q, own: false }], ownWords: [] });
    expect(v.questionEdited).toBe(false);
    expect(v.paths.map((path) => path.pathId)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
    expect(v.paths.map((path) => path.pathNo)).toEqual([1, 2, 3, 4, 5]);
    expect(v).toMatchObject({ source: "MENU", width: 5, chosenBy: "PERSON", carryOnToReport: false, questionSwap: null,
      menu: { menu: MENU, lateLists: [LIST3] } });
  });

  it("the canonical members: a viewpoint's words, a card's new path, the person's own words", () => {
    const v = verify(ask());
    expect(v.paths[1]!.viewpoints).toEqual([
      { viewpointId: "pt13", pickNo: null, title: PT13.title, question: PT13.question, own: false },
      { viewpointId: "pt12", pickNo: null, title: PT12.title, question: PT12.question, own: false }]);
    expect(v.paths[2]!.viewpoints).toEqual([{ viewpointId: "cd1", pickNo: null, title: CD1.title, question: CD1.question, own: false }]);
    expect(v.paths[3]!.viewpoints).toEqual([{ viewpointId: null, pickNo: null, title: null, question: OWN_TEXT, own: true }]);
  });

  describe("who wrote each path (first match)", () => {
    it("kp02's group reversed, a card and a menu path are the AIs'; the own text is the person's; a verifying combine_ref is AI_COMBINED", () => {
      expect(verify(ask()).paths.map((path) => path.author)).toEqual(AUTHORS);
    });

    it("a group in the person's own wording is PERSON_EDITED", () => {
      const v = verify(ask({}, { paths: [P_KP01, { ...P_KP02_REVERSED, title: "Winter weeks" }] }));
      expect(v.paths.map((path) => path.author)).toEqual(["AI_SUGGESTION", "PERSON_EDITED"]);
      expect(v.paths[1]!.ownWords).toEqual(["Winter weeks", KP02.question]);
    });

    it("one viewpoint with its own words is the AI's (a viewpoint split out of its group)", () => {
      const v = verify(ask({}, { paths: [one(PT12.title, PT12.question, "pt12"), one(PT13.title, PT13.question, "pt13")] }));
      expect(v.paths.map((path) => path.author)).toEqual(["AI_SUGGESTION", "AI_SUGGESTION"]);
    });

    it("a menu path's words over its viewpoints and one more are the person's (a viewpoint added into the AIs' group)", () => {
      const widened: StartPathChoice = { ...KP02, members: [{ viewpoint_id: "pt12" }, { viewpoint_id: "pt13" }, { viewpoint_id: "pt14" }] };
      const v = verify(ask({}, { paths: [widened], width: 3 }));
      expect(v.paths[0]!.author).toBe("PERSON_EDITED");
      expect(v.paths[0]!.ownWords).toEqual([KP02.title, KP02.question]);
      expect(codeOf(() => verify(ask({}, { paths: [widened], width: 3, chosen_by: "AIS" })))).toBe("START_PATHS_INVALID");
    });

    it("a card in other words, or a menu path's members under another path's words, are the person's", () => {
      const v = verify(ask({}, { paths: [{ ...P_CARD, title: "Older reactors" }, { ...P_KP01, title: KP02.title, question: KP02.question }] }));
      expect(v.paths.map((path) => path.author)).toEqual(["PERSON_EDITED", "PERSON_EDITED"]);
    });

    it("edited after combining: the AI's words changed, so the combine_ref no longer verifies and the path is PERSON_EDITED", () => {
      const v = verify(ask({}, { paths: [{ ...P_COMBINED, title: "Fuel from abroad" }] }));
      expect(v.paths[0]!.author).toBe("PERSON_EDITED");
      expect(v.paths[0]!.ownWords).toEqual(["Fuel from abroad", COMBINED.question]);
    });

    it("a combine_ref over other members, or another person's, falls through to PERSON_EDITED (never a refusal)", () => {
      const otherMembers = { ...P_COMBINED, combine_ref: combineRefOf([PT14, PT22]) };
      const otherPerson = { ...P_COMBINED, combine_ref: signStartCombine(KEY, { ownerScope: OTHER_OWNER,
        context: { kind: "MENU", menuId: MENU.menu_id }, ...COMBINED,
        membersHash: startMembersHash([PT14, PT21].map((m) => ({ viewpoint_id: m.viewpoint_id, pick_no: null, title: m.title, question: m.question }))) }) };
      expect(verify(ask({}, { paths: [otherMembers] })).paths[0]!.author).toBe("PERSON_EDITED");
      expect(verify(ask({}, { paths: [otherPerson] })).paths[0]!.author).toBe("PERSON_EDITED");
    });

    it("an AI-combined path with the person's own words in it keeps only those words as theirs", () => {
      const ownMember = { viewpoint_id: null, pick_no: null, title: null, question: "Fish?" };
      const ref = signStartCombine(KEY, { ownerScope: OWNER, context: { kind: "MENU", menuId: MENU.menu_id }, ...COMBINED,
        membersHash: startMembersHash([{ viewpoint_id: "pt14", pick_no: null, title: PT14.title, question: PT14.question }, ownMember]) });
      const v = verify(ask({}, { paths: [{ ...COMBINED, members: [{ own_text: "Fish?" }, { viewpoint_id: "pt14" }], combine_ref: ref }] }));
      expect(v.paths[0]).toMatchObject({ author: "AI_COMBINED", ownWords: ["Fish?"] });
      expect(v.paths[0]!.viewpoints[0]).toEqual({ viewpointId: null, pickNo: null, title: null, question: "Fish?", own: true });
    });

    describe("an AI's words for linked paths that are all the person's own, written on another list for the same question", () => {
      const FISH = "Do the plants harm the fish in the Danube?";
      const own = (question: string) => ({ viewpoint_id: null, pick_no: null, title: null, question });
      type Combine = Parameters<typeof signStartCombine>[1];
      const OLD_LIST = { kind: "MENU", menuId: "o".repeat(22) } as const;
      const refOf = (over: Partial<Combine> = {}) => signStartCombine(KEY, { ownerScope: OWNER, context: OLD_LIST, ...COMBINED, questionLine: Q,
        membersHash: startMembersHash([own(OWN_TEXT), own(FISH)]), ...over });
      const linked = (over: Partial<StartPathChoice> = {}): StartPathChoice =>
        ({ ...COMBINED, members: [{ own_text: OWN_TEXT }, { own_text: FISH }], combine_ref: refOf(), ...over });
      const read = (path: StartPathChoice) => verify(ask({}, { paths: [path], width: 3 })).paths[0]!;
      const authorOf = (path: StartPathChoice) => read(path).author;

      it("are the AI's, whichever way round the two are sent", () => {
        expect(authorOf(linked())).toBe("AI_COMBINED");
        expect(authorOf(linked({ members: [{ own_text: FISH }, { own_text: OWN_TEXT }] }))).toBe("AI_COMBINED");
      });

      it("only who wrote them is said differently: every other word kept and checked is what it is without the reference", () => {
        const { combine_ref: _ref, ...without } = linked();
        void _ref;
        const named = verify(ask({}, { paths: [linked()], width: 3 }));
        const unnamed = verify(ask({}, { paths: [without], width: 3 }));
        expect(unnamed.paths[0]!.author).toBe("PERSON_EDITED");
        expect(named).toEqual({ ...unnamed, paths: [{ ...unnamed.paths[0]!, author: "AI_COMBINED" }] });
        expect(named.ownWords).toEqual([COMBINED.title, COMBINED.question, OWN_TEXT, FISH]);
        const checked = (ownWords: readonly string[]) => startQuestionCheckText({ questionLine: Q, purposeLines: undefined, ownWords,
          startCheckVerified: true, questionEdited: false });
        expect(checked(named.ownWords)).toBe([COMBINED.title, COMBINED.question, OWN_TEXT, FISH].join("\n"));
      });

      it.each<[string, StartPathChoice]>([
        ["another person's", linked({ combine_ref: refOf({ ownerScope: OTHER_OWNER }) })],
        ["the same person's, for another question", linked({ combine_ref: refOf({ questionLine: "Should Romania build more wind farms?" }) })],
        ["one that names no question", linked({ combine_ref: signStartCombine(KEY, { ownerScope: OWNER, context: OLD_LIST, ...COMBINED,
          membersHash: startMembersHash([own(OWN_TEXT), own(FISH)]) }) })],
        ["one letter of the question changed", linked({ question: `${COMBINED.question.slice(0, -2)}s?` })],
        ["one letter of the title changed", linked({ title: `${COMBINED.title}.` })],
        ["one letter of an own path changed", linked({ members: [{ own_text: OWN_TEXT }, { own_text: `${FISH}?` }] })],
        ["an own path left out", linked({ members: [{ own_text: OWN_TEXT }, { own_text: "Another worry of mine." }] })],
        ["written over a dig", linked({ combine_ref: refOf({ context: { kind: "DIG", parentRunId: PARENT_RUN_ID } }) })],
        ["signed with another key", linked({ combine_ref: flippedMac(refOf()) })]
      ])("never pass for others: %s", (_name, path) => {
        expect(authorOf(path)).toBe("PERSON_EDITED");
      });

      it("never with a path of a list among them, sent as it is or under the person's name", () => {
        const pt14 = { viewpoint_id: "pt14", pick_no: null, title: PT14.title, question: PT14.question };
        const ref = refOf({ membersHash: startMembersHash([own(OWN_TEXT), pt14]) });
        expect(authorOf(linked({ members: [{ own_text: OWN_TEXT }, { viewpoint_id: "pt14" }], combine_ref: ref }))).toBe("PERSON_EDITED");
        expect(authorOf(linked({ members: [{ own_text: OWN_TEXT }, { own_text: PT14.question }], combine_ref: ref }))).toBe("PERSON_EDITED");
        // The other way round: signed for the person's own words, sent with the list's path that says the same.
        const same = refOf({ membersHash: startMembersHash([own(OWN_TEXT), own(PT14.question)]) });
        expect(authorOf(linked({ members: [{ own_text: OWN_TEXT }, { own_text: PT14.question }], combine_ref: same }))).toBe("AI_COMBINED");
        expect(authorOf(linked({ members: [{ own_text: OWN_TEXT }, { viewpoint_id: "pt14" }], combine_ref: same }))).toBe("PERSON_EDITED");
      });

      it("one own path alone stays the person's own view", () => {
        const ref = refOf({ membersHash: startMembersHash([own(OWN_TEXT)]) });
        expect(authorOf({ ...COMBINED, members: [{ own_text: OWN_TEXT }], combine_ref: ref })).toBe("PERSON_OWN_VIEW");
      });
    });

    it("ownWords: the person's paths give their title, question and own text (once each); the set adds them up", () => {
      const v = verify(ask());
      expect(v.paths[3]!.ownWords).toEqual(["Earthquakes", OWN_TEXT]);
      expect(v.paths[4]!.ownWords).toEqual([]);
      expect(v.ownWords).toEqual(["Earthquakes", OWN_TEXT]);
    });

    it("chosen by the AIs: every path must be an AI suggestion", () => {
      expect(verify(ask({}, { paths: [P_KP01, P_KP02_REVERSED, P_CARD], width: 3, chosen_by: "AIS" })).chosenBy).toBe("AIS");
    });

    /*
     * Task 33b (spec §7 "A path you added or rewrote is your own words"; the coordinator's ruling of 5 Nov on Task 63's
     * review): when the AI combine fails, or Start comes while it is being written, the page sends the code-joined words
     * of the viewpoints (joinedPathWords) with no combine_ref. The server joins the signed menu's own texts the same way:
     * the same words are the AIs' (AI_COMBINED), never the person's; a word changed, or a join the menu cannot vouch for,
     * stays the person's.
     */
    describe("code-joined AI words (Task 33b)", () => {
      const JOINED = joinedPathWords([PT14, PT21]);
      const P_JOINED: StartPathChoice = { ...JOINED, members: [{ viewpoint_id: "pt14" }, { viewpoint_id: "pt21" }] };
      const authorOfOne = (path: StartPathChoice): string => verify(ask({}, { paths: [path], width: 3 })).paths[0]!.author;
      /** The page's plan of MENU after these actions, as Start sends it, verified. */
      const pageStart = (...actions: PathPlanAction[]) => {
        let plan: PathPlan = pathPlanFromMenu(MENU, 5, false);
        for (const action of actions) plan = pathPlanReduce(plan, action).plan;
        return { plan, verified: verify(ask({}, { paths: [...pathPlanToStartPaths(plan)], width: plan.width })) };
      };

      it("(b) two menu viewpoints under their joined words, no combine_ref: AI_COMBINED, and no title or question is the person's", () => {
        expect(JOINED).toEqual({ title: "Imports of fuel · Using less power first",
          question: `1. ${PT14.question}\n2. ${PT21.question}` });
        const v = verify(ask({}, { paths: [P_KP01, P_JOINED], width: 3 }));
        expect(v.paths[1]).toMatchObject({ author: "AI_COMBINED", ...JOINED, ownWords: [] });
        expect(v.ownWords).toEqual([]);
        const withCard: StartPathChoice = { ...joinedPathWords([PT14, CD1]), members: [{ viewpoint_id: "pt14" }, { viewpoint_id: "cd1" }] };
        expect(authorOfOne(withCard)).toBe("AI_COMBINED");
      });

      it("(c) the same path with one word changed by the person: PERSON_EDITED, as before", () => {
        const changed: StartPathChoice = { ...P_JOINED, question: JOINED.question.replace("imported fuel", "fuel from abroad") };
        const v = verify(ask({}, { paths: [changed], width: 3 }));
        expect(v.paths[0]).toMatchObject({ author: "PERSON_EDITED", ownWords: [JOINED.title, changed.question] });
        expect(authorOfOne({ ...P_JOINED, title: "Fuel and saving power" })).toBe("PERSON_EDITED");
      });

      it("(d) a join of texts the signed menu does not hold (a client's own join) is the person's: the server cannot vouch for it", () => {
        const forged = joinedPathWords([{ title: PT14.title, question: "Would new plants make Romania depend on fuel bought abroad?" }, PT21]);
        expect(authorOfOne({ ...forged, members: P_JOINED.members })).toBe("PERSON_EDITED");
        expect(authorOfOne({ ...JOINED, members: [{ viewpoint_id: "pt14" }, { viewpoint_id: "pt22" }] })).toBe("PERSON_EDITED");
        expect(authorOfOne({ ...JOINED, members: [{ viewpoint_id: "pt21" }, { viewpoint_id: "pt14" }] })).toBe("PERSON_EDITED");
        // The person's own words joined in are theirs; and one viewpoint is never joined by the page.
        const withOwn = joinedPathWords([PT14, { title: OWN_TEXT, question: OWN_TEXT }]);
        expect(authorOfOne({ ...withOwn, members: [{ viewpoint_id: "pt14" }, { own_text: OWN_TEXT }] })).toBe("PERSON_EDITED");
        expect(authorOfOne({ ...joinedPathWords([PT14]), members: [{ viewpoint_id: "pt14" }] })).toBe("PERSON_EDITED");
      });

      it("(e) the page's fallback path, as pathPlanToStartPaths sends it, verifies as AI_COMBINED; so does a path still being written", () => {
        const combine: PathPlanAction[] = [{ type: "SELECT", key: "kp03" }, { type: "SELECT", key: "kp04" }, { type: "COMBINE_SELECTED" }];
        const writing = pageStart(...combine);
        expect(writing.plan.paths[2]).toMatchObject({ wording: "WRITING", combineRef: null, ...JOINED });
        expect(writing.verified.paths.map((path) => path.author)).toEqual(["AI_SUGGESTION", "AI_SUGGESTION", "AI_COMBINED", "AI_SUGGESTION"]);
        const fallback = pageStart(...combine, { type: "COMBINE_FAILED", key: writing.plan.paths[2]!.key });
        expect(fallback.plan.paths[2]).toMatchObject({ wording: "FALLBACK", combineRef: null, ...JOINED });
        expect(fallback.verified.paths[2]).toMatchObject({ author: "AI_COMBINED", ...JOINED, ownWords: [] });
        expect(fallback.verified.ownWords).toEqual([]);
        const card = pageStart({ type: "USE_CARD", cardId: "cd2", intoPathKey: "kp01" });
        expect(card.plan.paths[0]).toMatchObject({ wording: "WRITING", combineRef: null });
        expect(card.verified.paths[0]!.author).toBe("AI_COMBINED");
      });
    });
  });

  describe("read-d2: the question edited on step 2 keeps the paths", () => {
    it("check, lists and menu signed for Q; the line sent with answers and words added: verified, the same paths and authors", () => {
      const edited = verify(ask({ question_line: Q_EDITED }));
      expect(edited.questionEdited).toBe(true);
      expect(edited.paths.map((path) => path.pathId)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
      expect(edited.paths.map((path) => path.author)).toEqual(verify(ask({})).paths.map((path) => path.author));
    });

    it("spaces around the line are not an edit", () => {
      expect(verify(ask({ question_line: `  ${Q}  ` })).questionEdited).toBe(false);
    });

    it("a question swap: the card's as_question sent unchanged is not an edit; with words added it is, and still verifies", () => {
      const kept: StartPathChoice = { title: "My first question", question: Q, members: [{ own_text: Q }] };
      const swapped = (line: string) => ask({ question_line: line }, { paths: [kept, P_KP01, P_KP02_REVERSED],
        width: 3, question_swap: { card_id: "cd1", original_question_line: Q } });
      const plain = verify(swapped(AS_QUESTION));
      expect(plain.questionEdited).toBe(false);
      expect(plain.questionSwap).toEqual({ originalQuestionLine: Q });
      expect(plain.paths.map((path) => path.author)).toEqual(["PERSON_OWN_VIEW", "AI_SUGGESTION", "AI_SUGGESTION"]);
      const added = verify(swapped(`${AS_QUESTION}\n\nUp to 2050.`));
      expect(added.questionEdited).toBe(true);
      expect(added.paths).toEqual(plain.paths);
    });
  });

  describe("answer Q8: no time limit, and a site update keeps the paths", () => {
    it("references signed under version 30 and verified with the binding at 31: the same paths and authors", () => {
      const moved = verify(ask({}, {}, { settingsVersion: 30 }));
      expect(moved.paths).toEqual(verify(ask()).paths);
      expect(moved.width).toBe(5);
    });

    it("references 40 days old (fake clock) verify; nothing is EXPIRED", () => {
      const request = ask();
      vi.useFakeTimers({ toFake: ["Date"], now: NOW });
      vi.setSystemTime(new Date(NOW.getTime() + FORTY_DAYS));
      expect(verify(request, { now: new Date() }).paths.map((path) => path.author)).toEqual(AUTHORS);
    });

    it("7 paths at width 7 signed under 30, the binding at 31 allowing at most 5: START_PATHS_NARROWED", () => {
      const narrow = { widths: { options: [3, 5], default: 5 } };
      expect(codeOf(() => verify(ask({}, { paths: SEVEN, width: 7 }, { settingsVersion: 30 }), narrow))).toBe("START_PATHS_NARROWED");
      const five = verify(ask({}, { paths: SEVEN.slice(0, 5), width: 7 }, { settingsVersion: 30 }), narrow);
      expect(five.width).toBe(7);
      expect(five.paths).toHaveLength(5);
    });

    it("Free with 4 paths after a version move: START_PATHS_NARROWED (Free looks into 3 at most, whatever the row says)", () => {
      expect(codeOf(() => verify(ask({}, { paths: SEVEN.slice(0, 4), width: 5 }, { planKey: "free", settingsVersion: 30 }),
        { planKey: "free", widths: { options: [3, 5, 7], default: 5 } }))).toBe("START_PATHS_NARROWED");
    });

    it("after a version move the paths still fit their own width: more paths than width is TOO_MANY", () => {
      expect(codeOf(() => verify(ask({}, { paths: SEVEN.slice(0, 5), width: 3 }, { settingsVersion: 30 })))).toBe("START_PATHS_TOO_MANY");
    });

    it("the same version: a width the plan does not offer is TOO_MANY (unchanged)", () => {
      expect(codeOf(() => verify(ask({}, { paths: SEVEN.slice(0, 4), width: 4 })))).toBe("START_PATHS_TOO_MANY");
      expect(codeOf(() => verify(ask({}, { paths: SEVEN, width: 7 }), { widths: { options: [3, 5], default: 5 } }))).toBe("START_PATHS_TOO_MANY");
    });
  });

  describe("refusals", () => {
    it.each([
      ["width 4", () => verify(ask({}, { paths: SEVEN.slice(0, 4), width: 4 }))],
      ["six paths at width 5", () => verify(ask({}, { paths: SEVEN.slice(0, 6), width: 5 }))],
      ["free with 4 paths, whatever the row says", () => verify(ask({}, { paths: SEVEN.slice(0, 4), width: 5 }, { planKey: "free" }),
        { planKey: "free", widths: { options: [3, 5, 7], default: 5 } })]
    ])("TOO_MANY: %s", (_name, run) => {
      expect(codeOf(run)).toBe("START_PATHS_TOO_MANY");
    });

    const revised: StartMenu = { ...MENU, paths: MENU.paths.map((path) => path.path_ref === "kp01" ? { ...path, title: "Costs" } : path) };
    it.each([
      ["pt99, no viewpoint of the menu", () => verify(ask({}, { paths: [one("Unknown", "Unknown?", "pt99")], width: 3 }))],
      ["pt31, a late list's viewpoint the menu does not show", () => verify(ask({}, { paths: [one("Cooling", "Cooling?", "pt31")], width: 3 }))],
      ["a duplicate member (pt11 in two paths)", () => verify(ask({}, { paths: [P_KP01, { ...P_COMBINED, members: [{ viewpoint_id: "pt11" }] }], width: 3 }))],
      ["a duplicate member (pt12 twice in one path)", () => verify(ask({}, { paths: [{ ...KP02, members: [{ viewpoint_id: "pt12" }, { viewpoint_id: "pt12" }] }], width: 3 }))],
      ["the same own words twice", () => verify(ask({}, { paths: [P_OWN, { ...P_OWN, title: "Again" }], width: 3 }))],
      ["a pick_no on a MENU", () => verify(ask({}, { paths: [{ ...P_KP01, members: [{ pick_no: 1 }] }], width: 3 }))],
      ["a MENU without its menu", () => verify(ask({}, { menu: undefined as unknown as SignedStartMenu }))],
      ["a MENU on a dig", () => verify(ask(), { dig })],
      ["DIG_PICKS with a menu", () => verify(digAsk({ start_paths: { source: "DIG_PICKS", menu: signedMenu(), paths: [P_PICK1], width: 1,
        chosen_by: "PERSON" } }), { dig })],
      ["DIG_PICKS without a dig", () => verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: [P_PICK1], width: 1, chosen_by: "PERSON" } }))],
      ["a viewpoint on DIG_PICKS", () => verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: [P_KP01], width: 1, chosen_by: "PERSON" } }), { dig })],
      ["a pick the dig does not have (pick 3 of 2)", () => verify(digAsk({ start_paths: { source: "DIG_PICKS",
        paths: [{ ...P_PICK1, members: [{ pick_no: 3 }] }], width: 1, chosen_by: "PERSON" } }), { dig })],
      ["a revised menu (its words changed after signing)", () => verify(ask({}, { menu: { menu: revised, ref: signedMenu().ref } }))],
      ["chosen by the AIs with an edited path", () => verify(ask({}, { paths: [P_KP01, { ...P_KP02_REVERSED, title: "Winter weeks" }, P_CARD],
        width: 3, chosen_by: "AIS" }))],
      ["chosen by the AIs with the person's own path", () => verify(ask({}, { paths: [P_KP01, P_OWN, P_CARD], width: 3, chosen_by: "AIS" }))],
      ["a swap card not in the menu", () => verify(ask({ question_line: AS_QUESTION }, { question_swap: { card_id: "cd3", original_question_line: Q } }))],
      ["a swap card with no question", () => verify(ask({ question_line: AS_QUESTION }, { question_swap: { card_id: "cd2", original_question_line: Q } }))],
      ["a tampered late list ref", () => verify(ask({}, { late_lists: [{ list: LIST3, ref: flippedMac(signedLate().ref) }] }))],
      ["a tampered menu ref", () => verify(ask({}, { menu: { menu: MENU, ref: flippedMac(signedMenu().ref) } }))],
      ["a tampered check ref", () => verify(ask({ start_check: { ref: flippedMac(checkRef()) } }))],
      ["another person's references", () => verify(ask({}, {}, { ownerScope: OTHER_OWNER }))],
      ["another person's check beside this person's menu and late list", () =>
        verify(ask({ start_check: { ref: checkRef({ ownerScope: OTHER_OWNER }) } }))]
    ])("INVALID: %s", (_name, run) => {
      expect(codeOf(run)).toBe("START_PATHS_INVALID");
    });

    it.each([
      ["a late list of another reading (its ref carries another question)", () => verify(ask({}, { late_lists: [signedLate({ questionLine: OTHER_Q })] }))],
      ["the same, on a line edited on step 2", () => verify(ask({ question_line: Q_EDITED }, { late_lists: [signedLate({ questionLine: OTHER_Q })] }))],
      ["a menu of another reading", () => verify(ask({ question_line: Q_EDITED }, { menu: signedMenu({ questionLine: OTHER_Q }) }))],
      ["a list signed under another settings version than its check (one reading)", () =>
        verify(ask({}, { late_lists: [signedLate({ settingsVersion: 30 })] }))],
      ["a menu signed under another settings version than its check", () => verify(ask({}, { menu: signedMenu({ settingsVersion: 32 }) }))],
      ["planKey plus for refs signed premium", () => verify(ask(), { planKey: "plus" })],
      ["a check signed for another plan beside this plan's menu and late list", () =>
        verify(ask({ start_check: { ref: checkRef({ planKey: "plus" }) } }))],
      ["a check of an accepted rewrite sent without its original line", () => verify(ask({ start_check: { ref: rewriteCheckRef() } }))],
      ["a swap whose original does not hash to the check's question", () =>
        verify(ask({ question_line: AS_QUESTION }, { question_swap: { card_id: "cd1", original_question_line: OTHER_Q } }))]
    ])("STALE: %s", (_name, run) => {
      expect(codeOf(run)).toBe("START_PATHS_STALE");
    });
  });

  it("the check is verified too: a reading whose rewrite was accepted verifies with its original line sent", () => {
    const v = verify(ask({ start_check: { ref: rewriteCheckRef(), original_question_line: REWRITE_ORIGINAL } }));
    expect(v.paths.map((path) => path.author)).toEqual(AUTHORS);
    expect(v.questionEdited).toBe(false);
  });

  describe("without a check: the reading is the menu's", () => {
    it("verifies, and the line sent as read is not an edit", () => {
      const v = verify(withoutCheck(ask()));
      expect(v.paths.map((path) => path.author)).toEqual(AUTHORS);
      expect(v.questionEdited).toBe(false);
      expect(verify(withoutCheck(ask({ question_line: Q_EDITED }))).questionEdited).toBe(true);
    });
  });

  it("carries on to the report only when asked, and never on a dig", () => {
    expect(verify(ask({ carry_on_to_report: true })).carryOnToReport).toBe(true);
    expect(verify(digAsk({ carry_on_to_report: true }), { dig }).carryOnToReport).toBe(false);
  });

  describe("a dig's picks", () => {
    it("DIG_PICKS: each pick resolves to its text, and a pick sent as written keeps its author", () => {
      const v = verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: [P_PICK1, P_PICK2], width: 2, chosen_by: "PERSON" } }), { dig });
      expect(v.width).toBe(2);
      expect(v.paths).toEqual([
        { pathId: "b1", pathNo: 1, author: "AI_SUGGESTION", title: "Building delays", question: P1.text,
          viewpoints: [{ viewpointId: null, pickNo: 1, title: null, question: P1.text, own: false }], ownWords: [] },
        { pathId: "b2", pathNo: 2, author: "PERSON_OWN_VIEW", title: "Earthquakes", question: OWN_TEXT,
          viewpoints: [{ viewpointId: null, pickNo: 2, title: null, question: OWN_TEXT, own: true }], ownWords: ["Earthquakes", OWN_TEXT] }]);
      expect(v).toMatchObject({ source: "DIG_PICKS", menu: null, questionSwap: null, questionEdited: false, ownWords: ["Earthquakes", OWN_TEXT] });
    });

    it("DIG_PICKS: a pick in other words is the person's; picks combined by the AI over the dig verify as AI_COMBINED", () => {
      const ref = signStartCombine(KEY, { ownerScope: OWNER, context: { kind: "DIG", parentRunId: PARENT_RUN_ID }, ...COMBINED,
        membersHash: startMembersHash([1, 2].map((no) => ({ viewpoint_id: null, pick_no: no, title: null, question: [P1, P2][no - 1]!.text }))) });
      const v = verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: [{ ...COMBINED, members: [{ pick_no: 2 }, { pick_no: 1 }], combine_ref: ref }],
        width: 1, chosen_by: "PERSON" } }), { dig });
      expect(v.paths[0]).toMatchObject({ author: "AI_COMBINED", ownWords: [] });
      expect(v.ownWords).toEqual([OWN_TEXT]);
      const edited = verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: [{ ...P_PICK1, question: "Who pays for delays?" }], width: 1,
        chosen_by: "PERSON" } }), { dig });
      expect(edited.paths[0]!.author).toBe("PERSON_EDITED");
    });

    it("a combined question written on somebody else's public debate is the AI's only for a dig of that debate, by that person, over those picks and words", () => {
      const membersHash = startMembersHash([1, 2].map((no) => ({ viewpoint_id: null, pick_no: no, title: null, question: [P1, P2][no - 1]!.text })));
      const refFor = (over: Partial<{ ownerScope: string; parentRunId: string }> = {}, words = COMBINED) => {
        const who = { ownerScope: OWNER, parentRunId: PARENT_RUN_ID, ...over };
        return signStartCombine(KEY, { ownerScope: who.ownerScope, context: startPublicDigContextOf(KEY, who), membersHash, ...words });
      };
      const authorWith = (combine_ref: string, words = COMBINED) => verify(digAsk({ start_paths: { source: "DIG_PICKS",
        paths: [{ ...words, members: [{ pick_no: 1 }, { pick_no: 2 }], combine_ref }], width: 1, chosen_by: "PERSON" } }), { dig }).paths[0]!.author;
      expect(authorWith(refFor())).toBe("AI_COMBINED");
      expect(authorWith(refFor({ parentRunId: "0d9c8b7a-6f5e-4d3c-8b2a-190807060504" }))).toBe("PERSON_EDITED");
      expect(authorWith(refFor({ ownerScope: OTHER_OWNER }))).toBe("PERSON_EDITED");
      expect(authorWith(refFor(), { ...COMBINED, question: `${COMBINED.question} Really?` })).toBe("PERSON_EDITED");
      // Whoever holds the reference can read its payload: the run behind the page is not in it, nor the try its call is charged to.
      const payload = Buffer.from(refFor().split(".")[0]!, "base64url").toString("utf8");
      expect(payload).toContain("PUBLIC_DIG");
      expect(payload).not.toContain(PARENT_RUN_ID);
      expect(payload).not.toContain(startDigTryRefOf(KEY, { ownerScope: OWNER, parentRunId: PARENT_RUN_ID }));
    });

    it("a card before them unticked after the AI combined them: the same picks under new numbers keep the AI's words the AI's, and only those picks, words and person", () => {
      type Member = Parameters<typeof startMembersHash>[0][number];
      const at = (pick_no: number, question: string): Member => ({ viewpoint_id: null, pick_no, title: null, question });
      const contexts = [{ kind: "DIG" as const, parentRunId: PARENT_RUN_ID }, startPublicDigContextOf(KEY, { ownerScope: OWNER, parentRunId: PARENT_RUN_ID })];
      for (const context of contexts) {
        const refOver = (signed: readonly Member[], ownerScope = OWNER) => signStartCombine(KEY, { ownerScope, context, ...COMBINED,
          membersHash: startMembersHash(signed), pickTextsHash: startPickTextsHash(signed) });
        const pathOf = (combine_ref: string, words = COMBINED) => verify(digAsk({ start_paths: { source: "DIG_PICKS", width: 1, chosen_by: "PERSON",
          paths: [{ ...words, members: [{ pick_no: 1 }, { pick_no: 2 }], combine_ref }] } }), { dig }).paths[0]!;
        const written = [at(2, P1.text), at(3, P2.text)];
        // The person's own text among the picks is theirs still; the title and the question are not.
        expect(pathOf(refOver(written))).toMatchObject({ author: "AI_COMBINED", ownWords: pathOf(refOver([at(1, P1.text), at(2, P2.text)])).ownWords });
        expect(pathOf(refOver(written), { ...COMBINED, question: `${COMBINED.question} Really?` }).author).toBe("PERSON_EDITED");
        expect(pathOf(refOver(written, OTHER_OWNER)).author).toBe("PERSON_EDITED");
        // Written for the unticked card too, or for a pick in other words: not these picks' question.
        expect(pathOf(refOver([at(1, "Who insures the plants?"), ...written])).author).toBe("PERSON_EDITED");
        expect(pathOf(refOver([at(2, P1.text), at(3, `${P2.text} Really?`)])).author).toBe("PERSON_EDITED");
      }
    });

    it("words an AI combined on a list of paths are no dig's: not by another person's reference, nor by the person's own of the same question, over picks or own texts", () => {
      const TEXTS = [OWN_TEXT, "Do the plants harm the fish in the Danube?"];
      const picked = { members: [{ pick_no: 1 }, { pick_no: 2 }], signed: [P1, P2].map((pick, at) => ({ viewpoint_id: null, pick_no: at + 1, title: null, question: pick.text })) };
      const own = { members: TEXTS.map((own_text) => ({ own_text })), signed: TEXTS.map((question) => ({ viewpoint_id: null, pick_no: null, title: null, question })) };
      const authorWith = (ownerScope: string, { members, signed }: typeof picked | typeof own, context: Parameters<typeof signStartCombine>[1]["context"]) =>
        verify(digAsk({ start_check: { ref: checkRef() }, start_paths: { source: "DIG_PICKS", width: 1, chosen_by: "PERSON", paths: [{ ...COMBINED, members, combine_ref:
          signStartCombine(KEY, { ownerScope, context, ...COMBINED, questionLine: Q, membersHash: startMembersHash(signed) }) }] } }), { dig }).paths[0]!.author;
      for (const set of [picked, own]) {
        for (const who of [OWNER, OTHER_OWNER]) expect(authorWith(who, set, { kind: "MENU", menuId: MENU.menu_id })).toBe("PERSON_EDITED");
        // The same words written over this very dig are the AI's, on the person's own debate and on somebody else's page.
        expect(authorWith(OWNER, set, { kind: "DIG", parentRunId: PARENT_RUN_ID })).toBe("AI_COMBINED");
        expect(authorWith(OWNER, set, startPublicDigContextOf(KEY, { ownerScope: OWNER, parentRunId: PARENT_RUN_ID }))).toBe("AI_COMBINED");
      }
    });

    /*
     * Independent review of Task 79 (wave 16; Task 33b's deferred note): the dig's rows join two AI-suggested picks the same way
     * when no AI wrote one question for them (the combine failed, or the dig was pressed while it was being written): each pick
     * by its text, with no title, so its title is its text cut to a path title's length. The server joins the picks as sent the
     * same way: the same words are the AIs' (AI_COMBINED); a pick the person wrote or reworded in the join, or a word changed,
     * stays the person's.
     */
    it("DIG_PICKS: AI-suggested picks under the dig rows' own joined words, no combine_ref, are AI_COMBINED", () => {
      const suggestions: DigSuggestion[] = [
        { suggestion_id: "sg-1", kind: "UNDOCUMENTED", side: null, text: "Who pays if building runs years late?", places: ["path:b2"] },
        { suggestion_id: "sg-3", kind: "UNDOCUMENTED", side: null, text: "Can the grid carry the new plants' power by 2035?", places: ["path:b2"] }
      ];
      let plan = digPathPlanOf(suggestions.map((suggestion) => suggestionPick("b2", suggestion)), false);
      for (const action of [{ type: "SELECT", key: plan.paths[0]!.key }, { type: "SELECT", key: plan.paths[1]!.key }, { type: "COMBINE_SELECTED" }] as const) {
        plan = pathPlanReduce(plan, action).plan;
      }
      const writing = digStartPaths(plan);
      const fallback = digStartPaths(pathPlanReduce(plan, { type: "COMBINE_FAILED", key: plan.paths[0]!.key }).plan);
      const sentPicks: DigPick[] = suggestions.map((suggestion) =>
        ({ kind: suggestion.kind, suggestion_id: suggestion.suggestion_id, place: "path:b2", text: suggestion.text }));
      const aiDig = Object.freeze({ parentRunId: PARENT_RUN_ID, picks: Object.freeze(sentPicks),
        pickAuthors: Object.freeze(["AI_SUGGESTION", "AI_SUGGESTION"] as DigPickAuthor[]) });
      const request = (startPaths: StartPaths): AskRequest =>
        baseAsk({ parent: { parent_run_id: PARENT_RUN_ID, places: ["path:b2"], mode: "quick", picks: sentPicks }, start_paths: startPaths });
      for (const sent of [writing, fallback]) {
        expect(sent.paths).toHaveLength(1);
        expect(sent.paths[0]!.combine_ref).toBeUndefined();
        const v = verify(request(sent), { dig: aiDig });
        expect(v.paths[0]).toMatchObject({ author: "AI_COMBINED", ownWords: [] });
        expect(v.ownWords).toEqual([]);
      }
      // A pick the person reworded in the join: the words are theirs.
      expect(verify(request(writing), { dig: { ...aiDig, pickAuthors: ["AI_SUGGESTION", "PERSON_EDITED"] } }).paths[0]!.author).toBe("PERSON_EDITED");
      // A word changed: the person's.
      expect(verify(request({ ...writing, paths: [{ ...writing.paths[0]!, title: "My own title" }] }), { dig: aiDig }).paths[0]!.author)
        .toBe("PERSON_EDITED");
      // One pick alone is never a join (its own words are the pick's author, as before).
      expect(verify(request({ source: "DIG_PICKS", paths: [P_PICK1], width: 1, chosen_by: "PERSON" }), { dig: aiDig }).paths[0]!.author)
        .toBe("AI_SUGGESTION");
    });

    it("DIG_PICKS: the width is the number of paths, at most the widest option", () => {
      expect(codeOf(() => verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: [P_PICK1], width: 2, chosen_by: "PERSON" } }), { dig })))
        .toBe("START_PATHS_TOO_MANY");
      const eight = EIGHT_PICKS.map((pick, index): StartPathChoice => ({ title: `Pick ${index + 1}`, question: pick.text, members: [{ pick_no: index + 1 }] }));
      // 8 > max(options) 7 (the contract allows 7; the verifier holds whatever reaches it).
      expect(codeOf(() => verify(digAsk({ start_paths: { source: "DIG_PICKS", paths: eight, width: 8, chosen_by: "PERSON" } }),
        { dig: { ...dig, picks: EIGHT_PICKS, pickAuthors: EIGHT_AUTHORS } }))).toBe("START_PATHS_TOO_MANY");
    });

    it("a dig with picks and no start_paths: one path per pick, width = picks, its title from the pick's first line", () => {
      const built = verify(digAsk({}), { dig });
      expect(built).toMatchObject({ source: "DIG_PICKS", width: 2, menu: null, ownWords: ["I worry about earthquakes near the plants."] });
      expect(built.questionEdited).toBe(false);
      expect(built.chosenBy).toBe("PERSON");
      expect(built.paths.map((path) => [path.pathId, path.author, path.title, path.question])).toEqual([
        ["b1", "AI_SUGGESTION", P1.text, P1.text], ["b2", "PERSON_OWN_VIEW", OWN_TEXT, OWN_TEXT]]);
      expect(built.paths[1]!.viewpoints).toEqual([{ viewpointId: null, pickNo: 2, title: null, question: OWN_TEXT, own: true }]);
    });

    it("an old page's dig: 8 picks (today's digs allow up to digPicksMax, 16) and no start_paths, widths [3,5,7]/5 → TOO_MANY", () => {
      expect(() => verify(digAsk({}), { dig: { ...dig, picks: EIGHT_PICKS, pickAuthors: EIGHT_AUTHORS } }))
        .toThrow(expect.objectContaining({ code: "START_PATHS_TOO_MANY" }));
    });
  });

  it("storedSetOf maps the verified set 1:1", () => {
    const v = verify(ask({ carry_on_to_report: true }));
    expect(storedSetOf("run-1", v)).toEqual({ runId: "run-1", source: "MENU", width: 5, chosenBy: "PERSON", carryOnToReport: true,
      paths: v.paths, menu: v.menu });
  });
});

/*
 * Task 92a (owner, 4 Nov): "of at most four" is gone from the merges, so the menu may hold a path the AIs put together of five
 * or more, and Start takes it whole. Task 33's author rules hold unchanged whatever the size; only the person's own words and a
 * dig's picks stay at most 4 in a path, which the contract refuses before the verifier reads any reference.
 */
describe("a merged path of any size, at Start (Task 92a)", () => {
  const SIX_IDS = ["pt11", "pt12", "pt13", "pt14", "pt21", "pt22"];
  const SIX_WORDS = { title: "Costs, supply and designs", question: "What would new plants cost, and could Romania build and supply them on time?" };
  /** The nuclear menu with kp01 holding six viewpoints the merge put together (built here, so only these cases see it). */
  const sixMenu = (): StartMenu => ({ ...MENU, paths: [menuPath("kp01", SIX_WORDS.title, SIX_WORDS.question, SIX_IDS),
    menuPath("kp02", PT23.title, PT23.question, ["pt23"]), menuPath("kp03", PT24.title, PT24.question, ["pt24"])] });
  /** A Start of one path from `menu`, its check and its menu signed for the reading of Q. */
  const askOf = (path: StartPathChoice, chosenBy: "PERSON" | "AIS" = "PERSON", menu: StartMenu = sixMenu()): AskRequest =>
    baseAsk({ start_check: { ref: checkRef() }, start_paths: { source: "MENU", menu: signedMenu({}, menu), paths: [path], width: 3, chosen_by: chosenBy } });
  /** As the route does: the body parsed with AskRequestSchema first, then the verifier, whose every reference check reads the key. */
  const atRoute = (body: unknown, key: StartStepKey = KEY) => {
    const parsed = AskRequestSchema.safeParse(body);
    if (!parsed.success) return { refused: parsed.error.issues.map((issue) => issue.message) } as const;
    return { verified: verify(parsed.data, { key }) } as const;
  };
  const verifiedOf = (result: ReturnType<typeof atRoute>) => {
    if ("refused" in result) throw new Error(`refused before the verifier: ${result.refused.join("; ")}`);
    return result.verified;
  };
  const SIX: StartPathChoice = { ...SIX_WORDS, members: SIX_IDS.map((viewpoint_id) => ({ viewpoint_id })) };

  it("a merged path of six is taken whole: the AI's suggestion, also when the AIs choose", () => {
    const byPerson = verifiedOf(atRoute(askOf(SIX)));
    expect(byPerson.paths[0]).toMatchObject({ pathId: "b1", author: "AI_SUGGESTION", ...SIX_WORDS, ownWords: [] });
    expect(byPerson.paths[0]!.viewpoints.map((one) => one.viewpointId)).toEqual(SIX_IDS);
    expect(verifiedOf(atRoute(askOf(SIX, "AIS")))).toMatchObject({ chosenBy: "AIS", paths: [{ author: "AI_SUGGESTION" }] });
    expect(StartMenuSchema.safeParse(sixMenu()).error?.issues ?? []).toEqual([]);
  });

  it("one taken out of six leaves five, the person's edit", () => {
    const five = verifiedOf(atRoute(askOf({ ...SIX, members: SIX.members.slice(0, 5) })));
    expect(five.paths[0]).toMatchObject({ author: "PERSON_EDITED", ownWords: [SIX_WORDS.title, SIX_WORDS.question] });
    expect(five.paths[0]!.viewpoints.map((one) => one.viewpointId)).toEqual(SIX_IDS.slice(0, 5));
    // Not the AIs' suggestion as written, so a set the AIs chose cannot carry it (Task 33's rule, unchanged).
    expect(codeOf(() => verifiedOf(atRoute(askOf({ ...SIX, members: SIX.members.slice(0, 5) }, "AIS"))))).toBe("START_PATHS_INVALID");
  });

  it("a fifth own word in a path is refused before any reference is read", () => {
    const refReads = vi.fn();
    const watched: StartStepKey = { get bytes() { refReads(); return KEY.bytes; } };
    // Not vacuous: a legal Start (the nuclear menu as built) reads its references through the key.
    expect("verified" in atRoute(askOf(P_KP01, "PERSON", MENU), watched)).toBe(true);
    expect(refReads).toHaveBeenCalled();
    refReads.mockClear();
    const fifth: StartPathChoice = { title: "My worries", question: "What do my own worries about new plants add?",
      members: Array.from({ length: 5 }, (_, at) => ({ own_text: `My own worry number ${String(at + 1)}.` })) };
    expect(atRoute(askOf(fifth, "PERSON", MENU), watched)).toEqual({ refused: ["a path holds at most 4 own words and picks"] });
    expect(refReads).not.toHaveBeenCalled();
  });
});

describe("verifyStartCheckAtAsk: the check at Next, read at Start", () => {
  const check = (request: AskRequest, binding: Parameters<typeof verifyStartCheckAtAsk>[0]["binding"] = BINDING) =>
    verifyStartCheckAtAsk({ key: KEY, binding, ask: request, now: NOW });

  it("verifies the lock; the line as read is not an edit, the line edited on step 2 is", () => {
    // A check judged as every other line says so; one judged as public text (signStartCheck's judgedAsPublicText) says that.
    expect(check(baseAsk({ start_check: { ref: signStartCheck(KEY, { ...SIGNED_FOR, lock: LOCK, originalQuestionLine: null, judgedAsPublicText: true }) } })))
      .toEqual({ lock: LOCK, questionEdited: false, judgedAsPublicText: true });
    expect(check(ask())).toEqual({ lock: LOCK, questionEdited: false, judgedAsPublicText: false });
    expect(verifyStartCheckAtAsk({ key: KEY, binding: BINDING, ask: ask({ question_line: Q_EDITED }), now: NOW }))
      .toEqual({ lock: LOCK, questionEdited: true, judgedAsPublicText: false });
  });

  it("a lone check (no paths) verifies the same way", () => {
    expect(check(baseAsk({ start_check: { ref: checkRef() } }))).toEqual({ lock: LOCK, questionEdited: false, judgedAsPublicText: false });
    expect(check(baseAsk({ start_check: { ref: checkRef() }, question_line: Q_EDITED }))).toEqual({ lock: LOCK, questionEdited: true, judgedAsPublicText: false });
  });

  it("verifies under a swap: the card's question sent as written is not an edit", () => {
    const swap = { question_swap: { card_id: "cd1", original_question_line: Q } };
    expect(check(ask({ question_line: AS_QUESTION }, swap))).toEqual({ lock: LOCK, questionEdited: false, judgedAsPublicText: false });
    expect(check(ask({ question_line: `${AS_QUESTION}\n\nUp to 2050.` }, swap))).toEqual({ lock: LOCK, questionEdited: true, judgedAsPublicText: false });
  });

  it("signed under another settings version: verified (answer Q8)", () => {
    expect(check(ask({}, {}, { settingsVersion: 30 }))).toEqual({ lock: LOCK, questionEdited: false, judgedAsPublicText: false });
  });

  it("the original line of an accepted rewrite comes back in the lock", () => {
    const original = "Ar trebui România să construiască centrale nucleare noi?";
    const rewriteLock: QuestionLanguageLock = Object.freeze({ ...LOCK, source: "CHOICE", rewriteAccepted: true, originalQuestionLine: original,
      recordCode: "CHOICE_USE_REWRITE" });
    const ref = signStartCheck(KEY, { ...SIGNED_FOR, lock: rewriteLock, originalQuestionLine: original });
    expect(check(baseAsk({ start_check: { ref, original_question_line: original } }))).toEqual({ lock: rewriteLock, questionEdited: false, judgedAsPublicText: false });
    expect(check(baseAsk({ start_check: { ref } }))).toBeNull();
  });

  it.each([
    ["no start_check", () => check(baseAsk())],
    ["another owner", () => check(ask(), { ...BINDING, ownerScope: OTHER_OWNER })],
    ["a tampered ref", () => check(ask({ start_check: { ref: flippedMac(checkRef()) } }))],
    ["another plan", () => check(ask(), { ...BINDING, planKey: "plus" })],
    ["garbage", () => check(ask({ start_check: { ref: "x.y" } }))]
  ])("null for %s (a refused check is ignored)", (_name, run) => {
    expect(run()).toBeNull();
  });
});

describe("digPathTitleOf: a dig pick's path title", () => {
  it("the first line, trimmed", () => {
    expect(digPathTitleOf("Who pays if building runs years late?")).toBe("Who pays if building runs years late?");
    expect(digPathTitleOf("  Seasonal lulls?  \nWhat happens when the wind drops for a week?")).toBe("Seasonal lulls?");
  });

  it("over 120 characters: cut at the last space at or before the 119th, then …", () => {
    const words = `${"word ".repeat(30)}end`;
    const title = digPathTitleOf(words);
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title).toBe(`${"word ".repeat(24).trimEnd()}…`);
    expect(digPathTitleOf("a".repeat(120))).toBe("a".repeat(120));
    expect(digPathTitleOf(`${"a".repeat(118)} bb`)).toBe(`${"a".repeat(118)}…`);
  });

  it("one long word is cut hard at 119, never inside a surrogate pair", () => {
    expect(digPathTitleOf("a".repeat(200))).toBe(`${"a".repeat(119)}…`);
    const title = digPathTitleOf(`${"a".repeat(118)}${"😀".repeat(5)}`);
    expect(title).toBe(`${"a".repeat(118)}…`);
    expect(title.length).toBeLessThanOrEqual(120);
  });
});

/*
 * Intent first (plan 2026-12-21, Task 8 review, round 3): the person's own paths carried into a list written again
 * (pathPlanWithOwnFrom, the page's), read back by the server's own verifier at Start: the contract, How wide and the same own
 * words once.
 */
describe("own paths carried into a list written again, read at Start", () => {
  const act = (plan: PathPlan, action: PathPlanAction): PathPlan => pathPlanReduce(plan, action).plan;
  const ownTexts = (chosen: readonly StartPathChoice[]): string[] =>
    chosen.flatMap((path) => path.members.flatMap((member) => "own_text" in member ? [member.own_text] : []));
  const FREE_WIDTHS: DebateShapeWidths = Object.freeze({ options: Object.freeze([3]), default: 3 });

  it("Free, three own paths on the list and one in \"+ N more\": all four kept (three on the list, one off it), and Start passes", () => {
    let old = pathPlanFromMenu(MENU, 3, true);
    for (const text of ["Own one?", "Own two?", "Own three?"]) {
      old = act(old, { type: "ADD_OWN", text, intoPathKey: null, swapWithKey: old.paths.find((path) => path.wording === "AI")!.key });
    }
    old = act(old, { type: "ADD_OWN", text: "Own four?", intoPathKey: null, swapWithKey: old.paths[2]!.key });
    expect(old.paths.map((path) => path.question)).toEqual(["Own one?", "Own two?", "Own four?"]);
    expect(old.more[0]!.question).toBe("Own three?");
    const { plan, leftOut } = pathPlanWithOwnFrom(pathPlanFromMenu(MENU, 3, true), old);
    expect(leftOut).toBe(0);
    expect(plan.paths.map((path) => path.question)).toEqual(["Own one?", "Own two?", "Own four?"]);
    expect(plan.more[0]!.question).toBe("Own three?");
    const chosen = [...pathPlanToStartPaths(plan)];
    const request = ask({ plan_tier: "free" }, { paths: chosen, width: plan.width }, { planKey: "free" });
    expect(AskRequestSchema.safeParse(request).success).toBe(true);
    expect(codeOf(() => verify(request, { planKey: "free", widths: FREE_WIDTHS }))).toBe("NO_THROW");
  });

  it("a rewritten path asking X and own words X typed into a path of the AI's: X is sent once, and the server takes the Start", () => {
    const X = "Would the plants be safe in an earthquake?";
    let old = pathPlanFromMenu(MENU, 5, false);
    old = act(old, { type: "REWRITE", key: old.paths[0]!.key, title: "Earthquakes", question: X });
    old = act(old, { type: "ADD_OWN", text: X, intoPathKey: old.paths[1]!.key });
    old = act(old, { type: "ADD_OWN", text: "And who pays for the insurance?", intoPathKey: old.paths[1]!.key });
    const { plan, leftOut } = pathPlanWithOwnFrom(pathPlanFromMenu(MENU, 5, false), old);
    expect(leftOut).toBe(0);
    const chosen = [...pathPlanToStartPaths(plan)];
    expect(ownTexts(chosen).filter((text) => text === X)).toHaveLength(1);
    expect(ownTexts(chosen)).toEqual([X, "And who pays for the insurance?"]);
    const request = ask({}, { paths: chosen, width: plan.width });
    expect(AskRequestSchema.safeParse(request).success).toBe(true);
    expect(codeOf(() => verify(request))).toBe("NO_THROW");
    // The same Start with X twice (what round 2 could send) is the server's refusal: the rule this guards.
    const twice = [chosen[0]!, { title: "Again", question: X, members: [{ own_text: X }] }, ...chosen.slice(2)];
    expect(codeOf(() => verify(ask({}, { paths: twice, width: plan.width })))).not.toBe("NO_THROW");
  });

  it("several own words typed into one path of the AI's come as one path of the person's, the words joined, and the server takes it", () => {
    let old = pathPlanFromMenu(MENU, 5, false);
    old = act(old, { type: "ADD_OWN", text: "What about the workers?", intoPathKey: old.paths[2]!.key });
    old = act(old, { type: "ADD_OWN", text: "What about the river in summer?", intoPathKey: old.paths[2]!.key });
    const { plan } = pathPlanWithOwnFrom(pathPlanFromMenu(MENU, 5, false), old);
    const carried = plan.paths[0]!;
    expect(carried.wording).toBe("PERSON");
    expect(carried.viewpoints.map((viewpoint) => [viewpoint.source.kind, viewpoint.question])).toEqual([
      ["OWN", "What about the workers?"], ["OWN", "What about the river in summer?"]]);
    expect({ title: carried.title, question: carried.question }).toEqual(joinedPathWords([
      { title: "What about the workers?", question: "What about the workers?" },
      { title: "What about the river in summer?", question: "What about the river in summer?" }]));
    const chosen = [...pathPlanToStartPaths(plan)];
    expect(chosen[0]!.members).toEqual([{ own_text: "What about the workers?" }, { own_text: "What about the river in summer?" }]);
    const verified = verify(ask({}, { paths: chosen, width: plan.width }));
    expect(verified.paths[0]!.author).toBe("PERSON_EDITED");
  });

  // The ticked list's linked paths, over a list written again: the link names the old menu's paths and goes, the person's words stay.
  describe("paths linked on the ticked list", () => {
    const MINE = { title: "My weeks", question: "Will my flat stay warm in a hard week?" };
    const start = (): PathPlan => pathPlanFromMenu(MENU, 5, false);
    const carriedFrom = (old: PathPlan): PathPlan => pathPlanWithOwnFrom(start(), old).plan;
    const linkOf = (plan: PathPlan): string => pathPlanRows(plan).find((row) => row.kind === "LINKED")!.key;
    const linkedPair = (): PathPlan => act(start(), { type: "LINK", key: start().paths[0]!.key, withKey: start().paths[1]!.key });
    const passes = (plan: PathPlan): void => {
      expect(pathPlanRows(plan).some((row) => row.kind === "LINKED")).toBe(false);
      expect(codeOf(() => verify(ask({}, { paths: [...pathPlanToStartPaths(plan)], width: plan.width })))).toBe("NO_THROW");
    };

    it("an own path linked with one of the AI's comes as the person's own path, first", () => {
      const own = act(act(start(), { type: "UNTICK", key: start().paths[4]!.key }), { type: "ADD_OWN_PATH", text: "What about the workers?", max: 5 });
      const mine = own.paths.find((path) => path.question === "What about the workers?")!;
      const plan = carriedFrom(act(own, { type: "LINK", key: mine.key, withKey: own.paths[0]!.key }));
      expect(plan.paths[0]!.question).toBe("What about the workers?");
      expect(ownTexts(pathPlanToStartPaths(plan))).toEqual(["What about the workers?"]);
      passes(plan);
    });

    it("the person's words for linked paths come too, also while an AI writes in their place at their press", () => {
      const pair = linkedPair();
      const mine = act(act(pair, { type: "WRITE_MYSELF", key: linkOf(pair) }), { type: "SET_JOINED_WORDS", key: linkOf(pair), ...MINE });
      const three = act(mine, { type: "LINK", key: linkOf(mine), withKey: mine.paths.at(-1)!.key });
      const writing = act(three, { type: "WRITE_JOINED", key: linkOf(three) });
      expect(writing.paths.find((path) => path.key === linkOf(writing))!.wording).toBe("WRITING");
      for (const old of [mine, three, writing]) {
        const plan = carriedFrom(old);
        expect({ title: plan.paths[0]!.title, question: plan.paths[0]!.question }).toEqual(MINE);
        passes(plan);
      }
    });

    it("the person's words come too when the release before stopped the writing: it changes how the path is worded and carries the link along unread", () => {
      const pair = linkedPair();
      const mine = act(act(pair, { type: "WRITE_MYSELF", key: linkOf(pair) }), { type: "SET_JOINED_WORDS", key: linkOf(pair), ...MINE });
      const three = act(mine, { type: "LINK", key: linkOf(mine), withKey: mine.paths.at(-1)!.key });
      const writing = act(three, { type: "WRITE_JOINED", key: linkOf(three) });
      const at = writing.paths.findIndex((path) => path.key === linkOf(writing));
      const held = writing.paths[at]!;
      expect(held.linked!.own).toMatchObject(MINE);
      const joined = { ...held, ...joinedPathWords(held.viewpoints.map(({ title, question }) => ({ title: title ?? question, question }))), wording: "FALLBACK" as const };
      const plan = carriedFrom({ ...writing, paths: writing.paths.with(at, joined) });
      expect({ title: plan.paths[0]!.title, question: plan.paths[0]!.question }).toEqual(MINE);
      passes(plan);
    });

    const WORKERS = "What about the workers in Cernavoda?";
    const RIVER = "Do the plants need more water in summer?";
    const AIS = { title: "Workers and water", question: "Who looks after the workers and the river in a hot summer?" };
    const keyOf = (plan: PathPlan, question: string): string => [...plan.paths, ...plan.more].find((path) => path.question === question)!.key;
    const withTheirs = (): PathPlan => [WORKERS, RIVER].reduce((plan, text) => act(plan, { type: "ADD_OWN_PATH", text, max: 7 }),
      act(act(start(), { type: "UNTICK", key: start().paths[4]!.key }), { type: "UNTICK", key: start().paths[3]!.key }));
    /** The person's own two, linked. */
    const ownPair = (): PathPlan => {
      const plan = withTheirs();
      return act(plan, { type: "LINK", key: keyOf(plan, WORKERS), withKey: keyOf(plan, RIVER) });
    };
    const refFor = (plan: PathPlan): string => signStartCombine(KEY, { ownerScope: OWNER, context: { kind: "MENU", menuId: "o".repeat(22) }, ...AIS, questionLine: Q,
      membersHash: startMembersHash(pathPlanCombineMembers(plan.paths.find((path) => path.key === linkOf(plan))!)) });
    const written = (plan: PathPlan): PathPlan => act(act(plan, { type: "WRITE_JOINED", key: linkOf(plan) }),
      { type: "COMBINE_WRITTEN", key: linkOf(plan), ...AIS, combineRef: refFor(plan) });
    const linkIn = (plan: PathPlan) => pathPlanRows(plan).find((row) => row.kind === "LINKED")!;

    it("two of the person's own stay linked with the AI's words written for them, and Start says an AI wrote those", () => {
      const old = written(ownPair());
      const plan = carriedFrom(old);
      expect(linkIn(plan)).toMatchObject({ from: [{ question: WORKERS }, { question: RIVER }], words: { state: "WRITTEN", by: "AI", ...AIS, changed: null } });
      expect(pathPlanToWrite(plan)).toEqual([]);
      const sent = verify(ask({}, { paths: [...pathPlanToStartPaths(plan)], width: plan.width }));
      expect(sent.paths.filter((path) => path.question === AIS.question).map((path) => path.author)).toEqual(["AI_COMBINED"]);
      // And the paths themselves are still the person's, taken apart.
      const apart = act(plan, { type: "TAKE_APART", key: linkOf(plan) });
      expect(apart.paths.filter((path) => path.wording === "PERSON").map((path) => path.question)).toEqual([WORKERS, RIVER]);
    });

    const POWER = "Who keeps the lights on in a hot summer?";
    /** The person's own two with the AI's words, a third path linked since, and the words kept without a change. */
    const keptWith = (third: (plan: PathPlan) => string, from: PathPlan = ownPair()): PathPlan => {
      const words = written(from);
      const more = act(words, { type: "LINK", key: linkOf(words), withKey: third(words) });
      expect(linkIn(more).words).toMatchObject({ changed: expect.anything() });
      const kept = act(more, { type: "KEEP_JOINED_WORDS", key: linkOf(more) });
      expect(linkIn(kept)).toMatchObject({ from: { length: 3 }, words: { state: "WRITTEN", ...AIS, asAiWrote: true, changed: null } });
      return kept;
    };

    it("the AI's words the person kept without a change stay the AI's; those they changed are theirs", () => {
      const three = act(act(start(), { type: "UNTICK", key: start().paths[2]!.key }), { type: "UNTICK", key: start().paths[3]!.key });
      const own = [WORKERS, RIVER, POWER].reduce((plan, text) => act(plan, { type: "ADD_OWN_PATH", text, max: 7 }), three);
      const kept = keptWith((plan) => keyOf(plan, POWER), act(own, { type: "LINK", key: keyOf(own, WORKERS), withKey: keyOf(own, RIVER) }));
      expect(linkIn(carriedFrom(kept)).words).toMatchObject({ state: "WRITTEN", asAiWrote: true });
      const changed = act(kept, { type: "SET_JOINED_WORDS", key: linkOf(kept), ...MINE });
      expect(linkIn(carriedFrom(changed)).words).toMatchObject({ state: "WRITTEN", by: "PERSON", ...MINE, asAiWrote: false, hasAiWords: true });
    });

    it("two of the person's own with no words yet are still to be written, at a press or at Start", () => {
      const plan = carriedFrom(ownPair());
      expect(linkIn(plan).words).toEqual({ state: "NONE" });
      expect(pathPlanToWrite(plan)).toHaveLength(1);
    });

    it("a link with a path of the old list goes, and the AI's words for it never come as the person's, kept or not", () => {
      const three = act(ownPair(), { type: "LINK", key: ownPair().paths[0]!.key, withKey: linkOf(ownPair()) });
      expect(linkIn(three)).toMatchObject({ from: { length: 3 } });
      const words = written(three);
      for (const old of [three, words, keptWith((plan) => plan.paths[0]!.key)]) {
        const { plan: next, leftOut } = pathPlanWithOwnFrom(start(), old);
        expect(leftOut).toBe(0);
        expect([...next.paths, ...next.more].some((path) => path.question === AIS.question || path.title === AIS.title)).toBe(false);
        expect(next.paths.slice(0, 2).map((path) => [path.question, path.wording])).toEqual([[WORKERS, "PERSON"], [RIVER, "PERSON"]]);
        passes(next);
      }
    });

    it("the AI's words kept for two of the old list's paths come as nothing", () => {
      expect(carriedFrom(keptWith((plan) => plan.paths.at(-1)!.key, linkedPair()))).toEqual(start());
    });

    it("the same own text also alone on an old kept list is the one left out, not the link; and it is sent once", () => {
      const old = written(ownPair());
      const twin = withTheirs().paths.find((path) => path.question === RIVER)!;
      const { plan, leftOut } = pathPlanWithOwnFrom(start(), { ...old, paths: [{ ...twin, key: "p90" }, ...old.paths] });
      expect(leftOut).toBe(1);
      expect(linkIn(plan).words).toMatchObject({ by: "AI", ...AIS });
      expect(ownTexts(pathPlanToStartPaths(plan)).filter((text) => text === RIVER)).toHaveLength(1);
    });

    it("`ownTwice` only when exactly two paths of the person's own, on their own, say the same", () => {
      const own = withTheirs();
      const twin = (key: string) => ({ ...own.paths.find((path) => path.question === RIVER)!, key });
      const said = (carried: ReturnType<typeof pathPlanWithOwnFrom>) => [carried.leftOut, carried.ownTwice === true];
      const twice = pathPlanWithOwnFrom(start(), { ...own, paths: [...own.paths, twin("p90")] });
      expect(said(twice)).toEqual([1, true]);
      expect(ownTexts(pathPlanToStartPaths(twice.plan)).filter((text) => text === RIVER)).toHaveLength(1);
      // Two different ones, three the same, and one the same as a part of a linked path: nothing says "two of your own paths".
      expect(said(pathPlanWithOwnFrom(start(), own))).toEqual([0, false]);
      expect(said(pathPlanWithOwnFrom(start(), { ...own, paths: [...own.paths, twin("p90")], more: [...own.more, twin("p91")] }))).toEqual([2, false]);
      const linked = written(ownPair());
      expect(said(pathPlanWithOwnFrom(start(), { ...linked, paths: [twin("p90"), ...linked.paths] }))).toEqual([1, false]);
    });

    it("the same own text in two links of an old kept list is carried once", () => {
      const old = written(ownPair());
      const link = old.paths.find((path) => path.key === linkOf(old))!;
      const { plan, leftOut } = pathPlanWithOwnFrom(start(), { ...old, paths: [...old.paths, { ...link, key: "p91" }] });
      expect(leftOut).toBe(1);
      expect(pathPlanRows(plan).filter((row) => row.kind === "LINKED")).toHaveLength(1);
      expect(ownTexts(pathPlanToStartPaths(plan)).filter((text) => text === RIVER)).toHaveLength(1);
    });

    it("a path of the new list that asks what an own path in a link asks waits off the list", () => {
      const fresh = start();
      const asking = { ...fresh, paths: fresh.paths.with(1, { ...fresh.paths[1]!, question: RIVER }) };
      const { plan } = pathPlanWithOwnFrom(asking, ownPair());
      expect(plan.paths.map((path) => path.wording)).toEqual(["FALLBACK", ...fresh.paths.slice(1).map(() => "AI")]);
      expect(plan.paths.map((path) => path.question)).not.toContain(RIVER);
      expect(plan.more.map((path) => path.question)).toContain(RIVER);
    });

    it("linked paths with no words of the person's come as nothing", () => {
      expect(carriedFrom(linkedPair())).toEqual(start());
    });
  });
});
