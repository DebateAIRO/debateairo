// tests/integration/report-mail-wish-0198.test.ts
// Migration 0198 on real PostgreSQL, in tests/support/r22-world.ts (the REAL API over real HTTP, on the product's own logins): the report
// by email. A person presses "Write my report" with the box ticked on the real route; the wish is kept with the version, once, whatever a
// second press ticks; the API's mail sweep (./apps/api/src/report-mail.ts, as main.ts composes it, on the pool outside any request) mails
// it once the version is written, with the PDF the website's own report code makes in a worker thread, and never for a version that was
// not written. A failed send waits and is tried again, then given up. No vendor is contacted and no real mail leaves (a memory channel);
// a report that failed is written past its triggers as the database's own fixtures do. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RunTotalsSchema } from "@debateai/contract";
import { encrypt, generateDek } from "@debateai/crypto";
import { createPool, PostgresReportMailSweepRepository, type Pool } from "@debateai/db";
import { mailAttachmentFactsOf, renderMail } from "@debateai/mail-templates";
import { MemoryTemplatedMailSender, type TemplatedMail } from "../../apps/api/src/mail-channel.js";
import { ReportMailReconciler, type ReportMailPorts } from "../../apps/api/src/report-mail.js";
import { reportPdfMaker, type ReportPdfMaker } from "../../apps/api/src/report-pdf.js";
import { reopenInvestigation, writeReport } from "../../apps/ui/lib/v4/load.js";
import { ask, FREE, panelAgrees, PREMIUM } from "../support/r22-pages.js";
import { startR22World, type R22Account, type R22World } from "../support/r22-world.js";
import { provisionRlsLogins } from "../support/rls-logins.js";

const APP = "https://dezbatere.test";
const ADDRESS = "ines@example.test";
const FAKE_PDF: ReportPdfMaker = async () => ({ kind: "PDF", filename: "debate-harbour-2026-11-29.pdf", bytes: Buffer.from("%PDF-1.4 made-up") });

let world: R22World;
let author: R22Account;
let root: string;
const dek = generateDek();
const opened: Pool[] = [];

beforeAll(async () => {
  world = await startR22World();
  world.setScript(panelAgrees);
  author = await world.account("ines", "PLUS");
  // The account's sign-in address, sealed under a key of the test's own, as the account's row holds it.
  await world.database.pool.query(`UPDATE identity."user" SET email_ciphertext=$2::jsonb WHERE owner_ref=$1`, [author.ownerRef,
    JSON.stringify(encrypt(dek, Buffer.from(ADDRESS), ["identity", "user.email_ciphertext", author.userId, "run:none", author.userId, `user-dek:${author.userId}`, "1"]))]);
  root = (await ask(author, `Should Harbour Town light the pier at night? ${randomUUID().slice(0, 8)}`, { settings: PREMIUM })).id;
  await world.settle();
}, 900_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await world?.stop();
});

/** The sweep as main.ts composes it, with a memory channel and the given PDF maker; `log` collects its fixed lines. */
function sweep(makePdf: ReportPdfMaker, channel: Pick<MemoryTemplatedMailSender, "sendTemplated"> = new MemoryTemplatedMailSender(), log: string[] = []) {
  const ports: ReportMailPorts = {
    repository: new PostgresReportMailSweepRepository(world.runtimePool),
    users: { load: async () => Buffer.from(dek) },
    channel,
    readReport: (ownerRef, runId) => world.api.readReportForMail(ownerRef, runId),
    makePdf, appUrl: APP, log: (line) => { log.push(line); }
  };
  return new ReportMailReconciler(ports);
}

const wishes = async () => (await world.database.pool.query<{ report_version: number | null; public: boolean; outcome: string | null; attempts: number }>(
  `SELECT report_version, public_report_id IS NOT NULL AS public, outcome, attempts FROM identity.report_mail_wish WHERE owner_ref=$1 ORDER BY requested_at`,
  [author.ownerRef])).rows;

