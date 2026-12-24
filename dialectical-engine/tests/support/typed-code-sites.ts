// tests/support/typed-code-sites.ts
// The typed-code sites the sweep (typed-code-sweep.ts) cannot read by itself, each declared with the codes it can throw or the
// constant sets of its own file it draws them from: a code built at the site, a helper that throws its parameter and is called from
// other files or passed on as a value, a subclass of a subclass of TypedDomainError, and a subclass that hands super() a code the sweep
// cannot read. Read by
// tests/unit/typed-code-vocabulary.test.ts; a new such site fails that test until it is declared here.
import type { DeclaredSite } from "./typed-code-sweep.js";

/** The outcomes the web store's writers answer when they refuse a row (0132, 0139, 0145, 0169): the web step and "Add to researched". */
const WEB_STORE_REFUSALS = ["ALREADY_OPEN", "BASE_MOVED", "LABEL_TAKEN", "NOT_ALLOWED", "NOT_CHOSEN", "NOT_FOUND", "NOT_LIVE", "NOT_OTHER_PAGE",
  "NOT_OWNED", "NOT_THIS_PATH", "NO_CLOSING", "NO_PAGE", "NO_SEARCH", "NO_TURN", "REOPENED", "SAME_MAKER", "SETTLED", "UNKNOWN_EXTRACT", "WAIT_TURN"];
const STRUCTURAL_CEILING_MEMBERS = ["panelSize", "depth", "judgeMaxAttempts", "organMaxAttempts", "maxRecompose", "maxCooldownHoldsPerRun",
  "finalRetryAttempts", "branchingFactor", "compositionSegmentCap", "fixedOrgansPerComposition", "reviewerCallsPerNode", "synthesizerMaxRounds",
  "evaluatorMaxRounds", "maxDepth"];

/**
 * The sites the sweep cannot read by itself, each with its file, its code argument as written and how many such sites the file has.
 * `catchAll`: the code carries a detail from outside our code (a vendor's code, an HTTP status) after its name, so it is never on
 * the list and is stored as the catch-all; its bare codes, where it has any, are listed.
 */
