import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type Answer } from "@debateai/contract";
import { AnswerHonestyDrawer } from "../../apps/ui/components/AnswerHonestyDrawer.js";
import { PublicHonestyDrawer } from "../../apps/ui/components/PublicHonestyDrawer.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { conditionRecordReasonLines } from "../../apps/ui/lib/v3/labels.js";
import { createLiveRunState } from "../../apps/ui/lib/v3/liveEvents.js";
import {
  PREVIEW_MODEL_ROWS,
  PREVIEW_PROVIDER_NAMES,
  PREVIEW_PROVIDER_REF_MODELS
} from "../../packages/providers/src/preview-models.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

/*
 * The debate page never names an AI model. The honesty drawer printed a condition-mark record's reason as the runner
 * wrote it, and the runner writes engine text there that can name a model or its maker: a member that sat out is
 * `RUN_PANEL_REVISED:<provider ref>=PROVIDER_BUSY`, one missing when the debate started `CLAIM_PANEL_REVISED:<provider
 * ref>=<code>`, a failed panel seat `<maker>: PROVIDER_ERROR`, a position left unserved `<maker> position <id>`. The
 * drawer now says a fixed sentence per reason code, and a plain sentence for a code it does not know. The public page
 * has no place for a record at all: its snapshot carries none.
 */

const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(MESSAGES, locale, `${namespace}.json`), "utf8")) as Record<string, string>;
const miscEn = catalog("en", "misc");
const chromeEn = catalog("en", "debateChrome");
const publicEn = catalog("en", "public");
const v4En = catalog("en", "v4");
const homeEn = catalog("en", "home");
const words = (key: string): string => {
  const value = chromeEn[key];
  if (value === undefined) throw new Error(`catalogue lacks ${key}`);
  return value;
};

/** Every name the repository knows a model by: the reviewed rows' model ids and their last part, makers, providers and refs. */
const KNOWN_NAMES: readonly string[] = [...new Set([
  ...PREVIEW_MODEL_ROWS.map((row) => row.model),
  ...PREVIEW_MODEL_ROWS.map((row) => row.model.split("/").at(-1)!),
  ...PREVIEW_MODEL_ROWS.map((row) => row.maker),
  ...PREVIEW_PROVIDER_NAMES,
  ...Object.keys(PREVIEW_PROVIDER_REF_MODELS),
  ...Object.values(PREVIEW_PROVIDER_REF_MODELS)
])];
/** The reason codes a person must never read either. */
const RAW_CODES = ["RUN_PANEL_REVISED", "CLAIM_PANEL_REVISED", "PROVIDER_BUSY", "PROVIDER_GATE_UNAVAILABLE", "PROVIDER_ERROR",
  "PRODUCER_GRADING_FORBIDDEN", "CLAIM_PROVIDER_ABSENT", "MONO_MAKER_RUN"];

const namesFound = (html: string): string[] =>
  KNOWN_NAMES.filter((name) => html.toLowerCase().includes(name.toLowerCase()));

const noop = () => {};
type Record_ = Answer["condition_mark_records"][number];

function record(mark: Record_["mark"], reason: string, liftPath: string | null = null): Record_ {
  return {
    mark, scope: "answer", subject_ref: "node:fair:pro", reason, lift_path: liftPath, served_root_rule: null,
    call_site_key: null, planned_leg_count: null, terminal_transport_outcome: null, review_outcome: null,
    hidden_strength: null, hidden_score_threshold: null, hidden_score_threshold_source_ref: null,
    excluded_from_served_number: null, judged_basis_count: null, affected_node_ids: ["node:fair:pro"]
  };
}

/** The records the runner writes when members drop, each naming `ref`, `other` (provider refs) and `maker`, `rival` (makers). */
function droppedMemberRecords(ref: string, other: string, maker: string, rival: string): Record_[] {
  return [
    record("CRITIQUE-UNAVAILABLE", `CLAIM_PANEL_REVISED:${other}=CLAIM_PROVIDER_ABSENT|RUN_PANEL_REVISED:${ref}=PROVIDER_BUSY`,
      "RESTORE_PINNED_PROVIDER_AND_RUN_AGAIN"),
    record("SINGLE-LINEAGE", `RUN_PANEL_REVISED:${ref}=PROVIDER_BUSY,${other}=PROVIDER_GATE_UNAVAILABLE`, "RESTORE_PINNED_PROVIDER_AND_RUN_AGAIN"),
    { ...record("PANEL-PARTIAL", `${maker}: PROVIDER_ERROR; ${rival}: PRODUCER_GRADING_FORBIDDEN (answered by ${maker})`,
      "Re-ask to collect the assessments the failed panel members owed"), scope: "node" },
    record("UNSERVED-MAKER-POSITION",
      `The answer the judges chose was served: ${maker} position node:fair:pro; ${rival} position node:fair:con remains graph-visible but unserved`,
      "Serve the other maker root in a separately ruled answer"),
    // A code this page has never seen, carrying a model id: the plain fallback, never the code or the id.
    record("DEGRADED-DIVERSITY", `SEAT_SWAPPED_IN_FLIGHT:${ref}->${other}`)
  ];
}

