/*
 * Starting a debate: the ask built strictly from what the person supplied, and the ask's own outcomes.
 *
 * In a file of its own (phone loading, 7 Dec 2026). It used to live at the end of lib/api.ts, behind the older debate
 * screens' data functions, so the pages a person asks on downloaded those screens' adapter, labels and English lines to
 * start one debate. lib/api.ts still exports everything here (tests/architecture/every-page-scripts.test.ts).
 */
import {
  AskParentSchema,
  AskRequestSchema,
  ContractHttpError,
  PublicDigParentSchema,
  SavedQuestionIdSchema,
  StartCheckSchema,
  StartPathsSchema,
  DepthParamsSchema,
  PLAN_TIERS,
  type AskAccepted,
  type AskParent,
  type OwnPrivateCopy,
  type PublicDigParent,
  type PurposeLines,
  type AskRequest,
  type ContractClient,
  type DepthParams,
  type QuestionLanguageChoice,
  type RunQuotaExpected,
  type SiteLanguage,
  type StartCheck,
  type StartPaths,
  type WaitsForAis
} from "@debateai/contract";
import { contractClient, requireToken } from "./contractClient.js";
import { throughSignIn } from "./signInAgain.js";
import { isModelStrength } from "./modelStrength.js";
import { QuestionLanguageChoiceNeededError } from "./v3/requestFailure.js";

type AskConfig = Record<string, unknown>;

function requiredString(config: AskConfig, key: string): string {
  const value = config[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`ASK_FIELD_REQUIRED: ${key} must be supplied explicitly; the UI invents no ask values.`);
  }
  return value.trim();
}

function requiredInteger(config: AskConfig, key: string, minimum: number): number {
  const value = config[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new Error(`ASK_FIELD_REQUIRED: ${key} must be an explicit whole number; the UI invents no ask values.`);
  }
  return value;
}

function optionalLines(config: AskConfig, key: string): string[] {
  const value = config[key];
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every((line): line is string => typeof line === "string")) {
    return value.filter((line) => line.trim().length > 0);
  }
  throw new Error(`ASK_FIELD_REQUIRED: ${key} must be a list of lines when supplied.`);
}

const RISK_TIERS = new Set(["casual", "standard", "high-stakes"]);
const BUDGET_TIERS = new Set(["low", "medium", "high"]);
const PLAN_TIERS_SET: ReadonlySet<string> = new Set(PLAN_TIERS);

/**
 * Side-by-side spec §13 (Task S12): the settings version the page's room read named, sent back so the API can ask the
 * person to choose again if the version changed under the page. Absent sends nothing (an older page's ask).
 */
function optionalSettingsVersion(config: AskConfig): AskRequest["settings_version"] {
  const value = config.settings_version;
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  throw new Error("ASK_FIELD_REQUIRED: settings_version must be a positive whole number when supplied.");
}

/** A21: optional — absent means the deployment's default strength; anything else must be a known strength. */
function optionalModelStrength(config: AskConfig): AskRequest["model_strength"] {
  const value = config.model_strength;
  if (value === undefined || value === null) return undefined;
  if (isModelStrength(value)) return value;
  throw new Error("ASK_FIELD_REQUIRED: model_strength must be ECONOMY, BALANCED or BEST when supplied.");
}

/**
 * Debate shape P2c (spec 2026-10-12 §3.2): depth mode, scrutiny and answer length (and V4's reading level) ride beside
 * the depth in `depth_params`, each only when the page chose it. A missing one means the API's
 * default, so older callers keep working. The contract's own field schema decides what is
 * valid, so the page never restates the choices.
 */
function optionalDepthChoice<K extends "depthMode" | "scrutiny" | "answerLength" | "readingLevel">(
  config: AskConfig,
  configKey: "depth_mode" | "scrutiny" | "answer_length" | "reading_level",
  key: K
): Partial<Pick<DepthParams, K>> {
  const value = config[configKey];
  if (value === undefined || value === null) return {};
  const parsed = DepthParamsSchema.shape[key].safeParse(value);
  if (!parsed.success || parsed.data === undefined) {
    throw new Error(`ASK_FIELD_REQUIRED: ${configKey} must be one of the offered choices when supplied.`);
  }
  return { [key]: parsed.data } as Partial<Pick<DepthParams, K>>;
}

/**
 * Question language (spec 2026-10-13): the server found a real mix and offers a one-language version
 * (`QuestionLanguageChoiceNeededError`), or refuses a stale answer to an offer with a 409
 * (`isQuestionLanguageCheckStale`). Both live in `./v3/requestFailure.ts` so a page can read them
 * without this module; they are re-exported here as the ask's own outcomes.
 */
export { isQuestionLanguageCheckStale, QuestionLanguageChoiceNeededError } from "./v3/requestFailure.js";
/** Side-by-side spec §13 (Task S12): the ask's 409 "the settings changed under the page" (`./v3/requestFailure.ts`). */
export { isAskSettingsChanged } from "./v3/requestFailure.js";