export const DECLARED_CODE_SITES: readonly (DeclaredSite & Readonly<{ catchAll?: true; why: string }>)[] = [
  { file: "apps/api/src/index.ts", expr: "ASK_MODEL_REFUSALS.NO_REACHABLE_CANDIDATE.code", count: 1, codes: ["ASK_MODEL_CANDIDATE_UNAVAILABLE"],
    why: "a member of apps/api/src/ask-model-picker.ts ASK_MODEL_REFUSALS" },
  { file: "apps/api/src/index.ts", expr: "refusal.code", count: 1, codes: ["ASK_MODEL_STRENGTH_BUDGET_TOO_SMALL", "ASK_MODEL_CANDIDATE_UNAVAILABLE"],
    why: "a member of ASK_MODEL_REFUSALS, by the picker's reason" },
  { file: "apps/api/src/question-language/transport.ts", expr: "code", count: 1, catchAll: true,
    codes: ["QUESTION_LANGUAGE_FAST_CHECK_ABORTED", "QUESTION_LANGUAGE_FAST_CHECK_REPLY_EMPTY", "QUESTION_LANGUAGE_FAST_CHECK_REPLY_TOO_LARGE",
      "QUESTION_LANGUAGE_FAST_CHECK_URL_INVALID", "QUESTION_LANGUAGE_FAST_CHECK_USAGE_UNRECORDED", "QUESTION_LANGUAGE_FAST_CHECK_SEND_FAILED",
      "QUESTION_LANGUAGE_FAST_CHECK_REPLY_UNREADABLE", "QUESTION_LANGUAGE_FAST_CHECK_GATE_FAILED", "QUESTION_LANGUAGE_FAST_CHECK_SKIPPED_DAY_POT",
      "QUESTION_LANGUAGE_FAST_CHECK_SPEND_RECORD_DOWN"],
    why: "the fast check's own failures, its skip codes (fast-check.ts) and a typed code it passes on; QUESTION_LANGUAGE_FAST_CHECK_HTTP_<status> names an HTTP status" },
  { file: "apps/api/src/start-step/person-gates.ts", expr: "class PersonGateHeld extends PreviewGateUnavailable", count: 1, codes: ["PROVIDER_GATE_UNAVAILABLE"],
    why: "preview-test.ts's PreviewGateUnavailable hands super() this code; the class only tells a call the server's guard held from one the gate refused" },
  { file: "apps/runner/src/index.ts", expr: "PATHS_RUN_CODES.unconfigured", count: 1, codes: ["PATHS_RUNNER_UNCONFIGURED"], why: "paths-run.ts PATHS_RUN_CODES" },
  { file: "apps/runner/src/index.ts", expr: "PATHS_RUN_CODES.overReceipt", count: 2, codes: ["PATHS_OVER_RECEIPT"], why: "paths-run.ts PATHS_RUN_CODES" },
  { file: "apps/runner/src/paths-run.ts", expr: "PATHS_RUN_CODES.noSet", count: 1, codes: ["PATHS_SET_MISSING"], why: "PATHS_RUN_CODES" },
  { file: "apps/runner/src/index.ts", expr: "code", count: 4,
    codes: ["ANSWER_MEMORY_OBSERVATION_FAILED", "ANSWER_PERSIST_FAILED", "COMPOSITION_CONTRACT_ERROR", "EVALUATOR_CONTRACT_ERROR", "SERVE_GATE_CHAIN_FAILED",
      "SERVE_LEDGER_APPEND_FAILED", "TERMINAL_ACTIVATION_DRAIN_FAILED", "TERMINAL_ACTIVATION_EVALUATION_FAILED", "TERMINAL_STATE_READ_FAILED"],
    why: "parseContent's and runnerStage's callers; the other two are the task's scrubbed copy of a failure and the map's spend stop read back from a code it already threw" },
  { file: "apps/runner/src/index.ts", expr: "organFailureCode", count: 1, codes: ["COMPOSITION_CONTRACT_ERROR", "EVALUATOR_CONTRACT_ERROR"],
    why: "callSynthesisRole is exported; its callers (the answer's writer and checker, in this file) pass these two" },
  { file: "apps/api/src/support/incidents.ts", expr: "code", count: 1,
    codes: ["SUPPORT_INCIDENT_ID_INVALID", "SUPPORT_INCIDENT_SOURCE_REF_INVALID", "SUPPORT_INCIDENT_SUMMARY_INVALID"],
    why: "validateSupportIncidentText is exported; its callers (this file and apps/runner/src/support-incident-cli.ts) pass these three" },
  { file: "apps/api/src/support/model-reservation.ts", expr: "result.code === \"SUPPORT_DISABLED\"\n          ? \"SUPPORT_DISABLED\" : \"SUPPORT_MODEL_UNAVAILABLE\"",
    count: 1, codes: ["SUPPORT_DISABLED", "SUPPORT_MODEL_UNAVAILABLE"], why: "its two literals" },
  { file: "apps/runner/src/path-climb-sources.ts", expr: "failure", count: 1, codes: ["MAIN_ANSWER_ENCRYPTION_REQUIRED", "PATH_CLIMB_ENCRYPTION_REQUIRED"],
    why: "the two codes its callers pass" },
  { file: "apps/runner/src/public-tree-sources.ts", expr: "failure", count: 1, codes: ["MAIN_ANSWER_ENCRYPTION_REQUIRED", "PATH_CLIMB_ENCRYPTION_REQUIRED"],
    why: "the two codes its callers pass" },
  { file: "apps/runner/src/run-settings.ts", expr: "first.split(\":\")[0]!", count: 1,
    codes: ["SETTINGS_HASH_UNDECLARED", "MAP_CONTRACT_HASH_MISMATCH", "ENGINE_CONTRACT_HASH_MISMATCH"],
    why: "the settings check's refusals; a settings reader's own refusal comes back as the code it threw" },
  { file: "apps/runner/src/web-researched.ts", expr: "`WEB_RESEARCHED_${outcome}`", count: 1, codes: WEB_STORE_REFUSALS.map((outcome) => `WEB_RESEARCHED_${outcome}`),
    why: "a refusal of the web store's writers" },
  { file: "apps/runner/src/web-step.ts", expr: "outcome === \"NOT_LIVE\" ? \"WEB_EVIDENCE_NOT_LIVE\" : `WEB_EVIDENCE_${outcome}`", count: 1,
    codes: WEB_STORE_REFUSALS.map((outcome) => `WEB_EVIDENCE_${outcome}`), why: "a refusal of the web store's writers" },
  { file: "packages/billing-core/src/payments.ts", expr: "full", count: 1, sets: ["PAYMENT_ERROR_CODES"], catchAll: true,
    why: "a payment code, or the code with the payment provider's own detail after a colon" },
  { file: "packages/db/src/index.ts", expr: "code", count: 2, sets: ["CARRY_ON_DIG_REFUSALS", "READMISSION_REFUSALS"], why: "a database refusal of its set" },
  { file: "packages/db/src/release-state.ts", expr: "code", count: 1, sets: ["RELEASE_REFUSALS"], why: "a database refusal of its set" },
  { file: "packages/db/src/run-supersession.ts", expr: "code", count: 1, sets: ["SUPERSESSION_REFUSALS"], why: "a database refusal of its set" },
  { file: "packages/evaluator/src/index.ts", expr: "code", count: 1,
    codes: ["EVALUATOR_ADDON_RUN_ID_INVALID", "EVALUATOR_DOMAIN_ID_INVALID", "EVALUATOR_DOMAIN_REFUSAL_REASON_INVALID", "EVALUATOR_HARVEST_RUN_ID_INVALID",
      "EVALUATOR_PROFILE_STRATEGY_ROW_KEY_INVALID", "EVALUATOR_PROFILE_STRATEGY_SOURCE_REF_INVALID", "EVALUATOR_TAG_EVENT_REASON_INVALID",
      "EVALUATOR_TAG_INPUT_HASH_INVALID", "EVALUATOR_TAG_PROVENANCE_INVALID", "EVALUATOR_TAG_QUESTION_INVALID", "EVALUATOR_TAG_RUN_ID_INVALID",
      "EVALUATOR_DOMAIN_RUN_ID_INVALID", "EVALUATOR_DOMAIN_PROVIDER_INVALID", "EVALUATOR_DOMAIN_MODEL_ID_INVALID", "EVALUATOR_DOMAIN_MODEL_VERSION_INVALID",
      "EVALUATOR_DOMAIN_PROVENANCE_INVALID"],
    why: "requireNonblank's callers, the five admission pairs included" },
  { file: "packages/payments-netopia/src/notice.ts", expr: "`NETOPIA_IPN_KEYS_INVALID:${why}`", count: 1, catchAll: true,
    why: "the payment notice's key check, with which check failed after a colon; thrown on the API's payment path only" },
  { file: "packages/providers/src/preview-gate-state.ts", expr: "refusal", count: 1, sets: ["PREVIEW_GATE_REOPEN_REFUSALS"], why: "the gate's re-open refusals" },
  ...[
    "class PreviewUnbilledRefusal extends ProviderUnbilledRefusal", "class PreviewVendorRefusedUnbilled extends PreviewUnbilledRefusal",
    "class PreviewGateUnsent extends PreviewUnbilledRefusal", "class PreviewModelCooling extends PreviewVendorRefusedUnbilled",
    "class PreviewModelNotServed extends PreviewVendorRefusedUnbilled", "class PreviewChargeBookedMax extends ProviderSentBilledFailure"
  ].map((expr) => ({ file: "packages/providers/src/preview-test.ts", expr, count: 1, codes: ["PROVIDER_CALL_FAILED"],
    why: "unbilled-refusal.ts's ProviderUnbilledRefusal and ProviderSentBilledFailure hand super() this literal; these pass on a message only" })),
  { file: "packages/register/src/index.ts", expr: "`STRUCTURAL_CEILING_${name.toUpperCase()}_INVALID`", count: 1,
    codes: STRUCTURAL_CEILING_MEMBERS.map((name) => `STRUCTURAL_CEILING_${name.toUpperCase()}_INVALID`), why: "STRUCTURAL_CEILING_MEMBERS" },
  { file: "packages/settlement/src/index.ts", expr: "code", count: 1, codes: ["SCORECARD_TASK_CLASS_UNRESOLVED", "SCORECARD_TASK_CLASS_AMBIGUOUS"],
    why: "its two literals" },
  { file: "packages/story/src/path-final.ts", expr: "class StoryCheckNeverAsked extends TypedDomainError", count: 1,
    codes: ["STORY_PATHS_INPUT_OVER_LIMIT", "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "PROVIDER_SENT_INPUT_OVER_LIMIT"],
    why: "it keeps the 100K line's own refusal code: storyCheckerWatch builds it only for a call storyLineRefused, one of STORY_LINE_REFUSAL_CODES" }
];

