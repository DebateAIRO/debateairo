import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  migrate,
  PostgresAuthenticationRiskSignalRepository,
  PostgresSessionRepository,
  type Pool,
  type LoginChallengeRecord
} from "@debateai/db";
import {
  Argon2WorkerPool,
  createEmailBlindIndex,
  encrypt,
  generateDek,
  generateTotpSecret,
  hashPassword,
  hashToken,
  hashVerificationToken,
  totpCodeAtStep,
  type AuditContextHasher,
  type CryptoEnvelope,
  type ReadableUserDekStore
} from "../../packages/crypto/src/index.js";
import {
  AUTH_POLICY_REGISTER_ROWS,
  authPolicyFromRegisterRows,
  MFA_POLICY_REGISTER_ROW,
  mfaPolicyFromValue,
  SESSION_POLICY_REGISTER_ROW,
  RECOVERY_POLICY_REGISTER_ROW,
  sessionPolicyFromValue
} from "@debateai/register";
import { SessionService } from "../../apps/api/src/sessions.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;

const source = Object.freeze({ ip: "192.0.2.4", userAgent: "S5 Browser", requestId: "request:s5" });
const fakeAuditHasher = Object.freeze({
  hashSourceIp: async () => "11".repeat(32),
  hashUserAgent: async () => "22".repeat(32)
}) as unknown as AuditContextHasher;

function hash(symbol: string): string {
  return `sha256:${symbol.repeat(64)}`;
}

function fixtureHash(label: string): string {
  return `sha256:${createHash("sha256").update(`session-fixture:${label}`).digest("hex")}`;
}

async function expectStillPending<T>(operation: Promise<T>): Promise<void> {
  const state = await Promise.race([
    operation.then(() => "settled" as const, () => "settled" as const),
    new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"),75))
  ]);
  expect(state).toBe("pending");
}

