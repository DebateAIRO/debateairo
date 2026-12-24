import type { Pool, PoolClient } from "pg";
import type { AuditContextHasher } from "@debateai/crypto";
import type { DataExportStatus } from "@debateai/contract";
import type { AuthSourceContext } from "./identity.js";
import type { DataExportRepository, LinkOutcome, RequestOutcome } from "../../../apps/api/src/data-export/service.js";
import type { DataExportSourcePort, ExportClaim, RawExportRows } from "../../../apps/api/src/data-export/snapshot.js";

function normalized(value: string | undefined, maximum: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return (trimmed === "" ? "unknown" : trimmed).slice(0, maximum);
}

function versioned(value: string): string {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new TypeError("AUDIT_CONTEXT_DIGEST_INVALID");
  return `argon2id-audit:v1:${value}`;
}

export class PostgresDataExportRepository implements DataExportRepository {
  constructor(private readonly pool: Pool, private readonly workerPool: Pool,
    private readonly auditContext: Pick<AuditContextHasher, "hashSourceIp" | "hashUserAgent">) {}

  private async sourceContext(source: AuthSourceContext): Promise<string> {
    const ipArgon2id = versioned(await this.auditContext.hashSourceIp(normalized(source?.ip, 64)));
    const userAgentArgon2id = versioned(await this.auditContext.hashUserAgent(normalized(source?.userAgent, 256)));
    return JSON.stringify({ ipArgon2id, userAgentArgon2id });
  }