function answerWith(records: readonly Record_[]): Answer {
  const base = buildFairShapedAnswer();
  return buildFairShapedAnswer({
    condition_marks: [...new Set([...base.condition_marks, ...records.map((one) => one.mark)])],
    condition_mark_records: [...base.condition_mark_records, ...records]
  });
}

function ownDrawer(answer: Answer): string {
  return renderToStaticMarkup(
    <AnswerHonestyDrawer
      answer={answer}
      live={createLiveRunState()}
      ledgerDigest={null}
      ledgerError={null}
      inspection={null}
      inspectionError={null}
      onShowInspection={noop}
      onUnlinkMemory={noop}
      actionState={null}
      investigationInput={{}}
      onInvestigationInput={noop}
      onRecordInvestigation={noop}
      answerExport={{ available: false, reason: "LEDGER_DIGEST_PENDING", message: "Test-layer export pending." }}
      token={null}
      onClose={noop}
      catalog={miscEn}
      debateChromeCatalog={chromeEn}
    />
  );
}

/** The drawer's visible text: the markup without its tags and attributes. */
const visible = (html: string): string => html.replace(/<[^>]*>/gu, " ").replace(/&#x27;/gu, "'").replace(/&quot;/gu, '"').replace(/&amp;/gu, "&");

describe("the own debate page's honesty drawer says what happened, never which model", () => {
  const glm = "preview:fixture-a";
  const luna = "preview:gpt-6-luna-nanogpt";
  const html = ownDrawer(answerWith(droppedMemberRecords(glm, luna, "Z.AI", "OpenAI")));
  const text = visible(html);

  it("says in plain words that an AI sat out, was missing at the start, or did not answer", () => {
    expect(text).toContain(words("debateChrome.conditionReason.satOutOne"));
    expect(text).toContain(words("debateChrome.conditionReason.satOutSome"));
    expect(text).toContain(words("debateChrome.conditionReason.absentOne"));
    expect(text).toContain(words("debateChrome.conditionReason.memberNoAnswer"));
    expect(text).toContain(words("debateChrome.conditionReason.sameCompany"));
    expect(text).toContain(words("debateChrome.conditionReason.unknown"));
    expect(words("debateChrome.conditionReason.satOutOne")).toBe("One of the AIs stopped answering and sat out the rest of this debate.");
  });

  it("names none of the models, makers, providers or refs, in the text or the markup", () => {
    expect(namesFound(html)).toEqual([]);
  });

  it("prints no reason code", () => {
    for (const code of RAW_CODES) expect(text, code).not.toContain(code);
    expect(text).not.toContain("SEAT_SWAPPED_IN_FLIGHT");
  });
});

describe("walking every model the repository knows", () => {
  it("no reason that names one reaches the drawer", () => {
    const refs = Object.keys(PREVIEW_PROVIDER_REF_MODELS);
    for (const row of PREVIEW_MODEL_ROWS) {
      const ref = refs.find((candidate) => PREVIEW_PROVIDER_REF_MODELS[candidate] === row.model) ?? row.model;
      // The model id itself where the runner writes a ref, and its maker where it writes a maker.
      for (const [named, maker] of [[ref, row.maker], [row.model, row.maker], [`${row.provider}:${row.model}`, row.model]] as const) {
        const html = ownDrawer(answerWith(droppedMemberRecords(named, row.model, maker, row.provider)));
        expect(namesFound(html), `${row.model} as ${named}`).toEqual([]);
      }
    }
  });
});

describe("one fixed sentence per reason code", () => {
  const lines = (reason: string) => conditionRecordReasonLines({ reason }, chromeEn);

  it("words each code the runner writes", () => {
    expect(lines("RUN_PANEL_REVISED:a=PROVIDER_BUSY")).toEqual([words("debateChrome.conditionReason.satOutOne")]);
    expect(lines("RUN_PANEL_REVISED:a=PROVIDER_BUSY,b=PROVIDER_GATE_UNAVAILABLE")).toEqual([words("debateChrome.conditionReason.satOutSome")]);
    expect(lines("CLAIM_PANEL_REVISED:a=CLAIM_PROVIDER_ABSENT")).toEqual([words("debateChrome.conditionReason.absentOne")]);
    expect(lines("CLAIM_PANEL_REVISED:a=X,b=Y")).toEqual([words("debateChrome.conditionReason.absentSome")]);
    expect(lines("MONO_MAKER_RUN")).toEqual([words("debateChrome.conditionReason.oneCompany")]);
    expect(lines("CLAIM_PANEL_REVISED:a=X|MONO_LINEAGE_DEPTH_NOT_EXPANDED:requested_depth=3")).toEqual([
      words("debateChrome.conditionReason.absentOne"), words("debateChrome.conditionReason.notDeeper")
    ]);
    expect(lines("RUN_COST_ENVELOPE_MONEY_REACHED")).toEqual([words("debateChrome.conditionReason.spendingLimit")]);
    expect(lines("RUN_COST_ENVELOPE_EXHAUSTED")).toEqual([words("debateChrome.conditionReason.callLimit")]);
    expect(lines("DAILY_COST_ENVELOPE_REACHED")).toEqual([words("debateChrome.conditionReason.dayLimit")]);
    expect(lines("PERSON_ALLOWANCE_REACHED")).toEqual([words("debateChrome.conditionReason.quotaUsed")]);
    expect(lines("PROVIDER_USAGE_UNREPORTED")).toEqual([words("debateChrome.conditionReason.usageUnreported")]);
    expect(lines("Anthropic: TIMEOUT; OpenAI: PROVIDER_ERROR; RUN_COST_ENVELOPE_MONEY_REACHED")).toEqual([
      words("debateChrome.conditionReason.memberNoAnswer"), words("debateChrome.conditionReason.spendingLimit")
    ]);
    expect(lines("x: CONSTRUCTION_ERROR; y: UNCONFIGURED_FAMILY")).toEqual([words("debateChrome.conditionReason.memberNotAsked")]);
    expect(lines("x: PARSE_FAILURE; y: SCHEMA_FAILURE")).toEqual([words("debateChrome.conditionReason.memberUnreadable")]);
  });

  it("gives a reason with no code the page knows one plain sentence that names nothing", () => {
    for (const reason of ["SOMETHING_NEW", "DR-139(4): row is ACTIVE", "OpenAI position n1", "x: SOMETHING_NEW", " | ; "]) {
      expect(lines(reason), reason).toEqual([words("debateChrome.conditionReason.unknown")]);
    }
  });
});

describe("the public page has no place for a run's reasons", () => {
  const snapshot = {
    public_ref: "22222222-2222-4222-8222-222222222222", author_pseudonym: "Made-up Author", question: "A made-up public question?",
    published_at: "2026-08-24T00:00:00.000Z",
    answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate",
      summary_segments: [{ text: "A made-up summary." }], badges: [], residual_objections: [], reversal_point: "A made-up turn.",
      as_of: "2026-08-24T00:00:00.000Z" }
  };

  it("refuses a snapshot whose answer carries a record, so no reason that names a model is ever published", () => {
    const withRecords = { ...snapshot, answer: { ...snapshot.answer,
      condition_mark_records: droppedMemberRecords("preview:fixture-a", "preview:gpt-6-luna", "Z.AI", "OpenAI") } };
    expect(PublicDebateSchema.safeParse(withRecords).success).toBe(false);
    expect(PublicDebateSchema.safeParse(snapshot).success).toBe(true);
  });

  it("draws the published debate and its honesty drawer with no model, maker, provider or reason code", () => {
    const debate = PublicDebateSchema.parse(snapshot);
    const page = renderToStaticMarkup(
      <PublicDebatePageClient debate={debate} locale="en" storyLocale="en" storyCatalog={publicEn} publicCatalog={publicEn}
        homeCatalog={homeEn} v4Catalog={v4En} />
    );
    const drawer = renderToStaticMarkup(<PublicHonestyDrawer answer={debate.answer} catalog={publicEn} locale="en" onClose={noop} />);
    for (const html of [page, drawer]) {
      expect(namesFound(html)).toEqual([]);
      for (const code of RAW_CODES) expect(visible(html), code).not.toContain(code);
    }
    expect(visible(page)).toContain("A made-up public question?");
  });
});