async function fixtureUser(label: string): Promise<Readonly<{
  userId: string;
  ownerRef: string;
  auditToken: string;
  factorId: string;
  passwordHash: string;
}>> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  const auditToken = randomUUID();
  const passwordHash = "$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  await database.pool.query(`
    INSERT INTO identity."user" (
      user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
      phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at
    ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,$3,$4,$5,$6,'active',now(),now())
  `, [
    userId,
    createHash("sha256").update(`s5-session:${label}:${userId}`).digest(),
    passwordHash,
    `s5-${label}`,
    auditToken,
    ownerRef
  ]);
  const factorId = randomUUID();
  await database.pool.query(`
    INSERT INTO identity.mfa_factor (
      mfa_factor_id,user_id,factor_type,secret_ciphertext,credential_id,public_key,
      state,created_at,verified_at,last_accepted_step
    ) VALUES ($1,$2,'totp','{}'::jsonb,NULL,NULL,'active',now(),now(),10)
  `, [factorId, userId]);
  return Object.freeze({ userId, ownerRef, auditToken, factorId, passwordHash });
}

async function fixtureSession(userId: string, tokenHash: string, csrfHash: string, input: Readonly<{
  bindingHash?: string;
  idleExpiresAt?: Date;
  absoluteExpiresAt?: Date;
}> = {}): Promise<string> {
  const sessionId = randomUUID();
  const now = new Date();
  const absoluteExpiresAt = input.absoluteExpiresAt ?? new Date(now.getTime() + 7 * 86_400_000);
  await database.pool.query(`
    INSERT INTO identity.session (
      session_id,user_id,token_hash,csrf_token_hash,binding_context,
      created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at
    ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$6,$7,$8,$6,NULL)
  `, [
    sessionId, userId, tokenHash, csrfHash,
    JSON.stringify({ user_agent_hash: input.bindingHash ?? hash("b") }),
    now,
    // A caller's absolute expiry is computed before this function reads the clock, so "a day from now" there can be a
    // millisecond earlier than a day from `now` here; the default idle expiry never passes it (idle_expires_at <= absolute_expires_at).
    input.idleExpiresAt ?? new Date(Math.min(now.getTime() + 86_400_000, absoluteExpiresAt.getTime())),
    absoluteExpiresAt
  ]);
  return sessionId;
}

let clampInventory: Array<{signature:string;patterns:Array<{old:string;new:string;count:number}>}>;
let sessionAclBefore:Array<Record<string,unknown>>=[],sessionAclAfter:Array<Record<string,unknown>>=[];
let metadataBefore: Array<Record<string,unknown>>=[],metadataAfter:Array<Record<string,unknown>>=[];
beforeAll(async () => {
  database = await startTestDatabase();
  const migration=await readFile(new URL("../../migrations/0099_direct_secure_sessions.sql",import.meta.url),"utf8");
  clampInventory=JSON.parse(migration.split("$inventory$")[1]!);
  const metadataSql=`SELECT oid::text,oid::regprocedure::text AS signature,proowner::text,proacl::text,prosecdef,proconfig,pg_get_functiondef(oid) AS definition FROM pg_proc WHERE oid=ANY($1::regprocedure[]) ORDER BY oid`;
  const aclSql=`SELECT a.attname,a.attacl::text,has_column_privilege('debateai_staff_security_owner','identity.session',a.attname,'SELECT') AS staff_read FROM pg_attribute a WHERE a.attrelid='identity.session'::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`;
  const facade={connect:async()=>{
    const client=await database.pool.connect();
    return {release:()=>client.release(),query:async(sql:string,values?:unknown[])=>{
      const tracked=sql.startsWith("-- Task8:");
      if(tracked) sessionAclBefore=(await client.query(aclSql)).rows;
      if(tracked) metadataBefore=(await client.query(metadataSql,[clampInventory.map(x=>x.signature)])).rows;
      const result=await client.query(sql,values);
      if(tracked) sessionAclAfter=(await client.query(aclSql)).rows;
      if(tracked) metadataAfter=(await client.query(metadataSql,[clampInventory.map(x=>x.signature)])).rows;
      return result;
    }};
  }} as unknown as Pool;
  await migrate(facade);
  // The security review's 0171: a saved code's use is the marker's (the API's system login, X36), which holds the runtime role beside it.
  await database.pool.query("CREATE ROLE session_test_system NOLOGIN IN ROLE debateai_runtime,debateai_rls_all_accounts");
}, 120_000);

afterAll(async () => database?.stop());

describe("S5 sessions on real PostgreSQL", () => {
  it("preserves the exact 29 function identities/owners/ACLs/security while clamping only ordinary sessions",async()=>{
    expect(metadataBefore).toHaveLength(29);expect(metadataAfter).toHaveLength(29);
    for(const [i,before] of sessionAclBefore.entries()) {
      if(before.attname==='created_at') {expect(before.staff_read).toBe(false);expect(sessionAclAfter[i]!.staff_read).toBe(true);}
      else expect(sessionAclAfter[i]).toEqual(before);
    }
    const extraAcl=(await database.pool.query(`SELECT grantor=(SELECT relowner FROM pg_class WHERE oid=a.attrelid) AS owner_grant,grantee::regrole::text,privilege_type,is_grantable FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) WHERE a.attrelid='identity.session'::regclass AND a.attname='created_at'`)).rows;
    expect(extraAcl).toEqual([{owner_grant:true,grantee:'debateai_staff_security_owner',privilege_type:'SELECT',is_grantable:false}]);
    for(const [i,before] of metadataBefore.entries()) {
      const {definition:oldDefinition,...oldAuthority}=before;
      const {definition:newDefinition,...newAuthority}=metadataAfter[i]!;
      expect(newAuthority).toEqual(oldAuthority);
      const entry=clampInventory.find(x=>x.signature.replaceAll("timestamptz","timestamp with time zone")===before.signature)!;
      expect(entry).toBeDefined();
      let expected=String(oldDefinition);
      for(const pattern of entry.patterns) expected=expected.split(pattern.old).join(pattern.new);
      if(entry.signature.startsWith("identity.rotate_session_after_step_up(")) expected=expected.replaceAll("'ADD_PASSKEY'","'ADD_PASSKEY','ADD_TOTP'");
      expect(String(newDefinition)).toBe(expected);
    }
    const staff=metadataAfter.find(x=>String(x.signature).startsWith("staff.complete_owned_webauthn_assertion("))!;
    expect(String(staff.definition)).toContain("v_time+interval '8 hours'");
    expect(String(staff.definition)).toContain("v_time+interval '15 minutes'");
  });

  it("ages historical sessions out at 30 days without rewriting or revoking them", async () => {
    const identity = await fixtureUser("historical-cutoff");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const tokenHash = fixtureHash("historical-cutoff");
    const sessionId = await fixtureSession(identity.userId, tokenHash, fixtureHash("historical-csrf"), {
      absoluteExpiresAt: new Date(Date.now() + 60 * 86400000)
    });
    await database.pool.query(`UPDATE identity.session SET created_at=clock_timestamp()-interval '31 days' WHERE session_id=$1`, [sessionId]);
    await expect(repository.authenticateSession({ tokenHash, occurredAt: new Date(), idleExpiresAt: new Date(Date.now()+1209600000) })).resolves.toBeNull();
    await expect(repository.assertSessionCurrent({ userId: identity.userId, sessionId, tokenHash })).resolves.toBe(false);
    expect(await repository.listActiveSessions(identity.userId, new Date())).toEqual([]);
    const stored = (await database.pool.query(`SELECT revoked_at,absolute_expires_at>clock_timestamp()+interval '59 days' AS original_expiry FROM identity.session WHERE session_id=$1`, [sessionId])).rows[0];
    expect(stored).toEqual({ revoked_at: null, original_expiry: true });
    const client=await database.pool.connect();
    try {
      await client.query("SET ROLE debateai_authorization_runtime");
      expect((await client.query('SELECT * FROM identity.read_email_settings($1,$2)',[identity.userId,sessionId])).rows).toEqual([]);
      expect((await client.query('SELECT identity.record_sensitive_data_consent($1,$2,$3,$4,$5) AS value',[identity.userId,sessionId,'fixture','en',new Date()])).rows[0].value).toBe('SESSION_NOT_FOUND');
      await client.query('RESET ROLE');
    } finally {await client.query('RESET ROLE');client.release();}

  });

  it("refresh and rotation preserve created_at and earlier stored expiry while using the 30-day effective ceiling",async()=>{
    for(const earlier of [false,true]) {
      const identity=await fixtureUser(`rotation-clamp-${earlier}`),repository=new PostgresSessionRepository(database.pool,fakeAuditHasher),token=fixtureHash(randomUUID());
      const sessionId=await fixtureSession(identity.userId,token,fixtureHash(randomUUID()),{absoluteExpiresAt:new Date(Date.now()+(earlier?86400000:60*86400000))});
      await database.pool.query("UPDATE identity.session SET created_at=clock_timestamp()-interval '29 days' WHERE session_id=$1",[sessionId]);
      const before=(await database.pool.query("SELECT created_at,absolute_expires_at,LEAST(absolute_expires_at,created_at+interval '720 hours') AS effective FROM identity.session WHERE session_id=$1",[sessionId])).rows[0];
      const auth=await repository.authenticateSession({tokenHash:token,occurredAt:new Date(),idleExpiresAt:new Date(Date.now()+1209600000)});
      expect(auth!.absoluteExpiresAt).toEqual(before.effective);expect(auth!.idleExpiresAt.getTime()).toBeLessThanOrEqual(before.effective.getTime());
      expect(await repository.rotateAfterStepUp({identity:{...identity,secretCiphertext:{} as never,lastAcceptedStep:10},currentSessionId:sessionId,currentTokenHash:token,acceptedStep:11,replacementTokenHash:fixtureHash(randomUUID()),replacementCsrfHash:fixtureHash(randomUUID()),bindingContext:{user_agent_hash:hash("b")},occurredAt:new Date(),idleExpiresAt:new Date(Date.now()+1209600000),source})).toBe(true);
      const after=(await database.pool.query('SELECT created_at,absolute_expires_at,idle_expires_at FROM identity.session WHERE session_id=$1',[sessionId])).rows[0];
      expect(after.created_at).toEqual(before.created_at);expect(after.absolute_expires_at).toEqual(before.absolute_expires_at);expect(after.idle_expires_at.getTime()).toBeLessThanOrEqual(before.effective.getTime());
    }
  });

  it("refuses backdated, null and lock-wait expiry at a direct ordinary-session authority",async()=>{
    const identity=await fixtureUser("clock-clamp"),sessionId=await fixtureSession(identity.userId,fixtureHash(randomUUID()),fixtureHash(randomUUID()),{absoluteExpiresAt:new Date(Date.now()+60*86400000)});
    expect((await database.pool.query('SELECT identity.record_sensitive_data_consent($1,$2,$3,$4,NULL) AS value',[identity.userId,sessionId,'fixture','en'])).rows[0].value).toBe('SESSION_NOT_FOUND');
    const blocker=await database.pool.connect(),reader=await database.pool.connect();let blockerOpen=false,readerOpen=false;
    try {
      await database.pool.query("UPDATE identity.session SET created_at=clock_timestamp()-interval '720 hours'+interval '250 milliseconds' WHERE session_id=$1",[sessionId]);
      await blocker.query('BEGIN');blockerOpen=true;await blocker.query('SELECT identity.lock_account_t9_internal($1,true)',[identity.userId]);
      await reader.query('SET ROLE debateai_authorization_runtime');
      await reader.query('BEGIN');readerOpen=true;await reader.query('SELECT identity.begin_runtime_audit_attempt()');
      const pending=reader.query("SELECT identity.confirm_account_age_with_audit($1,$2,true,18::smallint,'RO','fixture',$3,$4) AS value",[identity.userId,sessionId,new Date(Date.now()-86400000),{ipArgon2id:'argon2id-audit:v1:'+"1".repeat(64),userAgentArgon2id:'argon2id-audit:v1:'+"2".repeat(64)}]);
      await expectStillPending(pending);await new Promise(resolve=>setTimeout(resolve,300));await blocker.query('ROLLBACK');blockerOpen=false;
      expect((await pending).rows[0].value).toBe('SESSION_NOT_FOUND');await reader.query('COMMIT');readerOpen=false;
      expect((await reader.query('SELECT identity.record_sensitive_data_consent($1,$2,$3,$4,$5) AS value',[identity.userId,sessionId,'fixture','en',new Date(Date.now()-86400000)])).rows[0].value).toBe('SESSION_NOT_FOUND');
    } finally {if(blockerOpen)await blocker.query('ROLLBACK');if(readerOpen)await reader.query('ROLLBACK');await reader.query('RESET ROLE');blocker.release();reader.release();}
  });

  it("refreshes conditionally, caps idle at absolute, and rejects the exact expiry boundary", async () => {
    const identity = await fixtureUser("refresh");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const now = new Date();
    const refreshAt = new Date(now.getTime() + 1_000);
    const absolute = new Date(now.getTime() + 60_000);
    const sessionId = await fixtureSession(identity.userId, hash("a"), hash("c"), {
      bindingHash: hash("b"),
      idleExpiresAt: new Date(now.getTime() + 30_000),
      absoluteExpiresAt: absolute
    });
    // Last used over a minute ago, so the lookup writes (0231 answers a session used within the minute from its stored row).
    await database.pool.query("UPDATE identity.session SET created_at=created_at-interval '2 minutes',last_seen_at=last_seen_at-interval '2 minutes' WHERE session_id=$1", [sessionId]);
    const refreshed = await repository.authenticateSession({
      tokenHash: hash("a"), occurredAt: refreshAt,
      idleExpiresAt: new Date(now.getTime() + 14 * 86_400_000)
    });
    expect(refreshed).toMatchObject({
      sessionId, userId: identity.userId, ownerRef: identity.ownerRef, csrfTokenHash: hash("c")
    });
    expect(refreshed!.idleExpiresAt.getTime()).toBe(absolute.getTime());

    const boundaryId = await fixtureSession(identity.userId, hash("d"), hash("e"), {
      bindingHash: hash("b"),
      idleExpiresAt: new Date(absolute.getTime() - 10_000),
      absoluteExpiresAt: absolute
    });
    const boundary = new Date(Date.now() - 1);
    await database.pool.query(`UPDATE identity.session SET created_at=LEAST(created_at,$2::timestamptz-interval '1 second'),last_seen_at=LEAST(last_seen_at,$2::timestamptz-interval '1 second'),idle_expires_at=$2 WHERE session_id=$1`, [
      boundaryId, boundary
    ]);
    expect(boundaryId).toBeTruthy();
    await expect(repository.authenticateSession({
      tokenHash: hash("d"), occurredAt: boundary,
      idleExpiresAt: new Date(boundary.getTime() + 1_000)
    })).resolves.toBeNull();
  });

  it("linearizes refresh against revoke and never audits a replayed revoke as success", async () => {
    const owner = await fixtureUser("owner");
    const foreign = await fixtureUser("foreign");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const tokenHash = hash("f");
    const sessionId = await fixtureSession(owner.userId, tokenHash, hash("1"));
    const occurredAt = new Date();
    await Promise.all([
      repository.authenticateSession({
        tokenHash, occurredAt,
        idleExpiresAt: new Date(occurredAt.getTime() + 86_400_000)
      }),
      repository.revokeSession({ userId: owner.userId, sessionId, occurredAt, source })
    ]);
    await expect(repository.authenticateSession({
      tokenHash, occurredAt: new Date(occurredAt.getTime() + 1),
      idleExpiresAt: new Date(occurredAt.getTime() + 86_400_001)
    })).resolves.toBeNull();
    await expect(repository.revokeSession({ userId: owner.userId, sessionId, occurredAt, source })).resolves.toBe(false);
    await expect(repository.revokeSession({ userId: foreign.userId, sessionId, occurredAt, source })).resolves.toBe(false);
    const successfulRevokes = await database.pool.query<{ count: string }>(`
      SELECT count(*)::text AS count FROM identity.audit_event
      WHERE actor_key_ref=$1 AND event_type='identity.session.revoked' AND success
    `, [owner.auditToken]);
    expect(successfulRevokes.rows[0]?.count).toBe("1");
  });

  it("consumes one MFA challenge exactly once under concurrent completion", async () => {
    const identity = await fixtureUser("challenge");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const now = new Date();
    const challengeId = randomUUID();
    await database.pool.query(`
      INSERT INTO identity.login_challenge (
        login_challenge_id,user_id,mfa_factor_id,token_hash,binding_hash,
        password_hash_snapshot,created_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)
    `, [
      challengeId, identity.userId, identity.factorId, hash("2"), hash("b"),
      identity.passwordHash, now, new Date(now.getTime() + 300_000)
    ]);
    const challenge: LoginChallengeRecord = Object.freeze({
      challengeId,
      challengeTokenHash: hash("2"),
      bindingHash: hash("b"),
      expiresAt: new Date(now.getTime() + 300_000),
      consumedAt: null,
      userId: identity.userId,
      ownerRef: identity.ownerRef,
      auditToken: identity.auditToken,
      passwordHash: identity.passwordHash,
      factorId: identity.factorId,
      secretCiphertext: {} as CryptoEnvelope,
      lastAcceptedStep: 10
    });
    const completion = (symbol: string, acceptedStep: number) => repository.completeTotpLogin({
      challenge,
      acceptedStep,
      bindingHash: hash("b"),
      sessionId: randomUUID(),
      sessionTokenHash: hash(symbol),
      csrfTokenHash: hash(symbol.toUpperCase()),
      sessionBindingContext: { user_agent_hash: hash("b") },
      occurredAt: now,
      idleExpiresAt: new Date(now.getTime() + 86_400_000),
      absoluteExpiresAt: new Date(now.getTime() + 7 * 86_400_000),
      source
    });
    const outcomes = await Promise.all([completion("3", 11), completion("4", 12)]);
    expect(outcomes.sort()).toEqual([false, true]);
    const sessions = await database.pool.query<{ count: string }>(
      `SELECT count(*) FROM identity.session WHERE user_id=$1 AND revoked_at IS NULL`, [identity.userId]
    );
    expect(Number(sessions.rows[0]!.count)).toBe(1);
    // Non-vacuity guard: with the consumed predicate deleted, the strictly
    // newer step remains eligible and would mint a second session.
    await expect(completion("5", 13)).resolves.toBe(false);
    const afterReplay = await database.pool.query<{ count: string }>(
      `SELECT count(*) FROM identity.session WHERE user_id=$1 AND revoked_at IS NULL`, [identity.userId]
    );
    expect(Number(afterReplay.rows[0]!.count)).toBe(1);
  });

  // Design note 2026-10-09 item 3: using a recovery code consumes it, refills nothing and tells every verified email.
  it("consumes a recovery code without refilling its slot and queues a RECOVERY_CODE_USED notice", async () => {
    const identity = await fixtureUser(`no-refill-${randomUUID()}`);
    const channelId = randomUUID(), recoveryCodeId = randomUUID();
    await database.pool.query(`INSERT INTO identity.channel_binding(channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,$2,'email','{}'::jsonb,'verified',now(),now())`, [channelId, identity.userId]);
    await database.pool.query(`INSERT INTO identity.recovery_code(recovery_code_id,user_id,code_hash,created_at,code_slot) VALUES($1,$2,$3,now(),1)`, [recoveryCodeId, identity.userId, hash("n")]);
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE session_test_system");
      await client.query("SELECT identity.begin_runtime_audit_attempt()");
      await client.query("SELECT set_config('debateai.mail_locale', 'en', true)");
      const consumed = await client.query(`SELECT identity.consume_recovery_code_with_audit($1,$2,NULL,clock_timestamp(),$3::jsonb) AS valid`,
        [identity.userId, recoveryCodeId, JSON.stringify({ ipArgon2id: `argon2id-audit:v1:${"ab".repeat(32)}`, userAgentArgon2id: `argon2id-audit:v1:${"cd".repeat(32)}` })]);
      expect(consumed.rows[0].valid).toBe(true);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    expect((await database.pool.query(`SELECT count(*)::int AS total,count(consumed_at)::int AS used FROM identity.recovery_code WHERE user_id=$1`, [identity.userId])).rows[0]).toEqual({ total: 1, used: 1 });
    expect((await database.pool.query(`SELECT channel_binding_id,event_kind FROM identity.consumer_security_notice WHERE user_id=$1`, [identity.userId])).rows)
      .toEqual([{ channel_binding_id: channelId, event_kind: "RECOVERY_CODE_USED" }]);
  });

  it("revalidates the password snapshot under lock for TOTP and recovery completion", async () => {
    const identity = await fixtureUser("password-snapshot-lock");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const now = new Date();
    const challengeId = randomUUID();
    const recoveryCodeId = randomUUID();
    await database.pool.query(`
      INSERT INTO identity.login_challenge (
        login_challenge_id,user_id,mfa_factor_id,token_hash,binding_hash,
        password_hash_snapshot,created_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)
    `, [
      challengeId, identity.userId, identity.factorId, hash("9"), hash("b"),
      identity.passwordHash, now, new Date(now.getTime() + 300_000)
    ]);
    await database.pool.query(`
      INSERT INTO identity.recovery_code (
        recovery_code_id,user_id,code_hash,created_at,consumed_at,revoked_at,code_slot
      ) VALUES ($1,$2,$3,$4,NULL,NULL,1)
    `, [recoveryCodeId, identity.userId, hash("r"), now]);

    // Cache the valid first-leg record, then change the password. This forces
    // both completion paths to prove they revalidate under their user lock.
    const challenge = await repository.readLoginChallenge(hash("9"));
    expect(challenge).not.toBeNull();
    if (challenge === null) throw new Error("expected a readable login challenge");
    await database.pool.query(`UPDATE identity."user" SET password_hash=$2 WHERE user_id=$1`, [
      identity.userId, `changed:${identity.passwordHash}`
    ]);

    const sessionInput = {
      challenge,
      bindingHash: hash("b"),
      sessionId: randomUUID(),
      sessionTokenHash: hashToken("session", "locked-totp-session-token-material-01"),
      csrfTokenHash: hashToken("csrf", "locked-totp-csrf-token-material-002"),
      sessionBindingContext: { user_agent_hash: hash("b") },
      occurredAt: now,
      idleExpiresAt: new Date(now.getTime() + 86_400_000),
      absoluteExpiresAt: new Date(now.getTime() + 7 * 86_400_000),
      source
    } as const;
    await expect(repository.completeTotpLogin({ ...sessionInput, acceptedStep: 11 })).resolves.toBe(false);
    await expect(repository.completeRecoveryLogin({
      ...sessionInput, recoveryCodeId
    })).resolves.toBe(false);

    const sessions = await database.pool.query<{ count: string }>(
      `SELECT count(*) FROM identity.session WHERE user_id=$1`, [identity.userId]
    );
    const recovery = await database.pool.query<{ consumed_at: Date | null }>(
      `SELECT consumed_at FROM identity.recovery_code WHERE recovery_code_id=$1`, [recoveryCodeId]
    );
    expect(Number(sessions.rows[0]!.count)).toBe(0);
    expect(recovery.rows[0]!.consumed_at).toBeNull();
  });

  it("denies missing TOTP and recovery challenges with one audit and no mutation", async () => {
    const identity = await fixtureUser(`missing-challenge-${randomUUID()}`);
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const recoveryCodeId = randomUUID();
    await database.pool.query(`
      INSERT INTO identity.recovery_code (
        recovery_code_id,user_id,code_slot,code_hash,created_at,consumed_at,revoked_at
      ) VALUES ($1,$2,1,$3,clock_timestamp(),NULL,NULL)
    `, [recoveryCodeId,identity.userId,hashVerificationToken(`recovery-${randomUUID()}`)]);
    const occurredAt = new Date();
    const missingChallenge: LoginChallengeRecord = Object.freeze({
      challengeId: randomUUID(),
      challengeTokenHash: hashToken("login-challenge", `challenge-${randomUUID()}`),
      bindingHash: hashVerificationToken(`binding-${randomUUID()}`),
      expiresAt: new Date(occurredAt.getTime()+300_000),
      consumedAt: null,
      userId: identity.userId,
      ownerRef: identity.ownerRef,
      auditToken: identity.auditToken,
      passwordHash: identity.passwordHash,
      factorId: identity.factorId,
      secretCiphertext: {} as CryptoEnvelope,
      lastAcceptedStep: 10
    });
    const before = await database.pool.query<{ audits: string; sessions: string }>(`
      SELECT
        (SELECT count(*)::text FROM identity.audit_event
         WHERE event_type='identity.login.failed') AS audits,
        (SELECT count(*)::text FROM identity.session WHERE user_id=$1) AS sessions
    `,[identity.userId]);
    const common = {
      challenge: missingChallenge,
      bindingHash: missingChallenge.bindingHash,
      sessionBindingContext: { user_agent_hash: missingChallenge.bindingHash },
      occurredAt,
      idleExpiresAt: new Date(occurredAt.getTime()+86_400_000),
      absoluteExpiresAt: new Date(occurredAt.getTime()+7*86_400_000),
      source
    } as const;
    await expect(repository.completeTotpLogin({
      ...common,
      acceptedStep: 11,
      sessionId: randomUUID(),
      sessionTokenHash: hashToken("session", `totp-session-${randomUUID()}`),
      csrfTokenHash: hashToken("csrf", `totp-csrf-${randomUUID()}`)
    })).resolves.toBe(false);
    await expect(repository.completeRecoveryLogin({
      ...common,
      recoveryCodeId,
      sessionId: randomUUID(),
      sessionTokenHash: hashToken("session", `recovery-session-${randomUUID()}`),
      csrfTokenHash: hashToken("csrf", `recovery-csrf-${randomUUID()}`)
    })).resolves.toBe(false);
    const after = await database.pool.query<{
      audits: string;
      sessions: string;
      attempts: string;
      factor_step: string;
      recovery_consumed_at: Date | null;
      opaque_targets: string;
    }>(`
      SELECT
        (SELECT count(*)::text FROM identity.audit_event
         WHERE event_type='identity.login.failed') AS audits,
        (SELECT count(*)::text FROM identity.session WHERE user_id=$1) AS sessions,
        (SELECT count(*)::text FROM identity.runtime_audit_attempt) AS attempts,
        (SELECT last_accepted_step::text FROM identity.mfa_factor
         WHERE mfa_factor_id=$2) AS factor_step,
        (SELECT consumed_at FROM identity.recovery_code
         WHERE recovery_code_id=$3) AS recovery_consumed_at,
        (SELECT count(*)::text FROM identity.audit_event
         WHERE actor_key_ref<>$4 AND event_type='identity.login.failed'
           AND decision='DENY' AND NOT success AND justification='AUTH_MFA_INVALID'
           AND target_id<>$5) AS opaque_targets
    `,[
      identity.userId,identity.factorId,recoveryCodeId,
      identity.auditToken,missingChallenge.challengeId
    ]);
    expect(Number(after.rows[0]!.audits)-Number(before.rows[0]!.audits)).toBe(2);
    expect(after.rows[0]).toMatchObject({
      sessions: before.rows[0]!.sessions,
      attempts: "0",
      factor_step: "10",
      recovery_consumed_at: null
    });
    expect(Number(after.rows[0]!.opaque_targets)-Number(before.rows[0]!.audits)).toBe(2);
  });

  it("rejects a login challenge at its exact expiry boundary", async () => {
    const identity = await fixtureUser("expiry-boundary");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const boundary = new Date();
    const challengeId = randomUUID();
    const challenge: LoginChallengeRecord = Object.freeze({
      challengeId,
      challengeTokenHash: hash("a"),
      bindingHash: hash("b"),
      expiresAt: boundary,
      consumedAt: null,
      userId: identity.userId,
      ownerRef: identity.ownerRef,
      auditToken: identity.auditToken,
      passwordHash: identity.passwordHash,
      factorId: identity.factorId,
      secretCiphertext: {} as CryptoEnvelope,
      lastAcceptedStep: 10
    });
    await database.pool.query(`
      INSERT INTO identity.login_challenge (
        login_challenge_id,user_id,mfa_factor_id,token_hash,binding_hash,
        password_hash_snapshot,created_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)
    `, [
      challengeId, identity.userId, identity.factorId, challenge.challengeTokenHash,
      challenge.bindingHash, identity.passwordHash, new Date(boundary.getTime() - 1_000), boundary
    ]);
    await expect(repository.completeTotpLogin({
      challenge,
      acceptedStep: 11,
      bindingHash: challenge.bindingHash,
      sessionId: randomUUID(),
      sessionTokenHash: hash("c"),
      csrfTokenHash: hash("d"),
      sessionBindingContext: { user_agent_hash: challenge.bindingHash },
      occurredAt: boundary,
      idleExpiresAt: new Date(boundary.getTime() + 86_400_000),
      absoluteExpiresAt: new Date(boundary.getTime() + 7 * 86_400_000),
      source
    })).resolves.toBe(false);
  });

  it("runs the password-to-TOTP challenge through real Argon2 and creates one hash-only session", async () => {
    // The risk-signal scope query filters on the DATABASE clock — clock_timestamp(), in
    // identity.prepare_authentication_risk_signal_for_session (migrations/0046) — while the
    // service runs on the clock injected below. A fixed calendar date therefore ROTS: once
    // wall-clock time passed that date plus the 14-day idle TTL, the session this test had
    // just created was already expired at the database, the scope resolved to no row, and
    // the login's risk signal could not be recorded. Anchor `now` to the database's own
    // clock so the two agree; every advance below stays relative to it.
    const databaseClock = await database.pool.query<{ epoch_ms: string }>(
      `SELECT (extract(epoch FROM clock_timestamp())*1000)::bigint::text AS epoch_ms`
    );
    const now = new Date(Number(databaseClock.rows[0]!.epoch_ms));
    let currentTime = now;
    const email = `s5-login-${randomUUID()}@example.test`;
    const password = "correct horse battery staple for S5";
    const userId = randomUUID();
    const ownerRef = randomUUID();
    const auditToken = randomUUID();
    const factorId = randomUUID();
    const blindIndexKey = Buffer.alloc(32, 0x51);
    const bindingKey = Buffer.alloc(32, 0x52);
    const dek = generateDek();
    const secret = generateTotpSecret();
    const argon2 = new Argon2WorkerPool({ workers: 1 });
    await argon2.ready();
    try {
      const authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS);
      const passwordHash = await hashPassword(argon2, password, authPolicy.password.argon2id);
      const secretCiphertext = encrypt(dek, secret, [
        "identity", "mfa_factor.secret_ciphertext", factorId, "run:none", userId,
        `user-dek:${userId}`, "1"
      ]);
      await database.pool.query(`
        INSERT INTO identity."user" (
          user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
          phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at
        ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,$3,$4,$5,$6,'active',$7,$7)
      `, [userId, createEmailBlindIndex(blindIndexKey, email), passwordHash, "s5-real-login", auditToken, ownerRef, now]);
      await database.pool.query(`
        INSERT INTO identity.mfa_factor (
          mfa_factor_id,user_id,factor_type,secret_ciphertext,credential_id,public_key,
          state,created_at,verified_at,last_accepted_step
        ) VALUES ($1,$2,'totp',$3::jsonb,NULL,NULL,'active',$4,$4,NULL)
      `, [factorId, userId, JSON.stringify(secretCiphertext), now]);

      const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
      const dekStore: ReadableUserDekStore = {
        store: async () => undefined,
        destroy: async () => "ALREADY_ABSENT",
        exists: async () => true,
        load: async (requestedUserId) => {
          if (requestedUserId !== userId) throw new Error("UNEXPECTED_USER_DEK_LOOKUP");
          return Buffer.from(dek);
        }
      };
      const service = await SessionService.create({
        repository,
        riskSignals:new PostgresAuthenticationRiskSignalRepository(
          database.pool,fakeAuditHasher,dekStore,
          RECOVERY_POLICY_REGISTER_ROW.value.risk_signals.raw_signal_retention_ms,
          RECOVERY_POLICY_REGISTER_ROW.value.risk_signals.maximum_evaluator_signals
        ),
        onRiskSignalFailure:(error:unknown)=>{
          // still fatal — the risk signal must be recorded; the cause is now named in the
          // failure message instead of being discarded by the service's catch.
          const named=error instanceof Error?`${error.name}: ${error.message}`:String(error);
          throw new Error(`UNEXPECTED_RISK_SIGNAL_FAILURE (${named})`);
        },
        dekStore,
        argon2,
        authPolicy,
        mfaPolicy: mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value),
        sessionPolicy: sessionPolicyFromValue(
          SESSION_POLICY_REGISTER_ROW.value,
          SESSION_POLICY_REGISTER_ROW.sourceRef
        ),
        blindIndexKey,
        bindingKey,
        dummyPasswordHash: passwordHash,
        clock: () => currentTime
      });

      const invalidatedChallenge = await service.beginLogin({ email, password }, source);
      expect(invalidatedChallenge.challengeToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const replacementPasswordHash = await hashPassword(
        argon2, "replacement password after challenge", authPolicy.password.argon2id
      );
      await database.pool.query(`UPDATE identity."user" SET password_hash=$2 WHERE user_id=$1`, [
        userId, replacementPasswordHash
      ]);
      const step = Math.floor(now.getTime() / 30_000);
      await expect(service.completeLogin({
        challengeToken: invalidatedChallenge.challengeToken,
        code: totpCodeAtStep(secret, step)
      }, source)).rejects.toMatchObject({ code: "AUTH_CREDENTIALS_INVALID" });
      const afterPasswordChange = await database.pool.query<{ count: string }>(
        `SELECT count(*) FROM identity.session WHERE user_id=$1`, [userId]
      );
      expect(Number(afterPasswordChange.rows[0]!.count)).toBe(0);

      await database.pool.query(`UPDATE identity."user" SET password_hash=$2 WHERE user_id=$1`, [
        userId, passwordHash
      ]);
      const challenge = await service.beginLogin({ email, password }, source);
      expect(challenge.challengeToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const beforeMfa = await database.pool.query<{ count: string }>(
        `SELECT count(*) FROM identity.session WHERE user_id=$1`, [userId]
      );
      expect(Number(beforeMfa.rows[0]!.count)).toBe(0);

      const completed = await service.completeLogin({
        challengeToken: challenge.challengeToken,
        code: totpCodeAtStep(secret, step)
      }, source);
      expect(completed.session).toMatchObject({
        asker_id: `owner:${ownerRef}`,
        ownership_provenance: "server_session",
        provisional_identity_model: false
      });
      expect(completed.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(completed.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const persisted = await database.pool.query<{
        token_hash: string;
        csrf_token_hash: string;
        count: string;
      }>(`
        SELECT token_hash,csrf_token_hash,count(*) OVER ()::text AS count
        FROM identity.session WHERE user_id=$1
      `, [userId]);
      expect(persisted.rows).toHaveLength(1);
      expect(persisted.rows[0]).toMatchObject({
        token_hash: hashToken("session", completed.sessionToken),
        csrf_token_hash: hashToken("csrf", completed.csrfToken),
        count: "1"
      });
      expect(JSON.stringify(persisted.rows[0])).not.toContain(completed.sessionToken);
      const riskSignals=await database.pool.query<{
        signal_kind:string;user_id:string;context_ciphertext:Record<string,unknown>;
      }>(`
        SELECT signal_kind,user_id,context_ciphertext
        FROM identity.authentication_risk_signal WHERE user_id=$1
      `,[userId]);
      expect(riskSignals.rows).toHaveLength(1);
      expect(riskSignals.rows[0]).toMatchObject({
        signal_kind:"LOGIN_SUCCESS",user_id:userId,
        context_ciphertext:{keyId:`auth-risk:${userId}:v1`}
      });
      const authenticated = await service.authenticate(completed.sessionToken, source);
      expect(authenticated).toMatchObject({ userId, ownerRef, session: { asker_id: `owner:${ownerRef}` } });
      if (authenticated === null) throw new Error("expected the new session to authenticate");

      await expect(service.stepUp({
        session: authenticated,
        password: "wrong password",
        code: totpCodeAtStep(secret, step + 1)
      }, source)).rejects.toMatchObject({ code: "AUTH_CREDENTIALS_INVALID" });
      const failedStepUp = await database.pool.query<{
        success: boolean; source_context: Record<string, unknown>; target_id: string;
      }>(`
        SELECT success,source_context,target_id FROM identity.audit_event
        WHERE event_type='identity.session.step_up' AND success=false
        ORDER BY occurred_at DESC,audit_id DESC LIMIT 1
      `);
      expect(failedStepUp.rows[0]?.success).toBe(false);
      expect(failedStepUp.rows[0]?.target_id).not.toBe(completed.session.session_id);
      expect(failedStepUp.rows[0]?.source_context).toEqual({
        ipArgon2id: expect.stringMatching(/^argon2id-audit:v1:[0-9a-f]{64}$/),
        userAgentArgon2id: expect.stringMatching(/^argon2id-audit:v1:[0-9a-f]{64}$/)
      });

      currentTime = new Date(now.getTime() + 30_000);
      const rotated = await service.stepUp({
        session: authenticated,
        password,
        code: totpCodeAtStep(secret, step + 1)
      }, source);
      expect(rotated.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(rotated.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await expect(service.authenticate(completed.sessionToken, source)).resolves.toBeNull();
      await expect(service.authenticate(rotated.sessionToken, source)).resolves.toMatchObject({
        userId, ownerRef, session: { asker_id: `owner:${ownerRef}` }
      });
      await expect(service.completeLogin({
        challengeToken: challenge.challengeToken,
        code: totpCodeAtStep(secret, step)
      }, source)).rejects.toMatchObject({ code: "AUTH_CREDENTIALS_INVALID" });
      const afterReplay = await database.pool.query<{ count: string }>(
        `SELECT count(*) FROM identity.session WHERE user_id=$1`, [userId]
      );
      expect(Number(afterReplay.rows[0]!.count)).toBe(1);
    } finally {
      secret.fill(0);
      dek.fill(0);
      blindIndexKey.fill(0);
      bindingKey.fill(0);
      await argon2.close();
    }
  }, 30_000);

  it("revoke-all atomically removes every active session and audit rows contain no credential material", async () => {
    const identity = await fixtureUser("all");
    const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
    const secretHashes = [hash("5"), hash("6")];
    const initiatingSessionId = await fixtureSession(identity.userId, secretHashes[0]!, hash("7"));
    await fixtureSession(identity.userId, secretHashes[1]!, hash("8"));
    await expect(repository.revokeAllSessions({
      userId: identity.userId, initiatingSessionId, occurredAt: new Date(), source
    }))
      .resolves.toBe(2);
    await expect(repository.revokeAllSessions({
      userId: identity.userId, initiatingSessionId, occurredAt: new Date(), source
    })).resolves.toBe(0);
    await expect(repository.listActiveSessions(identity.userId, new Date())).resolves.toEqual([]);
    const audit = await database.pool.query<{ source_context: unknown; body: string }>(`
      SELECT source_context,(row_to_json(event)::text) AS body
      FROM identity.audit_event event
      WHERE actor_key_ref=$1 ORDER BY occurred_at DESC
    `, [identity.auditToken]);
    expect(audit.rows.length).toBeGreaterThan(0);
    expect(audit.rows[0]!.source_context).toEqual({
      ipArgon2id: "argon2id-audit:v1:" + "1".repeat(64),
      userAgentArgon2id: "argon2id-audit:v1:" + "2".repeat(64)
    });
    expect(audit.rows[0]!.body).not.toContain(initiatingSessionId);
    for (const row of audit.rows) {
      for (const secret of secretHashes) expect(row.body).not.toContain(secret);
      expect(row.body).not.toContain(identity.userId);
    }
    const successfulRevokeAll = await database.pool.query<{ count: string }>(`
      SELECT count(*)::text AS count FROM identity.audit_event
      WHERE actor_key_ref=$1 AND event_type='identity.session.revoked_all' AND success
    `, [identity.auditToken]);
    expect(successfulRevokeAll.rows[0]?.count).toBe("1");
  });

  it("S10 operation-bound audit capabilities reject generic, no-op and replay attacks", async () => {
    const identity = await fixtureUser("audit-capability");
    const currentHash = fixtureHash("audit-capability-current");
    const replacementHash = fixtureHash("audit-capability-replacement");
    const replacementCsrf = fixtureHash("audit-capability-replacement-csrf");
    const sessionId = await fixtureSession(
      identity.userId,currentHash,fixtureHash("audit-capability-current-csrf")
    );
    const sourceContext = JSON.stringify({
      ipArgon2id: "argon2id-audit:v1:" + "1".repeat(64),
      userAgentArgon2id: "argon2id-audit:v1:" + "2".repeat(64)
    });
    const catalog = await database.pool.query<{ auth_internal: boolean; runtime_cap: boolean;
      auth_cap: boolean; obsolete_generic: string | null; obsolete_success: string | null }>(`
      SELECT
        has_function_privilege('debateai_authorization_runtime',
          'identity.append_runtime_audit_event_internal(uuid,text,uuid,timestamptz,jsonb,text,boolean,text)',
          'EXECUTE') AS auth_internal,
        has_function_privilege('debateai_runtime',
          'identity.rotate_session_after_step_up_with_audit(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamptz,uuid,text,text,uuid,timestamptz,jsonb)',
          'EXECUTE') AS runtime_cap,
        has_function_privilege('debateai_authorization_runtime',
          'identity.rotate_session_after_step_up_with_audit(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamptz,uuid,text,text,uuid,timestamptz,jsonb)',
          'EXECUTE') AS auth_cap,
        to_regprocedure('identity.append_runtime_audit_event(uuid,text,uuid,timestamptz,jsonb,text,boolean,text)')::text AS obsolete_generic,
        to_regprocedure('identity.audit_session_step_up(uuid,uuid,jsonb)')::text AS obsolete_success
    `);
    expect(catalog.rows[0]).toEqual({
      auth_internal: false,runtime_cap: false,auth_cap: true,
      obsolete_generic: null,obsolete_success: null
    });

    const attack = await database.pool.connect();
    try {
      await attack.query("BEGIN");
      await attack.query("SET LOCAL ROLE debateai_authorization_runtime");
      await expect(attack.query(`SELECT identity.append_runtime_audit_event_internal(
        $1,'identity.session.step_up',$2,clock_timestamp(),$3::jsonb,'ALLOW',true,NULL
      )`, [identity.auditToken,sessionId,sourceContext])).rejects.toMatchObject({ code: "42501" });
      await attack.query("ROLLBACK");

      await attack.query("BEGIN");
      await attack.query("SET LOCAL ROLE debateai_authorization_runtime");
      await expect(attack.query(
        "UPDATE identity.session SET last_seen_at=last_seen_at WHERE session_id=$1",
        [sessionId]
      )).rejects.toMatchObject({ code: "42501" });
      await attack.query("ROLLBACK");

      await attack.query("BEGIN");
      await attack.query("SET LOCAL ROLE debateai_authorization_runtime");
      await attack.query("SELECT identity.begin_runtime_audit_attempt()");
      const forged = await attack.query<{ valid: boolean }>(`
        SELECT identity.rotate_session_after_step_up_with_audit(
          $1,$2,$3,$4,11,$5,$6,$7,$8,'{}'::jsonb,$9,NULL,NULL,NULL,NULL,NULL,$10::jsonb
        ) AS valid
      `, [identity.userId,identity.ownerRef,identity.passwordHash,identity.factorId,
        sessionId,hash("e"),replacementHash,replacementCsrf,
        new Date(Date.now() + 60_000),sourceContext]);
      expect(forged.rows[0]?.valid).toBe(false);
      await attack.query("COMMIT");

      await attack.query("BEGIN");
      await attack.query("SET LOCAL ROLE debateai_authorization_runtime");
      await expect(attack.query(`SELECT identity.rotate_session_after_step_up_with_audit(
        $1,$2,$3,$4,11,$5,$6,$7,$8,'{}'::jsonb,$9,NULL,NULL,NULL,NULL,NULL,$10::jsonb
      )`, [identity.userId,identity.ownerRef,identity.passwordHash,identity.factorId,
        sessionId,currentHash,replacementHash,replacementCsrf,
        new Date(Date.now() + 60_000),sourceContext])).rejects.toMatchObject({
        code: "55000", message: "AUDIT_ATTEMPT_REQUIRED"
      });
      await attack.query("ROLLBACK");
    } finally {
      attack.release();
    }
    const unchanged = await database.pool.query<{ token_hash: string }>(`
      SELECT token_hash FROM identity.session WHERE session_id=$1
    `, [sessionId]);
    expect(unchanged.rows[0]?.token_hash).toBe(currentHash);
  });

  it("S10 T9 denies direct DML across every account child and intent family", async () => {
    const governedRelations = [
      'identity."user"',
      "identity.channel_binding",
      "identity.verification_token_credential",
      "identity.mfa_factor",
      "identity.recovery_code",
      "identity.session",
      "identity.login_challenge",
      "identity.step_up_grant",
      "identity.audit_event",
      "identity.account_erasure_request",
      "identity.account_erasure_notification_outbox",
      "identity.publication_event_binding",
      "identity.private_erasure_audit_binding",
      "identity.run_execution_binding",
      "identity.runtime_audit_attempt",
      "core.publication_ref_tombstone",
      "core.run_key_provision_intent",
      "serve.publication_key_provision_intent",
      "serve.publication_key_cleanup_intent",
      "serve.private_run_key_cleanup_intent",
      "serve.private_run_erasure_tombstone"
    ] as const;
    const serviceRoles = [
      "debateai_runtime",
      "debateai_authorization_runtime",
      "debateai_erasure_runtime",
      "debateai_replay",
      "debateai_publication_cleanup"
    ] as const;
    const privileges = ["INSERT","UPDATE","DELETE","TRUNCATE"] as const;
    const serviceViolations = await database.pool.query<{
      role_name: string;relation_name: string;privilege_name: string;
    }>(`
      SELECT role_name,relation_name,privilege_name
      FROM unnest($1::text[]) AS role_name
      CROSS JOIN unnest($2::text[]) AS relation_name
      CROSS JOIN unnest($3::text[]) AS privilege_name
      WHERE has_table_privilege(role_name,relation_name,privilege_name)
      ORDER BY role_name,relation_name,privilege_name
    `, [serviceRoles,governedRelations,privileges]);
    expect(serviceViolations.rows).toEqual([]);

    const publicViolations = await database.pool.query<{
      relation_name: string;privilege_name: string;
    }>(`
      SELECT target.relation_name,acl.privilege_type AS privilege_name
      FROM unnest($1::text[]) AS target(relation_name)
      JOIN pg_catalog.pg_class AS relation
        ON relation.oid=pg_catalog.to_regclass(target.relation_name)
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(
        relation.relacl,pg_catalog.acldefault('r',relation.relowner)
      )) AS acl
      WHERE acl.grantee=0
        AND acl.privilege_type=ANY($2::text[])
      ORDER BY target.relation_name,acl.privilege_type
    `, [governedRelations,privileges]);
    expect(publicViolations.rows).toEqual([]);

    const internalFunctions = [
      "identity.lock_account_t9_internal(uuid,boolean)",
      "identity.consume_runtime_audit_attempt()",
      "identity.append_runtime_audit_event_internal(uuid,text,uuid,timestamptz,jsonb,text,boolean,text)",
      "identity.append_audit_event_internal(uuid,text,text,text,text,timestamptz,jsonb,text,boolean,text)",
      "core.private_run_erasure_for_run(uuid)",
      "core.private_run_erasure_audit_seed(uuid)",
      "identity.account_erasure_audit_seed(uuid)"
    ] as const;
    const publicFunctionViolations = await database.pool.query<{ signature: string }>(`
      SELECT target.signature
      FROM unnest($1::text[]) AS target(signature)
      JOIN pg_catalog.pg_proc AS routine
        ON routine.oid=pg_catalog.to_regprocedure(target.signature)
      CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(
        routine.proacl,pg_catalog.acldefault('f',routine.proowner)
      )) AS acl
      WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE'
      ORDER BY target.signature
    `, [internalFunctions]);
    expect(publicFunctionViolations.rows).toEqual([]);
  });

  it("S10 T9 serializes real factor writers against recovery consumption in both orders", async () => {
    const sourceContext = JSON.stringify({
      ipArgon2id: "argon2id-audit:v1:" + "1".repeat(64),
      userAgentArgon2id: "argon2id-audit:v1:" + "2".repeat(64)
    });
    const direct = await database.pool.connect();
    const directIdentity = await fixtureUser("factor-direct-deny");
    try {
      await direct.query("SET ROLE debateai_runtime");
      await expect(direct.query(
        "UPDATE identity.mfa_factor SET state='revoked' WHERE mfa_factor_id=$1",
        [directIdentity.factorId]
      )).rejects.toMatchObject({ code: "42501" });
    } finally {
      await direct.query("RESET ROLE").catch(() => undefined);
      direct.release();
    }

    const runSchedule = async (factorWins: boolean): Promise<void> => {
      const identity = await fixtureUser(factorWins ? "step-wins" : "recovery-wins");
      const scheduleLabel = factorWins ? "step-wins" : "recovery-wins";
      const currentHash = fixtureHash(`${scheduleLabel}-current`);
      const sessionId = await fixtureSession(
        identity.userId,currentHash,fixtureHash(`${scheduleLabel}-csrf`)
      );
      const recoveryCodeId = randomUUID();
      await database.pool.query(`
        INSERT INTO identity.recovery_code(
          recovery_code_id,user_id,code_slot,code_hash,created_at,consumed_at,revoked_at
        ) VALUES ($1,$2,1,$3,clock_timestamp(),NULL,NULL)
      `,[recoveryCodeId,identity.userId,fixtureHash(`${scheduleLabel}-recovery-code`)]);
      const pauseKey = factorWins ? 805001 : 805002;
      const triggerName = factorWins ? "s10_pause_factor_writer" : "s10_pause_recovery_writer";
      const functionName = factorWins ? "s10_pause_factor_writer" : "s10_pause_recovery_writer";
      const relation = factorWins ? "identity.mfa_factor" : "identity.recovery_code";
      const updateColumn = factorWins ? "last_accepted_step" : "consumed_at";
      await database.pool.query(`
        CREATE OR REPLACE FUNCTION public.${functionName}()
        RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $body$
        BEGIN
          IF NEW.user_id::text=TG_ARGV[0] THEN
            PERFORM pg_advisory_xact_lock(TG_ARGV[1]::bigint);
          END IF;
          RETURN NEW;
        END
        $body$;
        DROP TRIGGER IF EXISTS ${triggerName} ON ${relation};
        CREATE TRIGGER ${triggerName}
        BEFORE UPDATE OF ${updateColumn} ON ${relation}
        FOR EACH ROW EXECUTE FUNCTION public.${functionName}(
          '${identity.userId}','${pauseKey}'
        )
      `);
      const barrier = await database.pool.connect();
      const recoveryClient = await database.pool.connect();
      const factorClient = await database.pool.connect();
      try {
        await barrier.query("BEGIN");
        await barrier.query("SELECT pg_advisory_xact_lock($1)",[pauseKey]);
        await recoveryClient.query("BEGIN");
        await recoveryClient.query("SET LOCAL ROLE session_test_system");
        await recoveryClient.query("SELECT identity.begin_runtime_audit_attempt()");
        await factorClient.query("BEGIN");
        await factorClient.query("SET LOCAL ROLE debateai_authorization_runtime");
        await factorClient.query("SELECT identity.begin_runtime_audit_attempt()");
        const recover = () => recoveryClient.query<{ valid: boolean }>(`
          SELECT identity.consume_recovery_code_with_audit(
            $1,$2,$3,clock_timestamp(),$4::jsonb
          ) AS valid
        `,[identity.userId,recoveryCodeId,hash(factorWins ? "8" : "d"),sourceContext]).then(async (result) => {
          await recoveryClient.query("COMMIT");
          return result.rows[0]?.valid === true;
        });
        const writeFactor = () => factorClient.query<{ valid: boolean }>(`
          SELECT identity.rotate_session_after_step_up_with_audit(
            $1,$2,$3,$4,11,$5,$6,$7,$8,'{}'::jsonb,$9,
            NULL::uuid,NULL::text,NULL::text,NULL::uuid,NULL::timestamptz,$10::jsonb
          ) AS valid
        `,[identity.userId,identity.ownerRef,identity.passwordHash,identity.factorId,
          sessionId,currentHash,hash(factorWins ? "9" : "e"),hash(factorWins ? "a" : "f"),
          new Date(Date.now()+60_000),sourceContext]).then(async (result) => {
          await factorClient.query("COMMIT");
          return result.rows[0]?.valid === true;
        });
        const winner = factorWins ? writeFactor() : recover();
        await expectStillPending(winner);
        const follower = factorWins ? recover() : writeFactor();
        await expectStillPending(follower);
        await barrier.query("COMMIT");
        expect(await winner).toBe(true);
        expect(await follower).toBe(true);
      } finally {
        await Promise.all([
          barrier.query("ROLLBACK").catch(() => undefined),
          recoveryClient.query("ROLLBACK").catch(() => undefined),
          factorClient.query("ROLLBACK").catch(() => undefined)
        ]);
        barrier.release();
        recoveryClient.release();
        factorClient.release();
        await database.pool.query(`DROP TRIGGER IF EXISTS ${triggerName} ON ${relation}`);
        await database.pool.query(`DROP FUNCTION IF EXISTS public.${functionName}()`);
      }
      const state = await database.pool.query<{
        last_accepted_step: string;consumed_at: Date | null;replacement_count: string;
      }>(`
        SELECT factor.last_accepted_step::text,recovery.consumed_at,
          (SELECT count(*)::text FROM identity.recovery_code AS replacement
            WHERE replacement.user_id=$1 AND replacement.code_slot=1
              AND replacement.consumed_at IS NULL) AS replacement_count
        FROM identity.mfa_factor AS factor
        JOIN identity.recovery_code AS recovery ON recovery.recovery_code_id=$2
        WHERE factor.mfa_factor_id=$3
      `,[identity.userId,recoveryCodeId,identity.factorId]);
      // Design note 2026-10-09 item 3: a used recovery code is no longer refilled in its slot.
      expect(state.rows[0]).toMatchObject({
        last_accepted_step: "11",replacement_count: "0"
      });
      expect(state.rows[0]?.consumed_at).toBeInstanceOf(Date);
    };
    await runSchedule(false);
    await runSchedule(true);
  });
});

describe('exact elapsed consumer lifetimes across DST',()=>{
  it.each(['Europe/Bucharest','UTC'])('clamps old projected sessions to exactly720 hours and preserves earlier expiry under %s',async zone=>{
    const client=await database.pool.connect();
    try {
      await client.query('SELECT set_config($1,$2,false)',['TimeZone',zone]);
      const facade={query:client.query.bind(client)} as unknown as Pool,repo=new PostgresSessionRepository(facade,fakeAuditHasher);
      const year = Number((await client.query("SELECT extract(year FROM clock_timestamp())::int + 1 AS year")).rows[0].year);
      for(const [i,start] of [`${year}-03-15T10:00:00.000Z`,`${year}-10-15T10:00:00.000Z`,`${year}-01-15T10:00:00.000Z`].entries()) {
        const offset = (await client.query("SELECT extract(timezone FROM $1::timestamptz)::int AS start_offset,extract(timezone FROM ($1::timestamptz + interval '720 hours'))::int AS end_offset", [start])).rows[0];
        expect(offset.end_offset - offset.start_offset).toBe(zone === 'UTC' || i === 2 ? 0 : i === 0 ? 3600 : -3600);
        for(const duration of [2592000000,3600000]) {
          const identity=await fixtureUser(`dst-${zone==='UTC'?'utc':'ro'}-${i}-${duration}`),created=new Date(start),stored=new Date(created.getTime()+(duration===3600000?duration:7776000000));
          const id=randomUUID();
          await client.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at) VALUES($1,$2,$3,$4,$5,$6,$6,$7,$7,$6)`,[id,identity.userId,fixtureHash(randomUUID()),fixtureHash(randomUUID()),{user_agent_hash:hash('b')},created,stored]);
          const projected=(await repo.listActiveSessions(identity.userId,new Date()))[0]!;
          expect(projected.absoluteExpiresAt.getTime()-projected.createdAt.getTime()).toBe(duration);
          expect((await client.query('SELECT absolute_expires_at FROM identity.session WHERE session_id=$1',[id])).rows[0].absolute_expires_at).toEqual(stored);
        }
      }
    } finally {await client.query('RESET TimeZone');client.release();}
  });
  it.each(['Europe/Bucharest','UTC'])('clips new SQL session material to exact14/30 day millisecond limits under %s',async zone=>{
    const user=await fixtureUser(`new-dst-${zone==='UTC'?'utc':'ro'}`),client=await database.pool.connect();
    try {
      await client.query('SELECT set_config($1,$2,false)',['TimeZone',zone]);
      const sessionId=randomUUID(),binding=hash('b');
      await client.query('SELECT identity.insert_consumer_session_internal($1,$2,$3)',[user.userId,{sessionId,sessionTokenHash:fixtureHash(randomUUID()),csrfTokenHash:fixtureHash(randomUUID()),sessionBindingContext:{user_agent_hash:binding},idleExpiresAt:new Date(Date.now()+7776000000),absoluteExpiresAt:new Date(Date.now()+7776000000)},binding]);
      const row=(await client.query('SELECT extract(epoch FROM (idle_expires_at-created_at))*1000 AS idle,extract(epoch FROM (absolute_expires_at-created_at))*1000 AS absolute FROM identity.session WHERE session_id=$1',[sessionId])).rows[0];
      expect(Number(row.idle)).toBe(1209600000);expect(Number(row.absolute)).toBe(2592000000);
    } finally {await client.query('RESET TimeZone');client.release();}
  });
});