  private async transaction<T>(pool: Pool, attempt: boolean, operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (attempt) await client.query("SELECT identity.begin_runtime_audit_attempt()");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async request(input: Parameters<DataExportRepository["request"]>[0]): Promise<RequestOutcome> {
    const source = await this.sourceContext(input.source);
    try {
      const row = await this.transaction(this.pool, true, async client => (await client.query<{
        result_status: RequestOutcome["kind"]; result_requested_at: Date | null; result_retry_after_seconds: number | null;
      }>("SELECT * FROM identity.request_data_export($1,$2,$3,$4,$5,$6::jsonb)",
        [input.userId, input.sessionId, input.grantTokenHash, input.exportId, input.locale, source])).rows[0]!);
      if (row.result_status === "ACCEPTED") return { kind: "ACCEPTED", requestedAt: row.result_requested_at! };
      if (row.result_status === "RATE_LIMITED") return { kind: "RATE_LIMITED", retryAfterSeconds: row.result_retry_after_seconds! };
      return { kind: row.result_status };
    } catch (error) {
      if ((error as { code?: string; message?: string }).code === "P0001"
        && (error as Error).message.includes("STEP_UP_GRANT_GENERATION_INVALID")) return { kind: "STEP_UP_INVALID" };
      throw error;
    }
  }

  async status(userId: string): Promise<DataExportStatus> {
    const row = (await this.pool.query<{ status: DataExportStatus["status"]; requested_at: Date | null; expires_at: Date | null }>(
      "SELECT * FROM identity.read_data_export_status($1)", [userId])).rows[0]!;
    if (row.status === "NONE") return { status: "NONE" };
    if (row.status === "SENT") return { status: "SENT", requested_at: row.requested_at!.toISOString(), expires_at: row.expires_at!.toISOString() };
    return { status: row.status, requested_at: row.requested_at!.toISOString() };
  }

  async claim(workerId: string, leaseSeconds: number): Promise<ExportClaim | null> {
    const row = (await this.workerPool.query("SELECT * FROM identity.claim_data_export($1,$2)", [workerId, leaseSeconds])).rows[0];
    return row == null ? null : { exportId: row.export_id, userId: row.user_id, sessionId: row.session_id,
      ownerRef: row.owner_ref, locale: row.locale, requestedAt: row.requested_at, attempt: row.attempt };
  }

  async renewLease(exportId: string, workerId: string, leaseSeconds: number): Promise<boolean> {
    return (await this.workerPool.query("SELECT identity.renew_data_export_lease($1,$2,$3) ok", [exportId, workerId, leaseSeconds])).rows[0]!.ok;
  }

  async complete(input: Parameters<DataExportRepository["complete"]>[0]): Promise<boolean> {
    return this.transaction(this.workerPool, false, async client => (await client.query(
      "SELECT identity.complete_data_export($1,$2,$3,$4,$5,$6) ok",
      [input.exportId, input.workerId, input.linkTokenHash, input.archiveSha256, input.archiveBytes, input.sentAt])).rows[0]!.ok);
  }

  async fail(exportId: string, workerId: string, reason: "BUILD" | "MAIL" | "ATTEMPTS"): Promise<void> {
    await this.transaction(this.workerPool, false, async client => { await client.query("SELECT identity.fail_data_export($1,$2,$3)", [exportId, workerId, reason]); });
  }

  async sweep(): Promise<readonly { exportId: string; userId: string }[]> {
    return (await this.workerPool.query("SELECT * FROM identity.sweep_data_exports()")).rows.map(row => ({ exportId: row.export_id, userId: row.user_id }));
  }

  async markKeyDestroyed(exportId: string): Promise<void> {
    await this.workerPool.query("SELECT identity.mark_data_export_key_destroyed($1)", [exportId]);
  }

  async liveIds(ids: readonly string[]): Promise<readonly string[]> {
    return (await this.workerPool.query("SELECT identity.live_data_export_ids($1::uuid[]) ids", [ids])).rows[0]!.ids;
  }

  async openLink(userId: string, linkTokenHash: string): Promise<LinkOutcome> {
    const row = (await this.pool.query("SELECT * FROM identity.open_data_export_link($1,$2)", [userId, linkTokenHash])).rows[0]!;
    return row.outcome === "OK" ? { kind: "OK", exportId: row.export_id, archiveSha256: row.archive_sha256,
      requestedAt: row.requested_at } : { kind: row.outcome };
  }

  async recordDownload(exportId: string, userId: string, source: AuthSourceContext): Promise<void> {
    const prepared = await this.sourceContext(source);
    await this.transaction(this.pool, true, async client => { await client.query(
      "SELECT identity.record_data_export_download($1,$2,$3::jsonb)", [exportId, userId, prepared]); });
  }
}

const REQUEST_FUNCTIONS = [
  "identity.request_data_export(uuid,uuid,text,uuid,text,jsonb)",
  "identity.read_data_export_status(uuid)",
  "identity.open_data_export_link(uuid,text)",
  "identity.record_data_export_download(uuid,uuid,jsonb)"
] as const;
const WORKER_FUNCTIONS = [
  "identity.claim_data_export(uuid,integer)",
  "identity.renew_data_export_lease(uuid,uuid,integer)",
  "identity.read_data_export_snapshot_v2(uuid,uuid)",
  "identity.read_data_export_threat_reports(uuid,uuid)",
  // V4 account memory (migration 0131): the reading level, debate visits and dig links.
  "identity.read_data_export_page_memory(uuid,uuid)",
  // The Perplexity plan's stores (0132, 0133): a debate's web evidence, the investigations and the reserve events
  // (debates.json web_sources; account.json investigations and reserve_events).
  "identity.read_data_export_web_evidence(uuid,uuid)",
  "identity.read_data_export_investigations(uuid,uuid)",
  // The new dig model and the month pause (0134): the dig levels, the path rewrites (sealed under each dig's run key),
  // the pauses and the web plans. Wired, into debates.json, beside each dig or debate (apps/api/src/data-export/digs.ts).
  "identity.read_data_export_dig_model(uuid,uuid)",
  // A dig's picks and its path rewrite's material (0135), sealed under each dig's run key. Wired, into debates.json, beside each dig.
  "identity.read_data_export_dig_picks(uuid,uuid)",
  // The final reports over the account's investigations (0136), codes only. Its archive section is not wired yet either;
  // the boot check pins that the worker reaches it.
  "identity.read_data_export_investigation_reports(uuid,uuid)",
  // Contributions to public debates and the Free plan's publications (0137), the path and main-answer updates digs cause (0138),
  // and the quotes kept after a page's text is wiped (0139). The contributions, Free publications, public reports, public dig
  // records and updates are wired, into debates.json (digs.ts); the kept quotes join each debate's web sources.
  "identity.read_data_export_public_debates(uuid,uuid)",
  "identity.read_data_export_public_tree(uuid,uuid)",
  "identity.read_data_export_tree_updates(uuid,uuid)",
  "identity.read_data_export_passage_retention(uuid,uuid)",
  // A path's suggestions (0141), sealed under each set's run key. Its archive section is not wired yet either; the boot check pins
  // that the worker reaches it.
  "identity.read_data_export_path_suggestions(uuid,uuid)",
  // When step 2's small AI read the person's question (0144): wired, into account.json.
  "identity.read_data_export_ask_clarify(uuid,uuid)",
  // When the small AIs before Start ran for the person (0158): wired, into account.json, the time and the kind only.
  "identity.read_data_export_pre_start(uuid,uuid)",
  // The reports the person made with the Report button (0152): wired, into account.json. The words stay under the debate's publication key.
  "identity.read_data_export_public_flags(uuid,uuid)",
  // The statements of reasons, 0156's earlier notices and the answers to the person's reports (0157): wired, into account.json.
  "identity.read_data_export_moderation(uuid,uuid)",
  // V4 start step, Task 39e: the questions not started yet (0162), each part under its question's own key: wired, into account.json.
  "identity.read_data_export_saved_questions(uuid,uuid)",
  // The public debates the person upvoted (0194): wired, into account.json, each debate's public reference and the time only.
  "identity.read_data_export_public_debate_upvotes(uuid,uuid)",
  // The later attempts of the person's own digs' last step (0196): wired, into account.json, which dig and step, the attempt's number,
  // who opened it as a word, and when and how it ended; never the staff member, the release or the models.
  "identity.read_data_export_dig_attempts(uuid,uuid)",
  // The person's wishes to get a report by email (0198): wired, into account.json, which debate and version, when, and how it ended.
  "identity.read_data_export_report_mail_wishes(uuid,uuid)",
  // Sign in with an emailed code (0200): wired, into security.json, the switch and what signed each session in.
  "identity.read_data_export_email_sign_in(uuid,uuid)",
  // A new passkey waits (0201): wired, into security.json, each passkey born new, the session that added it and from when it was trusted.
  "identity.read_data_export_new_passkeys(uuid,uuid)",
  // Remember this device (0208): wired, into security.json, each remembered browser, its end and its last use; never the token's hash.
  "identity.read_data_export_remembered_devices(uuid,uuid)",
  // "Help us improve" (0241): wired, into account.json, the choice through 0235's own state and whether it applies to a debate now;
  // never an opening.
  "identity.read_data_export_improve_setting(uuid,uuid)",
  // Publishing waits for its checks (0241): wired, into account.json, each time the account pressed Publish and it waited; never
  // the session, the digest or the tries.
  "identity.read_data_export_publish_waits(uuid,uuid)",
  // Make public as a request the site keeps (0296): wired, into account.json beside the waits, one list of the person's presses.
  "identity.read_data_export_publish_requests(uuid,uuid)",
  // The help chat's saved conversations (0252): wired, into support.json, each opened with its own key; signed-in ones only.
  "identity.read_data_export_help_chats(uuid,uuid)",
  // The person's "Email me when it has finished" ticks (0257): wired, into account.json, which debate or dig, when, and how it ended.
  "identity.read_data_export_finished_mail_wishes(uuid,uuid)",
  // The ends of the person's debates and digs our team could not continue (0261): wired, into account.json, which one, when, by the team
  // or by itself, why and the calls taken over; never the staff member.
  "identity.read_data_export_run_ends(uuid,uuid)",
  // The person's private copies of public debates (0256): wired, into debates.json, beside each dig kept on a copy (digs.ts), what it
  // wrote there opened under its own key; the page's own text it read stays out.
  "held_copy.read_data_export(uuid,uuid)",
  // How each round of a copy's dig ended, the owner's re-opens and the strays (0262): wired, into debates.json beside each dig (digs.ts).
  "held_copy.read_data_export_way_out(uuid,uuid)",
  // The other cards of a dig made of several cards of a public debate (0297): wired, into debates.json beside its contribution (digs.ts).
  "identity.read_data_export_linked_cards(uuid,uuid)",
  // The debates the person asked to delete (0295): wired, into account.json, which debate, when, and how far it got; no words.
  "debate_deletion.read_data_export(uuid,uuid)",
  // The cleaned versions of the person's debates and their answers to them (0301): wired, into debates.json, beside each debate, opened
  // under its own key (digs.ts).
  "cleaned_version.read_data_export(uuid,uuid)",
  "identity.complete_data_export(uuid,uuid,text,text,bigint,timestamp with time zone)",
  "identity.fail_data_export(uuid,uuid,text)",
  "identity.sweep_data_exports()",
  "identity.mark_data_export_key_destroyed(uuid)",
  "identity.live_data_export_ids(uuid[])"
] as const;

async function roleWitness(pool: Pool) {
  const row = (await pool.query<{
    principal: string; authorization_member: boolean; worker_member: boolean;
    request_count: number; worker_count: number; privileged: boolean;
  }>(`WITH listed AS (
      -- Found through the catalog, never as text: a login without USAGE on a reader's schema (0256's held_copy is the worker's only)
      -- could not even resolve its name, and a name that is not there is no right.
      SELECT procedure.oid, namespace.nspname||'.'||procedure.proname||'('||replace(pg_catalog.oidvectortypes(procedure.proargtypes),', ',',')||')' AS signature
      FROM pg_catalog.pg_proc AS procedure JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=procedure.pronamespace
      WHERE namespace.nspname IN ('identity','held_copy','debate_deletion','cleaned_version'))
    SELECT current_user principal,
      pg_has_role(current_user,'debateai_authorization_runtime','MEMBER') authorization_member,
      pg_has_role(current_user,'debateai_data_export_worker','MEMBER') worker_member,
      (SELECT count(*)::int FROM listed WHERE listed.signature=ANY($1::text[]) AND has_function_privilege(current_user,listed.oid,'EXECUTE')) request_count,
      (SELECT count(*)::int FROM listed WHERE listed.signature=ANY($2::text[]) AND has_function_privilege(current_user,listed.oid,'EXECUTE')) worker_count,
      (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) privileged
    FROM pg_roles WHERE rolname=current_user`, [REQUEST_FUNCTIONS, WORKER_FUNCTIONS])).rows[0];
  return row;
}

export async function assertDataExportDatabaseRoles(requestPool: Pool, workerPool: Pool): Promise<void> {
  try {
    const [request, worker] = await Promise.all([roleWitness(requestPool), roleWitness(workerPool)]);
    if (request === undefined || worker === undefined || request.principal === worker.principal
      || !request.authorization_member || request.worker_member || request.request_count !== 4 || request.worker_count !== 0
      || !worker.worker_member || worker.authorization_member || worker.request_count !== 0 || worker.worker_count !== 42
      || request.privileged || worker.privileged) {
      throw new TypeError("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
    }
  } catch {
    throw new TypeError("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  }
}

/**
 * R22 decision 7: the short quote outlives the passage, so an export after the wipe still holds it. Each quote whose extract
 * is gone joins its debate's extracts, naming the carrier it is sealed under.
 */
function withShownQuotes(webEvidence: unknown, shownQuotes: unknown): unknown {
  if (!Array.isArray(webEvidence) || !Array.isArray(shownQuotes)) return webEvidence;
  return webEvidence.map((item: { run_id?: unknown; web?: { extracts?: Array<{ extract_id?: unknown }> } }) => {
    const here = item.web?.extracts ?? [];
    const gone = shownQuotes.filter((quote: { run_id?: unknown; extract_id?: unknown }) => quote.run_id === item.run_id
      && !here.some((extract) => extract.extract_id === quote.extract_id));
    return gone.length === 0 ? item : { ...item, web: { ...item.web, extracts: [...here,
      ...gone.map((quote: object) => ({ ...quote, found_by: [], sealed_as: "identity.web_shown_quote" }))] } };
  });
}

export class PostgresDataExportSource implements DataExportSourcePort {
  constructor(private readonly pool: Pool) {}

  async readRaw(exportId: string, workerId: string): Promise<RawExportRows> {
    const row = (await this.pool.query<{ snapshot: RawExportRows; threat_reports: unknown; page_memory: Record<string, unknown> | null;
      web_evidence: unknown; investigations: Record<string, unknown> | null; passage_retention: Readonly<{ web_shown_quotes?: unknown }> | null; ask_clarify_calls: unknown; pre_start_calls: unknown; public_flags: unknown; moderation: unknown; saved_questions: unknown; public_debate_upvotes: unknown; dig_attempts: unknown; report_mail_wishes: unknown; email_sign_in: Readonly<{ email_code_setting?: unknown; sign_in_steps?: unknown }> | null; new_passkeys: unknown; remembered_devices: unknown; improve_setting: unknown; publish_waits: unknown; help_chats: unknown; finished_mail_wishes: unknown; run_ends: unknown; delete_requests: unknown;
      dig_model: unknown; dig_picks: unknown; public_debates: unknown; public_tree: unknown; tree_updates: unknown; held_copies: unknown; held_copy_ends: unknown; linked_cards: unknown; cleaned_versions: unknown }>(
      "SELECT identity.read_data_export_snapshot_v2($1,$2) snapshot, identity.read_data_export_threat_reports($1,$2) threat_reports, "
        + "identity.read_data_export_page_memory($1,$2) page_memory, identity.read_data_export_web_evidence($1,$2) web_evidence, "
        + "identity.read_data_export_investigations($1,$2) investigations, identity.read_data_export_passage_retention($1,$2) passage_retention, identity.read_data_export_ask_clarify($1,$2) ask_clarify_calls, "
        + "identity.read_data_export_pre_start($1,$2) pre_start_calls, identity.read_data_export_public_flags($1,$2) public_flags, identity.read_data_export_moderation($1,$2) moderation, "
        + "identity.read_data_export_saved_questions($1,$2) saved_questions, identity.read_data_export_public_debate_upvotes($1,$2) public_debate_upvotes, "
        + "identity.read_data_export_dig_attempts($1,$2) dig_attempts, identity.read_data_export_report_mail_wishes($1,$2) report_mail_wishes, "
        + "identity.read_data_export_email_sign_in($1,$2) email_sign_in, identity.read_data_export_new_passkeys($1,$2) new_passkeys, "
        + "identity.read_data_export_remembered_devices($1,$2) remembered_devices, identity.read_data_export_improve_setting($1,$2) improve_setting, "
        + "identity.read_data_export_publish_waits($1,$2) || identity.read_data_export_publish_requests($1,$2) publish_waits, identity.read_data_export_help_chats($1,$2) help_chats, "
        + "identity.read_data_export_finished_mail_wishes($1,$2) finished_mail_wishes, identity.read_data_export_run_ends($1,$2) run_ends, "
        + "identity.read_data_export_dig_model($1,$2) dig_model, identity.read_data_export_dig_picks($1,$2) dig_picks, "
        + "identity.read_data_export_public_debates($1,$2) public_debates, identity.read_data_export_public_tree($1,$2) public_tree, "
        + "identity.read_data_export_tree_updates($1,$2) tree_updates, held_copy.read_data_export($1,$2) held_copies, "
        + "held_copy.read_data_export_way_out($1,$2) held_copy_ends, identity.read_data_export_linked_cards($1,$2) linked_cards, cleaned_version.read_data_export($1,$2) cleaned_versions, debate_deletion.read_data_export($1,$2) delete_requests",
      [exportId, workerId])).rows[0]!;
    // 0131's reader answers {page_reading_level, debate_visits, dig_links}; a missing member stays missing, so the
    // snapshot's exact-section check refuses the export rather than leaving the records out.
    // 0132's reader answers [{run_id, web}] per debate; 0133's {investigations, reserve_events}, read the same way.
    const memory = row.page_memory ?? {};
    const investigations = row.investigations ?? {};
    const emailSignIn = row.email_sign_in ?? {};
    return {
      ...row.snapshot, threat_reports: row.threat_reports, ask_clarify_calls: row.ask_clarify_calls, pre_start_calls: row.pre_start_calls, public_flags: row.public_flags, moderation: row.moderation,
      saved_questions: row.saved_questions, public_debate_upvotes: row.public_debate_upvotes, dig_attempts: row.dig_attempts, report_mail_wishes: row.report_mail_wishes,
      new_passkeys: row.new_passkeys, remembered_devices: row.remembered_devices, improve_setting: row.improve_setting, publish_waits: row.publish_waits,
      help_chats: row.help_chats, finished_mail_wishes: row.finished_mail_wishes, run_ends: row.run_ends, delete_requests: row.delete_requests,
      // A dig's records: each reader's whole object, its members checked where the archive arranges them (digs.ts).
      dig_model: row.dig_model, dig_picks: row.dig_picks, public_debates: row.public_debates, public_tree: row.public_tree, tree_updates: row.tree_updates,
      held_copies: row.held_copies, held_copy_ends: row.held_copy_ends, linked_cards: row.linked_cards, cleaned_versions: row.cleaned_versions,
      // 0200's reader answers {email_code_setting, sign_in_steps}; a missing member stays missing, so the export is refused.
      ...("email_code_setting" in emailSignIn ? { email_code_setting: emailSignIn.email_code_setting } : {}),
      ...("sign_in_steps" in emailSignIn ? { sign_in_steps: emailSignIn.sign_in_steps } : {}),
      ...("page_reading_level" in memory ? { page_reading_level: memory.page_reading_level } : {}),
      ...("debate_visits" in memory ? { debate_visits: memory.debate_visits } : {}),
      ...("dig_links" in memory ? { dig_links: memory.dig_links } : {}),
      web_evidence: withShownQuotes(row.web_evidence, row.passage_retention?.web_shown_quotes),
      ...("investigations" in investigations ? { investigations: investigations.investigations } : {}),
      ...("reserve_events" in investigations ? { reserve_events: investigations.reserve_events } : {})
    } as RawExportRows;
  }
}
