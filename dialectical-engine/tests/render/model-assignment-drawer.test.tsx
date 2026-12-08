import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Answer, AnswerModelAssignment, ExecutionLedgerDigest } from "@debateai/contract";
import { AnswerHonestyDrawer } from "../../apps/ui/components/AnswerHonestyDrawer.js";
import { modelIdentityText } from "../../apps/ui/components/ModelPresentation.js";
import { buildAnswerExport } from "../../apps/ui/lib/v3/answerExport.js";
import { conditionMarkLabel } from "../../apps/ui/lib/v3/labels.js";
import { createLiveRunState } from "../../apps/ui/lib/v3/liveEvents.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import miscRomanian from "../../apps/ui/messages/ro/misc.json" with { type: "json" };
import debateChromeRomanian from "../../apps/ui/messages/ro/debateChrome.json" with { type: "json" };
import composeRomanian from "../../apps/ui/messages/ro/compose.json" with { type: "json" };

/*
 * A21.3 — the finished debate's honesty drawer names the models chosen for each debate job.
 *
 * Owner decisions (2026-09-28, task-A21-carries.md):
 *  - O1: a PLAIN list. Per job, the NAMES of the models chosen, in the node badges' form, under a
 *    plain job name, and ONE sentence that another AI model may have stepped in. No seat number,
 *    thinking level, backup share, scorecard version or "plan list"; that detail stays in the
 *    JSON export.
 *  - O3: a lowered strength is never mentioned.
 * Carries: 2 (the backup mark's COMMITTED label), 4 (a FALLBACK answer seat names no model),
 * 5 (the cross-exchange is one fixed line), 6 (the title claims no use). Final review I4 replaced
 * carry 13's absent-field sentence: an answer with no assignment (every answer without a scorecard,
 * and an unreadable pin) shows NO section, so the legacy drawer is exactly what it was.
 */

const noop = () => {};

function drawerHtml(overrides: Partial<Answer>): string {
  return renderToStaticMarkup(
    <AnswerHonestyDrawer
      answer={buildFairShapedAnswer(overrides)}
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
    />
  );
}

/** Text as React writes it into markup. */
function escaped(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#x27;");
}

const TITLE = "Models chosen for this debate";
const STAND_IN = "Where a chosen model could not be used, another AI model may have stepped in.";
// Final review I4: the sentence carry 13 once showed for an absent assignment. It must never render again.
const RETIRED_NOT_RECORDED = "No record of the models for this debate is available.";
const SITE_SETTING = "This site's usual setting chooses the model for this job.";
const CROSS_EXCHANGE = "The model that wrote each opening position also writes its replies to the other positions.";

/** The new section alone, so no assertion can pass on another section's text. */
function modelsSection(html: string): string {
  const start = html.indexOf(`<section class="stack g4" aria-label="${TITLE}" data-models-chosen="true">`);
  expect(start, "the models section is rendered").toBeGreaterThan(-1);
  const end = html.indexOf("</section>", start);
  return html.slice(start, end + "</section>".length);
}

/** One job's row inside the section (the redesign's job list, 15-classic honesty), found by its plain job name. */
function jobItem(section: string, label: string): string {
  const at = section.indexOf(`<dt class="t2">${escaped(label)}</dt>`);
  expect(at, `job "${label}" is listed`).toBeGreaterThan(-1);
  const start = section.lastIndexOf('<div class="cl-job"', at);
  return section.slice(start, section.indexOf("</dd></div>", at) + "</dd></div>".length);
}

const CLAUDE = { maker: "Anthropic", model_id: "claude-opus-4-7", thinking_level: "high" };
const ALPHA = { maker: "Alpha", model_id: "alpha-large", thinking_level: "high" };
const BETA = { maker: "Beta", model_id: "beta-large", thinking_level: "DEFAULT_ONLY" };
const ETA = { maker: "Eta", model_id: "eta-only-in-cross-exchange", thinking_level: "DEFAULT_ONLY" };
const ZETA = { maker: "Zeta", model_id: "zeta-never-answers", thinking_level: "DEFAULT_ONLY" };

const ASSIGNMENT: AnswerModelAssignment = {
  strength: "BALANCED",
  stepped_down: true,
  scorecard_version: 4,
  roles: [
    { role: "POSITION", seats: [
      { seat_index: 0, source: "SCORECARD", main: CLAUDE, runner_up: BETA, runner_up_share: 0.2 },
      { seat_index: 1, source: "FALLBACK", main: ALPHA, runner_up: null, runner_up_share: 0 }
    ] },
    { role: "SUPPORT_ATTACK", seats: [] },
    { role: "CROSS_EXCHANGE", seats: [
      { seat_index: 0, source: "SCORECARD", main: CLAUDE, runner_up: ETA, runner_up_share: 0.2 },
      { seat_index: 1, source: "FALLBACK", main: ALPHA, runner_up: null, runner_up_share: 0 }
    ] },
    { role: "JUDGE", seats: [
      { seat_index: 0, source: "SCORECARD", main: BETA, runner_up: CLAUDE, runner_up_share: 0.2 }
    ] },
    { role: "REVIEWER", seats: [] },
    { role: "ANSWER_WRITER", seats: [
      { seat_index: 0, source: "SCORECARD", main: CLAUDE, runner_up: null, runner_up_share: 0 }
    ] },
    { role: "ANSWER_CHECKER", seats: [
      { seat_index: 0, source: "FALLBACK", main: ZETA, runner_up: null, runner_up_share: 0 }
    ] }
  ]
};