/** Writes past every trigger, as the database's own fixtures do. */
async function seeded(sql: string, values: readonly unknown[]): Promise<void> {
  const seed = await world.database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

describe("0198: the report by email", () => {
  it("a ticked press keeps one wish for its version, and a second press, ticked or not, keeps it as it is", async () => {
    expect(await author.client.writeReport(root, { emailReport: true })).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0, email_report: true });
    // A press without the box answers the same version and says nothing of mail; the wish stays.
    expect(await author.client.writeReport(root)).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0 });
    // The page's own press, ticked again: the same one wish.
    expect(await writeReport(root, author.client, { emailReport: true })).toEqual({ kind: "WRITING", reportVersion: 1, waitingForDigs: 0, emailed: true });
    expect(await wishes()).toEqual([{ report_version: 1, public: false, outcome: null, attempts: 0 }]);
  }, 120_000);

  it("nothing is mailed while the version is written; once it is ready, one mail with the PDF and the link, and never a second", async () => {
    const channel = new MemoryTemplatedMailSender();
    expect(await sweep(FAKE_PDF, channel).reconcile()).toBe(0);
    expect(channel.messages).toEqual([]);
    await world.settle();
    expect((await author.client.readInvestigation(root))).toMatchObject({ current: 1 });
    expect(await sweep(FAKE_PDF, channel).reconcile()).toBe(1);
    expect(await sweep(FAKE_PDF, channel).reconcile()).toBe(0);
    expect(channel.messages).toHaveLength(1);
    const { mail, raw } = channel.messages[0]!;
    expect(mail).toMatchObject({ to: ADDRESS, templateId: "REPORT_READY", locale: "en",
      params: { reportUrl: `${APP}/debates/${root}/report`, pdfLanguage: "false", pdfTooLarge: "false" } });
    expect(mail.params).not.toHaveProperty("publicUrl");
    expect([...mailAttachmentFactsOf(mail.attachments ?? [])]).toContain("REPORT_PDF");
    expect(raw).toContain('filename="debate-harbour-2026-11-29.pdf"');
    expect(await wishes()).toEqual([{ report_version: 1, public: false, outcome: "SENT", attempts: 1 }]);
  }, 600_000);

  it("the report read for the mail carries the totals of the debate and its digs, counted on the sweep's own login outside any request", async () => {
    const report = await world.api.readReportForMail(author.ownerRef, root);
    expect(report?.rootRunId).toBe(root);
    const totals = RunTotalsSchema.parse(report?.totals);
    // The same count the owner's own read gives (GET /v1/runs/{id}/calls), made in the owner's request.
    expect(totals).toEqual((await author.client.readRunCalls(root)).totals);
    expect(totals.calls).toBeGreaterThan(0);
    expect(totals.ais).toBeGreaterThan(0);
  }, 600_000);

  // The report-for-mail read takes the one-company fact from the root's own receipt (the run read), at the read: set on the stored
  // receipt here past the triggers, read, then taken off again; a root without the member says nothing.
  it("the report read for the mail says one company exactly when the root's own receipt does", async () => {
    expect(await world.api.readReportForMail(author.ownerRef, root)).not.toHaveProperty("oneCompany");
    await seeded("UPDATE core.run SET envelope_basis = envelope_basis || '{\"one_company\": true}'::jsonb WHERE run_id = $1", [root]);
    try {
      expect(await world.api.readReportForMail(author.ownerRef, root)).toMatchObject({ rootRunId: root, oneCompany: true });
    } finally {
      await seeded("UPDATE core.run SET envelope_basis = envelope_basis - 'one_company' WHERE run_id = $1", [root]);
    }
    expect(await world.api.readReportForMail(author.ownerRef, root)).not.toHaveProperty("oneCompany");
  }, 600_000);

  it("a version that was not written sends nothing: its wish settles NOT_WRITTEN", async () => {
    expect((await reopenInvestigation(root, author.client)).kind).toBe("OPEN");
    expect(await author.client.writeReport(root, { emailReport: true })).toMatchObject({ report_version: 2, email_report: true });
    const closing = (await world.database.pool.query<{ investigation_id: string }>(
      "SELECT investigation_id FROM identity.investigation WHERE root_run_id=$1", [root])).rows[0]!;
    await seeded(`INSERT INTO identity.investigation_report (investigation_id, report_version, report_id, owner_ref, root_run_id, outcome, failure_code,
        dossier_fingerprint, ladder_step, left_out, answer_rounds, story_rounds, artifact_refs, spent_micros)
      VALUES ($1, 2, $2, $3, $4, 'FAILED', 'WRITER_FAILED', repeat('a', 64), 1, 0, 0, 0, '[]'::jsonb, 0)`,
      [closing.investigation_id, randomUUID(), author.ownerRef, root]);
    const channel = new MemoryTemplatedMailSender();
    expect(await sweep(FAKE_PDF, channel).reconcile()).toBe(0);
    expect(channel.messages).toEqual([]);
    expect((await wishes()).at(-1)).toEqual({ report_version: 2, public: false, outcome: "NOT_WRITTEN", attempts: 0 });
  }, 300_000);

  it("a send that fails waits and is tried again; the eighth failed try gives up with its log code", async () => {
    // A third version, written: its wish is ready at once.
    expect((await reopenInvestigation(root, author.client)).kind).toBe("OPEN");
    expect(await author.client.writeReport(root, { emailReport: true })).toMatchObject({ report_version: 3, email_report: true });
    await world.settle();
    const failing = { sendTemplated: async (_mail: TemplatedMail) => { throw new Error("SMTP_DOWN"); } };
    const log: string[] = [];
    expect(await sweep(FAKE_PDF, failing, log).reconcile()).toBe(0);
    const waited = (await world.database.pool.query<{ attempts: number; outcome: string | null; wait: number }>(
      `SELECT attempts, outcome, extract(epoch FROM next_try_at - clock_timestamp())::int AS wait FROM identity.report_mail_wish WHERE owner_ref=$1 AND report_version=3`,
      [author.ownerRef])).rows[0]!;
    expect(waited).toMatchObject({ attempts: 1, outcome: null });
    expect(waited.wait).toBeGreaterThan(60);
    // Not due yet: nothing is claimed.
    expect(await sweep(FAKE_PDF, failing, log).reconcile()).toBe(0);
    expect((await wishes()).at(-1)).toMatchObject({ attempts: 1, outcome: null });
    // Its seventh try failed already; due now, the eighth fails too and the wish is given up, said by its code alone.
    await world.database.pool.query("UPDATE identity.report_mail_wish SET attempts=7, next_try_at=clock_timestamp() WHERE owner_ref=$1 AND report_version=3", [author.ownerRef]);
    expect(await sweep(FAKE_PDF, failing, log).reconcile()).toBe(0);
    expect((await wishes()).at(-1)).toMatchObject({ attempts: 8, outcome: "GAVE_UP" });
    expect(log).toEqual(["[REPORT_MAIL_GAVE_UP]"]);
  }, 600_000);

  it("the mailed PDF is made by the website's own report code in a worker thread: a real PDF, named as the download is", async () => {
    expect((await reopenInvestigation(root, author.client)).kind).toBe("OPEN");
    expect(await author.client.writeReport(root, { emailReport: true })).toMatchObject({ report_version: 4, email_report: true });
    await world.settle();
    const channel = new MemoryTemplatedMailSender();
    expect(await sweep(reportPdfMaker(), channel).reconcile()).toBe(1);
    const mail = channel.messages[0]!.mail;
    const attachment = mail.attachments?.[0];
    expect(attachment?.contentType).toBe("application/pdf");
    expect(attachment?.filename).toMatch(/^debate-should-harbour-town-light-the-pier-at-night-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.pdf$/u);
    const bytes = Buffer.from(attachment!.content);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // The AI-content marking the download carries (lib/report/pdfAiMark.ts) is in the mailed file too.
    expect(bytes.toString("latin1")).toContain("trainedAlgorithmicMedia");
  }, 600_000);

  it("on a public debate the wish is the public report's, and the mail still links only the report page", async () => {
    const visitor = await world.account("otto");
    await world.database.pool.query(`UPDATE identity."user" SET email_ciphertext=$2::jsonb WHERE owner_ref=$1`, [visitor.ownerRef,
      JSON.stringify(encrypt(dek, Buffer.from("otto@example.test"), ["identity", "user.email_ciphertext", visitor.userId, "run:none", visitor.userId, `user-dek:${visitor.userId}`, "1"]))]);
    const question = `Should Harbour Town paint the pier? ${randomUUID().slice(0, 8)}`;
    const publicRoot = (await ask(visitor, question, { settings: FREE, publicLane: { freePublicNotice: true } })).id;
    await world.settle();
    expect((await visitor.client.readInvestigation(publicRoot)).public_debate).toBe(true);
    expect(await visitor.client.writeReport(publicRoot, { emailReport: true })).toMatchObject({ report_version: 1, email_report: true });
    expect((await world.database.pool.query<{ public: boolean }>("SELECT public_report_id IS NOT NULL AS public FROM identity.report_mail_wish WHERE owner_ref=$1",
      [visitor.ownerRef])).rows).toEqual([{ public: true }]);
    await world.settle();
    const channel = new MemoryTemplatedMailSender();
    expect(await sweep(FAKE_PDF, channel).reconcile()).toBe(1);
    const publication = (await world.database.pool.query<{ publication_ref: string }>(
      "SELECT report.publication_ref FROM identity.report_mail_wish AS wish JOIN identity.public_report AS report ON report.report_id = wish.public_report_id WHERE wish.owner_ref=$1",
      [visitor.ownerRef])).rows[0]!.publication_ref;
    const { mail } = channel.messages[0]!;
    expect(mail).toMatchObject({ to: "otto@example.test" });
    expect(mail.params).toEqual({ reportUrl: `${APP}/debates/${publicRoot}/report`, pdfLanguage: "false", pdfTooLarge: "false" });
    // The person asked for the report; the public page is not named, in either part of the mail.
    const rendered = renderMail(mail.templateId, mail.locale, mail.params, { attached: mailAttachmentFactsOf(mail.attachments ?? []) });
    for (const part of [rendered.text, rendered.html]) {
      expect(part).not.toContain(publication);
      expect(part).not.toContain("/public/debate/");
    }
  }, 900_000);

  it("only the API's billing role writes a wish, only the cross-account marker runs the sweep, only the export worker reads it", async () => {
    const grantees = async (signature: string) => (await world.database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee);
    expect(await grantees("identity.wish_report_mail(uuid,uuid,uuid,integer,text)")).toEqual(["debateai_billing_runtime"]);
    for (const signature of ["identity.claim_report_mail_wishes(integer)", "identity.read_report_mail_wish(uuid,uuid)", "identity.complete_report_mail_wish(uuid,uuid,text)"]) {
      expect(await grantees(signature), signature).toEqual(["debateai_rls_all_accounts"]);
    }
    expect(await grantees("identity.read_data_export_report_mail_wishes(uuid,uuid)")).toEqual(["debateai_data_export_worker"]);
    expect(await grantees("identity.report_mail_wish_state(uuid)")).toEqual([]);
    // No login reads the table directly, and the request login may not claim: its sweep is the system login's alone.
    expect((await world.database.pool.query<{ readable: boolean }>(`SELECT bool_or(has_table_privilege(role, 'identity.report_mail_wish', 'SELECT')) AS readable
      FROM unnest(ARRAY['debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime','debateai_erasure_runtime','debateai_data_export_worker','debateai_rls_all_accounts']) AS role`)).rows[0]!.readable).toBe(false);
    const logins = await provisionRlsLogins(world.database);
    for (const key of ["AUTHORIZATION_DATABASE_URL", "RUNNER_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.wish_report_mail($1,$2,NULL,1,'en')", [author.ownerRef, root]), key).rejects.toMatchObject({ code: "42501" });
      // The runner's login holds the cross-account marker, as for every sweep granted to it; the other workers may not claim.
      if (key !== "RUNNER_DATABASE_URL") await expect(pool.query("SELECT * FROM identity.claim_report_mail_wishes(1)"), key).rejects.toMatchObject({ code: "42501" });
    }
  }, 120_000);

  it("the wishes leave with the account, and with an erased debate's closings", async () => {
    // The account's link and the closing's are ON DELETE CASCADE (the account's erasure deletes its identity."user" row; an
    // erased debate takes its investigation and closings).
    const cascades = (await world.database.pool.query<{ target: string }>(`SELECT confrelid::regclass::text AS target FROM pg_constraint
      WHERE conrelid='identity.report_mail_wish'::regclass AND contype='f' AND confdeltype='c' ORDER BY 1`)).rows.map((row) => row.target);
    expect(cascades).toEqual(["identity.\"user\"", "identity.investigation_closing", "identity.public_report"]);
    const before = (await wishes()).length;
    expect(before).toBeGreaterThan(0);
    await world.database.pool.query("DELETE FROM identity.investigation WHERE root_run_id=$1", [root]);
    expect(await wishes()).toEqual([]);
  }, 120_000);
});