/** The API's 400 for a request whose shape it does not know (a server of the release before, which reads asks strictly). */
export function isMalformedRequest(failure: unknown): boolean {
  return failure instanceof ContractHttpError && failure.status === 400 && failure.serverCode === "MALFORMED_REQUEST";
}

/**
 * Builds the V3 ask strictly from user-supplied fields (S14 precedent: every
 * contract value is explicit input — no hidden defaults, no invented
 * numbers). Missing or malformed fields fail loudly before any network call.
 */
export async function createDebate(
  topic: string,
  config: AskConfig,
  token: string,
  client: ContractClient = contractClient,
  /**
   * Question language (spec 2026-10-13): the page's language, and the person's answer to an offer
   * when there is one. Absent, the ask is today's ask, sent by today's call.
   */
  language?: Readonly<{ siteLanguage: SiteLanguage; choice?: QuestionLanguageChoice }>,
  /** Plan 2026-10-30 W3-4: a dig names the debate it digs, its places, mode and picks (AskParentSchema). */
  parent?: AskParent,
  /** Decision 5 of 31 Oct: the debate's place, time and purpose lines, structured, whatever the page's language. */
  purposeLines?: PurposeLines,
  /**
   * Decision 13: a dig on someone's public debate instead of `parent`, and that this Free ask showed the notice. `oneCompanyNotice`: the
   * person saw that only one company's AIs can be reached now and chose to start anyway (the ask's `one_company_notice`).
   * `waitForOthers`: they chose to wait until another company's can be reached (the ask's `wait_for_others`).
   */
  publicLane?: Readonly<{ publicParent?: PublicDigParent; freePublicNotice?: true; oneCompanyNotice?: true; waitForOthers?: true }>,
  /**
   * V4 start step, Task 68 (read-d2, choose-d2): Start's hand-over: the check of Next, the chosen paths and the carry-on box,
   * each only when present (none: today's ask, byte for byte). Each is parsed by its contract schema first, so a lane that
   * does not parse is refused before anything is sent.
   */
  startLane?: Readonly<{ startCheck?: StartCheck; startPaths?: StartPaths; carryOnToReport?: true; savedQuestionId?: string; digBriefRef?: string;
    digOnPublic?: true }>
): Promise<AskStarted> {
  const riskTier = requiredString(config, "risk_tier");
  if (!RISK_TIERS.has(riskTier)) throw new Error("ASK_FIELD_REQUIRED: risk_tier must be casual, standard, or high-stakes.");
  const planTier = requiredString(config, "plan_tier");
  if (!PLAN_TIERS_SET.has(planTier)) throw new Error("ASK_FIELD_REQUIRED: plan_tier must be free or premium.");
  const tierSource = requiredString(config, "tier_source");
  if (tierSource !== "ASKER" && tierSource !== "MACHINE_DEFAULT") {
    throw new Error("ASK_FIELD_REQUIRED: tier_source must identify an asker choice or machine default.");
  }
  const tierProvenanceRef = requiredString(config, "tier_provenance_ref");
  const budgetTier = requiredString(config, "composition_budget_tier");
  if (!BUDGET_TIERS.has(budgetTier)) throw new Error("ASK_FIELD_REQUIRED: composition_budget_tier must be low, medium, or high.");
  const asOf = new Date(requiredString(config, "as_of"));
  if (Number.isNaN(asOf.valueOf())) throw new Error("ASK_FIELD_REQUIRED: as_of must be an explicit date and time.");
  const modelStrength = optionalModelStrength(config);
  const settingsVersion = optionalSettingsVersion(config);
  const ask: AskRequest = {
    question_line: topic,
    plan_tier: planTier as AskRequest["plan_tier"],
    risk_tier: riskTier as AskRequest["risk_tier"],
    tier_source: tierSource,
    tier_provenance_ref: tierProvenanceRef,
    composition_budget_tier: budgetTier as AskRequest["composition_budget_tier"],
    depth_params: {
      depth: requiredInteger(config, "depth", 0),
      ...optionalDepthChoice(config, "depth_mode", "depthMode"),
      ...optionalDepthChoice(config, "scrutiny", "scrutiny"),
      ...optionalDepthChoice(config, "answer_length", "answerLength"),
      // V4 reading level (owner N6, 2026-10-29): the reader the final writers write for, beside the answer length.
      ...optionalDepthChoice(config, "reading_level", "readingLevel")
    },
    decision_scope: requiredString(config, "decision_scope"),
    as_of: asOf.toISOString(),
    steering_presets: optionalLines(config, "steering_presets"),
    steering_annotations: optionalLines(config, "steering_annotations"),
    ...(modelStrength === undefined ? {} : { model_strength: modelStrength }),
    ...(language === undefined ? {} : { site_language: language.siteLanguage }),
    ...(language?.choice === undefined ? {} : { question_language_choice: language.choice }),
    ...(purposeLines === undefined ? {} : { purpose_lines: purposeLines }),
    ...(settingsVersion === undefined ? {} : { settings_version: settingsVersion }),
    ...(parent === undefined ? {} : { parent: AskParentSchema.parse(parent) }),
    ...(publicLane?.publicParent === undefined ? {} : { public_parent: PublicDigParentSchema.parse(publicLane.publicParent) }),
    ...(publicLane?.freePublicNotice === true ? { free_public_notice: true as const } : {}),
    ...(publicLane?.oneCompanyNotice === true ? { one_company_notice: true as const } : {}),
    ...(startLane?.startCheck === undefined ? {} : { start_check: StartCheckSchema.parse(startLane.startCheck) }),
    ...(startLane?.startPaths === undefined ? {} : { start_paths: StartPathsSchema.parse(startLane.startPaths) }),
    ...(startLane?.carryOnToReport === undefined ? {} : { carry_on_to_report: AskRequestSchema.shape.carry_on_to_report.parse(startLane.carryOnToReport) }),
    // V4 start step, Task 76f (saved-questions spec §3.7): the question not started yet this ask starts from, last (absent: today's bytes).
    ...(startLane?.savedQuestionId === undefined ? {} : { saved_question_id: SavedQuestionIdSchema.parse(startLane.savedQuestionId) }),
    // A dig started from its brief: the brief's lines as the server signed them, for the question check alone (absent: today's bytes).
    ...(startLane?.digBriefRef === undefined ? {} : { dig_brief_ref: AskRequestSchema.shape.dig_brief_ref.parse(startLane.digBriefRef) }),
    // A dig on a public debate: this page reads a refusal named text by text, so it says so (a page built before gets the refusal's older
    // shape). A private debate's dig sends nothing new.
    ...(publicLane?.publicParent === undefined && startLane?.digOnPublic !== true ? {} : { reads_typed_texts: true as const }),
    // The page can show a debate that waits for its AIs; and the person chose to wait for another company's.
    ...(config.may_wait === true ? { may_wait: true as const } : {}),
    ...(publicLane?.waitForOthers === true ? { wait_for_others: true as const } : {})
  };
  requireToken(token);
  // An ask whose sign-in ended asks for it over the page and goes once more after it (lib/signInAgain.ts): the API refused it before its own
  // work, so nothing was started or counted by the first send.
  const purpose = ask.parent === undefined && ask.public_parent === undefined ? "START" as const : "DIG" as const;
  // A server of an earlier release reads every ask against its own strict shape and refuses these members as malformed: the same ask goes
  // again without them, the newest first (the older shape is the safe one, and the server judges the ask as it always did).
  const { may_wait: _wait, wait_for_others: _others, ...cannotWait } = ask;
  const { dig_brief_ref: _ref, reads_typed_texts: _reads, ...oldest } = cannotWait;
  void [_wait, _others, _ref, _reads];
  const older = [cannotWait, oldest].filter((shape, at, all) => Object.keys(shape).length < Object.keys(at === 0 ? ask : all[at - 1]!).length);
  const send = async <T>(call: (sent: AskRequest) => Promise<T>): Promise<T> => {
    let shape: AskRequest = ask;
    for (;;) {
      try {
        return await throughSignIn(() => call(shape), { purpose });
      } catch (failure) {
        const next = older.shift();
        if (next === undefined || !isMalformedRequest(failure)) throw failure;
        shape = next;
      }
    }
  };
  if (language === undefined) {                                   // today's call, unchanged
    const accepted = await send((sent) => client.submitAsk(sent));
    return askStartedOf(accepted);
  }
  const outcome = await send((sent) => client.submitAskOrLanguageChoice(sent));
  if (outcome.kind === "LANGUAGE_CHOICE_NEEDED") throw new QuestionLanguageChoiceNeededError(outcome.offer);
  // The figure stored with the debate at Start (`quota_expected`): from now on the page shows it, never a fresh room read.
  return askStartedOf(outcome.accepted);
}

/**
 * What a started ask tells the page: its run, whether a public dig could not join the page, and for a dig kept private, that it is on the
 * person's private copy (`on_private_copy`) or, never public instead, that it could not join the copy and runs as their own debate.
 */
export type AskStarted = { id: string; public_dig_not_joined?: boolean; quota_expected?: RunQuotaExpected; on_private_copy?: OwnPrivateCopy;
  private_copy_not_joined?: boolean;
  /** It has not started: it waits for its AIs, and why. */
  waits_for_ais?: WaitsForAis };

function askStartedOf(accepted: AskAccepted): AskStarted {
  return { id: accepted.run_ref, ...(accepted.public_dig_not_joined === true ? { public_dig_not_joined: true } : {}),
    ...(accepted.quota_expected === undefined ? {} : { quota_expected: accepted.quota_expected }),
    ...(accepted.on_private_copy === undefined ? {} : { on_private_copy: accepted.on_private_copy }),
    ...(accepted.private_copy_not_joined === true ? { private_copy_not_joined: true } : {}),
    ...(accepted.waits_for_ais === undefined ? {} : { waits_for_ais: accepted.waits_for_ais }) };
}