const badge = (candidate: { maker: string; model_id: string }) =>
  escaped(modelIdentityText(candidate.maker, candidate.model_id));

describe("A21.3 · the honesty drawer names the models chosen for each debate job", () => {
  it("O1 · lists each job's models by name, in the node badges' form, under a plain job name", () => {
    const section = modelsSection(drawerHtml({ model_assignment: ASSIGNMENT }));

    expect(section).toContain(`<h3 class="b">${TITLE}</h3>`);
    // The node cards' own form (ModelPresentation's modelIdentityText), as the cards write it.
    // The redesign names a model as its house and exact id (15-classic "Models chosen": "Anthropic claude-opus-5").
    expect(badge(CLAUDE)).toBe("Anthropic claude-opus-4-7");
    const opening = jobItem(section, "Writing the opening positions");
    expect(opening).toContain(badge(CLAUDE));
    expect(opening).toContain(badge(BETA));
    expect(opening).toContain(badge(ALPHA));
    expect(opening).toContain('class="cl-mName" data-maker="Anthropic" data-model-id="claude-opus-4-7"');
    const judging = jobItem(section, "Judging the arguments");
    expect(judging).toContain(badge(BETA));
    expect(judging).toContain(badge(CLAUDE));
    expect(jobItem(section, "Writing the answer")).toContain(badge(CLAUDE));
    // One plain sentence that another model may have stepped in, once.
    expect(section.split(escaped(STAND_IN))).toHaveLength(2);
    // A job with no seats in this debate is not listed.
    expect(section).not.toContain("Writing supporting and opposing arguments");
    expect(section).not.toContain("Reviewing the arguments");
  });

  it("O1 / O3 · shows no seat, thinking level, share, strength, step-down or scorecard version", () => {
    const section = modelsSection(drawerHtml({ model_assignment: ASSIGNMENT }));
    expect(section).not.toMatch(/seat|thinking|high|DEFAULT_ONLY|%|20|0\.2|scorecard|version|Balanced|BALANCED/iu);
    expect(section).not.toMatch(/below the strength|stepped down|step-down|lower|limits|plan list|backup|fallback/iu);
    // The same section whatever the strength, the step-down or the scorecard version.
    expect(modelsSection(drawerHtml({
      model_assignment: { ...ASSIGNMENT, strength: "BEST", stepped_down: false, scorecard_version: null }
    }))).toBe(section);
  });

  it("carry 4 · a FALLBACK answer-writer or answer-checker seat names no model, only this site's usual setting", () => {
    const section = modelsSection(drawerHtml({ model_assignment: ASSIGNMENT }));
    const checking = jobItem(section, "Checking the answer");
    expect(checking).toContain(escaped(SITE_SETTING));
    expect(checking).not.toContain("data-maker=");
    expect(section).not.toContain("zeta-never-answers");

    const writerFallback = modelsSection(drawerHtml({
      model_assignment: {
        ...ASSIGNMENT,
        roles: ASSIGNMENT.roles.map((entry) => entry.role === "ANSWER_WRITER"
          ? { role: entry.role, seats: [{ ...entry.seats[0]!, source: "FALLBACK" as const }] }
          : entry)
      }
    }));
    const writing = jobItem(writerFallback, "Writing the answer");
    expect(writing).toContain(escaped(SITE_SETTING));
    expect(writing).not.toContain("data-maker=");
  });

  it("carry 5 · the cross-exchange is one fixed line, never listed seat by seat", () => {
    const section = modelsSection(drawerHtml({ model_assignment: ASSIGNMENT }));
    const replying = jobItem(section, "Replying to the other positions");
    expect(replying).toContain(escaped(CROSS_EXCHANGE));
    expect(replying).not.toContain("data-maker=");
    // A model pinned only as a cross-exchange backup never writes one, so it is never named.
    expect(section).not.toContain("eta-only-in-cross-exchange");
  });

  it("carry 6 · the title and its aria-label say chosen, never used", () => {
    const html = drawerHtml({ model_assignment: ASSIGNMENT });
    expect(html).toContain(`aria-label="${TITLE}"`);
    expect(html).not.toContain('aria-label="Models used"');
    expect(html).not.toContain(">Models used<");
  });

  it("final review I4 · an absent assignment adds no section: the legacy drawer is exactly as before", () => {
    // Absent is every answer without a scorecard in force, and an answer whose pin could not be read.
    const html = drawerHtml({});
    expect(html).not.toContain(TITLE);
    expect(html).not.toContain(escaped(RETIRED_NOT_RECORDED));
    expect(html).not.toContain(escaped(STAND_IN));
    expect(html).not.toContain("data-maker=");
    // An assigned answer still gets its section, so the omission is the absent case alone.
    expect(drawerHtml({ model_assignment: ASSIGNMENT })).toContain(`aria-label="${TITLE}"`);
  });

  it("carry 2 / final review m1 · the backup mark reads in its committed plain words, true in every case", () => {
    const html = drawerHtml({ condition_marks: ["BACKUP-MODEL-USED"] });
    // m1: a main whose key reached its bound with only OK answers is handed over too, so the
    // label says the planned model could not be used, never that it was unavailable.
    expect(conditionMarkLabel("BACKUP-MODEL-USED")).toBe("Where a planned AI model could not be used, another one stepped in");
    expect(html).toContain(`>${conditionMarkLabel("BACKUP-MODEL-USED")}<`);
    expect(html).not.toContain(">BACKUP-MODEL-USED<");
  });

  it("O1 · the full detail stays in the JSON export", () => {
    const answer = buildFairShapedAnswer({ model_assignment: ASSIGNMENT });
    const ledgerDigest: ExecutionLedgerDigest = { answer_id: answer.answer_id, run_ref: answer.run_ref, work_items: [], entries: [] };
    const exported = buildAnswerExport({ answer, ledgerDigest, ledgerError: null, live: createLiveRunState() });
    if (!exported.available) throw new Error("the export is available once the digest is read");
    const payload = JSON.parse(decodeURIComponent(exported.href.slice(exported.href.indexOf(",") + 1))) as {
      answer: Answer;
    };
    expect(payload.answer.model_assignment).toEqual(ASSIGNMENT);
  });
});

