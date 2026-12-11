// tests/integration/help-chat-0252.test.ts
// Migration 0252 on real PostgreSQL, with the real support key port: the help chat's saved conversations. Saved through the API's
// own service on a login that holds only debateai_support: a signed-out and a signed-in conversation, each turn sealed under the
// conversation's own key and opening under its own authenticated data, a password masked before sealing; a token presented by
// another account, or by nobody for an account's conversation, silently starts a new one; a conversation is full at 400 turns. The
// 12-month rule lives in support_chat.expire_due (tested by moving last_message_at back as the table's owner, never through a
// function). Closing an account deletes its conversations and the erasure's readback counts them; the master key's rotation re-wraps
// their keys and the boot check covers them; the export reader hands the account's own signed-in conversations to the export worker
// alone. The team's doors: the Owner opens a conversation only after the audit row is written, a member the Owner did not allow is
// refused, the Owner gives and takes back "may read help chats" with a key proof, the confirmation says OPEN, GONE or EXPIRED. No
// login holds a privilege on a table, and nothing in the schema support changed. Words are made up.
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertSupportKeyCoverage, assertSupportPrincipalRole, createPool, expireHelpChats, migrate, PostgresHelpChatRepository,
  PostgresSupportKeyRotationRepository, PostgresSupportShredRepository, type Pool
} from "../../packages/db/src/index.js";
import { generateDek } from "../../packages/crypto/src/index.js";
import { parseCanonicalRegisterJson } from "../../packages/register/src/index.js";
import { createSupportKeyPort, type SupportKeyPort } from "../../apps/api/src/support/keys.js";
import {
  createHelpChatConversations, helpChatReference, openHelpChatTurns, type HelpChatSealedTurn, type HelpChatShown
} from "../../apps/api/src/support/conversations.js";
import { hashSupportCapability } from "../../apps/api/src/support/session.js";
import { rotateSupportKeys, rotationFailed } from "../../apps/runner/src/rotate-kek.js";
import { runSupportShredCli, type SupportShredCliDependencies } from "../../apps/runner/src/support-shred-cli.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let support: Pool;
let api: Pool;
let worker: Pool;
let keys: SupportKeyPort;
let kekPath: string;
const directories: string[] = [];
const db = (): Pool => database.pool;
const hash = (value: string = randomUUID()) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const envelope = () => ({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_rls_all_accounts", "debateai_support", "debateai_staff_security_owner"];
const WRITERS = ["support_chat.resolve(text,uuid)", "support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)",
  "support_chat.expire_due(integer)", "support_chat.erase_orphans(integer)", "support_chat.erase_by_operator(text,text,text)", "support_chat.erase_owner(uuid)", "support_chat.live_owner_count(uuid)", "support_chat.list_wrapped_keys()",
  "support_chat.replace_wrapped_key(uuid,bytea,bytea)", "support_chat.assert_key_coverage()"];
const INTERNALS = ["support_chat.list_internal(timestamp with time zone,integer,text)", "support_chat.hold_internal(uuid)", "support_chat.sealed_internal(uuid)"];
const DOORS = ["staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text)", "staff.open_help_chat(jsonb,text,uuid,uuid,jsonb)",
  "staff.confirm_help_chat(jsonb,text,uuid,uuid)", "staff.read_help_chat_readers(jsonb,text)", "staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb)"];
const EXPORT = "identity.read_data_export_help_chats(uuid,uuid)";
const TABLES = ["support_chat.conversation", "support_chat.conversation_key", "support_chat.turn", "support_chat.erasure_audit", "staff.help_chat_reader"];

async function kek(name: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "help-chat-0252-"));
  directories.push(root);
  const directory = join(root, name);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const path = join(directory, "support-kek.bin");
  await writeFile(path, generateDek(), { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
}

const urls = new Map<string, string>();
async function login(name: string, roles: string): Promise<Pool> {
  await db().query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
  const url = new URL(database.connectionString); url.username = name; url.password = `${name}-fixture-only`;
  urls.set(name, url.toString());
  return createPool(url.toString());
}

/** An account as sign-up leaves one: its user id and its owner reference. */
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

const shown = (text: string, outcome: HelpChatShown["outcome"] = "ANSWER_GROUNDED"): HelpChatShown =>
  ({ outcome, text, sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" });
const service = () => createHelpChatConversations({ keys, repository: new PostgresHelpChatRepository(support) });
const say = (token: string | null, ownerRef: string | null, personText: string, outcome: HelpChatShown["outcome"] = "ANSWER_GROUNDED") =>
  service().record({ token, ownerRef, language: "en", personText, shown: shown(`Reply to: ${personText}`, outcome) });
const idOf = async (token: string): Promise<string> => (await db().query<{ id: string }>(
  "SELECT conversation_id::text AS id FROM support_chat.conversation WHERE token_sha256=$1", [hashSupportCapability("support-conversation", token)])).rows[0]!.id;
const conversation = async (id: string) => (await db().query("SELECT owner_ref::text, language, turn_count FROM support_chat.conversation WHERE conversation_id=$1", [id])).rows[0] ?? null;
const sealed = async (id: string) => (await db().query<{ value: { wrapped_key: string; turns: HelpChatSealedTurn[] } | null }>(
  "SELECT support_chat.sealed_internal($1) AS value", [id])).rows[0]!.value;
const opened = async (id: string) => { const value = (await sealed(id))!; return openHelpChatTurns(keys, id, value.wrapped_key, value.turns); };
/** As the table's owner, never through a function: the conversation's last message `months` ago. */
const age = (id: string, months: number) => db().query(
  `UPDATE support_chat.conversation SET started_at=clock_timestamp()-make_interval(months=>$2),last_message_at=clock_timestamp()-make_interval(months=>$2)
   WHERE conversation_id=$1`, [id, months]);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  support = await login("help_chat_support", "debateai_support");
  api = await login("help_chat_api", "debateai_runtime,debateai_billing_runtime");
  worker = await login("help_chat_export", "debateai_data_export_worker");
  kekPath = await kek("current");
  keys = await createSupportKeyPort({ supportKekPath: kekPath });
}, 300_000);

afterAll(async () => {
  await keys?.close();
  await Promise.all([support?.end(), api?.end(), worker?.end()]);
  await database?.stop();
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("0252: who may reach the tables and the functions", () => {
  it("no login holds a table; the writers are the support login's, the doors the billing role's, the export the worker's, the readers the staff owner's", async () => {
    const may = async (role: string, signature: string) => (await db().query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, signature])).rows[0].ok as boolean;
    for (const pool of [support, api, worker]) {
      for (const table of TABLES) await expect(pool.query(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toMatchObject({ code: "42501" });
    }
    for (const role of ROLES) {
      for (const table of TABLES) {
        expect((await db().query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS ok", [role, table])).rows[0].ok,
          `${role} ${table}`).toBe(role === "debateai_staff_security_owner" && table === "staff.help_chat_reader");
      }
      for (const signature of WRITERS) expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_support");
      for (const signature of INTERNALS) expect(await may(role, signature), `${role} ${signature}`).toBe(role === "debateai_staff_security_owner");
      // The staff owner owns the doors; of the logins' roles only the billing role may call them.
      for (const signature of DOORS) expect(await may(role, signature), `${role} ${signature}`)
        .toBe(role === "debateai_billing_runtime" || role === "debateai_staff_security_owner");
      expect(await may(role, EXPORT), `${role} ${EXPORT}`).toBe(role === "debateai_data_export_worker");
      expect(await may(role, "support_chat.export_internal(uuid)"), role).toBe(false);
    }
    // PUBLIC holds nothing in the new schema.
    expect((await db().query(`SELECT count(*)::int AS n FROM pg_namespace n, aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
      WHERE n.nspname='support_chat' AND a.grantee=0`)).rows[0].n).toBe(0);
    expect((await db().query(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE n.nspname='support_chat' AND a.grantee=0`)).rows[0].n).toBe(0);
    await expect(api.query("SELECT support_chat.sealed_internal($1)", [randomUUID()])).rejects.toMatchObject({ code: "42501" });
    await expect(worker.query("SELECT support_chat.export_internal($1)", [randomUUID()])).rejects.toMatchObject({ code: "42501" });
  });

  it("leaves the schema support as it was: the support login still passes the release before's own check, and holds nothing new there", async () => {
    await expect(assertSupportPrincipalRole(support)).resolves.toBeUndefined();
    expect((await support.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='support' AND c.relkind IN ('r','p')`)).rows[0].n).toBe(17);
    expect((await db().query(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='support' AND p.proname ~ 'chat|conversation'`)).rows[0].n).toBe(0);
  });

  it("guards the tables: no TRUNCATE, a turn is never changed, a gift is never deleted, a crisis outcome cannot be stored", async () => {
    for (const table of TABLES) await expect(db().query(`TRUNCATE ${table}`)).rejects.toThrow();
    await expect(db().query("UPDATE support_chat.turn SET outcome='NO_SOURCE'")).rejects.toThrow();
    await expect(db().query("UPDATE support_chat.erasure_audit SET conversations_deleted=1")).rejects.toThrow();
    await expect(db().query("DELETE FROM support_chat.erasure_audit")).rejects.toThrow();
    await expect(db().query("DELETE FROM staff.help_chat_reader")).rejects.toThrow();
    await expect(support.query(`SELECT support_chat.append($1,$2,NULL,'en',$3,'CRISIS',$4,$5,$6,$5)`,
      [randomUUID(), "a".repeat(64), Buffer.concat([Buffer.from([1]), Buffer.alloc(60, 7)]), randomUUID(), Buffer.concat([Buffer.from([2]), Buffer.alloc(40, 1)]), randomUUID()]))
      .rejects.toMatchObject({ code: "23514" });
  });
});

describe("0252: saving through the API's service", () => {
  it("a signed-out conversation: two turns per exchange, sealed under its own key, a password masked, the token kept, the reference its id's start", async () => {
    const first = await say(null, null, "How do I publish? my password is hunter2-Secret-Value-1234567890abcdef");
    expect(first.conversation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const id = await idOf(first.conversation);
    expect(first.reference).toBe(helpChatReference(id));
    expect(first.reference).toMatch(/^[0-9A-F]{8}$/u);
    const second = await say(first.conversation, null, "And to take it down?");
    expect(second).toEqual(first);
    expect(await conversation(id)).toEqual({ owner_ref: null, language: "en", turn_count: 4 });
    const turns = await opened(id);
    expect(turns.map(({ seq, role, outcome }) => [seq, role, outcome])).toEqual([
      [1, "person", "ANSWER_GROUNDED"], [2, "helper", "ANSWER_GROUNDED"], [3, "person", "ANSWER_GROUNDED"], [4, "helper", "ANSWER_GROUNDED"]]);
    expect(turns[0]!.text).toContain("[REDACTED_SECRET_LIKE]");
    expect(turns[0]!.text).not.toContain("hunter2-Secret-Value-1234567890abcdef");
    expect(turns[2]!.text).toBe("And to take it down?");
    expect(turns[3]).toMatchObject({ text: "Reply to: And to take it down?", sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" });
    // The database holds no readable word: the ciphertext is the content envelope and the text is nowhere in it.
    const raw = (await db().query<{ content_ciphertext: Buffer }>("SELECT content_ciphertext FROM support_chat.turn WHERE conversation_id=$1", [id])).rows;
    for (const { content_ciphertext } of raw) {
      expect(content_ciphertext[0]).toBe(2);
      expect(content_ciphertext.toString("utf8")).not.toMatch(/publish|take it down|Reply to/u);
    }
    // A turn opened under another turn's authenticated data does not open.
    const value = (await sealed(id))!;
    await expect(openHelpChatTurns(keys, id, value.wrapped_key, [{ ...value.turns[0]!, turn_id: value.turns[1]!.turn_id }])).rejects.toThrow();
    await expect(assertSupportKeyCoverage(support)).resolves.toBeUndefined();
  });

  it("a token presented by another account, by an account for a signed-out conversation, or by nobody for an account's, starts a new conversation", async () => {
    const ana = await account(), ben = await account();
    const anon = await say(null, null, "Signed out first");
    const anaChat = await say(null, ana.ownerRef, "Signed in as Ana");
    expect((await conversation(await idOf(anaChat.conversation)))!.owner_ref).toBe(ana.ownerRef);
    // Ana presents the signed-out token: never joined to her account.
    const joined = await say(anon.conversation, ana.ownerRef, "Now signed in");
    expect(joined.conversation).not.toBe(anon.conversation);
    expect((await conversation(await idOf(anon.conversation)))!).toMatchObject({ owner_ref: null, turn_count: 2 });
    // Ben presents Ana's token, and so does a signed-out browser: each a new conversation of its own; Ana's is untouched.
    const benChat = await say(anaChat.conversation, ben.ownerRef, "Ben with Ana's token");
    const outChat = await say(anaChat.conversation, null, "Signed out with Ana's token");
    expect(new Set([benChat.conversation, outChat.conversation, anaChat.conversation]).size).toBe(3);
    expect((await conversation(await idOf(benChat.conversation)))!.owner_ref).toBe(ben.ownerRef);
    expect((await conversation(await idOf(outChat.conversation)))!.owner_ref).toBeNull();
    expect((await conversation(await idOf(anaChat.conversation)))!.turn_count).toBe(2);
    // An unknown token (well formed) starts a new one too.
    const unknown = await say("A".repeat(43), null, "A token nobody issued");
    expect(unknown.conversation).not.toBe("A".repeat(43));
  });

  it("a conversation is full at 400 turns: the exchange that would pass it starts a new one", async () => {
    const chat = await say(null, null, "The first message");
    const id = await idOf(chat.conversation);
    // As the table's owner: 396 more turns, so the conversation holds 398.
    await db().query(`INSERT INTO support_chat.turn(turn_id,conversation_id,seq,role,outcome,at,content_ciphertext)
      SELECT gen_random_uuid(),$1,seq,CASE WHEN seq%2=1 THEN 'person' ELSE 'helper' END,'NO_SOURCE',clock_timestamp(),'\\x02'::bytea||decode(repeat('00',40),'hex')
      FROM generate_series(3,398) AS seq`, [id]);
    await db().query("UPDATE support_chat.conversation SET turn_count=398 WHERE conversation_id=$1", [id]);
    expect(await say(chat.conversation, null, "Turns 399 and 400")).toEqual(chat);
    expect((await conversation(id))!.turn_count).toBe(400);
    const next = await say(chat.conversation, null, "Turn 401 would not fit");
    expect(next.conversation).not.toBe(chat.conversation);
    expect((await conversation(await idOf(next.conversation)))!.turn_count).toBe(2);
    await expect(assertSupportKeyCoverage(support)).resolves.toBeUndefined();
  });

  it("refuses to save a crisis outcome, and the repository's save is bounded to two seconds in the database", async () => {
    await expect(service().record({ token: null, ownerRef: null, language: "en", personText: "x",
      shown: { ...shown("x"), outcome: "CRISIS" as never } })).rejects.toThrow("HELP_CHAT_OUTCOME_NOT_SAVED");
    const repository = new PostgresHelpChatRepository(support);
    const client = await support.connect();
    try {
      // A conversation row held by another transaction: the save waits, and the database stops it after two seconds.
      const chat = await say(null, null, "Held");
      const id = await idOf(chat.conversation);
      await client.query("BEGIN");
      await client.query("SELECT support_chat.append($1,$2,NULL,'en',NULL,'NO_SOURCE',$3,$4,$5,$4)",
        [id, hashSupportCapability("support-conversation", chat.conversation), randomUUID(), Buffer.concat([Buffer.from([2]), Buffer.alloc(40, 3)]), randomUUID()]);
      const started = Date.now();
      await expect(repository.append({ conversationId: id, tokenSha256: hashSupportCapability("support-conversation", chat.conversation)!, ownerRef: null,
        language: "en", outcome: "NO_SOURCE", personTurnId: randomUUID(), personContent: Buffer.concat([Buffer.from([2]), Buffer.alloc(40, 4)]),
        helperTurnId: randomUUID(), helperContent: Buffer.concat([Buffer.from([2]), Buffer.alloc(40, 5)]) })).rejects.toMatchObject({ code: "57014" });
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });
});

describe("0252: twelve months, account closing, export and the master key", () => {
  it("a conversation more than 12 months past its last message is not found, then deleted with its key and turns; a younger one stays", async () => {
    const old = await say(null, null, "An old conversation");
    const young = await say(null, null, "A younger one");
    const oldId = await idOf(old.conversation), youngId = await idOf(young.conversation);
    await age(oldId, 13);
    await age(youngId, 11);
    // Not found before the deletion runs: the token starts a new conversation and the old one is not extended.
    const again = await say(old.conversation, null, "Back after a year");
    expect(again.conversation).not.toBe(old.conversation);
    expect((await sealed(oldId))).toBeNull();
    const lines: string[] = [];
    const deleted = await expireHelpChats(new PostgresHelpChatRepository(support), (line) => lines.push(line));
    expect(deleted.expired).toBeGreaterThanOrEqual(1);
    expect(lines).toEqual([`[HELP_CHAT_EXPIRY] expired=${deleted.expired} orphaned=${deleted.orphaned}`]);
    expect(await conversation(oldId)).toBeNull();
    for (const table of ["support_chat.conversation_key", "support_chat.turn"]) {
      expect((await db().query(`SELECT count(*)::int AS n FROM ${table} WHERE conversation_id=$1`, [oldId])).rows[0].n).toBe(0);
    }
    expect(await conversation(youngId)).toMatchObject({ turn_count: 2 });
    expect(await new PostgresHelpChatRepository(support).expireDue()).toBe(0);
    await expect(support.query("SELECT support_chat.expire_due(0)")).rejects.toMatchObject({ code: "22023" });
  });

  it("the daily pass also deletes the conversations of an account that is gone, and only those", async () => {
    const gone = await account(), staying = await account();
    const orphan = await say(null, gone.ownerRef, "Left behind by a closing that did not know the saved chats");
    const kept = await say(null, staying.ownerRef, "Still an account's");
    const anonymous = await say(null, null, "Nobody's");
    // As a release without this step closes an account: the account's row goes, the conversation stays.
    await db().query('DELETE FROM identity."user" WHERE user_id=$1', [gone.userId]);
    const lines: string[] = [];
    const result = await expireHelpChats(new PostgresHelpChatRepository(support), (line) => lines.push(line));
    expect(result.orphaned).toBe(1);
    expect(lines).toEqual([`[HELP_CHAT_EXPIRY] expired=${result.expired} orphaned=1`]);
    expect(lines.join("")).not.toMatch(/Left behind|Nobody/u);
    expect((await db().query("SELECT count(*)::int AS n FROM support_chat.conversation WHERE owner_ref=$1", [gone.ownerRef])).rows[0].n).toBe(0);
    expect(await conversation(await idOf(kept.conversation))).toMatchObject({ turn_count: 2 });
    expect(await conversation(await idOf(anonymous.conversation))).toMatchObject({ owner_ref: null });
    expect(orphan.reference).toMatch(/^[0-9A-F]{8}$/u);
    expect(await new PostgresHelpChatRepository(support).eraseOrphans()).toBe(0);
  });

  it("saves for an account only while it is active: a closing account (suspended) or a gone one gets nothing written, and a save waits for a closing that holds the account", async () => {
    const closing = await account();
    const before = await say(null, closing.ownerRef, "While active");
    const id = await idOf(before.conversation);
    const count = async () => (await db().query("SELECT count(*)::int AS n FROM support_chat.turn WHERE conversation_id IN (SELECT conversation_id FROM support_chat.conversation WHERE owner_ref=$1)", [closing.ownerRef])).rows[0].n as number;
    // A closing's prepare marks the account suspended while it holds the row: a save that comes meanwhile waits, then writes nothing.
    const prepare = await db().connect();
    try {
      await prepare.query("BEGIN");
      await prepare.query(`UPDATE identity."user" SET state='suspended' WHERE user_id=$1`, [closing.userId]);
      let settled = false;
      const waiting = say(before.conversation, closing.ownerRef, "During the closing").finally(() => { settled = true; });
      waiting.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      await prepare.query("COMMIT");
      await expect(waiting).rejects.toThrow("HELP_CHAT_ACCOUNT_NOT_ACTIVE");
    } finally {
      prepare.release();
    }
    await expect(say(null, closing.ownerRef, "A new one, while closing")).rejects.toThrow("HELP_CHAT_ACCOUNT_NOT_ACTIVE");
    expect(await count()).toBe(2);
    expect((await conversation(id))!.turn_count).toBe(2);
    await expect(say(null, randomUUID(), "An account that never was")).rejects.toThrow("HELP_CHAT_ACCOUNT_NOT_ACTIVE");
    // The closing's support step then deletes the one saved while it was active.
    await new PostgresSupportShredRepository(support).shredOwnerForErasure(closing.ownerRef, "account-erasure", new Date());
    expect(await count()).toBe(0);
  });

  it("closing an account deletes its conversations in the erasure's support step, and the readback counts what is left", async () => {
    const closing = await account(), other = await account();
    await say(null, closing.ownerRef, "Mine, first");
    await say(null, closing.ownerRef, "Mine, second");
    const kept = await say(null, other.ownerRef, "Someone else's");
    const shreds = new PostgresSupportShredRepository(support);
    expect(await shreds.liveOwnerKeyCount(closing.ownerRef)).toBe(2);
    // The old tables hold nothing for this owner, so the step reports NONE, as before 0252.
    await expect(shreds.shredOwnerForErasure(closing.ownerRef, "account-erasure", new Date())).resolves.toEqual({ kind: "NONE" });
    expect(await shreds.liveOwnerKeyCount(closing.ownerRef)).toBe(0);
    expect((await db().query("SELECT count(*)::int AS n FROM support_chat.conversation WHERE owner_ref=$1", [closing.ownerRef])).rows[0].n).toBe(0);
    expect(await shreds.liveOwnerKeyCount(other.ownerRef)).toBe(1);
    expect((await conversation(await idOf(kept.conversation)))!.turn_count).toBe(2);
    await expect(assertSupportKeyCoverage(support)).resolves.toBeUndefined();
  });

  it("the export worker gets the account's own signed-in conversations, sealed, behind the lease gate; never a signed-out one", async () => {
    const person = await account(), other = await account();
    const mine = await say(null, person.ownerRef, "My signed-in question");
    await say(null, other.ownerRef, "Not mine");
    await say(null, null, "Signed out, nobody's");
    const exportId = randomUUID(), workerId = randomUUID();
    await db().query(`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
      VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '1 minute')`, [exportId, person.userId, randomUUID(), workerId]);
    await expect(worker.query(`SELECT ${EXPORT.replace("(uuid,uuid)", "($1,$2)")}`, [exportId, randomUUID()])).rejects.toThrow("DATA_EXPORT_LEASE_INVALID");
    const value = (await worker.query<{ value: Array<Record<string, unknown> & { id: string; wrapped_key: string; turns: HelpChatSealedTurn[] }> }>(
      "SELECT identity.read_data_export_help_chats($1,$2) AS value", [exportId, workerId])).rows[0]!.value;
    expect(value.map(({ id }) => id)).toEqual([await idOf(mine.conversation)]);
    expect(Object.keys(value[0]!).sort()).toEqual(["id", "language", "last_message_at", "reference", "started_at", "turns", "wrapped_key"]);
    expect(value[0]!.reference).toBe(mine.reference);
    const turns = await openHelpChatTurns(keys, value[0]!.id, value[0]!.wrapped_key, value[0]!.turns);
    expect(turns.map(({ role, text }) => [role, text])).toEqual([["person", "My signed-in question"], ["helper", "Reply to: My signed-in question"]]);
  });

  it("the master key's rotation re-wraps every conversation's key, the new key alone opens them, and the boot check covers them", async () => {
    const chat = await say(null, null, "Before the rotation");
    const id = await idOf(chat.conversation);
    const repository = new PostgresSupportKeyRotationRepository(support);
    const listed = await repository.listWrappedKeys();
    expect(listed.filter((row) => row.kind === "conversation").length)
      .toBe((await db().query("SELECT count(*)::int AS n FROM support_chat.conversation_key")).rows[0].n);
    const newPath = await kek("next");
    const during = await createSupportKeyPort({ supportKekPath: newPath, previousSupportKekPath: kekPath });
    const report = await rotateSupportKeys(repository, during);
    await during.close();
    expect(rotationFailed([report])).toBe(false);
    expect(report.counts.rewrapped).toBeGreaterThanOrEqual(1);
    await keys.close();
    keys = await createSupportKeyPort({ supportKekPath: newPath });
    kekPath = newPath;
    const turns = await opened(id);
    expect(turns.map(({ text }) => text)).toEqual(["Before the rotation", "Reply to: Before the rotation"]);
    // A replacement whose expected bytes are not the row's changes nothing.
    const fresh = await keys.createDataKey({ kind: "conversation", ref: id });
    expect(await repository.replaceWrappedKeys([{ kind: "conversation", ref: id, previous: Buffer.alloc(61, 0x7a), next: fresh.wrapped.bytes }])).toBe(0);
    fresh.close();
    await expect(assertSupportKeyCoverage(support)).resolves.toBeUndefined();
    // A conversation without its key (written as the table's owner) fails the boot check.
    const orphan = randomUUID();
    await db().query("INSERT INTO support_chat.conversation(conversation_id,token_sha256,owner_ref,language,started_at,last_message_at,turn_count) VALUES($1,$2,NULL,'en',now(),now(),0)",
      [orphan, "e".repeat(64)]);
    try {
      await expect(assertSupportKeyCoverage(support)).rejects.toThrow("SUPPORT_KEY_COVERAGE_INVALID");
    } finally {
      await db().query("DELETE FROM support_chat.conversation WHERE conversation_id=$1", [orphan]);
    }
    await expect(assertSupportKeyCoverage(support)).resolves.toBeUndefined();
  });
});

describe("0252: the team's doors", () => {
  let owner: Actor;
  let member: Actor;
  let reader: Actor;
  beforeAll(async () => {
    owner = await staffActor(true);
    member = await staffActor(false);
    reader = await staffActor(false);
  }, 120_000);

  const list = (actor: Actor, before: string | null = null, limit = 50, reference: string | null = null) =>
    api.query<{ value: { conversations: Array<Record<string, unknown>>; next_before: string | null } }>(
      "SELECT staff.read_help_chats($1::jsonb,$2,$3::timestamptz,$4,$5) AS value", [actor.context, hash(actor.sessionId), before, limit, reference]).then((r) => r.rows[0]!.value);
  async function open(actor: Actor, conversationId: string) {
    const operationId = randomUUID();
    await authorizeStaffAlertFixture(db(), operationId);
    const alert = { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: envelope() };
    const value = (await api.query<{ value: Record<string, unknown> }>("SELECT staff.open_help_chat($1::jsonb,$2,$3::uuid,$4::uuid,$5::jsonb) AS value",
      [actor.context, hash(actor.sessionId), conversationId, operationId, JSON.stringify(alert)])).rows[0]!.value;
    return { operationId, value };
  }
  const confirm = (actor: Actor, conversationId: string, operationId: string) => api.query<{ value: { outcome: string } }>(
    "SELECT staff.confirm_help_chat($1::jsonb,$2,$3::uuid,$4::uuid) AS value", [actor.context, hash(actor.sessionId), conversationId, operationId]).then((r) => r.rows[0]!.value.outcome);
  const audits = async (conversationId: string) => (await db().query("SELECT event_type, actor_staff_id::text, reason_code, ticket_ref FROM staff.audit_event WHERE ticket_ref=$1",
    [`help-chat-read:${conversationId}`])).rows;
  async function changeReader(actor: Actor, intent: "HELP_CHAT_READER_GIVE" | "HELP_CHAT_READER_TAKE_BACK", target: string) {
    const operationId = randomUUID();
    const body = { action: "TEAM_GRANT", intent, target_id: target, expected_revision: 0, operation_id: operationId };
    const binding = { action: "TEAM_GRANT", targetId: target, expectedRevision: 0, operationId,
      bodySha256: createHash("sha256").update(parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)))).digest("hex") };
    const proofId = randomUUID(), c = actor.context as { securityEpoch: number; grantRevision: number; accountSecurityEpoch: number };
    await db().query(`INSERT INTO staff.action_proof(proof_id,staff_id,user_id,ordinary_session_id,privilege_session_id,security_epoch,account_security_epoch,grant_revision,binding,credential_id,verified_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'fixture-key',now(),now()+interval '5 minutes')`,
      [proofId, actor.staffId, actor.userId, actor.sessionId, actor.privilegeId, c.securityEpoch, c.accountSecurityEpoch, c.grantRevision, binding]);
    await authorizeStaffAlertFixture(db(), operationId);
    return (await api.query("SELECT staff.change_help_chat_reader($1::jsonb,$2::uuid,$3::jsonb,$4::jsonb,$5::jsonb) AS value",
      [actor.context, proofId, binding, { intent, targetId: target, operationId }, { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: envelope() }])).rows[0].value;
  }

  it("the Owner lists conversations newest first with no text, by reference and page by page, and writes no audit row for it", async () => {
    const signedIn = await account();
    const a = await say(null, signedIn.ownerRef, "Listed, signed in");
    const b = await say(null, null, "Listed, signed out");
    const auditCount = async () => (await db().query("SELECT count(*)::int AS n FROM staff.audit_event")).rows[0].n as number;
    const before = await auditCount();
    const page = await list(owner, null, 2);
    expect(page.conversations.map(({ id }) => id)).toEqual([await idOf(b.conversation), await idOf(a.conversation)]);
    expect(Object.keys(page.conversations[0]!).sort()).toEqual(["id", "language", "last_message_at", "reference", "signed_in", "started_at", "turns"]);
    expect(page.conversations.map(({ signed_in, turns }) => [signed_in, turns])).toEqual([[false, 2], [true, 2]]);
    expect(JSON.stringify(page)).not.toMatch(/Listed/u);
    expect(page.next_before).toEqual(page.conversations[1]!.last_message_at);
    const next = await list(owner, page.next_before, 2);
    expect(next.conversations.map(({ id }) => id)).not.toContain(await idOf(a.conversation));
    const found = await list(owner, null, 50, a.reference);
    expect(found.conversations.map(({ id }) => id)).toContain(await idOf(a.conversation));
    expect(found.conversations.every(({ reference }) => String(reference).startsWith(a.reference))).toBe(true);
    expect(await auditCount()).toBe(before);
    await expect(list(owner, null, 0)).rejects.toThrow("HELP_CHAT_INPUT_INVALID");
    await expect(list(owner, null, 10, "not-hex")).rejects.toThrow("HELP_CHAT_INPUT_INVALID");
  });

  it("the Owner opens one: the audit row first, then the sealed turns and the key, which open; the confirmation says OPEN", async () => {
    const chat = await say(null, null, "Please read me, team");
    const id = await idOf(chat.conversation);
    const { operationId, value } = await open(owner, id);
    expect(value).toMatchObject({ outcome: "OPEN", id, reference: chat.reference, language: "en", signed_in: false });
    expect(typeof value.openedAt).toBe("string");
    expect(await audits(id)).toEqual([{ event_type: "GRANT", actor_staff_id: owner.staffId, reason_code: "SECURITY_RESPONSE", ticket_ref: `help-chat-read:${id}` }]);
    const turns = await openHelpChatTurns(keys, id, value.wrapped_key as string, value.turns as HelpChatSealedTurn[]);
    expect(turns.map(({ text }) => text)).toEqual(["Please read me, team", "Reply to: Please read me, team"]);
    expect(await confirm(owner, id, operationId)).toBe("OPEN");
    // An operation that is no opening of this conversation by this staff member is refused.
    await expect(confirm(owner, randomUUID(), operationId)).rejects.toThrow("HELP_CHAT_NOT_AUDITED");
    await expect(confirm(owner, id, randomUUID())).rejects.toThrow("HELP_CHAT_NOT_AUDITED");
  });

  it("an unknown or expired conversation is NOT_FOUND with nothing written; one deleted after the opening confirms GONE; an old opening EXPIRED", async () => {
    const unknown = randomUUID();
    expect((await open(owner, unknown)).value).toEqual({ outcome: "NOT_FOUND" });
    expect(await audits(unknown)).toEqual([]);
    const old = await say(null, null, "Too old to read");
    const oldId = await idOf(old.conversation);
    await age(oldId, 13);
    expect((await open(owner, oldId)).value).toEqual({ outcome: "NOT_FOUND" });
    expect(await audits(oldId)).toEqual([]);
    const gone = await say(null, null, "Deleted while being read");
    const goneId = await idOf(gone.conversation);
    const { operationId } = await open(owner, goneId);
    await age(goneId, 13);
    expect(await confirm(owner, goneId, operationId)).toBe("GONE");
    const late = await say(null, null, "Read slowly");
    const lateId = await idOf(late.conversation);
    const opening = await open(owner, lateId);
    await db().query("ALTER TABLE staff.audit_event DISABLE TRIGGER USER");
    try {
      await db().query("UPDATE staff.audit_event SET recorded_at=recorded_at-interval '3 minutes' WHERE operation_id=$1", [opening.operationId]);
    } finally {
      await db().query("ALTER TABLE staff.audit_event ENABLE TRIGGER USER");
    }
    expect(await confirm(owner, lateId, opening.operationId)).toBe("EXPIRED");
  });

  it("a member the Owner did not allow is refused everywhere; the Owner gives and takes back \"may read help chats\" under a key proof", async () => {
    const chat = await say(null, null, "For the reader");
    const id = await idOf(chat.conversation);
    await expect(list(member)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(open(member, id)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(await audits(id)).toEqual([]);
    const readers = async () => (await api.query("SELECT staff.read_help_chat_readers($1::jsonb,$2) AS value", [owner.context, hash(owner.sessionId)])).rows[0].value.members as Array<{ staff_id: string; since: string | null }>;
    expect((await readers()).find(({ staff_id }) => staff_id === reader.staffId)?.since).toBeNull();
    await expect(api.query("SELECT staff.read_help_chat_readers($1::jsonb,$2)", [reader.context, hash(reader.sessionId)])).rejects.toThrow();
    expect(await changeReader(owner, "HELP_CHAT_READER_GIVE", reader.staffId)).toMatchObject({ outcome: "COMPLETED" });
    await expect(changeReader(owner, "HELP_CHAT_READER_GIVE", reader.staffId)).rejects.toThrow("HELP_CHAT_READER_ALREADY");
    expect((await readers()).find(({ staff_id }) => staff_id === reader.staffId)?.since).not.toBeNull();
    expect((await db().query("SELECT reason_code, ticket_ref FROM staff.audit_event WHERE subject_staff_id=$1 AND ticket_ref LIKE 'help-chat-reader:%' ORDER BY recorded_at",
      [reader.staffId])).rows).toEqual([{ reason_code: "GRANT_CHANGE", ticket_ref: "help-chat-reader:give" }]);
    // The reader lists and opens; the gift is not "may read AI work".
    expect((await list(reader)).conversations.map(({ id: shownId }) => shownId)).toContain(id);
    const { operationId, value } = await open(reader, id);
    expect(value.outcome).toBe("OPEN");
    expect(await confirm(reader, id, operationId)).toBe("OPEN");
    expect((await db().query("SELECT count(*)::int AS n FROM staff.ai_work_reader WHERE staff_id=$1", [reader.staffId])).rows[0].n).toBe(0);
    // A reader may not change the list.
    await expect(changeReader(reader, "HELP_CHAT_READER_GIVE", member.staffId)).rejects.toThrow();
    expect(await changeReader(owner, "HELP_CHAT_READER_TAKE_BACK", reader.staffId)).toMatchObject({ outcome: "COMPLETED" });
    await expect(changeReader(owner, "HELP_CHAT_READER_TAKE_BACK", reader.staffId)).rejects.toThrow("HELP_CHAT_READER_NOT_GIVEN");
    await expect(list(reader)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    await expect(confirm(reader, id, operationId)).rejects.toThrow("STAFF_AUTHORITY_INVALID");
  });
});

describe("0252: the step itself", () => {
  it("applies a second time and is an expand step that keeps the verifier", async () => {
    const sql = await readFile("migrations/0252_help_chat_conversations.sql", "utf8");
    await db().query(sql);
    expect(sql).toMatch(/^-- n1: expand$/mu);
    expect(sql).toMatch(/^-- n1: keeps-verifier$/mu);
    expect(sql).not.toMatch(/\bsupport\.(?!session'::regclass|session\b)/u);
  });
});

describe("0252: an operator deletes a person's saved conversations on request", () => {
  const cli = (arguments_: readonly string[]) => runSupportShredCli(arguments_, {
    loadCredentials: async () => ({ supportDatabaseUrl: urls.get("help_chat_support")! }),
    openPool: (url) => createPool(url),
    createRepository: () => { throw new Error("the old store is not asked"); },
    createHelpChatEraser: (pool) => new PostgresHelpChatRepository(pool as Pool),
    osUsername: () => "fixture-operator",
    clock: () => new Date()
  } as SupportShredCliDependencies);
  const audits = async (target: string) => (await db().query(
    "SELECT os_user, target_kind, target_ref::text, conversations_deleted FROM support_chat.erasure_audit WHERE target_ref=$1 ORDER BY at", [target])).rows;

  it("deletes every conversation of one account, named by a reference it quotes or by its owner reference, and writes who, when and how many", async () => {
    const person = await account(), other = await account();
    const first = await say(null, person.ownerRef, "First, to be deleted");
    await say(null, person.ownerRef, "Second, to be deleted");
    const kept = await say(null, other.ownerRef, "Not theirs");
    await expect(cli(["--help-chats-owner", first.reference, "--yes"])).resolves.toBe("help chat conversations deleted: 2\n");
    expect((await db().query("SELECT count(*)::int AS n FROM support_chat.conversation WHERE owner_ref=$1", [person.ownerRef])).rows[0].n).toBe(0);
    expect(await conversation(await idOf(kept.conversation))).toMatchObject({ turn_count: 2 });
    const [record] = await audits(person.ownerRef);
    expect(record).toEqual({ os_user: "fixture-operator", target_kind: "owner", target_ref: person.ownerRef, conversations_deleted: 2 });
    expect(Object.keys((await db().query("SELECT * FROM support_chat.erasure_audit LIMIT 1")).rows[0]).sort())
      .toEqual(["at", "audit_id", "conversations_deleted", "os_user", "target_kind", "target_ref"]);
    // Nothing left: a second run finds nothing and writes nothing more.
    await expect(cli(["--help-chats-owner", person.ownerRef, "--yes"])).rejects.toThrow("SUPPORT_SHRED_TARGET_NOT_FOUND");
    expect(await audits(person.ownerRef)).toHaveLength(1);
    // By owner reference, as the account's other route.
    await expect(cli(["--help-chats-owner", other.ownerRef, "--yes"])).resolves.toBe("help chat conversations deleted: 1\n");
  });

  it("deletes one conversation by its reference (a signed-out person's) or its id; a reference two share deletes nothing", async () => {
    const signedOut = await say(null, null, "Signed out, delete me");
    const id = await idOf(signedOut.conversation);
    // A signed-out conversation names no account.
    await expect(cli(["--help-chats-owner", signedOut.reference, "--yes"])).rejects.toThrow("SUPPORT_SHRED_TARGET_NOT_FOUND");
    await expect(cli(["--help-chat", signedOut.reference, "--yes"])).resolves.toBe("help chat conversations deleted: 1\n");
    expect(await conversation(id)).toBeNull();
    expect(await audits(id)).toEqual([{ os_user: "fixture-operator", target_kind: "conversation", target_ref: id, conversations_deleted: 1 }]);
    const byId = await say(null, null, "By id");
    await expect(cli(["--help-chat", await idOf(byId.conversation), "--yes"])).resolves.toBe("help chat conversations deleted: 1\n");
    // Two conversations whose ids share their first eight characters (written as the table's owner).
    const twins = ["abcd1234-0000-4000-8000-000000000001", "abcd1234-0000-4000-8000-000000000002"];
    for (const twin of twins) {
      await db().query("INSERT INTO support_chat.conversation(conversation_id,token_sha256,owner_ref,language,started_at,last_message_at,turn_count) VALUES($1,$2,NULL,'en',now(),now(),0)",
        [twin, createHash("sha256").update(twin).digest("hex")]);
      await db().query("INSERT INTO support_chat.conversation_key(conversation_id,wrapped_key) VALUES($1,$2)", [twin, Buffer.concat([Buffer.from([1]), Buffer.alloc(60, 9)])]);
    }
    await expect(cli(["--help-chat", "ABCD1234", "--yes"])).rejects.toThrow("SUPPORT_SHRED_REFERENCE_AMBIGUOUS");
    expect((await db().query("SELECT count(*)::int AS n FROM support_chat.conversation WHERE conversation_id=ANY($1::uuid[])", [twins])).rows[0].n).toBe(2);
    await expect(cli(["--help-chat", twins[0]!, "--yes"])).resolves.toBe("help chat conversations deleted: 1\n");
    await expect(cli(["--help-chat", "ABCD1234", "--yes"])).resolves.toBe("help chat conversations deleted: 1\n");
    await expect(support.query("SELECT support_chat.erase_by_operator('conversation','abcd1234',$1)", ["x"])).rejects.toMatchObject({ code: "22023" });
    await expect(support.query("SELECT support_chat.erase_by_operator('conversation','ABCD1234',$1)", ["bad\nuser"])).rejects.toMatchObject({ code: "22023" });
    await expect(assertSupportKeyCoverage(support)).resolves.toBeUndefined();
  });
});