// NV-04 (security audit run 3): every login-completion TOTP attempt is charged to its (account, factor) row before
// the code is checked, five per round; a round closes at the next attempt with a cooldown of 300 s doubling to a
// 24 h cap, anchored at the round's last failure; a TOTP success clears only the round's count, and the escalation
// level falls one step per full 24 h with no failure. Elapsed time is simulated by moving the row's times back.
describe("NV-04 login TOTP attempts per factor (identity.totp_login_admit, migrations/0178 [NV-04])", () => {
  const LIMITS = [5, 300_000, 86_400_000] as const;
  async function admit(userId: string, factorId: string, limits: readonly [number, number, number] = LIMITS) {
    const client = await database.pool.connect();
    try {
      await client.query("SET ROLE debateai_authorization_runtime");
      const rows = (await client.query<{ admitted: boolean; retry_after_ms: string }>(
        "SELECT admitted,retry_after_ms::text AS retry_after_ms FROM identity.totp_login_admit($1,$2,$3,$4,$5)",
        [userId, factorId, ...limits])).rows;
      expect(rows).toHaveLength(1);
      return Object.freeze({ admitted: rows[0]!.admitted, retry: Number(rows[0]!.retry_after_ms) });
    } finally { await client.query("RESET ROLE").catch(() => undefined); client.release(); }
  }
  async function clear(userId: string, factorId: string): Promise<void> {
    const client = await database.pool.connect();
    try {
      await client.query("SET ROLE debateai_authorization_runtime");
      await client.query("SELECT identity.totp_login_clear($1,$2)", [userId, factorId]);
    } finally { await client.query("RESET ROLE").catch(() => undefined); client.release(); }
  }
  /** Superuser only: the row's clock moves back by `interval`, as if that much time had passed. */
  async function age(userId: string, factorId: string, interval: string): Promise<void> {
    await database.pool.query(`
      UPDATE identity.totp_login_lockout SET level_at=level_at-$3::interval,last_charged_at=last_charged_at-$3::interval,
        last_failure_at=last_failure_at-$3::interval,locked_until=locked_until-$3::interval
      WHERE user_id=$1 AND factor_id=$2`, [userId, factorId, interval]);
  }
  async function lockoutRow(userId: string, factorId: string) {
    return (await database.pool.query<{ level: number; attempts: number; last_failure_at: Date | null; locked_until: Date | null }>(
      "SELECT level,attempts,last_failure_at,locked_until FROM identity.totp_login_lockout WHERE user_id=$1 AND factor_id=$2",
      [userId, factorId])).rows[0];
  }
  /** Five admitted attempts, then the sixth: refused, closing the round. Returns its retry_after_ms. */
  async function round(userId: string, factorId: string): Promise<number> {
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await admit(userId, factorId)).admitted, `attempt ${attempt + 1}`).toBe(true);
    const sixth = await admit(userId, factorId);
    expect(sixth.admitted).toBe(false);
    return sixth.retry;
  }

  it("admits five per round, refuses the sixth with a cooldown anchored at the round's last failure, and refuses nothing once it has run out", async () => {
    const user = await fixtureUser("nv04-round");
    const retry = await round(user.userId, user.factorId);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(300_000);
    expect(await lockoutRow(user.userId, user.factorId)).toMatchObject({ level: 1, attempts: 0 });
    // While it runs, every attempt is refused and nothing changes.
    const during = await admit(user.userId, user.factorId);
    expect(during.admitted).toBe(false);
    expect(during.retry).toBeLessThanOrEqual(retry);
    expect(await lockoutRow(user.userId, user.factorId)).toMatchObject({ level: 1, attempts: 0 });

    // A second factor: five attempts, then the next one arrives after the cooldown it would have had.
    const secondFactor = randomUUID();
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await admit(user.userId, secondFactor)).admitted).toBe(true);
    await age(user.userId, secondFactor, "10 minutes");
    expect((await admit(user.userId, secondFactor)).admitted).toBe(true);
    expect(await lockoutRow(user.userId, secondFactor)).toMatchObject({ level: 1, attempts: 1, locked_until: null });
  });

  it("keeps the level across a TOTP success, so the next round's cooldown doubles", async () => {
    const user = await fixtureUser("nv04-success-keeps-level");
    expect(await round(user.userId, user.factorId)).toBeLessThanOrEqual(300_000);
    await age(user.userId, user.factorId, "10 minutes");
    expect((await admit(user.userId, user.factorId)).admitted).toBe(true);
    const before = await lockoutRow(user.userId, user.factorId);
    await clear(user.userId, user.factorId);
    const after = await lockoutRow(user.userId, user.factorId);
    expect(after).toMatchObject({ level: 1, attempts: 0 });
    expect(after!.last_failure_at).toEqual(before!.last_failure_at);
    const retry = await round(user.userId, user.factorId);
    expect(retry).toBeGreaterThan(300_000);
    expect(retry).toBeLessThanOrEqual(600_000);
  });

  it("lowers the level one step per full quiet day", async () => {
    const user = await fixtureUser("nv04-decay");
    await round(user.userId, user.factorId);
    await age(user.userId, user.factorId, "10 minutes");
    expect(await round(user.userId, user.factorId)).toBeGreaterThan(300_000);
    // 25 h of quiet: 2 -> 1, and the new round raises it to 2 again.
    await age(user.userId, user.factorId, "25 hours");
    const oneDay = await round(user.userId, user.factorId);
    expect(oneDay).toBeGreaterThan(300_000);
    expect(oneDay).toBeLessThanOrEqual(600_000);
    // 49 h of quiet: 2 -> 0, and the new round raises it to 1.
    await age(user.userId, user.factorId, "49 hours");
    const twoDays = await round(user.userId, user.factorId);
    expect(twoDays).toBeGreaterThan(0);
    expect(twoDays).toBeLessThanOrEqual(300_000);
  });

  it("never counts a success's own charge as a failure for the decay", async () => {
    const user = await fixtureUser("nv04-success-not-failure");
    await round(user.userId, user.factorId);
    await age(user.userId, user.factorId, "23 hours");
    expect((await admit(user.userId, user.factorId)).admitted).toBe(true);
    await clear(user.userId, user.factorId);
    await age(user.userId, user.factorId, "2 hours");
    // 25 h since the last failure: level 1 decays to 0, so the round ends at level 1 (300 s), not 2 (600 s).
    const retry = await round(user.userId, user.factorId);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(300_000);
  });

  it("caps the cooldown at 24 hours, and a clear never lifts a live cooldown or lowers the level", async () => {
    // Review r3 M2: a fresh factor, so no earlier case's cooldown is still running on it.
    const user = await fixtureUser("nv04-cap");
    await database.pool.query(
      "INSERT INTO identity.totp_login_lockout(user_id,factor_id,level,level_at,attempts) VALUES($1,$2,9,now(),0)",
      [user.userId, user.factorId]);
    const retry = await round(user.userId, user.factorId);
    expect(retry).toBeGreaterThan(86_000_000);
    expect(retry).toBeLessThanOrEqual(86_400_000);
    const locked = await lockoutRow(user.userId, user.factorId);
    expect(locked).toMatchObject({ level: 10, attempts: 0 });
    await clear(user.userId, user.factorId);
    expect(await lockoutRow(user.userId, user.factorId)).toEqual(locked);
    expect((await admit(user.userId, user.factorId)).admitted).toBe(false);
  });

  it("refuses parameters outside the fixed bounds with 22023 before touching the table", async () => {
    const user = await fixtureUser("nv04-bounds");
    for (const limits of [[0, 300_000, 86_400_000], [5, 0, 86_400_000], [5, 300_000, 86_400_001], [11, 300_000, 86_400_000],
      [5, 300_000, 299_999]] as const) {
      await expect(admit(user.userId, user.factorId, limits), JSON.stringify(limits)).rejects.toMatchObject({ code: "22023" });
    }
    expect(await lockoutRow(user.userId, user.factorId)).toBeUndefined();
  });

  it("refuses with 23503 when the row is removed while the admit waits for it (review r3 M6, an erasure race)", async () => {
    const user = await fixtureUser("nv04-row-gone");
    expect((await admit(user.userId, user.factorId)).admitted).toBe(true);
    const holder = await database.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM identity.totp_login_lockout WHERE user_id=$1 AND factor_id=$2 FOR UPDATE",
        [user.userId, user.factorId]);
      const waiting = admit(user.userId, user.factorId);
      waiting.catch(() => undefined);
      // Its INSERT ... ON CONFLICT DO NOTHING met the live row (a lock-only holder does not make it wait); it now waits
      // in the row lock. Only then is the row removed, so the admit wakes to find it gone.
      for (let tries = 0; ; tries += 1) {
        const blocked = await database.pool.query<{ n: string }>(
          "SELECT count(*)::text AS n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%identity.totp_login_admit(%'");
        if (blocked.rows[0]!.n === "1") break;
        if (tries > 200) throw new Error("NV04_ADMIT_NEVER_WAITED");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await expectStillPending(waiting);
      await holder.query("DELETE FROM identity.totp_login_lockout WHERE user_id=$1 AND factor_id=$2", [user.userId, user.factorId]);
      await holder.query("COMMIT");
      await expect(waiting).rejects.toMatchObject({ code: "23503" });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    expect(await lockoutRow(user.userId, user.factorId)).toBeUndefined();
  });

  it("grants EXECUTE to the authorization runtime only, keeps the table private to its owner and guards it against TRUNCATE", async () => {
    const signatures = ["identity.totp_login_admit(uuid,uuid,integer,bigint,bigint)", "identity.totp_login_clear(uuid,uuid)"];
    const roles = ["debateai_authorization_runtime", "public", "debateai_runtime", "debateai_billing_runtime",
      "debateai_erasure_runtime", "debateai_mfa_recovery_runtime"];
    const privileges = (await database.pool.query<{ role: string; signature: string; granted: boolean }>(`
      SELECT r.role,s.signature,has_function_privilege(r.role,s.signature,'EXECUTE') AS granted
      FROM unnest($1::text[]) AS r(role) CROSS JOIN unnest($2::text[]) AS s(signature) ORDER BY 1,2`, [roles, signatures])).rows;
    expect(privileges.filter((row) => row.granted).map((row) => `${row.role}:${row.signature}`).sort())
      .toEqual(signatures.map((signature) => `debateai_authorization_runtime:${signature}`).sort());
    const definers = (await database.pool.query<{ secdef: boolean; config: string[] }>(
      "SELECT prosecdef AS secdef,proconfig AS config FROM pg_proc WHERE oid=ANY($1::regprocedure[])", [signatures])).rows;
    expect(definers).toEqual([
      { secdef: true, config: ["search_path=pg_catalog, pg_temp"] },
      { secdef: true, config: ["search_path=pg_catalog, pg_temp"] }
    ]);
    const table = (await database.pool.query<{ foreign_grantees: string; triggers: string[] }>(`
      SELECT (SELECT count(*)::text FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS foreign_grantees,
        ARRAY(SELECT t.tgname::text FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal ORDER BY 1) AS triggers
      FROM pg_class c WHERE c.oid='identity.totp_login_lockout'::regclass`)).rows[0];
    expect(table).toEqual({ foreign_grantees: "0", triggers: ["reject_truncate"] });
  });

  it("end to end: five wrong codes in one process, then a fresh process refuses the correct code until the cooldown has run out", async () => {
    const databaseClock = await database.pool.query<{ epoch_ms: string }>(
      `SELECT (extract(epoch FROM clock_timestamp())*1000)::bigint::text AS epoch_ms`
    );
    const now = new Date(Number(databaseClock.rows[0]!.epoch_ms));
    const email = `nv04-login-${randomUUID()}@example.test`;
    const password = "correct horse battery staple for NV-04";
    const userId = randomUUID();
    const factorId = randomUUID();
    const blindIndexKey = Buffer.alloc(32, 0x53);
    const bindingKey = Buffer.alloc(32, 0x54);
    const dek = generateDek();
    const secret = generateTotpSecret();
    const argon2 = new Argon2WorkerPool({ workers: 1 });
    await argon2.ready();
    try {
      const authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS);
      const passwordHash = await hashPassword(argon2, password, authPolicy.password.argon2id);
      await database.pool.query(`
        INSERT INTO identity."user" (
          user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
          phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at
        ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,$3,$4,$5,$6,'active',$7,$7)
      `, [userId, createEmailBlindIndex(blindIndexKey, email), passwordHash, "nv04-real-login", randomUUID(), randomUUID(), now]);
      await database.pool.query(`
        INSERT INTO identity.mfa_factor (
          mfa_factor_id,user_id,factor_type,secret_ciphertext,credential_id,public_key,
          state,created_at,verified_at,last_accepted_step
        ) VALUES ($1,$2,'totp',$3::jsonb,NULL,NULL,'active',$4,$4,NULL)
      `, [factorId, userId, JSON.stringify(encrypt(dek, secret, [
        "identity", "mfa_factor.secret_ciphertext", factorId, "run:none", userId, `user-dek:${userId}`, "1"
      ])), now]);
      const repository = new PostgresSessionRepository(database.pool, fakeAuditHasher);
      const dekStore: ReadableUserDekStore = {
        store: async () => undefined,
        destroy: async () => "ALREADY_ABSENT",
        exists: async () => true,
        load: async (requestedUserId) => {
          if (requestedUserId !== userId) throw new Error("UNEXPECTED_USER_DEK_LOOKUP");
          return Buffer.from(dek);
        }
      };
      const service = () => SessionService.create({
        repository,
        riskSignals: { recordForSession: async () => "recorded" } as never,
        onRiskSignalFailure: (error: unknown) => { throw error; },
        dekStore,
        argon2,
        authPolicy,
        mfaPolicy: mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value),
        sessionPolicy: sessionPolicyFromValue(SESSION_POLICY_REGISTER_ROW.value, SESSION_POLICY_REGISTER_ROW.sourceRef),
        blindIndexKey,
        bindingKey,
        dummyPasswordHash: passwordHash,
        clock: () => now
      });
      const step = Math.floor(now.getTime() / 30_000);
      const correct = totpCodeAtStep(secret, step);
      let wrong = "";
      for (let n = 0; wrong === ""; n += 1) {
        const candidate = String(n).padStart(6, "0");
        if (![step - 1, step, step + 1].some((s) => totpCodeAtStep(secret, s) === candidate)) wrong = candidate;
      }
      const first = await service();
      const challenge = await first.beginLogin({ email, password }, source);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await expect(first.completeLogin({ challengeToken: challenge.challengeToken, code: wrong }, source))
          .rejects.toMatchObject({ code: "AUTH_CREDENTIALS_INVALID" });
      }
      const restarted = await service();
      const fresh = await restarted.beginLogin({ email, password }, source);
      await expect(restarted.completeLogin({ challengeToken: fresh.challengeToken, code: correct }, source))
        .rejects.toMatchObject({ code: "MFA_RATE_LIMITED" });
      expect(Number((await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM identity.session WHERE user_id=$1", [userId])).rows[0]!.count)).toBe(0);
      await age(userId, factorId, "10 minutes");
      await expect(restarted.completeLogin({ challengeToken: fresh.challengeToken, code: correct }, source))
        .resolves.toMatchObject({ status: "authenticated" });
      expect(await lockoutRow(userId, factorId)).toMatchObject({ level: 1, attempts: 0 });
    } finally {
      secret.fill(0);
      dek.fill(0);
      blindIndexKey.fill(0);
      bindingKey.fill(0);
      await argon2.close();
    }
  }, 30_000);
});