/** S1b: the runner's two BACKUP-MODEL-USED records, exactly as it writes them (English, BACKUP_MODEL_USED_WORDING). */
const BACKUP_RECORDS = [
  {
    mark: "BACKUP-MODEL-USED", scope: "answer", subject_ref: "Planned AI models",
    reason: "One or more AI models planned for this debate could not be used, so other AI models answered in their place.",
    lift_path: "Ask again later to give the planned AI models another chance.", served_root_rule: null
  },
  {
    mark: "BACKUP-MODEL-USED", scope: "answer", subject_ref: "Extra AI model",
    reason: "An AI model chosen to add variety to this debate could not be used, so the usual AI model answered in its place.",
    lift_path: "Ask again later if you want that extra variety.", served_root_rule: null
  }
] as const;

function romanianDrawerHtml(overrides: Partial<Answer>): string {
  return renderToStaticMarkup(
    <AnswerHonestyDrawer
      answer={buildFairShapedAnswer(overrides)}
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
      catalog={miscRomanian}
      debateChromeCatalog={debateChromeRomanian}
      composeCatalog={composeRomanian}
    />
  );
}

describe("S1b · the drawer speaks the page's language: the stand-in records and the chosen models", () => {
  it("prints both BACKUP-MODEL-USED records in Romanian, and every other record's reason in fixed words", () => {
    const base = buildFairShapedAnswer();
    const html = romanianDrawerHtml({
      condition_marks: [...base.condition_marks, "BACKUP-MODEL-USED"],
      condition_mark_records: [...base.condition_mark_records, ...BACKUP_RECORDS]
    });
    for (const kind of ["standIn", "usual"] as const) {
      const subject = miscRomanian[`misc.answerHonesty.backupRecord.${kind}.subject`];
      const reason = miscRomanian[`misc.answerHonesty.backupRecord.${kind}.reason`];
      const liftPath = miscRomanian[`misc.answerHonesty.backupRecord.${kind}.liftPath`];
      expect(html, kind).toContain(`<span class="mut">${escaped(subject)}</span>`);
      expect(html, kind).toContain(`<p class="t2">${escaped(reason)}</p>`);
      expect(html, kind).toContain(escaped(miscRomanian["misc.answerHonesty.liftPath"].replace("{liftPath}", liftPath)));
    }
    // Not the runner's English: none of the two records' three sentences is printed as it came.
    for (const record of BACKUP_RECORDS) {
      for (const english of [record.subject_ref, record.reason, record.lift_path]) expect(html).not.toContain(escaped(english));
    }
    // Another mark's record never shows the runner's reason (it can name a model): a reason with no code the page
    // knows gets the catalogue's plain fallback sentence.
    expect(html).not.toContain(escaped("The owed consistency check has no recorded execution at terminal."));
    expect(html).toContain(`<p class="t2" data-record-reason="true">${escaped(debateChromeRomanian["debateChrome.conditionReason.unknown"])}</p>`);
  });

  it("titles the models section in Romanian, never in English", () => {
    const html = romanianDrawerHtml({ model_assignment: ASSIGNMENT });
    expect(html).toContain(`<h3 class="b">${escaped(miscRomanian["misc.answerHonesty.modelsChosen.title"])}</h3>`);
    expect(html).not.toContain(TITLE);
  });
});
