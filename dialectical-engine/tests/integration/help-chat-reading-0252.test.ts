// tests/integration/help-chat-reading-0252.test.ts
// The Team page's "Help chats" end to end on real PostgreSQL (migration 0252) and the real support key port: conversations saved
// through the API's own service on the support login, then read through the staff routes (registerHelpChatReadRoutes) and the
// real repository on a login that holds the API's roles. Only the staff session, the team tools' lock and the independent alert
// are stood in; the alert stand-in makes the alert readiness the database asks for. The list holds no words, pages with its
// cursor and finds by reference, and writes no audit row. An opening writes its audit row first, then the turns are opened under
// the real key and the reply holds them; an unknown conversation writes nothing; one deleted while being opened is refused. A
// member the Owner did not allow is refused by the database and nothing is opened; the Owner gives and takes back "may read help
// chats" through the routes with a key proof, and the database's own refusals reach the page by name. Words are made up.
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, PostgresHelpChatReadRepository, PostgresHelpChatRepository, type Pool } from "../../packages/db/src/index.js";
import { generateDek } from "../../packages/crypto/src/index.js";
import { createSupportKeyPort, type SupportKeyPort } from "../../apps/api/src/support/keys.js";
import { createHelpChatConversations, openHelpChatTurns } from "../../apps/api/src/support/conversations.js";
import { canonicalHelpChatReaderBinding, registerHelpChatReadRoutes, type HelpChatReaderIntent } from "../../apps/api/src/staff/help-chat-read.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let support: Pool;
let api: Pool;
let keys: SupportKeyPort;
let root: string;
const db = (): Pool => database.pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const envelope = () => ({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });

async function login(name: string, roles: string): Promise<Pool> {
  await db().query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
  const url = new URL(database.connectionString); url.username = name; url.password = `${name}-fixture-only`;
  return createPool(url.toString());
}
async function account(): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const userId = randomUUID();
  const row = (await db().query<{ owner_ref: string }>(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now()) RETURNING owner_ref::text`, [userId, createHash("sha256").update(userId).digest(), userId])).rows[0]!;
  return { userId, ownerRef: row.owner_ref };
}
type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
/** A staff member as the staff ceremony leaves one, with its privilege session; the Owner holds TEAM_GRANT and the owner designation. */
async function staffActor(designated: boolean): Promise<Actor> {
  const { userId } = await account();
  const sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = db();
  await q.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await q.query("INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())", [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId,
    designated ? ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"] : ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE"]]);
  if (designated) {
    await q.query("UPDATE staff.owner_designation SET active=false WHERE active");
    await q.query("INSERT INTO staff.owner_designation(staff_id) VALUES($1)", [staffId]);
  }
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context as Record<string, unknown>;
  return { userId, sessionId, staffId, privilegeId, context };
}

const service = () => createHelpChatConversations({ keys, repository: new PostgresHelpChatRepository(support) });
const say = (token: string | null, ownerRef: string | null, personText: string) => service().record({ token, ownerRef, language: "en", personText,
  shown: { outcome: "ANSWER_GROUNDED", text: `Reply to: ${personText}`, sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" } });
const idOf = async (reference: string): Promise<string> => (await db().query<{ id: string }>(
  "SELECT conversation_id::text AS id FROM support_chat.conversation WHERE upper(left(conversation_id::text,8))=$1", [reference])).rows[0]!.id;
const auditCount = async () => (await db().query("SELECT count(*)::int AS n FROM staff.audit_event")).rows[0].n as number;

/** The staff routes over the real repository and the real key port; only the session, the lock and the alert are stood in. */
function routes(actor: Actor, options: Readonly<{ afterOpen?: (id: string) => Promise<void> }> = {}) {
  const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const steps: string[] = [];
  const authentication = { context: actor.context, baseSession: { tokenHash: hash(actor.sessionId) } };
  const repository = new PostgresHelpChatReadRepository(api);
  registerHelpChatReadRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
    () => ({
      repository: {
        list: (input) => repository.list(input), confirm: (input) => repository.confirm(input), readReaders: (...args) => repository.readReaders(...args),
        change: (input) => repository.change(input),
        open: async (input) => { const opened = await repository.open(input); steps.push(`opened ${opened.outcome}`); return opened; }
      },
      openTurns: async (id, wrappedKey, turns) => {
        steps.push(`audit rows ${(await db().query("SELECT count(*)::int AS n FROM staff.audit_event WHERE ticket_ref=$1", [`help-chat-read:${id}`])).rows[0].n}`);
        const opened = await openHelpChatTurns(keys, id, wrappedKey, turns);
        await options.afterOpen?.(id);
        return opened;
      }
    }),
    () => ({
      assertCurrent: async () => undefined,
      requireCapability: async () => undefined,
      readActionProof: async (_authentication: unknown, _handle: string, binding: Record<string, unknown>) => {
        const proofId = randomUUID(), c = actor.context as { securityEpoch: number; grantRevision: number; accountSecurityEpoch: number };
        await db().query(`INSERT INTO staff.action_proof(proof_id,staff_id,user_id,ordinary_session_id,privilege_session_id,security_epoch,account_security_epoch,grant_revision,binding,credential_id,verified_at,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'fixture-key',now(),now()+interval '5 minutes')`,
          [proofId, actor.staffId, actor.userId, actor.sessionId, actor.privilegeId, c.securityEpoch, c.accountSecurityEpoch, c.grantRevision, binding]);
        return { proofId, binding };
      }
    }) as never,
    () => ({ mutation: async (metadata: { event: string; operationId: string }) => {
      await authorizeStaffAlertFixture(db(), metadata.operationId);
      return { schema: "staff-alert-v1", event: metadata.event, operationId: metadata.operationId, envelope: envelope() };
    } }) as never,
    () => authentication as never,
    async () => true,
    async (_request, intent: HelpChatReaderIntent) => ({ authentication: authentication as never, binding: canonicalHelpChatReaderBinding(intent) }));
  const reply = { header: () => reply };
  return {
    steps,
    list: (query: Record<string, string> = {}) => handlers.get("GET /v1/admin/help-chats")!({ params: {}, query }, reply) as Promise<{ conversations: Array<Record<string, unknown>>; next_before: string | null }>,
    read: (id: string) => handlers.get("POST /v1/admin/help-chats/:id/read")!({ params: { id }, query: {}, body: {} }, reply) as Promise<Record<string, unknown> & { turns: Array<Record<string, unknown>> }>,
    readers: () => handlers.get("GET /v1/admin/help-chats/readers")!({ params: {}, query: {} }, reply) as Promise<{ members: Array<{ staff_id: string; since: string | null }> }>,
    give: (staffId: string) => handlers.get("POST /v1/admin/help-chats/readers/:staffId")!({ params: { staffId }, query: {}, body: { operation_id: randomUUID(), proof_handle: "A".repeat(43) } }, reply),
    takeBack: (staffId: string) => handlers.get("DELETE /v1/admin/help-chats/readers/:staffId")!({ params: { staffId }, query: {}, body: { operation_id: randomUUID(), proof_handle: "A".repeat(43) } }, reply)
  };
}

let owner: Actor;
let member: Actor;
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  support = await login("help_reading_support", "debateai_support");
  api = await login("help_reading_api", "debateai_runtime,debateai_billing_runtime");
  root = await mkdtemp(join(tmpdir(), "help-chat-reading-0252-"));
  const directory = join(root, "current");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const path = join(directory, "support-kek.bin");
  await writeFile(path, generateDek(), { mode: 0o600 });
  await chmod(path, 0o600);
  keys = await createSupportKeyPort({ supportKekPath: path });
  owner = await staffActor(true);
  member = await staffActor(false);
}, 300_000);

afterAll(async () => {
  await keys?.close();
  await Promise.all([support?.end(), api?.end()]);
  await database?.stop();
  if (root !== undefined) await rm(root, { recursive: true, force: true });
});

describe("0252 on the Team page: the list", () => {
  it("lists with no words, newest first, page by page with the cursor as it came, by reference, and writes no audit row", async () => {
    const signedIn = await account();
    const a = await say(null, signedIn.ownerRef, "Listed first, signed in");
    await say(a.conversation, signedIn.ownerRef, "And a second question");
    const b = await say(null, null, "Listed second, signed out");
    const before = await auditCount();
    const page = await routes(owner).list({ limit: "2" });
    expect(page.conversations.map(({ reference }) => reference)).toEqual([b.reference, a.reference]);
    expect(page.conversations[1]).toMatchObject({ id: await idOf(a.reference), language: "en", signed_in: true, turns: 4 });
    expect(page.conversations[0]).toMatchObject({ signed_in: false, turns: 2 });
    expect(JSON.stringify(page)).not.toMatch(/Listed|question/u);
    // The cursor is the database's own instant, microseconds and all, so the next page starts exactly after the last row shown. The
    // database writes it in its own form and leaves out trailing zeros of the fraction, so the fraction has up to six digits or none.
    expect(page.next_before).toMatch(/:\d{2}(?:\.\d{1,6})?[+-]\d{2}:\d{2}$/u);
    const next = await routes(owner).list({ limit: "2", before: page.next_before! });
    expect(next.conversations.map(({ reference }) => reference)).not.toContain(a.reference);
    expect(next.conversations.map(({ reference }) => reference)).not.toContain(b.reference);
    const found = await routes(owner).list({ reference: a.reference.slice(0, 6).toLowerCase() });
    expect(found.conversations.map(({ reference }) => reference)).toContain(a.reference);
    expect(found.conversations.every(({ reference }) => String(reference).startsWith(a.reference.slice(0, 6)))).toBe(true);
    expect(await auditCount()).toBe(before);
  });
});

describe("0252 on the Team page: an opening", () => {
  it("writes the audit row before the turns are opened under the real key, and answers the conversation", async () => {
    const chat = await say(null, null, "Please read me, team: my password is hunter2-Secret-Value-1234567890abcdef");
    const id = await idOf(chat.reference);
    const here = routes(owner);
    const read = await here.read(id.toUpperCase());
    expect(here.steps).toEqual(["opened OPEN", "audit rows 1"]);
    expect(read).toMatchObject({ id, reference: chat.reference, language: "en", signed_in: false });
    expect(read.turns.map(({ seq, role, outcome }) => [seq, role, outcome])).toEqual([[1, "person", "ANSWER_GROUNDED"], [2, "helper", "ANSWER_GROUNDED"]]);
    expect(read.turns[0]!.text).toMatch(/^Please read me, team/u);
    expect(read.turns[0]!.text).not.toContain("hunter2-Secret-Value-1234567890abcdef");
    expect(read.turns[1]).toMatchObject({ sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" });
    expect((await db().query("SELECT event_type, actor_staff_id::text, reason_code FROM staff.audit_event WHERE ticket_ref=$1", [`help-chat-read:${id}`])).rows)
      .toEqual([{ event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE" }]);
    // Each opening is its own audit row.
    await here.read(id);
    expect((await db().query("SELECT count(*)::int AS n FROM staff.audit_event WHERE ticket_ref=$1", [`help-chat-read:${id}`])).rows[0].n).toBe(2);
  });

  it("an unknown conversation answers HELP_CHAT_READ_NOT_FOUND with nothing written; one deleted while being opened, HELP_CHAT_READ_GONE", async () => {
    const unknown = randomUUID();
    const here = routes(owner);
    await expect(here.read(unknown)).rejects.toMatchObject({ status: 404, code: "HELP_CHAT_READ_NOT_FOUND" });
    expect(here.steps).toEqual(["opened NOT_FOUND"]);
    expect((await db().query("SELECT count(*)::int AS n FROM staff.audit_event WHERE ticket_ref=$1", [`help-chat-read:${unknown}`])).rows[0].n).toBe(0);
    const chat = await say(null, null, "Deleted while being read");
    const id = await idOf(chat.reference);
    // As the table's owner: the conversation's last message 13 months ago, as if the daily deletion were due, after the turns opened.
    const late = routes(owner, { afterOpen: async (opened) => {
      await db().query("UPDATE support_chat.conversation SET started_at=now()-interval '13 months', last_message_at=now()-interval '13 months' WHERE conversation_id=$1", [opened]);
    } });
    await expect(late.read(id)).rejects.toMatchObject({ status: 409, code: "HELP_CHAT_READ_GONE" });
  });
});

describe("0252 on the Team page: who may read", () => {
  it("a member the Owner did not allow is refused by the database and nothing is opened; the Owner gives and takes back with a key proof", async () => {
    const chat = await say(null, null, "For the allowed member");
    const id = await idOf(chat.reference);
    const stranger = routes(member);
    await expect(stranger.list()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(stranger.read(id)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(stranger.steps).toEqual([]);
    await expect(stranger.readers()).rejects.toMatchObject({ status: 403 });
    const boss = routes(owner);
    expect((await boss.readers()).members.find(({ staff_id }) => staff_id === member.staffId)?.since).toBeNull();
    expect(await boss.give(member.staffId)).toMatchObject({ outcome: "COMPLETED" });
    await expect(boss.give(member.staffId)).rejects.toMatchObject({ status: 409, code: "HELP_CHAT_READER_ALREADY" });
    await expect(boss.give(owner.staffId)).rejects.toMatchObject({ status: 404, code: "HELP_CHAT_READER_NOT_A_MEMBER" });
    expect((await boss.readers()).members.find(({ staff_id }) => staff_id === member.staffId)?.since).toEqual(expect.any(String));
    const allowed = routes(member);
    expect((await allowed.list()).conversations.map(({ id: shown }) => shown)).toContain(id);
    expect((await allowed.read(id)).turns[0]!.text).toBe("For the allowed member");
    expect(await boss.takeBack(member.staffId)).toMatchObject({ outcome: "COMPLETED" });
    await expect(boss.takeBack(member.staffId)).rejects.toMatchObject({ status: 409, code: "HELP_CHAT_READER_NOT_GIVEN" });
    await expect(routes(member).list()).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect((await db().query("SELECT ticket_ref FROM staff.audit_event WHERE subject_staff_id=$1 AND ticket_ref LIKE 'help-chat-reader:%' ORDER BY recorded_at",
      [member.staffId])).rows.map(({ ticket_ref }) => ticket_ref)).toEqual(["help-chat-reader:give", "help-chat-reader:take-back"]);
  });
});
